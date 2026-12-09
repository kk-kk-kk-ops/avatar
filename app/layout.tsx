import type { Metadata, Viewport } from "next";
import "./globals.css";
import { LocaleProvider } from "@/lib/i18n/LocaleContext";
import { getServerLocale } from "@/lib/i18n/getServerLocale";
import { VersionWatcherProvider } from "@/components/VersionWatcherProvider";
import { TRIAL_DAYS } from "@/lib/types";

// og:image等の相対パスを絶対URLへ解決するために必要(未設定だとLINE等の
// 外部サービスがプレビュー画像を取得できない)。本番の独自ドメイン固定
// (2026-11-28、SEO設定でVercelの既定ドメインから変更)。
const SITE_URL = "https://globy.grovina-studio.com";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  // defaultは子ページがtitleを指定しない場合に使われる値、templateは
  // 子ページが文字列のtitleを指定した時に自動で付く接尾辞(2026-11-28、
  // SEO設定)。ページ自身が「Globy」を含む完全な見出しを出したい場合は、
  // 子ページ側でtitle: { absolute: "..." }を使ってtemplateを無効化する
  // (app/lp/page.tsx参照)。
  // 2026-11-29:運営者の希望で、タブの表示をGlobyだけにした。検索向けの
  // /lpはabsoluteで長い名前のまま。
  title: {
    default: "Globy",
    template: "%s｜Globy",
  },
  // 指示文の原文は「まずは30日間無料で試せます」だったが、TRIAL_DAYS
  // (14日、2026-11-27変更)と食い違うため、他の画面と同じくTRIAL_DAYSから
  // 作る文言にした。
  description: `Globyは、アバターで集まり、話し、つながるオンラインオフィスです。近づくだけで会話が始まり、会議室・画面共有・チャットもひとつに。ブラウザですぐ使えて、まずは${TRIAL_DAYS}日間無料で試せます。`,
  // アイコン(ファビコン等)はapp/favicon.ico・app/icon.png・app/apple-icon.png
  // からNext.jsが自動で<link rel="icon">等を出すため、ここでは指定しない
  // (2026-11-28、SEO設定。手動指定と二重になるのを避ける)。
  // 2026-11-29:LINE などの横長の枠で両側が灰色になるのを防ぐため、白い
  // 背景・1200×630の画像(scripts/make-og-image.mjsで作成)にした。
  openGraph: {
    siteName: "Globy",
    locale: "ja_JP",
    type: "website",
    images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "Globy" }],
  },
  twitter: {
    card: "summary_large_image",
    images: ["/og-image.png"],
  },
  // 2026-12-09:Google Search Console の所有権の確認用(https://globy.grovina-studio.com/ を
  // URL プレフィックスで登録)。確認が済んだ後も、消すと確認が外れるので消さない
  verification: {
    google: "rqnZrbCw8_VO1XErrWSoUoCDfAenNgo9MTVqxa_nOU0",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const locale = getServerLocale();
  return (
    <html lang={locale}>
      <body>
        <LocaleProvider initialLocale={locale}>
          <VersionWatcherProvider>{children}</VersionWatcherProvider>
        </LocaleProvider>
      </body>
    </html>
  );
}
