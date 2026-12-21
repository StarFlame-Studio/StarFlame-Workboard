import 'dotenv/config'

function read(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback
  if (value === undefined || value === '') {
    throw new Error('缺少环境变量: ' + name)
  }
  return value
}

const isProd = (process.env.NODE_ENV ?? 'development') === 'production'

export const env = {
  isProd,
  port: Number(process.env.PORT ?? 3002),
  databaseUrl: read('DATABASE_URL', 'mysql://root:root@127.0.0.1:3306/starflame-workboard'),
  jwtSecret: read('JWT_SECRET', 'dev-only-secret-please-change'),
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL ?? '2h',
  refreshTokenDays: Number(process.env.REFRESH_TOKEN_DAYS ?? 30),
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:3031,http://localhost:3032')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  trustProxy: process.env.TRUST_PROXY !== 'false',
  logLevel: process.env.LOG_LEVEL ?? 'info',
  // 星焰通行证（Starflame Passport）：与通行证后端共用同一套 JWT 密钥与签发约束
  passport: {
    apiBase: process.env.PASSPORT_API_BASE ?? 'https://user.starflameleap.com/api',
    jwtSecret: process.env.PASSPORT_JWT_SECRET ?? 'starflame-passport-2026-a7f3c9d1e5b8462f9c0d3a7e1b5f8c24',
    jwtIssuer: process.env.PASSPORT_JWT_ISSUER ?? 'starflame-passport',
    jwtAudience: process.env.PASSPORT_JWT_AUDIENCE ?? 'starflame',
  },
  redisUrl: process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
  // 多入口共享实时层时，pub/sub（缓存失效、在线状态、设备指令、Socket.IO 适配器）可指向同一个 Redis
  redisPubSubUrl: process.env.REDIS_PUBSUB_URL ?? process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
  dbPoolLimit: Number(process.env.DB_POOL_LIMIT ?? 30),
  cacheTtlMs: Number(process.env.BOARD_CACHE_TTL_MS ?? 3000),
  schedulerEnabled: process.env.SCHEDULER_ENABLED !== 'false',
  qiniu: {
    accessKey: process.env.QINIU_ACCESS_KEY ?? '',
    secretKey: process.env.QINIU_SECRET_KEY ?? '',
    bucket: process.env.QINIU_BUCKET ?? '',
    domain: process.env.QINIU_DOMAIN ?? 'oss.yanhuoyiyou.cn',
  },
  // 和风天气：密钥只保存在服务端，前端一律走 /api/weather/now 代理
  qweather: {
    apiKey: process.env.QWEATHER_API_KEY ?? '',
    apiHost: (process.env.QWEATHER_API_HOST ?? 'https://devapi.qweather.com').replace(/\/+$/, ''),
    // GeoAPI：免费开发域名是 geoapi.qweather.com；专属 API Host 把 GeoAPI 挂在 /geo 前缀下
    // （https://{专属host}/geo/v2/city/lookup）。留空时按 apiHost 自动推导，也可显式覆盖。
    geoApiHost: (process.env.QWEATHER_GEO_API_HOST ?? '').replace(/\/+$/, ''),
    cacheTtlMs: Number(process.env.QWEATHER_CACHE_TTL_MS ?? 1_800_000),
  },
}
