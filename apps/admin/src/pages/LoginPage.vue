<template>
  <div class="login-wrap d-flex align-center justify-center">
    <div class="login-aura login-aura--1" />
    <div class="login-aura login-aura--2" />
    <div class="login-aura login-aura--3" />

    <div class="login-inner">
      <div class="login-brand">
        <img class="brand-logo" :src="logoUrl" alt="星焰作业板" />
        <h1 class="login-title">星焰作业板</h1>
        <p class="login-subtitle">管 理 后 台</p>
      </div>

      <v-card class="login-card" max-width="460" width="100%" variant="flat">
        <v-card-item class="text-center pt-7 pb-0">
          <v-card-title class="text-h6 font-weight-bold">登录你的账号</v-card-title>
          <v-card-subtitle class="login-card-sub">{{ subtitle }}</v-card-subtitle>
        </v-card-item>

        <v-card-text class="px-7 pb-7">
        <v-form @submit.prevent="submit">
          <div class="login-tabs">
            <button
              class="login-tab"
              :class="{ 'is-active': mode === 'passport' }"
              type="button"
              @click="switchMode('passport')"
            >
              验证码登录
            </button>
            <button
              class="login-tab"
              :class="{ 'is-active': mode === 'password' }"
              type="button"
              @click="switchMode('password')"
            >
              密码登录
            </button>
          </div>

          <template v-if="mode === 'passport'">
            <v-text-field
              v-model="email"
              autofocus
              autocomplete="email"
              class="mb-2"
              label="邮箱"
              prepend-inner-icon="mdi-email-outline"
              type="email"
            />

            <div class="code-row">
              <v-text-field
                v-model="code"
                class="code-field"
                inputmode="numeric"
                label="邮箱验证码"
                maxlength="6"
                prepend-inner-icon="mdi-lock-check-outline"
              />
              <!-- onclick 由阿里云验证码 SDK 自己绑定，这里不能再挂 @click 否则会重复触发 -->
              <v-btn
                id="captcha-button"
                class="code-btn"
                :disabled="!canSendCode || !captchaReady"
                :loading="sending"
                size="large"
                variant="tonal"
              >
                {{ countdown > 0 ? '重新获取' + countdown + 's' : '获取验证码' }}
              </v-btn>
            </div>

            <div class="code-hint">验证码会发送到该邮箱，5 分钟内有效；仅已加入管理员名单的邮箱可以登录。</div>
          </template>

          <template v-else-if="mode === 'password'">
            <v-text-field
              v-model="email"
              autofocus
              autocomplete="email"
              class="mb-2"
              label="邮箱"
              prepend-inner-icon="mdi-email-outline"
              type="email"
            />

            <div class="password-row">
              <v-text-field
                v-model="passportPassword"
                class="password-field"
                autocomplete="current-password"
                label="登录密码"
                prepend-inner-icon="mdi-lock-outline"
                :type="showPassword ? 'text' : 'password'"
              />
              <v-btn
                class="peek-btn"
                size="large"
                variant="text"
                @click="showPassword = !showPassword"
              >
                {{ showPassword ? '隐藏' : '显示' }}
              </v-btn>
            </div>

            <div class="code-hint">
              使用星焰通行证的登录密码。还没有设置密码？先用验证码登录，
              <a :href="PASSPORT_HOME_URL + '/password'" rel="noopener" target="_blank">去通行证设置</a>。
            </div>
          </template>

          <template v-else>
            <v-text-field
              v-model="account"
              autofocus
              autocomplete="username"
              class="mb-2"
              label="账号或邮箱"
              prepend-inner-icon="mdi-account-outline"
            />
            <v-text-field
              v-model="password"
              autocomplete="current-password"
              label="密码"
              prepend-inner-icon="mdi-lock-outline"
              type="password"
            />
            <div class="code-hint">旧的账号密码仍可登录，但登录后必须绑定一个星焰通行证才能继续使用后台。</div>
          </template>

          <v-alert v-if="captchaError && !error" class="mb-4" density="compact" type="warning" variant="tonal">
            {{ captchaError }}
          </v-alert>
          <v-alert v-if="error" class="mb-4" density="compact" type="error" variant="tonal">{{ error }}</v-alert>

          <v-btn
            block
            color="primary"
            :disabled="!canSubmit"
            :loading="loading"
            size="large"
            type="submit"
            variant="flat"
          >
            登录管理后台
          </v-btn>

          <div class="mode-switch">
            <v-btn v-if="mode !== 'legacy'" size="small" variant="text" @click="switchMode('legacy')">
              使用旧账号密码登录
            </v-btn>
            <v-btn v-else size="small" variant="text" @click="switchMode('passport')">
              返回星焰通行证登录
            </v-btn>
          </div>

          <p class="login-provider">
            🔒 账号服务由
            <a :href="PASSPORT_HOME_URL" rel="noopener" target="_blank">星焰通行证 (Starflame Passport)</a>
            提供
          </p>
        </v-form>
        </v-card-text>
      </v-card>

      <p class="login-foot">课堂大屏 · 作业与考试看板</p>
    </div>

    <!-- 阿里云验证码 2.0 挂载点：popup 模式下滑块以 fixed 遮罩居中弹出 -->
    <div id="captcha-container" class="captcha-holder" aria-hidden="true" />
  </div>
