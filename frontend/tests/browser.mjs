import { chromium } from "playwright-core";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { root, runtime } from "../mode.mjs";

const { storage, outDir } = runtime();
const indexed = storage === "indexeddb";
const port = Number(process.argv[2]);
const url = port ? "http://127.0.0.1:" + port + "/" : pathToFileURL(resolve(outDir, "index.html")).href;
const fixture = resolve(root, "backend/tests/fixtures/test_sample.mml");
const example = (name) => resolve(root, "backend/examples/test_ne_" + name);
const executablePath =
  process.env.CHROME_PATH ||
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/chromium",
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find(existsSync);
const browser = await chromium.launch({ executablePath, headless: true });
try {
  const ctx = await browser.newContext({ offline: !port, locale: "en-US", viewport: { width: 1600, height: 950 } });
  await ctx.addInitScript(() => {
    window.showSaveFilePicker = window.showOpenFilePicker = undefined;
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(6000);
  const errors = [],
    requests = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message.slice(0, 160));
  });
  page.on("console", (m) => {
    if (m.type() === "error") {
      errors.push(m.text());
      console.error(m.text().slice(0, 160));
    }
  });
  ctx.on("request", (r) => {
    if (!r.url().startsWith("blob:") && !(port ? r.url().startsWith(url) : r.url() === url))
      requests.push(r.url().split(":")[0]);
  });
  const el = (s) => page.locator(s);
  const go = async (path) => page.goto(url + "#/mml/" + path);
  const menu = async (name) => {
    await el(".project-menu").click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  const select = async (i, text) => {
    await el(".el-select-dropdown__item:visible").first().waitFor({ state: "hidden" });
    await el(".selector-grid .el-select input").nth(i).click();
    await el(".el-select-dropdown__item:visible").filter({ hasText: text }).first().click();
  };
  await go("configurations");
  if (!port) await el(".project-menu").waitFor();
  const upload = el(".configuration-heading-actions input[type=file]");
  if (!port) {
    await upload.setInputFiles([
      { name: "good.mml", mimeType: "text/plain", buffer: readFileSync(fixture) },
      { name: "bad.mml", mimeType: "text/plain", buffer: Buffer.from("invalid") },
    ]);
    await el(".el-message--error").waitFor();
    assert.equal(await el(".configuration-name-link").count(), 0);
  }
  await upload.setInputFiles(fixture);
  await el(".configuration-name-link").filter({ hasText: "test_sample.mml" }).first().click();
  await el(".table-link").filter({ hasText: "SUBRACK" }).click();
  await el(".cell-value").filter({ hasText: "Subrack_01" }).waitFor();
  await el(".mml-row-actions button:visible").first().click();
  await el(".el-dialog:visible .el-form-item").filter({ hasText: "NAME" }).locator("input").fill("Edited");
  await el(".el-dialog:visible .el-button--primary").click();
  await el(".cell-value").filter({ hasText: "Edited" }).waitFor();
  await el(".header-upload input[type=file]").setInputFiles({
    name: "second.mml",
    mimeType: "text/plain",
    buffer: readFileSync(fixture),
  });
  await el(".snapshot-select").filter({ hasText: "second.mml" }).waitFor();
  await go("compare");
  await select(0, "test_sample.mml");
  await select(1, "second.mml");
  await el(".selector-grid .el-button--primary").click();
  await el(".summary-item.modified strong").waitFor();
  assert.equal(await el(".summary-item.modified strong").innerText(), "1");
  console.log("PASS import / edit / isolation / compare");
  await go("configurations");
  const row = el(".configuration-table .el-table__row").filter({ hasText: "test_sample.mml" }).first();
  await row.locator(".el-dropdown").hover();
  const exported = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "MML", exact: true }).click();
  assert.ok(readFileSync(await (await exported).path(), "utf8").includes("Edited"));
  await go("models");
  await el(".model-table").waitFor();
  await el(".model-page-heading button").click();
  if (!port) {
    const template = page.waitForEvent("download");
    await el(".template-actions button").first().click();
    const excel = await template;
    assert.match(excel.suggestedFilename(), /\.xlsx$/);
    await el(".model-import-upload input[type=file]").setInputFiles({
      name: "template.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: readFileSync(await excel.path()),
    });
    await el(".import-dialog-result.el-alert--success").waitFor();
    await el(".el-dialog:visible .el-dialog__headerbtn").click();
    await el(".model-table .action-row .el-button--danger").first().click();
    await el(".el-message-box .el-button--danger").click();
    await el(".model-table .el-switch").waitFor({ state: "detached" });
    await el(".model-page-heading button").click();
  }
  await el(".model-import-upload input[type=file]").setInputFiles(example("model.json"));
  await el(".model-table .el-switch").waitFor();
  await el(".el-dialog:visible .el-dialog__headerbtn").click();
  await el(".model-table .el-switch__core").click();
  await el(".model-table .el-switch.is-checked").waitFor();
  await go("analysis");
  await el(".mml-editor textarea").fill(readFileSync(example("config.mml"), "utf8"));
  await el(".analysis-actions button").click();
  await el(".business-card").first().waitFor();
  assert.equal(await el(".business-card").count(), 2);
  assert.equal(await el(".relation-row").count(), 5);
  console.log("PASS export / model / analysis");
  if (port) {
    assert.equal(await el(".project-menu").count(), 0);
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
    console.log("PASS server / FastAPI / SQLite");
  } else {
    if (!indexed) {
      assert.match(await el(".project-menu").innerText(), /Unsaved/);
      assert.equal(
        await page.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true }))),
        false,
      );
    }
    const save = page.waitForEvent("download");
    await menu(indexed ? "Export backup" : "Save");
    const backup = readFileSync(await (await save).path());
    const data = JSON.parse(backup);
    assert.equal(data.snapshots.length, 2);
    assert.equal(data.models[0].status, "ACTIVE");
    assert.ok(backup.includes("Edited"));
    await go("configurations");
    await page.reload();
    await el(".project-menu").waitFor();
    if (indexed) {
      await el(".configuration-name-link").first().waitFor();
      assert.equal(await el(".configuration-name-link").count(), 2);
      await menu("Clear local data");
      await el(".el-message-box .el-button--primary").click();
      await el(".configuration-name-link").first().waitFor({ state: "detached" });
    }
    const chooser = page.waitForEvent("filechooser");
    await menu(indexed ? "Restore backup" : "Open workspace");
    if (indexed) await el(".el-message-box .el-button--primary").click();
    await (await chooser).setFiles({ name: "test.mmlproj", mimeType: "application/json", buffer: backup });
    await el(".configuration-name-link").first().waitFor();
    const again = page.waitForEvent("download");
    await menu(indexed ? "Export backup" : "Save");
    assert.deepEqual(JSON.parse(readFileSync(await (await again).path())), data);
    if (indexed) {
      await page.addInitScript(() => {
        const create = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (blob) =>
          create(
            blob.type.includes("javascript")
              ? new Blob(["Object.defineProperty(self,'indexedDB',{value:undefined});", blob], { type: blob.type })
              : blob,
          );
      });
      await page.reload();
      await page.getByText(/IndexedDB unavailable/).waitFor();
      await el(".project-menu").filter({ hasText: "Workspace" }).waitFor();
    }
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
    console.log("PASS file:// " + storage + " / restore / zero external requests");
  }
} finally {
  await browser.close();
}
