import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import { resolve, relative, join } from "node:path";
import { fileURLToPath } from "node:url";
import { root as defaultRoot } from "../frontend/mode.mjs";
import { checkVersion, readVersion } from "./version.mjs";
import { buildApp, ensureFrontendDeps } from "./build.mjs";

const win = process.platform === "win32";

export const ALL_STAGES = [
  "version",
  "frontend-unit",
  "backend-pytest",
  "cross-contract",
  "server-e2e",
  "standalone-file-e2e",
  "standalone-indexeddb-e2e",
  "format",
];

const STAGE_META = {
  version: {
    title: "版本一致性与元数据门禁",
    tcIds: ["TC-VER-01"],
  },
  "frontend-unit": {
    title: "前端单元测试与发布工程校验",
    tcIds: [
      "TC-VER-02",
      "TC-VER-03",
      "TC-VER-04",
      "TC-PAR-05",
      "TC-MOD-06",
      "TC-PRJ-01",
      "TC-REL-01",
      "TC-REL-02",
      "TC-REL-03",
    ],
  },
  "backend-pytest": {
    title: "后端 pytest 单元测试、API 与 CLI 套件",
    tcIds: [
      "TC-PAR-01..04",
      "TC-CFG-01..10",
      "TC-EXP-01..03",
      "TC-CMP-01..02",
      "TC-MOD-01..05",
      "TC-ANA-01..04",
      "TC-PRJ-02..04",
      "TC-CLI-01..03",
    ],
  },
  "cross-contract": {
    title: "Python ↔ Frontend 跨语言契约对照",
    tcIds: ["TC-CTR-01..11"],
  },
  "server-e2e": {
    title: "Server 模式构建与无头浏览器 E2E",
    tcIds: ["TC-E2E-01"],
  },
  "standalone-file-e2e": {
    title: "Standalone (file) 构建与断网浏览器 E2E",
    tcIds: ["TC-E2E-02"],
  },
  "standalone-indexeddb-e2e": {
    title: "Standalone (indexeddb) 构建与断网浏览器 E2E",
    tcIds: ["TC-E2E-03"],
  },
  format: {
    title: "代码规范检查（Vue 顺序 / Prettier / Black）",
    tcIds: ["TC-FMT-01"],
  },
};

function execCaptured(cwd, cmd, args, extraEnv = {}) {
  const start = Date.now();
  const result = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      PYTHONIOENCODING: "utf-8",
      ...extraEnv,
    },
    maxBuffer: 20 * 1024 * 1024,
  });
  const durationMs = Date.now() - start;
  const stdout = result.stdout || "";
  const stderr = result.stderr || "";
  const exitCode = result.error ? 1 : (result.status ?? 1);
  const errorText = result.error ? String(result.error.message || result.error) : "";
  return {
    exitCode,
    durationMs,
    stdout,
    stderr: errorText ? `${errorText}\n${stderr}`.trim() : stderr,
  };
}

function unescapeXml(str) {
  return String(str || "")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

function parseXmlAttrs(attrString) {
  const attrs = {};
  for (const match of attrString.matchAll(/(\w+)="([^"]*)"/g)) {
    attrs[match[1]] = unescapeXml(match[2]);
  }
  return attrs;
}

export function parseJunitXml(xml) {
  const cases = [];
  const tagRe = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const match of xml.matchAll(tagRe)) {
    const attrs = parseXmlAttrs(match[1]);
    const inner = match[2] || "";
    const durationMs = Math.round((Number.parseFloat(attrs.time || "0") || 0) * 1000);
    const fullName = attrs.classname ? `${attrs.classname}::${attrs.name}` : attrs.name || "unnamed";
    let status = "pass";
    let detail = "";
    const failMatch = inner.match(/<(?:failure|error)\b([^>]*)>([\s\S]*?)<\/(?:failure|error)>/);
    const skipMatch = inner.match(/<skipped\b([^>]*?)(?:\/>|>([\s\S]*?)<\/skipped>)/);
    if (failMatch) {
      status = "fail";
      const failAttrs = parseXmlAttrs(failMatch[1]);
      detail = (failAttrs.message || unescapeXml(failMatch[2]).trim()).slice(0, 800);
    } else if (skipMatch) {
      status = "skip";
      const skipAttrs = parseXmlAttrs(skipMatch[1]);
      detail = (skipAttrs.message || unescapeXml(skipMatch[2] || "").trim()).slice(0, 400);
    }
    cases.push({ name: fullName, status, durationMs, detail });
  }
  return cases;
}