</template>

<script setup lang="ts">
import logoUrl from '@/assets/logo.svg'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { PASSPORT_HOME_URL, loginPassportPassword, sendPassportCode, verifyPassportCode } from '@/lib/passport'
import {
  CAPTCHA_PREFIX,
  CAPTCHA_SCENE_ID,
  destroyCaptcha,
  loadCaptchaScript,
  type CaptchaInstance,
} from '@/lib/captcha'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const mode = ref<'passport' | 'password' | 'legacy'>('passport')
const email = ref('')
const code = ref('')
const account = ref('')
const password = ref('')
const passportPassword = ref('')
const showPassword = ref(false)
const loading = ref(false)
const sending = ref(false)
const error = ref('')
const countdown = ref(0)
const captchaReady = ref(false)
const captchaError = ref('')
let captchaInstance: CaptchaInstance | null = null
let timer: ReturnType<typeof setInterval> | null = null

const emailValid = computed(() => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim()))
const canSendCode = computed(() => !sending.value && countdown.value === 0 && emailValid.value)
const subtitle = computed(() => {
  if (mode.value === 'passport') return '用星焰通行证邮箱接收验证码即可登录'
  if (mode.value === 'password') return '用星焰通行证邮箱与密码直接登录'
  return '使用旧的账号或邮箱密码登录，登录后需绑定星焰通行证'
})
const canSubmit = computed(() => {
  if (loading.value) return false
  if (mode.value === 'legacy') return account.value.trim().length > 0 && password.value.length > 0
  if (mode.value === 'password') return emailValid.value && passportPassword.value.length > 0
  return emailValid.value && /^\d{6}$/.test(code.value.trim())
})

function startCountdown(seconds = 60): void {
  countdown.value = seconds
  if (timer) clearInterval(timer)
  timer = setInterval(() => {
    countdown.value -= 1
    if (countdown.value <= 0 && timer) {
      clearInterval(timer)
      timer = null
      countdown.value = 0
    }
  }, 1000)
}

onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
  timer = null
  destroyCaptcha(captchaInstance)
  captchaInstance = null
})

function switchMode(next: 'passport' | 'password' | 'legacy'): void {
  mode.value = next
  error.value = ''
}

/**
 * 真正发信。返回值会回传给阿里云 SDK 的 captchaVerifyCallback.bizResult。
 * 滑块点击 → SDK 弹窗 → 用户拖动通过 → 这里带 captchaVerifyParam 调通行证。
 */
