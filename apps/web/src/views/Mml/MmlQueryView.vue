<template>
  <div class="mml-query mml-ui" :class="{ 'sidebar-collapsed': sidebarCollapsed }">
    <VueHeader
      :menu-active="menuActive"
      :selected-table="selectedTable"
      :snapshots="snapshots"
      :active-snapshot-id="activeSnapshotId"
      :can-export="tables.length > 0"
      @menu-select="handleMenuSelect"
      @upload-start="handleUploadStart"
      @upload-success="handleUploadSuccess"
      @upload-error="handleUploadError"
      @snapshot-create="createConfiguration"
      @snapshot-change="switchSnapshot"
      @snapshot-rename="renameSnapshot"
      @snapshot-delete="deleteSnapshot"
      @export-all="exportAll"
      @logo-click="backToOverview"
    />

    <el-container
      v-loading="uploading"
      element-loading-text=" importing..."
      element-loading-spinner="el-icon-loading"
      style="flex: 1; overflow: hidden"
    >
      <Sidebar
        :selected-table="selectedTable"
        :tables="tables"
        :collapsed="sidebarCollapsed"
        @toggle-sidebar="sidebarCollapsed = !sidebarCollapsed"
        @select-table="enterTable"
      />

      <el-main class="vue-main">
        <TableOverview
          v-show="!selectedTable"
          v-model="tableSearch"
          :tables="pagedTables"
          :can-manage-tables="Boolean(activeSnapshotId)"
          :pagination="tablePagination"
          @enter-table="enterTable"
          @add-table="addTable"
          @edit-table="editTable"
          @delete-table="deleteTable"
          @sort="handleOverviewSort"
          @page-change="handleTablePageChange"
          @size-change="handleTableSizeChange"
        />

        <TableDetail
          ref="tableDetail"
          v-show="selectedTable"
          :table-name="selectedTable"
          :columns="currentColumns"
          :column-types="currentColumnTypes"
          :configs="configs"
          :loading="loading"
          :selected-rows="selectedRows"
          :pagination="pagination"
          @sort-change="handleSortChange"
          @filter-change="handleFilterChange"
          @selection-change="handleSelectionChange"
          @page-change="handlePageChange"
          @size-change="handleSizeChange"
          @batch-delete="batchDelete"
          @batch-export="batchExport"
          @add-row="showAddRowDialog"
          @edit-table="editCurrentTable"
          @edit-row="handleEdit"
          @delete-row="handleDelete"
        />
      </el-main>
    </el-container>

    <EditDialog
      v-model:visible="editDialogVisible"
      :is-new-row="isNewRow"
      :columns="currentColumns"
      :form="editForm"
      :column-types="currentColumnTypes"
      @save="saveEdit"
    />
    <AddTableDialog v-model:visible="addTableDialogVisible" :table="editingTable" @submit="saveTableDefinition" />
    <ExportPreviewDialog
      v-model:visible="exportPreviewVisible"
      :loading="exporting"
      :format="pendingExport?.format || ''"
      :scope="pendingExport?.scope || 'selected'"
      :count="pendingExport?.count || 0"
      :rows="pendingExport?.rows || []"
      :columns="pendingExport?.columns || []"
      :tables="pendingExport?.tables || []"
      @confirm="confirmExport"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onActivated, nextTick } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { type Values, type TableInfo, type Query } from "@mml/core/types";
import {
  type Summary,
  type TableSummary,
  type Preview,
  type Config,
  type Sort,
  type Response,
  failure,
} from "../../ui";
import { useI18n } from "vue-i18n";
const { t } = useI18n();
import { useRoute, useRouter } from "vue-router";
const router = useRouter(),
  route = useRoute();

import VueHeader from "../../components/VueHeader.vue";
import Sidebar from "../../components/Sidebar.vue";
import TableOverview from "../../components/TableOverview.vue";
import TableDetail from "../../components/TableDetail.vue";
import EditDialog from "../../components/EditDialog.vue";
import AddTableDialog from "../../components/AddTableDialog.vue";
import ExportPreviewDialog from "../../components/ExportPreviewDialog.vue";
import { configurationService } from "../../services";
import { formatMmlValue, parseMmlValue } from "@mml/core/mmlValue";

