<template>
  <v-list-item :class="['setting-item', { 'setting-item--stacked': stacked, 'setting-item--switch': isSwitch }]" :data-setting-key="settingKey" :disabled="disabled">
    <template #prepend>
      <v-icon :icon="def?.icon || 'mdi-cog-outline'" />
    </template>

    <v-list-item-title class="text-wrap">
      <div class="font-weight-medium">{{ def?.title || settingKey }}</div>
      <div v-if="def?.desc" class="text-caption text-medium-emphasis">{{ def.desc }}</div>
    </v-list-item-title>

    <template #append>
      <div class="d-flex align-center">
        <v-switch
          v-if="def?.type === 'boolean'"
          v-model="localValue"
          :disabled="disabled"
          color="primary"
          density="comfortable"
          hide-details
          inset
          @update:model-value="commit"
        />

        <v-select
          v-else-if="def?.type === 'select'"
          v-model="localValue"
          :disabled="disabled"
          :items="def.options"
          bg-color="surface"
          density="compact"
          hide-details
          item-title="title"
          item-value="value"
          style="min-width: 130px"
          variant="outlined"
          @update:model-value="commit"
        />

        <v-text-field
          v-else-if="def?.type === 'string'"
          v-model="localValue"
          :disabled="disabled"
          bg-color="surface"
          density="compact"
          hide-details
          style="min-width: 240px"
          variant="outlined"
          @update:model-value="commit"
        />

        <div v-else-if="def?.type === 'number'" class="d-flex align-center">
          <v-btn
            :disabled="disabled || Number(localValue) <= (def.min ?? 0)"
            icon="mdi-minus"
            size="small"
            variant="text"
            @click="adjust(-(def.step ?? 1))"
          />
          <v-text-field
            v-model.number="localValue"
            :disabled="disabled"
            :max="def.max"
            :min="def.min"
            :step="def.step"
            bg-color="surface"
            class="mx-1"
            density="compact"
            hide-details
            style="width: 96px"
            type="number"
            variant="outlined"
            @update:model-value="commit"
          />
          <v-btn
            :disabled="disabled || Number(localValue) >= (def.max ?? 9999)"
            icon="mdi-plus"
            size="small"
            variant="text"
            @click="adjust(def.step ?? 1)"
          />
        </div>

        <v-menu location="bottom end">
          <template #activator="{ props }">
            <v-btn :disabled="disabled" class="ml-1" icon="mdi-dots-vertical" size="small" v-bind="props" variant="text" />
          </template>
          <v-list density="compact">
            <v-list-item @click="copyKey">
              <template #prepend><v-icon icon="mdi-key" size="small" /></template>
              <v-list-item-title>复制设置 ID</v-list-item-title>
            </v-list-item>
            <v-list-item @click="copyValue">
              <template #prepend><v-icon icon="mdi-content-copy" size="small" /></template>
              <v-list-item-title>复制设置值</v-list-item-title>
            </v-list-item>
            <v-divider />
            <v-list-item :disabled="isDefault" @click="resetDefault">
              <template #prepend><v-icon icon="mdi-restore" size="small" /></template>
              <v-list-item-title>重置为默认值</v-list-item-title>
            </v-list-item>
          </v-list>
        </v-menu>
      </div>
    </template>
  </v-list-item>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useDisplay } from 'vuetify'
import { getDefault, getDef } from '@/lib/settingDefs'

const props = withDefaults(
  defineProps<{
    settingKey: string
    modelValue: unknown
    disabled?: boolean
  }>(),
  { disabled: false },
)

const emit = defineEmits<{
  'update:modelValue': [value: unknown]
  'update:settingKey': [key: string, value: unknown]
}>()

const { mobile } = useDisplay()
const def = computed(() => getDef(props.settingKey))
/** 移动端：需要输入的设置项（文本 / 数字 / 下拉）改成「标题 / 说明 / 控件」三行 */
const stacked = computed(
  () => mobile.value && ['string', 'number', 'select'].includes(String(def.value?.type ?? '')),
)
/** 开关型：移动端单独用「图标 / 标题+说明 / 开关」三列，开关始终贴在右上角 */
const isSwitch = computed(() => mobile.value && def.value?.type === 'boolean')
const localValue = ref<unknown>(props.modelValue)

watch(
  () => props.modelValue,
  (value) => {
    localValue.value = value
  },
)

const isDefault = computed(() => localValue.value === getDefault(props.settingKey))

function commit(): void {
  emit('update:modelValue', localValue.value)
  emit('update:settingKey', props.settingKey, localValue.value)
}

function adjust(delta: number): void {
  const min = def.value?.min ?? 0
  const max = def.value?.max ?? 9999
  const next = Math.min(max, Math.max(min, Number(localValue.value ?? 0) + delta))
  localValue.value = def.value?.step && def.value.step < 1 ? Number(next.toFixed(2)) : next
  commit()
}

async function copyKey(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.settingKey)
  } catch {
    // 忽略
  }
}

async function copyValue(): Promise<void> {
  try {
    await navigator.clipboard.writeText(String(localValue.value ?? ''))
  } catch {
    // 忽略
  }
}

function resetDefault(): void {
  localValue.value = getDefault(props.settingKey)
  commit()
}
</script>

<style scoped>
/* 搜索跳转后短暂高亮：让人一眼看到「就是这一行」 */
.setting-item.is-search-hit {
  background-color: rgba(var(--v-theme-primary), 0.14);
  box-shadow: inset 0 0 0 1px rgba(var(--v-theme-primary), 0.55);
  border-radius: 10px;
  transition: background-color 0.18s ease, box-shadow 0.18s ease;
}

