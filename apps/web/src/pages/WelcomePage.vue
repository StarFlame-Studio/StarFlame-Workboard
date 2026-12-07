<template>
  <div class="welcome-scroll">
    <main class="welcome-content">
      <header class="welcome-hero">
        <div class="welcome-brand">
          <img class="brand-logo" :src="logoUrl" alt="" />
          <span>星焰作业板</span>
        </div>
        <h1>把今天交给大屏</h1>
        <p>在班级大屏集中展示作业。登录班级连接云端，或直接从本地模式开始。</p>
      </header>

      <v-alert
        v-if="offline && !offlineDismissed"
        class="welcome-offline"
        closable
        density="compact"
        type="warning"
        variant="tonal"
        @click:close="offlineDismissed = true"
      >
        <strong>当前处于离线模式</strong><br />
        <span class="text-body-2">显示缓存数据，联网后将自动同步</span>
      </v-alert>

      <section class="mode-section" aria-labelledby="mode-title">
        <h2 id="mode-title">选择使用方式</h2>
        <div class="mode-grid">
          <button
            v-for="entry in entries"
            :key="entry.key"
            :class="['mode-button', 'mode-button--' + entry.key]"
            type="button"
            @click="handleEntry(entry)"
          >
            <span class="mode-icon" aria-hidden="true"><v-icon :icon="entry.icon" size="23" /></span>
            <span class="mode-copy">
              <span class="mode-title">{{ entry.title }}</span>
              <span class="mode-description">{{ entry.desc }}</span>
            </span>
            <v-icon class="mode-arrow" aria-hidden="true" :icon="entry.key === 'admin' ? 'mdi-open-in-new' : 'mdi-arrow-right'" size="20" />
          </button>
        </div>
      </section>

      <section v-if="showDesktopCard" class="desktop-card" aria-labelledby="desktop-title">
        <span class="mode-icon" aria-hidden="true"><v-icon icon="mdi-microsoft-windows" size="23" /></span>
        <div class="desktop-body">
          <h2 id="desktop-title">Windows 桌面端 <span>推荐一体机</span></h2>
          <p>支持开机自启、离线使用和一键更新。Win10 / 11 与 Win7 均有对应版本，约 70–86 MB。</p>
        </div>
        <v-btn
          class="desktop-download"
          :href="DOWNLOAD_PAGE_URL"
          prepend-icon="mdi-download"
          rel="noopener"
          target="_blank"
          variant="outlined"
        >
          前往下载页
        </v-btn>
      </section>

      <nav class="welcome-options" aria-label="其他入口">
        <v-btn
          v-for="action in actions"
          :key="action.key"
          :prepend-icon="action.icon"
          variant="text"
          @click="action.run()"
        >
          {{ action.title }}
        </v-btn>
        <v-btn prepend-icon="mdi-code-tags" variant="text" @click="aboutOpen = true">查看版本信息</v-btn>
      </nav>
    </main>

    <!-- 输入设备令牌 -->
    <v-dialog v-model="tokenOpen" max-width="500">
      <v-card>
        <v-card-title>输入设备令牌</v-card-title>
        <v-card-text>
          <p class="text-body-2 text-medium-emphasis mb-4">
            如果你之前登录过这台设备，可以粘贴令牌直接恢复，无需重新输入班级码与授权码。
          </p>
          <v-textarea
            v-model="tokenInput"
            auto-grow
            density="comfortable"
            hide-details="auto"
            label="设备令牌"
            placeholder="粘贴形如 c9f3... 的令牌"
            rows="2"
            variant="outlined"
          />
          <v-alert v-if="tokenError" class="mt-3" density="compact" type="error" variant="tonal">
            {{ tokenError }}
          </v-alert>
        </v-card-text>
        <v-card-actions class="pa-4">
          <v-spacer />
          <v-btn variant="text" @click="tokenOpen = false">取消</v-btn>
          <v-btn :loading="tokenLoading" color="primary" variant="elevated" @click="submitToken">
            验证并进入
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- 首次进入本地模式：创建本地班级 -->
    <v-dialog v-model="localClassOpen" max-width="460" persistent>
      <v-card>
        <v-card-title class="text-h6 d-flex align-center">
          <v-icon class="mr-2" color="success" icon="mdi-harddisk" />
          创建本地班级
        </v-card-title>
        <v-card-text>
          <p class="text-body-2 text-medium-emphasis mb-4">
            这是这台设备第一次使用本地模式。请先给班级起个名字，看板会用它显示班级名称。
          </p>
          <v-text-field
            v-model="localClassName"
            autofocus
            counter="30"
            density="comfortable"
            hide-details="auto"
            label="班级名称"
            maxlength="30"
            placeholder="例如：三年二班"
            variant="outlined"
            @keyup.enter="submitLocalClass"
          />
          <v-alert v-if="localClassError" class="mt-3" density="compact" type="error" variant="tonal">
            {{ localClassError }}
          </v-alert>
        </v-card-text>
        <v-card-actions class="pa-4">
          <v-spacer />
          <v-btn variant="text" @click="localClassOpen = false">取消</v-btn>
          <v-btn color="success" variant="elevated" @click="submitLocalClass">创建并进入</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- 版本信息 -->
    <v-dialog v-model="aboutOpen" max-width="420">
      <v-card>
        <v-card-title>关于星焰作业板</v-card-title>
        <v-card-text>
          <v-table density="compact">
            <tbody>
              <tr><td class="text-medium-emphasis">产品</td><td>星焰作业板</td></tr>
              <tr><td class="text-medium-emphasis">定位</td><td>适用于班级大屏的作业展示工具</td></tr>
              <tr><td class="text-medium-emphasis">版本</td><td>{{ appVersion }}</td></tr>
              <tr><td class="text-medium-emphasis">接口</td><td>{{ apiBase }}</td></tr>
            </tbody>
          </v-table>
        </v-card-text>
        <v-card-actions class="pa-4">
          <v-spacer />
          <v-btn variant="text" @click="aboutOpen = false">关闭</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-snackbar v-model="snack.show" :color="snack.color" timeout="2600">{{ snack.text }}</v-snackbar>
  </div>
