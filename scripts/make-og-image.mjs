// SNS・LINE で共有した時のサムネイルを作る一度きりの変換スクリプト(2026-11-29)。
// 1200×630 の白い背景の真ん中に「Globy」の文字のロゴ(public/lp/logo-globy.png)を置き、
// public/og-image.png に書き出す。
// 実行: node scripts/make-og-image.mjs
import sharp from "sharp";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "public", "lp", "logo-globy.png");
const out = path.join(root, "public", "og-image.png");

const WIDTH = 1200;
const HEIGHT = 630;
// ロゴは、横は全体の60%まで、縦は全体の45%までに収める(縦横の比はそのまま)。
const LOGO_MAX_WIDTH = Math.round(WIDTH * 0.6);
const LOGO_MAX_HEIGHT = Math.round(HEIGHT * 0.45);

const sourceMeta = await sharp(src).metadata();

// 周りの余白(白や透明)を切り落としてから、白い背景の上に重ねる。
const logo = await sharp(src)
  .trim()
  .resize(LOGO_MAX_WIDTH, LOGO_MAX_HEIGHT, { fit: "inside" })
  .png()
  .toBuffer();
const logoMeta = await sharp(logo).metadata();

await sharp({
  create: {
    width: WIDTH,
    height: HEIGHT,
    channels: 4,
    background: { r: 255, g: 255, b: 255, alpha: 1 },
  },
})
  .composite([{ input: logo, gravity: "center" }])
  .flatten({ background: "#ffffff" })
  .png()
  .toFile(out);

console.log("done", {
  source: { width: sourceMeta.width, height: sourceMeta.height, hasAlpha: sourceMeta.hasAlpha },
  logo: { width: logoMeta.width, height: logoMeta.height },
  out: "public/og-image.png",
});
