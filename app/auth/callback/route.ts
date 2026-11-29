import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/serviceRole";
import { MASTER_EMAILS } from "@/lib/masterEmails";
import { DISPLAY_NAME_MAX_LENGTH } from "@/lib/types";

// Googleログイン(PKCEのコード交換が必要)、およびメール/パスワード
// 新規登録の6桁OTPコード確認(components/auth/LoginCard.tsxのverifyOtpが
// クライアント側で完了済み。この時点で既にセッションCookieが確立して
// いるためcodeは無い)の両方が、最終的にこのURLへ遷移してくる。
// ここでプロフィールの作成/更新を行う。
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const oauthError = searchParams.get("error");
  // H-3: ログイン失敗時も、元々開いていた招待URLへ(エラー表示付きで)
  // 戻すため、成功時と同じ/auth/completeへの着地経路を使う。招待トークン
  // はsessionStorage側が主で、ここでのクエリはその保険(H-1と同じ考え方)。
  const inviteToken = searchParams.get("invite");
  const redirectToComplete = (errorCode?: string) => {
    const url = new URL("/auth/complete", origin);
    if (inviteToken) url.searchParams.set("invite", inviteToken);
    if (errorCode) url.searchParams.set("error", errorCode);
    return NextResponse.redirect(url.toString());
  };

  // ユーザーがGoogle側でログインをキャンセルした場合など
  if (oauthError) {
    const reason = oauthError === "access_denied" ? "cancelled" : "auth_failed";
    return redirectToComplete(reason);
  }

  const supabase = createClient();

  let user;
  if (code) {
    // Googleログイン: PKCEの認可コードをセッションに交換する。
    try {
      const { data, error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) {
        const isExpired = /expired/i.test(error.message);
        return redirectToComplete(isExpired ? "session_expired" : "auth_failed");
      }
      user = data.session?.user;
    } catch {
      return redirectToComplete("network");
    }
  } else {
    // メール/パスワード新規登録: LoginCard側でverifyOtpによる確認が
    // 既に完了しており、その結果のセッションCookieを持ってここへ
    // 遷移してきているはずなので、そのまま読み出す。
    const { data } = await supabase.auth.getUser();
    user = data.user ?? undefined;
  }

  if (!user) {
    return redirectToComplete("auth_failed");
  }

  const metadata = user.user_metadata ?? {};
  // 既にDBに保存済みの表示名(バーチャル空間の設定画面などで自分で変更
  // した値)があれば、ログインのたびにGoogleアカウント側の名前で上書き
  // してしまわないよう、そちらを優先する(2026-09報告: ログアウト→
  // 再ログインを繰り返すたびに、手動で変更した表示名がGoogleアカウントの
  // 名前へ毎回戻ってしまっていた)。保存済みの値が無い(初回ログイン)
  // 場合のみ、メール/パスワードでの新規登録時は「ユーザー」に、Google
  // ログインの場合はGoogleのプロフィール名にフォールバックする。
  const { data: existingProfile } = await supabase
    .from("profiles")
    .select("display_name")
    .eq("user_id", user.id)
    .maybeSingle();
  const savedDisplayName = existingProfile?.display_name?.trim();
  const displayName = (
    savedDisplayName ||
    (metadata.full_name as string | undefined) ||
    (metadata.name as string | undefined) ||
    "ユーザー"
  ).slice(0, DISPLAY_NAME_MAX_LENGTH);
  const avatarUrl =
    (metadata.avatar_url as string | undefined) ?? (metadata.picture as string | undefined) ?? null;
  const email = user.email ?? (metadata.email as string | undefined) ?? null;
  // Supabase Authがログイン方法に応じて自動的に設定する値
  // ('google' | 'email' 等)をそのまま使う。
  const provider = (user.app_metadata?.provider as string | undefined) ?? "email";

  const { error: upsertError } = await supabase.from("profiles").upsert(
    {
      user_id: user.id,
      provider,
      display_name: displayName,
      avatar_url: avatarUrl,
      email,
      last_login_at: new Date().toISOString(),
    },
    { onConflict: "user_id" }
  );

  if (upsertError) {
    // eslint-disable-next-line no-console
    console.error("プロフィールの保存に失敗しました", upsertError);
  }

  // マスター権限メールのリストに載っていれば、毎回ログイン時に
  // is_masterを付与しておく(既にtrueなら実質no-op)。is_masterは
  // 本人による自己書き換えを防ぐDBトリガー(consolidated_setup.sql)の
  // 対象列のため、通常のセッションクライアントではなくservice_role
  // クライアントで更新する(ここでのMASTER_EMAILS判定はサーバー側の
  // 信頼できるコードで行っているため、この1呼び出しに限りRLS/トリガーを
  // バイパスしても安全)。
  if (email && MASTER_EMAILS.includes(email)) {
    const { error: masterError } = await createServiceRoleClient()
      .from("profiles")
      .update({ is_master: true })
      .eq("user_id", user.id);
    if (masterError) {
      // eslint-disable-next-line no-console
      console.error("マスター権限の付与に失敗しました", masterError);
    }
  }

  // 招待リンク(?invite=トークン)経由のログインなら、招待の解決(自分自身の
  // 招待URLか・既に別アカウントを持つ人の一時閲覧か・純粋なゲスト参加か)は
  // すべてTOPページ(/)側に一本化している(F-3)。ここではトークンを
  // クエリ文字列として保持したまま/auth/completeへリダイレクトする
  // だけでよい。
  //
  // 直接"/"へリダイレクトしないのはH-1対応: signInWithOAuthのredirectTo
  // に付けたクエリ文字列は、Supabase側の許可リスト設定次第でGoogleとの
  // 往復の途中で失われることがあり(実際に発生し、招待URL経由でログイン
  // したのに管理者用ログイン画面に戻ってしまっていた)、ここでのクエリ
  // だけには頼れない。/auth/complete側でsessionStorage(ログイン開始前に
  // GoogleLoginButtonが保存したもの)を優先的に読み、それが無い場合の
  // 保険としてこのクエリを使う。
  return redirectToComplete();
}