</template>

<script setup lang="ts">
import logoUrl from '@/assets/logo.svg'
import { computed, onMounted, reactive, ref } from 'vue'
import { DEVICE_TOKEN_STORAGE_KEY } from '@starflame/shared'
import { apiBase, getData } from '@/lib/api'
import { ADMIN_PANEL_URL } from '@/lib/adminPanel'
import { appVersion, loadAppVersion } from '@/lib/appVersion'
import { navigate, ROUTES } from '@/lib/nav'
import { captureSnapshot, createLocalClass, ensureLocalBoard, hasLocalClass, setMode } from '@/lib/dataSource'
import { isDesktop } from '@/lib/platform'

/** 桌面端下载页（与网页端同源部署，目录 /desktop/） */
const DOWNLOAD_PAGE_URL = '/desktop/'
/** 桌面端应用内不再提示下载自己 */
const showDesktopCard = computed(() => !isDesktop)

const offline = ref(!navigator.onLine)
const offlineDismissed = ref(false)
const tokenOpen = ref(false)
const tokenInput = ref('')
const tokenError = ref('')
const tokenLoading = ref(false)
const aboutOpen = ref(false)
const localClassOpen = ref(false)
const localClassName = ref('')
const localClassError = ref('')
const snack = reactive({ show: false, text: '', color: 'success' })

const hasToken = computed(() => Boolean(localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY)))

/**
 * 进入本地模式：在线且已绑定设备时顺手抓一份最新快照；
 * 未登录 / 无网络 / 本机完全没有缓存时也能进——此时生成一份空白本地看板。
 * 这台设备第一次进本地模式（没有任何本地班级）时，先让用户输入班级名称创建班级。
 */
async function enterLocalMode(): Promise<void> {
  const canFetch = navigator.onLine && Boolean(localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY))
  const snapshot = canFetch ? await captureSnapshot() : null
  if (!snapshot && !hasLocalClass()) {
    localClassName.value = ''
    localClassError.value = ''
    localClassOpen.value = true
    return
  }
  if (!snapshot) ensureLocalBoard()
  setMode('local')
  navigate('board')
}

/** 首次进入本地模式：按输入的班级名建本地班级，随后进入看板 */
function submitLocalClass(): void {
  const name = localClassName.value.trim()
  if (!name) {
    localClassError.value = '请输入班级名称'
    return
  }
  createLocalClass(name)
  localClassOpen.value = false
  setMode('local')
  navigate('board')
}

interface Entry {
  key: string
  title: string
  desc: string
  icon: string
  color: string
  gradient?: string
  badge?: string
  disabled?: boolean
  run: () => void
}

const entries = computed<Entry[]>(() => [
  {
    key: 'new',
    title: '登录班级',
    desc: '用班级码登录。填写授权码可按权限管理看板。',
    icon: 'mdi-key-variant',
    color: 'primary',
    gradient: 'gradient-new',
    badge: 'NEW',
    run: () => navigate('bind'),
  },
  {
    key: 'local',
    title: '使用本地模式',
    desc: '免登录，断网也能用。之后登录可连接班级云端。',
    icon: 'mdi-harddisk',
    color: 'success',
    gradient: 'gradient-registered',
    run: () => {
      void enterLocalMode()
    },
  },
  {
    key: 'admin',
    title: '后台管理面板',
    desc: '可注册新班级并配置授权码',
    icon: 'mdi-view-dashboard-edit-outline',
    color: 'info',
    run: () => {
      window.open(ADMIN_PANEL_URL, '_blank', 'noopener')
    },
  },
])

const actions = [
  {
    key: 'bind',
    title: '使用班级码登录',
    icon: 'mdi-key-variant',
    run: () => navigate('bind'),
  },
  {
    key: 'token',
    title: '输入设备令牌',
    icon: 'mdi-shield-key-outline',
    run: () => {
      tokenError.value = ''
      tokenOpen.value = true
    },
  },

  {
    key: 'board',
    title: hasToken.value ? '我已绑定，直接进入' : '进入作业看板',
    icon: 'mdi-monitor-dashboard',
    run: () => {
      if (hasToken.value) navigate('board')
      else navigate('bind')
    },
  },
]

