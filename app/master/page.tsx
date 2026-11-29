import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveUserRouteState } from "@/lib/authRouting";
import { fetchAccountRoomCard } from "@/lib/roomListEntries";
import {
  PLANS,
  NEW_ITEM_SIZE,
  MAP_WIDTH,
  MAP_HEIGHT,
  type PlanId,
  type Room,
  type MapTemplate,
  type Obstacle,
  type MeetingZone,
  type WarpPoint,
  type PlacedObject,
  type LogoZone,
  type Rect,
  type TemplateObjectImage,
  type AccountSummary,
  type Announcement,
  type BugReport,
  type BugReportStatus,
} from "@/lib/types";
import MasterDashboard from "./MasterDashboard";

// マスター画面。is_master=trueのアカウントだけがアクセスできる、
// プラットフォーム全体の集計とテンプレート編集を行う画面。
export default async function MasterPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const state = await resolveUserRouteState(supabase, user.id);
  if (!state.isMaster) redirect("/");

  // 2段階認証(MFA)を設定済みのマスターアカウントは、このセッションで
  // まだ確認コードの入力(aal2への昇格)を済ませていなければ
  // チャレンジ画面へ回す。MFA自体は任意設定のため、未設定なら
  // nextLevelもaal1のままでここはスキップされる。
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal && aal.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
    redirect("/master/mfa-challenge");
  }

  // 段階E-4(2026-11-25)。「ルームへ」リンク用。以前は自分自身の招待URL
  // 経由(/?invite=トークン)でルーム入室画面へ進んでいたが、/?room=
  // 自分のルームIDでも同じ場所(renderMemberRoomJoinの!entryブロック→
  // 本人確認一致→renderRoomJoin、E-1の持ち主の経路)へ到達することを
  // 確認できたため、こちらに変更する。選び方はlib/roomListEntries.tsの
  // fetchAccountRoomCardと同じ関数を使う(取得に失敗した場合は"failed"が
  // 返り、ownRoomIdはnullのままになるため、リンク自体を出さない)。
  let ownRoomId: string | null = null;
  if (state.type !== "no-account") {
    const ownCard = await fetchAccountRoomCard(supabase, state.accountId, "own");
    if (ownCard !== "failed") {
      ownRoomId = ownCard.roomId;
    }
  }

  // マスター権限を持つユーザーが所有するアカウントは、集計上は課金対象の
  // 一般テナントとして扱わない(運用担当者自身のアカウントのため)。
  const { data: masterProfileRows } = await supabase
    .from("profiles")
    .select("user_id")
    .eq("is_master", true);
  const masterUserIds = new Set(
    (masterProfileRows ?? []).map((p) => p.user_id),
  );

  const { data: accountRows } = await supabase
    .from("accounts")
    .select(
      "id, name, plan, owner_user_id, livekit_server_id, livekit_server_pin, created_at, trial_ends_at",
    )
    .order("created_at", { ascending: false });

  const masterAccountIds = new Set(
    (accountRows ?? [])
      .filter((a) => masterUserIds.has(a.owner_user_id))
      .map((a) => a.id),
  );

  const planCounts: Record<PlanId, number> = {
    free: 0,
    light: 0,
    standard: 0,
    pro: 0,
  };
  let subscriptionTotalYen = 0;

  // トライアル中(無料TRIAL_DAYS日間、plan='standard'・trial_ends_atが未来)の
  // アカウント数。トライアル中はplanが'standard'になるが実際の契約が
  // あるわけではない(app/plan/actions.ts参照)ため、下の有料プラン集計
  // には含めず別枠で数える。
  const now = Date.now();
  const trialCount = (accountRows ?? []).filter((a) => {
    if (masterAccountIds.has(a.id)) return false;
    return !!a.trial_ends_at && new Date(a.trial_ends_at).getTime() > now;
  }).length;

  // プランごとの登録者数(Free/Light/Standard/Pro)は、DB(accounts.plan)を
  // 正として数える(マスター自身のアカウントは運用担当者のものなので除外、
  // トライアル中のアカウントは上のtrialCountで別枠集計のためここでは除く)。
  // 「サブスク合計金額」は現行料金(PLANS[plan].priceYen)ベースの概算であり、
  // 値上げ前の旧価格のまま据え置かれている契約者がいる場合は実額とズレうる。
  (accountRows ?? []).forEach((a) => {
    if (masterAccountIds.has(a.id)) return;
    const isTrialing =
      !!a.trial_ends_at && new Date(a.trial_ends_at).getTime() > now;
    if (isTrialing) return;
    const plan = a.plan as PlanId;
    if (!(plan in planCounts)) return;
    planCounts[plan] += 1;
    if (plan !== "free") {
      subscriptionTotalYen += PLANS[plan]?.priceYen ?? 0;
    }
  });

  // アカウント一覧(サーバー割り当て変更UI用)。ownerのメールアドレスは
  // profiles側にしかないため、accounts.owner_user_id経由で別途取得して
  // JS側で突き合わせる(accounts→profilesの向きにFKが無くPostgRESTの
  // ネストselectが使えないため)。同じ取得結果を使って、マスター保有
  // アカウント(masterAccountIds)に属するプロフィール(管理者・ゲスト問わず)
  // を「登録者数」から除外する。
  const { data: ownerProfileRows } = await supabase
    .from("profiles")
    .select("user_id, email, account_id");
  const ownerEmailByUserId = new Map(
    (ownerProfileRows ?? []).map((p) => [p.user_id, p.email ?? ""]),
  );
  const totalProfiles = (ownerProfileRows ?? []).filter(
    (p) => !p.account_id || !masterAccountIds.has(p.account_id),
  ).length;
  const accounts: AccountSummary[] = (accountRows ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    plan: a.plan as PlanId,
    ownerEmail: ownerEmailByUserId.get(a.owner_user_id) ?? "",
    livekitServerId: a.livekit_server_id,
    livekitServerPin: a.livekit_server_pin,
    createdAt: a.created_at,
  }));

  const { data: roomRows } = await supabase
    .from("rooms")
    .select("id, account_id, template_id, name, preview_image");
  const rooms: Room[] = (roomRows ?? []).map((r) => ({
    id: r.id,
    accountId: r.account_id,
    templateId: r.template_id,
    name: r.name,
    previewImage: r.preview_image,
  }));

  const { data: appSettings } = await supabase
    .from("app_settings")
    .select(
      "avatar_size_px, maintenance_enabled, maintenance_starts_at, maintenance_ends_at",
    )
    .eq("id", "default")
    .maybeSingle();

  const { data: announcementRows } = await supabase
    .from("announcements")
    .select("id, title, body, title_en, body_en, published_at")
    .order("published_at", { ascending: false })
    .order("created_at", { ascending: false });
  const announcements: Announcement[] = (announcementRows ?? []).map((a) => ({
    id: a.id,
    title: a.title,
    body: a.body,
    titleEn: a.title_en,
    bodyEn: a.body_en,
    publishedAt: a.published_at,
  }));

  const { data: bugReportRows } = await supabase
    .from("bug_reports")
    .select(
      "id, reporter_name, category, issue_type, description, occurred_at, reproducibility, repro_steps, status, created_at, is_read",
    )
    .order("created_at", { ascending: false });
  const bugReports: (BugReport & { unread: boolean })[] = (
    bugReportRows ?? []
  ).map((r) => ({
    id: r.id,
    reporterName: r.reporter_name,
    category: r.category,
    issueType: r.issue_type,
    description: r.description,
    occurredAt: r.occurred_at,
    reproducibility: r.reproducibility,
    reproSteps: r.repro_steps,
    status: (r.status as BugReportStatus) ?? "未対応",
    createdAt: r.created_at,
    unread: !r.is_read,
  }));

  const { data: templateRows } = await supabase
    .from("templates")
    .select(
      "id, name, background_image_url, thumbnail_image_url, obstacles, meeting_area, warp_points, map_width, map_height, spawn_x, spawn_y, object_library, placed_objects, camera_boundary, logo_zones, default_logo_image_url",
    )
    .order("created_at", { ascending: true });

  const templates: MapTemplate[] = (templateRows ?? []).map((t) => {
    const rawObstacles = Array.isArray(t.obstacles) ? t.obstacles : [];
    const obstacles: Obstacle[] = rawObstacles.map(
      (o: Partial<Obstacle>, i: number) => ({
        id: o.id ?? `obstacle-${i}`,
        x: o.x ?? 0,
        y: o.y ?? 0,
        width: o.width ?? NEW_ITEM_SIZE,
        height: o.height ?? NEW_ITEM_SIZE,
        label: o.label ?? "🧱 壁",
        rotation: o.rotation ?? 0,
      }),
    );

    const rawZones = Array.isArray(t.meeting_area) ? t.meeting_area : [];
    const meetingZones: MeetingZone[] = rawZones.map(
      (z: Partial<MeetingZone>, i: number) => ({
        id: z.id ?? `meeting-${i}`,
        x: z.x ?? 0,
        y: z.y ?? 0,
        width: z.width ?? NEW_ITEM_SIZE,
        height: z.height ?? NEW_ITEM_SIZE,
        label: z.label ?? "ミーティングエリア",
        kind: z.kind ?? "meeting",
      }),
    );

    const rawWarpPoints = Array.isArray(t.warp_points) ? t.warp_points : [];
    const warpPoints: WarpPoint[] = rawWarpPoints
      .filter(
        (w: Partial<WarpPoint>) =>
          w.channel === "A" ||
          w.channel === "B" ||
          w.channel === "C" ||
          w.channel === "D",
      )
      .map((w: Partial<WarpPoint>, i: number) => ({
        id: w.id ?? `warp-${i}`,
        channel: w.channel as "A" | "B" | "C" | "D",
        x: w.x ?? 0,
        y: w.y ?? 0,
        label: w.label ?? "",
      }));

    const rawObjectLibrary = Array.isArray(t.object_library)
      ? t.object_library
      : [];
    const objectLibrary: TemplateObjectImage[] = rawObjectLibrary
      .filter((o: Partial<TemplateObjectImage>) => !!o.imageUrl)
      .map((o: Partial<TemplateObjectImage>, i: number) => ({
        id: o.id ?? `object-image-${i}`,
        imageUrl: o.imageUrl as string,
      }));

    const rawPlacedObjects = Array.isArray(t.placed_objects)
      ? t.placed_objects
      : [];
    const placedObjects: PlacedObject[] = rawPlacedObjects
      .filter((o: Partial<PlacedObject>) => !!o.imageUrl)
      .map((o: Partial<PlacedObject>, i: number) => ({
        id: o.id ?? `placed-object-${i}`,
        imageUrl: o.imageUrl as string,
        x: o.x ?? 0,
        y: o.y ?? 0,
        width: o.width ?? NEW_ITEM_SIZE,
        height: o.height ?? NEW_ITEM_SIZE,
        rotation: o.rotation ?? 0,
      }));

    const rawCameraBoundary = t.camera_boundary as Partial<Rect> | null;
    const cameraBoundary: Rect | null =
      rawCameraBoundary &&
      typeof rawCameraBoundary.x === "number" &&
      typeof rawCameraBoundary.y === "number" &&
      typeof rawCameraBoundary.width === "number" &&
      typeof rawCameraBoundary.height === "number"
        ? {
            x: rawCameraBoundary.x,
            y: rawCameraBoundary.y,
            width: rawCameraBoundary.width,
            height: rawCameraBoundary.height,
          }
        : null;

    const rawLogoZones = Array.isArray(t.logo_zones) ? t.logo_zones : [];
    const logoZones: LogoZone[] = rawLogoZones.map(
      (z: Partial<LogoZone>, i: number) => ({
        id: z.id ?? `logo-zone-${i}`,
        x: z.x ?? 0,
        y: z.y ?? 0,
        width: z.width ?? NEW_ITEM_SIZE,
        height: z.height ?? NEW_ITEM_SIZE,
      }),
    );

    return {
      id: t.id,
      name: t.name,
      backgroundImageUrl: t.background_image_url,
      thumbnailImageUrl: t.thumbnail_image_url ?? null,
      obstacles,
      meetingZones,
      warpPoints,
      width: t.map_width ?? MAP_WIDTH,
      height: t.map_height ?? MAP_HEIGHT,
      spawnPoint:
        t.spawn_x != null && t.spawn_y != null
          ? { x: t.spawn_x, y: t.spawn_y }
          : null,
      objectLibrary,
      placedObjects,
      cameraBoundary,
      logoZones,
      defaultLogoImageUrl: t.default_logo_image_url ?? null,
    };
  });

  return (
    <MasterDashboard
      planCounts={planCounts}
      trialCount={trialCount}
      totalProfiles={totalProfiles ?? 0}
      subscriptionTotalYen={subscriptionTotalYen}
      rooms={rooms}
      templates={templates}
      accounts={accounts}
      announcements={announcements}
      bugReports={bugReports}
      maintenance={{
        enabled: appSettings?.maintenance_enabled ?? false,
        startsAt: appSettings?.maintenance_starts_at ?? null,
        endsAt: appSettings?.maintenance_ends_at ?? null,
      }}
      showRoomsLink={state.type !== "no-account"}
      ownRoomId={ownRoomId}
      userEmail={user.email ?? ""}
      avatarSizePx={appSettings?.avatar_size_px ?? 17}
    />
  );
}
