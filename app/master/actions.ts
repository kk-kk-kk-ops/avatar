"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import sharp from "sharp";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/serviceRole";
import { LIVEKIT_SERVERS } from "@/lib/livekitServers";
import type {
  Obstacle,
  MeetingZone,
  WarpPoint,
  PlacedObject,
  TemplateObjectImage,
  LogoZone,
  Rect,
} from "@/lib/types";
import { MAX_LOGO_ZONES, MAX_CAMERA_BOUNDARIES } from "@/lib/types";

// Server Actionからthrowしたエラーは、本番ビルドでは詳細メッセージが
// Next.jsによって「An error occurred in the Server Components render...」
// という汎用文言に置き換えられてしまい、「このテンプレートを使用している
// ルームがあるため削除できません」のような、ユーザーに見せるべき具体的な
// 理由が伝わらなくなる。そのため各アクションはthrowせず、成功/失敗を
// この型で返し、呼び出し側はresult.okを見て表示する。
export type ActionResult = { ok: true } | { ok: false; error: string };

export async function requireMaster() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("is_master")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!profile?.is_master) redirect("/");

  // /master/page.tsxのページ表示をバイパスしてServer Actionを直接
  // 呼ばれた場合(盗まれたセッションCookie等)にも備え、MFA設定済み
  // アカウントはここでもaal2を要求する。
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal && aal.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
    redirect("/master/mfa-challenge");
  }

  return { supabase };
}

// 画像自体はクライアント側からSupabase Storageへ直接アップロード済み
// (uploadTemplateImageClient参照)。ここではURL文字列を受け取ってDBに
// 保存するだけ。
export async function createTemplate(
  name: string,
  backgroundImageUrl: string,
): Promise<ActionResult> {
  const { supabase } = await requireMaster();
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: "テンプレート名を入力してください" };
  if (!backgroundImageUrl)
    return { ok: false, error: "背景画像を選択してください" };

  const { error } = await supabase.from("templates").insert({
    name: trimmed,
    background_image_url: backgroundImageUrl,
  });
  if (error) return { ok: false, error: "テンプレートの作成に失敗しました" };

  revalidatePath("/master");
  return { ok: true };
}

export async function renameTemplate(
  templateId: string,
  name: string,
): Promise<ActionResult> {
  const { supabase } = await requireMaster();
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: "テンプレート名を入力してください" };

  const { error } = await supabase
    .from("templates")
    .update({ name: trimmed })
    .eq("id", templateId);
  if (error) return { ok: false, error: "テンプレート名の変更に失敗しました" };

  revalidatePath("/master");
  return { ok: true };
}

// logoZonesの形(配列・各要素のid/x/y/width/height・件数上限)をここで
// サーバー側として確かめる(クライアント側のaddLogoZone/applyDrag等は
// 正しい形しか作らないはずだが、Server Actionは誰からでも直接呼べるため、
// 他のアイテム種別には無いこの検証をロゴ区画にだけ新設する)。
function isValidLogoZones(value: unknown): value is LogoZone[] {
  if (!Array.isArray(value)) return false;
  if (value.length > MAX_LOGO_ZONES) return false;
  return value.every(
    (z) =>
      typeof z === "object" &&
      z !== null &&
      typeof (z as LogoZone).id === "string" &&
      typeof (z as LogoZone).x === "number" &&
      typeof (z as LogoZone).y === "number" &&
      typeof (z as LogoZone).width === "number" &&
      typeof (z as LogoZone).height === "number",
  );
}

// cameraBoundariesの形(配列・各要素のx/y/width/height・件数上限)をここで
// サーバー側として確かめる(isValidLogoZonesと同じ考え方)。
function isValidCameraBoundaries(value: unknown): value is Rect[] {
  if (!Array.isArray(value)) return false;
  if (value.length > MAX_CAMERA_BOUNDARIES) return false;
  return value.every(
    (r) =>
      typeof r === "object" &&
      r !== null &&
      typeof (r as Rect).x === "number" &&
      typeof (r as Rect).y === "number" &&
      typeof (r as Rect).width === "number" &&
      typeof (r as Rect).height === "number",
  );
}

