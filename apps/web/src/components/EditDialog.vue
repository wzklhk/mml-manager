<template>
  <el-dialog
    class="mml-ui"
    :title="isNewRow ? $t('dialog.add_row') : $t('dialog.edit_config')"
    v-model="dialogVisible"
    width="min(520px, 92vw)"
    :close-on-click-modal="false"
    top="8vh"
  >
    <el-form :model="form" label-width="110px" size="small">
      <el-form-item v-for="col in columns" :key="col" :label="col">
        <el-input-number
          v-if="columnTypes[col] === 'integer' || columnTypes[col] === 'decimal'"
          v-model="form[col]"
          :precision="columnTypes[col] === 'integer' ? 0 : undefined"
          :placeholder="$t('dialog.input_placeholder', { col })"
          controls-position="right"
        />
        <el-select v-else-if="columnTypes[col] === 'boolean'" v-model="form[col]" clearable>
          <el-option :label="$t('dialog.boolean_true')" :value="true" />
          <el-option :label="$t('dialog.boolean_false')" :value="false" />
        </el-select>
        <el-input
          v-else-if="columnTypes[col] === 'array'"
          v-model="form[col]"
          type="textarea"
          :placeholder="$t('dialog.array_placeholder')"
        />
        <el-input v-else v-model="form[col]" :placeholder="$t('dialog.input_placeholder', { col })" clearable />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="close">{{ $t("dialog.cancel") }}</el-button>
      <el-button type="primary" @click="save">{{ isNewRow ? $t("dialog.add") : $t("dialog.save") }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, type PropType } from "vue";
import { type Values } from "@mml/core/types";

const props = defineProps({
  visible: { type: Boolean, default: false },
  isNewRow: { type: Boolean, default: false },
  columns: { type: Array as PropType<string[]>, default: () => [] },
  form: { type: Object as PropType<Values>, default: () => ({}) },
  columnTypes: { type: Object as PropType<Record<string, string>>, default: () => ({}) },
});
const emit = defineEmits(["update:visible", "save"]);
const dialogVisible = computed({
  get() {
    return props.visible;
  },
  set(v) {
    emit("update:visible", v);
  },
});
function close() {
  emit("update:visible", false);
}
function save() {
  emit("save");
}
</script>

<style scoped>
.el-dialog__header {
  border-bottom: 1px solid var(--border-color);
  padding: 16px 24px;
}
.el-dialog__title {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
}
.el-dialog__body {
  padding: 20px 24px;
}
.el-dialog__footer {
  border-top: 1px solid var(--border-color);
  padding: 12px 24px;
}
</style>
