<template>
  <el-dropdown trigger="click" @command="run" :disabled="!!state.busy || working">
    <el-button
      class="project-menu"
      :loading="!!state.busy || working"
      :type="state.dirty ? 'warning' : 'default'"
      :title="state.name"
    >
      {{ t("project." + status) }} ▾
    </el-button>
    <template #dropdown>
      <el-dropdown-menu>
        <el-dropdown-item command="new">{{ t("project.new") }}</el-dropdown-item>
        <el-dropdown-item command="open">{{ t(state.indexed ? "project.restore" : "project.open") }}</el-dropdown-item>
        <el-dropdown-item v-if="state.server" command="managed">{{ t("project.managed") }}</el-dropdown-item>
        <el-dropdown-item v-else-if="folders" command="folder">{{ t("project.folder") }}</el-dropdown-item>
        <el-dropdown-item divided command="save">{{ t("project.save") }}</el-dropdown-item>
        <el-dropdown-item command="as">{{ t("project.as") }}</el-dropdown-item>
        <el-dropdown-item v-if="folders" command="write">{{ t("project.write") }}</el-dropdown-item>
        <el-dropdown-item command="export">{{ t("project.backup") }}</el-dropdown-item>
        <el-dropdown-item v-if="!state.server" divided command="mode">{{
          t(state.indexed ? "project.file" : "project.indexed")
        }}</el-dropdown-item>
        <el-dropdown-item command="close">{{ t("project.close") }}</el-dropdown-item>
        <el-dropdown-item v-for="(item, i) in state.recent" :key="item.projectId" :divided="i === 0" :command="item">
          {{ t("project.recent") }} · {{ item.name }} ({{ item.projectId.slice(0, 8) }})
        </el-dropdown-item>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
  <input ref="input" hidden type="file" accept=".mmlproj,.mmlpack" @change="load" />
</template>
<script setup>
import { ref, computed } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { ElMessage, ElMessageBox } from "element-plus";
import { workspaceService as project } from "../../services";
const { state } = project;
const { t } = useI18n();
const router = useRouter(),
  input = ref(),
  working = ref(false);
const folders = !state.server && !!window.showDirectoryPicker;
const status = computed(() =>
  state.busy || working.value
    ? "busy"
    : state.exported
      ? "exported"
      : state.dirty
        ? "dirty"
        : state.local && (state.server || state.indexed)
          ? "auto"
          : state.revision
            ? "written"
            : "title",
);
const confirm = (key) => ElMessageBox.confirm(t("project." + key), t("project.title"), { type: "warning" });
const prompt = async (message, pattern = /^[^\r\n]{1,128}$/) =>
  (
    await ElMessageBox.prompt(message, t("project.title"), {
      inputPattern: pattern,
      inputErrorMessage: t("project.invalid"),
    })
  ).value.trim();
const navigate = () => router.replace("/mml/configurations");
function report(e) {
  if (e?.name !== "AbortError" && e !== "cancel" && e !== "close")
    ElMessage.error(
      e?.name === "NotAllowedError" || e?.name === "SecurityError"
        ? t("project.denied")
        : e.message || t("project.failed"),
    );
}
async function attempt(open) {
  try {
    await open(false);
  } catch (e) {
    if (!e.message.startsWith("Conflict")) throw e;
    await confirm("conflict");
    await open(true);
  }
}
async function load(event) {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  working.value = true;
  try {
    await attempt((reload) => project.open(file, reload));
    await navigate();
  } catch (e) {
    report(e);
  } finally {
    working.value = false;
  }
}
async function choose(names) {
  const n = await prompt(names.map((name, i) => i + 1 + ". " + name).join(" / "), /^\d+$/);
  if (!names[Number(n) - 1]) throw Error(t("project.invalid"));
  return names[Number(n) - 1];
}
async function run(action) {
  working.value = true;
  try {
    if (action === "mode") {
      await confirm(state.indexed ? "stopLocal" : "startLocal");
      await project.mode();
      return;
    }
    if (["save", "as", "write", "export"].includes(action)) {
      const outcome =
        action === "export"
          ? await project.exportPack()
          : action === "write"
            ? await project.folder(choose, true)
            : await project.save(action === "as", action === "as" ? await prompt(t("project.name")) : undefined);
      ElMessage.success(t("project." + outcome));
      return;
    }
    if (state.dirty || state.indexed) await confirm("replace");
    if (typeof action === "object") {
      if (!state.server && !state.indexed) {
        ElMessage.info(t("project.authorize"));
        input.value.click();
        return;
      }
      await project.recent(action.projectId);
    } else if (action === "open") {
      input.value.click();
      return;
    } else if (action === "folder") await project.folder(choose, false, attempt);
    else if (action === "managed") {
      const id = await prompt(t("project.managed"), /^[a-f0-9-]{36}$/);
      await attempt((reload) => project.managed(id, reload));
    } else await project.reset(action === "new" ? await prompt(t("project.name")) : undefined);
    await navigate();
  } catch (e) {
    report(e);
  } finally {
    working.value = false;
  }
}
</script>
<style scoped>
.project-menu {
  max-width: 38vw;
  font-size: 13px;
  padding-inline: 10px;
}
</style>
