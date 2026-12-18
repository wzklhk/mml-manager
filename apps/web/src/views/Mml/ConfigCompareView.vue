<template>
  <main class="model-driven-page mml-ui">
    <div class="model-page-content">
      <section class="model-page-heading">
        <div>
          <h1>{{ $t("compare.title") }}</h1>
          <p>{{ $t("compare.desc") }}</p>
        </div>
      </section>

      <el-card v-loading="loadingSnapshots" shadow="never" class="model-card selector-card">
        <el-empty v-if="!loadingSnapshots && snapshots.length < 2" :description="$t('compare.not_enough_configs')" />
        <template v-else>
          <div class="selector-grid">
            <label class="selector-field">
              <span>{{ $t("compare.baseline") }}</span>
              <el-select
                v-model="baselineId"
                filterable
                clearable
                :fit-input-width="true"
                :placeholder="$t('compare.select_placeholder')"
                @change="clearResult"
              >
                <el-option
                  v-for="item in snapshots"
                  :key="item.id"
                  :label="snapshotLabel(item)"
                  :value="item.id"
                  :disabled="item.id === targetId"
                >
                  <span class="snapshot-option-label" :title="snapshotLabel(item)">{{ snapshotLabel(item) }}</span>
                </el-option>
              </el-select>
            </label>
            <label class="selector-field">
              <span>{{ $t("compare.target") }}</span>
              <el-select
                v-model="targetId"
                filterable
                clearable
                :fit-input-width="true"
                :placeholder="$t('compare.select_placeholder')"
                @change="clearResult"
              >
                <el-option
                  v-for="item in snapshots"
                  :key="item.id"
                  :label="snapshotLabel(item)"
                  :value="item.id"
                  :disabled="item.id === baselineId"
                >
                  <span class="snapshot-option-label" :title="snapshotLabel(item)">{{ snapshotLabel(item) }}</span>
                </el-option>
              </el-select>
            </label>
            <el-button type="primary" :loading="comparing" :disabled="!canCompare" @click="compare">
              {{ $t("compare.run") }}
            </el-button>
          </div>
        </template>
      </el-card>

      <el-card v-if="result" shadow="never" class="model-card result-card">
        <div class="summary-grid">
          <div v-for="status in statuses" :key="status" :class="['summary-item', status]">
            <strong>{{ result.summary[status] }}</strong>
            <span>{{ $t("compare." + status) }}</span>
          </div>
        </div>
        <el-collapse v-model="activeTables" class="compare-collapse">
          <el-collapse-item v-for="table in changedTables" :key="table.table_name" :name="table.table_name">
            <template #title>
              <strong>{{ table.table_name }}</strong>
              <el-tag type="success" size="small">+{{ table.summary.added }}</el-tag>
              <el-tag type="danger" size="small">-{{ table.summary.removed }}</el-tag>
              <el-tag type="warning" size="small">~{{ table.summary.modified }}</el-tag>
            </template>
            <el-alert v-if="table.warning" :title="table.warning" type="warning" :closable="false" show-icon />
            <div v-else class="key-hint">{{ $t("compare.key_field") }}: {{ table.key_fields.join(", ") }}</div>
            <div class="diff-table">
              <el-table :data="table.diffs" border stripe max-height="420">
                <el-table-column :label="$t('compare.status')" width="90">
                  <template #default="scope">
                    <el-tag :type="tagType(scope.row.status)" size="small">
                      {{ $t("compare." + scope.row.status) }}
                    </el-tag>
                  </template>
                </el-table-column>
                <el-table-column
                  prop="key"
                  :label="$t('compare.record')"
                  min-width="180"
                  class-name="compare-value-column"
                >
                  <template #default="scope">{{ displayKey(scope.row, table.key_fields) }}</template>
                </el-table-column>
                <el-table-column :label="$t('compare.details')" min-width="420" class-name="compare-value-column">
                  <template #default="scope">
                    <div v-if="scope.row.changes.length" class="change-list">
                      <div v-for="change in scope.row.changes" :key="change.field">
                        <code>{{ change.field }}</code
                        >: <del>{{ display(change.before) }}</del> →
                        <ins>{{ display(change.after) }}</ins>
                      </div>
                    </div>
                    <pre v-else>{{ displayRecord(scope.row.after || scope.row.before, true) }}</pre>
                  </template>
                </el-table-column>
              </el-table>
            </div>
          </el-collapse-item>
        </el-collapse>
        <el-empty v-if="changedTables.length === 0" :description="$t('compare.no_changes')" />
      </el-card>
    </div>
  </main>
</template>

<script setup lang="ts">
import { ref, computed, onActivated } from "vue";
import { ElMessage } from "element-plus";
import { type Values } from "@mml/core/types";
import { type Summary, type Response, failure } from "../../ui";
import { useI18n } from "vue-i18n";
const { t } = useI18n();

import { configurationService, comparisonService } from "../../services";
import { formatMmlDisplayValue, formatMmlValue } from "@mml/core/mmlValue";

