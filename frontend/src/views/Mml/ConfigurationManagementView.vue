<template>
  <main class="model-driven-page mml-ui">
    <div class="model-page-content">
      <section class="model-page-heading">
        <div>
          <h1>{{ $t("configurationManagement.title") }}</h1>
          <p>{{ $t("configurationManagement.description") }}</p>
        </div>
        <div class="configuration-heading-actions">
          <el-button :loading="loading" @click="loadConfigurations">
            {{ $t("configurationManagement.refresh") }}
          </el-button>
          <el-button type="primary" @click="createConfiguration">
            {{ $t("configurationManagement.create") }}
          </el-button>
          <el-upload
            accept=".mml,.txt,.csv,.xlsx"
            multiple
            :show-file-list="false"
            :before-upload="beforeImport"
            :http-request="importConfiguration"
            :disabled="importing"
          >
            <el-button type="primary" :loading="importing">
              {{ $t("configurationManagement.import") }}
            </el-button>
          </el-upload>
        </div>
      </section>

      <div class="metric-grid configuration-metrics">
        <div class="metric-card">
          <span>{{ $t("configurationManagement.total") }}</span>
          <strong>{{ configurations.length }}</strong>
        </div>
        <div class="metric-card success">
          <span>{{ $t("configurationManagement.tableCount") }}</span>
          <strong>{{ totalTables }}</strong>
        </div>
        <div class="metric-card warning">
          <span>{{ $t("configurationManagement.commandCount") }}</span>
          <strong>{{ totalCommands }}</strong>
        </div>
        <div class="metric-card neutral active-configuration-card">
          <span>{{ $t("configurationManagement.activeConfiguration") }}</span>
          <strong :title="activeConfigurationName">{{ activeConfigurationName }}</strong>
        </div>
      </div>

      <el-card shadow="never" class="model-card configuration-list-card" v-loading="loading">
        <div class="configuration-toolbar">
          <el-input
            v-model="search"
            clearable
            :placeholder="$t('configurationManagement.search')"
            class="configuration-search"
          />
          <span>{{ $t("configurationManagement.rowHint") }}</span>
        </div>

        <el-table
          :data="filteredConfigurations"
          stripe
          class="configuration-table"
          row-key="id"
          @row-click="openConfiguration"
        >
          <el-table-column prop="name" :label="$t('configurationManagement.name')" min-width="180">
            <template #default="scope">
              <div class="configuration-name-row">
                <button class="configuration-name-link" type="button" @click.stop="openConfiguration(scope.row)">
                  {{ scope.row.name }}
                </button>
                <el-tag v-if="scope.row.id === activeId" type="success" effect="plain" size="small">
                  {{ $t("configurationManagement.active") }}
                </el-tag>
              </div>
              <small>{{ shortId(scope.row.id) }}</small>
            </template>
          </el-table-column>
          <el-table-column
            prop="network_element"
            :label="$t('configurationManagement.networkElement')"
            min-width="140"
          />
          <el-table-column prop="table_count" :label="$t('configurationManagement.tables')" width="80" />
          <el-table-column prop="command_count" :label="$t('configurationManagement.commands')" width="90" />
          <el-table-column :label="$t('configurationManagement.importedAt')" width="160">
            <template #default="scope">{{ formatDate(scope.row.loaded_at) }}</template>
          </el-table-column>
          <el-table-column :label="$t('configurationManagement.actions')" fixed="right" width="260">
            <template #default="scope">
              <div class="configuration-row-actions" @click.stop>
                <el-button type="primary" plain size="small" @click="openConfiguration(scope.row)">
                  {{ $t("configurationManagement.openQuery") }}
                </el-button>
                <el-dropdown :disabled="exportingId === scope.row.id" @command="exportConfiguration(scope.row, $event)">
                  <el-button size="small" :loading="exportingId === scope.row.id">
                    {{ $t("configurationManagement.export") }}
                  </el-button>
                  <template #dropdown>
                    <el-dropdown-menu>
                      <el-dropdown-item command="mml">MML</el-dropdown-item>
                      <el-dropdown-item command="csv">CSV</el-dropdown-item>
                      <el-dropdown-item command="xlsx">Excel (.xlsx)</el-dropdown-item>
                    </el-dropdown-menu>
                  </template>
                </el-dropdown>
                <el-button size="small" @click="renameConfiguration(scope.row)">
                  {{ $t("configurationManagement.rename") }}
                </el-button>
                <el-button size="small" type="danger" plain @click="deleteConfiguration(scope.row)">
                  {{ $t("configurationManagement.delete") }}
                </el-button>
              </div>
            </template>
          </el-table-column>
          <template #empty>
            <el-empty :description="$t('configurationManagement.empty')" />
          </template>
        </el-table>
      </el-card>
    </div>
  </main>