export function parseNodeTap(output) {
  const lines = String(output || "").split(/\r?\n/);
  const subtests = [];
  const topTests = [];

  const collect = (target, line, index) => {
    const m = line.match(/^(ok|not ok)\s+\d+\s+-\s+(.*)$/);
    if (!m) return false;
    const ok = m[1] === "ok";
    let rawName = m[2].trim();
    let status = ok ? "pass" : "fail";
    let detail = "";
    const directive = rawName.match(/\s+#\s*(SKIP|TODO)\b(.*)$/i);
    if (directive) {
      status = "skip";
      detail = directive[2].trim();
      rawName = rawName.slice(0, directive.index).trim();
    }
    let durationMs = 0;
    if (index + 1 < lines.length && lines[index + 1].trim() === "---") {
      for (let j = index + 2; j < lines.length; j++) {
        const t = lines[j].trim();
        if (t === "...") break;
        const dur = t.match(/^duration_ms:\s*([0-9.]+)/);
        if (dur) durationMs = Math.round(Number.parseFloat(dur[1]) || 0);
        if (status === "fail" && !detail && t.startsWith("error:")) {
          detail = t.slice(6).trim();
        }
      }
    }
    target.push({ name: rawName, status, durationMs, detail });
    return true;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("    ")) {
      collect(subtests, line.slice(4), i);
    } else if (/^(ok|not ok)\s+\d+\s+-/.test(line)) {
      collect(topTests, line, i);
    }
  }
  return subtests.length > 0 ? subtests : topTests;
}

export function parsePassLines(output, prefix = "PASS ") {
  const cases = [];
  for (const line of String(output || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith(prefix)) {
      cases.push({
        name: trimmed.slice(prefix.length).trim(),
        status: "pass",
        durationMs: 0,
        detail: "",
      });
    }
  }
  return cases;
}

function getGitInfo(baseRoot) {
  const git = (...args) => {
    const res = spawnSync("git", args, { cwd: baseRoot, encoding: "utf8" });
    return res.status === 0 ? res.stdout.trim() : "";
  };
  return {
    branch: git("rev-parse", "--abbrev-ref", "HEAD") || "unknown",
    commit: git("rev-parse", "--short", "HEAD") || "unknown",
    fullCommit: git("rev-parse", "HEAD") || "unknown",
    dirty: Boolean(git("status", "--porcelain")),
  };
}

function defaultPython(baseRoot) {
  const back = resolve(baseRoot, "backend");
  const py = resolve(back, win ? ".venv/Scripts/python.exe" : ".venv/bin/python");
  if (fs.existsSync(py)) return py;
  const venvCreate = spawnSync(win ? "python" : "python3", ["-m", "venv", ".venv"], {
    cwd: back,
    stdio: "inherit",
  });
  if (venvCreate.status !== 0) throw Error("Failed to create backend/.venv");
  const pipInstall = spawnSync(py, ["-m", "pip", "install", "-e", ".[test]"], {
    cwd: back,
    stdio: "inherit",
  });
  if (pipInstall.status !== 0) throw Error("Failed to install backend test dependencies");
  return py;
}

