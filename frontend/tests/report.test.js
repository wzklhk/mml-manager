import test from "node:test";
import assert from "node:assert/strict";
import {
  parseJunitXml,
  parseNodeTap,
  parsePassLines,
  parseReportArgs,
  renderHtmlReport,
  renderMarkdownReport,
} from "../../scripts/test_report.mjs";

test("test_report parses JUnit XML, Node TAP and PASS lines accurately", () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<testsuite name="pytest" tests="3" failures="1" skipped="1">
  <testcase classname="tests.test_api" name="test_ok" time="0.125" />
  <testcase classname="tests.test_api" name="test_fail" time="0.040">
    <failure message="AssertionError: expected 200">trace</failure>
  </testcase>
  <testcase classname="tests.test_api" name="test_skip" time="0.001">
    <skipped message="optional" />
  </testcase>
</testsuite>`;
  const junit = parseJunitXml(xml);
  assert.equal(junit.length, 3);
  assert.deepEqual(
    junit.map((c) => [c.name, c.status, c.durationMs]),
    [
      ["tests.test_api::test_ok", "pass", 125],
      ["tests.test_api::test_fail", "fail", 40],
      ["tests.test_api::test_skip", "skip", 1],
    ],
  );
  assert.match(junit[1].detail, /AssertionError/);

  const tap = `TAP version 13
# Subtest: tests/sample.test.js
    ok 1 - parses mml values
      ---
      duration_ms: 14.6
      ...
    not ok 2 - rejects bad input
      ---
      duration_ms: 3.2
      error: bad input
      ...
    ok 3 - skipped case # SKIP not applicable
      ---
      duration_ms: 0.1
      ...
ok 1 - tests/sample.test.js`;
  const tapCases = parseNodeTap(tap);
  assert.equal(tapCases.length, 3);
  assert.deepEqual(
    tapCases.map((c) => [c.name, c.status, c.durationMs]),
    [
      ["parses mml values", "pass", 15],
      ["rejects bad input", "fail", 3],
      ["skipped case", "skip", 0],
    ],
  );

  const contractCases = parsePassLines("PASS parser\nPASS types\nignored\nPASS csv\n");
  assert.deepEqual(
    contractCases.map((c) => c.name),
    ["parser", "types", "csv"],
  );
});

test("test_report parses CLI flags and renders Markdown and self-contained HTML reports", () => {
  const opts = parseReportArgs(["--out", "reports/custom", "--skip-browser", "--with-format", "--only=version,format"]);
  assert.equal(opts.outDir, "reports/custom");
  assert.equal(opts.skipBrowser, true);
  assert.equal(opts.withFormat, true);
  assert.deepEqual(opts.only, ["version", "format"]);
  assert.throws(() => parseReportArgs(["--only", "unknown-stage"]), /Unknown stage/);

  const sample = {
    meta: {
      version: "0.1.6-rc.1",
      git: { branch: "dev", commit: "abc1234", fullCommit: "abc1234", dirty: false },
      startedAt: "2026-12-22T00:00:00.000Z",
      finishedAt: "2026-12-22T00:00:05.000Z",
      totalDurationMs: 5000,
      platform: "linux x64",
      nodeVersion: "v22.0.0",
      pythonVersion: "3.12.0",
    },
    summary: {
      totalStages: 1,
      passedStages: 1,
      failedStages: 0,
      skippedStages: 0,
      totalCases: 1,
      passedCases: 1,
      failedCases: 0,
      skippedCases: 0,
    },
    stages: [
      {
        id: "version",
        title: "版本一致性与元数据门禁",
        tcIds: ["TC-VER-01"],
        status: "pass",
        command: "node scripts/version.mjs check",
        durationMs: 12,
        note: "",
        cases: [{ name: "SemVer 一致性检查", status: "pass", durationMs: 12, detail: "ok" }],
        counts: { total: 1, passed: 1, failed: 0, skipped: 0 },
        outputTail: "",
      },
    ],
  };

  const md = renderMarkdownReport(sample);
  assert.match(md, /PASS \(全部通过\)/);
  assert.match(md, /TC-VER-01/);
  assert.match(md, /SemVer 一致性检查/);

  const html = renderHtmlReport(sample);
  assert.match(html, /<!doctype html>/i);
  assert.match(html, /MML Manager 自动化测试报告/);
  assert.doesNotMatch(html, /https?:\/\/cdn/i);
});
