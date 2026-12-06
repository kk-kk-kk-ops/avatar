import { NextResponse } from "next/server";
import sharp from "sharp";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import {
  DAILY_IMAGE_UPLOAD_LIMIT,
  CHAT_IMAGE_MAX_BYTES,
  PLANS,
  type PlanId,
} from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const TARGET_BYTES = 500 * 1024;
const CHAT_IMAGE_MAX_MB = Math.round(CHAT_IMAGE_MAX_BYTES / 1024 / 1024);
const DAILY_IMAGE_BYTE_LIMIT_MESSAGE =
  "本日の画像送信上限に達しました(毎日4:00(日本時間)にリセット)";

// クライアントが"raw/{myUserId}/{uuid}.ext"へ直接アップロードした生画像を、
// 1920px以下・WebP・quality80(オーバーサイズならquality60で再試行)に
// 圧縮し、"{roomId}/{myUserId}/{uuid}.webp"へ保存し直す。
//
// 生画像のダウンロード・最終画像のアップロードはService Roleで行う
// (chat-imagesバケットにはSELECTポリシーを一切設けていないため、
// ユーザー自身のセッションでも生画像をdownloadできない設計にしている。
// 詳細はsupabase/consolidated_setup.sqlの9f-4節を参照)。
// 日次アップロード枚数の取得・加算は、auth.uid()を使うRPCのため
// ユーザー自身のセッションクライアント(Service Roleではない)で呼ぶ。
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const rawPath = body?.rawPath as string | undefined;
  const roomId = body?.roomId as string | undefined;

  if (!rawPath || !roomId) {
    return NextResponse.json({ error: "rawPathとroomIdが必要です" }, { status: 400 });
  }

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "認証が必要です" }, { status: 401 });
  }

  if (!rawPath.startsWith(`raw/${user.id}/`)) {
    return NextResponse.json({ error: "不正な画像パスです" }, { status: 400 });
  }

  const { data: ownRoom } = await supabase
    .from("rooms")
    .select("id")
    .eq("id", roomId)
    .maybeSingle();
  let authorized = !!ownRoom;

  // 入室の仕組みの作り替え 段階C-2。メンバーの一覧表で通す経路。
  if (!authorized) {
    const { data: memberRoom, error: memberRoomError } = await supabase.rpc(
      "get_own_or_member_room",
      { p_room_id: roomId },
    );
    if (memberRoomError) {
      // eslint-disable-next-line no-console
      console.error("メンバーの一覧表によるアクセス確認に失敗しました", memberRoomError);
    } else {
      const matchedMember = (
        memberRoom as
          | Array<{ account_id: string; template_id: string | null }>
          | null
      )?.[0];
      authorized = !!matchedMember?.account_id;
    }
  }

  if (!authorized) {
    return NextResponse.json(
      { error: "このルームへのアクセス権がありません" },
      { status: 403 },
    );
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  // TODO: 全環境の差し替えが終わったら右側のフォールバックを削除する
  const serviceRoleKey =
    process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    return NextResponse.json(
      { error: "Service Roleの設定が不足しています" },
      { status: 500 },
    );
  }
  const serviceClient = createSupabaseClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  // 1日あたりの合計送信サイズ上限は、このルームを持つアカウントのプランで
  // 決まる(送信者自身のプランではなく、招待URL経由のゲストでも常に
  // ルームの持ち主のプランが適用される。maxPeoplePerRoom等、他の
  // プラン別上限と同じ考え方)。Service Role経由でRLSを気にせず取得する。
  // (2026-11修正) roomRowの取得自体が失敗・0件だった場合、以前はBAN
  // チェックを丸ごとスキップして素通りさせていた(確認できないことを
  // 通行許可にしない、という他のBANチェックと同じ方針に合わせる)。
  const { data: roomRow, error: roomRowError } = await serviceClient
    .from("rooms")
    .select("account_id")
    .eq("id", roomId)
    .maybeSingle();
  if (roomRowError || !roomRow) {
    console.error("ルーム情報の取得に失敗しました", roomRowError);
    await serviceClient.storage.from("chat-images").remove([rawPath]);
    return NextResponse.json(
      { error: "アクセス権の確認に失敗しました。時間を置いて再度お試しください" },
      { status: 503 },
    );
  }

  // BAN済みユーザーへの対策(2026-11追加、app/api/indigo-token/route.ts等と
  // 同じ方式)。画像アップロードは画面(app/page.tsx)のガードを経由せず
  // 直接このAPIを呼べるため、ここでも直接確認する。クエリ自体が失敗した
  // 場合は「BANなし」として通さず、確認できるまで拒否する(2026-11修正)。
  const { data: ban, error: banError } = await supabase
    .from("banned_participants")
    .select("user_id")
    .eq("account_id", roomRow.account_id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (banError) {
    console.error("BAN確認に失敗しました", banError);
    await serviceClient.storage.from("chat-images").remove([rawPath]);
    return NextResponse.json(
      { error: "アクセス権の確認に失敗しました。時間を置いて再度お試しください" },
      { status: 503 },
    );
  }
  if (ban) {
    await serviceClient.storage.from("chat-images").remove([rawPath]);
    return NextResponse.json(
      { error: "このルームへのアクセスが制限されています" },
      { status: 403 },
    );
  }

  let plan: PlanId = "free";
  if (roomRow?.account_id) {
    const { data: accountRow } = await serviceClient
      .from("accounts")
      .select("plan")
      .eq("id", roomRow.account_id)
      .maybeSingle();
    plan = (accountRow?.plan as PlanId | undefined) ?? "free";
  }
  const dailyImageBytesLimit = PLANS[plan].dailyImageBytesLimit;

  // 日次上限の最終チェック(クライアント側のチェックは事前案内のためのもので、
  // ここがサーバー側での最終防波堤)。枚数・合計サイズのどちらも、ここでの
  // 事前チェックはcheck-then-actのため同時リクエストでは多少すり抜けうる。
  // 本当の最終防波堤は、圧縮後に行う下のアトミックな加算処理。
  const [{ data: currentCount }, { data: bytesUsed }] = await Promise.all([
    supabase.rpc("get_daily_image_upload_count"),
    supabase.rpc("get_daily_image_bytes_used"),
  ]);
  if ((currentCount ?? 0) >= DAILY_IMAGE_UPLOAD_LIMIT) {
    await serviceClient.storage.from("chat-images").remove([rawPath]);
    return NextResponse.json(
      { error: `1日アップロード上限${DAILY_IMAGE_UPLOAD_LIMIT}枚までです` },
      { status: 429 },
    );
  }
  if ((bytesUsed ?? 0) >= dailyImageBytesLimit) {
    await serviceClient.storage.from("chat-images").remove([rawPath]);
    return NextResponse.json(
      { error: DAILY_IMAGE_BYTE_LIMIT_MESSAGE },
      { status: 429 },
    );
  }

  const { data: rawBlob, error: downloadError } = await serviceClient.storage
    .from("chat-images")
    .download(rawPath);
  if (downloadError || !rawBlob) {
    console.error("生画像の取得に失敗しました", downloadError);
    return NextResponse.json({ error: "画像の取得に失敗しました" }, { status: 500 });
  }

  const inputBuffer = Buffer.from(await rawBlob.arrayBuffer());
  if (inputBuffer.byteLength > CHAT_IMAGE_MAX_BYTES) {
    await serviceClient.storage.from("chat-images").remove([rawPath]);
    return NextResponse.json(
      { error: `画像サイズが上限(${CHAT_IMAGE_MAX_MB}MB)を超えています` },
      { status: 400 },
    );
  }

  const metadata = await sharp(inputBuffer).metadata().catch(() => null);
  if (!metadata?.format || !["jpeg", "png", "webp"].includes(metadata.format)) {
    await serviceClient.storage.from("chat-images").remove([rawPath]);
    return NextResponse.json(
      { error: "対応していない画像形式です(JPEG/PNG/WebPのみ)" },
      { status: 400 },
    );
  }

  const compress = (quality: number) =>
    sharp(inputBuffer)
      .rotate() // EXIFの回転情報を反映してから焼き込む
      .resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true })
      .webp({ quality })
      .toBuffer();

  const produceOutputBuffer = async () => {
    let buf = await compress(80);
    if (buf.byteLength > TARGET_BYTES) {
      buf = await compress(60);
    }
    return buf;
  };

  // 吹き出し表示専用の小さいサムネイル(幅320px・quality70)。元画像
  // (inputBuffer)から作る(outputBufferを再縮小するより画質が良いため)。
  const produceThumbnailBuffer = () =>
    sharp(inputBuffer)
      .rotate()
      .resize({ width: 320, height: 320, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 70 })
      .toBuffer();

  // 本体(圧縮・再試行込み)とサムネイルは互いに依存しないため、同時に
  // 処理して待ち時間を縮める(2026-12-06、速さ改善)。
  const [outputBuffer, thumbnailBuffer] = await Promise.all([
    produceOutputBuffer(),
    produceThumbnailBuffer(),
  ]);

  // upload()がエラーを返さないにもかかわらず、実際には署名付きURL経由で
  // 404になり読み出せない(=実体が保存されていない)事象が確認されたため、
  // 保存直後に実際にdownloadできるかを確認する。読み出せない場合は
  // 1回だけ再アップロードを試みる(imagePathをメッセージに使わせて
  // 「読み込めない画像」を作らないための最終防波堤)。
  const uploadAndVerify = async (path: string, buffer: Buffer) => {
    const { error: uploadError } = await serviceClient.storage
      .from("chat-images")
      .upload(path, buffer, { contentType: "image/webp" });
    if (uploadError) {
      console.error("アップロードに失敗しました", path, uploadError);
      return false;
    }
    const canRead = async () => {
      const { data, error } = await serviceClient.storage
        .from("chat-images")
        .download(path);
      return !error && !!data;
    };
    if (await canRead()) return true;
    console.error("アップロード直後に読み出せなかったため再アップロードします", path);
    const { error: retryError } = await serviceClient.storage
      .from("chat-images")
      .upload(path, buffer, { contentType: "image/webp", upsert: true });
    if (retryError) {
      console.error("再アップロードに失敗しました", path, retryError);
      return false;
    }
    return await canRead();
  };

  const fileId = crypto.randomUUID();
  const finalPath = `${roomId}/${user.id}/${fileId}.webp`;
  // サムネイルの保存に失敗しても、画像送信自体は失敗にしない。
  // thumbnail_pathをnullのままにすれば、表示側は既存画像(サムネイル無し)
  // と同じ経路で元画像(imagePath)にフォールバックする。
  let thumbnailPath: string | null = `${roomId}/${user.id}/${fileId}_thumb.webp`;

  // 本体・サムネイルの保存(アップロード→読み出し確認→失敗時のみ再試行)も
  // 互いに依存しないため同時に行う(2026-12-06、速さ改善)。
  const [finalOk, thumbnailOk] = await Promise.all([
    uploadAndVerify(finalPath, outputBuffer),
    uploadAndVerify(thumbnailPath, thumbnailBuffer),
  ]);
  if (!finalOk) {
    // 本体とサムネイルを同時に保存するようにしたため、本体だけ失敗した時に
    // サムネイルが残らないよう消す(2026-12-06)。
    if (thumbnailOk) {
      const { error: removeThumbnailError } = await serviceClient.storage
        .from("chat-images")
        .remove([thumbnailPath]);
      if (removeThumbnailError) {
        console.error(
          "本体の保存失敗時にサムネイルの削除に失敗しました",
          thumbnailPath,
          removeThumbnailError,
        );
      }
    }
    return NextResponse.json({ error: "画像の保存に失敗しました" }, { status: 500 });
  }
  if (!thumbnailOk) {
    thumbnailPath = null;
  }

  await serviceClient.storage.from("chat-images").remove([rawPath]);

  // 上の早期チェックはcheck-then-actのため、同時に複数リクエストが走ると
  // 上限を多少超過しうる(2026-09 QA指摘、枚数版で既知)。ここでの最終加算は
  // DB側の行ロックで「チェックと加算」を1つの原子的な操作にした関数を
  // 使うことで、同時リクエストでも上限を厳密に守る。
  //
  // 合計サイズのチェックを先に行う。increment_daily_image_bytesは
  // service_role専用関数のため、ユーザー自身のセッションクライアント
  // (supabase)ではなくserviceClientから呼び、ユーザーIDはここまでに
  // 検証済みのuser.idを明示的に渡す(auth.uid()はservice_role呼び出しでは
  // 使えないため。詳細はマイグレーション2026-10-29_chat_image_daily_bytes_
  // limit.sqlのコメント参照。p_bytesは必ず正の値である必要がある)。
  const totalBytes =
    outputBuffer.byteLength + (thumbnailPath ? thumbnailBuffer.byteLength : 0);
  const { data: newBytesUsed, error: bytesError } = await serviceClient.rpc(
    "increment_daily_image_bytes",
    {
      p_user_id: user.id,
      p_bytes: totalBytes,
      p_limit: dailyImageBytesLimit,
    },
  );
  if (bytesError) {
    console.error("使用量(バイト)の加算に失敗しました", bytesError);
    const pathsToRemove = thumbnailPath ? [finalPath, thumbnailPath] : [finalPath];
    await serviceClient.storage.from("chat-images").remove(pathsToRemove);
    return NextResponse.json({ error: "画像の保存に失敗しました" }, { status: 500 });
  }
  if (newBytesUsed === null) {
    // 上限に達していたため加算されなかった(同時アップロードによる競合)。
    // 既にアップロード済みの最終画像・サムネイルを巻き戻す。
    const pathsToRemove = thumbnailPath ? [finalPath, thumbnailPath] : [finalPath];
    await serviceClient.storage.from("chat-images").remove(pathsToRemove);
    return NextResponse.json(
      { error: DAILY_IMAGE_BYTE_LIMIT_MESSAGE },
      { status: 429 },
    );
  }

  const { data: newCount } = await supabase.rpc(
    "increment_daily_image_upload_count",
    { p_limit: DAILY_IMAGE_UPLOAD_LIMIT },
  );
  if (newCount === null) {
    // 上限に達していたため加算されなかった(同時アップロードによる競合)。
    // 既にアップロード済みの最終画像・サムネイルを巻き戻す。上で加算済みの
    // バイト使用量はこの1件分だけ取り消されずに残るが、実際より「残り」が
    // 少なめに見える方向のズレのため実害は無く、極めて稀な競合時のみ
    // 起こりうる話なので許容する(厳密な取り消しにはp_bytesへの負値が
    // 必要になり、それは別の抜け道を生むため行わない)。
    const pathsToRemove = thumbnailPath ? [finalPath, thumbnailPath] : [finalPath];
    await serviceClient.storage.from("chat-images").remove(pathsToRemove);
    return NextResponse.json(
      { error: `1日アップロード上限${DAILY_IMAGE_UPLOAD_LIMIT}枚までです` },
      { status: 429 },
    );
  }

  return NextResponse.json({ imagePath: finalPath, thumbnailPath });
}