const snapshots = ref<Summary[]>([]);
const baselineId = ref("");
const targetId = ref("");
const loadingSnapshots = ref(false);
const comparing = ref(false);
const result = ref<Response<"compare"> | null>(null);
const activeTables = ref<string[]>([]);
const statuses = ref(["added", "removed", "modified", "unchanged"] as const);
const canCompare = computed(() => {
  return baselineId.value && targetId.value && baselineId.value !== targetId.value;
});
const changedTables = computed(() => {
  return result.value ? result.value.tables.filter((table) => table.diffs.length > 0) : [];
});
async function loadSnapshots() {
  loadingSnapshots.value = true;
  try {
    const response = await configurationService.listSnapshots();
    snapshots.value = response.snapshots || [];
    if (!snapshots.value.some((s) => s.id === baselineId.value)) baselineId.value = "";
    if (!snapshots.value.some((s) => s.id === targetId.value)) targetId.value = "";
    clearResult();
  } catch (error) {
    ElMessage.error(failure(error) || t("compare.load_failed"));
  } finally {
    loadingSnapshots.value = false;
  }
}
function snapshotLabel(item: Summary) {
  return item.name || item.network_element || "";
}
function clearResult() {
  result.value = null;
  activeTables.value = [];
}
function display(value: unknown) {
  return value === null || value === undefined || value === "" ? "∅" : String(formatMmlDisplayValue(value));
}
function displayRecord(values: Values, multiline = false) {
  const entries = Object.entries(values);
  if (!entries.some(([, value]) => Array.isArray(value))) {
    return JSON.stringify(values, null, multiline ? 2 : 0);
  }
  return entries.map(([field, value]) => field + "=" + formatMmlValue(value)).join(multiline ? ",\n" : ", ");
}
function displayKey(row: { before: Values | null; after: Values | null; key: string }, keyFields: string[]) {
  const values = row.after || row.before || {};
  if (!keyFields.length && Object.values(values).some(Array.isArray)) {
    return displayRecord(values);
  }
  if (keyFields.some((field) => Array.isArray(values[field]))) {
    return keyFields.map((field) => `${field}=${formatMmlDisplayValue(values[field])}`).join(" | ");
  }
  return row.key;
}
function tagType(status: string) {
  return { added: "success", removed: "danger", modified: "warning" }[status] || "info";
}
async function compare() {
  if (!canCompare.value) return;
  comparing.value = true;
  try {
    const response = await comparisonService.compare({
      baseline_id: baselineId.value,
      target_id: targetId.value,
    });
    result.value = response;
    activeTables.value = changedTables.value.slice(0, 1).map((table) => table.table_name);
  } catch (error) {
    ElMessage.error(failure(error) || t("compare.failed"));
  } finally {
    comparing.value = false;
  }
}
onActivated(() => {
  loadSnapshots();
});
</script>

<style scoped>
.selector-card,
.result-card {
  width: 100%;
}
.selector-card :deep(.el-card__body),
.result-card :deep(.el-card__body) {
  padding: 16px;
}
.selector-grid {
  display: grid;
  grid-template-columns: minmax(220px, 1fr) minmax(220px, 1fr) auto;
  align-items: end;
  gap: 16px;
}
.selector-field {
  display: grid;
  gap: 8px;
  min-width: 0;
  color: var(--text-primary);
  font-weight: 600;
}
.selector-field .el-select {
  width: 100%;
}
.snapshot-option-label {
  display: block;
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.result-card {
  margin-top: 20px;
}
.summary-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  margin-bottom: 18px;
}
.summary-item {
  padding: 12px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-tertiary);
  text-align: center;
}
.summary-item strong,
.summary-item span {
  display: block;
}
.summary-item strong {
  font-size: 24px;
}
.summary-item span {
  font-size: 12px;
  color: var(--text-muted);
}
.added strong {
  color: #67c23a;
}
.removed strong {
  color: #f56c6c;
}
.modified strong {
  color: #e6a23c;
}
.unchanged strong {
  color: #909399;
}
.compare-collapse {
  display: grid;
  gap: 12px;
  border: 0;
}
.compare-collapse :deep(.el-collapse-item) {
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-card);
}
.compare-collapse :deep(.el-collapse-item__header) {
  min-height: 56px;
  height: auto;
  padding: 10px 16px;
  border-bottom: 0;
  background: var(--bg-card);
}
.compare-collapse :deep(.el-collapse-item.is-active .el-collapse-item__header) {
  border-bottom: 1px solid var(--border-color);
}
.compare-collapse :deep(.el-collapse-item__wrap) {
  border-bottom: 0;
  background: var(--bg-card);
}
.compare-collapse :deep(.el-collapse-item__content) {
  padding: 16px;
}
.compare-collapse .el-tag {
  margin-left: 8px;
}
.key-hint {
  margin: 0 0 10px;
  color: var(--text-muted);
  font-size: 12px;
}
.diff-table {
  overflow: hidden;
  border-radius: 8px;
}
.compare-collapse .el-alert {
  margin-bottom: 12px;
  border-radius: 8px;
}
.change-list {
  line-height: 1.8;
}
.diff-table :deep(td.compare-value-column .cell) {
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--text-primary);
}
.diff-table code,
.diff-table pre {
  font: inherit;
  color: inherit;
}
.change-list del {
  color: #f56c6c;
}
.change-list ins {
  color: #67c23a;
  text-decoration: none;
}
pre {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
}
@media (max-width: 800px) {
  .selector-grid {
    grid-template-columns: 1fr;
    align-items: stretch;
  }
  .summary-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}
</style>