/* 移动端：需要输入的设置项改为三行（标题 / 说明 / 控件），控件占满整行 */
@media (max-width: 700px) {
  .setting-item--stacked {
    display: grid !important;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: start;
    column-gap: 10px;
    row-gap: 8px;
    min-height: 0 !important;
    padding: 10px 12px !important;
  }

  .setting-item--stacked :deep(.v-list-item__prepend) {
    grid-area: 1 / 1;
    align-self: start;
    margin-inline-end: 0;
  }

  .setting-item--stacked :deep(.v-list-item__content) {
    grid-area: 1 / 2;
    padding: 0;
    overflow: visible;
  }

  .setting-item--stacked :deep(.v-list-item-title) {
    white-space: normal;
    overflow: visible;
    text-overflow: clip;
  }

  .setting-item--stacked :deep(.v-list-item__append) {
    grid-area: 2 / 1 / 3 / 3;
    width: 100%;
    margin-inline-start: 0;
    padding-inline-start: 0;
  }

  .setting-item--stacked :deep(.v-list-item__append > .d-flex) {
    width: 100%;
    gap: 6px;
    justify-content: flex-start;
  }

  .setting-item--stacked :deep(.v-list-item__append > .d-flex > *) {
    min-width: 0 !important;
  }

  .setting-item--stacked :deep(.v-list-item__append .v-select),
  .setting-item--stacked :deep(.v-list-item__append .v-text-field) {
    flex: 1 1 auto;
    width: auto !important;
  }

  /* 数字型：减号 + 输入 + 加号 占满整行 */
  .setting-item--stacked :deep(.v-list-item__append > .d-flex > .d-flex) {
    flex: 1 1 auto;
    width: 100%;
  }

  .setting-item--stacked :deep(.v-list-item__append > .d-flex > .d-flex .v-text-field) {
    flex: 1 1 auto;
    width: auto !important;
  }

  .setting-item--stacked :deep(.v-list-item__append .v-menu) {
    flex: 0 0 auto;
  }

  /*
   * 开关型：不堆成三行（那会让「显示」「编辑」这类开关多的页面变得很长），
   * 改成三列 —— 图标 / 标题+说明 / 开关，开关贴住右上角，文案拿回整行宽度。
   */
  .setting-item--switch {
    display: grid !important;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: start;
    column-gap: 8px;
    min-height: 0 !important;
    padding: 10px 4px 10px 12px !important;
  }

  .setting-item--switch :deep(.v-list-item__prepend) {
    grid-area: 1 / 1;
    align-self: start;
    margin-inline-end: 0;
    padding-top: 2px;
  }

  /* Vuetify 默认给前置图标 32px 右外边距，会把图标列撑到 53px，这里收回 */
  .setting-item--switch :deep(.v-list-item__prepend > .v-icon) {
    margin-inline-end: 0;
  }

  /* 前置列里的 32px spacer 在网格布局下纯属浪费，直接去掉 */
  .setting-item--switch :deep(.v-list-item__prepend > .v-list-item__spacer),
  .setting-item--switch :deep(.v-list-item__append > .v-list-item__spacer) {
    display: none;
  }

  .setting-item--switch :deep(.v-list-item__content) {
    grid-area: 1 / 2;
    padding: 0;
    overflow: visible;
  }

  .setting-item--switch :deep(.v-list-item__append) {
    grid-area: 1 / 3;
    align-self: start;
    justify-content: flex-end;
    width: auto;
    min-width: 0;
    margin-inline-start: 0;
    padding-inline-start: 0;
  }

  .setting-item--switch :deep(.v-list-item__append > .d-flex) {
    gap: 0;
    width: auto;
    min-width: 0;
  }

  /* 重置按钮在窄屏收成 28px，并去掉左外边距 */
  .setting-item--switch :deep(.v-list-item__append .v-btn.ml-1) {
    margin-inline-start: 2px !important;
    width: 28px;
    min-width: 28px;
  }

  /*
   * 360px 及以下（小屏安卓 / SE）：把开关与重置按钮再收一点、标题字号降到 15px，
   * 让「是否显示随机点人按钮」这类 10~11 字的标题回到一行，避免整页被撑长。
   */
  @media (max-width: 400px) {
    .setting-item--switch {
      column-gap: 6px;
      padding: 9px 2px 9px 10px !important;
    }

    .setting-item--switch :deep(.v-list-item-title > div:first-child) {
      font-size: var(--fs-base);
      line-height: 1.35;
    }

    .setting-item--switch :deep(.v-switch),
    .setting-item--switch :deep(.v-switch .v-input__control) {
      width: 40px !important;
    }

    .setting-item--switch :deep(.v-list-item__append .v-btn.ml-1) {
      width: 26px;
      min-width: 26px;
    }
  }

  /* 开关本身在窄屏上收窄，把省下的宽度还给标题 */
  .setting-item--switch :deep(.v-switch) {
    flex: 0 0 auto;
    width: 44px;
    min-width: 0;
    margin-inline: 0;
  }

  .setting-item--switch :deep(.v-switch .v-input__control) {
    min-width: 0 !important;
    width: 44px !important;
  }

  .setting-item--switch :deep(.v-list-item__append .v-btn) {
    width: 32px;
    min-width: 32px;
  }
}
</style>
