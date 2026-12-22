import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { API_PREFIX } from '@starflame/shared'
import { env } from './env.js'
import { errorHandler, notFoundHandler } from './middleware/errors.js'
import healthRouter from './routes/health.js'
import authRouter from './routes/auth.js'
import adminRouter from './routes/admin.js'
import deviceRouter from './routes/device.js'
import feedbackRouter from './routes/feedback.js'
import boardRouter from './routes/board.js'
import whiteboardRouter from './routes/whiteboard.js'
import miscRouter from './routes/misc.js'
import publicRouter from './routes/public.js'
import ttsRouter from './routes/tts.js'
import votesRouter from './routes/votes.js'
import weatherRouter from './routes/weather.js'
import onboardingRouter from './routes/onboarding.js'

export function createApp() {
  const app = express()

  if (env.trustProxy) app.set('trust proxy', 1)
  app.disable('x-powered-by')

  const corsOptions = {
    origin(origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) {
      // 不在白名单时不抛错，只是不下发 CORS 头，浏览器自然拦截
      callback(null, !origin || env.corsOrigins.includes(origin))
    },
    credentials: true,
    maxAge: 86400,
  }

  // 健康探针是最高频接口（客户端节点测速/心跳），提前挂载并跳过 body 解析等无关中间件，
  // 只保留 CORS，避免跨域探测拿不到响应；该接口自身不需要请求体与安全响应头。
  app.use(API_PREFIX + '/health', cors(corsOptions), healthRouter)

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: false,
    }),
  )

  app.use(cors(corsOptions))

  // 背景图已改为本机设置（不上传），但旧版本客户端仍可能把 5MB 壁纸 data URL（约 6.8MB）随设置提交，留出余量
  app.use(express.json({ limit: '8mb' }))
  app.use(express.urlencoded({ extended: false }))

  app.use(API_PREFIX + '/auth', authRouter)
  app.use(API_PREFIX + '/admin', adminRouter)
  app.use(API_PREFIX + '/device', deviceRouter)
  // 手写板接口先于 /board 挂载，避免落入 /board 的鉴权链重复执行；路径仍为 /api/board/whiteboard/:key
  app.use(API_PREFIX + '/board/whiteboard', whiteboardRouter)
  app.use(API_PREFIX + '/board', boardRouter)
  app.use(API_PREFIX + '/feedback', feedbackRouter)
  app.use(API_PREFIX + '/votes', votesRouter)
  app.use(API_PREFIX + '/misc', miscRouter)
  app.use(API_PREFIX + '/public', publicRouter)
  app.use(API_PREFIX + '/tts', ttsRouter)
  app.use(API_PREFIX + '/weather', weatherRouter)
  app.use(API_PREFIX + '/onboarding', onboardingRouter)

  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}
