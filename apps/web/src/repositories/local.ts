import { storageKey } from "../environment";
import Worker from "../local/engine.worker.ts?worker&inline";
import { reactive } from "vue";
import { operations, writes } from "@mml/core/interfaces";
import type { Repository } from "@mml/core/session";
import { download } from "../services/download";

const state = reactive({
  indexed: false,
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
    return null;
  }
}
const engine = startWorker();
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
let sequence = 0,
  version = 0,
  handle: FileSystemFileHandle | undefined;
if (engine)
  engine.onmessage = ({ data: { id, result, error, errors } }) => {
    const task = pending.get(id)!;
    pending.delete(id);
    if (error) task.reject(Object.assign(Error(error), { errors }));
    else task.resolve(result);
  };
if (engine)
  engine.onerror = () => {
    state.failed = true;
    for (const task of pending.values()) task.reject(Error("离线引擎不可用"));
    pending.clear();
  };
async function call(action: string, input?: unknown) {
  if (!engine || state.failed) throw Error("离线引擎不可用");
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
window.addEventListener("beforeunload", (event) => {
  if (state.dirty || state.busy) {
    event.preventDefault();
    event.returnValue = true;
  }
});
export const adapter = Object.fromEntries(
  operations.map((action) => [
    action,
    async (input: unknown) => {
      // Vue proxies cannot be cloned by postMessage. Preserve File instances on file operations.
      const payload =
        input == null || action === "importFiles" || action === "importModel"
          ? input
          : JSON.parse(JSON.stringify(input));
      const result = await call(action, payload);
      if (writes.includes(action)) {
        version++;
        state.dirty = true;
      }
      return result;
    },
  ]),
) as Repository;

const picker: OpenFilePickerOptions = {
  types: [{ description: "MML project", accept: { "application/json": [".mmlproj"] } }],
};
async function replace(file?: File, nextHandle?: FileSystemFileHandle) {
  await call(file ? "open" : "reset", file);
  version++;
  handle = nextHandle;
  state.name = file?.name || "";
  state.dirty = false;
  state.generation++;
}
async function save(as = false) {
  let target = as ? undefined : handle;
  const filename = state.name || "workspace.mmlproj";
  try {
    if (!target && window.showSaveFilePicker)
      target = await window.showSaveFilePicker({ ...picker, suggestedName: filename });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return;
    throw error;
  }
  const revision = version;
  const blob = (await call("backup")) as Blob;
  if (target) {
    if (target.requestPermission && (await target.requestPermission({ mode: "readwrite" })) !== "granted")
      throw Error("未获得文件写入权限");
    const stream = await target.createWritable();
    try {
      await stream.write(blob);
      await stream.close();
    } catch (error) {
      await stream.abort().catch(() => {});
      throw error;
    }
    if (revision === version) {
      handle = target;
      state.name = target.name;
    }
  }
  if (!target) {
    download(blob, filename);
  }
  if (target && revision === version) state.dirty = false;
  return target ? "saved" : "downloaded";
}
export const workspace = {
  state,
  save,
  async exportBackup() {
    download((await call("backup")) as Blob, state.name || "workspace.mmlproj");
    return "downloaded" as const;
  },
  open: replace,
  reset: () => replace(),
  async close() {
    if (state.indexed) await this.fileMode();
    await replace();
  },
  async pick() {
    if (!window.showOpenFilePicker) return false;
    try {
      const [target] = await window.showOpenFilePicker(picker);
      await replace(await target.getFile(), target);
      return true;
    } catch (e) {
      if (e instanceof Error && (e.name === "SecurityError" || e.name === "NotAllowedError")) return false;
      throw e;
    }
  },
  async recover() {
    try {
      await call("initialize", storageKey(location.href.split(/[?#]/)[0]));
      handle = undefined;
      state.name = "";
      state.generation++;
      version++;
      state.indexed = true;
      state.dirty = true;
      state.fallback = false;
    } catch (e) {
      state.fallback = true;
      throw e;
    }
  },
  async fileMode() {
    await call("fileMode");
    state.indexed = false;
    state.dirty = true;
  },
};
