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

<script>
import VueHeader from "../../components/VueHeader.vue";
import Sidebar from "../../components/Sidebar.vue";
import TableOverview from "../../components/TableOverview.vue";
import TableDetail from "../../components/TableDetail.vue";
import EditDialog from "../../components/EditDialog.vue";
import AddTableDialog from "../../components/AddTableDialog.vue";
import ExportPreviewDialog from "../../components/ExportPreviewDialog.vue";
import apiClient from "../../api/client";
import { formatMmlValue, parseMmlValue } from "../../utils/mmlValue";

export default {
  name: "MmlQueryView",
  components: { VueHeader, Sidebar, TableOverview, TableDetail, EditDialog, AddTableDialog, ExportPreviewDialog },
  data() {
    return {
      configs: [],
      tables: [],
      snapshots: [],
      activeSnapshotId: "",
      selectedTable: "",
      currentColumns: [],
      currentColumnTypes: {},
      loading: false,
      tableSearch: "",
      selectedRows: [],
      sidebarCollapsed: false,
      pagination: { page: 1, pageSize: 20, total: 0 },
      tablePagination: { page: 1, pageSize: 20, total: 0 },
      editDialogVisible: false,
      addTableDialogVisible: false,
      editingTable: null,
      isNewRow: false,
      editForm: {},
      sort: { prop: null, order: null },
      columnFilters: {},
      uploading: false,
      exportPreviewVisible: false,
      exporting: false,
      pendingExport: null,
      workspaceInitialized: false,
    };
  },
  computed: {
    menuActive() {
      return this.selectedTable ? "detail" : "overview";
    },
    filteredTables() {
      if (!this.tableSearch) return this.tables;
      const q = this.tableSearch.toLowerCase();
      return this.tables.filter((t) => t.table_name.toLowerCase().includes(q));
    },
    pagedTables() {
      const start = (this.tablePagination.page - 1) * this.tablePagination.pageSize;
      return this.filteredTables.slice(start, start + this.tablePagination.pageSize);
    },
  },
  watch: {
    tableSearch() {
      this.tablePagination.page = 1;
      this.syncTablePagination();
    },
    filteredTables() {
      this.syncTablePagination();
    },
  },
  async mounted() {
    await this.loadWorkspaceForRoute();
    this.workspaceInitialized = true;
  },
  activated() {
    if (this.workspaceInitialized) this.loadWorkspaceForRoute();
  },
  methods: {
    async loadWorkspaceForRoute() {
      await this.loadSnapshots();
      const requestedSnapshotId = String(this.$route.query.snapshotId || "");
      const requestedSnapshot = this.snapshots.find((item) => item.id === requestedSnapshotId);
      if (requestedSnapshot && requestedSnapshotId !== this.activeSnapshotId) {
        await this.switchSnapshot(requestedSnapshotId, false);
        return;
      }
      this.backToOverview();
      await this.syncSnapshotRoute(this.activeSnapshotId);
      await this.loadTables();
    },

    async syncSnapshotRoute(snapshotId) {
      const query = { ...this.$route.query };
      if (snapshotId) query.snapshotId = snapshotId;
      else delete query.snapshotId;
      if ((this.$route.query.snapshotId || "") === (snapshotId || "")) return;
      await this.$router.replace({ name: "mml-query", query });
    },

    handleMenuSelect(index) {
      if (index === "overview") this.backToOverview();
    },
    handleOverviewSort({ prop, order }) {
      if (!prop || !order) return;
      const dir = order === "ascending" ? "asc" : "desc";
      this.tables.sort((a, b) => {
        let va = a[prop],
          vb = b[prop];
        if (typeof va === "string") va = va.toLowerCase();
        if (typeof vb === "string") vb = vb.toLowerCase();
        if (va < vb) return dir === "asc" ? -1 : 1;
        if (va > vb) return dir === "asc" ? 1 : -1;
        return 0;
      });
    },

    syncTablePagination() {
      this.tablePagination.total = this.filteredTables.length;
      const lastPage = Math.max(1, Math.ceil(this.tablePagination.total / this.tablePagination.pageSize));
      if (this.tablePagination.page > lastPage) this.tablePagination.page = lastPage;
    },
    handleTablePageChange(page) {
      this.tablePagination.page = page;
    },
    handleTableSizeChange(size) {
      this.tablePagination.pageSize = size;
      this.tablePagination.page = 1;
      this.syncTablePagination();
    },

    handleSelectionChange(rows) {
      this.selectedRows = rows;
    },
    clearSelectedRows() {
      this.selectedRows = [];
      this.$nextTick(() => this.$refs.tableDetail?.clearSelection());
    },

    async loadSnapshots() {
      try {
        const res = await apiClient.get("/api/snapshots");
        this.snapshots = res.data.snapshots;
        this.activeSnapshotId = res.data.active_id || "";
      } catch (e) {
        this.$message.error(this.$t("msg.load_snapshots_fail", { msg: e.message }));
      }
    },

    async createConfiguration() {
      try {
        const result = await this.$prompt(this.$t("header.new_config_prompt"), this.$t("header.new_config_title"), {
          confirmButtonText: this.$t("dialog.add"),
          cancelButtonText: this.$t("dialog.cancel"),
          customClass: "mml-ui",
          inputPlaceholder: this.$t("header.new_config_placeholder"),
          inputValidator: (value) => Boolean(value?.trim()) || this.$t("header.config_name_required"),
        });
        const response = await apiClient.post("/api/snapshots", { name: result.value.trim() });
        this.activeSnapshotId = response.data.snapshot.id;
        this.backToOverview();
        await this.loadSnapshots();
        await this.loadTables();
        await this.syncSnapshotRoute(this.activeSnapshotId);
        this.$message.success(this.$t("msg.create_config_success"));
      } catch (e) {
        if (e === "cancel" || e === "close") return;
        this.$message.error(this.$t("msg.create_config_fail", { msg: e.response?.data?.error || e.message }));
      }
    },

    async switchSnapshot(snapshotId, syncRoute = true) {
      if (!snapshotId || snapshotId === this.activeSnapshotId) return;
      try {
        await apiClient.post(`/api/snapshots/${snapshotId}/activate`);
        this.activeSnapshotId = snapshotId;
        this.backToOverview();
        await this.loadTables();
        if (syncRoute) await this.syncSnapshotRoute(snapshotId);
      } catch (e) {
        this.$message.error(this.$t("msg.switch_snapshot_fail", { msg: e.message }));
      }
    },

    async renameSnapshot(snapshotId) {
      const snapshot = this.snapshots.find((item) => item.id === snapshotId);
      if (!snapshot) return;
      try {
        const result = await this.$prompt(
          this.$t("header.rename_config_prompt"),
          this.$t("header.rename_config_title"),
          {
            confirmButtonText: this.$t("dialog.save"),
            cancelButtonText: this.$t("dialog.cancel"),
            customClass: "mml-ui",
            inputValue: snapshot.name,
            inputPlaceholder: this.$t("header.new_config_placeholder"),
            inputValidator: (value) => Boolean(value?.trim()) || this.$t("header.config_name_required"),
          },
        );
        const name = result.value.trim();
        if (name === snapshot.name) return;
        await apiClient.put(`/api/snapshots/${snapshotId}`, { name });
        await this.loadSnapshots();
        this.$message.success(this.$t("msg.rename_config_success"));
      } catch (e) {
        if (e === "cancel" || e === "close") return;
        this.$message.error(this.$t("msg.rename_config_fail", { msg: e.response?.data?.error || e.message }));
      }
    },

    deleteSnapshot(snapshotId) {
      const snapshot = this.snapshots.find((item) => item.id === snapshotId);
      this.$confirm(
        this.$t("confirm.delete_snapshot_content", { name: snapshot?.name || "" }),
        this.$t("confirm.delete_snapshot_title"),
        {
          confirmButtonText: this.$t("confirm.btn_confirm"),
          cancelButtonText: this.$t("confirm.btn_cancel"),
          customClass: "mml-ui",
          type: "warning",
        },
      )
        .then(async () => {
          try {
            const response = await apiClient.post(`/api/snapshots/${snapshotId}/delete`);
            this.activeSnapshotId = response.data.active_id || "";
            this.backToOverview();
            await this.loadSnapshots();
            await this.loadTables();
            await this.syncSnapshotRoute(this.activeSnapshotId);
            this.$message.success(this.$t("msg.delete_snapshot_success"));
          } catch (e) {
            this.$message.error(this.$t("msg.delete_snapshot_fail", { msg: e.response?.data?.error || e.message }));
          }
        })
        .catch(() => {});
    },

    async loadTables() {
      try {
        const res = await apiClient.get("/api/tables");
        this.tables = res.data.tables;
        this.syncTablePagination();
      } catch (e) {
        this.$message.error(this.$t("msg.load_tables_fail", { msg: e.message }));
      }
    },

    addTable() {
      this.editingTable = null;
      this.addTableDialogVisible = true;
    },

    editTable(table) {
      this.editingTable = table;
      this.addTableDialogVisible = true;
    },

    editCurrentTable() {
      const table = this.tables.find((item) => item.table_name === this.selectedTable);
      this.editTable(
        table || {
          table_name: this.selectedTable,
          columns: this.currentColumns,
          column_types: this.currentColumnTypes,
        },
      );
    },

    async saveTableDefinition({ originalTableName, tableName, fields }) {
      try {
        const columns = fields.map((field) => field.name);
        const columnTypes = Object.fromEntries(fields.map((field) => [field.name, field.dataType]));
        const columnMapping = Object.fromEntries(
          fields.filter((field) => field.originalName).map((field) => [field.name, field.originalName]),
        );
        const payload = {
          table_name: tableName,
          columns,
          column_types: columnTypes,
        };
        let response;
        if (originalTableName) {
          response = await apiClient.put("/api/tables", {
            ...payload,
            original_table_name: originalTableName,
            column_mapping: columnMapping,
          });
        } else {
          response = await apiClient.post("/api/tables", payload);
        }
        this.addTableDialogVisible = false;
        this.editingTable = null;
        await this.loadTables();
        this.$message.success(this.$t(originalTableName ? "msg.edit_table_success" : "msg.add_table_success"));
        this.enterTable(response.data.table);
      } catch (e) {
        this.$message.error(
          this.$t(originalTableName ? "msg.edit_table_fail" : "msg.add_table_fail", {
            msg: e.response?.data?.error || e.message,
          }),
        );
      }
    },

    deleteTable(table) {
      this.$confirm(
        this.$t("confirm.delete_table_content", { name: table.table_name, count: table.count }),
        this.$t("confirm.delete_table_title"),
        {
          confirmButtonText: this.$t("confirm.btn_confirm"),
          cancelButtonText: this.$t("confirm.btn_cancel"),
          customClass: "mml-ui",
          type: "warning",
        },
      )
        .then(async () => {
          try {
            await apiClient.post("/api/tables/delete", { table_name: table.table_name });
            await this.loadTables();
            this.$message.success(this.$t("msg.delete_table_success"));
          } catch (e) {
            this.$message.error(this.$t("msg.delete_table_fail", { msg: e.response?.data?.error || e.message }));
          }
        })
        .catch(() => {});
    },

    enterTable(row) {
      this.selectedTable = row.table_name;
      this.currentColumns = row.columns || [];
      this.currentColumnTypes = row.column_types || {};
      this.pagination.page = 1;
      this.sort = { prop: null, order: null };
      this.columnFilters = {};
      this.clearSelectedRows();
      this.sidebarCollapsed = false;
      this.loadConfigs();
    },

    backToOverview() {
      this.selectedTable = "";
      this.currentColumns = [];
      this.currentColumnTypes = {};
      this.configs = [];
      this.clearSelectedRows();
      this.columnFilters = {};
      this.sidebarCollapsed = false;
    },

    handleSortChange({ prop, order }) {
      this.sort.prop = prop ? prop.replace("config_data.", "") : null;
      this.sort.order = order === "ascending" ? "asc" : order === "descending" ? "desc" : null;
      this.pagination.page = 1;
      this.loadConfigs();
    },

    handleFilterChange(filters) {
      this.columnFilters = filters;
      this.pagination.page = 1;
      this.clearSelectedRows();
      this.loadConfigs();
    },

    async loadConfigs() {
      if (!this.selectedTable) return;
      this.loading = true;
      try {
        const params = {
          page: this.pagination.page,
          page_size: this.pagination.pageSize,
          table_name: this.selectedTable,
        };
        if (this.sort.prop) {
          params.sort_by = this.sort.prop;
          params.sort_order = this.sort.order;
        }
        if (Object.keys(this.columnFilters).length) params.filters = JSON.stringify(this.columnFilters);
        const res = await apiClient.get("/api/configs", { params });
        this.configs = res.data.configs;
        this.pagination.total = res.data.total;
        this.pagination.page = res.data.page;
        if (this.configs.length > 0) {
          const keys = Object.keys(this.configs[0].config_data);
          if (keys.length !== this.currentColumns.length) {
            this.currentColumns = keys;
          }
        }
      } catch (e) {
        this.$message.error(this.$t("msg.load_configs_fail", { msg: e.message }));
      } finally {
        this.loading = false;
      }
    },

    handleUploadStart() {
      this.uploading = true;
    },
    async handleUploadSuccess(response) {
      this.uploading = false;
      this.$message.success(response.message);
      await this.loadSnapshots();
      this.backToOverview();
      await this.loadTables();
      await this.syncSnapshotRoute(response.snapshot?.id || this.activeSnapshotId);
    },
    handleUploadError(error) {
      this.uploading = false;
      const msg = error?.message || (typeof error === "string" ? error : null) || this.$t("msg.upload_fail");
      this.$message.error(msg);
    },

    handleSizeChange(size) {
      this.pagination.pageSize = size;
      this.pagination.page = 1;
      this.loadConfigs();
    },
    handlePageChange(page) {
      this.pagination.page = page;
      this.loadConfigs();
    },

    async batchDelete() {
      if (!this.selectedRows.length) return;
      const count = this.selectedRows.length;
      this.$confirm(this.$t("confirm.batch_delete_content", { count }), this.$t("confirm.batch_delete_title"), {
        confirmButtonText: this.$t("confirm.btn_confirm"),
        cancelButtonText: this.$t("confirm.btn_cancel"),
        customClass: "mml-ui",
        type: "warning",
      })
        .then(async () => {
          try {
            const ids = this.selectedRows.map((r) => r.id);
            await apiClient.post("/api/configs/batch-delete", { table_name: this.selectedTable, ids });
            this.$message.success(this.$t("msg.batch_delete_success", { count: ids.length }));
            this.clearSelectedRows();
            this.loadConfigs();
            this.loadTables();
          } catch (e) {
            this.$message.error(this.$t("msg.batch_delete_fail", { msg: e.response?.data?.error || e.message }));
          }
        })
        .catch(() => {});
    },

    async downloadExport(format, payload, successCount) {
      try {
        const res = await apiClient.post("/api/export", { format, ...payload }, { responseType: "blob" });
        const disposition = res.headers["content-disposition"] || "";
        const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
        const plainName = disposition.match(/filename="?([^";]+)"?/i)?.[1];
        const filename = encodedName ? decodeURIComponent(encodedName) : plainName || `export.${format}`;
        const url = window.URL.createObjectURL(res.data);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.URL.revokeObjectURL(url);
        const count = Number(res.headers["x-export-count"]) || successCount;
        this.$message.success(this.$t("msg.export_success", { count }));
        return true;
      } catch (e) {
        let msg = e.response?.data?.error || e.message;
        if (e.response?.data instanceof Blob) {
          try {
            const error = JSON.parse(await e.response.data.text());
            msg = error.error || msg;
          } catch (_) {
            // Keep the transport error when the response is not JSON.
          }
        }
        this.$message.error(this.$t("msg.export_fail", { msg }));
        return false;
      }
    },

    batchExport(format) {
      if (!this.selectedRows.length) return;
      const ids = this.selectedRows.map((row) => row.id);
      this.pendingExport = {
        format,
        scope: "selected",
        count: ids.length,
        payload: { table_name: this.selectedTable, ids },
        rows: [...this.selectedRows],
        columns: [...this.currentColumns],
        tables: [],
      };
      this.exportPreviewVisible = true;
    },

    exportAll(format) {
      const count = this.tables.reduce((total, table) => total + table.count, 0);
      this.pendingExport = {
        format,
        scope: "all",
        count,
        payload: {},
        rows: [],
        columns: [],
        tables: [...this.tables],
      };
      this.exportPreviewVisible = true;
    },

    async confirmExport() {
      if (!this.pendingExport || this.exporting) return;
      this.exporting = true;
      try {
        const success = await this.downloadExport(
          this.pendingExport.format,
          this.pendingExport.payload,
          this.pendingExport.count,
        );
        if (success) {
          this.exportPreviewVisible = false;
          this.pendingExport = null;
        }
      } finally {
        this.exporting = false;
      }
    },

    showAddRowDialog() {
      this.isNewRow = true;
      this.editForm = {};
      this.currentColumns.forEach((col) => {
        this.editForm[col] = this.currentColumnTypes[col] === "string" || !this.currentColumnTypes[col] ? "" : null;
      });
      this.editDialogVisible = true;
    },

    handleEdit(row) {
      this.isNewRow = false;
      this.editForm = { ...row.config_data, _id: row.id };
      for (const col of this.currentColumns) {
        if (this.currentColumnTypes[col] === "array" && this.editForm[col] != null) {
          this.editForm[col] = formatMmlValue(this.editForm[col]);
        }
      }
      this.editDialogVisible = true;
    },

    async saveEdit() {
      try {
        const configData = {};
        for (const col of this.currentColumns) {
          const value = this.editForm[col] ?? "";
          if (this.currentColumnTypes[col] === "array") {
            try {
              configData[col] = parseMmlValue(value);
            } catch {
              throw new Error(this.$t("dialog.invalid_array", { col }));
            }
          } else {
            configData[col] = value;
          }
        }
        if (this.isNewRow) {
          await apiClient.post("/api/configs", { table_name: this.selectedTable, config_data: configData });
          this.$message.success(this.$t("msg.add_success"));
        } else {
          await apiClient.put(`/api/configs/${this.editForm._id}`, {
            table_name: this.selectedTable,
            config_data: configData,
          });
          this.$message.success(this.$t("msg.save_success"));
        }
        this.editDialogVisible = false;
        this.loadConfigs();
        this.loadTables();
      } catch (e) {
        this.$message.error(this.$t("msg.save_fail", { msg: e.response?.data?.error || e.message }));
      }
    },

    handleDelete(row) {
      this.$confirm(this.$t("confirm.delete_content"), this.$t("confirm.delete_title"), {
        confirmButtonText: this.$t("confirm.btn_confirm"),
        cancelButtonText: this.$t("confirm.btn_cancel"),
        customClass: "mml-ui",
        type: "warning",
      })
        .then(async () => {
          try {
            await apiClient.delete(`/api/configs/${row.id}`, { params: { table_name: this.selectedTable } });
            this.$message.success(this.$t("msg.delete_success"));
            this.loadConfigs();
          } catch (e) {
            this.$message.error(this.$t("msg.delete_fail", { msg: e.message }));
          }
        })
        .catch(() => {});
    },
  },
};
</script>
