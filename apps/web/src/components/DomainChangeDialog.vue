<template>
  <v-dialog v-model="open" max-width="600" scrollable :persistent="false">
    <v-card class="domain-dialog rounded-xl">
      <v-card-title class="d-flex align-center">
        <v-icon class="mr-2" color="primary" icon="mdi-web" />
        <span class="text-h6">域名已更换</span>
      </v-card-title>
      <v-divider />
      <v-card-text class="pa-6">
        <p class="domain-lead">
          星焰作业板已迁移到新的 <b>starflameleap.com</b> 域名，旧域名 <b>yanhuoyiyou.cn</b>
          会自动跳转到新地址。建议把收藏夹、桌面快捷方式和教室电脑的主页一起换掉。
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
          prepend-icon="mdi-open-in-new"
          size="large"
          variant="elevated"
          @click="openWeb"
        >
          前往新域名
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
/**
 * 「域名已更换」公告弹窗。
 *
 * 触发条件见 lib/domainNotice.ts：版本号到 DOMAIN_NOTICE_MIN_CODE 之后首次打开弹一次，
 * 已读标记只写本机 localStorage，所以换设备会再提示一次（每台设备各自确认比较合理）。
 */
import { onMounted, ref } from 'vue'
import { DOMAIN_NOTICE } from '@starflame/shared'
import { appVersionCode, loadAppVersion } from '@/lib/appVersion'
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

const ROWS: DomainRow[] = [
  { key: 'web', label: '网页端', value: DOMAIN_NOTICE.web, legacy: DOMAIN_NOTICE.legacyWeb, icon: 'mdi-monitor-dashboard' },
  { key: 'admin', label: '管理后台', value: DOMAIN_NOTICE.admin, legacy: DOMAIN_NOTICE.legacyAdmin, icon: 'mdi-view-dashboard-variant-outline' },
  { key: 'api', label: '接口地址', value: DOMAIN_NOTICE.api, legacy: DOMAIN_NOTICE.legacyApi, icon: 'mdi-server-network' },
]

const open = ref(false)
const copied = ref('')
const rows = ROWS

onMounted(() => {
  // 桌面端要等主进程回报真实版本号，网页端这里几乎是同步返回
  void loadAppVersion()
    .catch(() => undefined)
    .then(() => {
      if (!shouldShowDomainNotice(appVersionCode.value, readDomainNoticeSeen())) return
      // 让首页先把数据渲染出来，弹窗晚一点出现不会和首屏动画打架
      window.setTimeout(() => {
        open.value = true
      }, 900)
    })
})

async function copy(item: DomainRow): Promise<void> {
  try {
    await navigator.clipboard.writeText(item.value)
    copied.value = item.key
    window.setTimeout(() => {
      if (copied.value === item.key) copied.value = ''
    }, 2000)
  } catch {
    // 剪贴板不可用（非 https、无权限）：用户可以直接看地址，不额外提示
  }
}

function openWeb(): void {
  close()
  window.open(DOMAIN_NOTICE.web, '_blank', 'noopener,noreferrer')
}

function close(): void {
  open.value = false
  markDomainNoticeSeen(appVersionCode.value)
}
</script>

<style scoped>
.domain-dialog {
  overflow: hidden;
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