const configs = ref<Config[]>([]);
const tables = ref<TableSummary[]>([]);
const snapshots = ref<Summary[]>([]);
const activeSnapshotId = ref("");
const selectedTable = ref("");
const currentColumns = ref<string[]>([]);
const currentColumnTypes = ref<Record<string, string>>({});
const loading = ref(false);
const tableSearch = ref("");
const selectedRows = ref<Config[]>([]);
const sidebarCollapsed = ref(false);
const pagination = ref({ page: 1, pageSize: 20, total: 0 });
const tablePagination = ref({ page: 1, pageSize: 20, total: 0 });
const editDialogVisible = ref(false);
const addTableDialogVisible = ref(false);
const editingTable = ref<TableInfo | null>(null);
const isNewRow = ref(false);
const editForm = ref<Values>({});
const sort = ref<Sort>({ prop: null, order: null });
const columnFilters = ref<Record<string, string>>({});
const uploading = ref(false);
const exportPreviewVisible = ref(false);
const exporting = ref(false);
const pendingExport = ref<Preview | null>(null);
const workspaceInitialized = ref(false);
const tableDetail = ref<{ clearSelection(): void }>();
const menuActive = computed(() => {
  return selectedTable.value ? "detail" : "overview";
});
const filteredTables = computed(() => {
  if (!tableSearch.value) return tables.value;
  const q = tableSearch.value.toLowerCase();
  return tables.value.filter((t) => t.table_name.toLowerCase().includes(q));
});
const pagedTables = computed(() => {
  const start = (tablePagination.value.page - 1) * tablePagination.value.pageSize;
  return filteredTables.value.slice(start, start + tablePagination.value.pageSize);
});
async function loadWorkspaceForRoute() {
  await loadSnapshots();
  const requestedSnapshotId = String(route.query.snapshotId || "");
  const requestedSnapshot = snapshots.value.find((item) => item.id === requestedSnapshotId);
  if (requestedSnapshot && requestedSnapshotId !== activeSnapshotId.value) {
    await switchSnapshot(requestedSnapshotId, false);
    return;
  }
  backToOverview();
  await syncSnapshotRoute(activeSnapshotId.value);
  await loadTables();
}
async function syncSnapshotRoute(snapshotId: string) {
  const query = { ...route.query };
  if (snapshotId) query.snapshotId = snapshotId;
  else delete query.snapshotId;
  if ((route.query.snapshotId || "") === (snapshotId || "")) return;
  await router.replace({ name: "mml-query", query });
}
function handleMenuSelect(index: string) {
  if (index === "overview") backToOverview();
}
function handleOverviewSort({ prop, order }: Sort) {
  if (!prop || !order) return;
  const dir = order === "ascending" ? "asc" : "desc";
  tables.value.sort((a, b) => {
    let va = a[prop as "table_name" | "count" | "created_at"] ?? "",
      vb = b[prop as "table_name" | "count" | "created_at"] ?? "";
    if (typeof va === "string") va = va.toLowerCase();
    if (typeof vb === "string") vb = vb.toLowerCase();
    if (va < vb) return dir === "asc" ? -1 : 1;
    if (va > vb) return dir === "asc" ? 1 : -1;
    return 0;
  });
}
function syncTablePagination() {
  tablePagination.value.total = filteredTables.value.length;
  const lastPage = Math.max(1, Math.ceil(tablePagination.value.total / tablePagination.value.pageSize));
  if (tablePagination.value.page > lastPage) tablePagination.value.page = lastPage;
}
function handleTablePageChange(page: number) {
  tablePagination.value.page = page;
}
function handleTableSizeChange(size: number) {
  tablePagination.value.pageSize = size;
  tablePagination.value.page = 1;
  syncTablePagination();
}
function handleSelectionChange(rows: Config[]) {
  selectedRows.value = rows;
}
function clearSelectedRows() {
  selectedRows.value = [];
  nextTick(() => tableDetail.value?.clearSelection());
}
async function loadSnapshots() {
  try {
    const res = await configurationService.listSnapshots();
    snapshots.value = res.snapshots;
    activeSnapshotId.value = res.active_id || "";
  } catch (e) {
    ElMessage.error(t("msg.load_snapshots_fail", { msg: failure(e) }));
  }
}
async function createConfiguration() {
  try {
    const result = await ElMessageBox.prompt(t("header.new_config_prompt"), t("header.new_config_title"), {
      confirmButtonText: t("dialog.add"),
      cancelButtonText: t("dialog.cancel"),
      customClass: "mml-ui",
      inputPlaceholder: t("header.new_config_placeholder"),
      inputValidator: (value) => Boolean(value?.trim()) || t("header.config_name_required"),
    });
    const response = await configurationService.createSnapshot(result.value.trim());
    activeSnapshotId.value = response.snapshot.id;
    backToOverview();
    await loadSnapshots();
    await loadTables();
    await syncSnapshotRoute(activeSnapshotId.value);
    ElMessage.success(t("msg.create_config_success"));
  } catch (e) {
    if (e === "cancel" || e === "close") return;
    ElMessage.error(t("msg.create_config_fail", { msg: failure(e) }));
  }
}
async function switchSnapshot(snapshotId: string, syncRoute = true) {
  if (!snapshotId || snapshotId === activeSnapshotId.value) return;
  try {
    await configurationService.activateSnapshot(snapshotId);
    activeSnapshotId.value = snapshotId;
    backToOverview();
    await loadTables();
    if (syncRoute) await syncSnapshotRoute(snapshotId);
  } catch (e) {
    ElMessage.error(t("msg.switch_snapshot_fail", { msg: failure(e) }));
  }
}
async function renameSnapshot(snapshotId: string) {
  const snapshot = snapshots.value.find((item) => item.id === snapshotId);
  if (!snapshot) return;
  try {
    const result = await ElMessageBox.prompt(t("header.rename_config_prompt"), t("header.rename_config_title"), {
      confirmButtonText: t("dialog.save"),
      cancelButtonText: t("dialog.cancel"),
      customClass: "mml-ui",
      inputValue: snapshot.name,
      inputPlaceholder: t("header.new_config_placeholder"),
      inputValidator: (value) => Boolean(value?.trim()) || t("header.config_name_required"),
    });
    const name = result.value.trim();
    if (name === snapshot.name) return;
    await configurationService.renameSnapshot(snapshotId, name);
    await loadSnapshots();
    ElMessage.success(t("msg.rename_config_success"));
  } catch (e) {
    if (e === "cancel" || e === "close") return;
    ElMessage.error(t("msg.rename_config_fail", { msg: failure(e) }));
  }
}
function deleteSnapshot(snapshotId: string) {
  const snapshot = snapshots.value.find((item) => item.id === snapshotId);
  ElMessageBox.confirm(
    t("confirm.delete_snapshot_content", { name: snapshot?.name || "" }),
    t("confirm.delete_snapshot_title"),
    {
      confirmButtonText: t("confirm.btn_confirm"),
      cancelButtonText: t("confirm.btn_cancel"),
      customClass: "mml-ui",
      type: "warning",
    },
  )
    .then(async () => {
      try {
        const response = await configurationService.deleteSnapshot(snapshotId);
        activeSnapshotId.value = response.active_id || "";
        backToOverview();
        await loadSnapshots();
        await loadTables();
        await syncSnapshotRoute(activeSnapshotId.value);
        ElMessage.success(t("msg.delete_snapshot_success"));
      } catch (e) {
        ElMessage.error(t("msg.delete_snapshot_fail", { msg: failure(e) }));
      }
    })
    .catch(() => {});
}
async function loadTables() {
  try {
    const res = await configurationService.listTables();
    tables.value = res.tables;
    syncTablePagination();
  } catch (e) {
    ElMessage.error(t("msg.load_tables_fail", { msg: failure(e) }));
  }
}
function addTable() {
  editingTable.value = null;
  addTableDialogVisible.value = true;
}
function editTable(table: TableInfo) {
  editingTable.value = table;
  addTableDialogVisible.value = true;
}
function editCurrentTable() {
  const table = tables.value.find((item) => item.table_name === selectedTable.value);
  editTable(
    table || {
      table_name: selectedTable.value,
      columns: currentColumns.value,
      column_types: currentColumnTypes.value,
    },
  );
}
async function saveTableDefinition({
  originalTableName,
  tableName,
  fields,
}: {
  originalTableName: string | null;
  tableName: string;
  fields: { name: string; dataType: string; originalName: string | null }[];
}) {
  try {
    const columns = fields.map((field) => field.name);
    const columnTypes = Object.fromEntries(fields.map((field) => [field.name, field.dataType]));
    const columnMapping = Object.fromEntries(
      fields.filter((field) => field.originalName).map((field) => [field.name, field.originalName!]),
    );
    const payload = {
      table_name: tableName,
      columns,
      column_types: columnTypes,
    };
    let response;
    if (originalTableName) {
      response = await configurationService.updateTable({
        ...payload,
        original_table_name: originalTableName,
        column_mapping: columnMapping,
      });
    } else {
      response = await configurationService.createTable(payload);
    }
    addTableDialogVisible.value = false;
    editingTable.value = null;
    await loadTables();
    ElMessage.success(t(originalTableName ? "msg.edit_table_success" : "msg.add_table_success"));
    enterTable(response.table);
  } catch (e) {
    ElMessage.error(
      t(originalTableName ? "msg.edit_table_fail" : "msg.add_table_fail", {
        msg: failure(e),
      }),
    );
  }
}
function deleteTable(table: TableSummary) {
  ElMessageBox.confirm(
    t("confirm.delete_table_content", { name: table.table_name, count: table.count }),
    t("confirm.delete_table_title"),
    {
      confirmButtonText: t("confirm.btn_confirm"),
      cancelButtonText: t("confirm.btn_cancel"),
      customClass: "mml-ui",
      type: "warning",
    },
  )
    .then(async () => {
      try {
        await configurationService.deleteTable(table.table_name);
        await loadTables();
        ElMessage.success(t("msg.delete_table_success"));
      } catch (e) {
        ElMessage.error(t("msg.delete_table_fail", { msg: failure(e) }));
      }
    })
    .catch(() => {});
}
function enterTable(row: TableInfo) {
  selectedTable.value = row.table_name;
  currentColumns.value = row.columns || [];
  currentColumnTypes.value = row.column_types || {};
  pagination.value.page = 1;
  sort.value = { prop: null, order: null };
  columnFilters.value = {};
  clearSelectedRows();
  sidebarCollapsed.value = false;
  loadConfigs();
}
function backToOverview() {
  selectedTable.value = "";
  currentColumns.value = [];
  currentColumnTypes.value = {};
  configs.value = [];
  clearSelectedRows();
  columnFilters.value = {};
  sidebarCollapsed.value = false;
}
function handleSortChange({ prop, order }: Sort) {
  sort.value.prop = prop ? prop.replace("config_data.", "") : null;
  sort.value.order = order === "ascending" ? "asc" : order === "descending" ? "desc" : null;
  pagination.value.page = 1;
  loadConfigs();
}
function handleFilterChange(filters: Record<string, string>) {
  columnFilters.value = filters;
  pagination.value.page = 1;
  clearSelectedRows();
  loadConfigs();
}
async function loadConfigs() {
  if (!selectedTable.value) return;
  loading.value = true;
  try {
    const params: Query = {
      page: pagination.value.page,
      page_size: pagination.value.pageSize,
      table_name: selectedTable.value,
    };
    if (sort.value.prop) {
      params.sort_by = sort.value.prop;
      params.sort_order = sort.value.order;
    }
    if (Object.keys(columnFilters.value).length) params.filters = columnFilters.value;
    const res = await configurationService.queryConfigs(params);
    configs.value = res.configs;
    pagination.value.total = res.total;
    pagination.value.page = res.page;
    if (configs.value.length > 0) {
      const keys = Object.keys(configs.value[0].config_data);
      if (keys.length !== currentColumns.value.length) {
        currentColumns.value = keys;
      }
    }
  } catch (e) {
    ElMessage.error(t("msg.load_configs_fail", { msg: failure(e) }));
  } finally {
    loading.value = false;
  }
}
function handleUploadStart() {
  uploading.value = true;
}
async function handleUploadSuccess(response: Response<"importFiles">[number]) {
  uploading.value = false;
  ElMessage.success(t("configurationManagement.importSuccess"));
  await loadSnapshots();
  backToOverview();
  await loadTables();
  await syncSnapshotRoute(response.snapshot?.id || activeSnapshotId.value);
}
function handleUploadError(error: Error | string) {
  uploading.value = false;
  const msg =
    (error instanceof Error ? error.message : "") || (typeof error === "string" ? error : null) || t("msg.upload_fail");
  ElMessage.error(msg);
}
function handleSizeChange(size: number) {
  pagination.value.pageSize = size;
  pagination.value.page = 1;
  loadConfigs();
}
function handlePageChange(page: number) {
  pagination.value.page = page;
  loadConfigs();
}
async function batchDelete() {
  if (!selectedRows.value.length) return;
  const count = selectedRows.value.length;
  ElMessageBox.confirm(t("confirm.batch_delete_content", { count }), t("confirm.batch_delete_title"), {
    confirmButtonText: t("confirm.btn_confirm"),
    cancelButtonText: t("confirm.btn_cancel"),
    customClass: "mml-ui",
    type: "warning",
  })
    .then(async () => {
      try {
        const ids = selectedRows.value.map((r) => r.id);
        await configurationService.batchDelete({ table_name: selectedTable.value, ids });
        ElMessage.success(t("msg.batch_delete_success", { count: ids.length }));
        clearSelectedRows();
        loadConfigs();
        loadTables();
      } catch (e) {
        ElMessage.error(t("msg.batch_delete_fail", { msg: failure(e) }));
      }
    })
    .catch(() => {});
}
async function downloadExport(format: string, payload: Preview["payload"], successCount: number) {
  try {
    const count = (await configurationService.exportFile({ format, ...payload })) || successCount;
    ElMessage.success(t("msg.export_success", { count }));
    return true;
  } catch (e) {
    const msg = failure(e);
    ElMessage.error(t("msg.export_fail", { msg }));
    return false;
  }
}
function batchExport(format: string) {
  if (!selectedRows.value.length) return;
  const ids = selectedRows.value.map((row) => row.id);
  pendingExport.value = {
    format,
    scope: "selected",
    count: ids.length,
    payload: { table_name: selectedTable.value, ids },
    rows: [...selectedRows.value],
    columns: [...currentColumns.value],
    tables: [],
  };
  exportPreviewVisible.value = true;
}
function exportAll(format: string, scope = "all") {
  const selectedTables =
    scope === "table" ? tables.value.filter((t) => t.table_name === selectedTable.value) : tables.value;
  const count = selectedTables.reduce((total, table) => total + table.count, 0);
  pendingExport.value = {
    format,
    scope,
    count,
    payload: scope === "table" ? { table_name: selectedTable.value } : {},
    rows: [],
    columns: [],
    tables: [...selectedTables],
  };
  exportPreviewVisible.value = true;
}
async function confirmExport() {
  if (!pendingExport.value || exporting.value) return;
  exporting.value = true;
  try {
    const success = await downloadExport(
      pendingExport.value.format,
      pendingExport.value.payload,
      pendingExport.value.count,
    );
    if (success) {
      exportPreviewVisible.value = false;
      pendingExport.value = null;
    }
  } finally {
    exporting.value = false;
  }
}
function showAddRowDialog() {
  isNewRow.value = true;
  editForm.value = {};
  currentColumns.value.forEach((col) => {
    editForm.value[col] = currentColumnTypes.value[col] === "string" || !currentColumnTypes.value[col] ? "" : null;
  });
  editDialogVisible.value = true;
}
function handleEdit(row: Config) {
  isNewRow.value = false;
  editForm.value = { ...row.config_data, _id: row.id };
  for (const col of currentColumns.value) {
    if (currentColumnTypes.value[col] === "array" && editForm.value[col] != null) {
      editForm.value[col] = formatMmlValue(editForm.value[col]);
    }
  }
  editDialogVisible.value = true;
}
async function saveEdit() {
  try {
    const configData: Values = {};
    for (const col of currentColumns.value) {
      const value = editForm.value[col] ?? "";
      if (currentColumnTypes.value[col] === "array") {
        try {
          configData[col] = parseMmlValue(String(value));
        } catch {
          throw new Error(t("dialog.invalid_array", { col }));
        }
      } else {
        configData[col] = value;
      }
    }
    if (isNewRow.value) {
      await configurationService.addConfig({ table_name: selectedTable.value, config_data: configData });
      ElMessage.success(t("msg.add_success"));
    } else {
      await configurationService.updateConfig(Number(editForm.value._id), {
        table_name: selectedTable.value,
        config_data: configData,
      });
      ElMessage.success(t("msg.save_success"));
    }
    editDialogVisible.value = false;
    loadConfigs();
    loadTables();
  } catch (e) {
    ElMessage.error(t("msg.save_fail", { msg: failure(e) }));
  }
}
function handleDelete(row: Config) {
  ElMessageBox.confirm(t("confirm.delete_content"), t("confirm.delete_title"), {
    confirmButtonText: t("confirm.btn_confirm"),
    cancelButtonText: t("confirm.btn_cancel"),
    customClass: "mml-ui",
    type: "warning",
  })
    .then(async () => {
      try {
        await configurationService.deleteConfig(row.id, selectedTable.value);
        ElMessage.success(t("msg.delete_success"));
        loadConfigs();
      } catch (e) {
        ElMessage.error(t("msg.delete_fail", { msg: failure(e) }));
      }
    })
    .catch(() => {});
}
watch(tableSearch, () => {
  tablePagination.value.page = 1;
  syncTablePagination();
});
watch(filteredTables, () => {
  syncTablePagination();
});
onMounted(async () => {
  await loadWorkspaceForRoute();
  workspaceInitialized.value = true;
});
onActivated(() => {
  if (workspaceInitialized.value) loadWorkspaceForRoute();
});
</script>
