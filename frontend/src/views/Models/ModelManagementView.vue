<template>
  <main class="model-driven-page model-driven-ui">
    <div class="model-page-content">
      <section class="model-page-heading">
        <div>
          <h1>{{ $t("modelManagement.title") }}</h1>
          <p>{{ $t("modelManagement.description") }}</p>
        </div>
        <el-button type="primary" @click="openImport">
          {{ $t("modelManagement.importModel") }}
        </el-button>
      </section>

      <div class="metric-grid model-metrics">
        <div class="metric-card">
          <span>{{ $t("modelManagement.total") }}</span
          ><strong>{{ models.length }}</strong>
        </div>
        <div class="metric-card success">
          <span>{{ $t("modelManagement.active") }}</span
          ><strong>{{ statusCount("ACTIVE") }}</strong>
        </div>
        <div class="metric-card neutral">
          <span>{{ $t("modelManagement.inactive") }}</span
          ><strong>{{ statusCount("INACTIVE") }}</strong>
        </div>
        <div class="metric-card warning">
          <span>{{ $t("modelManagement.vendorCount") }}</span
          ><strong>{{ vendorCount }}</strong>
        </div>
      </div>

      <el-card shadow="never" class="model-card table-card" v-loading="loading">
        <div class="table-toolbar">
          <el-input v-model="search" clearable :placeholder="$t('modelManagement.search')" class="model-search" />
          <el-button @click="loadModels">{{ $t("modelManagement.refresh") }}</el-button>
        </div>
        <el-table :data="filteredModels" stripe class="model-table">
          <el-table-column prop="model_name" :label="$t('modelManagement.modelName')" min-width="210">
            <template #default="scope">
              <button class="table-link" @click="openDetail(scope.row)">{{ scope.row.model_name }}</button>
              <small>{{ scope.row.model_id }}</small>
            </template>
          </el-table-column>
          <el-table-column prop="vendor" :label="$t('modelManagement.vendor')" width="110" />
          <el-table-column prop="ne_type" :label="$t('modelManagement.neType')" width="110" />
          <el-table-column prop="product" :label="$t('modelManagement.product')" min-width="150" />
          <el-table-column :label="$t('modelManagement.softwareVersion')" min-width="150">
            <template #default="scope">{{ versionRange(scope.row) }}</template>
          </el-table-column>
          <el-table-column prop="model_version" :label="$t('modelManagement.modelVersion')" width="110" />
          <el-table-column :label="$t('modelManagement.status')" width="80" align="center">
            <template #default="scope">
              <el-tooltip :content="statusLabel(scope.row.status)" placement="top">
                <el-switch
                  :model-value="scope.row.status === 'ACTIVE'"
                  :loading="switchingId === scope.row.id"
                  :aria-label="statusLabel(scope.row.status)"
                  @change="toggleModel(scope.row, $event)"
                />
              </el-tooltip>
            </template>
          </el-table-column>
          <el-table-column :label="$t('modelManagement.updatedAt')" width="175">
            <template #default="scope">{{ formatDate(scope.row.updated_at) }}</template>
          </el-table-column>
          <el-table-column :label="$t('modelManagement.actions')" fixed="right" width="175">
            <template #default="scope">
              <div class="action-row">
                <el-button size="small" @click="openDetail(scope.row)">{{ $t("modelManagement.view") }}</el-button>
                <el-button size="small" @click="validateModel(scope.row)">
                  {{ $t("modelManagement.validate") }}
                </el-button>
                <el-button
                  size="small"
                  type="danger"
                  plain
                  :disabled="scope.row.status === 'ACTIVE'"
                  @click="deleteModel(scope.row)"
                >
                  {{ $t("modelManagement.delete") }}
                </el-button>
              </div>
            </template>
          </el-table-column>
          <template #empty>
            <el-empty :description="$t('modelManagement.empty')">
              <el-button type="primary" @click="openImport">
                {{ $t("modelManagement.importModel") }}
              </el-button>
            </el-empty>
          </template>
        </el-table>
      </el-card>
    </div>

    <el-dialog
      v-model="importVisible"
      :title="$t('modelManagement.importTitle')"
      width="min(760px, 92vw)"
      destroy-on-close
    >
      <div class="template-download-panel">
        <div>
          <strong>{{ $t("modelManagement.downloadTemplate") }}</strong>
          <p>{{ $t("modelManagement.downloadTemplateHint") }}</p>
        </div>
        <div class="template-actions">
          <el-button :loading="downloadingTemplate === 'xlsx'" @click="downloadTemplate('xlsx')">
            {{ $t("modelManagement.downloadExcel") }}
          </el-button>
          <el-button :loading="downloadingTemplate === 'json'" @click="downloadTemplate('json')">
            {{ $t("modelManagement.downloadJson") }}
          </el-button>
        </div>
      </div>

      <el-upload
        drag
        accept=".xlsx,.json"
        :show-file-list="false"
        :http-request="uploadModel"
        :disabled="uploading"
        class="model-import-upload"
      >
        <div class="upload-symbol" aria-hidden="true">⇧</div>
        <div class="el-upload__text">{{ $t("modelManagement.dropFile") }}</div>
        <template #tip
          ><div class="el-upload__tip">{{ $t("modelManagement.fileHint") }}</div></template
        >
      </el-upload>
      <el-progress v-if="uploading" :percentage="65" :indeterminate="true" :duration="2" />

      <el-alert
        v-if="importedModel"
        type="success"
        show-icon
        :closable="false"
        class="import-dialog-result"
        :title="$t('modelManagement.importSuccess')"
      >
        <template #default>{{ importedModel.model_name }} · {{ importedModel.model_version }}</template>
      </el-alert>

      <div v-if="importErrors.length" class="import-dialog-result">
        <div class="card-title-row import-error-title">
          <strong>{{ $t("modelManagement.validationErrors") }}</strong>
          <el-tag type="danger">{{ importErrors.length }}</el-tag>
        </div>
        <el-table :data="importErrors" border max-height="300">
          <el-table-column prop="sheet" :label="$t('modelManagement.sheet')" width="120" />
          <el-table-column prop="row" :label="$t('modelManagement.row')" width="70" />
          <el-table-column prop="column" :label="$t('modelManagement.column')" width="130" />
          <el-table-column prop="message" :label="$t('modelManagement.message')" min-width="220" />
        </el-table>
      </div>
    </el-dialog>

    <el-drawer v-model="detailVisible" :title="detail?.model_name || ''" size="72%" destroy-on-close>
      <div v-if="detail" class="model-detail">
        <div class="detail-heading">
          <div>
            <code>{{ detail.model_id }}@{{ detail.model_version }}</code>
            <p>{{ detail.description || "—" }}</p>
          </div>
          <el-tag :type="statusType(detail.status)" effect="plain">{{ statusLabel(detail.status) }}</el-tag>
        </div>
        <el-tabs v-model="detailTab">
          <el-tab-pane :label="$t('modelManagement.basicInfo')" name="info">
            <el-descriptions :column="2" border>
              <el-descriptions-item :label="$t('modelManagement.vendor')">{{ detail.vendor }}</el-descriptions-item>
              <el-descriptions-item :label="$t('modelManagement.neType')">{{ detail.ne_type }}</el-descriptions-item>
              <el-descriptions-item :label="$t('modelManagement.product')">{{ detail.product }}</el-descriptions-item>
              <el-descriptions-item :label="$t('modelManagement.softwareVersion')">{{
                versionRange(detail)
              }}</el-descriptions-item>
              <el-descriptions-item :label="$t('modelManagement.modelVersion')">{{
                detail.model_version
              }}</el-descriptions-item>
              <el-descriptions-item :label="$t('modelManagement.updatedAt')">{{
                formatDate(detail.updated_at)
              }}</el-descriptions-item>
            </el-descriptions>
          </el-tab-pane>
          <el-tab-pane :label="$t('modelManagement.entities')" name="entities">
            <definition-table :rows="modelContent.entities" />
          </el-tab-pane>
          <el-tab-pane :label="$t('modelManagement.attributes')" name="attributes">
            <definition-table :rows="modelContent.attributes" />
          </el-tab-pane>
          <el-tab-pane :label="$t('modelManagement.relations')" name="relations">
            <definition-table :rows="modelContent.relations" />
          </el-tab-pane>
          <el-tab-pane :label="$t('modelManagement.commandMappings')" name="commands">
            <definition-table :rows="modelContent.command_mappings" />
          </el-tab-pane>
          <el-tab-pane :label="$t('modelManagement.enums')" name="enums">
            <definition-table :rows="modelContent.enums" />
          </el-tab-pane>
          <el-tab-pane :label="$t('modelManagement.businessRules')" name="rules">
            <definition-table :rows="modelContent.business_rules" />
          </el-tab-pane>
          <el-tab-pane :label="$t('modelManagement.rawJson')" name="json">
            <pre class="json-view">{{ JSON.stringify(modelContent, null, 2) }}</pre>
          </el-tab-pane>
        </el-tabs>
      </div>
    </el-drawer>

    <el-dialog v-model="validationVisible" :title="$t('modelManagement.validationResult')" width="680px">
      <el-result
        v-if="validationResult?.valid"
        icon="success"
        :title="$t('modelManagement.validationPassed')"
        :sub-title="$t('modelManagement.validationPassedHint')"
      />
      <el-table v-else :data="validationResult?.errors || []" border max-height="380">
        <el-table-column prop="sheet" :label="$t('modelManagement.sheet')" width="130" />
        <el-table-column prop="column" :label="$t('modelManagement.column')" width="140" />
        <el-table-column prop="message" :label="$t('modelManagement.message')" />
      </el-table>
    </el-dialog>
  </main>
