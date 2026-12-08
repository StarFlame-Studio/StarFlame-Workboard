import { app, BrowserWindow, ipcMain, screen } from 'electron'
import { join } from 'node:path'
import { readJson, writeJson } from './store'
import { showMainWindow } from './tray'
import { getMainWindow } from './window'

/**
 * 桌面端常驻悬浮球：一个无边框透明小窗，贴在屏幕边缘，
 * 点一下向内展开扇形菜单（作业看板 / 布置作业 / 随机点名 / 计时器 / 秒表）。
 * 默认关闭，由设置页开关控制；配置与位置落盘在 userData/floating.json。
 */

export const FLOATING_ITEMS = ['board', 'homework', 'random', 'timer', 'stopwatch'] as const
export type FloatingKind = (typeof FLOATING_ITEMS)[number]

export interface FloatingSubject {
  id: string
  name: string
}

interface StoredFloating {
  enabled: boolean
  items: string[]
  x?: number
  y?: number
}

type Corner = 'lt' | 'rt' | 'lb' | 'rb'

const COLLAPSED = 64
const EXPANDED = 380
const HALF = 32
const EDGE = 8
const SNAP = 56
const CONFIG_FILE = 'floating.json'

let win: BrowserWindow | null = null
let expanded = false
let subjects: FloatingSubject[] = []
let dragStart: { winX: number; winY: number; x: number; y: number } | null = null
let stored: StoredFloating = { enabled: false, items: [...FLOATING_ITEMS] }

const iconSvg = `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="sfg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFA53A"/><stop offset="1" stop-color="#F4511E"/></linearGradient></defs><rect width="64" height="64" rx="15" fill="#1A1310"/><path fill="url(#sfg)" d="M18 14c.8 5.8 2.8 7.8 8.6 8.6-5.8.8-7.8 2.8-8.6 8.6-.8-5.8-2.8-7.8-8.6-8.6 5.8-.8 7.8-2.8 8.6-8.6z"/><rect x="29" y="20" width="25" height="6" rx="3" fill="url(#sfg)"/><rect x="17" y="34" width="37" height="6" rx="3" fill="#F7E9DC" opacity=".58"/><rect x="17" y="44" width="21" height="6" rx="3" fill="#F7E9DC" opacity=".3"/></svg>`

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" />
<style>
html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden;user-select:none;
  font-family:system-ui,"Microsoft YaHei",sans-serif}
#orb{position:absolute;width:56px;height:56px;border-radius:50%;background:radial-gradient(circle at 32% 28%,#3a2a20,#140e0b 72%);
  border:1px solid rgba(255,165,58,.45);box-shadow:0 10px 28px rgba(0,0,0,.45),0 0 0 4px rgba(26,19,16,.28);
  display:grid;place-items:center;cursor:pointer;touch-action:none;transition:transform .14s ease}
#orb:active{transform:scale(.94)}
#orb svg{width:38px;height:38px;pointer-events:none;filter:drop-shadow(0 2px 6px rgba(244,81,30,.35))}
.arc-btn{position:absolute;width:78px;min-height:66px;padding:8px 4px;border-radius:18px;border:1px solid rgba(255,165,58,.34);
  background:rgba(26,19,16,.95);color:#F7E9DC;font-size:12px;display:flex;flex-direction:column;align-items:center;
  justify-content:center;gap:4px;cursor:pointer;box-shadow:0 10px 30px rgba(0,0,0,.4);opacity:0;transform:scale(.72);
  transition:opacity .16s ease,transform .16s ease;pointer-events:none}
body.open .arc-btn{opacity:1;transform:scale(1);pointer-events:auto}
.glyph{font-size:17px;line-height:1;color:#FFB264}
#subjects{position:absolute;width:238px;padding:10px;border-radius:20px;background:rgba(20,15,12,.97);
  border:1px solid rgba(255,165,58,.3);display:none;grid-template-columns:1fr 1fr;gap:8px;max-height:252px;
  overflow:auto;box-shadow:0 14px 40px rgba(0,0,0,.5)}
#subjects.show{display:grid}
#subjects button{padding:9px 6px;border-radius:12px;border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.06);
  color:#F7E9DC;font-size:12px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#empty{position:absolute;color:#f7e9dc;font-size:12px;opacity:.6;display:none}