export async function updateTemplateLayout(
  templateId: string,
  obstacles: Obstacle[],
  meetingZones: MeetingZone[],
  mapWidth: number,
  mapHeight: number,
  spawnPoint: { x: number; y: number } | null,
  warpPoints: WarpPoint[],
  placedObjects: PlacedObject[],
  cameraBoundaries: Rect[],
  logoZones: LogoZone[],
): Promise<ActionResult> {
  const { supabase } = await requireMaster();
  if (!isValidLogoZones(logoZones)) {
    return {
      ok: false,
      error: `ロゴ区画は最大${MAX_LOGO_ZONES}個までです`,
    };
  }
  if (!isValidCameraBoundaries(cameraBoundaries)) {
    return {
      ok: false,
      error: `画面境界は最大${MAX_CAMERA_BOUNDARIES}個までです`,
    };
  }
  const { error } = await supabase
    .from("templates")
    .update({
      obstacles,
      meeting_area: meetingZones,
      map_width: mapWidth,
      map_height: mapHeight,
      spawn_x: spawnPoint?.x ?? null,
      spawn_y: spawnPoint?.y ?? null,
      warp_points: warpPoints,
      placed_objects: placedObjects,
      camera_boundary: cameraBoundaries,
      logo_zones: logoZones,
    })
    .eq("id", templateId);
  if (error) return { ok: false, error: "レイアウトの保存に失敗しました" };

  revalidatePath("/master");
  return { ok: true };
}

// 「オブジェクト登録」ライブラリの更新(登録・削除どちらもクライアント側で
// 配列を組み立てた上でこの1つのアクションを呼ぶ)。壁・エリア等とは異なり、
// レイアウトの「保存」ボタンを待たずに都度即時保存する(背景画像の変更と
// 同じ考え方。エディタを保存せずに閉じても、アップロード済みの登録画像
// 自体は失われないようにするため)。
export async function updateTemplateObjectLibrary(
  templateId: string,
  objectLibrary: TemplateObjectImage[],
): Promise<ActionResult> {
  const { supabase } = await requireMaster();
  const { error } = await supabase
    .from("templates")
    .update({ object_library: objectLibrary })
    .eq("id", templateId);
  if (error)
    return { ok: false, error: "オブジェクトライブラリの更新に失敗しました" };

  revalidatePath("/master");
  return { ok: true };
}

export async function replaceTemplateImage(
  templateId: string,
  backgroundImageUrl: string,
): Promise<ActionResult> {
  const { supabase } = await requireMaster();
  if (!backgroundImageUrl) return { ok: false, error: "画像を選択してください" };

  // サムネイル画像が別途設定済みの場合、背景画像を差し替えてもルーム一覧
  // 等のプレビューはサムネイルを優先し続ける(下のreplaceTemplateThumbnail
  // と同じ優先順位)。
  const { data: template } = await supabase
    .from("templates")
    .select("thumbnail_image_url")
    .eq("id", templateId)
    .maybeSingle();

  const { error } = await supabase
    .from("templates")
    .update({ background_image_url: backgroundImageUrl })
    .eq("id", templateId);
  if (error) return { ok: false, error: "画像の更新に失敗しました" };

  // rooms.preview_imageはテンプレート適用時点の背景画像(またはサムネイル)
  // をコピーしたスナップショットなので、ここで背景画像だけ差し替えても
  // 自動では追従しない。このテンプレートを使っている全ルームのプレビューも
  // 一緒に更新し、admin画面の「現在適用中ルーム」表示が古い画像の
  // ままにならないようにする(2026-09報告のズレ対応)。
  await supabase
    .from("rooms")
    .update({
      preview_image: template?.thumbnail_image_url ?? backgroundImageUrl,
    })
    .eq("template_id", templateId);

  revalidatePath("/master");
  return { ok: true };
}

// サムネイル画像の設定・解除(2026-10追加)。thumbnailImageUrlにnullを
// 渡すと解除(以後は背景画像がそのままサムネイルとして使われる)。
// rooms.preview_imageの追従はreplaceTemplateImageと同じ考え方。
export async function replaceTemplateThumbnail(
  templateId: string,
  thumbnailImageUrl: string | null,
): Promise<ActionResult> {
  const { supabase } = await requireMaster();

  const { data: template } = await supabase
    .from("templates")
    .select("background_image_url")
    .eq("id", templateId)
    .maybeSingle();
  if (!template) return { ok: false, error: "テンプレートが見つかりません" };

  const { error } = await supabase
    .from("templates")
    .update({ thumbnail_image_url: thumbnailImageUrl })
    .eq("id", templateId);
  if (error) return { ok: false, error: "サムネイル画像の更新に失敗しました" };

  await supabase
    .from("rooms")
    .update({
      preview_image: thumbnailImageUrl ?? template.background_image_url,
    })
    .eq("template_id", templateId);

  revalidatePath("/master");
  return { ok: true };
}

export type ReplaceLogoResult =
  | { ok: true; url: string | null }
  | { ok: false; error: string };