</template>

<script>
import apiClient from "../../api/client";

export default {
  name: "ConfigurationManagementView",
  data: () => ({
    configurations: [],
    activeId: "",
    search: "",
    loading: false,
    importing: false,
    pendingImports: 0,
    successfulImports: 0,
    exportingId: "",
  }),
  computed: {
    filteredConfigurations() {
      const keyword = this.search.trim().toLocaleLowerCase();
      if (!keyword) return this.configurations;
      return this.configurations.filter((item) =>
        [item.name, item.network_element].some((value) =>
          String(value || "")
            .toLocaleLowerCase()
            .includes(keyword),
        ),
      );
    },
    totalTables() {
      return this.configurations.reduce((total, item) => total + Number(item.table_count || 0), 0);
    },
    totalCommands() {
      return this.configurations.reduce((total, item) => total + Number(item.command_count || 0), 0);
    },
    activeConfigurationName() {
      return (
        this.configurations.find((item) => item.id === this.activeId)?.name ||
        this.$t("configurationManagement.noneActive")
      );
    },
  },
  activated() {
    this.loadConfigurations();
  },
  methods: {
    async loadConfigurations() {
      this.loading = true;
      try {
        const response = await apiClient.get("/api/snapshots");
        this.configurations = response.data.snapshots || [];
        this.activeId = response.data.active_id || "";
      } catch (error) {
        this.$message.error(error.response?.data?.error || this.$t("configurationManagement.loadFailed"));
      } finally {
        this.loading = false;
      }
    },
    async createConfiguration() {
      try {
        const result = await this.$prompt(
          this.$t("configurationManagement.createPrompt"),
          this.$t("configurationManagement.createTitle"),
          {
            confirmButtonText: this.$t("configurationManagement.create"),
            cancelButtonText: this.$t("dialog.cancel"),
            customClass: "mml-ui",
            inputPlaceholder: this.$t("configurationManagement.namePlaceholder"),
            inputValidator: (value) => Boolean(value?.trim()) || this.$t("header.config_name_required"),
          },
        );
        await apiClient.post("/api/snapshots", { name: result.value.trim() });
        await this.loadConfigurations();
        this.$message.success(this.$t("configurationManagement.createSuccess"));
      } catch (error) {
        if (error === "cancel" || error === "close") return;
        this.$message.error(
          error.response?.data?.error || this.$t("configurationManagement.createFailed", { msg: error.message || "" }),
        );
      }
    },
    beforeImport(file) {
      const supported = [".mml", ".txt", ".csv", ".xlsx"].some((extension) =>
        file.name.toLocaleLowerCase().endsWith(extension),
      );
      if (!supported) this.$message.error(this.$t("header.only_import_file"));
      return supported;
    },
    async importConfiguration({ file }) {
      if (this.pendingImports === 0) {
        this.successfulImports = 0;
      }
      this.pendingImports += 1;
      this.importing = true;
      try {
        const form = new FormData();
        form.append("file", file);
        await apiClient.post("/api/import-mml", form);
        this.successfulImports += 1;
      } catch (error) {
        this.$message.error(
          error.response?.data?.error || this.$t("configurationManagement.importFailed", { msg: error.message || "" }),
        );
      } finally {
        this.pendingImports -= 1;
        if (this.pendingImports === 0) {
          await this.loadConfigurations();
          this.importing = false;
          if (this.successfulImports > 0) {
            this.$message.success(
              this.successfulImports === 1
                ? this.$t("configurationManagement.importSuccess")
                : this.$t("configurationManagement.importBatchSuccess", { count: this.successfulImports }),
            );
          }
        }
      }
    },
    async renameConfiguration(configuration) {
      try {
        const result = await this.$prompt(
          this.$t("configurationManagement.renamePrompt"),
          this.$t("configurationManagement.renameTitle"),
          {
            confirmButtonText: this.$t("dialog.save"),
            cancelButtonText: this.$t("dialog.cancel"),
            customClass: "mml-ui",
            inputValue: configuration.name,
            inputPlaceholder: this.$t("configurationManagement.namePlaceholder"),
            inputValidator: (value) => Boolean(value?.trim()) || this.$t("header.config_name_required"),
          },
        );
        const name = result.value.trim();
        if (name === configuration.name) return;
        await apiClient.put(`/api/snapshots/${configuration.id}`, { name });
        await this.loadConfigurations();
        this.$message.success(this.$t("configurationManagement.renameSuccess"));
      } catch (error) {
        if (error === "cancel" || error === "close") return;
        this.$message.error(
          error.response?.data?.error || this.$t("configurationManagement.renameFailed", { msg: error.message || "" }),
        );
      }
    },
    async deleteConfiguration(configuration) {
      try {
        await this.$confirm(
          this.$t("configurationManagement.deleteConfirm", { name: configuration.name }),
          this.$t("configurationManagement.deleteTitle"),
          {
            confirmButtonText: this.$t("confirm.btn_confirm"),
            cancelButtonText: this.$t("confirm.btn_cancel"),
            customClass: "mml-ui",
            type: "warning",
          },
        );
        await apiClient.post(`/api/snapshots/${configuration.id}/delete`);
        await this.loadConfigurations();
        this.$message.success(this.$t("configurationManagement.deleteSuccess"));
      } catch (error) {
        if (error === "cancel" || error === "close") return;
        this.$message.error(
          error.response?.data?.error || this.$t("configurationManagement.deleteFailed", { msg: error.message || "" }),
        );
      }
    },
    async exportConfiguration(configuration, format) {
      this.exportingId = configuration.id;
      try {
        const response = await apiClient.post(
          "/api/export",
          { format, snapshot_id: configuration.id },
          { responseType: "blob" },
        );
        const disposition = response.headers["content-disposition"] || "";
        const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
        const plainName = disposition.match(/filename="?([^";]+)"?/i)?.[1];
        const filename = encodedName ? decodeURIComponent(encodedName) : plainName || `${configuration.name}.${format}`;
        const url = window.URL.createObjectURL(response.data);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.URL.revokeObjectURL(url);
        const count = Number(response.headers["x-export-count"]) || configuration.command_count;
        this.$message.success(this.$t("configurationManagement.exportSuccess", { count }));
      } catch (error) {
        let message = error.response?.data?.error || error.message;
        if (error.response?.data instanceof Blob) {
          try {
            const payload = JSON.parse(await error.response.data.text());
            message = payload.error || message;
          } catch (_) {
            // Keep the transport error when the response body is not JSON.
          }
        }
        this.$message.error(this.$t("configurationManagement.exportFailed", { msg: message || "" }));
      } finally {
        this.exportingId = "";
      }
    },
    openConfiguration(configuration) {
      this.$router.push({
        name: "mml-query",
        query: { snapshotId: configuration.id },
      });
    },
    formatDate(value) {
      if (!value) return "—";
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return value;
      return new Intl.DateTimeFormat(this.$i18n.locale, {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(date);
    },
    shortId(value) {
      return value ? `ID · ${String(value).slice(0, 12)}` : "";
    },
  },
};
</script>

<style scoped>
.configuration-metrics {
  align-items: stretch;
}

.active-configuration-card {
  border-color: rgba(65, 184, 131, 0.42);
}

.active-configuration-card strong {
  overflow: hidden;
  color: #3eaf7c;
  font-size: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.configuration-list-card {
  width: 100%;
}

.configuration-list-card :deep(.el-card__body) {
  padding: 16px;
}

.configuration-heading-actions,
.configuration-row-actions {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 8px;
}

.configuration-heading-actions .el-button + .el-button,
.configuration-row-actions .el-button + .el-button {
  margin-left: 0;
}

.configuration-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}

.configuration-toolbar > span {
  color: var(--text-muted);
  font-size: 12px;
}

.configuration-search {
  width: min(420px, 100%);
}

.configuration-table :deep(.el-table__row) {
  cursor: pointer;
}

.configuration-name-row {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 7px;
}

.configuration-name-row .el-tag {
  flex: 0 0 auto;
}

.configuration-name-link {
  display: block;
  max-width: 100%;
  overflow: hidden;
  border: 0;
  padding: 0;
  color: #3eaf7c;
  background: transparent;
  font: inherit;
  font-weight: 600;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.configuration-name-link:hover {
  text-decoration: underline;
}

.configuration-name-row + small {
  display: block;
  margin-top: 4px;
  color: var(--text-muted);
  font-size: 11px;
}

@media (max-width: 960px) {
  .configuration-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 640px) {
  .configuration-heading-actions {
    align-items: stretch;
    flex-wrap: wrap;
  }

  .configuration-toolbar {
    align-items: stretch;
    flex-direction: column;
  }

  .configuration-metrics {
    grid-template-columns: 1fr;
  }
}
</style>
