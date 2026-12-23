/**
 * Generate Open Graph images for both locales.
 * Run with: npx tsx scripts/generate-og-images.ts
 */
import { createCanvas, registerFont } from "canvas";
import type { Locale } from "../src/i18n";
import { socialImage } from "../src/socialImage";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = path.resolve(__dirname, "../public/og");

// Inter fonts (Apache 2.0 licensed, from https://github.com/rsms/inter)
const INTER_BOLD_PATH = path.resolve(__dirname, "../fonts/Inter-Bold.ttf");
const INTER_BLACK_PATH = path.resolve(__dirname, "../fonts/Inter-Black.ttf");

// Image dimensions (Open Graph standard)
const WIDTH = 1200;
const HEIGHT = 630;

function generateImage(locale: Locale): Buffer {
  const { title, subtitle } = socialImage(locale);
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#123E35";
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // Trees above the question echo the page header.
  ctx.fillStyle = "#AEE8BD";
  for (const [x, height] of [[540, 74], [600, 110], [660, 84]]) {
    ctx.beginPath();
    ctx.moveTo(x, 214 - height);
    ctx.lineTo(x + height / 3, 214);
    ctx.lineTo(x - height / 3, 214);
    ctx.fill();
    ctx.fillRect(x - 4, 214, 8, 14);
  }
  ctx.font = "bold 46px Inter";
  ctx.fillText(subtitle, WIDTH / 2, 448);
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "94px 'Inter Black'";
  ctx.fillText(title, WIDTH / 2, 330, WIDTH - 112);
  return canvas.toBuffer("image/png");
}

function main() {
  // Ensure output directory exists
  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  // Register Inter fonts
  registerFont(INTER_BOLD_PATH, { family: "Inter", weight: "bold" });
  registerFont(INTER_BLACK_PATH, { family: "Inter Black" });

  const locales: Locale[] = ["es", "en"];
  for (const locale of locales) {
    fs.writeFileSync(path.join(OUTPUT_DIR, `${locale}.png`), generateImage(locale));
  }
}

main();