async function doSendCode(captchaVerifyParam: string): Promise<boolean> {
  if (!canSendCode.value) return false
  error.value = ''
  sending.value = true
  try {
    await sendPassportCode(email.value.trim().toLowerCase(), captchaVerifyParam)
    startCountdown(60)
    return true
  } catch (e) {
    error.value = e instanceof Error ? e.message : '验证码发送失败'
    return false
  } finally {
    sending.value = false
  }
}

onMounted(() => {
  loadCaptchaScript()
    .then(() => {
      const init = window.initAliyunCaptcha
      if (typeof init !== 'function') throw new Error('CAPTCHA_SDK_UNAVAILABLE')
      return init({
        SceneId: CAPTCHA_SCENE_ID,
        prefix: CAPTCHA_PREFIX,
        mode: 'popup',
        element: '#captcha-container',
        button: '#captcha-button',
        language: 'cn',
        captchaVerifyCallback: async (captchaVerifyParam: string) => {
          const ok = await doSendCode(captchaVerifyParam)
          if (!ok) {
            // 发送失败时让滑块回到待验证状态，便于用户重试
            if (captchaInstance?.reInitCaptcha) captchaInstance.reInitCaptcha()
            else captchaInstance?.refresh?.()
          }
          return { captchaResult: ok, bizResult: ok }
        },
        getInstance: (instance) => {
          captchaInstance = instance
        },
        onError: (err) => {
          console.warn('[captcha] init error', err)
        },
      })
    })
    .then(() => {
      captchaReady.value = true
      captchaError.value = ''
    })
    .catch((err) => {
      console.warn('[captcha] load failed', err)
      captchaReady.value = false
      captchaError.value = '安全验证组件加载失败，请刷新页面后重试'
    })
})