</style></head><body>
<div id="orb" title="星焰作业板">${iconSvg}</div>
<div id="subjects"></div>
<div id="empty">还没有科目</div>
<script>
const ORB=56,GAP=8,SIZE=380,R=126
const LEGEND={board:['▦','作业看板'],homework:['✎','布置作业'],random:['⟳','随机点名'],timer:['⏱','计时器'],stopwatch:['⏲','秒表']}
const ARC={lt:0,rt:90,rb:180,lb:270}
const api=window.sfFloating
const orb=document.getElementById('orb')
const subjectsEl=document.getElementById('subjects')
const emptyEl=document.getElementById('empty')
let corner='lt',items=[],subjects=[],expanded=false,subjectsOpen=false
let dragging=false,moved=false,startX=0,startY=0

function place(){
  orb.style.left=(corner.indexOf('l')===0?GAP:SIZE-ORB-GAP)+'px'
  orb.style.top=(corner.indexOf('t')===1?GAP:SIZE-ORB-GAP)+'px'
  placeSubjects()
}

function placeSubjects(){
  const left=corner.indexOf('l')===0?96:SIZE-96-238
  const top=corner.indexOf('t')===1?96:SIZE-96-252
  subjectsEl.style.left=left+'px'
  subjectsEl.style.top=top+'px'
}

function clearArc(){
  document.querySelectorAll('.arc-btn').forEach(el=>el.remove())
}

function renderArc(){
  clearArc()
  if(!expanded||subjectsOpen) return
  const list=items.filter(k=>LEGEND[k])
  const cx=orb.offsetLeft+ORB/2, cy=orb.offsetTop+ORB/2
  list.forEach((kind,i)=>{
    const span=list.length>1?58/(list.length-1):0
    const deg=ARC[corner]+14+(list.length>1?span*i:29)
    const a=deg*Math.PI/180
    const el=document.createElement('button')
    el.className='arc-btn'
    el.innerHTML='<span class="glyph">'+LEGEND[kind][0]+'</span><span>'+LEGEND[kind][1]+'</span>'
    el.style.left=(cx+Math.cos(a)*R-39)+'px'
    el.style.top=(cy+Math.sin(a)*R-33)+'px'
    el.addEventListener('click',ev=>{ev.stopPropagation();choose(kind)})
    document.body.appendChild(el)
  })
}

function renderSubjects(){
  subjectsEl.innerHTML=''
  subjects.forEach(sub=>{
    const b=document.createElement('button')
    b.textContent=sub.name
    b.title=sub.name
    b.addEventListener('click',ev=>{ev.stopPropagation();act('homework',sub.id)})
    subjectsEl.appendChild(b)
  })
  emptyEl.style.display=subjects.length?'none':'block'
  emptyEl.style.left=(corner.indexOf('l')===0?110:SIZE-160)+'px'
  emptyEl.style.top=(corner.indexOf('t')===1?110:SIZE-150)+'px'
}

function openSubjects(){
  subjectsOpen=true
  document.body.classList.remove('open')
  clearArc()
  renderSubjects()
  subjectsEl.classList.add('show')
}

function closeAll(){
  subjectsOpen=false
  expanded=false
  document.body.classList.remove('open')
  subjectsEl.classList.remove('show')
  emptyEl.style.display='none'
  clearArc()
}

function toggle(){
  if(subjectsOpen){closeAll();api.setExpanded(false);return}
  const want=!expanded
  api.setExpanded(want).then(v=>{
    expanded=v
    document.body.classList.toggle('open',v&&!subjectsOpen)
    renderArc()
  })
}

function act(kind,subjectId){
  api.action(kind,subjectId).then(()=>closeAll())
}

function choose(kind){
  if(kind==='homework'){openSubjects();return}
  act(kind)
}

function applyConfig(cfg){
  corner=cfg.corner||'lt'
  items=Array.isArray(cfg.items)?cfg.items:[]
  subjects=Array.isArray(cfg.subjects)?cfg.subjects:[]
  if(cfg.expanded){expanded=true;document.body.classList.add('open')}
  else{closeAll()}
  place()
  renderArc()
}

