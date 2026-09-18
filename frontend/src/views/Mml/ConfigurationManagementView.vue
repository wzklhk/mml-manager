<template>
  <main class="configuration-management-page mml-ui">
    <div class="configuration-page-content">
      <section class="configuration-page-heading">
        <div>
          <h1>{{ $t("configurationManagement.title") }}</h1>
          <p>{{ $t("configurationManagement.description") }}</p>
        </div>
        <el-button :loading="loading" @click="loadConfigurations">
          {{ $t("configurationManagement.refresh") }}
        </el-button>
      </section>

      <div class="configuration-metrics">
        <div class="configuration-metric-card">
          <span>{{ $t("configurationManagement.total") }}</span>
          <strong>{{ configurations.length }}</strong>
        </div>
        <div class="configuration-metric-card">
          <span>{{ $t("configurationManagement.tableCount") }}</span>
          <strong>{{ totalTables }}</strong>
        </div>
        <div class="configuration-metric-card">
          <span>{{ $t("configurationManagement.commandCount") }}</span>
          <strong>{{ totalCommands }}</strong>
        </div>
        <div class="configuration-metric-card active-configuration-card">
          <span>{{ $t("configurationManagement.activeConfiguration") }}</span>
          <strong :title="activeConfigurationName">{{ activeConfigurationName }}</strong>
        </div>
      </div>

      <el-card shadow="never" class="configuration-list-card" v-loading="loading">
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
          <el-table-column prop="name" :label="$t('configurationManagement.name')" min-width="220">
            <template #default="scope">
              <button class="configuration-name-link" type="button" @click.stop="openConfiguration(scope.row)">
                {{ scope.row.name }}
              </button>
              <small>{{ shortId(scope.row.id) }}</small>
            </template>
          </el-table-column>
          <el-table-column
            prop="network_element"
            :label="$t('configurationManagement.networkElement')"
            min-width="170"
          />
          <el-table-column prop="table_count" :label="$t('configurationManagement.tables')" width="110" />
          <el-table-column prop="command_count" :label="$t('configurationManagement.commands')" width="120" />
          <el-table-column :label="$t('configurationManagement.importedAt')" width="190">
            <template #default="scope">{{ formatDate(scope.row.loaded_at) }}</template>
          </el-table-column>
          <el-table-column :label="$t('configurationManagement.status')" width="120">
            <template #default="scope">
              <el-tag v-if="scope.row.id === activeId" type="success" effect="plain">
                {{ $t("configurationManagement.active") }}
              </el-tag>
              <el-tag v-else type="info" effect="plain">
                {{ $t("configurationManagement.available") }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column :label="$t('configurationManagement.actions')" fixed="right" width="150">
            <template #default="scope">
              <el-button type="primary" plain size="small" @click.stop="openConfiguration(scope.row)">
                {{ $t("configurationManagement.openQuery") }}
              </el-button>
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
.configuration-management-page {
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: 28px;
  overflow: auto;
  background: var(--bg-secondary);
}

.configuration-page-content {
  width: 100%;
  max-width: 1320px;
  margin: 0 auto;
}

.configuration-page-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
  margin-bottom: 20px;
}

.configuration-page-heading h1 {
  margin: 0;
  color: var(--text-primary);
  font-size: 26px;
}

.configuration-page-heading p {
  max-width: 760px;
  margin: 8px 0 0;
  color: var(--text-muted);
  line-height: 1.6;
}

.configuration-metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
  margin-bottom: 18px;
}

.configuration-metric-card {
  display: grid;
  gap: 8px;
  min-width: 0;
  padding: 18px 20px;
  border: 1px solid var(--border-color);
  border-radius: 9px;
  background: var(--bg-card);
}

.configuration-metric-card span {
  color: var(--text-muted);
  font-size: 13px;
}

.configuration-metric-card strong {
  overflow: hidden;
  color: var(--text-primary);
  font-size: 24px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.active-configuration-card {
  border-color: rgba(65, 184, 131, 0.42);
}

.active-configuration-card strong {
  color: #3eaf7c;
  font-size: 18px;
}

.configuration-list-card {
  border-color: var(--border-color);
  border-radius: 9px;
  background: var(--bg-card);
}

.configuration-list-card :deep(.el-card__body) {
  padding: 16px;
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

.configuration-name-link + small {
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
  .configuration-management-page {
    padding: 18px 14px;
  }

  .configuration-page-heading,
  .configuration-toolbar {
    align-items: stretch;
    flex-direction: column;
  }

  .configuration-metrics {
    grid-template-columns: 1fr;
  }
}
</style>
