import { RoomServiceClient } from "livekit-server-sdk";
import type { createServiceRoleClient } from "@/lib/supabase/serviceRole";
import {
  DEFAULT_LIVEKIT_SERVER_ID,
  LIVEKIT_SERVERS,
  type LivekitServerConfig,
} from "@/lib/livekitServers";
import { PLANS, type PlanId } from "@/lib/types";

// ②-b段階②(docs/livekit-room-placement-plan.md 3節)。入室のたびに、この
// ルームが実際に使うべき物理LiveKitサーバーを(0)pin→(a)found→(b)claim→
// (c)reservedの順に決める。app/api/livekit-token/route.tsから呼ばれる。

// (b)ケースA(直近この秒数以内)の新しさのしきい値。SQL関数
// claim_livekit_room_server(supabase/migrations/2026-11-28_livekit_room_placement.sql)
// のp_race_window_secondsの既定値(90)と同じにする。どちらも「2人がほぼ
// 同時に(c)に到達した時に同じ台へ揃える」ための時間であり、ずれると
// 揃わなくなる。
const CLAIM_RECENT_WINDOW_SECONDS = 90;

// (b)ケースB(90秒より古いが、この秒数以内)の新しさのしきい値(12時間)。
const CLAIM_STALE_WINDOW_SECONDS = 12 * 60 * 60;

// LiveKit本体への問い合わせ1回あたりの時間の上限(秒)。
// RoomServiceClientのClientOptions.requestTimeoutはTwirpRPC内部で秒として
// 使われる(node_modules/livekit-server-sdk/dist/TwirpRPC.jsのdefaultTimeoutSeconds
// =10を上書きする値であり、ミリ秒ではない)。
const LIVEKIT_REQUEST_TIMEOUT_SECONDS = 3;

const ROOM_NAME_PREFIX = "avatar-room-";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ServiceRoleClient = ReturnType<typeof createServiceRoleClient>;

export type ResolvedLivekitServerVia =
  | "pin"
  | "found"
  | "claim-recent"
  | "claim-unreachable"
  | "reserved"
  | "fallback";

export type ResolveRoomLivekitServerResult = {
  serverId: string;
  url: string | undefined;
  apiKey: string | undefined;
  apiSecret: string | undefined;
  decidedVia: ResolvedLivekitServerVia;
  elapsedMs: number;
  unreachableServerIds: string[];
};

function isKnownServerId(serverId: string): boolean {
  return LIVEKIT_SERVERS.some((s) => s.id === serverId);
}

function credentialsFor(serverId: string): {
  url: string | undefined;
  apiKey: string | undefined;
  apiSecret: string | undefined;
} {
  const config = LIVEKIT_SERVERS.find((s) => s.id === serverId);
  if (!config) return { url: undefined, apiKey: undefined, apiSecret: undefined };
  return {
    url: process.env[config.urlEnv],
    apiKey: process.env[config.apiKeyEnv],
    apiSecret: process.env[config.apiSecretEnv],
  };
}

// 台ごとに1回だけ作って使う、問い合わせ用のRoomServiceClient
// (決めたこと(3): 3秒でタイムアウトする)。環境変数が無い(設定ミス)場合は
// nullを返し、呼び出し側で「応答しなかった台」として扱う。
function roomServiceFor(config: LivekitServerConfig): RoomServiceClient | null {
  const url = process.env[config.urlEnv];
  const apiKey = process.env[config.apiKeyEnv];
  const apiSecret = process.env[config.apiSecretEnv];
  if (!url || !apiKey || !apiSecret) return null;
  return new RoomServiceClient(url, apiKey, apiSecret, {
    requestTimeout: LIVEKIT_REQUEST_TIMEOUT_SECONDS,
  });
}

function pickFirstInServerOrder(serverIds: string[]): string {
  const match = LIVEKIT_SERVERS.find((s) => serverIds.includes(s.id));
  return match ? match.id : serverIds[0];
}

