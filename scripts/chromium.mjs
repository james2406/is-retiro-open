import { existsSync } from "node:fs";
import { chromium } from "playwright";

export function launchChromium() {
  const mac = "/Applications/Chromium.app/Contents/MacOS/Chromium";
  return chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (existsSync(mac) ? mac : undefined),
  });
}
