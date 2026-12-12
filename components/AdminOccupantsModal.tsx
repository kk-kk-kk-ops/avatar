"use client";

import { useEffect, useMemo, useState } from "react";
import { useLocale } from "@/lib/i18n/LocaleContext";
import {
  blockMemberFromModal,
  kickParticipantFromModal,
  listBannedParticipants,
  listRoomMembersFromModal,
  unbanParticipantFromModal,
} from "@/app/admin/actions";

// 管理画面モーダル化 M-1(2026-11)。会議室画面の設定パネルから開く、
// 今いるルームの在室者一覧。presenceの購読はAvatarSpace.tsx側で既に
// 行っているものを使い、このコンポーネント自身はSupabaseチャンネルを
// 一切購読しない(購読の二重化で会議室側のpresenceが壊れるのを避けるため)。
//
// M-2(2026-11)で強制退出・BAN解除を追加。app/admin/actions.tsの
// performKick/performUnbanを、redirectしない別のエントリポイント
// (kickParticipantFromModal/unbanParticipantFromModal)経由で呼ぶ。
//
// 作り直し(2026-12)。今いる人(occupants)だけでなく、一度でもこのルームに
// 入ったことがある人(account_members、listRoomMembersFromModal経由)・
// ブロック中の人(listBannedParticipants)の3つをuserIdで突き合わせ、1つの
// 一覧にする。オンラインの人はhandleKick(LiveKit上の本人確認が前提)、
// オフラインの人はblockMemberFromModal(account_membersに載っているかだけ
// 確認。LiveKit上の確認は行えないため別経路、2026-12追加)でブロックする。

export type AdminOccupant = {
  id: string;
  name: string;
  userId: string | null;
  isSelf: boolean;
  micOn: boolean;
  inCall: boolean;
};

type MemberRow = {
  userId: string;
  displayName: string | null;
  lastAccessedAt: string;
};

type BannedParticipant = {
  userId: string;
  displayName: string | null;
  bannedAt: string;
};

type RowStatus = "online" | "blocked" | "offline";

type OccupantRow = {
  key: string;
  name: string | null;
  isSelf: boolean;
  status: RowStatus;
  lastAccessedAt: string | null;
  micOn: boolean;
  inCall: boolean;
  occupant: AdminOccupant | null; // ブロックボタン用(オンラインの時だけ存在)
  bannedParticipant: BannedParticipant | null; // ブロック解除ボタン用
};

