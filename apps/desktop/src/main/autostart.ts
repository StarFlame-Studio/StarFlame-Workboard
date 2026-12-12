import { app } from 'electron'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * 开机自启动。Windows 走 app.setLoginItemSettings（注册表 Run 项），
 * Linux 上 Electron 的 setLoginItemSettings 是空操作，需要自己写 freedesktop 自启文件：
 *   ~/.config/autostart/starflame-workboard.desktop
 *
 * 两个 Linux 细节：
 * - AppImage 的进程可执行文件在临时挂载目录里，必须用 $APPIMAGE 指向用户磁盘上的
 *   真实文件，否则重启后 Exec 指向已卸载的 mount 路径；
 * - AppImage 更新时 electron-updater 会原地替换该文件，所以 $APPIMAGE 路径在升级后仍然有效。
 */

const DESKTOP_FILE = 'starflame-workboard.desktop'

function autostartDir(): string {
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'autostart')
}

function autostartPath(): string {
  return join(autostartDir(), DESKTOP_FILE)
}

/** 可执行文件真实路径：AppImage 优先用 $APPIMAGE，其余用当前进程 */
function executablePath(): string {
  const appImage = process.env.APPIMAGE
  if (appImage && appImage.length > 0) return appImage
  try {
    return app.getPath('exe')
  } catch {
    return process.execPath
  }
}

/** freedesktop Exec 需要给含空格的路径加引号 */
function quoteExec(path: string): string {
  return /\s/.test(path) ? '"' + path.replace(/"/g, '\\"') + '"' : path
}

function readWindowsAutostart(): boolean {
  try {
    return app.getLoginItemSettings().openAtLogin
  } catch {
    return false
  }
}

export function getAutostart(): boolean {
  if (process.platform === 'linux') return existsSync(autostartPath())
  return readWindowsAutostart()
}

export function setAutostart(enabled: boolean): boolean {
  if (process.platform !== 'linux') {
    try {
      app.setLoginItemSettings({ openAtLogin: enabled, args: ['--autostart'] })
    } catch {
      // 写注册表失败时保持原状，由调用方读回真实状态
    }
    return readWindowsAutostart()
  }

  const path = autostartPath()
  try {
    if (!enabled) {
      if (existsSync(path)) rmSync(path)
      return false
    }
    mkdirSync(dirname(path), { recursive: true })
    const entry = [
      '[Desktop Entry]',
      'Type=Application',
      'Version=1.0',
      'Name=星焰作业板',
      'Comment=教室作业看板',
      'Exec=' + quoteExec(executablePath()) + ' --autostart',
      'Terminal=false',
      'StartupNotify=false',
      'X-GNOME-Autostart-enabled=true',
      '',
    ].join('\n')
    writeFileSync(path, entry, 'utf8')
    return true
  } catch (err) {
    console.warn('[autostart] 写入自启文件失败：', err instanceof Error ? err.message : err)
    return getAutostart()
  }
}
