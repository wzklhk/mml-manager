import { chromium } from "playwright-core";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync, readdirSync } from "node:fs";
import { unzipSync, zipSync } from "fflate";
import { product } from "../scripts/version.ts";
const root = process.cwd();
const { version } = product();
const fixture = resolve(root, "tests/fixtures/test_sample.mml");
const example = (name) => resolve(root, "examples/test_ne_" + name);
export function webZip() {
  const files = {};
  for (const path of ["index.html", ...readdirSync("dist/onedir/assets").map((f) => "assets/" + f)])
    files[path] = readFileSync("dist/onedir/" + path);
  return zipSync(files);
}
export async function verifyBrowser(zip, html, performanceTest = false) {
  const tmp = mkdtempSync(resolve("验收 空格-"));
  const files = new Map();
  for (const [path, data] of Object.entries(unzipSync(zip))) {
    assert.match(path, /^(index\.html|assets\/[\w.-]+\.(css|js))$/);
    files.set("/中文 路径/OneDir/" + path, data);
  }
  files.set("/中文 路径/OneFile/mml-manager.html", html);
  for (const [name, bytes] of files) {
    const path = tmp + name;
    mkdirSync(resolve(path, ".."), { recursive: true });
    writeFileSync(path, bytes);
  }
  const server = createServer((req, res) => {
    const path = decodeURIComponent(req.url);
    if (!files.has(path) || req.method !== "GET") {
      res.writeHead(404);
      res.end();
      return;
    }
    res.setHeader(
      "Content-Type",
      path.endsWith(".html") ? "text/html" : path.endsWith(".js") ? "text/javascript" : "text/css",
    );
    res.end(files.get(path));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  const executablePath =
    process.env.CHROME_PATH ||
    [
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
      "/usr/bin/chromium",
      "/usr/bin/google-chrome",
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ].find(existsSync);
  let browser;
  try {
    browser = await chromium.launch({ executablePath, headless: true });
    for (const name of [...files.keys()].filter((k) => k.endsWith(".html")))
      for (const http of [false, true]) {
        const href = (path) => (http ? new URL(path, origin).href : pathToFileURL(tmp + path).href);
        const url = href(name);
        const allowed = new Set(
          [...files.keys()].filter((p) => p.startsWith(name.slice(0, name.lastIndexOf("/") + 1))).map(href),
        );
        console.log("Testing", http ? "HTTP" : "file://", name);

        const ctx = await browser.newContext({
          offline: !http,
          locale: "en-US",
          viewport: { width: 1600, height: 950 },
        });
        await ctx.addInitScript(() => {
          window.showSaveFilePicker = window.showOpenFilePicker = undefined;
        });
        const page = await ctx.newPage();
        page.setDefaultTimeout(15000);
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
        const unexpected = (r) =>
          !r.url().startsWith("blob:") && (!allowed.has(r.url().split("#")[0]) || r.method() !== "GET");
        ctx.on("request", (r) => {
          if (unexpected(r)) requests.push(r.url());
        });
        await ctx.route("**/*", (route) => (unexpected(route.request()) ? route.abort() : route.continue()));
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
        await el(".project-menu").waitFor();
        const upload = el(".configuration-heading-actions input[type=file]");
        {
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
        const exportedBytes = readFileSync(await (await exported).path());
        await upload.setInputFiles({ name: "reimport.mml", mimeType: "text/plain", buffer: exportedBytes });
        await el(".configuration-name-link").filter({ hasText: "reimport.mml" }).waitFor();
        const workbook = JSON.parse(readFileSync("tests/golden/input.json", "utf8")).board;
        await upload.setInputFiles({
          name: "import.xlsx",
          mimeType: "application/octet-stream",
          buffer: Buffer.from(workbook, "base64"),
        });
        await el(".configuration-name-link").filter({ hasText: "import.xlsx" }).waitFor();
        await go("models");
        await el(".model-table").waitFor();
        await el(".model-page-heading button").click();
        {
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
        assert.ok(page.workers().length);
        assert.match(await el(".project-menu").innerText(), /Unsaved/);
        assert.equal(
          await page.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true }))),
          false,
        );
        const save = page.waitForEvent("download");
        await menu("Save");
        const backup = readFileSync(await (await save).path());
        const data = JSON.parse(backup);
        assert.equal(data.snapshots.length, 4);
        assert.equal(data.models[0].status, "ACTIVE");
        assert.ok(backup.includes("Edited"));
        assert.match(await el(".project-menu").innerText(), /Unsaved/);
        if (http && name.includes("OneFile")) {
          for (const mode of ["cancel", "denied", "fail", "granted"]) {
            await page.evaluate((mode) => {
              window.showSaveFilePicker = async () => {
                if (mode === "cancel") throw new DOMException("cancel", "AbortError");
                return {
                  name: "mock.mmlproj",
                  requestPermission: async () => (mode === "denied" ? "denied" : "granted"),
                  createWritable: async () => ({
                    write: async (blob) => {
                      if (mode === "fail") throw Error("write failed");
                      window.savedBytes = await blob.text();
                    },
                    close: async () => {
                      window.closedFile = true;
                    },
                    abort: async () => {
                      window.abortedFile = true;
                    },
                  }),
                };
              };
            }, mode);
            await menu("Save as");
            await el(".project-menu:not(.is-loading)").waitFor();
            if (mode === "granted") {
              await el(".project-menu").filter({ hasText: "Workspace" }).waitFor();
              assert.equal(await page.evaluate(() => window.closedFile), true);
              assert.deepEqual(JSON.parse(await page.evaluate(() => window.savedBytes)), data);
            } else assert.match(await el(".project-menu").innerText(), /Unsaved/);
          }
          assert.equal(await page.evaluate(() => window.abortedFile), true);
        }

        await go("configurations");
        await page.reload();
        await el(".project-menu").waitFor();
        assert.equal(data.appVersion, version);
        assert.equal(data.schemaVersion, 1);
        assert.equal(data.snapshots[0].tables.BOARD.rows.length, 5);
        assert.equal(data.snapshots[1].tables.SUBRACK.rows[0].values.NAME, "Edited");
        assert.equal(await el(".configuration-name-link").count(), 0);
        const chooser = page.waitForEvent("filechooser");
        await menu("Open workspace");
        await (await chooser).setFiles({ name: "test.mmlproj", mimeType: "application/json", buffer: backup });
        await el(".configuration-name-link").first().waitFor();
        const again = page.waitForEvent("download");
        await menu("Save");
        assert.deepEqual(JSON.parse(readFileSync(await (await again).path())), data);
        if (http && name.includes("OneDir")) {
          await menu("Restore or enable local backup");
          await el(".project-menu").filter({ hasText: "Unsaved" }).waitFor();
          await page.reload();
          await menu("Restore or enable local backup");
          await el(".configuration-name-link").first().waitFor();
          assert.equal(await el(".configuration-name-link").count(), 4);
          // Use the same URL to catch accidental reliance on the pathname alone.
          const production = files.get(name);
          await page.evaluate(() => {
            localStorage.setItem("theme", "dark");
            localStorage.setItem("mml-manager:development:theme", "light");
          });
          files.set(
            name,
            Buffer.from(Buffer.from(production).toString().replace("<html ", '<html data-environment="development" ')),
          );
          await page.reload();
          await el(".workspace-brand").filter({ hasText: "[DEV]" }).waitFor();
          assert.equal(await el("html").getAttribute("data-theme"), "light");
          await menu("Restore or enable local backup");
          await el(".project-menu").filter({ hasText: "Unsaved" }).waitFor();
          assert.equal(await el(".configuration-name-link").count(), 0);
          files.set(name, production);
          await page.reload();
          await menu("Restore or enable local backup");
          await el(".configuration-name-link").first().waitFor();
          assert.equal(await el(".configuration-name-link").count(), 4);
          assert.equal(await el("html").getAttribute("data-theme"), "dark");
          assert.equal(await el(".workspace-brand").filter({ hasText: "[DEV]" }).count(), 0);
          await menu("Clear local data");
          await el(".el-message-box .el-button--primary").click();
          await el(".configuration-name-link").first().waitFor({ state: "detached" });
        }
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
        await menu("Restore or enable local backup");
        await page
          .getByText(/IndexedDB unavailable/)
          .first()
          .waitFor();
        await upload.setInputFiles(fixture);
        await el(".configuration-name-link").first().waitFor();
        assert.deepEqual(requests, []);
        assert.deepEqual(errors, []);
        console.log("PASS workspace / storage disabled / zero external requests");
        if (performanceTest && !http && name.includes("OneFile")) await measure(page, upload);
        await ctx.close();
      }
  } finally {
    await browser?.close();
    server.close();
    rmSync(tmp, { recursive: true, force: true });
  }
}
async function measure(page, upload) {
  const count = 100000;
  const buffer = Buffer.from(
    Array.from({ length: count }, (_, i) => "ADD BIG:ID=" + i + ',NAME="Sample",FLAG=true;').join("\n"),
  );
  await page.evaluate(() => {
    window.framesCount = 0;
    const tick = () => {
      window.framesCount++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const start = Date.now();
  await upload.setInputFiles({ name: "big.mml", mimeType: "text/plain", buffer });
  await page.locator(".configuration-name-link").filter({ hasText: "big.mml" }).waitFor({ timeout: 90000 });
  const frames = await page.evaluate(() => window.framesCount);
  assert.ok(frames > 0);
  console.log({ count, bytes: buffer.length, elapsed: Date.now() - start, frames });
}
if (process.argv[1] === import.meta.filename)
  await verifyBrowser(webZip(), readFileSync("dist/onefile/mml-manager.html"), process.argv.includes("--perf"));
