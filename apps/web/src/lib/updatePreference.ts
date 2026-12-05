/**
 * 桌面端「静默自动更新」开关。
 *
 * 关闭后：发现新版本只在设置页 / 托盘里提示，不自动下载、不自动重启；
 * 想更新时手动点「下载更新」→「立即安装」即可。
 *
 * 存储分两处：
 * - 本机设置（localStorage `sf.setting.update.silentAutoDownload`），刷新不丢；
 * - 桌面主进程的 `update-prefs.json`，这样在首页还没打开设置页时，更新检查也能按上次的选择走。
 *   渲染进程只在启动时和用户改开关时推一次，主进程落盘。
 */
import { desktopBridge } from './platform/desktop'
import { localSettings, writeLocalSetting } from './localSettings'

export const SILENT_UPDATE_KEY = 'update.silentAutoDownload'

/** 默认开启：教室机器本来就该静默更新 */
export function silentUpdateEnabled(): boolean {
  return localSettings.value[SILENT_UPDATE_KEY] !== false
}

let lastPushed: boolean | null = null

/** 把当前选择推给桌面主进程（网页端没有主进程，直接跳过） */
export function applySilentUpdatePreference(): void {
  const bridge = desktopBridge
  if (!bridge?.update.setSilentAuto) return
  const enabled = silentUpdateEnabled()
  if (lastPushed === enabled) return
  void bridge.update
    .setSilentAuto(enabled)
    .then(() => {
      lastPushed = enabled
    })
    .catch(() => undefined)
}

/** 用户切换开关 */
export function setSilentUpdateEnabled(enabled: boolean): void {
  writeLocalSetting(SILENT_UPDATE_KEY, enabled !== false)
  lastPushed = null
  applySilentUpdatePreference()
}

/** 启动时同步一次：主进程文件可能与本机设置不一致（换设备、清缓存） */
export function initSilentUpdatePreference(): void {
  // 主进程有值就让它先落地，再以本机设置为准覆盖，避免两边长期不一致
  const bridge = desktopBridge
  if (bridge?.update.silentAuto) {
    void bridge.update
      .silentAuto()
      .then((prefs) => {
        if (localSettings.value[SILENT_UPDATE_KEY] === undefined) {
          // 本机还没有这项设置：沿用主进程里的选择
          writeLocalSetting(SILENT_UPDATE_KEY, prefs.silentAutoDownload !== false)
        }
        lastPushed = null
        applySilentUpdatePreference()
      })
      .catch(() => applySilentUpdatePreference())
    return
  }
  applySilentUpdatePreference()
}
