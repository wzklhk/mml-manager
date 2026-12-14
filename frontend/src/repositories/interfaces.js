// Operation names are also the worker protocol. Every call takes one structured-cloneable payload.
export const reads = [
  "listSnapshots",
  "listTables",
  "getConfig",
  "queryConfigs",
  "exportFile",
  "compare",
  "listModels",
  "getModel",
  "validateModel",
  "template",
  "analyze",
];
export const writes = [
  "createSnapshot",
  "activateSnapshot",
  "renameSnapshot",
  "deleteSnapshot",
  "importFiles",
  "createTable",
  "updateTable",
  "deleteTable",
  "addConfig",
  "updateConfig",
  "deleteConfig",
  "batchDelete",
  "importModel",
  "setActive",
  "deleteModel",
];
export const operations = [...reads, ...writes];
