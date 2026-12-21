// Keep one atomic workspace per HTML path. A stale tab must not overwrite a newer revision.
export async function openStore(key) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("mml-manager", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("projects");
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject(Error("IndexedDB 不可用"));
  });
  db.onversionchange = () => db.close();

  let revision,
    recent = [],
    legacy = false;
  const projectKey = (id) => [key, id];
  function transact(value, id) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("projects", value ? "readwrite" : "readonly");
      const store = tx.objectStore("projects");
      const read = store.get(key);
      let next, items, result;
      tx.onabort = () =>
        reject(Error("本地保存失败，请检查存储空间或其他标签页的更改。 / Storage conflict or quota exceeded"));
      tx.oncomplete = () => {
        if (!id) {
          revision = next;
          recent = items;
        }
        resolve(result);
      };
      read.onsuccess = () => {
        const record = read.result;
        next = record?.revision;
        items = record?.recent || [];
        if ((value || id) && next !== revision) {
          tx.abort();
          return;
        }
        if (value) {
          const { projectId, name } = value.project;
          items = [{ projectId, name }, ...items.filter((item) => item.projectId !== projectId)];
          next = crypto.randomUUID();
          store.put(value, projectKey(projectId));
          store.put({ revision: next, projectId, recent: items }, key);
        } else if (id || record?.projectId) {
          const get = store.get(projectKey(id || record.projectId));
          get.onsuccess = () => {
            result = get.result;
            if (!id && !result) tx.abort();
          };
        } else {
          result = record?.data;
          legacy = !!result;
        }
      };
    });
  }
  return {
    load: () => transact(),
    save: (value) => transact(value),
    find: (id) => transact(null, id),
    recent: () => recent,
    legacy: () => legacy,
  };
}