// 最終ログイン表示用(ブラウザの時刻、年/月/日 時:分。言語に関わらず同じ形)。
function formatLastAccessedAt(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

export default function AdminOccupantsModal({
  occupants,
  roomId,
  onClose,
}: {
  occupants: AdminOccupant[];
  roomId: string;
  onClose: () => void;
}) {
  const { t, locale } = useLocale();

  const [members, setMembers] = useState<MemberRow[]>([]);
  const [memberListError, setMemberListError] = useState<string | null>(null);
  const [bannedParticipants, setBannedParticipants] = useState<
    BannedParticipant[]
  >([]);
  const [banListError, setBanListError] = useState<string | null>(null);
  const [kickingId, setKickingId] = useState<string | null>(null);
  const [kickError, setKickError] = useState<string | null>(null);
  const [unbanningUserId, setUnbanningUserId] = useState<string | null>(null);
  const [unbanError, setUnbanError] = useState<string | null>(null);
  const [blockingUserId, setBlockingUserId] = useState<string | null>(null);
  // presenceから消えるまで数秒かかるため、強制退出が成功した相手のidを
  // 覚えておき、その間ボタンを押せないままにする(2026-11 M-2修正。
  // 一覧から行自体を消す楽観的更新はしない)。
  const [kickedIds, setKickedIds] = useState<Set<string>>(new Set());

  // ブロック・ブロック解除の後にも呼ぶ(今の動きに合わせて一覧を読み直す)。
  const refreshLists = async () => {
    const [bannedResult, membersResult] = await Promise.all([
      listBannedParticipants(locale),
      listRoomMembersFromModal(locale),
    ]);
    if (bannedResult.ok) {
      setBanListError(null);
      setBannedParticipants(bannedResult.data);
    } else {
      setBanListError(bannedResult.error);
    }
    if (membersResult.ok) {
      setMemberListError(null);
      setMembers(membersResult.data);
    } else {
      setMemberListError(membersResult.error);
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [bannedResult, membersResult] = await Promise.all([
        listBannedParticipants(locale),
        listRoomMembersFromModal(locale),
      ]);
      if (cancelled) return;
      if (bannedResult.ok) setBannedParticipants(bannedResult.data);
      else setBanListError(bannedResult.error);
      if (membersResult.ok) setMembers(membersResult.data);
      else setMemberListError(membersResult.error);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleKick = async (occupant: AdminOccupant) => {
    if (!window.confirm(t("admin.forceLeaveConfirm", { name: occupant.name })))
      return;
    setKickError(null);
    setKickingId(occupant.id);
    const result = await kickParticipantFromModal(
      roomId,
      occupant.id,
      occupant.userId,
      locale,
    );
    setKickingId(null);
    if (!result.ok) {
      setKickError(result.error);
      return;
    }
    if (result.warning) setKickError(result.warning);
    // ブロックできれば行はすぐ「ブロック中」に変わるが、本人確認ができず
    // ブロックされなかった時は、presence から消えるまで数秒「オンライン」
    // のまま残るため、その間もう一度押せないようにする。
    setKickedIds((prev) => new Set(prev).add(occupant.id));
    await refreshLists();
  };

  // オフラインの相手のブロック(2026-12追加)。handleKickと違い、LiveKit上の
  // 本人確認は行えない(つながっていないため)ので、別のサーバーアクション
  // (blockMemberFromModal)を呼ぶ。
  const handleBlockOffline = async (userId: string, name: string | null) => {
    if (
      !window.confirm(
        t("room.occupantsBlockOfflineConfirm", { name: name ?? t("admin.unnamed") }),
      )
    )
      return;
    setKickError(null);
    setBlockingUserId(userId);
    const result = await blockMemberFromModal(userId, locale);
    setBlockingUserId(null);
    if (!result.ok) {
      setKickError(result.error);
      return;
    }
    await refreshLists();
  };

  const handleUnban = async (participant: BannedParticipant) => {
    setUnbanError(null);
    setUnbanningUserId(participant.userId);
    const result = await unbanParticipantFromModal(participant.userId, locale);
    setUnbanningUserId(null);
    if (!result.ok) {
      setUnbanError(result.error);
      return;
    }
    await refreshLists();
  };

  // occupants(今いる人)・members(入ったことがある人)・bannedParticipants
  // (ブロック中の人)をuserIdで突き合わせ、1つの一覧にする。状態の優先度は
  // ブロック中 > オンライン > オフライン(ブロック中なら、たとえpresence上は
  // まだ在室表示でも「ブロック中」として出す)。
  const rows = useMemo(() => {
    const bannedByUserId = new Map(bannedParticipants.map((b) => [b.userId, b]));
    const occupantByUserId = new Map(
      occupants.filter((o) => o.userId).map((o) => [o.userId as string, o]),
    );
    const memberByUserId = new Map(members.map((m) => [m.userId, m]));

    const result: OccupantRow[] = [];
    const seenUserIds = new Set<string>();

    // 自分(自分は常にoccupantsに含まれ、account_members・banned_participants
    // のいずれにも載らない)。
    const self = occupants.find((o) => o.isSelf);
    if (self) {
      result.push({
        key: self.id,
        name: self.name,
        isSelf: true,
        status: "online",
        lastAccessedAt: null,
        micOn: self.micOn,
        inCall: self.inCall,
        occupant: self,
        bannedParticipant: null,
      });
      if (self.userId) seenUserIds.add(self.userId);
    }

    // userIdを持つ全員(occupants・members・bannedParticipants の和集合)。
    const allUserIds = new Set<string>([
      ...occupantByUserId.keys(),
      ...memberByUserId.keys(),
      ...bannedByUserId.keys(),
    ]);
    allUserIds.forEach((userId) => {
      if (seenUserIds.has(userId)) return;
      seenUserIds.add(userId);
      const occupant = occupantByUserId.get(userId) ?? null;
      const member = memberByUserId.get(userId) ?? null;
      const banned = bannedByUserId.get(userId) ?? null;
      const status: RowStatus = banned ? "blocked" : occupant ? "online" : "offline";
      result.push({
        key: userId,
        name: occupant?.name ?? member?.displayName ?? banned?.displayName ?? null,
        isSelf: false,
        status,
        lastAccessedAt: member?.lastAccessedAt ?? null,
        micOn: occupant?.micOn ?? false,
        inCall: occupant?.inCall ?? false,
        occupant,
        bannedParticipant: banned,
      });
    });

    // userIdを持たないoccupant(presence上の自己申告値が無い場合。本来は
    // 全員ログイン済みのはずだが、PlayerState.userIdの型が任意のため保険)。
    occupants
      .filter((o) => !o.isSelf && !o.userId)
      .forEach((o) => {
        result.push({
          key: o.id,
          name: o.name,
          isSelf: false,
          status: "online",
          lastAccessedAt: null,
          micOn: o.micOn,
          inCall: o.inCall,
          occupant: o,
          bannedParticipant: null,
        });
      });

    result.sort((a, b) => {
      if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
      const aOnline = a.status === "online";
      const bOnline = b.status === "online";
      if (aOnline !== bOnline) return aOnline ? -1 : 1;
      if (aOnline && bOnline) {
        return (a.name ?? "").localeCompare(b.name ?? "", "ja");
      }
      // オフライン・ブロック中:最終ログインの新しい順(無いものは最後)。
      if (a.lastAccessedAt && b.lastAccessedAt) {
        return b.lastAccessedAt.localeCompare(a.lastAccessedAt);
      }
      if (a.lastAccessedAt) return -1;
      if (b.lastAccessedAt) return 1;
      return 0;
    });

    return result;
  }, [occupants, members, bannedParticipants]);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 px-4"
      onClick={onClose}
    >
      <div
        className="max-h-[80vh] w-full max-w-sm overflow-y-auto rounded-xl bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-800">
            {t("room.occupantsModalTitle")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label={t("common.close")}
          >
            ✕
          </button>
        </div>

        <p className="mb-3 text-xs text-slate-500">
          {t("room.occupantsModalCount", { count: String(occupants.length) })}
        </p>

        {kickError && <p className="mb-2 text-xs text-red-600">{kickError}</p>}
        {unbanError && <p className="mb-2 text-xs text-red-600">{unbanError}</p>}
        {banListError && (
          <p className="mb-2 text-xs text-red-600">{banListError}</p>
        )}
        {memberListError && (
          <p className="mb-2 text-xs text-red-600">{memberListError}</p>
        )}

        <ul className="space-y-1">
          {rows.map((row) => (
            <li
              key={row.key}
              className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700"
            >
              <span className="min-w-0">
                <span className="flex min-w-0 items-center gap-1">
                  <span className="min-w-0 truncate">
                    {row.name ?? t("admin.unnamed")}
                  </span>
                  {row.isSelf && (
                    <span className="text-xs text-slate-400">
                      {t("room.occupantsModalSelfTag")}
                    </span>
                  )}
                </span>
                <span className="block text-xs text-slate-400">
                  {row.status === "online" && t("room.occupantsOnline")}
                  {row.status === "blocked" && t("room.occupantsBlocked")}
                  {row.status === "offline" && t("room.occupantsOffline")}
                  {row.status !== "online" && row.lastAccessedAt && (
                    <>
                      {" · "}
                      {t("room.occupantsLastLogin", {
                        date: formatLastAccessedAt(row.lastAccessedAt),
                      })}
                    </>
                  )}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5 text-xs text-slate-400">
                {row.micOn && <span title={t("settings.micLabel")}>🎤</span>}
                {row.inCall && (
                  <span title={t("room.occupantsModalInCallTag")}>📹</span>
                )}
                {!row.isSelf && row.status === "online" && row.occupant && (
                  <button
                    type="button"
                    onClick={() => handleKick(row.occupant as AdminOccupant)}
                    disabled={
                      kickingId === row.occupant.id ||
                      kickedIds.has(row.occupant.id)
                    }
                    className="shrink-0 rounded border border-red-200 px-2 py-0.5 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {kickingId === row.occupant.id
                      ? t("common.processing")
                      : t("room.occupantsBlock")}
                  </button>
                )}
                {!row.isSelf && row.status === "offline" && (
                  <button
                    type="button"
                    onClick={() => handleBlockOffline(row.key, row.name)}
                    disabled={blockingUserId === row.key}
                    className="shrink-0 rounded border border-red-200 px-2 py-0.5 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {blockingUserId === row.key
                      ? t("common.processing")
                      : t("room.occupantsBlock")}
                  </button>
                )}
                {!row.isSelf && row.status === "blocked" && row.bannedParticipant && (
                  <button
                    type="button"
                    onClick={() =>
                      handleUnban(row.bannedParticipant as BannedParticipant)
                    }
                    disabled={unbanningUserId === row.bannedParticipant.userId}
                    className="shrink-0 rounded border border-slate-300 px-2 py-0.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {unbanningUserId === row.bannedParticipant.userId
                      ? t("common.processing")
                      : t("room.occupantsUnblock")}
                  </button>
                )}
              </span>
            </li>
          ))}
          {rows.length === 0 && (
            <li className="py-4 text-center text-xs text-slate-400">
              {t("room.occupantsModalEmpty")}
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}