function formatDuration(ms) {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function escapeHtml(str) {
  return String(str || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeMdCell(str) {
  return String(str || "")
    .replaceAll("|", "\\|")
    .replaceAll(/\r?\n/g, " ");
}

function summarizeCases(cases, fallbackStatus) {
  if (cases.length === 0) {
    return {
      total: 1,
      passed: fallbackStatus === "pass" ? 1 : 0,
      failed: fallbackStatus === "fail" ? 1 : 0,
      skipped: fallbackStatus === "skip" ? 1 : 0,
    };
  }
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  for (const item of cases) {
    if (item.status === "pass") passed += 1;
    else if (item.status === "fail") failed += 1;
    else skipped += 1;
  }
  return { total: cases.length, passed, failed, skipped };
}

export function renderMarkdownReport(report) {
  const verdict = report.summary.failedStages === 0 ? "PASS (全部通过)" : "FAIL (存在失败)";
  const lines = [
    `# MML Manager 自动化测试报告`,
    ``,
    `- **测试结论**：${verdict}`,
    `- **应用版本**：\`${report.meta.version}\``,
    `- **代码分支 / 提交**：\`${report.meta.git.branch}\` @ \`${report.meta.git.commit}\`${report.meta.git.dirty ? " (working tree dirty)" : ""}`,
    `- **执行时间**：${report.meta.startedAt}（总耗时 ${formatDuration(report.meta.totalDurationMs)}）`,
    `- **运行环境**：${report.meta.platform} | Node ${report.meta.nodeVersion} | Python ${report.meta.pythonVersion}`,
    `- **测试用例基线**：[docs/TEST_CASES.md](../../docs/TEST_CASES.md)`,
    ``,
    `## 1. 总览统计`,
    ``,
    `| 指标 | 数量 |`,
    `| :--- | ---: |`,
    `| 执行阶段总数 | ${report.summary.totalStages} |`,
    `| 阶段通过 / 失败 / 跳过 | ${report.summary.passedStages} / ${report.summary.failedStages} / ${report.summary.skippedStages} |`,
    `| 自动化子用例总数 | ${report.summary.totalCases} |`,
    `| 子用例通过 / 失败 / 跳过 | ${report.summary.passedCases} / ${report.summary.failedCases} / ${report.summary.skippedCases} |`,
    ``,
    `## 2. 分阶段执行结果`,
    ``,
    `| 阶段 ID | 测试阶段 | 映射用例编号 | 状态 | 通过 / 失败 / 跳过 | 耗时 |`,
    `| :--- | :--- | :--- | :--- | ---: | ---: |`,
  ];

  for (const stage of report.stages) {
    const icon = stage.status === "pass" ? "PASS" : stage.status === "skip" ? "SKIP" : "FAIL";
    lines.push(
      `| \`${stage.id}\` | ${escapeMdCell(stage.title)} | ${stage.tcIds.map((id) => `\`${id}\``).join(", ")} | **${icon}** | ${stage.counts.passed} / ${stage.counts.failed} / ${stage.counts.skipped} | ${formatDuration(stage.durationMs)} |`,
    );
  }

  lines.push(``, `## 3. 各阶段明细`);

  for (const stage of report.stages) {
    lines.push(
      ``,
      `### ${stage.title} (\`${stage.id}\`)`,
      ``,
      `- **状态**：${stage.status.toUpperCase()}`,
      `- **命令**：\`${stage.command}\``,
      `- **耗时**：${formatDuration(stage.durationMs)}`,
    );
    if (stage.note) {
      lines.push(`- **说明**：${stage.note}`);
    }
    if (stage.cases.length > 0) {
      lines.push(``, `| # | 用例 / 校验项 | 状态 | 耗时 | 备注 |`, `| ---: | :--- | :--- | ---: | :--- |`);
      stage.cases.forEach((c, idx) => {
        lines.push(
          `| ${idx + 1} | ${escapeMdCell(c.name)} | ${c.status.toUpperCase()} | ${formatDuration(c.durationMs)} | ${escapeMdCell(c.detail)} |`,
        );
      });
    }
    if (stage.status === "fail" && stage.outputTail) {
      lines.push(``, `<details><summary>失败输出片段</summary>`, ``, "```text", stage.outputTail, "```", `</details>`);
    }
  }

  return lines.join("\n") + "\n";
}

export function renderHtmlReport(report) {
  const passedAll = report.summary.failedStages === 0;
  const stageBlocks = report.stages
    .map((stage) => {
      const badgeClass = stage.status === "pass" ? "pass" : stage.status === "skip" ? "skip" : "fail";
      const rows = stage.cases
        .map(
          (c, i) => `
          <tr data-status="${escapeHtml(c.status)}">
            <td class="num">${i + 1}</td>
            <td class="mono">${escapeHtml(c.name)}</td>
            <td><span class="badge ${escapeHtml(c.status)}">${escapeHtml(c.status.toUpperCase())}</span></td>
            <td class="num">${escapeHtml(formatDuration(c.durationMs))}</td>
            <td>${escapeHtml(c.detail)}</td>
          </tr>`,
        )
        .join("");

      const detailTable =
        stage.cases.length > 0
          ? `<div class="table-wrap"><table>
              <thead><tr><th class="num">#</th><th>用例 / 校验项</th><th>状态</th><th class="num">耗时</th><th>备注</th></tr></thead>
              <tbody>${rows}</tbody>
            </table></div>`
          : `<p class="muted">${escapeHtml(stage.note || "无子用例明细。")}</p>`;

      const failureBlock =
        stage.status === "fail" && stage.outputTail
          ? `<pre class="error-log">${escapeHtml(stage.outputTail)}</pre>`
          : "";

      return `
      <details class="stage-card" data-status="${escapeHtml(stage.status)}" ${stage.status === "fail" ? "open" : ""}>
        <summary>
          <div class="stage-head">
            <span class="badge ${badgeClass}">${escapeHtml(stage.status.toUpperCase())}</span>
            <strong>${escapeHtml(stage.title)}</strong>
            <code class="stage-id">${escapeHtml(stage.id)}</code>
          </div>
          <div class="stage-meta">
            <span>${stage.counts.passed} 通过 / ${stage.counts.failed} 失败 / ${stage.counts.skipped} 跳过</span>
            <span>${escapeHtml(formatDuration(stage.durationMs))}</span>
          </div>
        </summary>
        <div class="stage-body">
          <div class="cmd-line"><strong>映射用例：</strong>${stage.tcIds.map((id) => `<code>${escapeHtml(id)}</code>`).join(" ")}</div>
          <div class="cmd-line"><strong>执行命令：</strong><code>${escapeHtml(stage.command)}</code></div>
          ${stage.note ? `<div class="cmd-line"><strong>说明：</strong>${escapeHtml(stage.note)}</div>` : ""}
          ${detailTable}
          ${failureBlock}
        </div>
      </details>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>MML Manager 自动化测试报告 - ${escapeHtml(report.meta.version)}</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f6f8fa;
      --card: #ffffff;
      --border: #d0d7de;
      --text: #1f2328;
      --muted: #656d76;
      --pass-bg: #dafbe1;
      --pass-fg: #116329;
      --fail-bg: #ffebe9;
      --fail-fg: #cf222e;
      --skip-bg: #fff8c5;
      --skip-fg: #9a6700;
      --code-bg: #f0f3f6;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0d1117;
        --card: #161b22;
        --border: #30363d;
        --text: #e6edf3;
        --muted: #8b949e;
        --pass-bg: #12261e;
        --pass-fg: #3fb950;
        --fail-bg: #2c1619;
        --fail-fg: #f85149;
        --skip-bg: #2b2312;
        --skip-fg: #d29922;
        --code-bg: #21262d;
      }
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }
    .container { max-width: 1120px; margin: 0 auto; padding: 24px 20px 48px; }
    header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 20px; }
    h1 { margin: 0; font-size: 24px; }
    .verdict { padding: 6px 14px; border-radius: 999px; font-weight: 700; font-size: 14px; }
    .verdict.pass { background: var(--pass-bg); color: var(--pass-fg); }
    .verdict.fail { background: var(--fail-bg); color: var(--fail-fg); }
    .meta-bar { display: flex; flex-wrap: wrap; gap: 10px 20px; font-size: 13px; color: var(--muted); background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 12px 16px; margin-bottom: 18px; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 20px; }
    .kpi { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
    .kpi-label { font-size: 12px; color: var(--muted); }
    .kpi-val { font-size: 24px; font-weight: 700; margin-top: 4px; }
    .kpi-val.pass { color: var(--pass-fg); }
    .kpi-val.fail { color: var(--fail-fg); }
    .kpi-val.skip { color: var(--skip-fg); }
    .toolbar { display: flex; gap: 8px; margin-bottom: 14px; flex-wrap: wrap; }
    .toolbar button { border: 1px solid var(--border); background: var(--card); color: var(--text); border-radius: 6px; padding: 6px 12px; cursor: pointer; font-size: 13px; }
    .toolbar button.active { border-color: #2f81f7; color: #2f81f7; font-weight: 600; }
    .stage-card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; margin-bottom: 12px; overflow: hidden; }
    .stage-card summary { list-style: none; display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 16px; cursor: pointer; flex-wrap: wrap; }
    .stage-card summary::-webkit-details-marker { display: none; }
    .stage-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .stage-meta { display: flex; gap: 14px; font-size: 13px; color: var(--muted); }
    .stage-body { border-top: 1px solid var(--border); padding: 12px 16px 16px; }
    .cmd-line { font-size: 13px; margin-bottom: 8px; word-break: break-all; }
    code { background: var(--code-bg); padding: 2px 6px; border-radius: 4px; font-size: 12px; }
    .stage-id { color: var(--muted); }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; }
    .badge.pass { background: var(--pass-bg); color: var(--pass-fg); }
    .badge.fail { background: var(--fail-bg); color: var(--fail-fg); }
    .badge.skip { background: var(--skip-bg); color: var(--skip-fg); }
    .table-wrap { overflow-x: auto; margin-top: 10px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 7px 10px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 600; }
    .num { text-align: right; white-space: nowrap; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
    .muted { color: var(--muted); font-size: 13px; }
    .error-log { background: var(--code-bg); border: 1px solid var(--border); border-radius: 6px; padding: 12px; overflow-x: auto; font-size: 12px; white-space: pre-wrap; margin-top: 12px; }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>MML Manager 自动化测试报告</h1>
      <span class="verdict ${passedAll ? "pass" : "fail"}">${passedAll ? "PASS · 全部通过" : "FAIL · 存在失败"}</span>
    </header>
    <div class="meta-bar">
      <span><strong>版本：</strong><code>${escapeHtml(report.meta.version)}</code></span>
      <span><strong>分支 / 提交：</strong><code>${escapeHtml(report.meta.git.branch)}</code> @ <code>${escapeHtml(report.meta.git.commit)}</code></span>
      <span><strong>开始时间：</strong>${escapeHtml(report.meta.startedAt)}</span>
      <span><strong>总耗时：</strong>${escapeHtml(formatDuration(report.meta.totalDurationMs))}</span>
      <span><strong>环境：</strong>${escapeHtml(report.meta.platform)} · Node ${escapeHtml(report.meta.nodeVersion)} · Python ${escapeHtml(report.meta.pythonVersion)}</span>
    </div>
    <section class="kpis">
      <div class="kpi"><div class="kpi-label">阶段总数</div><div class="kpi-val">${report.summary.totalStages}</div></div>
      <div class="kpi"><div class="kpi-label">自动化用例总数</div><div class="kpi-val">${report.summary.totalCases}</div></div>
      <div class="kpi"><div class="kpi-label">用例通过</div><div class="kpi-val pass">${report.summary.passedCases}</div></div>
      <div class="kpi"><div class="kpi-label">用例失败</div><div class="kpi-val fail">${report.summary.failedCases}</div></div>
      <div class="kpi"><div class="kpi-label">用例跳过</div><div class="kpi-val skip">${report.summary.skippedCases}</div></div>
    </section>
    <div class="toolbar">
      <button type="button" class="active" data-filter="all">全部阶段</button>
      <button type="button" data-filter="pass">仅看通过</button>
      <button type="button" data-filter="fail">仅看失败</button>
      <button type="button" data-filter="skip">仅看跳过</button>
      <button type="button" id="toggle-all">展开/折叠全部</button>
    </div>
    <main id="stages">${stageBlocks}</main>
  </div>
  <script>
    const buttons = document.querySelectorAll('.toolbar button[data-filter]');
    const cards = document.querySelectorAll('.stage-card');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        buttons.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const filter = btn.dataset.filter;
        cards.forEach((card) => {
          card.classList.toggle('hidden', filter !== 'all' && card.dataset.status !== filter);
        });
      });
    });
    let expanded = false;
    document.getElementById('toggle-all').addEventListener('click', () => {
      expanded = !expanded;
      cards.forEach((card) => { card.open = expanded; });
    });
  </script>
</body>
</html>
`;
}

export function parseReportArgs(argv) {
  const options = {
    outDir: "reports/latest",
    skipBrowser: false,
    withFormat: false,
    only: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--skip-browser") {
      options.skipBrowser = true;
    } else if (arg === "--with-format") {
      options.withFormat = true;
    } else if (arg === "--out") {
      const next = argv[++i];
      if (!next) throw Error("Missing value for --out");
      options.outDir = next;
    } else if (arg.startsWith("--out=")) {
      options.outDir = arg.slice("--out=".length);
    } else if (arg === "--only") {
      const next = argv[++i];
      if (!next) throw Error("Missing value for --only");
      options.only = next.split(",").map((s) => s.trim()).filter(Boolean);
    } else if (arg.startsWith("--only=")) {
      options.only = arg.slice("--only=".length).split(",").map((s) => s.trim()).filter(Boolean);
    } else if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else {
      throw Error(`Unknown report option: ${arg}`);
    }
  }
  if (options.only) {
    for (const id of options.only) {
      if (!ALL_STAGES.includes(id)) {
        throw Error(`Unknown stage "${id}". Valid stages: ${ALL_STAGES.join(", ")}`);
      }
    }
  }
  return options;
}

const reportUsage = `Usage: node scripts/test_report.mjs [options]
       bash run.sh report [options]
       .\\run.ps1 report [options]

Options:
  --out <dir>         Output directory for reports (default: reports/latest)
  --skip-browser      Skip headless Chromium E2E stages
  --with-format       Include Vue block order, Prettier, and Python Black checks
  --only <a,b,...>    Run only selected stages (${ALL_STAGES.join(",")})
  -h, --help          Show this help`;

export function runTestReport({ argv = [], baseRoot = defaultRoot, pythonResolver = null } = {}) {
  const options = parseReportArgs(argv);
  if (options.help) {
    console.log(reportUsage);
    return { exitCode: 0 };
  }

  const front = resolve(baseRoot, "frontend");
  const back = resolve(baseRoot, "backend");
  const outDir = resolve(baseRoot, options.outDir);
  const startedAt = new Date().toISOString();
  const totalStart = Date.now();

  const selectedStages = options.only
    ? options.only
    : ALL_STAGES.filter((id) => {
        if (id === "format" && !options.withFormat) return false;
        return true;
      });

  const needsPython = selectedStages.some((id) =>
    ["backend-pytest", "cross-contract", "server-e2e", "format"].includes(id),
  );
  const needsFrontend = selectedStages.some((id) =>
    ["frontend-unit", "cross-contract", "server-e2e", "standalone-file-e2e", "standalone-indexeddb-e2e", "format"].includes(
      id,
    ),
  );

  if (needsFrontend) {
    ensureFrontendDeps(baseRoot, (cwd, cmd, cmdArgs) => {
      const res = spawnSync(cmd, cmdArgs, { cwd, stdio: "inherit" });
      if (res.error) throw res.error;
      if (res.status !== 0) throw Error(`${cmd} failed (${res.status})`);
    });
  }

  const py = needsPython ? (pythonResolver ? pythonResolver() : defaultPython(baseRoot)) : null;
  const pyVer = py
    ? (spawnSync(py, ["--version"], { encoding: "utf8" }).stdout || "").trim().replace(/^Python\s+/i, "") || "unknown"
    : "skipped";

  const stageResults = [];
  const browserStages = new Set(["server-e2e", "standalone-file-e2e", "standalone-indexeddb-e2e"]);

  for (const id of selectedStages) {
    const meta = STAGE_META[id];
    if (options.skipBrowser && browserStages.has(id)) {
      const skipped = {
        id,
        title: meta.title,
        tcIds: meta.tcIds,
        status: "skip",
        command: "(skipped by --skip-browser)",
        durationMs: 0,
        note: "已通过 --skip-browser 跳过无头浏览器阶段",
        cases: [{ name: meta.title, status: "skip", durationMs: 0, detail: "--skip-browser" }],
        counts: { total: 1, passed: 0, failed: 0, skipped: 1 },
        outputTail: "",
      };
      stageResults.push(skipped);
      console.log(`[SKIP] ${id} (${meta.title})`);
      continue;
    }

    console.log(`[RUN ] ${id} - ${meta.title}`);
    const stageStart = Date.now();
    let status = "pass";
    let command = "";
    let note = "";
    let cases = [];
    let rawOutput = "";

    try {
      if (id === "version") {
        command = "node scripts/version.mjs check";
        const info = checkVersion(baseRoot);
        const channel = info.parsed?.channel || "stable";
        const isPrerelease = Boolean(info.parsed?.isPrerelease);
        cases = [
          {
            name: `SemVer 一致性检查 (${info.version})`,
            status: "pass",
            durationMs: Date.now() - stageStart,
            detail: `channel=${channel}, prerelease=${isPrerelease}`,
          },
        ];
      } else if (id === "frontend-unit") {
        const testFiles = fs
          .readdirSync(resolve(front, "tests"))
          .filter((f) => f.endsWith(".test.js"))
          .sort()
          .map((f) => `tests/${f}`);
        command = `node --test --test-reporter=tap ${testFiles.join(" ")}`;
        const res = execCaptured(front, process.execPath, ["--test", "--test-reporter=tap", ...testFiles]);
        rawOutput = `${res.stdout}\n${res.stderr}`.trim();
        cases = parseNodeTap(res.stdout);
        status = res.exitCode === 0 ? "pass" : "fail";
      } else if (id === "backend-pytest") {
        const junitPath = join(os.tmpdir(), `mml-pytest-${process.pid}-${Date.now()}.xml`);
        command = "python -m pytest -v --junitxml=<tmp>";
        const res = execCaptured(back, py, ["-m", "pytest", "-v", `--junitxml=${junitPath}`]);
        rawOutput = `${res.stdout}\n${res.stderr}`.trim();
        if (fs.existsSync(junitPath)) {
          cases = parseJunitXml(fs.readFileSync(junitPath, "utf8"));
          fs.unlinkSync(junitPath);
        }
        status = res.exitCode === 0 ? "pass" : "fail";
      } else if (id === "cross-contract") {
        command = "python tests/contract.py";
        const res = execCaptured(back, py, ["tests/contract.py"]);
        rawOutput = `${res.stdout}\n${res.stderr}`.trim();
        cases = parsePassLines(res.stdout, "PASS ");
        status = res.exitCode === 0 ? "pass" : "fail";
        if (status === "fail" && cases.length === 0) {
          cases.push({ name: "contract.py", status: "fail", durationMs: res.durationMs, detail: "契约校验失败" });
        }
      } else if (id === "server-e2e") {
        command = "buildApp(server) && python tests/server_browser.py";
        buildApp({ env: { ...process.env, APP_MODE: "server" }, baseRoot });
        const res = execCaptured(back, py, ["tests/server_browser.py"]);
        rawOutput = `${res.stdout}\n${res.stderr}`.trim();
        cases = parsePassLines(res.stdout, "PASS ");
        status = res.exitCode === 0 ? "pass" : "fail";
        if (status === "fail" && cases.length === 0) {
          cases.push({ name: "server_browser.py", status: "fail", durationMs: res.durationMs, detail: "Server E2E 失败" });
        }
      } else if (id === "standalone-file-e2e") {
        command = "buildApp(standalone, file) && node tests/browser.mjs";
        const env = { ...process.env, APP_MODE: "standalone", STANDALONE_STORAGE: "file" };
        buildApp({ env, baseRoot });
        const res = execCaptured(front, process.execPath, ["tests/browser.mjs"], {
          APP_MODE: "standalone",
          STANDALONE_STORAGE: "file",
        });
        rawOutput = `${res.stdout}\n${res.stderr}`.trim();
        cases = parsePassLines(res.stdout, "PASS ");
        status = res.exitCode === 0 ? "pass" : "fail";
        if (status === "fail" && cases.length === 0) {
          cases.push({
            name: "browser.mjs (file)",
            status: "fail",
            durationMs: res.durationMs,
            detail: "Standalone file E2E 失败",
          });
        }
      } else if (id === "standalone-indexeddb-e2e") {
        command = "buildApp(standalone, indexeddb) && node tests/browser.mjs";
        const env = { ...process.env, APP_MODE: "standalone", STANDALONE_STORAGE: "indexeddb" };
        buildApp({ env, baseRoot });
        const res = execCaptured(front, process.execPath, ["tests/browser.mjs"], {
          APP_MODE: "standalone",
          STANDALONE_STORAGE: "indexeddb",
        });
        rawOutput = `${res.stdout}\n${res.stderr}`.trim();
        cases = parsePassLines(res.stdout, "PASS ");
        status = res.exitCode === 0 ? "pass" : "fail";
        if (status === "fail" && cases.length === 0) {
          cases.push({
            name: "browser.mjs (indexeddb)",
            status: "fail",
            durationMs: res.durationMs,
            detail: "Standalone indexeddb E2E 失败",
          });
        }
      } else if (id === "format") {
        command = "npm run format:check:vue && python -m black --check backend/src/app backend/tests";
        const npmCmd = win ? "npm.cmd" : "npm";
        const vueRes = execCaptured(front, npmCmd, ["run", "format:check:vue"]);
        const blackProbe = spawnSync(py, ["-c", "import black"], { stdio: "ignore" });
        let blackRes;
        let blackSkipped = false;
        if (blackProbe.status === 0) {
          blackRes = execCaptured(baseRoot, py, ["-m", "black", "--check", "backend/src/app", "backend/tests"]);
        } else {
          blackSkipped = true;
          blackRes = { exitCode: 0, durationMs: 0, stdout: "", stderr: "black 未安装在 backend/.venv" };
        }
        cases = [
          {
            name: "Vue SFC 区块顺序 + Prettier",
            status: vueRes.exitCode === 0 ? "pass" : "fail",
            durationMs: vueRes.durationMs,
            detail: vueRes.exitCode === 0 ? "通过" : "存在格式或区块顺序问题",
          },
          {
            name: "Python Black 格式检查",
            status: blackSkipped ? "skip" : blackRes.exitCode === 0 ? "pass" : "fail",
            durationMs: blackRes.durationMs,
            detail: blackSkipped ? "未安装 dev 依赖 black（pip install -e ./backend[dev]）" : blackRes.exitCode === 0 ? "通过" : "存在格式差异",
          },
        ];
        rawOutput = [vueRes.stdout, vueRes.stderr, blackRes.stdout, blackRes.stderr].filter(Boolean).join("\n");
        status = vueRes.exitCode === 0 && blackRes.exitCode === 0 ? "pass" : "fail";
      }
    } catch (err) {
      status = "fail";
      rawOutput = String(err?.stack || err?.message || err);
      cases.push({
        name: id,
        status: "fail",
        durationMs: Date.now() - stageStart,
        detail: String(err?.message || err),
      });
    }

    const durationMs = Date.now() - stageStart;
    const counts = summarizeCases(cases, status);
    const outputTail = rawOutput ? rawOutput.split(/\r?\n/).slice(-80).join("\n") : "";
    stageResults.push({
      id,
      title: meta.title,
      tcIds: meta.tcIds,
      status,
      command,
      durationMs,
      note,
      cases,
      counts,
      outputTail,
    });
    console.log(
      `[${status.toUpperCase()}] ${id} (${counts.passed} passed, ${counts.failed} failed, ${counts.skipped} skipped in ${formatDuration(durationMs)})`,
    );
  }

  const summary = {
    totalStages: stageResults.length,
    passedStages: stageResults.filter((s) => s.status === "pass").length,
    failedStages: stageResults.filter((s) => s.status === "fail").length,
    skippedStages: stageResults.filter((s) => s.status === "skip").length,
    totalCases: stageResults.reduce((acc, s) => acc + s.counts.total, 0),
    passedCases: stageResults.reduce((acc, s) => acc + s.counts.passed, 0),
    failedCases: stageResults.reduce((acc, s) => acc + s.counts.failed, 0),
    skippedCases: stageResults.reduce((acc, s) => acc + s.counts.skipped, 0),
  };

  const report = {
    meta: {
      version: readVersion(baseRoot),
      git: getGitInfo(baseRoot),
      startedAt,
      finishedAt: new Date().toISOString(),
      totalDurationMs: Date.now() - totalStart,
      platform: `${process.platform} ${os.arch()}`,
      nodeVersion: process.version,
      pythonVersion: pyVer,
    },
    summary,
    stages: stageResults,
  };

  fs.mkdirSync(outDir, { recursive: true });
  const mdPath = resolve(outDir, "test-report.md");
  const htmlPath = resolve(outDir, "test-report.html");
  const jsonPath = resolve(outDir, "test-report.json");

  fs.writeFileSync(mdPath, renderMarkdownReport(report), "utf8");
  fs.writeFileSync(htmlPath, renderHtmlReport(report), "utf8");
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2) + "\n", "utf8");

  console.log("");
  console.log(`Test reports written to ${relative(baseRoot, outDir) || outDir}:`);
  console.log(`  - ${relative(baseRoot, mdPath)}`);
  console.log(`  - ${relative(baseRoot, htmlPath)}`);
  console.log(`  - ${relative(baseRoot, jsonPath)}`);

  const exitCode = summary.failedStages > 0 ? 1 : 0;
  return { exitCode, report, paths: { mdPath, htmlPath, jsonPath } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { exitCode } = runTestReport({ argv: process.argv.slice(2) });
  process.exit(exitCode);
}
