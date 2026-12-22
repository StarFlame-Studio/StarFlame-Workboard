/**
 * 动态壁纸（本地上传视频）解析与工具。
 *
 * 上传流程：
 *   File → 校验类型/大小 → <video> 解析元数据（分辨率、时长）→ 截取一帧作为封面
 *   → 视频 Blob 存 IndexedDB（background.videoData）、元数据存本机设置（background.videoInfo）。
 *
 * 看板和设置页预览用 URL.createObjectURL(blob) 播放视频：静音、循环、object-fit: cover。
 * 封面图（poster）会作为封面/兜底画面；液态玻璃处于 SVG 模式时可直接折射实时视频，
 * WebGL 共享画布不感知视频帧，只使用封面图作为折射采样源。
 */

/** 单个视频壁纸的大小上限 */
export const VIDEO_WALLPAPER_MAX_BYTES = 100 * 1024 * 1024
/** 超过这个体积给出卡顿提示（但仍然允许上传） */
export const VIDEO_WALLPAPER_RECOMMEND_BYTES = 30 * 1024 * 1024
/** 视频文件选择框可接受的 MIME（浏览器优先支持 MP4(H.264) 与 WebM） */
export const VIDEO_WALLPAPER_ACCEPT = 'video/mp4,video/webm,video/ogg'

const EXTENSION_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  ogg: 'video/ogg',
  mov: 'video/quicktime',
}

export interface VideoWallpaperInfo {
  name: string
  mime: string
  size: number
  width: number
  height: number
  duration: number
  /** 首帧封面（JPEG data URL），解析或解码失败时可能为空 */
  poster: string
  updatedAt: number
}

export function isBlobValue(value: unknown): value is Blob {
  return typeof Blob !== 'undefined' && value instanceof Blob
}

/** 从本机设置里容错解析视频壁纸元数据（对象或 JSON 字符串） */
export function parseVideoWallpaperInfo(raw: unknown): VideoWallpaperInfo | null {
  let value: unknown = raw
  if (typeof raw === 'string') {
    if (!raw.trim()) return null
    try {
      value = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const obj = value as Record<string, unknown>
  const width = Number(obj.width)
  const height = Number(obj.height)
  const duration = Number(obj.duration)
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) return null
  if (!Number.isFinite(duration) || duration <= 0) return null
  const size = Number(obj.size)
  const updatedAt = Number(obj.updatedAt)
  return {
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 120) : '本地视频',
    mime: typeof obj.mime === 'string' ? obj.mime : '',
    size: Number.isFinite(size) && size > 0 ? size : 0,
    width,
    height,
    duration,
    poster: typeof obj.poster === 'string' && obj.poster.startsWith('data:image/') ? obj.poster : '',
    updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : 0,
  }
}

/**
 * 判断上传的文件是不是视频，并给出用于解析的 MIME。
 * Windows 下面有些 MP4 的 file.type 会是空或 application/octet-stream，需要回退看扩展名。
 */
export function resolveVideoMime(file: File): string {
  const declared = (file.type || '').toLowerCase()
  if (declared.startsWith('video/')) return declared
  if (declared && declared !== 'application/octet-stream') return ''
  const ext = file.name.toLowerCase().split('.').pop() ?? ''
  return EXTENSION_MIME[ext] ?? ''
}

export function formatVideoDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '00:00'
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const remain = total % 60
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60)
    return hours + ':' + String(minutes % 60).padStart(2, '0') + ':' + String(remain).padStart(2, '0')
  }
  return String(minutes).padStart(2, '0') + ':' + String(remain).padStart(2, '0')
}

export function formatVideoSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024)
    return (mb >= 10 ? Math.round(mb) : Math.round(mb * 10) / 10) + ' MB'
  }
  return Math.max(1, Math.round(bytes / 1024)) + ' KB'
}

/** 把当前视频帧画到 canvas 并转成 JPEG data URL，用作封面与兜底 */
export function captureVideoPosterFrame(video: HTMLVideoElement, maxWidth = 640): string {
  const width = video.videoWidth
  const height = video.videoHeight
  if (!width || !height) return ''
  try {
    const scale = Math.min(1, maxWidth / width)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')
    if (!context) return ''
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.82)
  } catch {
    return ''
  }
}

function waitForMediaEvent(
  video: HTMLVideoElement,
  event: 'loadedmetadata' | 'loadeddata' | 'seeked',
  timeoutMs: number,
  failureMessage: string,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      video.removeEventListener(event, onOk)
      video.removeEventListener('error', onError)
      if (error) reject(error)
      else resolve()
    }
    const onOk = (): void => finish()
    const onError = (): void => finish(new Error(failureMessage))
    const timer = window.setTimeout(() => finish(new Error('解析视频超时，请换一个更小的视频重试')), timeoutMs)
    video.addEventListener(event, onOk)
    video.addEventListener('error', onError)
    if (event === 'loadedmetadata' && video.readyState >= 1) finish()
    else if (event === 'loadeddata' && video.readyState >= 2) finish()
  })
}

/**
 * 解析上传的视频：校验格式与大小、读取宽高/时长、截一帧封面。
 * 解析失败会抛出面向用户的中文错误信息。
 */
export async function parseVideoWallpaper(file: File): Promise<VideoWallpaperInfo> {
  const mime = resolveVideoMime(file)
  if (!mime) throw new Error('请选择视频文件（支持 MP4、WebM）')
  if (file.size > VIDEO_WALLPAPER_MAX_BYTES) throw new Error('视频超过 100MB，请压缩或裁剪后再上传')

  const objectUrl = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  video.setAttribute('playsinline', '')
  try {
    if (!video.canPlayType(mime)) {
      throw new Error('当前浏览器不支持该视频格式，请使用 MP4（H.264）或 WebM')
    }
    video.src = objectUrl
    video.load()
    await waitForMediaEvent(
      video,
      'loadedmetadata',
      12000,
      '无法解析这个视频，请确认文件可正常播放（推荐 MP4 / WebM）',
    )
    const width = video.videoWidth
    const height = video.videoHeight
    const duration = video.duration
    if (!width || !height) throw new Error('无法读取视频尺寸，文件可能已损坏或格式不受支持')
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('无法读取视频时长，文件可能已损坏')

    // 封面解析失败不影响视频作为动态壁纸使用
    let poster = ''
    try {
      if (video.readyState < 2) {
        await waitForMediaEvent(video, 'loadeddata', 8000, '视频解码失败')
      }
      const seekTo = Math.min(0.5, Math.max(0, duration * 0.1))
      if (seekTo > 0.01) {
        video.currentTime = seekTo
        await waitForMediaEvent(video, 'seeked', 5000, '视频封面解析失败')
      }
      poster = captureVideoPosterFrame(video)
    } catch {
      poster = ''
    }

    return {
      name: file.name.slice(0, 120),
      mime,
      size: file.size,
      width,
      height,
      duration,
      poster,
      updatedAt: Date.now(),
    }
  } finally {
    video.pause()
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(objectUrl)
  }
}
