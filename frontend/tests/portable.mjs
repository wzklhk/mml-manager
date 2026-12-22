import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

// Use the staged release HTML on both sides of a real extracted-server exchange.
const [html, source, destination] = process.argv.slice(2);
const executablePath =
  process.env.CHROME_PATH ||
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/chromium",
    "/usr/bin/google-chrome",
  ].find(existsSync);
const browser = await chromium.launch({ executablePath });
try {
  const page = await browser.newPage({ locale: "en-US", offline: true });
  const url = pathToFileURL(html).href;
  const external = [];
  page.on("request", (r) => {
    if (r.url() !== url && !r.url().startsWith("blob:")) external.push(r.url().split(":")[0]);
  });
  await page.goto(url + "#/mml/configurations");
  await page.locator(".global-header-end input[accept*=mmlproj]").setInputFiles(source);
  await page
    .locator(".configuration-name-link")
    .filter({ hasText: destination ? "甲" : "Server" })
    .first()
    .waitFor({ timeout: 10000 });
  if (destination) {
    const ready = page.waitForEvent("download");
    await page.locator(".project-menu").click();
    await page.getByRole("menuitem", { name: "Export backup" }).click();
    await (await ready).saveAs(destination);
  }
  assert.deepEqual(external, []);
} finally {
  await browser.close();
}
