// Keep one atomic workspace per HTML path. A stale tab must not overwrite a newer revision.
export async function openStore(key) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("mml-manager", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("projects");
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject(Error("IndexedDB 不可用"));
  });
  db.onversionchange = () => db.close();
  let revision;
  function transact(write, value) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("projects", write ? "readwrite" : "readonly");
      const store = tx.objectStore("projects");
      const read = store.get(key);
      let next;
      tx.onabort = () => reject(Error("本地保存失败，请检查存储空间或其他标签页的更改。"));
      tx.oncomplete = () => {
        revision = next;
        resolve(read.result?.data);
      };
      read.onsuccess = () => {
        next = read.result?.revision;
        if (!write) return;
        if (next !== revision) {
          tx.abort();
          return;
        }
        next = value ? crypto.randomUUID() : undefined;
        if (value) store.put({ revision: next, data: value }, key);
        else store.delete(key);
      };
    });
  }
  return { load: () => transact(false), save: (value) => transact(true, value) };
}
