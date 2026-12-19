import type { Value, Scalar } from "./types.ts";
export function formatMmlValue(value: unknown) {
  return Array.isArray(value) ? value.map((item) => JSON.stringify(item)).join("&") : JSON.stringify(value);
}

export function formatMmlDisplayValue(value: unknown) {
  return Array.isArray(value) ? formatMmlValue(value) : value;
}

export function parseMmlValue(input: string): Value {
  const text = input.trim();
  if (!text) return null;

  const token = /\s*("(?:[^"\\]|\\.)*"|[^"&\s]+)\s*(&|$)/y;
  const values: Scalar[] = [];
  while (token.lastIndex < text.length) {
    const match = token.exec(text);
    if (!match || (match[2] && token.lastIndex === text.length)) {
      throw new SyntaxError("Expected an MML value");
    }
    const value = JSON.parse(match[1]);
    if (value !== null && typeof value !== "string" && typeof value !== "boolean" && !Number.isFinite(value)) {
      throw new SyntaxError("Expected a scalar MML value");
    }
    values.push(value);
  }
  return values.length === 1 ? values[0] : values;
}
