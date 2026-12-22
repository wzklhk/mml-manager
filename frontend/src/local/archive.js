import { inflateSync, zipSync } from "fflate";
import { check, validKey, uuid } from "./domain/configuration.js";

const MiB = 1024 ** 2,
  limit = 256 * MiB,
  lineLimit = 4 * MiB,
  indexLimit = 16 * MiB;
const budget = "工程超过离线资源限制，请使用 Server / Project too large, use Server";
const utf8 = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();
const hash = async (bytes) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
const encode = (obj) =>
  encoder.encode(
    JSON.stringify(obj, (_, v) => {
      if (typeof v === "number")
        check(Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER, "Unsafe numeric precision");
      return v;
    }),
  );
function decimal(raw) {
  const [digits, e = "0"] = raw.toLowerCase().split("e");
  const [whole, frac = ""] = digits.split(".");
  const value = (whole + frac).replace(/^-/, "").replace(/^0+/, "");
  if (!value) return "0";
  const significant = value.replace(/0+$/, "");
  return significant + "e" + (Number(e) - frac.length + value.length - significant.length);
}
function parse(bytes, path) {
  try {
    const text = utf8.decode(bytes);
    // Inspect numeric lexemes before JSON.parse rounds them to doubles.
    for (const [raw] of text.matchAll(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
      if (raw[0] === '"') continue;
      const n = Number(raw);
      check(
        Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER && decimal(raw) === decimal(String(n)),
        "Unsafe numeric precision",
      );
    }
    return JSON.parse(text);
  } catch (e) {
    throw Error(path + ": " + (e.message === "Unsafe numeric precision" ? e.message : "Invalid UTF-8 JSON"));
  }
}
function token(value) {
  check(typeof value === "string" && /^[a-z0-9_-]{1,64}$/.test(value), "Unsafe internal ID");
  return value;
}
const crcTable = Array.from({ length: 256 }, (_, v) => {
  for (let i = 0; i < 8; i++) v = (v >>> 1) ^ (v & 1 ? 0xedb88320 : 0);
  return v;
});
function zipSource(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u16 = (i) => view.getUint16(i, true),
    u32 = (i) => view.getUint32(i, true);
  const end = bytes.length - 22;
  check(end >= 0 && u32(end) === 0x06054b50 && !u32(end + 4) && !u16(end + 20), "Invalid ZIP directory");
  let p = u32(end + 16),
    total = 0;
  const count = u16(end + 10),
    files = new Map();
  check(count <= 5000 && count === u16(end + 8) && p + u32(end + 12) === end, budget);
  const central = p;
  for (let i = 0; i < count; i++) {
    check(u32(p) === 0x02014b50, "Invalid ZIP");
    const method = u16(p + 10),
      crc = u32(p + 16),
      compressed = u32(p + 20),
      size = u32(p + 24),
      len = u16(p + 28),
      offset = u32(p + 42);
    const path = utf8.decode(bytes.subarray(p + 46, p + 46 + len));
    check(
      !(u16(p + 8) & 1) && [0, 8].includes(method) && u32(p + 38) >>> 28 !== 10 && !files.has(path),
      "Unsafe or duplicate ZIP entry",
    );
    check(
      u32(offset) === 0x04034b50 &&
        u16(offset + 8) === method &&
        u16(offset + 26) === len &&
        utf8.decode(bytes.subarray(offset + 30, offset + 30 + len)) === path,
      "Invalid ZIP header",
    );
    const start = offset + 30 + len + u16(offset + 28);
    total += size;
    check(total <= limit && size <= Math.max(1, compressed) * 200 && start + compressed <= central, budget);
    files.set(path, {
      size,
      read() {
        const data = bytes.subarray(start, start + compressed);
        const out = method ? inflateSync(data, { out: new Uint8Array(size + 1) }) : data;
        let sum = -1;
        for (const b of out) sum = (sum >>> 8) ^ crcTable[(sum ^ b) & 255];
        check(out.length === size && ~sum >>> 0 === crc, "ZIP checksum mismatch: " + path);
        return out;
      },
    });
    p += 46 + len + u16(p + 30) + u16(p + 32);
  }
  const entries = [...files.keys()].filter((n) => /^[^/\\:]+\.mmlproj$/.test(n) && !n.includes("\0"));
  check(p === end && entries.length === 1, "Expected one project entry");
  return { filename: entries[0], get: (name) => files.get(name), count };
}
async function handle(root, path, create = false) {
  const parts = path.split("/"),
    name = parts.pop();
  for (const part of parts) root = await root.getDirectoryHandle(part, { create });
  return root.getFileHandle(name, { create });
}
function directory(root, filename) {
  return {
    filename,
    async get(path) {
      const file = await (await handle(root, path)).getFile();
      return { size: file.size, read: async () => new Uint8Array(await file.arrayBuffer()) };
    },
  };
}
export function identify(db, name = "Untitled") {
  db.project ??= { projectId: crypto.randomUUID(), name, local: true };
  for (const s of db.snapshots) for (const t of Object.values(s.tables)) t.table_id ??= uuid();
  return db;
}
export async function readProject(input) {
  let source;
  if (input.root) source = directory(input.root, input.filename);
  else {
    check(input.size <= limit, budget);
    const raw = new Uint8Array(await input.arrayBuffer());
    if (raw[0] !== 80 || raw[1] !== 75) {
      const db = parse(raw, "v1");
      check(db.version !== 2, "请选择完整目录或 .mmlpack / Select the entire directory or .mmlpack");
      check(db.format === "mml-manager" && db.version === 1, "Unsupported project version");
      delete db.project;
      delete db.resources;
      for (const s of db.snapshots) for (const t of Object.values(s.tables)) delete t.table_id;
      return identify(db, input.name.slice(0, 128) || "Imported");
    }
    source = zipSource(raw);
  }
  return readRevision(source);
}
async function readRevision(source) {
  let total = 0;
  const seen = new Set();
  async function read(path, max, ref) {
    check(!seen.has(path) && (!ref || ref.path === path), "Duplicate or invalid reference: " + path);
    seen.add(path);
    let file;
    try {
      file = await source.get(path);
    } catch {
      throw Error("Missing or inaccessible: " + path);
    }
    check(file, "Missing: " + path);
    total += file.size;
    check(seen.size <= 5000 && file.size <= max && total <= limit, budget);
    if (ref) check(file.size === ref.size, "Size mismatch: " + path);
    const data = await file.read();
    if (ref) check((await hash(data)) === ref.sha256, "Checksum mismatch: " + path);
    return data;
  }
  const entry = parse(await read(source.filename, MiB), source.filename);
  check(entry.format === "mml-manager" && entry.version === 2, "Unsupported project version");
  check(
    typeof entry.projectId === "string" &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(entry.projectId) &&
      validKey(entry.name) &&
      entry.name.length <= 128,
  );
  const base = "revisions/" + token(entry.revision) + "/";
  check(entry.catalog === base + "catalog.json", "Invalid catalog path");
  const catalog = await read(entry.catalog, indexLimit);
  check((await hash(catalog)) === entry.catalogSha256, "Catalog checksum mismatch");
  const db = parse(catalog, entry.catalog);
  if (Object.hasOwn(db, "resources")) {
    check(Array.isArray(db.resources));
    for (const [i, ref] of db.resources.entries()) {
      const id = token(ref.id);
      db.resources[i] = { id, content: new Blob([await read(base + "resources/" + id + ".bin", indexLimit, ref)]) };
    }
  }
  for (const s of db.snapshots) {
    for (const [key, t] of Object.entries(s.tables)) {
      const bytes = await read(base + "tables/" + token(t.table_id) + ".ndjson", limit, t);
      const rows = [];
      for (let i = 0; i < bytes.length; ) {
        let end = bytes.indexOf(10, i);
        if (end < 0) end = bytes.length;
        check(end - i <= lineLimit, budget);
        rows.push(parse(bytes.subarray(i, end), t.path + " line " + (rows.length + 1)));
        i = end + 1;
      }
      check(rows.length === t.count, "Row count mismatch: " + t.path);
      s.tables[key] = {
        table_id: t.table_id,
        table_name: t.table_name,
        columns: t.columns,
        column_types: t.column_types,
        rows,
      };
    }
  }
  for (const [i, ref] of db.models.entries()) {
    const m = parse(await read(base + "models/" + token(ref.fileId) + ".json", indexLimit, ref), ref.path);
    check(m.id === ref.id && m.status === ref.status, "Model reference mismatch");
    db.models[i] = m;
  }
  check(!source.count || seen.size === source.count, "Unreferenced ZIP member");
  return {
    ...db,
    format: "mml-manager",
    version: 1,
    project: {
      name: entry.name,
      projectId: entry.projectId,
      revision: entry.revision,
      catalogSha256: entry.catalogSha256,
      local: false,
    },
  };
}
async function write(root, path, data) {
  const stream = await (await handle(root, path, true)).createWritable();
  try {
    await stream.write(data);
    await stream.close();
  } catch (e) {
    await stream.abort().catch(() => {});
    throw e;
  }
}
export async function saveProject(db, { root, filename = "project.mmlproj", name, as = false } = {}) {
  const project = as ? { projectId: crypto.randomUUID(), name: name || db.project.name } : db.project;
  const revision = "r" + uuid(),
    base = "revisions/" + revision + "/";
  const catalog = { nextId: db.nextId, active_id: db.active_id, snapshots: [], models: [] };
  const files = Object.create(null);
  let total = 0,
    count = 0;
  async function put(path, bytes) {
    total += bytes.length;
    check(total <= limit && ++count <= 5000, budget);
    if (root) await write(root, path, bytes);
    else files[path] = bytes;
    return { path, size: bytes.length, sha256: await hash(bytes) };
  }
  for (const { id, name, loaded_at, network_element, tables } of db.snapshots) {
    const s = { id, name, loaded_at, network_element, tables: Object.create(null) };
    catalog.snapshots.push(s);
    for (const [key, { table_id, table_name, columns, column_types, rows }] of Object.entries(tables)) {
      const chunks = [];
      let size = 0;
      for (const row of rows) {
        const bytes = encode({ id: row.id, cmd_type: row.cmd_type, values: row.values });
        size += bytes.length + 1;
        check(bytes.length + 1 <= lineLimit && total + size <= limit, budget);
        chunks.push(bytes);
      }
      const data = new Uint8Array(size);
      let i = 0;
      for (const chunk of chunks) {
        data.set(chunk, i);
        i += chunk.length;
        data[i++] = 10;
      }
      s.tables[key] = {
        table_id,
        table_name,
        columns,
        column_types,
        count: rows.length,
        ...(await put(base + "tables/" + token(table_id) + ".ndjson", data)),
      };
    }
  }
  for (const model of db.models) {
    const fileId = uuid(),
      bytes = encode(model);
    check(bytes.length <= indexLimit, budget);
    catalog.models.push({
      id: model.id,
      status: model.status,
      fileId,
      ...(await put(base + "models/" + fileId + ".json", bytes)),
    });
  }
  for (const { id, content } of db.resources || []) {
    check(content.size <= indexLimit, budget);
    (catalog.resources ??= []).push({
      id,
      ...(await put(base + "resources/" + token(id) + ".bin", new Uint8Array(await content.arrayBuffer()))),
    });
  }
  const index = encode(catalog);
  check(index.length <= indexLimit, budget);
  const ref = await put(base + "catalog.json", index);
  const entry = {
    format: "mml-manager",
    version: 2,
    name: project.name,
    projectId: project.projectId,
    revision,
    catalog: ref.path,
    catalogSha256: ref.sha256,
  };
  const bytes = encode(entry);
  if (!root) {
    await put(filename, bytes);
    check(total + 22 + Object.keys(files).reduce((n, k) => n + 76 + 2 * k.length, 0) <= limit, budget);
    const zip = zipSync(files, { level: 0 });
    check(zip.length <= limit, budget);
    return { blob: new Blob([zip], { type: "application/zip" }), project };
  }
  check(navigator.locks, "Use .mmlpack on this browser");
  await navigator.locks.request("mml-project-" + project.projectId, async () => {
    const source = directory(root, filename);
    const candidate = await readRevision({
      ...source,
      get: (path) => (path === filename ? { size: bytes.length, read: () => bytes } : source.get(path)),
    });
    check(candidate.project.projectId === project.projectId);
    let previous;
    try {
      previous = await source.get(filename);
    } catch (e) {
      if (e.name !== "NotFoundError") throw e;
    }
    if (previous) {
      check(previous.size <= MiB, budget);
      const raw = await previous.read(),
        old = parse(raw, filename);
      check(
        !as &&
          project.projectId === old.projectId &&
          project.revision === old.revision &&
          project.catalogSha256 === old.catalogSha256,
        "Conflict: use Save As",
      );
      await write(root, "previous-" + uuid() + ".bak", raw);
    }
    await write(root, filename, bytes);
  });
  return {
    project: { name: entry.name, projectId: entry.projectId, revision, catalogSha256: ref.sha256, local: false },
  };
}
