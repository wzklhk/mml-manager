<template>
  <main class="model-driven-page model-driven-ui">
    <div class="model-page-content">
      <section class="model-page-heading">
        <div>
          <h1>{{ $t("businessAnalysis.title") }}</h1>
          <p>{{ $t("businessAnalysis.description") }}</p>
        </div>
        <el-tag effect="plain" type="success">MODEL DRIVEN</el-tag>
      </section>

      <el-card shadow="never" class="model-card analysis-input-card" v-loading="loadingSources">
        <div class="analysis-form-grid">
          <label class="form-field">
            <span>{{ $t("businessAnalysis.selectModel") }}</span>
            <el-select
              v-model="modelId"
              filterable
              :placeholder="$t('businessAnalysis.modelPlaceholder')"
              @change="clearResult"
            >
              <el-option
                v-for="model in activeModels"
                :key="model.id"
                :label="`${model.model_name} · ${model.model_version}`"
                :value="model.id"
              >
                <div class="model-option">
                  <span>{{ model.model_name }}</span>
                  <small>{{ model.vendor }} · {{ model.product }} · {{ model.model_version }}</small>
                </div>
              </el-option>
            </el-select>
          </label>
          <div v-if="!loadingSources && !activeModels.length" class="inline-warning">
            {{ $t("businessAnalysis.noActiveModels") }}
            <RouterLink to="/mml/models">{{ $t("businessAnalysis.manageModels") }}</RouterLink>
          </div>
        </div>

        <div class="source-heading">
          <span>{{ $t("businessAnalysis.configSource") }}</span>
          <el-radio-group v-model="sourceMode" size="small" @change="clearResult">
            <el-radio-button value="paste">{{ $t("businessAnalysis.pasteMml") }}</el-radio-button>
            <el-radio-button value="upload">{{ $t("businessAnalysis.uploadFile") }}</el-radio-button>
            <el-radio-button value="snapshot">{{ $t("businessAnalysis.existingConfig") }}</el-radio-button>
          </el-radio-group>
        </div>

        <el-input
          v-if="sourceMode === 'paste'"
          v-model="configSource"
          type="textarea"
          :rows="10"
          resize="vertical"
          :placeholder="$t('businessAnalysis.mmlPlaceholder')"
          class="mml-editor"
          @input="clearResult"
        />

        <el-upload
          v-else-if="sourceMode === 'upload'"
          drag
          accept=".mml,.txt"
          :auto-upload="false"
          :limit="1"
          :on-change="readConfigFile"
          :on-remove="removeConfigFile"
          class="config-upload"
        >
          <div class="upload-symbol" aria-hidden="true">⇧</div>
          <div class="el-upload__text">{{ $t("businessAnalysis.dropConfig") }}</div>
          <template #tip
            ><div class="el-upload__tip">{{ $t("businessAnalysis.configFileHint") }}</div></template
          >
        </el-upload>

        <label v-else class="form-field snapshot-field">
          <span>{{ $t("businessAnalysis.existingConfig") }}</span>
          <el-select
            v-model="snapshotId"
            filterable
            :placeholder="$t('businessAnalysis.snapshotPlaceholder')"
            @change="clearResult"
          >
            <el-option v-for="snapshot in snapshots" :key="snapshot.id" :label="snapshot.name" :value="snapshot.id">
              <div class="model-option">
                <span>{{ snapshot.name }}</span>
                <small>{{ $t("businessAnalysis.commandCount", { count: snapshot.command_count }) }}</small>
              </div>
            </el-option>
          </el-select>
        </label>

        <div class="analysis-actions">
          <span>{{ $t("businessAnalysis.runtimeHint") }}</span>
          <el-button type="primary" size="large" :loading="analyzing" :disabled="!canAnalyze" @click="runAnalysis">
            {{ $t("businessAnalysis.run") }}
          </el-button>
        </div>
      </el-card>

      <template v-if="result">
        <div class="metric-grid analysis-metrics">
          <div class="metric-card success">
            <span>{{ $t("businessAnalysis.matchedBusinesses") }}</span>
            <strong>{{ matchedBusinessCount }}</strong>
          </div>
          <div class="metric-card">
            <span>{{ $t("businessAnalysis.entityCount") }}</span
            ><strong>{{ result.entities.length }}</strong>
          </div>
          <div class="metric-card">
            <span>{{ $t("businessAnalysis.relationCount") }}</span
            ><strong>{{ result.relations.length }}</strong>
          </div>
          <div class="metric-card" :class="{ warning: result.warnings.length }">
            <span>{{ $t("businessAnalysis.warningCount") }}</span
            ><strong>{{ result.warnings.length }}</strong>
          </div>
        </div>

        <section class="result-section">
          <div class="section-heading">
            <div>
              <h2>{{ $t("businessAnalysis.businesses") }}</h2>
              <p>{{ $t("businessAnalysis.businessesHint") }}</p>
            </div>
          </div>
          <div v-if="result.businesses.length" class="business-grid">
            <el-card
              v-for="business in result.businesses"
              :key="business.business_id"
              shadow="never"
              class="business-card"
            >
              <div class="business-card-heading">
                <div>
                  <h3>{{ business.business_name }}</h3>
                  <code>{{ business.business_id }}</code>
                </div>
                <el-tag :type="businessTagType(business.status)" effect="dark">
                  {{ businessStatusLabel(business.status) }}
                </el-tag>
              </div>
              <div class="completeness-row">
                <span>{{ $t("businessAnalysis.completeness") }}</span
                ><strong>{{ business.completeness }}%</strong>
              </div>
              <el-progress
                :percentage="business.completeness"
                :status="
                  business.status === 'MATCHED' ? 'success' : business.status === 'PARTIAL' ? 'warning' : 'exception'
                "
                :show-text="false"
              />
              <div class="rule-counts">
                <span
                  >{{ $t("businessAnalysis.requiredRules") }}
                  <strong>{{ business.matched_required_count }}/{{ business.required_rule_count }}</strong></span
                >
                <span
                  >{{ $t("businessAnalysis.optionalRules") }}
                  <strong>{{ business.matched_optional_count }}/{{ business.optional_rule_count }}</strong></span
                >
              </div>
              <div v-if="business.missing_rules.length" class="missing-rules">
                <span>{{ $t("businessAnalysis.missingRules") }}</span>
                <el-tag v-for="rule in business.missing_rules" :key="rule" type="danger" effect="plain" size="small">{{
                  rule
                }}</el-tag>
              </div>
              <el-collapse v-if="business.evidence.length" class="evidence-collapse">
                <el-collapse-item :title="$t('businessAnalysis.evidence')" name="evidence">
                  <pre>{{ JSON.stringify(business.evidence, null, 2) }}</pre>
                </el-collapse-item>
              </el-collapse>
            </el-card>
          </div>
          <el-empty v-else :description="$t('businessAnalysis.noBusinessRules')" />
        </section>

        <el-card shadow="never" class="model-card graph-card">
          <el-tabs v-model="resultTab">
            <el-tab-pane :label="$t('businessAnalysis.relationView')" name="relations">
              <div v-if="result.relations.length" class="relation-list">
                <div
                  v-for="(relation, index) in result.relations"
                  :key="`${relation.relation_id}-${index}`"
                  class="relation-row"
                >
                  <code>{{ relation.source_entity }}:{{ relation.source_key }}</code>
                  <span class="relation-arrow">── {{ relation.relation_type }} →</span>
                  <code>{{ relation.target_entity }}:{{ relation.target_key }}</code>
                  <el-tag size="small" effect="plain">{{ relation.cardinality }}</el-tag>
                </div>
              </div>
              <el-empty v-else :description="$t('businessAnalysis.noRelations')" />
            </el-tab-pane>
            <el-tab-pane :label="$t('businessAnalysis.entities')" name="entities">
              <el-table :data="result.entities" stripe>
                <el-table-column prop="entity_type" :label="$t('businessAnalysis.entityType')" width="180" />
                <el-table-column prop="entity_key" :label="$t('businessAnalysis.entityKey')" width="190" />
                <el-table-column prop="operation" :label="$t('businessAnalysis.operation')" width="110" />
                <el-table-column :label="$t('businessAnalysis.attributes')" min-width="360">
                  <template #default="scope">
                    <pre class="inline-json">{{ JSON.stringify(scope.row.attributes, null, 2) }}</pre>
                  </template>
                </el-table-column>
              </el-table>
            </el-tab-pane>
          </el-tabs>
        </el-card>

        <el-card v-if="result.warnings.length" shadow="never" class="model-card warnings-card">
          <template #header
            ><strong>{{ $t("businessAnalysis.warnings") }}</strong></template
          >
          <ul>
            <li v-for="(warning, index) in result.warnings" :key="index">{{ warning }}</li>
          </ul>
        </el-card>
      </template>
    </div>
  </main>
