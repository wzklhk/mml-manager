export function formatMmlDisplayValue(value) {
  return Array.isArray(value) ? value.map(String).join("&") : value;
}
