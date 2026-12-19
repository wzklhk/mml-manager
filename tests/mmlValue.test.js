import assert from "node:assert/strict";
import { test } from "vitest";
import { formatMmlDisplayValue, formatMmlValue, parseMmlValue } from "../packages/core/mmlValue.ts";

test("formats and parses strings and integers as MML array items", () => {
  const values = ["10.11.141.4", "10.11.141.5", 20, "020", -3];
  const text = '"10.11.141.4"&"10.11.141.5"&20&"020"&-3';

  assert.equal(formatMmlDisplayValue(values), text);
  assert.equal(formatMmlValue(values), text);
  assert.deepEqual(parseMmlValue(text), values);
});

test("preserves quoted ampersands, escapes, and the other supported scalar types", () => {
  const values = ['a&b"c', String.raw`C:\tmp`, "", 1.25, false, null];
  const text = formatMmlValue(values);

  assert.deepEqual(parseMmlValue(text), values);
  assert.deepEqual(parseMmlValue(' "a&b" \n &  20 '), ["a&b", 20]);
  assert.equal(parseMmlValue('"020"'), "020");
  assert.equal(parseMmlValue("  "), null);
});

test("rejects missing items, invalid quotes, and bracketed arrays", () => {
  for (const input of ['"one"&', '&"two"', "1&&2", '"a" "b"', '"unfinished&2', '["one","two"]', "1&1e999"]) {
    assert.throws(() => parseMmlValue(input), SyntaxError, input);
  }
});
