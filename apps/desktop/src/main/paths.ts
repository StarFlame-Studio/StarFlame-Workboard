import { app } from 'electron'
import { join } from 'node:path'

const IS_LINUX = process.platform === 'linux'

/** 窗口 / 托盘图标文件名：Windows 用 .ico，Linux 用 512px .png（打包后放 resources 下） */
export const ICON_FILE = IS_LINUX ? 'icon.png' : 'icon.ico'

/** 内置前端产物目录：打包后在 resources/renderer，开发时在 apps/desktop/renderer */
export const RENDERER_DIR = app.isPackaged
  ? join(process.resourcesPath, 'renderer')
  : join(__dirname, '../../renderer')

/** 窗口图标（打包后由 extraResources 放到 resources/icon.ico|icon.png） */
export const ICON_PATH = app.isPackaged
  ? join(process.resourcesPath, ICON_FILE)
  : join(__dirname, '../../build/' + ICON_FILE)

/** 本地缓存目录：看板快照、窗口状态等，比浏览器 IndexedDB 更抗清理 */
export const CACHE_DIR = join(app.getPath('userData'), 'cache')