// (0) accounts.livekit_server_pinを読む。LIVEKIT_SERVERSに無いidだった
// 場合は、黙ってnode-1にせず警告を出して「指定なし」として扱う。
async function resolveAccountPin(
  serviceRoleClient: ServiceRoleClient,
  accountId: string,
): Promise<string | null> {
  try {
    const { data, error } = await serviceRoleClient
      .from("accounts")
      .select("livekit_server_pin")
      .eq("id", accountId)
      .maybeSingle();
    if (error) {
      // eslint-disable-next-line no-console
      console.error(
        "[livekit-placement] accounts.livekit_server_pinの取得に失敗しました",
        error,
      );
      return null;
    }
    const pin = data?.livekit_server_pin ?? null;
    if (!pin) return null;
    if (!isKnownServerId(pin)) {
      // eslint-disable-next-line no-console
      console.warn(
        "[livekit-placement] livekit_server_pinがLIVEKIT_SERVERSに無いidでした。指定は無かったものとして扱います",
        { accountId, pin },
      );
      return null;
    }
    return pin;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      "[livekit-placement] accounts.livekit_server_pinの取得で予期しない失敗がありました",
      err,
    );
    return null;
  }
}

// (a) このルームの名前だけを全台に並行で聞く(listRooms()の全件取得は
// ここでは使わない。それは(c)に進んだ時だけ)。
async function findRoomAcrossServers(
  roomName: string,
): Promise<{ foundServerIds: string[]; unreachableServerIds: string[] }> {
  const settled = await Promise.allSettled(
    LIVEKIT_SERVERS.map(async (config) => {
      const roomService = roomServiceFor(config);
      if (!roomService) throw new Error("notConfigured");
      const rooms = await roomService.listRooms([roomName]);
      return rooms.length > 0;
    }),
  );

  const foundServerIds: string[] = [];
  const unreachableServerIds: string[] = [];
  settled.forEach((result, index) => {
    const serverId = LIVEKIT_SERVERS[index].id;
    if (result.status === "fulfilled") {
      if (result.value) foundServerIds.push(serverId);
      return;
    }
    unreachableServerIds.push(serverId);
    // eslint-disable-next-line no-console
    console.error(
      "[livekit-placement] listRooms([roomName])に失敗しました(応答しなかった台として扱います)",
      { serverId, reason: result.reason },
    );
  });

  return { foundServerIds, unreachableServerIds };
}

// (b) livekit_room_claimsを1行読む。記録されたserver_idがLIVEKIT_SERVERSに
// 無ければ、警告を出して記録は無かったことにする。
async function readClaim(
  serviceRoleClient: ServiceRoleClient,
  roomId: string,
): Promise<{ serverId: string; lastUsedAt: Date } | null> {
  try {
    const { data, error } = await serviceRoleClient
      .from("livekit_room_claims")
      .select("server_id, last_used_at")
      .eq("room_id", roomId)
      .maybeSingle();
    if (error) {
      // eslint-disable-next-line no-console
      console.error(
        "[livekit-placement] livekit_room_claimsの取得に失敗しました",
        error,
      );
      return null;
    }
    if (!data) return null;
    if (!isKnownServerId(data.server_id)) {
      // eslint-disable-next-line no-console
      console.warn(
        "[livekit-placement] livekit_room_claims.server_idがLIVEKIT_SERVERSに無いidでした。記録は無かったものとして扱います",
        { roomId, serverId: data.server_id },
      );
      return null;
    }
    return { serverId: data.server_id, lastUsedAt: new Date(data.last_used_at) };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      "[livekit-placement] livekit_room_claimsの取得で予期しない失敗がありました",
      err,
    );
    return null;
  }
}

// (0)(a)(b)で台が決まった後に呼ぶ。失敗してもconsole.errorを出すだけで、
// 既に決めた台はそのまま使う(決めたこと(9))。
async function touchClaim(
  serviceRoleClient: ServiceRoleClient,
  roomId: string,
  serverId: string,
): Promise<void> {
  try {
    const { error } = await serviceRoleClient.rpc("touch_livekit_room_claim", {
      p_room_id: roomId,
      p_server_id: serverId,
    });
    if (error) {
      // eslint-disable-next-line no-console
      console.error(
        "[livekit-placement] touch_livekit_room_claimの呼び出しに失敗しました",
        error,
      );
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      "[livekit-placement] touch_livekit_room_claimの呼び出しで予期しない失敗がありました",
      err,
    );
  }
}

