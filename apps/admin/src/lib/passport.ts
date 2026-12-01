import axios from 'axios'

/**
 * 星焰通行证（Starflame Passport）客户端。
 * 后台登录页在「当前页」直接向通行证换取验证码与 JWT，全程不跳转。
 */
const PASSPORT_API_BASE =
  (import.meta.env.VITE_PASSPORT_API_BASE as string | undefined)?.trim() || 'https://user.yanhuoyiyou.cn/api'

const client = axios.create({ baseURL: PASSPORT_API_BASE, timeout: 20000 })

export const PASSPORT_HOME_URL = 'https://user.yanhuoyiyou.cn'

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
}

export interface PassportVerifyResult {
  token: string
  userInfo: PassportUserInfo
}

function messageOf(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const body = error.response?.data as { message?: string; details?: { retryAfter?: number } } | undefined
    if (body?.message) return body.message
    if (!error.response) return '无法连接星焰通行证服务，请检查网络后重试'
  }
  return error instanceof Error && error.message ? error.message : fallback
}

/** 发送邮箱验证码（通行证侧同一邮箱 60 秒一次） */
export async function sendPassportCode(email: string): Promise<void> {
  try {
    await client.post<PassportEnvelope<unknown>>('/passport/send-code', { email })
  } catch (error) {
    throw new Error(messageOf(error, '验证码发送失败，请稍后重试'))
  }
}

/** 用邮箱 + 验证码换取通行证 JWT */
export async function verifyPassportCode(email: string, code: string): Promise<PassportVerifyResult> {
  try {
    const response = await client.post<PassportEnvelope<PassportVerifyResult>>('/passport/verify-code', { email, code })
    const data = response.data?.data
    if (!data?.token) throw new Error('星焰通行证未返回有效令牌')
    return data
  } catch (error) {
    throw new Error(messageOf(error, '验证失败，请稍后重试'))
  }
}