function handleEntry(entry: Entry): void {
  if (entry.disabled) {
    snack.text = '请先完成设备登录'
    snack.color = 'warning'
    snack.show = true
    return
  }
  entry.run()
}

/** 校验令牌是否有效：请求 /device/me，成功即写入本地 */
async function submitToken(): Promise<void> {
  if (tokenLoading.value) return
  const token = tokenInput.value.trim()
  if (!token) {
    tokenError.value = '请粘贴设备令牌'
    return
  }
  tokenLoading.value = true
  tokenError.value = ''
  const previous = localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY)
  localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, token)
  try {
    await getData('/device/me')
    window.location.href = ROUTES.board
  } catch (e) {
    if (previous) localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, previous)
    else localStorage.removeItem(DEVICE_TOKEN_STORAGE_KEY)
    tokenError.value = e instanceof Error ? e.message : '令牌无效或已失效'
  } finally {
    tokenLoading.value = false
  }
}

onMounted(() => {
  window.addEventListener('online', () => { offline.value = false })
  window.addEventListener('offline', () => { offline.value = true })
  void loadAppVersion()
})
</script>
<style scoped>
.welcome-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: var(--bg-page-accent), var(--bg-page);
  color: var(--text-1);
}

.welcome-content {
  max-width: 1000px;
  margin-inline: auto;
  padding: clamp(18px, 4vw, 48px) clamp(16px, 4vw, 32px) calc(68px + env(safe-area-inset-bottom));
}

.welcome-hero {
  padding: clamp(22px, 5vw, 50px);
  border: 1px solid var(--border-strong);
  border-radius: var(--r-xl);
  background: radial-gradient(ellipse at 100% 0%, var(--brand-soft), transparent 68%), var(--bg-card);
}

.welcome-brand {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: var(--fs-base);
  font-weight: 750;
  letter-spacing: 0.04em;
}

.brand-logo {
  width: 42px;
  height: 42px;
  border-radius: var(--r-xs);
  box-shadow: var(--shadow-sm);
}

.welcome-hero h1 {
  margin: 16px 0 8px;
  font-size: clamp(1.95rem, 5.8vw, 3.15rem);
  line-height: 1.18;
  letter-spacing: -0.035em;
}

.welcome-hero p,
.desktop-card p {
  max-width: 40rem;
  color: var(--text-2);
  font-size: var(--fs-md);
  line-height: 1.65;
}

.welcome-offline,
.mode-section {
  margin-top: clamp(18px, 4vw, 28px);
}

.mode-section h2 {
  margin-bottom: 10px;
  font-size: var(--fs-lg);
}

.mode-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.mode-button {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: 12px;
  align-items: center;
  width: 100%;
  min-height: 96px;
  padding: 16px;
  border: 1px solid var(--border-strong);
  border-radius: var(--r-md);
  background: var(--bg-card);
  color: var(--text-1);
  text-align: start;
  cursor: pointer;
}

.mode-button--new {
  border-color: color-mix(in srgb, var(--brand-2) 43%, var(--border-strong));
  background: color-mix(in srgb, var(--brand-soft) 52%, var(--bg-card));
}

.mode-button--admin {
  grid-column: 1 / -1;
  min-height: 70px;
}

.mode-button:hover {
  border-color: var(--brand-2);
  background: var(--bg-hover);
}

.mode-button:focus-visible {
  outline: 2px solid var(--brand-2);
  outline-offset: 3px;
}

.mode-title,
.mode-description {
  display: block;
}

.mode-title {
  font-weight: 750;
}

.mode-description {
  margin-top: 4px;
  color: var(--text-2);
  font-size: var(--fs-sm);
  line-height: 1.5;
}

.mode-icon {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: var(--r-xs);
  background: var(--bg-card-sub);
  color: var(--text-2);
}

.mode-button--new .mode-icon {
  background: var(--grad-brand-btn);
  color: white;
}

.mode-arrow { color: var(--text-2); }

.desktop-card {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  margin-top: 20px;
  padding: 16px;
  border: 1px solid var(--border-strong);
  border-radius: var(--r-md);
  background: var(--bg-card-sub);
}

.desktop-card h2 { font-size: var(--fs-base); }
.desktop-card p { margin-top: 4px; font-size: var(--fs-sm); }
.desktop-card h2 span {
  display: inline-block;
  margin-inline-start: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--brand-soft);
  color: var(--text-2);
  font-size: var(--fs-2xs);
  white-space: nowrap;
}

.welcome-options {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 14px;
}

.welcome-options :deep(.v-btn),
.desktop-download { min-height: 44px; }

@media (max-width: 620px) {
  .mode-grid { grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .mode-button { min-height: 74px; padding: 12px; }
  .desktop-card { grid-template-columns: auto minmax(0, 1fr); align-items: start; }
  .desktop-download { grid-column: 2; justify-self: start; }
  .welcome-options { gap: 0; }
  .welcome-options :deep(.v-btn) { padding-inline: 8px; }
}
</style>
