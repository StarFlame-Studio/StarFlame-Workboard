<template>
  <div class="login-wrap d-flex align-center justify-center">
    <div class="login-aura login-aura--1" />
    <div class="login-aura login-aura--2" />
    <div class="login-aura login-aura--3" />

    <div class="login-inner">
      <div class="login-brand">
        <img class="brand-logo" :src="logoUrl" alt="星焰作业板" />
        <h1 class="login-title">绑定星焰通行证</h1>
        <p class="login-subtitle">还差最后一步</p>
      </div>

      <v-card class="login-card" max-width="460" width="100%" variant="flat">
        <v-card-item class="text-center pt-7 pb-0">
          <v-card-title class="text-h6 font-weight-bold">绑定一个星焰通行证</v-card-title>
          <v-card-subtitle class="login-card-sub">
            旧账号「{{ accountName }}」还没有绑定星焰通行证，绑定后才能继续使用管理后台。
          </v-card-subtitle>
        </v-card-item>

        <v-card-text class="px-7 pb-7">
          <v-form @submit.prevent="submit">
            <v-text-field
              v-model="email"
              autofocus
              autocomplete="email"
              class="mb-2"
              label="星焰通行证邮箱"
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
              <v-btn
                class="code-btn"
                :disabled="!canSendCode"
                :loading="sending"
                size="large"
                variant="tonal"
                @click="handleSendCode"
              >
                {{ countdown > 0 ? countdown + ' 秒后重发' : '获取验证码' }}
              </v-btn>
            </div>

            <div class="code-hint">
              验证码会发送到该邮箱。绑定后该通行证即可直接登录管理后台，绑定关系由超级管理员维护。
            </div>

            <v-alert v-if="error" class="mb-4" density="compact" type="error" variant="tonal">{{ error }}</v-alert>

            <v-btn block color="primary" :disabled="!canSubmit" :loading="loading" size="large" type="submit" variant="flat">
              完成绑定
            </v-btn>

            <div class="mode-switch">
              <v-btn size="small" variant="text" @click="cancel">退出，换个账号登录</v-btn>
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
  </div>
</template>

<script setup lang="ts">
import logoUrl from '@/assets/logo.svg'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { PASSPORT_HOME_URL, sendPassportCode, verifyPassportCode } from '@/lib/passport'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const accountName = ref(auth.user?.name || auth.user?.username || '当前账号')

// 绑定页是独立入口，store 里还没有用户信息，先拉一次把账号名补上
onMounted(async () => {
  if (!auth.user) await auth.loadMe()
  const user = auth.user
  if (user) accountName.value = user.name || user.username || '当前账号'
})
const email = ref('')
const code = ref('')
const loading = ref(false)
const sending = ref(false)
const error = ref('')
const countdown = ref(0)
let timer: ReturnType<typeof setInterval> | null = null

const emailValid = computed(() => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim()))
const canSendCode = computed(() => !sending.value && countdown.value === 0 && emailValid.value)
const canSubmit = computed(() => !loading.value && emailValid.value && /^\d{6}$/.test(code.value.trim()))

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
})

async function handleSendCode(): Promise<void> {
  if (!canSendCode.value) return
  error.value = ''
  sending.value = true
  try {
    await sendPassportCode(email.value.trim().toLowerCase())
    startCountdown(60)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '验证码发送失败'
  } finally {
    sending.value = false
  }
}

async function submit(): Promise<void> {
  if (loading.value) return
  error.value = ''
  if (!emailValid.value) {
    error.value = '请输入正确的邮箱地址'
    return
  }
  if (!/^\d{6}$/.test(code.value.trim())) {
    error.value = '请输入 6 位数字验证码'
    return
  }
  loading.value = true
  try {
    const verified = await verifyPassportCode(email.value.trim().toLowerCase(), code.value.trim())
    await auth.bindPassport(verified.token)
    window.location.replace('/')
  } catch (e) {
    error.value = e instanceof Error ? e.message : '绑定失败'
  } finally {
    loading.value = false
  }
}

function cancel(): void {
  auth.clear()
  window.location.replace('/login')
}
</script>

<style scoped>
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
  font-size: 28px;
  font-weight: 800;
  letter-spacing: 1px;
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
  line-height: 1.6;
  white-space: normal;
}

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
  letter-spacing: 0;
  font-size: 14px;
  white-space: nowrap;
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
}
</style>
