<template>
  <el-config-provider :locale="elementLocale">
    <RouterView v-slot="{ Component }">
      <KeepAlive :key="project?.state.generation"><component :is="Component" /></KeepAlive>
    </RouterView>
  </el-config-provider>
</template>

<script setup>
import { workspaceService as project } from "./services";
import { ElMessage } from "element-plus";
import { preference } from "./utils/preferences";
import { computed, provide, readonly, ref, watchEffect } from "vue";
import { useRoute } from "vue-router";
import { useI18n } from "vue-i18n";
import zhCn from "element-plus/dist/locale/zh-cn.mjs";
import en from "element-plus/dist/locale/en.mjs";
import { applyTheme, themes } from "./appearance/themes";

const { locale, t } = useI18n();
const route = useRoute();
if (project)
  watchEffect(() => {
    if (project.state.fallback || project.state.failed)
      ElMessage.error({
        message: t(
          project.state.server
            ? "project.serverFailed"
            : project.state.failed
              ? "project.failed"
              : "project.unavailable",
        ),
        duration: 0,
        showClose: true,
      });
  });
watchEffect(() => {
  document.title = t(route.meta.title || "workspace.home") + " · mml-manager";
  document.documentElement.lang = locale.value === "zh" ? "zh-CN" : "en";
});
const elementLocale = computed(() => (locale.value === "zh" ? zhCn : en));
const currentTheme = ref(document.documentElement.dataset.theme || "light");
let themeSwitchFrame;

function setTheme(themeId) {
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

function setLang(nextLocale) {
  if (!Object.hasOwn({ zh: true, en: true }, nextLocale)) return;
  locale.value = nextLocale;
  preference("locale", nextLocale);
}

provide("appearance", { currentTheme: readonly(currentTheme), themes, setTheme, setLang });
</script>
