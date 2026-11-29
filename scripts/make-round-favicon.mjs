// ファビコンを「白い丸の中に G マーク、丸の外は透明」にするための一度きりの変換スクリプト(2026-11-29)。
// 元の画像は public/icon-g.png(ルームヘッダーの丸いロゴと同じ G マーク)。
// app/icon.png(今と同じ大きさ)と app/favicon.ico(16・32・48px の PNG を入れた ICO)を作り直す。
// 実行: node scripts/make-round-favicon.mjs
import sharp from "sharp";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "public", "icon-g.png");
const iconPath = path.join(root, "app", "icon.png");
const icoPath = path.join(root, "app", "favicon.ico");

// G マークは丸の直径の 68% の大きさで真ん中に置く(四角い白地があっても丸からはみ出さない大きさ)。
const INNER_RATIO = 0.68;

async function roundIcon(size) {
  const circle = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">` +
      `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#ffffff"/></svg>`,
  );
  const inner = Math.max(1, Math.round(size * INNER_RATIO));
  const mark = await sharp(src)
    .resize(inner, inner, { fit: "contain", background: { r: 255, g: 255, b: 255, alpha: 0 } })
    .png()
    .toBuffer();
  return sharp(circle).composite([{ input: mark, gravity: "center" }]).png().toBuffer();
}

function buildIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, buf } of images) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(buf.length, 8);
    e.writeUInt32LE(offset, 12);
    entries.push(e);
    offset += buf.length;
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.buf)]);
}

const before = await sharp(await readFile(iconPath)).metadata();
const iconSize = before.width ?? 512;
await writeFile(iconPath, await roundIcon(iconSize));

const icoImages = [];
for (const size of [16, 32, 48]) {
  icoImages.push({ size, buf: await roundIcon(size) });
}
await writeFile(icoPath, buildIco(icoImages));

console.log("done", { iconSize, icoSizes: [16, 32, 48] });
