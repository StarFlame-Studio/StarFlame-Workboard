/**
 * 更新悬浮窗的预加载脚本：只暴露一个动作通道。
 *
 * 页面是 data: URL 加载的静态 HTML（无 nodeIntegration），点击按钮后
 * 通过这个桥把 'now' | 'auto' | 'later' 交给主进程处理。
 */
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('sfUpdatePopup', {
  action: (name: string): void => {
    if (name === 'now' || name === 'auto' || name === 'later') {
      ipcRenderer.send('sf:update:popup:action', name)
    }
  },
})
