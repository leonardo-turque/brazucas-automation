import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const out = path.join("docs", "visual-qa");
fs.mkdirSync(out, { recursive: true });

const password = process.env.SEED_ADMIN_PASSWORD || "change-me-now";
const base = process.env.APP_URL || "http://localhost:3000";

const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(20000);

await page.goto(`${base}/login`);
await page.fill('input[name="email"]', "admin@brazucas.local");
await page.fill('input[name="password"]', password);
await page.click('button[type="submit"]');
await page.waitForURL((url) => !url.pathname.endsWith("/login"), { timeout: 20000 });

const routes = [
  ["overview", "/"],
  ["inbox", "/inbox"],
  ["appointments", "/appointments"],
  ["calendar", "/calendar"],
  ["customers", "/customers"],
  ["services", "/services"],
  ["team", "/team"],
  ["knowledge", "/knowledge"],
  ["analytics", "/analytics"],
  ["whatsapp", "/whatsapp"],
  ["settings", "/settings"],
];

for (const [name, route] of routes) {
  await page.goto(`${base}${route}`);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });
  console.log("shot", name);
}

await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${base}/inbox`);
await page.waitForTimeout(800);
await page.screenshot({ path: path.join(out, "inbox-mobile.png"), fullPage: true });
await page.goto(`${base}/`);
await page.waitForTimeout(800);
await page.screenshot({ path: path.join(out, "overview-mobile.png"), fullPage: true });

await browser.close();
console.log("visual qa written to", out);
