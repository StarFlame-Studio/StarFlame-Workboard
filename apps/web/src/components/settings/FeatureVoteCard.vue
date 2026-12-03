<template>
  <settings-card
    :border="true"
    icon="mdi-vote"
    subtitle="哪些功能先做，由各班投票决定"
    title="功能投票墙"
  >
    <div class="fv-head">
      <p class="fv-hint">
        每个班级每项功能只能投一票，可随时撤销。票数越多，越早排进开发计划。
      </p>
      <v-btn :disabled="loading" size="small" variant="text" @click="load">
        <v-icon start icon="mdi-refresh" size="16" />
        刷新
      </v-btn>
    </div>

    <div v-if="loading" class="fv-loading">
      <v-progress-circular indeterminate size="22" width="2" />
    </div>

    <v-alert v-else-if="error" class="mb-2" density="compact" type="warning" variant="tonal">
      {{ error }}（投票功能需要联网，离线时不可用）
    </v-alert>

    <div v-else-if="items.length === 0" class="fv-empty">
      <v-icon icon="mdi-vote-outline" size="30" />
      <p>暂时没有待投票的功能，等新计划发布后再来看看。</p>
    </div>

    <ol v-else class="fv-list">
      <li v-for="(item, index) in items" :key="item.id" class="fv-item">
        <div class="fv-rank" :class="{ 'fv-rank-top': index < 3 }">{{ index + 1 }}</div>
        <div class="fv-body">
          <div class="fv-title-row">
            <span class="fv-title">{{ item.title }}</span>
            <v-chip class="fv-chip" :color="typeColor(item.type)" size="x-small" variant="flat">
              {{ FEATURE_IDEA_TYPE_LABELS[item.type] }}
            </v-chip>
            <v-chip class="fv-chip" :color="statusColor(item.status)" size="x-small" variant="tonal">
              {{ FEATURE_IDEA_STATUS_LABELS[item.status] }}
            </v-chip>
            <v-chip v-if="item.targetVersion" class="fv-chip" color="primary" size="x-small" variant="outlined">
              预计 v{{ item.targetVersion }}
            </v-chip>
          </div>
          <p v-if="item.description" class="fv-desc">{{ item.description }}</p>
        </div>
        <div class="fv-vote">
          <v-btn
            :color="item.voted ? 'primary' : undefined"
            :disabled="pending === item.id || !canVote"
            :variant="item.voted ? 'flat' : 'tonal'"
            prepend-icon="mdi-thumb-up"
            rounded="pill"
            size="small"
            @click="toggleVote(item)"
          >
            {{ item.voted ? '已投票' : '投票' }}
          </v-btn>
          <span class="fv-count">{{ item.votes }} 票</span>
        </div>
      </li>
    </ol>

    <p v-if="!canVote" class="fv-note">当前是只读浏览模式，绑定班级后才能投票。</p>
  </settings-card>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  FEATURE_IDEA_STATUS_LABELS,
  FEATURE_IDEA_TYPE_LABELS,
  type FeatureIdeaItem,
  type FeatureIdeaStatus,
  type FeatureIdeaType,
} from '@starflame/shared'
import { deleteData, getData, postData } from '@/lib/api'
import { getActiveClassId } from '@/lib/localCache'
import SettingsCard from '@/components/settings/SettingsCard.vue'

const items = ref<FeatureIdeaItem[]>([])
const loading = ref(true)
const error = ref('')
const pending = ref<string | null>(null)
const classId = ref<string | null>(getActiveClassId())

const canVote = computed(() => Boolean(classId.value))

const typeColor = (type: FeatureIdeaType) => (type === 'improvement' ? 'info' : 'success')
const statusColor = (status: FeatureIdeaStatus) => {
  if (status === 'developing') return 'success'
  if (status === 'planned') return 'primary'
  return 'warning'
}

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  classId.value = getActiveClassId()
  try {
    const data = await getData<{ items: FeatureIdeaItem[] }>('/votes/feature-ideas', {
      classId: classId.value ?? undefined,
    })
    items.value = Array.isArray(data?.items) ? data.items : []
  } catch (e) {
    const message = e instanceof Error ? e.message : ''
    error.value = message.includes('网络') ? '网络不通，暂时看不到投票列表。' : message || '加载失败'
    items.value = []
  } finally {
    loading.value = false
  }
}

async function toggleVote(item: FeatureIdeaItem): Promise<void> {
  if (!classId.value || pending.value) return
  pending.value = item.id
  try {
    const result = item.voted
      ? await deleteData<{ voted: boolean; votes: number }>(
          `/votes/feature-ideas/${item.id}/vote?classId=${encodeURIComponent(classId.value)}`,
        )
      : await postData<{ voted: boolean; votes: number }>(`/votes/feature-ideas/${item.id}/vote`, {
          classId: classId.value,
        })
    item.voted = result.voted
    item.votes = result.votes
    // 票数变化后重新按票数排序，与后台排序规则保持一致
    items.value = [...items.value].sort((a, b) => b.votes - a.votes)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '投票失败，请稍后重试'
  } finally {
    pending.value = null
  }
}

onMounted(() => {
  void load()
})
</script>

<style scoped>
.fv-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.fv-hint {
  margin: 0;
  flex: 1;
  font-size: 0.8rem;
  line-height: 1.6;
  color: rgba(var(--v-theme-on-surface), 0.6);
}

.fv-loading {
  display: grid;
  place-items: center;
  padding: 24px 0;
}

.fv-empty {
  display: grid;
  justify-items: center;
  gap: 6px;
  padding: 26px 0;
  color: rgba(var(--v-theme-on-surface), 0.5);
  font-size: 0.82rem;
  text-align: center;
}

.fv-empty p {
  margin: 0;
}

.fv-list {
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
}

.fv-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 4px;
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}

.fv-item:last-child {
  border-bottom: none;
}

.fv-rank {
  flex: none;
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgba(var(--v-theme-on-surface), 0.6);
  font-size: 0.76rem;
  font-weight: 700;
}

.fv-rank-top {
  background: rgba(var(--v-theme-primary), 0.16);
  color: rgb(var(--v-theme-primary));
}

.fv-body {
  flex: 1;
  min-width: 0;
}

.fv-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.fv-title {
  font-size: 0.92rem;
  font-weight: 600;
  color: var(--text-1);
}

.fv-chip {
  font-size: 0.66rem;
}

.fv-desc {
  margin: 4px 0 0;
  font-size: 0.8rem;
  line-height: 1.6;
  color: rgba(var(--v-theme-on-surface), 0.65);
  white-space: pre-wrap;
  word-break: break-word;
}

.fv-vote {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
}

.fv-count {
  min-width: 44px;
  text-align: right;
  font-size: 0.78rem;
  font-variant-numeric: tabular-nums;
  color: rgba(var(--v-theme-on-surface), 0.6);
}

.fv-note {
  margin: 12px 0 0;
  font-size: 0.75rem;
  color: rgba(var(--v-theme-on-surface), 0.5);
}

@media (max-width: 600px) {
  .fv-item {
    flex-wrap: wrap;
    align-items: flex-start;
  }

  .fv-vote {
    width: 100%;
    padding-left: 38px;
    justify-content: space-between;
  }
}
</style>
