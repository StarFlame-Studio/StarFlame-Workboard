import mysql from 'mysql2/promise'
import { drizzle } from 'drizzle-orm/mysql2'
import { env } from '../env.js'
import { logger } from '../logger.js'
import * as schema from './schema.js'

export const pool = mysql.createPool({
  uri: env.databaseUrl,
  // Drizzle 绑定日期参数时使用 UTC 字面量（toISOString）；MySQL 会话默认是
  // +08:00，会把 UTC 字面量当成本地时间比较，导致定时通知整体延后 8 小时。
  // 连接统一使用 UTC 会话 + UTC 解析，保证读写和比较一致；界面仍按本地时区展示。
  timezone: 'Z',
  connectionLimit: env.dbPoolLimit,
  maxIdle: env.dbPoolLimit,
  idleTimeout: 60_000,
  keepAliveInitialDelay: 10_000,
  waitForConnections: true,
  enableKeepAlive: true,
})

pool.on('connection', (connection) => {
  // mysql2/promise 的 pool 'connection' 事件运行时仍传出底层回调式 Connection，
  // 这里必须用回调，不能对返回值调用 .catch()。类型声明是 Promise 包装，故做一次收窄。
  const raw = connection as unknown as {
    query: (sql: string, callback: (err: unknown) => void) => unknown
  }
  raw.query("SET time_zone = '+00:00'", (err) => {
    if (err) logger.error({ err }, '设置数据库会话时区失败')
  })
})

export const db = drizzle(pool, { schema, mode: 'default' })

export async function pingDatabase(): Promise<boolean> {
  try {
    await pool.query('SELECT 1')
    return true
  } catch {
    return false
  }
}