// default_logo_image_urlの公開URLから、Storage上のパス(例:
// "logos/xxxx.webp")だけを取り出す。削除(storage.remove)にはバケット内の
// パスが必要なため。形が想定と違えばnullを返し、呼び出し側は削除を
// スキップする(消せなくても致命的ではないため、ここでは失敗にしない)。
function logoPathFromUrl(url: string | null): string | null {
  if (!url) return null;
  const marker = "/template-images/";
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  return url.slice(idx + marker.length);
}

// 前のロゴ画像を削除してよいパスかどうか。"logos/"配下(変換済みの
// ロゴ本体)だけを対象とし、"logos/raw/"配下(アップロード直後の元画像、
// 別の処理が別タイミングで削除・参照している途中の可能性がある)は
// 対象から外す。logoPathFromUrlが形を認識できなかった場合もfalse。
function isDeletableOldLogoPath(path: string | null): path is string {
  return !!path && path.startsWith("logos/") && !path.startsWith("logos/raw/");
}

// ロゴ区画の標準ロゴ画像の登録・解除(2026-11追加)。サムネイル画像と
// 同じく「保存」ボタンを待たず即時保存する。
// - rawPathを渡すと新しい画像として登録する: uploadTemplateLogoRawImage
//   Clientが直接アップロードした"logos/raw/"配下の元画像を、サービス
//   ロールで読み込み、sharpのmetadataで形式を確かめ(png/jpeg/webp以外、
//   SVGを含めて拒否)、長い辺1600px以下に縮め(元が小さければ拡大しない)、
//   WebP(quality 90、透明は保持)にして"logos/"配下へ保存し直し、元画像
//   (raw)を削除する。
// - rawPathにnullを渡すと解除する(default_logo_image_urlをnullにし、
//   それまでの画像があれば削除する)。
export async function replaceTemplateDefaultLogo(
  templateId: string,
  rawPath: string | null,
): Promise<ReplaceLogoResult> {
  const { supabase } = await requireMaster();

  const { data: template } = await supabase
    .from("templates")
    .select("default_logo_image_url")
    .eq("id", templateId)
    .maybeSingle();
  if (!template) return { ok: false, error: "テンプレートが見つかりません" };

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  // TODO: 全環境の差し替えが終わったら右側のフォールバックを削除する
  const serviceRoleKey =
    process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    return { ok: false, error: "Service Roleの設定が不足しています" };
  }
  const serviceClient = createSupabaseClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  if (!rawPath) {
    const oldPath = logoPathFromUrl(template.default_logo_image_url);
    if (isDeletableOldLogoPath(oldPath)) {
      await serviceClient.storage.from("template-images").remove([oldPath]);
    }
    const { error } = await supabase
      .from("templates")
      .update({ default_logo_image_url: null })
      .eq("id", templateId);
    if (error) return { ok: false, error: "ロゴ画像の解除に失敗しました" };
    revalidatePath("/master");
    return { ok: true, url: null };
  }

  if (!rawPath.startsWith("logos/raw/")) {
    return { ok: false, error: "不正な画像パスです" };
  }

  const { data: rawBlob, error: downloadError } = await serviceClient.storage
    .from("template-images")
    .download(rawPath);
  if (downloadError || !rawBlob) {
    return { ok: false, error: "画像の取得に失敗しました" };
  }

  const inputBuffer = Buffer.from(await rawBlob.arrayBuffer());
  const metadata = await sharp(inputBuffer)
    .metadata()
    .catch(() => null);
  // SVGもここで拒否される(png/jpeg/webp以外はすべて断るため)。
  if (!metadata?.format || !["png", "jpeg", "webp"].includes(metadata.format)) {
    await serviceClient.storage.from("template-images").remove([rawPath]);
    return {
      ok: false,
      error: "対応していない画像形式です(PNG/JPEG/WebPのみ、SVGは登録できません)",
    };
  }

  // 縮小・WebP変換と、変換後の画像の保存をtry/catchで囲む。sharpの処理
  // (壊れた画像の途中失敗等)・upload()が例外を投げた場合のどちらでも、
  // logos/raw/の元画像を消してから失敗として返す(raw画像を消し忘れて
  // ゴミが残ることを防ぐ)。upload()自体はエラーを投げずに{error}を返す
  // 実装だが、throwしてcatchへ合流させることで後処理を1か所にまとめる。
  let finalPath: string;
  let publicUrl: string;
  try {
    const outputBuffer = await sharp(inputBuffer)
      .rotate() // EXIFの回転情報を反映してから焼き込む(compress-imageと同じ)
      .resize({
        width: 1600,
        height: 1600,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 90 }) // 透明な部分はwebp変換後も保持される
      .toBuffer();

    finalPath = `logos/${crypto.randomUUID()}.webp`;
    const { error: uploadError } = await serviceClient.storage
      .from("template-images")
      .upload(finalPath, outputBuffer, { contentType: "image/webp" });
    if (uploadError) throw uploadError;

    publicUrl = serviceClient.storage
      .from("template-images")
      .getPublicUrl(finalPath).data.publicUrl;
  } catch (err) {
    console.error("ロゴ画像の変換・保存に失敗しました", err);
    await serviceClient.storage.from("template-images").remove([rawPath]);
    return { ok: false, error: "画像の変換に失敗しました" };
  }

  await serviceClient.storage.from("template-images").remove([rawPath]);

  const { error } = await supabase
    .from("templates")
    .update({ default_logo_image_url: publicUrl })
    .eq("id", templateId);
  if (error) return { ok: false, error: "ロゴ画像の更新に失敗しました" };

  // 前のロゴ画像(logos/配下。logos/raw/の元画像は上で既に削除済み)が
  // 残っていれば削除する。
  const oldPath = logoPathFromUrl(template.default_logo_image_url);
  if (isDeletableOldLogoPath(oldPath) && oldPath !== finalPath) {
    await serviceClient.storage.from("template-images").remove([oldPath]);
  }

  revalidatePath("/master");
  return { ok: true, url: publicUrl };
}

