<template>
  <header class="global-header">
    <div class="global-header-inner">
      <RouterLink to="/" class="workspace-brand" aria-label="mml-manager">
        <img class="brand-logo" src="../../assets/logo.svg" alt="" />
        <span
          >mml-manager <small>{{ build }}</small></span
        >
      </RouterLink>

      <ModuleSwitcher />

      <nav class="header-nav" :aria-label="$t('workspace.functions')">
        <RouterLink to="/" class="header-nav-link">{{ $t("workspace.home") }}</RouterLink>
        <span v-if="currentModule" class="header-nav-link current-module" aria-current="page">{{ currentName }}</span>
      </nav>

      <div class="global-header-end">
        <WorkspaceMenu />
        <el-dropdown trigger="hover" @command="setLang">
          <button
            type="button"
            class="header-icon-btn lang-btn"
            :title="$t('header.language')"
            :aria-label="$t('header.language')"
            aria-haspopup="menu"
          >
            <span class="header-emoji" aria-hidden="true">🌐</span>
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="zh" :disabled="$i18n.locale === 'zh'">中文</el-dropdown-item>
              <el-dropdown-item command="en" :disabled="$i18n.locale === 'en'">English</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>

        <el-dropdown trigger="hover" @command="setTheme">
          <button
            type="button"
            class="header-icon-btn"
            :title="$t('header.theme')"
            :aria-label="$t('header.theme')"
            aria-haspopup="menu"
          >
            <span class="header-emoji" aria-hidden="true">👕</span>
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item
                v-for="theme in themes"
                :key="theme.id"
                :command="theme.id"
                :class="{ 'theme-option-selected': theme.id === currentTheme }"
              >
                <span class="theme-option-icon" aria-hidden="true">{{ theme.icon }}</span>
                <span>{{ $t(theme.labelKey) }}</span>
                <span v-if="theme.id === currentTheme" class="theme-option-check" aria-hidden="true">✓</span>
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </div>
  </header>
</template>

<script setup lang="ts">
import WorkspaceMenu from "./WorkspaceMenu.vue";
import { development } from "../../environment";
const build = "v" + __VERSION__ + (development ? " [DEV]" : "");
import { useI18n } from "vue-i18n";
const { t } = useI18n();
import { computed, inject } from "vue";
import { useRoute } from "vue-router";
import { getModule } from "../../modules/registry";
import ModuleSwitcher from "./ModuleSwitcher.vue";
const { currentTheme, themes, setTheme, setLang } = inject<{
  currentTheme: import("vue").Ref<string>;
  themes: typeof import("../../appearance/themes").themes;
  setTheme: (theme: string) => void;
  setLang: (lang: string) => void;
}>("appearance")!;
const route = useRoute();
const currentModule = computed(() => getModule(route.meta.moduleId));
const currentName = computed(() => t(currentModule.value?.name || "workspace.home"));
</script>

<style scoped>
.header-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--header-text-muted);
  cursor: pointer;
  transition:
    color 0.2s,
    background 0.2s;
  text-decoration: none;
}
.header-icon-btn:hover {
  color: var(--header-text-active);
  background: var(--header-btn-bg-hover);
}
.lang-btn,
.header-emoji {
  font-size: 18px;
}
.header-emoji {
  line-height: 1;
}
.theme-option-icon {
  width: 24px;
  font-size: 16px;
}
.theme-option-check {
  margin-left: auto;
  padding-left: 20px;
  color: var(--el-color-primary);
  font-weight: 700;
}
:global(.theme-option-selected) {
  color: var(--el-color-primary);
  font-weight: 600;
}
.github-mark {
  display: block;
  overflow: visible;
}
</style>
