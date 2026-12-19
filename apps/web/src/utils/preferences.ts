import { storageKey } from "../environment";
export function preference(key: string, value?: string) {
  try {
    key = storageKey(key);
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch {
    /* file:// may disallow browser preferences */
  }
}
