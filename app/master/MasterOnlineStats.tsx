"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { PlayerState, Room } from "@/lib/types";
import { useCurrentVersionInfo } from "@/lib/useCurrentVersionInfo";
import { LIVEKIT_SERVERS } from "@/lib/livekitServers";

// マスター向けのオンライン人数表示。ルームごとの内訳は不要とのことなので
// 合計のみ表示し、代わりに通信量把握のためマイク・ビデオ通話・画面共有を
// それぞれ何人が使っているかを表示する。

type PlacementRoom = { roomId: string; numParticipants: number };
type PlacementServer = {
  id: string;
  label: string;
  reachable: boolean;
  rooms: PlacementRoom[];
};
type PlacementApiResponse = { servers: PlacementServer[]; fetchedAt: number };

export default function MasterOnlineStats({ rooms }: { rooms: Room[] }) {
  // presenceの生エントリだけをstateに持ち、人数の集計(stats)は下で
  // レンダー時に算出する。段階0(docs/realtime-authorization-plan.md
  // 6-2節)でversion.jsonを取得し直した際にも、チャンネルを再購読せずに
  // 集計だけ再計算されるようにするため。
  const [entriesByRoom, setEntriesByRoom] = useState<
    Record<string, PlayerState[]>
  >({});

  // 段階0。「現在の本番」がどのデプロイ・世代かを把握するため、
  // version.jsonを定期的に取得する(閲覧者自身のタブが古い場合に基準が
  // ずれないよう、閲覧者自身の値は使わない)。
  const currentVersion = useCurrentVersionInfo();

  // ②-b段階④の下準備(2026-11-29)。/api/master/livekit-placementを
  // 画面を開いた時と30秒ごとに読み、「roomId → どの台で開いているか」を
  // 知るために使う。読めなかった時は前回の結果を残し、小さく注記するだけ
  // にする(ServerResourceTable.tsxのunreachableと同じ方針)。
  const [placement, setPlacement] = useState<PlacementApiResponse | null>(
    null,
  );
  const [placementError, setPlacementError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch("/api/master/livekit-placement");
        if (!res.ok) throw new Error(`status ${res.status}`);
        const data: PlacementApiResponse = await res.json();
        if (cancelled) return;
        setPlacement(data);
        setPlacementError(false);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error("[livekit-placement-master] 取得に失敗しました", err);
        if (!cancelled) setPlacementError(true);
      }
    };
    poll();
    const interval = setInterval(poll, 30000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  // roomsはサーバーコンポーネント側で毎回新しい配列として生成されるため、
  // このページでrevalidatePathが呼ばれるたびに(ルームの中身自体は
  // 変わっていなくても)参照が変わる。依存配列にrooms自体を使うとその都度
  // 全チャンネルを張り直してしまい、再購読の間だけオンライン人数が0に
  // リセットされて見える(点滅する)不具合の原因になっていた
  // (2026-09 QA指摘で判明した不具合パターン)。ルームID列という「内容が
  // 変わった時だけ変化する値」に
  // 依存させる。
  const roomIds = rooms.map((room) => room.id).join(",");

  useEffect(() => {
    // 購読し直すたびに空にする。ルーム一覧が変わった時、前回の購読分が
    // 消えたルームの在室者として残り続け、合計が実際より多くなる不具合を
    // 防ぐため(2026-11-14指摘)。
    setEntriesByRoom({});
    if (rooms.length === 0) {
      return;
    }
    const supabase = createClient();
    const channels = rooms.map((room) => {
      const channel = supabase.channel(`avatar-room-${room.id}`, {
        config: { presence: { key: `observer-${crypto.randomUUID()}` } },
      });
      channel
        .on("presence", { event: "sync" }, () => {
          const state = channel.presenceState<PlayerState>();
          const entries = Object.values(state)
            .map((list) => list[0])
            .filter(Boolean);
          setEntriesByRoom((prev) => ({ ...prev, [room.id]: entries }));
        })
        .subscribe();
      return channel;
    });

    return () => {
      channels.forEach((channel) => supabase.removeChannel(channel));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomIds]);

  const allEntries = Object.values(entriesByRoom).flat();

  // 段階0: 版不明(段階0導入前から開かれていたタブ)/世代が古い/
  // デプロイIDが現在の本番と異なる人数を分けて数える(設計書6-2節)。
  const versionCounts = allEntries.reduce(
    (acc, p) => {
      if (typeof p.buildGeneration !== "number" || p.deploymentId === undefined) {
        acc.versionUnknown += 1;
        return acc;
      }
      if (currentVersion && p.buildGeneration < currentVersion.buildGeneration) {
        acc.oldGeneration += 1;
      }
      if (
        currentVersion?.deploymentId &&
        p.deploymentId !== currentVersion.deploymentId
      ) {
        acc.deployMismatch += 1;
      }
      return acc;
    },
    { versionUnknown: 0, oldGeneration: 0, deployMismatch: 0 },
  );

  const stats = {
    total: allEntries.length,
    mic: allEntries.filter((p) => p.micOn).length,
    video: allEntries.filter((p) => p.inCall).length,
    screen: allEntries.filter((p) => p.sharingScreen).length,
    watching: allEntries.filter((p) => p.watchingScreen).length,
  };

  // ②-b段階④の下準備(2026-11-29)。roomId→どの台で開いているかの対応表を
  // LIVEKIT_SERVERSの順で作る(段階②のpickFirstInServerOrderと同じ考え方:
  // 1つのルームが2台で見つかった異常時は、先の台に入れる)。
  const roomServerMap = new Map<string, string>();
  if (placement) {
    for (const server of LIVEKIT_SERVERS) {
      const result = placement.servers.find((s) => s.id === server.id);
      if (!result || !result.reachable) continue;
      for (const room of result.rooms) {
        if (roomServerMap.has(room.roomId)) {
          // eslint-disable-next-line no-console
          console.warn(
            "[livekit-placement-master] このルームが複数の台で同時に見つかりました(異常ケース)",
            { roomId: room.roomId, serverId: server.id },
          );
          continue;
        }
        roomServerMap.set(room.roomId, server.id);
      }
    }
  }

  type ServerBucket = {
    total: number;
    mic: number;
    video: number;
    screen: number;
    watching: number;
  };
  const emptyBucket = (): ServerBucket => ({
    total: 0,
    mic: 0,
    video: 0,
    screen: 0,
    watching: 0,
  });
  const bucketsByServer = new Map<string, ServerBucket>(
    LIVEKIT_SERVERS.map((s) => [s.id, emptyBucket()]),
  );
  const unassignedBucket = emptyBucket();

  for (const [roomId, entries] of Object.entries(entriesByRoom)) {
    const serverId = roomServerMap.get(roomId);
    const bucket = serverId
      ? bucketsByServer.get(serverId) ?? unassignedBucket
      : unassignedBucket;
    for (const p of entries) {
      bucket.total += 1;
      if (p.micOn) bucket.mic += 1;
      if (p.inCall) bucket.video += 1;
      if (p.sharingScreen) bucket.screen += 1;
      if (p.watchingScreen) bucket.watching += 1;
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 p-6">
      <p className="mb-2 text-xs font-semibold text-slate-500">サーバー全体合計</p>
      <div className="grid grid-cols-5 gap-3 text-center">
        <div>
          <p className="text-lg font-bold text-slate-800">{stats.total}人</p>
          <p className="text-[11px] text-slate-500">オンライン人数</p>
        </div>
        <div>
          <p className="text-lg font-bold text-slate-800">{stats.mic}人</p>
          <p className="text-[11px] text-slate-500">音声通話中</p>
        </div>
        <div>
          <p className="text-lg font-bold text-slate-800">{stats.video}人</p>
          <p className="text-[11px] text-slate-500">ビデオ通話中</p>
        </div>
        <div>
          <p className="text-lg font-bold text-slate-800">{stats.screen}人</p>
          <p className="text-[11px] text-slate-500">画面共有中</p>
        </div>
        <div>
          <p className="text-lg font-bold text-slate-800">{stats.watching}人</p>
          <p className="text-[11px] text-slate-500">画面共有視聴中</p>
        </div>
      </div>
      <p className="mt-3 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
        デプロイIDが現行と違う: {versionCounts.deployMismatch}人 / 世代が古い:{" "}
        {versionCounts.oldGeneration}人 / 版不明: {versionCounts.versionUnknown}人
      </p>

      {/* ②-b段階④の下準備(2026-11-29)。サーバーごとの内訳。 */}
      <div className="mt-4 border-t border-slate-100 pt-3">
        <p className="mb-2 text-xs font-semibold text-slate-500">
          サーバーごとの人数
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-center text-sm">
            <thead>
              <tr className="text-[11px] text-slate-500">
                <th className="pb-2 text-left font-semibold">サーバー名</th>
                <th className="pb-2 font-semibold">オンライン人数</th>
                <th className="pb-2 font-semibold">音声通話中</th>
                <th className="pb-2 font-semibold">ビデオ通話中</th>
                <th className="pb-2 font-semibold">画面共有中</th>
                <th className="pb-2 font-semibold">画面共有視聴中</th>
                <th className="pb-2 font-semibold">LiveKit接続数</th>
              </tr>
            </thead>
            <tbody>
              {LIVEKIT_SERVERS.map((server) => {
                const result = placement?.servers.find(
                  (s) => s.id === server.id,
                );
                const bucket = bucketsByServer.get(server.id) ?? emptyBucket();
                const liveKitConnections = result?.reachable
                  ? result.rooms.reduce((sum, r) => sum + r.numParticipants, 0)
                  : null;
                return (
                  <tr key={server.id} className="border-t border-slate-100">
                    <td className="py-2 text-left font-medium text-slate-700">
                      {server.label}
                      {result && !result.reachable && (
                        <span className="ml-1 text-[10px] font-normal text-red-500">
                          応答なし
                        </span>
                      )}
                    </td>
                    <td className="py-2 font-bold text-slate-800">
                      {bucket.total}人
                    </td>
                    <td className="py-2 font-bold text-slate-800">
                      {bucket.mic}人
                    </td>
                    <td className="py-2 font-bold text-slate-800">
                      {bucket.video}人
                    </td>
                    <td className="py-2 font-bold text-slate-800">
                      {bucket.screen}人
                    </td>
                    <td className="py-2 font-bold text-slate-800">
                      {bucket.watching}人
                    </td>
                    <td className="py-2 font-bold text-slate-800">
                      {liveKitConnections == null ? "…" : liveKitConnections}
                    </td>
                  </tr>
                );
              })}
              {unassignedBucket.total > 0 && (
                <tr className="border-t border-slate-100">
                  <td className="py-2 text-left font-medium text-slate-700">
                    通話サーバー未接続
                  </td>
                  <td className="py-2 font-bold text-slate-800">
                    {unassignedBucket.total}人
                  </td>
                  <td className="py-2 font-bold text-slate-800">
                    {unassignedBucket.mic}人
                  </td>
                  <td className="py-2 font-bold text-slate-800">
                    {unassignedBucket.video}人
                  </td>
                  <td className="py-2 font-bold text-slate-800">
                    {unassignedBucket.screen}人
                  </td>
                  <td className="py-2 font-bold text-slate-800">
                    {unassignedBucket.watching}人
                  </td>
                  <td className="py-2 text-slate-400">—</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {placementError && (
          <p className="mt-1 text-[10px] text-orange-500">
            サーバーの情報を読めませんでした
          </p>
        )}
      </div>
    </div>
  );
}
