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
  version = 0,
  handle;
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
const ready = state.indexed
  ? call("initialize", location.href.split(/[?#]/)[0]).catch(() => {
      state.indexed = false;
      state.fallback = true;
    })
  : Promise.resolve();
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
      // Vue proxies cannot be cloned by postMessage. Preserve File instances on file operations.
      const payload =
        input == null || action === "importFiles" || action === "importModel"
          ? input
          : JSON.parse(JSON.stringify(input));
      const result = await call(action, payload);
      if (writes.includes(action)) {
        version++;
        state.dirty = !state.indexed;
      }
      return result;
    },
  ]),
);

const picker = { types: [{ description: "MML project", accept: { "application/json": [".mmlproj"] } }] };
async function replace(file, nextHandle) {
  await call(file ? "open" : "reset", file);
  handle = state.indexed ? undefined : nextHandle;
  state.name = file?.name || "";
  state.dirty = false;
  state.generation++;
}
async function save(as) {
  let target = as || state.indexed ? undefined : handle;
  const filename = state.name || "workspace.mmlproj";
  try {
    if (!target && window.showSaveFilePicker)
      target = await window.showSaveFilePicker({ ...picker, suggestedName: filename });
  } catch (error) {
    if (error.name === "AbortError") return;
  }
  const revision = version;
  const blob = await call("backup");
  if (target) {
    try {
      const stream = await target.createWritable();
      await stream.write(blob);
      await stream.close();
      if (!state.indexed) {
        handle = target;
        state.name = target.name;
      }
    } catch (error) {
      if (error.name === "AbortError") throw error;
      target = undefined;
    }
  }
  if (!target) {
    download(blob, filename);
    handle = undefined;
  }
  if (revision === version) state.dirty = false;
  return target ? "saved" : "downloaded";
}
export const workspace = {
  state,
  save,
  open: replace,
  reset: () => replace(),
  async pick() {
    if (!window.showOpenFilePicker) return false;
    try {
      const [target] = await window.showOpenFilePicker(picker);
      await replace(await target.getFile(), target);
      return true;
    } catch (e) {
      if (e.name === "SecurityError" || e.name === "NotAllowedError") return false;
      throw e;
    }
  },
  async fileMode() {
    await call("fileMode");
    state.indexed = false;
    state.dirty = true;
  },
};
