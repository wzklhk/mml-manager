<template>
  <el-config-provider :locale="elementLocale">
    <RouterView v-slot="{ Component }">
      <KeepAlive :key="project?.state.generation"><component :is="Component" /></KeepAlive>
    </RouterView>
  </el-config-provider>
</template>

<script setup lang="ts">
import { workspaceService as project } from "./services";
import { ElMessage } from "element-plus";
import { preference } from "./utils/preferences";
import { computed, provide, readonly, ref, watchEffect } from "vue";
import { useRoute } from "vue-router";
import { useI18n } from "vue-i18n";
import zhCn from "element-plus/es/locale/lang/zh-cn";
import en from "element-plus/es/locale/lang/en";
import { applyTheme, themes } from "./appearance/themes";

const { locale, t } = useI18n();
const route = useRoute();
if (project)
  watchEffect(() => {
    if (project.state.fallback || project.state.failed)
      ElMessage.error({
        message: t(project.state.failed ? "project.failed" : "project.unavailable"),
        duration: 0,
        showClose: true,
      });
  });
watchEffect(() => {
  document.title = t(String(route.meta.title || "workspace.home")) + " · mml-manager";
  document.documentElement.lang = locale.value === "zh" ? "zh-CN" : "en";
});
const elementLocale = computed(() => (locale.value === "zh" ? zhCn : en));
const currentTheme = ref(document.documentElement.dataset.theme || "light");
let themeSwitchFrame = 0;

function setTheme(themeId: string) {
  if (themeId === currentTheme.value) return;

  const root = document.documentElement;

  window.cancelAnimationFrame(themeSwitchFrame);
  root.classList.add("theme-switching");
  if (!applyTheme(themeId)) {
    root.classList.remove("theme-switching");
    return;
  }
  currentTheme.value = themeId;
  preference("theme", themeId);

  // Keep transitions disabled until the new theme has been painted once.
  themeSwitchFrame = window.requestAnimationFrame(() => {
    themeSwitchFrame = window.requestAnimationFrame(() => {
      root.classList.remove("theme-switching");
    });
  });
}

function setLang(nextLocale: "zh" | "en") {
  if (!Object.hasOwn({ zh: true, en: true }, nextLocale)) return;
  locale.value = nextLocale;
  preference("locale", nextLocale);
}

provide("appearance", { currentTheme: readonly(currentTheme), themes, setTheme, setLang });
</script>
