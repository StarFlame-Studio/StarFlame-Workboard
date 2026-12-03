<template>
  <v-dialog v-model="open" max-width="600" scrollable>
    <v-card class="domain-dialog" rounded="lg">
      <v-card-title class="domain-title">
        <v-icon class="mr-2" color="primary" icon="mdi-earth" />
        域名已更换
      </v-card-title>
      <v-divider />
      <v-card-text class="pa-6">
        <p class="domain-lead">
          星焰作业板已迁移到新的 <b>starflameleap.com</b> 域名，旧域名 <b>yanhuoyiyou.cn</b>
          会自动跳转到新地址。建议更新收藏夹、快捷方式和教室电脑上的主页。
        </p>

        <div v-for="item in rows" :key="item.key" class="domain-row">
          <div class="domain-icon">
            <v-icon :icon="item.icon" size="20" />
          </div>
          <div class="domain-text">
            <div class="domain-label">{{ item.label }}</div>
            <div class="domain-value">{{ item.value }}</div>
            <div class="domain-legacy">原 {{ item.legacy }}</div>
          </div>
          <v-btn
            class="domain-copy"
            :color="copied === item.key ? 'success' : undefined"
            :prepend-icon="copied === item.key ? 'mdi-check' : 'mdi-content-copy'"
            size="small"
            variant="tonal"
            @click="copy(item)"
          >
            {{ copied === item.key ? '已复制' : '复制' }}
          </v-btn>
        </div>

        <div class="domain-foot">
          旧的接口域名暂时保留可用，桌面端会在下次自动更新后切换到新域名。
        </div>
      </v-card-text>
      <v-divider />
      <v-card-actions class="pa-4">
        <v-btn variant="text" @click="close">知道了</v-btn>
        <v-spacer />
        <v-btn
          color="primary"
          prepend-icon="mdi-link-variant"
          size="large"
          variant="elevated"
          @click="openAdmin"
        >
          前往新域名
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
/**
 * 后台侧的「域名已更换」公告弹窗：由 AdminShell 常驻挂载，
 * 显示条件与网页端一致（版本号到 DOMAIN_NOTICE_MIN_CODE 后本机首次打开弹一次）。
 */
import { onMounted, ref } from 'vue'
import { APP_VERSION_CODE, DOMAIN_NOTICE } from '@starflame/shared'
import {
  markDomainNoticeSeen,
  readDomainNoticeSeen,
  shouldShowDomainNotice,
} from '@/lib/domainNotice'

interface DomainRow {
  key: string
  label: string
  value: string
  legacy: string
  icon: string
}

const rows: DomainRow[] = [
  { key: 'admin', label: '管理后台', value: DOMAIN_NOTICE.admin, legacy: DOMAIN_NOTICE.legacyAdmin, icon: 'mdi-monitor-dashboard' },
  { key: 'web', label: '网页端', value: DOMAIN_NOTICE.web, legacy: DOMAIN_NOTICE.legacyWeb, icon: 'mdi-view-dashboard-outline' },
  { key: 'api', label: '接口地址', value: DOMAIN_NOTICE.api, legacy: DOMAIN_NOTICE.legacyApi, icon: 'mdi-link-variant' },
]

const open = ref(false)
const copied = ref('')

onMounted(() => {
  if (!shouldShowDomainNotice(APP_VERSION_CODE, readDomainNoticeSeen())) return
  // 等页面数据与侧栏先渲染完，弹窗稍晚出现不打断首屏
  window.setTimeout(() => {
    open.value = true
  }, 900)
})

async function copy(item: DomainRow): Promise<void> {
  try {
    await navigator.clipboard.writeText(item.value)
    copied.value = item.key
    window.setTimeout(() => {
      if (copied.value === item.key) copied.value = ''
    }, 2000)
  } catch {
    // 非 https 或无剪贴板权限：地址就写在页面上，不额外提示
  }
}

function openAdmin(): void {
  close()
  window.open(DOMAIN_NOTICE.admin, '_blank', 'noopener,noreferrer')
}

function close(): void {
  open.value = false
  markDomainNoticeSeen(APP_VERSION_CODE)
}
</script>

<style scoped>
.domain-dialog {
  overflow: hidden;
}

.domain-title {
  display: flex;
  align-items: center;
  font-size: 18px !important;
  font-weight: 600;
}

.domain-lead {
  margin: 0 0 18px;
  color: var(--text-2);
  font-size: 14px;
  line-height: 1.75;
}

.domain-lead b {
  color: var(--text-1);
  font-weight: 600;
}

.domain-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 0;
  border-top: 1px solid rgba(var(--v-border-color), 0.12);
}

.domain-row:first-of-type {
  border-top: none;
}

.domain-icon {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: rgba(var(--v-theme-primary), 0.12);
  color: rgb(var(--v-theme-primary));
}

.domain-text {
  flex: 1 1 auto;
  min-width: 0;
}

.domain-label {
  color: var(--text-3);
  font-size: 12px;
}

.domain-value {
  overflow: hidden;
  color: var(--text-1);
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.domain-legacy {
  color: var(--text-3);
  font-size: 11px;
  text-decoration: line-through;
}

.domain-copy {
  flex: 0 0 auto;
}

.domain-foot {
  margin-top: 14px;
  color: var(--text-3);
  font-size: 12px;
  line-height: 1.7;
}

@media (max-width: 600px) {
  .domain-row {
    flex-wrap: wrap;
  }

  .domain-copy {
    width: 100%;
  }

  .domain-value {
    white-space: normal;
    word-break: break-all;
  }
}
</style>
