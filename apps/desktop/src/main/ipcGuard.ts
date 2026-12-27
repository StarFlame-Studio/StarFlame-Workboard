import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'

let installed = false

/**
 * 只允许内置页面调用主进程 IPC。
 *
 * 主窗口/工具窗/悬浮球/通知与更新弹窗都由本应用创建；站外页面在 web-contents-created
 * 里已经被阻止导航和新窗口。这里再做一层 sender 校验，避免将来新增 webview、
 * 自定义协议页面或误加载远端内容时直接获得 preload 暴露的特权接口。
 */
function isTrustedSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame
  if (!frame || frame !== event.sender.mainFrame) return false
  const url = frame.url
  return url.startsWith('app://local/') || url.startsWith('data:text/html')
}

export function installIpcSenderGuard(): void {
  if (installed) return
  installed = true

  const originalHandle = ipcMain.handle.bind(ipcMain) as (
    channel: string,
    listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
  ) => void
  const originalOn = ipcMain.on.bind(ipcMain) as (
    channel: string,
    listener: (event: IpcMainEvent, ...args: unknown[]) => void,
  ) => unknown

  (ipcMain as unknown as {
    handle: (
      channel: string,
      listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
    ) => void
  }).handle = (channel, listener) => {
    originalHandle(channel, (event, ...args) => {
      if (!isTrustedSender(event)) {
        throw new Error('拒绝来自非内置页面的 IPC 调用：' + channel)
      }
      return listener(event, ...args)
    })
  }

  (ipcMain as unknown as {
    on: (channel: string, listener: (event: IpcMainEvent, ...args: unknown[]) => void) => unknown
  }).on = (channel, listener) => {
    return originalOn(channel, (event: IpcMainEvent, ...args) => {
      if (!isTrustedSender(event)) return
      listener(event, ...args)
    })
  }
}
