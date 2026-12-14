export const capabilities = Object.freeze({
  server: !__STANDALONE__,
  standalone: __STANDALONE__,
  localFiles: __STANDALONE__,
  indexedDB: __STANDALONE__ && __STORAGE__ === "indexeddb",
  database: !__STANDALONE__,
  serverSettings: !__STANDALONE__,
});
