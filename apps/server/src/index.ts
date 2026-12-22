import http from 'node:http'
import { createApp } from './app.js'
import { env } from './env.js'
import { logger } from './logger.js'
import { pingDatabase } from './db/index.js'
import { initSocket } from './realtime/socket.js'
import { warmupTimeSync } from './lib/ntp.js'
import { warmupHitokotoPool } from './services/hitokotoPool.js'
import { startNoticeScheduler } from './services/noticeScheduler.js'
import { startBellOffsetScheduler } from './services/bellOffsetScheduler.js'
import { initRedis } from './services/redis.js'
import { initCacheSync } from './services/cache.js'
import { initPresenceSync } from './services/devicePresence.js'

const app = createApp()
const server = http.createServer(app)
// Nginx 到上游使用 keepalive 长连接，Node 默认 5 秒空闲超时容易与 Nginx 竞争导致偶发重连延迟
server.keepAliveTimeout = 65_000
server.headersTimeout = 66_000

async function start(): Promise<void> {
  // 先连 Redis：限流/缓存失效/在线状态/实时广播都依赖它；连不上会自动退化为单实例模式
  await initRedis()
  await Promise.all([initCacheSync(), initPresenceSync()])
  await initSocket(server)

  // 启动即校准一次阿里云 NTP，避免首个 /public/time 请求等待超时
  warmupTimeSync()

  // 启动即在后台补满一言缓存池，大屏首屏不必等一次补池
  warmupHitokotoPool()

  // 启动定时通知调度器：到点自动把定时通知发布到大屏
  const stopScheduler = env.schedulerEnabled ? startNoticeScheduler() : () => undefined
  // 启动自动时间偏移调度器：开启后每天按增量自动累加课铃偏移
  const stopBellOffset = env.schedulerEnabled ? startBellOffsetScheduler() : () => undefined

  server.listen(env.port, () => {
    logger.info('星焰作业板 API 已启动: http://127.0.0.1:' + env.port + '/api/health')
  })

  pingDatabase().then((ok) => {
    if (ok) {
      logger.info('数据库连接正常')
    } else {
      logger.warn('数据库连接失败，请检查 DATABASE_URL（服务仍已启动）')
    }
  })

  function shutdown(signal: string): void {
    logger.info('收到 ' + signal + '，正在关闭服务')
    stopScheduler()
    stopBellOffset()
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(1), 8000).unref()
  }

  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
}

void start()
