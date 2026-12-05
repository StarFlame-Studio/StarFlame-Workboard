import axios from 'axios'

/**
 * 星焰通行证（Starflame Passport）客户端。
 * 后台登录页在「当前页」直接向通行证换取验证码与 JWT，全程不跳转。
 */
const PASSPORT_API_BASE =
  (import.meta.env.VITE_PASSPORT_API_BASE as string | undefined)?.trim() || 'https://user.starflameleap.com/api'

/** 备用地址：新域名刚上线时，个别运营商/旧设备的 DNS 还没同步，主地址会直接连不上 */
const PASSPORT_API_FALLBACK =
  (import.meta.env.VITE_PASSPORT_API_FALLBACK as string | undefined)?.trim() || 'https://user.yanhuoyiyou.cn/api'

const client = axios.create({ baseURL: PASSPORT_API_BASE, timeout: 15000 })
const fallbackClient = axios.create({ baseURL: PASSPORT_API_FALLBACK, timeout: 15000 })

/** 只有「完全没有响应」（DNS 失败、连接被拒、CORS 被拦）才值得换备用地址重试一次 */
function isNetworkFailure(error: unknown): boolean {
  return axios.isAxiosError(error) && !error.response
}

/**
 * 先打主地址；连不上就换备用地址再试一次。
 * 两次都连不上时抛出第一次的错误，交给 messageOf 显示「无法连接…」。
 */
async function withFallback<T>(call: (c: ReturnType<typeof axios.create>) => Promise<T>): Promise<T> {
  try {
    return await call(client)
  } catch (error) {
    if (!isNetworkFailure(error) || PASSPORT_API_FALLBACK === PASSPORT_API_BASE) throw error
    try {
      return await call(fallbackClient)
    } catch {
      throw error
    }
  }
}

export const PASSPORT_HOME_URL = 'https://user.starflameleap.com'

interface PassportEnvelope<T> {
  code: number
  message: string
  data: T
}

export interface PassportUserInfo {
  id: string
  email: string
  nickname?: string | null
  avatarUrl?: string | null
  hasPassword?: boolean | null
}

export interface PassportVerifyResult {
  token: string
  userInfo: PassportUserInfo
}

function messageOf(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const body = error.response?.data as
      | { message?: string; details?: { retryAfter?: number }; data?: { retryAfter?: number } }
      | undefined
    if (body?.message) return body.message
    if (!error.response) return '无法连接星焰通行证服务，请检查网络后重试'
  }
  return error instanceof Error && error.message ? error.message : fallback
}

/** 通行证返回的 userInfo 用 snake_case，转成后台习惯的 camelCase */
export function normalizeUserInfo(raw: Record<string, unknown> | undefined): PassportUserInfo {
  return {
    id: String(raw?.id ?? ''),
    email: String(raw?.email ?? ''),
    nickname: (raw?.nickname as string | null | undefined) ?? null,
    avatarUrl:
      (raw?.avatar_url as string | null | undefined) ?? (raw?.avatarUrl as string | null | undefined) ?? null,
    hasPassword:
      (raw?.has_password as boolean | undefined) ?? (raw?.hasPassword as boolean | undefined) ?? null,
  }
}

/**
 * 发送邮箱验证码（通行证侧同一邮箱 60 秒一次）
 * captchaVerifyParam 由阿里云验证码 2.0 滑块回调提供，通行证后端会强制校验。
 */
export async function sendPassportCode(email: string, captchaVerifyParam?: string): Promise<void> {
  try {
    const body: { email: string; captchaVerifyParam?: string } = { email }
    if (captchaVerifyParam) body.captchaVerifyParam = captchaVerifyParam
    await withFallback((c) => c.post<PassportEnvelope<unknown>>('/passport/send-code', body))
  } catch (error) {
    throw new Error(messageOf(error, '验证码发送失败，请稍后重试'))
  }
}

/** 用邮箱 + 验证码换取通行证 JWT */
export async function verifyPassportCode(email: string, code: string): Promise<PassportVerifyResult> {
  try {
    const response = await withFallback((c) =>
      c.post<PassportEnvelope<PassportVerifyResult>>('/passport/verify-code', { email, code }),
    )
    const data = response.data?.data
    if (!data?.token) throw new Error('星焰通行证未返回有效令牌')
    return { token: data.token, userInfo: normalizeUserInfo(data.userInfo as unknown as Record<string, unknown>) }
  } catch (error) {
    throw new Error(messageOf(error, '验证失败，请稍后重试'))
  }
}

/**
 * 用邮箱 + 密码换取通行证 JWT。
 * 账号未设密码时通行证返回 400「邮箱或密码不正确」，需提示用户先用验证码登录再设置密码。
 */
export async function loginPassportPassword(email: string, password: string): Promise<PassportVerifyResult> {
  try {
    const response = await withFallback((c) =>
      c.post<PassportEnvelope<PassportVerifyResult>>('/passport/login-password', { email, password }),
    )
    const data = response.data?.data
    if (!data?.token) throw new Error('星焰通行证未返回有效令牌')
    return { token: data.token, userInfo: normalizeUserInfo(data.userInfo as unknown as Record<string, unknown>) }
  } catch (error) {
    throw new Error(messageOf(error, '登录失败，请稍后重试'))
  }
}