</template>

<script>
import { h } from "vue";
import apiClient from "../../api/client";

const DefinitionTable = {
  props: { rows: { type: Array, default: () => [] } },
  render() {
    const columns = [...new Set(this.rows.flatMap((row) => Object.keys(row)))];
    if (!this.rows.length) return h("div", { class: "empty-definition" }, "—");
    return h(
      "div",
      { class: "definition-table-wrap" },
      h("table", { class: "definition-table" }, [
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            columns.map((column) => h("th", {}, column)),
          ),
        ),
        h(
          "tbody",
          {},
          this.rows.map((row) =>
            h(
              "tr",
              {},
              columns.map((column) =>
                h("td", {}, typeof row[column] === "object" ? JSON.stringify(row[column]) : String(row[column] ?? "")),
              ),
            ),
          ),
        ),
      ]),
    );
  },
};

export default {
  name: "ModelManagementView",
  components: { DefinitionTable },
  data: () => ({
    models: [],
    loading: false,
    search: "",
    detail: null,
    detailVisible: false,
    detailTab: "info",
    validationVisible: false,
    validationResult: null,
    switchingId: "",
    importVisible: false,
    uploading: false,
    importedModel: null,
    importErrors: [],
    downloadingTemplate: "",
  }),
  computed: {
    filteredModels() {
      const needle = this.search.trim().toLowerCase();
      if (!needle) return this.models;
      return this.models.filter((model) =>
        [model.model_name, model.model_id, model.vendor, model.product, model.ne_type].some((value) =>
          String(value || "")
            .toLowerCase()
            .includes(needle),
        ),
      );
    },
    modelContent() {
      return this.detail?.model || {};
    },
    vendorCount() {
      return new Set(this.models.map((model) => model.vendor)).size;
    },
  },
  mounted() {
    this.loadModels();
  },
  methods: {
    async loadModels() {
      this.loading = true;
      try {
        const response = await apiClient.get("/api/models");
        this.models = response.data.models || [];
      } catch (error) {
        this.$message.error(error.response?.data?.error || this.$t("modelManagement.loadFailed"));
      } finally {
        this.loading = false;
      }
    },
    openImport() {
      this.importedModel = null;
      this.importErrors = [];
      this.importVisible = true;
    },
    async uploadModel(options) {
      this.uploading = true;
      this.importedModel = null;
      this.importErrors = [];
      const form = new FormData();
      form.append("file", options.file);
      try {
        const response = await apiClient.post("/api/models/import", form);
        this.importedModel = response.data;
        this.$message.success(this.$t("modelManagement.importSuccess"));
        options.onSuccess(response.data);
        await this.loadModels();
      } catch (error) {
        this.importErrors = error.response?.data?.errors || [];
        this.$message.error(error.response?.data?.error || this.$t("modelManagement.importFailed"));
        options.onError(error);
      } finally {
        this.uploading = false;
      }
    },
    async downloadTemplate(format) {
      this.downloadingTemplate = format;
      try {
        const response = await apiClient.get("/api/models/template", {
          params: { format },
          responseType: "blob",
        });
        const blobUrl = URL.createObjectURL(response.data);
        const link = document.createElement("a");
        link.href = blobUrl;
        link.download = `mml_model_template.${format}`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(blobUrl);
      } catch (error) {
        this.$message.error(error.response?.data?.error || this.$t("modelManagement.templateDownloadFailed"));
      } finally {
        this.downloadingTemplate = "";
      }
    },
    statusCount(status) {
      return this.models.filter((model) => model.status === status).length;
    },
    statusType(status) {
      return status === "ACTIVE" ? "success" : "info";
    },
    statusLabel(status) {
      return this.$t(`modelManagement.status${status}`);
    },
    versionRange(model) {
      if (!model.software_min && !model.software_max) return "—";
      return [model.software_min || "…", model.software_max || "…"].join(" – ");
    },
    formatDate(value) {
      return value ? new Date(value).toLocaleString(this.$i18n.locale) : "—";
    },
    async openDetail(model) {
      try {
        const response = await apiClient.get(`/api/models/${model.id}`);
        this.detail = response.data;
        this.detailTab = "info";
        this.detailVisible = true;
      } catch (error) {
        this.$message.error(error.response?.data?.error || this.$t("modelManagement.loadFailed"));
      }
    },
    async validateModel(model) {
      try {
        const response = await apiClient.post(`/api/models/${model.id}/validate`);
        this.validationResult = response.data;
        this.validationVisible = true;
        await this.loadModels();
      } catch (error) {
        this.$message.error(error.response?.data?.error || this.$t("modelManagement.actionFailed"));
      }
    },
    async toggleModel(model, active) {
      this.switchingId = model.id;
      try {
        await apiClient.post(`/api/models/${model.id}/status`, { active });
        this.$message.success(
          this.$t(active ? "modelManagement.activateSuccess" : "modelManagement.deactivateSuccess"),
        );
        await this.loadModels();
      } catch (error) {
        this.$message.error(error.response?.data?.error || this.$t("modelManagement.actionFailed"));
        await this.loadModels();
      } finally {
        this.switchingId = "";
      }
    },
    async deleteModel(model) {
      try {
        await this.$confirm(
          this.$t("modelManagement.deleteConfirm", { name: model.model_name }),
          this.$t("modelManagement.delete"),
          {
            type: "warning",
            confirmButtonText: this.$t("modelManagement.delete"),
            confirmButtonClass: "el-button--danger",
          },
        );
        await apiClient.delete(`/api/models/${model.id}`);
        this.$message.success(this.$t("modelManagement.deleteSuccess"));
        await this.loadModels();
      } catch (error) {
        if (error === "cancel" || error === "close") return;
        this.$message.error(error.response?.data?.error || this.$t("modelManagement.actionFailed"));
      }
    },
  },
};
</script>