async function submit(): Promise<void> {
  if (loading.value) return
  error.value = ''
  loading.value = true
  try {
    if (mode.value === 'legacy') {
      const user = await auth.login(account.value.trim(), password.value)
      // 老账号首次登录必须绑定通行证，未绑定时由 store 写入标记，绑定页接管
      window.location.replace(user.passportBound === false ? '/bind' : '/')
      return
    }
    if (mode.value === 'password') {
      if (!emailValid.value) throw new Error('请输入正确的邮箱地址')
      if (passportPassword.value.length === 0) throw new Error('请输入登录密码')
      const verified = await loginPassportPassword(
        email.value.trim().toLowerCase(),
        passportPassword.value,
      )
      await auth.loginWithPassport(verified.token)
      window.location.replace('/')
      return
    }
    if (!emailValid.value) throw new Error('请输入正确的邮箱地址')
    if (!/^\d{6}$/.test(code.value.trim())) throw new Error('请输入 6 位数字验证码')
    const verified = await verifyPassportCode(email.value.trim().toLowerCase(), code.value.trim())
    await auth.loginWithPassport(verified.token)
    window.location.replace('/')
  } catch (e) {
    error.value = e instanceof Error ? e.message : '登录失败'
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
/* 暖色氛围底 + 三团光晕（对齐「焰火益游」登录页） */
.login-wrap {
  position: relative;
  min-height: 100vh;
  overflow: hidden;
  padding: 48px 20px 32px;
  background: linear-gradient(180deg, #fff6d8 0%, #fff1e2 42%, #ffe4d4 100%);
}

.login-aura {
  position: absolute;
  border-radius: 50%;
  filter: blur(60px);
  pointer-events: none;
}

.login-aura--1 {
  width: 78vw;
  height: 46vh;
  max-width: 760px;
  top: -16vh;
  left: 50%;
  transform: translateX(-50%);
  background: radial-gradient(circle, rgba(255, 206, 102, 0.75) 0%, rgba(255, 222, 150, 0) 70%);
}

.login-aura--2 {
  width: 90vw;
  height: 40vh;
  max-width: 860px;
  bottom: -18vh;
  left: -8vw;
  background: radial-gradient(circle, rgba(255, 145, 110, 0.55) 0%, rgba(255, 170, 140, 0) 70%);
}

.login-aura--3 {
  width: 60vw;
  height: 34vh;
  right: -12vw;
  bottom: -6vh;
  background: radial-gradient(circle, rgba(255, 176, 140, 0.45) 0%, rgba(255, 190, 160, 0) 70%);
}

.login-inner {
  position: relative;
  z-index: 1;
  width: 100%;
  max-width: 460px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 22px;
}

.login-brand {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.brand-logo {
  width: 64px;
  height: 64px;
  border-radius: 17px;
  box-shadow: 0 10px 26px rgba(244, 81, 30, 0.3);
}

.login-title {
  font-size: 32px;
  font-weight: 800;
  letter-spacing: 2px;
  margin: 6px 0 0;
  background-image: linear-gradient(100deg, #ff8a1f 0%, #f0430a 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

.login-subtitle {
  margin: 0;
  font-size: 13px;
  letter-spacing: 2px;
  color: #a08e7d;
}

.login-card {
  border-radius: 28px !important;
  box-shadow: 0 22px 56px rgba(190, 120, 60, 0.16), 0 2px 6px rgba(190, 120, 60, 0.06) !important;
  border: 1px solid rgba(255, 255, 255, 0.7) !important;
  background: #ffffff !important;
}

.login-card-sub {
  font-size: 13px !important;
  opacity: 0.7;
  line-height: 1.5;
}

/* 登录方式切换：验证码 / 密码 双 tab */
.login-tabs {
  display: flex;
  gap: 4px;
  padding: 4px;
  margin-bottom: 16px;
  border-radius: 12px;
  background: #fdf3e7;
  border: 1px solid #f6e3cf;
}

.login-tab {
  flex: 1;
  height: 38px;
  border: none;
  border-radius: 9px;
  background: transparent;
  color: #9a7a5f;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.18s ease, color 0.18s ease, box-shadow 0.18s ease;
}

.login-tab:hover {
  color: #e8621a;
}

.login-tab.is-active {
  background: #fff;
  color: #e8621a;
  box-shadow: 0 1px 3px rgba(190, 120, 60, 0.16);
}

/* 密码行：输入框自适应，显示按钮定宽 */
.password-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.password-field {
  flex: 1 1 auto;
  min-width: 0;
}

.peek-btn {
  flex: 0 0 auto;
  height: 48px;
  min-width: 62px;
  letter-spacing: 0;
  font-size: 13px;
  white-space: nowrap;
}

/* 验证码行：输入框自适应，按钮定宽，窄屏自动换行 */
.code-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.code-field {
  flex: 1 1 auto;
  min-width: 0;
}

.code-btn {
  flex: 0 0 auto;
  /* 与 v-text-field 默认高度对齐，避免按钮比输入框高一截 */
  height: 48px;
  min-width: 116px;
  padding: 0 14px;
  letter-spacing: 0;
  font-size: 14px;
  white-space: nowrap;
}

/* 阿里云验证码 popup 模式的挂载点，不占据布局 */
.captcha-holder {
  display: none;
}

.code-hint {
  margin: 8px 0 18px;
  font-size: 12.5px;
  line-height: 1.5;
  color: #a08e7d;
}

.mode-switch {
  display: flex;
  justify-content: center;
  margin-top: 6px;
}

.login-provider {
  margin: 16px 0 0;
  text-align: center;
  font-size: 12.5px;
  line-height: 1.6;
  color: #a89787;
}

.login-provider a {
  color: #e8621a;
  text-decoration: none;
  font-weight: 600;
}

.login-provider a:hover {
  text-decoration: underline;
}

.login-foot {
  margin: 0;
  font-size: 12.5px;
  letter-spacing: 1px;
  color: #a89787;
}

@media (max-width: 420px) {
  .code-row {
    flex-wrap: wrap;
  }

  .code-btn {
    width: 100%;
    height: 44px;
  }

  .password-row {
    flex-wrap: wrap;
  }

  .peek-btn {
    height: 44px;
  }
}
</style>