// (c)で選んだ台を、claim_livekit_room_server経由でlivekit_room_claimsに
// 書き込む(同時に(c)へ到達した場合、先に書き込めた方に揃える)。
// 失敗した場合、または返ってきたserver_idがLIVEKIT_SERVERSに無い場合は、
// 警告/エラーを出すだけで、選んだ台をそのまま使う(決めたこと(9))。
async function claimServerForRoom(
  serviceRoleClient: ServiceRoleClient,
  roomId: string,
  selectedServerId: string,
): Promise<string> {
  try {
    const { data, error } = await serviceRoleClient.rpc(
      "claim_livekit_room_server",
      { p_room_id: roomId, p_server_id: selectedServerId },
    );
    if (error || !data) {
      // eslint-disable-next-line no-console
      console.error(
        "[livekit-placement] claim_livekit_room_serverの呼び出しに失敗しました",
        error,
      );
      return selectedServerId;
    }
    if (!isKnownServerId(data)) {
      // eslint-disable-next-line no-console
      console.warn(
        "[livekit-placement] claim_livekit_room_serverが返したserver_idがLIVEKIT_SERVERSに無いidでした。選んだ台をそのまま使います",
        { roomId, returned: data, selected: selectedServerId },
      );
      return selectedServerId;
    }
    return data;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      "[livekit-placement] claim_livekit_room_serverの呼び出しで予期しない失敗がありました",
      err,
    );
    return selectedServerId;
  }
}

// (c)の2: 集まったroomIdの一覧を、rooms→accountsの2回のselectで引き、
// PLANS[plan].maxPeoplePerRoomを引く。台を選ぶための予約合計にだけ使う値
// であり、入室そのものを断る人数制限には使わない(3節(c)の2、決めたこと)。
async function lookupMaxPeopleByRoomIds(
  serviceRoleClient: ServiceRoleClient,
  roomIds: string[],
): Promise<Map<string, number>> {
  const maxPeopleByRoomId = new Map<string, number>();
  if (roomIds.length === 0) return maxPeopleByRoomId;

  try {
    const { data: rooms, error: roomsError } = await serviceRoleClient
      .from("rooms")
      .select("id, account_id")
      .in("id", roomIds);
    if (roomsError || !rooms) {
      // eslint-disable-next-line no-console
      console.error("[livekit-placement] roomsの一括取得に失敗しました", roomsError);
      return maxPeopleByRoomId;
    }

    const accountIds = Array.from(
      new Set(
        rooms
          .map((r: { account_id: string | null }) => r.account_id)
          .filter((id: string | null): id is string => Boolean(id)),
      ),
    );
    if (accountIds.length === 0) return maxPeopleByRoomId;

    const { data: accounts, error: accountsError } = await serviceRoleClient
      .from("accounts")
      .select("id, plan")
      .in("id", accountIds);
    if (accountsError || !accounts) {
      // eslint-disable-next-line no-console
      console.error(
        "[livekit-placement] accountsの一括取得に失敗しました",
        accountsError,
      );
      return maxPeopleByRoomId;
    }

    const maxPeopleByAccountId = new Map<string, number>();
    for (const account of accounts as Array<{ id: string; plan: PlanId }>) {
      maxPeopleByAccountId.set(account.id, PLANS[account.plan]?.maxPeoplePerRoom ?? 0);
    }

    for (const room of rooms as Array<{ id: string; account_id: string | null }>) {
      if (!room.account_id) continue;
      maxPeopleByRoomId.set(room.id, maxPeopleByAccountId.get(room.account_id) ?? 0);
    }

    return maxPeopleByRoomId;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      "[livekit-placement] 予約計算用のrooms/accounts取得で予期しない失敗がありました",
      err,
    );
    return maxPeopleByRoomId;
  }
}

