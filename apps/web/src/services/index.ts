import type { Change, ExportOptions } from "@mml/core/types";
import { adapter as repo, workspace } from "../repositories/local";
import { download } from "./download";
import { readText, checkFile } from "@mml/core/files";
export const workspaceService = workspace;
export const configurationService = {
  listSnapshots: repo.listSnapshots,
  createSnapshot: repo.createSnapshot,
  activateSnapshot: repo.activateSnapshot,
  renameSnapshot: (id: string, name: string) => repo.renameSnapshot({ id, name }),
  deleteSnapshot: repo.deleteSnapshot,
  importFile: async (file: File, network_element?: string) =>
    (await repo.importFiles({ files: [file], network_element }))[0],
  async importFiles(files: File[]) {
    if (files.length > 1) for (const file of files) checkFile(file, /\.(mml|txt|csv|xlsx|json)$/i);
    return repo.importFiles({ files });
  },
  listTables: repo.listTables,
  createTable: repo.createTable,
  updateTable: repo.updateTable,
  deleteTable: repo.deleteTable,
  getConfig: (id: number, table_name: string) => repo.getConfig({ id, table_name }),
  queryConfigs: repo.queryConfigs,
  addConfig: repo.addConfig,
  updateConfig: (id: number, data: Change) => repo.updateConfig({ id, ...data }),
  deleteConfig: (id: number, table_name: string) => repo.deleteConfig({ id, table_name }),
  batchDelete: repo.batchDelete,
  async exportFile(options: ExportOptions) {
    const { blob, filename, count } = await repo.exportFile(options);
    download(blob, filename);
    return count;
  },
};
export const comparisonService = { compare: repo.compare };
export const modelService = {
  listModels: repo.listModels,
  getModel: repo.getModel,
  importModel: repo.importModel,
  validateModel: repo.validateModel,
  setActive: (id: string, active: boolean) => repo.setActive({ id, active }),
  deleteModel: repo.deleteModel,
  async downloadTemplate(format: string) {
    download(await repo.template(format), "mml_model_template." + format);
  },
};
export const analysisService = { analyze: repo.analyze, readFile: (file: File) => readText(file, /\.(mml|txt)$/i) };
