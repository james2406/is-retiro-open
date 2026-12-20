/**
 * Generate Open Graph images for all status codes and locales.
 * Run with: npx tsx scripts/generate-og-images.ts
 */
import { createCanvas, registerFont } from "canvas";
import { getTranslations, type Locale } from "../src/i18n";
import { socialImage, type SocialVariant } from "../src/socialImage";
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

function generateImage(locale: Locale, variant: SocialVariant): Buffer {
  const t = getTranslations(locale);
  const { theme, headline, subtitle } = socialImage(variant, t);

  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d");

  // Fill background
  ctx.fillStyle = theme.bgColor;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Set text properties
  ctx.fillStyle = theme.textColor;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // Status text is vertically centered
  const statusY = HEIGHT / 2 + 40;

  // Title sits between top and status text
  const titleY = statusY / 2;

  // Draw title with tracking-wide (0.025em) to match site header
  ctx.font = "bold 48px Inter";
  (ctx as any).letterSpacing = "0.025em";
  ctx.fillText(t.headerTitle, WIDTH / 2, titleY);

  // Draw status text in center
  // Use Inter Black (weight 900) + tracking-tighter (-0.05em) to match site's font-black class
  ctx.font = `${variant === "unavailable" ? 96 : 180}px 'Inter Black'`;
  (ctx as any).letterSpacing = "-0.05em";
  ctx.fillText(headline, WIDTH / 2, statusY);
  if (subtitle) {
    ctx.font = "bold 42px Inter";
    ctx.fillText(subtitle, WIDTH / 2, statusY + 145);
  }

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
  const variants: SocialVariant[] = [1, 2, 3, 4, 5, 6, "night", "unavailable"];

  console.log("Generating OG images...");

  for (const locale of locales) {
    for (const variant of variants) {
      const filename = `${locale}-${variant}.png`;
      const filepath = path.join(OUTPUT_DIR, filename);

      const buffer = generateImage(locale, variant);
      fs.writeFileSync(filepath, buffer);

      console.log(`  Created: ${filename}`);
    }
  }

  console.log(`\nDone! Generated ${locales.length * variants.length} images in ${OUTPUT_DIR}`);
}

main();
