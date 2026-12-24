import { contextBridge, ipcRenderer } from 'electron'

/** 常驻悬浮窗自己的 preload：只暴露悬浮球需要的最小能力 */
export interface FloatingSubject {
  id: string
  name: string
}

export interface FloatingInit {
  corner: 'lt' | 'rt' | 'lb' | 'rb'
  side: 'left' | 'right'
  orbX: number
  orbY: number
  items: string[]
  subjects: FloatingSubject[]
  expanded: boolean
  scale: number
}

export interface FloatingGeometry {
  side: 'left' | 'right'
  orbX: number
  orbY: number
}

const api = {
  init: () => ipcRenderer.invoke('floating:init') as Promise<FloatingInit>,
  setExpanded: (expanded: boolean) =>
    ipcRenderer.invoke('floating:set-expanded', expanded) as Promise<
      FloatingGeometry & { expanded: boolean; corner: FloatingInit['corner'] }
    >,
  /** 鼠标不传坐标（主进程读系统光标）；触屏传触点屏幕坐标 */
  beginDrag: (x?: number, y?: number) => ipcRenderer.send('floating:drag-begin', { x, y }),
  /** 触屏拖动中的触点屏幕坐标 */
  dragTo: (x: number, y: number) => ipcRenderer.send('floating:drag-move', { x, y }),
  endDrag: (x?: number, y?: number) =>
    ipcRenderer.invoke(
      'floating:drag-end',
      Number.isFinite(x) && Number.isFinite(y) ? { x, y } : undefined,
    ) as Promise<{ corner: FloatingInit['corner']; clicked: boolean }>,
  cancelDrag: () => ipcRenderer.send('floating:drag-cancel'),
  action: (kind: string, subjectId?: string) =>
    ipcRenderer.invoke('floating:action', { kind, subjectId }) as Promise<boolean>,
  onConfig: (cb: (cfg: FloatingInit, staged?: boolean) => void) => {
    const handler = (_e: unknown, cfg: FloatingInit, staged?: boolean): void => cb(cfg, Boolean(staged))
    ipcRenderer.on('floating:config', handler)
    return () => ipcRenderer.removeListener('floating:config', handler)
  },
  /** 展开/收起前把新几何暂存好的回执：主进程收到后才改窗口尺寸，避免旧坐标画一帧 */
  configReady: () => ipcRenderer.send('floating:config-ready'),
}

contextBridge.exposeInMainWorld('sfFloating', api)

export type SfFloatingApi = typeof api
