import { NextResponse } from "next/server";
import { RoomServiceClient } from "livekit-server-sdk";
import { createClient } from "@/lib/supabase/server";
import { resolveUserRouteState } from "@/lib/authRouting";
import { LIVEKIT_SERVERS } from "@/lib/livekitServers";

// マスター画面のダッシュボードで、ルームがどのサーバーで開いているかを
// 知るための API(2026-11-29)。段階④(人数が目安を超えた時の警告)でも
// 使う予定。データベースには書き込まない。

export const dynamic = "force-dynamic";

const ROOM_NAME_PREFIX = "avatar-room-";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIVEKIT_REQUEST_TIMEOUT_SECONDS = 3;

type RoomCount = { roomId: string; numParticipants: number };

type ServerPlacementResult = {
  id: string;
  label: string;
  reachable: boolean;
  rooms: RoomCount[];
};

async function fetchServerRooms(
  server: (typeof LIVEKIT_SERVERS)[number],
): Promise<ServerPlacementResult> {
  const url = process.env[server.urlEnv];
  const apiKey = process.env[server.apiKeyEnv];
  const apiSecret = process.env[server.apiSecretEnv];
  if (!url || !apiKey || !apiSecret) {
    console.error("[livekit-placement-master] 環境変数が不足しています", {
      serverId: server.id,
      reason: "missing-env",
    });
    return { id: server.id, label: server.label, reachable: false, rooms: [] };
  }

  const roomService = new RoomServiceClient(url, apiKey, apiSecret, {
    requestTimeout: LIVEKIT_REQUEST_TIMEOUT_SECONDS,
  });

  try {
    const rooms = await roomService.listRooms();
    const roomCounts: RoomCount[] = [];
    for (const room of rooms) {
      if (!room.name.startsWith(ROOM_NAME_PREFIX)) continue;
      const candidateRoomId = room.name.slice(ROOM_NAME_PREFIX.length);
      if (!UUID_PATTERN.test(candidateRoomId)) continue;
      roomCounts.push({
        roomId: candidateRoomId,
        numParticipants: room.numParticipants,
      });
    }
    return { id: server.id, label: server.label, reachable: true, rooms: roomCounts };
  } catch (err) {
    console.error("[livekit-placement-master] listRoomsに失敗しました", {
      serverId: server.id,
      reason: err instanceof Error ? err.message : String(err),
    });
    return { id: server.id, label: server.label, reachable: false, rooms: [] };
  }
}

export async function GET() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "認証が必要です" }, { status: 401 });
  }

  const state = await resolveUserRouteState(supabase, user.id);
  if (!state.isMaster) {
    return NextResponse.json({ error: "権限がありません" }, { status: 403 });
  }

  const results = await Promise.allSettled(
    LIVEKIT_SERVERS.map((server) => fetchServerRooms(server)),
  );

  const servers: ServerPlacementResult[] = results.map((result, i) => {
    if (result.status === "fulfilled") return result.value;
    const server = LIVEKIT_SERVERS[i];
    console.error("[livekit-placement-master] 予期しない失敗がありました", {
      serverId: server.id,
      reason: result.reason instanceof Error ? result.reason.message : String(result.reason),
    });
    return { id: server.id, label: server.label, reachable: false, rooms: [] };
  });

  return NextResponse.json({ servers, fetchedAt: Date.now() });
}
