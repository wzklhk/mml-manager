import client from "../api/client";
import { reactive } from "vue";
import { download } from "../services/download";
const state = reactive({ server: true, busy: 0, generation: 0, recent: [] });
function sync(info) {
  const switched = state.session && state.session !== info.session;
  Object.assign(state, info, { exported: false });
  if (switched) state.generation++;
}
const endpoint = "/api/projects";
const ready = client
  .get(endpoint)
  .then((r) => sync(r.data))
  .catch(() => {
    state.failed = true;
  });
client.interceptors.request.use(async (cfg) => {
  await ready;
  if (!state.session) throw Error("Server unavailable");
  cfg.headers["X-MML-Session"] = state.session;
  return cfg;
});
async function change(action, data = {}) {
  sync(await body(client.post(endpoint + "/" + action, data)));
}
export const workspace = {
  state,
  reset: (name) => change(name ? "new" : "close", { name }),
  recent: (projectId) => change("activate", { projectId }),
  managed: (projectId, reload = false) => change("open", { projectId, reload }),
  async open(file, reload = false) {
    const form = new FormData();
    form.append("file", file);
    await change("import?reload=" + reload, form);
  },
  async save(as, name) {
    await change(as ? "save-as" : "save", { name });
    return "saved";
  },
  async exportPack() {
    download(await body(client.post(endpoint + "/export", {}, { responseType: "blob" })), "project.mmlpack");
    state.exported = true;
    return "downloaded";
  },
};

client.interceptors.response.use(
  (response) => {
    if (!response.config.url.startsWith(endpoint)) {
      if (response.headers["x-mml-session"] && response.headers["x-mml-session"] !== state.session)
        throw Error("Project changed");
      if (
        response.config.method !== "get" &&
        !/\/(export|compare-configurations|business-analysis|validate)$/.test(response.config.url)
      ) {
        state.local = true;
        state.exported = false;
      }
    }
    return response;
  },
  async (error) => {
    let data = error.response?.data;
    if (data instanceof Blob) {
      try {
        data = JSON.parse(await data.text());
      } catch {
        data = null;
      }
    }
    throw Object.assign(Error(data?.error || error.message), { errors: data?.errors });
  },
);
const body = async (request) => (await request).data;
const get = (path, params) => body(client.get("/api/" + path, { params }));
const post = (path, data) => body(client.post("/api/" + path, data));
const put = (path, data) => body(client.put("/api/" + path, data));
function upload(path, files, network_element) {
  const form = new FormData();
  for (const file of files) form.append(files.length === 1 ? "file" : "files", file);
  if (network_element) form.append("network_element", network_element);
  return post(path, form);
}
export const adapter = {
  listSnapshots: () => get("snapshots"),
  createSnapshot: (name) => post("snapshots", { name }),
  activateSnapshot: (id) => post("snapshots/" + id + "/activate"),
  renameSnapshot: ({ id, name }) => put("snapshots/" + id, { name }),
  deleteSnapshot: (id) => post("snapshots/" + id + "/delete"),
  importFiles: async ({ files, network_element }) =>
    files.length === 1
      ? [await upload("import-mml", files, network_element)]
      : upload("import-batch", files, network_element),
  listTables: () => get("tables"),
  createTable: (data) => post("tables", data),
  updateTable: (data) => put("tables", data),
  deleteTable: (table_name) => post("tables/delete", { table_name }),
  getConfig: ({ id, table_name }) => get("configs/" + id, { table_name }),
  queryConfigs: ({ filters, ...params }) => get("configs", { ...params, filters: filters && JSON.stringify(filters) }),
  addConfig: (data) => post("configs", data),
  updateConfig: ({ id, ...data }) => put("configs/" + id, data),
  deleteConfig: ({ id, table_name }) => body(client.delete("/api/configs/" + id, { params: { table_name } })),
  batchDelete: (data) => post("configs/batch-delete", data),
  async exportFile(data) {
    const { headers, data: blob } = await client.post("/api/export", data, { responseType: "blob" });
    const name = headers["content-disposition"]?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    return {
      blob,
      filename: name ? decodeURIComponent(name) : "export." + data.format,
      count: Number(headers["x-export-count"]),
    };
  },
  compare: (data) => post("compare-configurations", data),
  listModels: () => get("models"),
  getModel: (id) => get("models/" + id),
  importModel: (file) => upload("models/import", [file]),
  validateModel: (id) => post("models/" + id + "/validate"),
  setActive: ({ id, active }) => post("models/" + id + "/status", { active }),
  deleteModel: (id) => body(client.delete("/api/models/" + id)),
  template: (format) => body(client.get("/api/models/template", { params: { format }, responseType: "blob" })),
  analyze: (data) => post("business-analysis", data),
};