orb.addEventListener('pointerdown',e=>{
  if(e.button!==0)return
  if(expanded){toggle();return}
  dragging=true;moved=false;startX=e.screenX;startY=e.screenY
  orb.setPointerCapture(e.pointerId)
  api.beginDrag(startX,startY)
})
orb.addEventListener('pointermove',e=>{
  if(!dragging)return
  if(Math.abs(e.screenX-startX)+Math.abs(e.screenY-startY)>3) moved=true
  if(moved) api.dragTo(e.screenX,e.screenY)
})
orb.addEventListener('pointerup',e=>{
  if(!dragging)return
  dragging=false
  if(moved){
    api.endDrag().then(r=>{corner=r.corner;place();renderArc()})
  }else{
    toggle()
  }
})
api.onConfig(applyConfig)
api.init().then(applyConfig)
</script></body></html>`

function sanitizeItems(items: unknown): string[] {
  if (!Array.isArray(items)) return [...FLOATING_ITEMS]
  const picked = FLOATING_ITEMS.filter((kind) => items.includes(kind))
  return picked.length ? picked : [...FLOATING_ITEMS]
}

function sanitizeSubjects(list: unknown): FloatingSubject[] {
  if (!Array.isArray(list)) return []
  return list
    .filter((item): item is FloatingSubject => {
      return typeof item === 'object' && item !== null && typeof (item as FloatingSubject).id === 'string' && typeof (item as FloatingSubject).name === 'string'
    })
    .slice(0, 40)
    .map((item) => ({ id: item.id, name: item.name.slice(0, 24) }))
}

function primaryArea(): Electron.Rectangle {
  return screen.getPrimaryDisplay().workArea
}

function centerOf(winBounds: Electron.Rectangle): { x: number; y: number } {
  return { x: Math.round(winBounds.x + winBounds.width / 2), y: Math.round(winBounds.y + winBounds.height / 2) }
}

function computeCorner(x: number, y: number): Corner {
  const display = screen.getDisplayNearestPoint({ x, y })
  const wa = display.workArea
  const left = x < wa.x + wa.width / 2
  const top = y < wa.y + wa.height / 2
  return ((left ? 'l' : 'r') + (top ? 't' : 'b')) as Corner
}

function currentCenter(): { x: number; y: number } {
  if (win) return centerOf(win.getBounds())
  const wa = primaryArea()
  if (typeof stored.x === 'number' && typeof stored.y === 'number') return { x: stored.x, y: stored.y }
  return { x: wa.x + wa.width - 48, y: wa.y + wa.height - 48 }
}

function boundsFor(expandedNow: boolean): Electron.Rectangle {
  const { x, y } = currentCenter()
  const corner = computeCorner(x, y)
  if (!expandedNow) {
    return { x: Math.round(x - HALF), y: Math.round(y - HALF), width: COLLAPSED, height: COLLAPSED }
  }
  const x0 = corner.startsWith('l') ? x - HALF : x - (EXPANDED - HALF)
  const y0 = corner.endsWith('t') ? y - HALF : y - (EXPANDED - HALF)
  return { x: Math.round(x0), y: Math.round(y0), width: EXPANDED, height: EXPANDED }
}

function pushConfig(): void {
  if (!win || win.isDestroyed()) return
  win.webContents.send('floating:config', {
    corner: computeCorner(currentCenter().x, currentCenter().y),
    items: stored.items,
    subjects,
    expanded,
  })
}

function applyExpanded(next: boolean): boolean {
  expanded = next
  if (win && !win.isDestroyed()) {
    win.setBounds(boundsFor(next), false)
    if (next) win.showInactive()
  }
  return expanded
}

function createWindow(): void {
  if (win && !win.isDestroyed()) return
  const bounds = boundsFor(false)
  win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: COLLAPSED,
    height: COLLAPSED,
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/floating.js'),
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
    },
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(true)
  win.once('ready-to-show', () => win?.showInactive())
  win.on('closed', () => {
    win = null
  })
  void win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
}

function destroyWindow(): void {
  expanded = false
  if (win && !win.isDestroyed()) win.destroy()
  win = null
}

function forwardAction(kind: string, subjectId?: string): void {
  const send = (attempt: number): void => {
    const main = getMainWindow()
    if (!main || main.isDestroyed()) {
      if (attempt === 0) {
        showMainWindow()
        setTimeout(() => send(1), 800)
      }
      return
    }
    if (!main.isVisible()) main.show()
    main.focus()
    main.webContents.send('sf:floating:action', { kind, subjectId })
  }
  applyExpanded(false)
  showMainWindow()
  send(0)
}

function snapCenter(): { x: number; y: number } {
  const center = currentCenter()
  const display = screen.getDisplayNearestPoint(center)
  const wa = display.workArea
  let { x, y } = center
  const margin = HALF + EDGE
  if (Math.abs(x - wa.x) < SNAP) x = wa.x + margin
  if (Math.abs(wa.x + wa.width - x) < SNAP) x = wa.x + wa.width - margin
  if (Math.abs(y - wa.y) < SNAP) y = wa.y + margin
  if (Math.abs(wa.y + wa.height - y) < SNAP) y = wa.y + wa.height - margin
  x = Math.min(Math.max(x, wa.x + margin), wa.x + wa.width - margin)
  y = Math.min(Math.max(y, wa.y + margin), wa.y + wa.height - margin)
  return { x: Math.round(x), y: Math.round(y) }
}

function persist(): void {
  const center = currentCenter()
  stored = { ...stored, x: center.x, y: center.y }
  writeJson(CONFIG_FILE, stored)
}

function registerIpc(): void {
  ipcMain.handle('floating:init', () => ({
    corner: computeCorner(currentCenter().x, currentCenter().y),
    items: stored.items,
    subjects,
    expanded,
  }))
  ipcMain.handle('floating:set-expanded', (_e, want: boolean) => applyExpanded(Boolean(want)))
  ipcMain.on('floating:drag-begin', (_e, point: { x: number; y: number }) => {
    if (!win) return
    const b = win.getBounds()
    dragStart = { winX: b.x, winY: b.y, x: point.x, y: point.y }
  })
  ipcMain.on('floating:drag-move', (_e, point: { x: number; y: number }) => {
    if (!win || !dragStart) return
    win.setPosition(Math.round(dragStart.winX + point.x - dragStart.x), Math.round(dragStart.winY + point.y - dragStart.y), false)
  })
  ipcMain.handle('floating:drag-end', () => {
    dragStart = null
    if (!win) return { corner: 'lt' as Corner }
    const center = snapCenter()
    win.setBounds({ x: center.x - HALF, y: center.y - HALF, width: COLLAPSED, height: COLLAPSED }, false)
    persist()
    return { corner: computeCorner(center.x, center.y) }
  })
  ipcMain.handle('floating:action', (_e, payload: { kind?: string; subjectId?: string }) => {
    const kind = String(payload?.kind ?? '')
    if (!FLOATING_ITEMS.includes(kind as FloatingKind)) return false
    forwardAction(kind, payload?.subjectId)
    return true
  })

  ipcMain.handle('sf:floating:configure', (_e, config: { enabled?: boolean; items?: unknown }) => {
    applyConfig(config)
    return true
  })
  ipcMain.handle('sf:floating:subjects', (_e, list: unknown) => {
    subjects = sanitizeSubjects(list)
    pushConfig()
    return true
  })
}

function applyConfig(config: { enabled?: boolean; items?: unknown }): void {
  stored = {
    ...stored,
    enabled: typeof config.enabled === 'boolean' ? config.enabled : stored.enabled,
    items: sanitizeItems(config.items ?? stored.items),
  }
  writeJson(CONFIG_FILE, stored)
  if (stored.enabled) {
    createWindow()
    pushConfig()
  } else {
    destroyWindow()
  }
}

export function initFloating(): void {
  stored = readJson<StoredFloating>(CONFIG_FILE, { enabled: false, items: [...FLOATING_ITEMS] })
  stored.items = sanitizeItems(stored.items)
  registerIpc()
  screen.on('display-metrics-changed', () => {
    if (!win) return
    win.setBounds(boundsFor(expanded), false)
  })
  if (stored.enabled) {
    createWindow()
    pushConfig()
  }
}

export function destroyFloating(): void {
  destroyWindow()
}
