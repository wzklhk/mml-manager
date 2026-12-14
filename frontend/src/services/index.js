import { repository as repo, workspace } from "../repositories/factory";
import { download } from "./download";
import { readText, checkFile } from "../utils/files";
export const workspaceService = workspace;
export const configurationService = {
  listSnapshots: repo.listSnapshots,
  createSnapshot: repo.createSnapshot,
  activateSnapshot: repo.activateSnapshot,
  renameSnapshot: (id, name) => repo.renameSnapshot({ id, name }),
  deleteSnapshot: repo.deleteSnapshot,
  importFile: async (file, network_element) => (await repo.importFiles({ files: [file], network_element }))[0],
  async importFiles(files) {
    if (files.length > 1) for (const file of files) checkFile(file, /\.(mml|txt|csv|xlsx)$/i);
    return repo.importFiles({ files });
  },
  listTables: repo.listTables,
  createTable: repo.createTable,
  updateTable: repo.updateTable,
  deleteTable: repo.deleteTable,
  getConfig: (id, table_name) => repo.getConfig({ id, table_name }),
  queryConfigs: repo.queryConfigs,
  addConfig: repo.addConfig,
  updateConfig: (id, data) => repo.updateConfig({ id, ...data }),
  deleteConfig: (id, table_name) => repo.deleteConfig({ id, table_name }),
  batchDelete: repo.batchDelete,
  async exportFile(options) {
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
  setActive: (id, active) => repo.setActive({ id, active }),
  deleteModel: repo.deleteModel,
  async downloadTemplate(format) {
    download(await repo.template(format), "mml_model_template." + format);
  },
};
export const analysisService = { analyze: repo.analyze, readFile: (file) => readText(file, /\.(mml|txt)$/i) };