</template>

<script>
import { RouterLink } from "vue-router";
import { configurationService, modelService, analysisService } from "../../services";

export default {
  name: "BusinessAnalysisView",
  components: { RouterLink },
  data: () => ({
    models: [],
    snapshots: [],
    modelId: "",
    sourceMode: "paste",
    configSource: "",
    snapshotId: "",
    loadingSources: false,
    analyzing: false,
    result: null,
    resultTab: "relations",
  }),
  computed: {
    activeModels() {
      return this.models.filter((model) => model.status === "ACTIVE");
    },
    canAnalyze() {
      if (!this.modelId) return false;
      return this.sourceMode === "snapshot" ? Boolean(this.snapshotId) : Boolean(this.configSource.trim());
    },
    matchedBusinessCount() {
      return this.result?.businesses.filter((business) => business.matched).length || 0;
    },
  },
  activated() {
    this.loadSources();
  },
  methods: {
    async loadSources() {
      this.loadingSources = true;
      try {
        const [models, snapshots] = await Promise.all([
          modelService.listModels(),
          configurationService.listSnapshots(),
        ]);
        this.models = models.models || [];
        this.snapshots = snapshots.snapshots || [];
        if (!this.snapshots.some((s) => s.id === this.snapshotId)) this.snapshotId = "";
        if (!this.activeModels.some((m) => m.id === this.modelId)) this.modelId = "";
        this.clearResult();
        if (this.activeModels.length === 1) this.modelId = this.activeModels[0].id;
      } catch (error) {
        this.$message.error(error.message || this.$t("businessAnalysis.loadFailed"));
      } finally {
        this.loadingSources = false;
      }
    },
    clearResult() {
      this.result = null;
    },
    async readConfigFile(uploadFile) {
      try {
        this.configSource = await analysisService.readFile(uploadFile.raw);
        this.clearResult();
      } catch {
        this.$message.error(this.$t("businessAnalysis.readFileFailed"));
      }
    },
    removeConfigFile() {
      this.configSource = "";
      this.clearResult();
    },
    async runAnalysis() {
      this.analyzing = true;
      this.result = null;
      try {
        const payload = { model_id: this.modelId, config_type: "mml" };
        if (this.sourceMode === "snapshot") payload.snapshot_id = this.snapshotId;
        else payload.config_source = this.configSource;
        const response = await analysisService.analyze(payload);
        this.result = response;
        this.resultTab = "relations";
      } catch (error) {
        this.$message.error(error.message || this.$t("businessAnalysis.analysisFailed"));
      } finally {
        this.analyzing = false;
      }
    },
    businessTagType(status) {
      return { MATCHED: "success", PARTIAL: "warning", NOT_MATCHED: "info" }[status] || "info";
    },
    businessStatusLabel(status) {
      return this.$t(`businessAnalysis.status${status}`);
    },
  },
};
</script>
