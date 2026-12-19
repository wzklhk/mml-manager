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
            accept=".mml,.txt,.csv,.xlsx,.json"
            multiple
            :show-file-list="false"
            :auto-upload="false"
            :on-change="queueImport"
            ref="uploader"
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
                      <el-dropdown-item command="json">JSON</el-dropdown-item
                      ><el-dropdown-item command="csv">CSV</el-dropdown-item>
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

<script setup lang="ts">
import { ref, computed, onActivated, onBeforeUnmount } from "vue";
import { ElMessage, ElMessageBox, type UploadInstance } from "element-plus";
import { type Summary, failure } from "../../ui";
import { useI18n } from "vue-i18n";
const { t, locale } = useI18n();
import { useRouter } from "vue-router";
const router = useRouter();

import { configurationService } from "../../services";

const configurations = ref<Summary[]>([]);
const activeId = ref("");
const search = ref("");
const loading = ref(false);
const importing = ref(false);
const importQueue = ref<File[]>([]);
const exportingId = ref("");
let importTimer: ReturnType<typeof setTimeout> | undefined;
const uploader = ref<UploadInstance>();
const filteredConfigurations = computed(() => {
  const keyword = search.value.trim().toLocaleLowerCase();
  if (!keyword) return configurations.value;
  return configurations.value.filter((item) =>
    [item.name, item.network_element].some((value) =>
      String(value || "")
        .toLocaleLowerCase()
        .includes(keyword),
    ),
  );
});
const totalTables = computed(() => {
  return configurations.value.reduce((total, item) => total + Number(item.table_count || 0), 0);
});
const totalCommands = computed(() => {
  return configurations.value.reduce((total, item) => total + Number(item.command_count || 0), 0);
});
const activeConfigurationName = computed(() => {
  return (
    configurations.value.find((item) => item.id === activeId.value)?.name || t("configurationManagement.noneActive")
  );
});
async function loadConfigurations() {
  loading.value = true;
  try {
    const response = await configurationService.listSnapshots();
    configurations.value = response.snapshots || [];
    activeId.value = response.active_id || "";
  } catch (error) {
    ElMessage.error(failure(error) || t("configurationManagement.loadFailed"));
  } finally {
    loading.value = false;
  }
}
async function createConfiguration() {
  try {
    const result = await ElMessageBox.prompt(
      t("configurationManagement.createPrompt"),
      t("configurationManagement.createTitle"),
      {
        confirmButtonText: t("configurationManagement.create"),
        cancelButtonText: t("dialog.cancel"),
        customClass: "mml-ui",
        inputPlaceholder: t("configurationManagement.namePlaceholder"),
        inputValidator: (value) => Boolean(value?.trim()) || t("header.config_name_required"),
      },
    );
    await configurationService.createSnapshot(result.value.trim());
    await loadConfigurations();
    ElMessage.success(t("configurationManagement.createSuccess"));
  } catch (error) {
    if (error === "cancel" || error === "close") return;
    ElMessage.error(t("configurationManagement.createFailed", { msg: failure(error) || "" }));
  }
}
function queueImport(file: { raw: File }) {
  importQueue.value.push(file.raw);
  // Element Plus reports one change per file in the same picker event.
  clearTimeout(importTimer);
  importTimer = setTimeout(() => importConfiguration(), 0);
}
async function importConfiguration() {
  const files = importQueue.value.splice(0);
  uploader.value?.clearFiles();
  importing.value = true;
  try {
    await configurationService.importFiles(files);
    await loadConfigurations();
    ElMessage.success(
      files.length === 1
        ? t("configurationManagement.importSuccess")
        : t("configurationManagement.importBatchSuccess", { count: files.length }),
    );
  } catch (error) {
    ElMessage.error(t("configurationManagement.importFailed", { msg: failure(error) }));
  } finally {
    importing.value = false;
  }
}
async function renameConfiguration(configuration: Summary) {
  try {
    const result = await ElMessageBox.prompt(
      t("configurationManagement.renamePrompt"),
      t("configurationManagement.renameTitle"),
      {
        confirmButtonText: t("dialog.save"),
        cancelButtonText: t("dialog.cancel"),
        customClass: "mml-ui",
        inputValue: configuration.name,
        inputPlaceholder: t("configurationManagement.namePlaceholder"),
        inputValidator: (value) => Boolean(value?.trim()) || t("header.config_name_required"),
      },
    );
    const name = result.value.trim();
    if (name === configuration.name) return;
    await configurationService.renameSnapshot(configuration.id, name);
    await loadConfigurations();
    ElMessage.success(t("configurationManagement.renameSuccess"));
  } catch (error) {
    if (error === "cancel" || error === "close") return;
    ElMessage.error(t("configurationManagement.renameFailed", { msg: failure(error) || "" }));
  }
}
async function deleteConfiguration(configuration: Summary) {
  try {
    await ElMessageBox.confirm(
      t("configurationManagement.deleteConfirm", { name: configuration.name }),
      t("configurationManagement.deleteTitle"),
      {
        confirmButtonText: t("confirm.btn_confirm"),
        cancelButtonText: t("confirm.btn_cancel"),
        customClass: "mml-ui",
        type: "warning",
      },
    );
    await configurationService.deleteSnapshot(configuration.id);
    await loadConfigurations();
    ElMessage.success(t("configurationManagement.deleteSuccess"));
  } catch (error) {
    if (error === "cancel" || error === "close") return;
    ElMessage.error(t("configurationManagement.deleteFailed", { msg: failure(error) || "" }));
  }
}
async function exportConfiguration(configuration: Summary, format: string) {
  exportingId.value = configuration.id;
  try {
    const count =
      (await configurationService.exportFile({ format, snapshot_id: configuration.id })) || configuration.command_count;
    ElMessage.success(t("configurationManagement.exportSuccess", { count }));
  } catch (error) {
    const message = failure(error);
    ElMessage.error(t("configurationManagement.exportFailed", { msg: message || "" }));
  } finally {
    exportingId.value = "";
  }
}
function openConfiguration(configuration: Summary) {
  router.push({
    name: "mml-query",
    query: { snapshotId: configuration.id },
  });
}
function formatDate(value: string) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale.value, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}
function shortId(value: string) {
  return value ? `ID · ${String(value).slice(0, 12)}` : "";
}
onActivated(() => {
  loadConfigurations();
});
onBeforeUnmount(() => {
  clearTimeout(importTimer);
});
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
