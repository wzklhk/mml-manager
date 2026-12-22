import Worker from "../local/engine.worker.js?worker&inline";
import { reactive } from "vue";
import { operations, writes } from "./interfaces";
import { capabilities } from "../config/capabilities";
import { download } from "../services/download";

const state = reactive({
  indexed: capabilities.indexedDB,
  dirty: false,
  busy: 0,
  generation: 0,
  fallback: false,
  failed: false,
  name: "",
  recent: [],
  local: false,
});
function startWorker() {
  try {
    return new Worker();
  } catch {
    state.failed = true;
    return {};
  }
}
const engine = startWorker();
const pending = new Map();
let sequence = 0,
  directory,
  switching = false;
engine.onmessage = ({ data: { id, result, error, errors } }) => {
  const task = pending.get(id);
  pending.delete(id);
  if (error) task.reject(Object.assign(Error(error), { errors }));
  else task.resolve(result);
};
engine.onerror = () => {
  state.failed = true;
  for (const task of pending.values()) task.reject(Error("离线引擎不可用"));
  pending.clear();
};
async function call(action, input) {
  if (state.failed) throw Error("离线引擎不可用");
  state.busy++;
  try {
    return await new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      try {
        engine.postMessage({ id, action, input });
      } catch (e) {
        pending.delete(id);
        reject(e);
      }
    });
  } finally {
    state.busy--;
  }
}
const pageKey = location.href.split(/[?#]/)[0];
try {
  const preference = localStorage.getItem(pageKey + ":storage");
  if (preference) state.indexed = preference === "indexeddb";
} catch {
  /* Private browsing may disable preferences. */
}
const ready = state.indexed
  ? call("initialize", pageKey)
      .then(sync)
      .catch(() => {
        state.indexed = false;
        state.fallback = true;
      })
  : call("info")
      .then(sync)
      .catch(() => {
        state.failed = true;
      });
window.addEventListener("beforeunload", (event) => {
  if (state.dirty || state.busy) {
    event.preventDefault();
    event.returnValue = true;
  }
});
export const adapter = Object.fromEntries(
  operations.map((action) => [
    action,
    async (input) => {
      await ready;
      if (switching) throw Error("Project changing");
      const generation = state.generation;
      // Vue proxies cannot be cloned by postMessage. Preserve File instances on file operations.
      const payload =
        input == null || action === "importFiles" || action === "importModel"
          ? input
          : JSON.parse(JSON.stringify(input));
      const result = await call(action, payload);
      if (generation !== state.generation) throw Error("Project changed");
      if (writes.includes(action)) {
        state.local = true;
        state.exported = false;
        state.dirty = !state.indexed;
      }
      return result;
    },
  ]),
);

function sync(info) {
  const { blob, ...metadata } = info;
  Object.assign(state, { revision: null, catalogSha256: null }, metadata);
  state.dirty = !state.indexed && !!state.local;
  state.exported = false;
  if (!state.indexed) {
    try {
      state.recent = JSON.parse(localStorage.getItem(pageKey + ":recent") || "[]");
    } catch {
      state.recent = [];
    }
  }
}
function remember() {
  if (state.indexed) return;
  const { projectId, name } = state;
  state.recent = [{ projectId, name }, ...state.recent.filter((x) => x.projectId !== projectId)].slice(0, 10);
  try {
    localStorage.setItem(pageKey + ":recent", JSON.stringify(state.recent));
  } catch {
    /* optional */
  }
}
async function replace(action, input, target) {
  await ready;
  switching = true;
  try {
    sync(await call(action, input));
    directory = target;
    if (action !== "reset") remember();
    else state.dirty = false;
    state.generation++;
  } finally {
    switching = false;
  }
}
async function save(options = {}) {
  if (options.root?.requestPermission && (await options.root.requestPermission({ mode: "readwrite" })) !== "granted")
    throw new DOMException("Permission denied", "NotAllowedError");
  const info = await call("saveProject", options);
  sync(info);
  if (options.root) directory = { root: options.root, filename: options.filename || "project.mmlproj" };
  else if (options.as) directory = undefined;
  remember();
  if (info.blob) {
    download(info.blob, "project.mmlpack");
    state.exported = true;
    return "downloaded";
  }
  return "saved";
}
export const workspace = {
  state,
  save: (as, name) => save(as ? { as, name } : directory),
  exportPack: () => save(),
  open: (file, reload = false) => replace("open", { file, reload }),
  reset: (name) => replace("reset", name),
  recent: (id) => replace("recent", id),
  async folder(select, writing = false, attempt) {
    const root = await window.showDirectoryPicker({ mode: writing ? "readwrite" : "read" });
    const names = [];
    for await (const item of root.values())
      if (item.kind === "file" && /\.mmlproj$/i.test(item.name)) names.push(item.name);
    if (writing) {
      if (names.length) throw Error("Use an empty directory / 请另选空目录");
      return save({ root });
    }
    if (!names.length) throw Error("Missing .mmlproj");
    const filename = names.length === 1 ? names[0] : await select(names);
    await attempt((reload) => replace("open", { root, filename, reload }, { root, filename }));
  },
  async mode() {
    if (state.indexed) {
      await call("fileMode");
      state.indexed = false;
      state.dirty = true;
    } else {
      const info = await call("indexedMode", pageKey);
      state.indexed = true;
      sync(info);
    }
    try {
      localStorage.setItem(pageKey + ":storage", state.indexed ? "indexeddb" : "file");
    } catch {
      /* preference only */
    }
  },
};
