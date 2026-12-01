import jwt from 'jsonwebtoken'
import { env } from '../env.js'

/** 星焰通行证签发的 JWT payload（HS256，issuer/audience 由通行证后端固定） */
export interface PassportPayload {
  /** 通行证用户 ID（uuid v4） */
  sub: string
  email: string
  iat?: number
  exp?: number
}

export interface PassportIdentity {
  passportUserId: string
  email: string
}

/**
 * 校验通行证 JWT。
 * 与通行证后端 `src/lib/jwt.js` 保持同一套约束：HS256 + 固定 issuer/audience + 必须带 sub。
 * 校验失败统一抛错，由调用方转成 401/403，绝不返回半可信信息。
 */
export function verifyPassportToken(token: string): PassportIdentity {
  const payload = jwt.verify(token, env.passport.jwtSecret, {
    algorithms: ['HS256'],
    issuer: env.passport.jwtIssuer,
    audience: env.passport.jwtAudience,
  }) as PassportPayload

  const passportUserId = typeof payload?.sub === 'string' ? payload.sub.trim() : ''
  const email = typeof payload?.email === 'string' ? payload.email.trim().toLowerCase() : ''
  if (!passportUserId || !email) throw new Error('通行证令牌缺少身份信息')
  return { passportUserId, email }
}

/**
 * 从请求里取出通行证 JWT。
 * 必须优先读请求体：这两个接口的 Authorization 头装的是作业板自己的 access token
 * （绑定接口还要靠它做 requireUser 鉴权），拿去校验通行证签名只会白跑一次验签。
 */
export function pickPassportToken(req: {
  headers: Record<string, unknown>
  body?: unknown
}): string {
  const body = req.body as { token?: unknown; passportToken?: unknown } | undefined
  const fromBody = body?.passportToken ?? body?.token
  if (typeof fromBody === 'string' && fromBody.trim() !== '') return fromBody.trim()
  const header = String(req.headers.authorization ?? '')
  if (header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim()
  return ''
}
