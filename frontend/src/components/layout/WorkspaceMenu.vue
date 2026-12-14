<template>
  <el-dropdown trigger="click" @command="run" :disabled="!!state.busy || working">
    <el-button
      class="project-menu"
      :loading="!!state.busy || working"
      :type="state.dirty ? 'warning' : 'default'"
      :title="state.name"
    >
      {{
        state.busy || working
          ? t("project.busy")
          : state.dirty
            ? t("project.dirty")
            : state.indexed
              ? t("project.auto")
              : t("project.title")
      }}
      ▾
    </el-button>
    <template #dropdown
      ><el-dropdown-menu>
        <el-dropdown-item command="open">{{ t(state.indexed ? "project.restore" : "project.open") }}</el-dropdown-item>
        <el-dropdown-item command="save">{{ t(state.indexed ? "project.backup" : "project.save") }}</el-dropdown-item>
        <el-dropdown-item v-if="!state.indexed" command="as">{{ t("project.as") }}</el-dropdown-item>
        <el-dropdown-item v-if="state.indexed" command="fileMode">{{ t("project.file") }}</el-dropdown-item>
        <el-dropdown-item divided command="reset">{{
          t(state.indexed ? "project.clear" : "project.new")
        }}</el-dropdown-item>
      </el-dropdown-menu></template
    >
  </el-dropdown>
  <input ref="input" hidden type="file" accept=".mmlproj" @change="load" />
</template>
<script setup>
import { ref } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { ElMessage, ElMessageBox } from "element-plus";
import { workspaceService as project } from "../../services";
const { state } = project;
const { t } = useI18n();
const router = useRouter();
const input = ref(),
  working = ref(false);
function report(e) {
  if (e?.name !== "AbortError" && e !== "cancel" && e !== "close") ElMessage.error(e.message || t("project.failed"));
}
async function load(event) {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  try {
    await project.open(file);
    await router.replace("/mml/configurations");
  } catch (e) {
    report(e);
  }
}
async function run(action) {
  working.value = true;
  try {
    if (["open", "reset"].includes(action)) {
      if (state.dirty || state.indexed)
        await ElMessageBox.confirm(t("project.replace"), t("project.title"), { type: "warning" });
      if (action === "reset") await project.reset();
      else if (!(await project.pick())) {
        input.value.click();
        return;
      }
      await router.replace("/mml/configurations");
    } else if (action === "fileMode") await project.fileMode();
    else {
      const outcome = await project.save(action === "as");
      if (outcome) ElMessage.success(t("project." + outcome));
    }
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