// (c) 各台にlistRooms()(全件)を並行で聞き、予約合計が最小の台を選ぶ。
// knownUnreachableServerIds((a)で既に応答しなかった台)には聞き直さず、
// 最初から比較から外す(同じ台をもう一度3秒待つのを避けるため。(a)の時点で
// すでにconsole.errorを出しているため、ここでは重ねて出さない)。
// 応答しなかった台は比較から外す。全台応答しなければnullを返し、
// 呼び出し元でDEFAULT_LIVEKIT_SERVER_IDへフォールバックさせる。
async function resolveByReservation(
  serviceRoleClient: ServiceRoleClient,
  knownUnreachableServerIds: string[],
): Promise<{ serverId: string; unreachableServerIds: string[] } | null> {
  const serversToQuery = LIVEKIT_SERVERS.filter(
    (config) => !knownUnreachableServerIds.includes(config.id),
  );

  const settled = await Promise.allSettled(
    serversToQuery.map(async (config) => {
      const roomService = roomServiceFor(config);
      if (!roomService) throw new Error("notConfigured");
      return roomService.listRooms();
    }),
  );

  const unreachableServerIds: string[] = [...knownUnreachableServerIds];
  const roomIdsByServer = new Map<string, string[]>();
  const participantsByServer = new Map<string, number>();

  settled.forEach((result, index) => {
    const serverId = serversToQuery[index].id;
    if (result.status !== "fulfilled") {
      unreachableServerIds.push(serverId);
      // eslint-disable-next-line no-console
      console.error(
        "[livekit-placement] listRooms()に失敗しました(予約の計算から外します)",
        { serverId, reason: result.reason },
      );
      return;
    }

    const roomIds: string[] = [];
    let participants = 0;
    for (const room of result.value) {
      participants += room.numParticipants;
      if (!room.name.startsWith(ROOM_NAME_PREFIX)) continue;
      const candidateRoomId = room.name.slice(ROOM_NAME_PREFIX.length);
      if (!UUID_PATTERN.test(candidateRoomId)) continue;
      roomIds.push(candidateRoomId);
    }
    roomIdsByServer.set(serverId, roomIds);
    participantsByServer.set(serverId, participants);
  });

  const reachableServerIds = LIVEKIT_SERVERS.map((s) => s.id).filter(
    (id) => !unreachableServerIds.includes(id),
  );
  if (reachableServerIds.length === 0) return null;

  const allRoomIds = Array.from(
    new Set(Array.from(roomIdsByServer.values()).flat()),
  );
  const maxPeopleByRoomId = await lookupMaxPeopleByRoomIds(
    serviceRoleClient,
    allRoomIds,
  );

  let bestServerId = reachableServerIds[0];
  let bestReserved = Infinity;
  let bestParticipants = Infinity;
  for (const serverId of reachableServerIds) {
    const roomIds = roomIdsByServer.get(serverId) ?? [];
    const reserved = roomIds.reduce(
      (sum, roomId) => sum + (maxPeopleByRoomId.get(roomId) ?? 0),
      0,
    );
    const participants = participantsByServer.get(serverId) ?? 0;
    if (
      reserved < bestReserved ||
      (reserved === bestReserved && participants < bestParticipants)
    ) {
      bestServerId = serverId;
      bestReserved = reserved;
      bestParticipants = participants;
    }
  }

  return { serverId: bestServerId, unreachableServerIds };
}

function buildResult(
  serverId: string,
  decidedVia: ResolvedLivekitServerVia,
  startedAt: number,
  unreachableServerIds: Set<string>,
): ResolveRoomLivekitServerResult {
  const { url, apiKey, apiSecret } = credentialsFor(serverId);
  return {
    serverId,
    url,
    apiKey,
    apiSecret,
    decidedVia,
    elapsedMs: Date.now() - startedAt,
    unreachableServerIds: Array.from(unreachableServerIds),
  };
}

