/* 画面の自動テスト（E2E）。事前に npm run emulators と npm run seed を実行しておく */
import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  workers: 1,
  use: { baseURL: "http://localhost:5174", channel: "chrome", headless: true, locale: "ja-JP", timezoneId: "Asia/Tokyo" },
  webServer: { command: "cp public/firebase-config.emulator.js public/firebase-config.js && PORT=5174 node scripts/dev-server.mjs", url: "http://localhost:5174", reuseExistingServer: true },
});