export async function updateAvatarSize(sizePx: number): Promise<ActionResult> {
  const { supabase } = await requireMaster();
  if (!Number.isFinite(sizePx) || sizePx < 8 || sizePx > 200) {
    return { ok: false, error: "8〜200pxの範囲で入力してください" };
  }

  const { error } = await supabase
    .from("app_settings")
    .update({ avatar_size_px: Math.round(sizePx) })
    .eq("id", "default");
  if (error) return { ok: false, error: "保存に失敗しました" };

  revalidatePath("/master");
  revalidatePath("/");
  return { ok: true };
}

// 契約(アカウント)を特定の物理LiveKitサーバーへ手動で固定する
// (accounts.livekit_server_pin、②-b段階①)。同一会社が複数契約する場合に、
// それぞれを別サーバーへ固定する目的(単一送信元からの同時接続が1サーバーに
// 集中しないようにする)で使う。serverIdにnullを渡すと「指定なし(自動で
// 振り分ける)」に戻せる。
// 2026-11-28変更: livekit_server_pinはprevent_privileged_column_self_write
// トリガー(②-b段階①)でservice_role以外からの変更を拒否しているため、
// 通常のRLSクライアント(requireMasterが返すsupabase)で書き込んでも
// トリガーに拒否されてしまう。以前のlivekit_server_id書き込みも、
// マスターはそのアカウントの持ち主(owner_user_id)ではないため実は
// RLSの対象行に当たらず0行更新のまま成功扱いになっていた(前回調査B-5)。
// 書き込みはcreateServiceRoleClient()で行い、更新した行数も確認する。
export async function updateAccountLivekitServer(
  accountId: string,
  serverId: string | null,
): Promise<ActionResult> {
  await requireMaster();

  if (serverId !== null && !LIVEKIT_SERVERS.some((s) => s.id === serverId)) {
    return { ok: false, error: "存在しないサーバーIDです" };
  }

  const { data, error } = await createServiceRoleClient()
    .from("accounts")
    .update({ livekit_server_pin: serverId })
    .eq("id", accountId)
    .select("id");
  if (error) return { ok: false, error: "サーバー割り当ての変更に失敗しました" };
  if (!data || data.length === 0) {
    return { ok: false, error: "対象のアカウントが見つかりませんでした" };
  }

  revalidatePath("/master");
  return { ok: true };
}

export async function deleteTemplate(templateId: string): Promise<ActionResult> {
  const { supabase } = await requireMaster();

  const { count } = await supabase
    .from("rooms")
    .select("id", { count: "exact", head: true })
    .eq("template_id", templateId);
  if ((count ?? 0) > 0) {
    return {
      ok: false,
      error: "このテンプレートを使用しているルームがあるため削除できません",
    };
  }

  const { error } = await supabase
    .from("templates")
    .delete()
    .eq("id", templateId);
  if (error) {
    return {
      ok: false,
      error: `テンプレートの削除に失敗しました: ${error.message}`,
    };
  }

  revalidatePath("/master");
  return { ok: true };
}