// このルームが実際に使うべき物理LiveKitサーバーを決める
// (docs/livekit-room-placement-plan.md 3節の(0)→(a)→(b)→(c))。
// serviceRoleClientは呼び出し元(app/api/livekit-token/route.ts)で1回だけ
// 作ったものを渡してもらう(決めたこと(2))。
export async function resolveRoomLivekitServer(
  serviceRoleClient: ServiceRoleClient,
  accountId: string,
  roomId: string,
): Promise<ResolveRoomLivekitServerResult> {
  const startedAt = Date.now();

  // roomIdの形の確かめ(直し3、2026-11-29追加)。app/api/livekit-token/route.ts
  // 側ではUUIDの形を確かめていないため、ここで確かめる。形が違う場合は
  // データベースにもLiveKitにも一切問い合わせず、既定の台にフォールバックする。
  if (!UUID_PATTERN.test(roomId)) {
    // eslint-disable-next-line no-console
    console.warn("[livekit-placement] roomIdがUUIDの形ではありません", { roomId });
    return buildResult(
      DEFAULT_LIVEKIT_SERVER_ID,
      "fallback",
      startedAt,
      new Set<string>(),
    );
  }

  const roomName = `${ROOM_NAME_PREFIX}${roomId}`;
  const unreachableServerIds = new Set<string>();

  try {
    // (0) pin
    const pinServerId = await resolveAccountPin(serviceRoleClient, accountId);
    if (pinServerId) {
      await touchClaim(serviceRoleClient, roomId, pinServerId);
      return buildResult(pinServerId, "pin", startedAt, unreachableServerIds);
    }

    // (a) found
    const { foundServerIds, unreachableServerIds: unreachableA } =
      await findRoomAcrossServers(roomName);
    unreachableA.forEach((id) => unreachableServerIds.add(id));

    if (foundServerIds.length > 0) {
      if (foundServerIds.length > 1) {
        // eslint-disable-next-line no-console
        console.warn(
          "[livekit-placement] このルームが複数の台で同時に見つかりました(異常ケース)",
          { roomId, foundServerIds },
        );
      }
      const serverId = pickFirstInServerOrder(foundServerIds);
      await touchClaim(serviceRoleClient, roomId, serverId);
      return buildResult(serverId, "found", startedAt, unreachableServerIds);
    }

    // (b) claim
    const claim = await readClaim(serviceRoleClient, roomId);
    if (claim) {
      const ageSeconds = (Date.now() - claim.lastUsedAt.getTime()) / 1000;
      if (ageSeconds <= CLAIM_RECENT_WINDOW_SECONDS) {
        await touchClaim(serviceRoleClient, roomId, claim.serverId);
        return buildResult(
          claim.serverId,
          "claim-recent",
          startedAt,
          unreachableServerIds,
        );
      }
      if (
        ageSeconds <= CLAIM_STALE_WINDOW_SECONDS &&
        unreachableServerIds.has(claim.serverId)
      ) {
        await touchClaim(serviceRoleClient, roomId, claim.serverId);
        return buildResult(
          claim.serverId,
          "claim-unreachable",
          startedAt,
          unreachableServerIds,
        );
      }
    }

    // (c) reserved
    const reservation = await resolveByReservation(
      serviceRoleClient,
      Array.from(unreachableServerIds),
    );
    if (reservation) {
      reservation.unreachableServerIds.forEach((id) =>
        unreachableServerIds.add(id),
      );
      const claimedServerId = await claimServerForRoom(
        serviceRoleClient,
        roomId,
        reservation.serverId,
      );
      return buildResult(
        claimedServerId,
        "reserved",
        startedAt,
        unreachableServerIds,
      );
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      "[livekit-placement] 台の振り分け処理中に予期しない失敗がありました。既定の台にフォールバックします",
      err,
    );
  }

  // (9) 全台が応答しない/決められない場合は、既定サーバーにフォールバックし、
  // 入室そのものは止めない。
  return buildResult(
    DEFAULT_LIVEKIT_SERVER_ID,
    "fallback",
    startedAt,
    unreachableServerIds,
  );
}
