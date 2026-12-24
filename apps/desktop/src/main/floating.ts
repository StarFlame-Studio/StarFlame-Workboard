import { app, BrowserWindow, ipcMain, screen } from 'electron'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { readJson, writeJson } from './store'
import { showMainWindow } from './tray'
import { getMainWindow } from './window'
import { openToolWindow, type ToolKind } from './toolWindow'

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
  /** 悬浮球大小百分比（80–150），缺省 90 */
  scale?: number
}

type Corner = 'lt' | 'rt' | 'lb' | 'rb'
type FloatingSide = 'left' | 'right'
interface FloatingGeometry {
  side: FloatingSide
  orbX: number
  orbY: number
}

const ORB_BASE = 56
const SCALE_MIN = 80
const SCALE_MAX = 150
const SCALE_DEFAULT = 90
const EXPANDED = 380
const EDGE = 8
const SNAP = 56
const CONFIG_FILE = 'floating.json'

let win: BrowserWindow | null = null
let expanded = false
/** 展开/收起前等待渲染进程把新几何“暂存”好的回调，避免窗口先 resize 导致球在旧坐标闪一帧 */
let configReadyWaiters: Array<() => void> = []
let subjects: FloatingSubject[] = []
/** 拖动起点：鼠标用主进程光标坐标；触屏用渲染进程送来的触点屏幕坐标（lastX/lastY 为最新触点） */
let dragStart: {
  winX: number
  winY: number
  x: number
  y: number
  touch: boolean
  lastX: number
  lastY: number
} | null = null
/** 拖动中上一次已应用的窗口坐标，光标没动时不重复 setPosition */
let dragPosition: { x: number; y: number } | null = null
/** 拖动时主进程按约 16ms 的固定节拍移动窗口：鼠标读真实光标，触屏消费最新上报的触点 */
let dragTimer: ReturnType<typeof setInterval> | null = null
/** 鼠标轮询间隔：约 60Hz；Windows 上过高的移动频率会把透明窗口的 SetWindowPos 打满，反而卡顿 */
const DRAG_INTERVAL_MS = 16
/** 位移不超过该值按「点击」处理，避免按下时手抖把球挪走 */
const DRAG_THRESHOLD = 3
/** 触屏手指抖动比鼠标大，阈值放宽，否则轻点会变成挪动 */
const TOUCH_THRESHOLD = 10
let stored: StoredFloating = { enabled: false, items: [...FLOATING_ITEMS] }
/** 小球圆心（屏幕坐标）：展开/收起都围绕它换窗口，避免收起时跳到展开窗口的几何中心 */
let anchor: { x: number; y: number } | null = null
/** 极端情况下窗口一直不可见时，重建一次窗口（每次运行只尝试一次） */
let recreateTried = false
/** Windows 首帧用可聚焦窗口 show() 落屏，500ms 后再收回可聚焦（每次建窗一次） */
let focusableReleased = false
/** 悬浮球大小百分比（80–150）。默认 90%，比最初的 56px 略小 */
let orbScale = SCALE_DEFAULT

function sanitizeScale(value: unknown): number {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return SCALE_DEFAULT
  return Math.min(SCALE_MAX, Math.max(SCALE_MIN, n))
}

function orbSize(): number {
  return Math.round((ORB_BASE * orbScale) / 100)
}

/** 收起态窗口尺寸：球径 + 两侧各 4px 镂空，避免透明窗口裁掉球体描边 */
function collapsedSize(): number {
  return orbSize() + EDGE
}

function halfCollapsed(): number {
  return collapsedSize() / 2
}

const iconSvg = `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="sfg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFA53A"/><stop offset="1" stop-color="#F4511E"/></linearGradient></defs><rect width="64" height="64" rx="15" fill="#1A1310"/><path fill="url(#sfg)" d="M18 14c.8 5.8 2.8 7.8 8.6 8.6-5.8.8-7.8 2.8-8.6 8.6-.8-5.8-2.8-7.8-8.6-8.6 5.8-.8 7.8-2.8 8.6-8.6z"/><rect x="29" y="20" width="25" height="6" rx="3" fill="url(#sfg)"/><rect x="17" y="34" width="37" height="6" rx="3" fill="#F7E9DC" opacity=".58"/><rect x="17" y="44" width="21" height="6" rx="3" fill="#F7E9DC" opacity=".3"/></svg>`

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" />
<style>
html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden;user-select:none;
  touch-action:none;overscroll-behavior:none;-webkit-user-select:none;
  font-family:system-ui,"Microsoft YaHei",sans-serif}
#orb{position:absolute;width:56px;height:56px;box-sizing:border-box;border-radius:50%;background:radial-gradient(circle at 32% 28%,#3a2a20,#140e0b 72%);
  border:1px solid rgba(255,165,58,.45);
  display:grid;place-items:center;cursor:pointer;touch-action:none;-webkit-touch-callout:none;-webkit-user-drag:none;
  transition:opacity .12s ease,transform .14s ease;opacity:0}
#orb:active{transform:scale(.94)}
#orb svg{width:38px;height:38px;pointer-events:none;filter:drop-shadow(0 2px 6px rgba(244,81,30,.35))}
.arc-btn{position:absolute;box-sizing:border-box;width:68px;height:68px;padding:0;border-radius:50%;border:1px solid rgba(255,165,58,.34);
  background:rgba(26,19,16,.95);color:#F7E9DC;font-size:12px;display:flex;flex-direction:column;align-items:center;
  justify-content:center;gap:2px;cursor:pointer;box-shadow:0 10px 30px rgba(0,0,0,.4);opacity:0;
  transform:translate(var(--dx,0px),var(--dy,0px)) scale(.35);
  transition:opacity .18s ease var(--out-delay,0ms),transform .24s cubic-bezier(.4,0,.2,1) var(--out-delay,0ms);
  pointer-events:none;will-change:transform,opacity}
body.open .arc-btn{opacity:1;transform:translate(0,0) scale(1);pointer-events:auto;
  transition:opacity .2s ease var(--in-delay,0ms),transform .3s cubic-bezier(.16,1,.3,1) var(--in-delay,0ms)}
body.closing .arc-btn{opacity:0;transform:translate(var(--dx,0px),var(--dy,0px)) scale(.35);
  transition:opacity .18s ease var(--out-delay,0ms),transform .24s cubic-bezier(.4,0,.2,1) var(--out-delay,0ms)}
.glyph{font-size:15px;line-height:1;color:#FFB264}
#subjects{position:absolute;box-sizing:border-box;width:238px;padding:10px;border-radius:20px;background:rgba(20,15,12,.97);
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
let ORB=56,SIZE=380,scale=90,EDGE=8
const GAP=4
const LEGEND={board:['▦','作业看板'],homework:['✎','布置作业'],random:['⟳','随机点名'],timer:['⏱','计时器'],stopwatch:['⏲','秒表']}
const api=window.sfFloating
const orb=document.getElementById('orb')
const subjectsEl=document.getElementById('subjects')
const emptyEl=document.getElementById('empty')
let corner='lt',side='left',orbX=32,orbY=32,items=[],subjects=[],expanded=false,subjectsOpen=false
let pressed=false,pointerId=0,settled=false,touchPointer=false
let startX=0,startY=0,lastX=0,lastY=0
let toggling=false,lastToggleAt=0,arcKey=''
// 展开/收起只接受一次连点：触屏双指误碰或连续快点不应打开后立刻又被收起
const TOGGLE_COOLDOWN=260

// 触屏触点直接送主进程，由主进程自己按 60Hz 节拍消费最新一点移动窗口：
// 不依赖会受窗口焦点/可见性影响的 requestAnimationFrame，也不会按 120/240Hz 逐条移动透明窗口。

// 收起态窗口 = 球径 + EDGE(8)，展开态 = 380×380：小球统一距外角 GAP(4)。
// 用 CSS 左右/上下吸附到对应屏幕角，窗口缩放期间由浏览器自动贴住，不依赖 JS 重算 innerWidth，避免先跳位再归位。
// 悬浮球大小可在设置里调 80%–150%：主进程会随之收缩/放大窗口，这里同步球的直径与图标
function applyScale(pct){
  const n=Math.round(Number(pct))
  scale=Number.isFinite(n)?Math.max(80,Math.min(150,n)):90
  ORB=Math.round(56*scale/100)
  orb.style.width=ORB+'px';orb.style.height=ORB+'px'
  const icon=orb.firstElementChild
  if(icon){const s=Math.round(38*scale/100);icon.style.width=s+'px';icon.style.height=s+'px'}
}
function place(){
  // 球心在窗口内的真实坐标由主进程随几何一起下发：
  // 收起态在窗口正中；展开态贴左/右边缘、垂直居中于球心（球靠近屏幕上下沿时会被工作区夹住）。
  orb.style.left=Math.round(orbX-ORB/2)+'px'
  orb.style.top=Math.round(orbY-ORB/2)+'px'
  orb.style.right=''
  orb.style.bottom=''
  placeSubjects()
}

function placeSubjects(){
  const left=side==='left'
  const offset=Math.round(ORB/2+14)
  subjectsEl.style.left=left?(orbX+offset)+'px':''
  subjectsEl.style.right=left?'':(SIZE-orbX+offset)+'px'
  const maxTop=Math.max(8,SIZE-264)
  subjectsEl.style.top=Math.round(Math.max(8,Math.min(maxTop,orbY-126)))+'px'
  subjectsEl.style.bottom=''
  const eOffset=Math.round(ORB/2+18)
  emptyEl.style.left=left?(orbX+eOffset)+'px':''
  emptyEl.style.right=left?'':(SIZE-orbX+eOffset)+'px'
  emptyEl.style.top=Math.round(orbY-8)+'px'
  emptyEl.style.bottom=''
}

function clearArc(){
  document.querySelectorAll('.arc-btn').forEach(el=>el.remove())
  arcKey=''
}

// 扇形布局：按钮以球心为圆心、沿指向屏幕内侧的方向展开。
// 左半屏向右展开、右半屏向左展开；球靠近上下沿时自动把扇形旋转/收窄到工作区可用空间内，
// 按钮间距不足时逐步放大半径，保证相邻按钮至少留 8px 间隙且不超出展开窗口。
function menuLayout(list){
  const n=list.length
  const BW=68,BH=68
  const CHORD=BW+8
  const dir=side==='left'?1:-1
  const desired=[0,0,70,110,120,120][Math.min(n,5)]
  const halo=ORB/2+BW/2+8
  const U=Math.max(0,orbY-BH/2-4)
  const D=Math.max(0,SIZE-orbY-BH/2-4)
  const Hx=dir>0?SIZE-4-orbX-BW/2:orbX-BW/2-4
  const edge=dir>0?orbX:SIZE-orbX
  const Cmin=Math.max(0,BW/2+4-edge)
  const toRect=(cx,cy)=>{
    const left=Math.round(Math.max(2,Math.min(SIZE-BW-2,cx-BW/2)))
    const top=Math.round(Math.max(2,Math.min(SIZE-BH-2,cy-BH/2)))
    return {left,top,right:left+BW,bottom:top+BH}
  }
  if(n<=1){
    const r=halo+16
    return {rects:list.map(()=>toRect(orbX+dir*r,orbY))}
  }
  const minR=Math.ceil(halo+16)
  const maxR=Math.max(minR,Math.floor(Math.min(Hx,320)))
  let chosen=null
  for(let r=minR;r<=maxR;r++){
    const A=Cmin>=r?0:Math.acos(Cmin/r)
    const aLo=Math.max(-A,-Math.asin(Math.min(1,U/r)))
    const aHi=Math.min(A,Math.asin(Math.min(1,D/r)))
    const avail=aHi-aLo
    if(avail<=0) continue
    const req=(n-1)*2*Math.asin(Math.min(1,CHORD/(2*r)))
    const span=Math.min(desired,avail)
    if(span<req-1e-6) continue
    const half=span/2
    let c=0
    if(c-half<aLo) c=aLo+half
    if(c+half>aHi) c=aHi-half
    chosen={r,aLo:c-half,aHi:c+half}
    break
  }
  if(!chosen){
    // 极端位置兜底：贴着球内侧排开（窗口边缘会钳制位置）
    const r=Math.max(minR,Math.floor((n-1)*CHORD/Math.PI)+1)
    chosen={r,aLo:-35,aHi:35}
  }
  const r=chosen.r
  const rects=list.map((_,i)=>{
    const a=chosen.aLo+(chosen.aHi-chosen.aLo)*i/(n-1)
    return toRect(orbX+dir*r*Math.cos(a),orbY+r*Math.sin(a))
  })
  return {rects}
}
function renderArc(force){
  if(!expanded||subjectsOpen){clearArc();return}
  const key=side+'|'+orbX+'|'+orbY+'|'+scale+'|'+items.join(',')
  if(!force&&key===arcKey&&document.querySelector('.arc-btn')) return
  clearArc()
  arcKey=key
  const list=items.filter(k=>LEGEND[k])
  const {rects}=menuLayout(list)
  // 展开时按钮从球心由内向外飞出，收起时由外向内收回；按距球心的远近分层延迟
  const ocx=orbX
  const ocy=orbY
  const dists=list.map((_,i)=>Math.hypot(rects[i].left+34-ocx,rects[i].top+34-ocy))
  const tiers=[...new Set(dists.map(d=>Math.round(d)))].sort((a,b)=>a-b)
  list.forEach((kind,i)=>{
    const el=document.createElement('button')
    el.className='arc-btn'
    el.innerHTML='<span class="glyph">'+LEGEND[kind][0]+'</span><span>'+LEGEND[kind][1]+'</span>'
    el.style.left=rects[i].left+'px'
    el.style.top=rects[i].top+'px'
    const cx=rects[i].left+34, cy=rects[i].top+34
    const tier=tiers.indexOf(Math.round(dists[i]))
    el.style.setProperty('--dx',(ocx-cx)+'px')
    el.style.setProperty('--dy',(ocy-cy)+'px')
    el.style.setProperty('--in-delay',(tier*35)+'ms')
    el.style.setProperty('--out-delay',((tiers.length-1-tier)*30)+'ms')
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


function sleep(ms){return new Promise(r=>setTimeout(r,ms))}
function waitForResized(big){
  return new Promise(resolve=>{
    const ok=()=>big?window.innerWidth>=SIZE-1:window.innerWidth<=ORB+EDGE+2
    if(ok()){resolve();return}
    let done=false
    const finish=()=>{
      if(done)return
      done=true
      window.removeEventListener('resize',onResize)
      clearTimeout(timer)
      resolve()
    }
    const onResize=()=>{if(ok())finish()}
    const timer=setTimeout(finish,200)
    window.addEventListener('resize',onResize)
  })
}
async function setExpandedState(next){
  if(next){
    const g=await api.setExpanded(true)
    applyGeometry(g)
    place()
    await waitForResized(true)
    expanded=true
    place()
    renderArc(true)
    // 等窗口尺寸到位后再打开类名，扇形走透明度/缩放过渡，而不是随窗口一起硬弹出来
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    if(expanded&&!subjectsOpen) document.body.classList.add('open')
  }else{
    document.body.classList.remove('open')
    document.body.classList.add('closing')
    await sleep(330)
    const g=await api.setExpanded(false)
    applyGeometry(g)
    place()
    await waitForResized(false)
    expanded=false
    document.body.classList.remove('closing')
    clearArc()
    place()
  }
}
async function toggle(){
  if(toggling||Date.now()-lastToggleAt<TOGGLE_COOLDOWN) return
  toggling=true
  lastToggleAt=Date.now()
  try{
    if(subjectsOpen){
      closeAll()
      const g=await api.setExpanded(false)
      applyGeometry(g)
      place()
      await waitForResized(false)
      place()
    }else if(expanded){
      await setExpandedState(false)
    }else{
      await setExpandedState(true)
    }
  }finally{
    toggling=false
  }
}

function act(kind,subjectId){
  closeAll()
  api.action(kind,subjectId)
}

function choose(kind){
  if(kind==='homework'){openSubjects();return}
  act(kind)
}

function applyGeometry(cfg){
  if(!cfg) return
  if(cfg.side==='left'||cfg.side==='right') side=cfg.side
  if(typeof cfg.orbX==='number'&&Number.isFinite(cfg.orbX)) orbX=cfg.orbX
  if(typeof cfg.orbY==='number'&&Number.isFinite(cfg.orbY)) orbY=cfg.orbY
}

function applyConfig(cfg){
  corner=cfg.corner||corner
  items=Array.isArray(cfg.items)?cfg.items:[]
  subjects=Array.isArray(cfg.subjects)?cfg.subjects:[]
  applyScale(cfg.scale)
  applyGeometry(cfg)
  // 展开/收起动画进行中时忽略主进程推来的旧 expanded，避免刚收起又被加回 open 闪一下
  if(!toggling&&typeof cfg.expanded==='boolean'){
    if(cfg.expanded&&!expanded){
      expanded=true
      if(!subjectsOpen) document.body.classList.add('open')
    }else if(!cfg.expanded&&expanded){
      closeAll()
    }
  }
  place()
  renderArc()
  orb.style.opacity='1'
}

// 鼠标拖动完全交给主进程：按住球时主进程按 60fps 读真实光标位置移动窗口，
// 不依赖渲染进程的 pointermove（透明/不可聚焦窗口在部分 Windows 环境收不到移动事件，
// 之前"拖动毫无反应"就是卡在这里）。渲染进程只负责按下开始、松开结束。
// 触屏相反：Windows 触屏不会移动系统光标，必须由渲染进程把触点屏幕坐标送过来。
orb.addEventListener('pointerdown',e=>{
  if(toggling)return
  // 多指同时按下时只跟随第一根手指，避免第二个触点覆盖拖动起点造成球跳动
  if(pressed)return
  if(e.pointerType==='mouse'&&e.button!==0)return
  if(e.pointerType!=='mouse'&&e.cancelable)e.preventDefault()
  pressed=true;pointerId=e.pointerId;settled=false
  touchPointer=e.pointerType!=='mouse'
  startX=e.screenX;startY=e.screenY;lastX=startX;lastY=startY
  try{orb.setPointerCapture(e.pointerId)}catch{}
  // 展开态/科目面板下按住球是"点击收起"，不进入拖动
  if(expanded||subjectsOpen) return
  if(touchPointer) api.beginDrag(startX,startY); else api.beginDrag()
})
// 触屏/触控笔：取事件里最新的触点，立即送主进程，主进程只记录最新点，由固定节拍移动窗口。
// 同时监听 pointerrawupdate 与 pointermove：不同 Windows 驱动/Chromium 版本对触摸的 raw 事件支持不一致，
// 两个都监听、坐标去重即可，确保不会出现「收不到 move」的卡死。
function trackTouch(e){
  if(!pressed||!touchPointer||e.pointerId!==pointerId)return
  if(expanded||subjectsOpen)return
  if(e.cancelable)e.preventDefault()
  let p=e
  if(typeof e.getCoalescedEvents==='function'){
    const list=e.getCoalescedEvents()
    if(list&&list.length)p=list[list.length-1]
  }
  if(p.screenX===lastX&&p.screenY===lastY)return
  lastX=p.screenX;lastY=p.screenY
  api.dragTo(lastX,lastY)
}
orb.addEventListener('pointerrawupdate',trackTouch)
orb.addEventListener('pointermove',trackTouch)
// 触屏长按不要弹系统右键菜单/选字
orb.addEventListener('contextmenu',e=>e.preventDefault())

function finishPointer(e,cancel){
  if(!pressed||e.pointerId!==pointerId||settled)return
  settled=true
  pressed=false;pointerId=0
  if(cancel){
    api.cancelDrag();return
  }
  // 触屏松手时把最后一个触点随 endDrag 一并交给主进程，避免丢最后一段位移
  api.endDrag(touchPointer?lastX:undefined,touchPointer?lastY:undefined).then(r=>{
    if(r.clicked){toggle();return}
    if(r.corner){corner=r.corner;side=corner.indexOf('l')===0?'left':'right'}
    place();renderArc()
  })
}
orb.addEventListener('pointerup',e=>finishPointer(e,false))
orb.addEventListener('pointercancel',e=>finishPointer(e,true))
orb.addEventListener('lostpointercapture',e=>{
  if(pressed&&e.pointerId===pointerId) finishPointer(e,false)
})
let stagedCfg=null
function stagedTarget(cfg){
  const scale=Math.max(80,Math.min(150,Math.round(Number(cfg.scale)||90)))
  return cfg.expanded?SIZE:Math.round(56*scale/100)+EDGE
}
function stagedWindowReady(cfg){
  const target=stagedTarget(cfg)
  return Math.abs(window.innerWidth-target)<=1&&Math.abs(window.innerHeight-target)<=1
}
function stageConfig(cfg){
  if(!cfg) return
  // 超时兜底：若窗口已按目标尺寸变完（回执来晚了），直接应用，避免等下一次 resize
  if(stagedWindowReady(cfg)){stagedCfg=null;applyConfig(cfg)}
  else stagedCfg=cfg
  if(typeof api.configReady==='function') api.configReady()
}
function applyStagedIfResized(){
  if(!stagedCfg) return
  const cfg=stagedCfg
  if(!stagedWindowReady(cfg)) return
  stagedCfg=null
  applyConfig(cfg)
}
window.addEventListener('resize',applyStagedIfResized,{passive:true})
api.onConfig((cfg,staged)=>{
  if(staged){stageConfig(cfg);return}
  stagedCfg=null
  applyConfig(cfg)
})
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

function computeSide(x: number, y: number): FloatingSide {
  const wa = screen.getDisplayNearestPoint({ x, y }).workArea
  return x < wa.x + wa.width / 2 ? 'left' : 'right'
}

function clampCenter(center: { x: number; y: number }): { x: number; y: number } {
  const display = screen.getDisplayNearestPoint(center)
  const wa = display.workArea
  const margin = halfCollapsed() + EDGE
  return {
    x: Math.round(Math.min(Math.max(center.x, wa.x + margin), wa.x + wa.width - margin)),
    y: Math.round(Math.min(Math.max(center.y, wa.y + margin), wa.y + wa.height - margin)),
  }
}

/**
 * 默认位置：屏幕右下角、圆心距整屏最下方 1/8 屏高（落在整屏高度的 87.5% 处）。
 * 首次开启或点「重置位置」时回到这里。
 */
function defaultAnchor(): { x: number; y: number } {
  const display = screen.getPrimaryDisplay()
  const wa = display.workArea
  const bounds = display.bounds
  return clampCenter({
    x: wa.x + wa.width - (halfCollapsed() + EDGE),
    y: Math.round(bounds.y + bounds.height - bounds.height / 8),
  })
}

function currentCenter(): { x: number; y: number } {
  if (anchor) return clampCenter(anchor)
  if (win && !win.isDestroyed() && !expanded) return clampCenter(centerOf(win.getBounds()))
  if (typeof stored.x === 'number' && typeof stored.y === 'number') return clampCenter({ x: stored.x, y: stored.y })
  return defaultAnchor()
}

function boundsFor(expandedNow: boolean): Electron.Rectangle {
  const { x, y } = currentCenter()
  if (!expandedNow) {
    const size = collapsedSize()
    const half = halfCollapsed()
    return { x: Math.round(x - half), y: Math.round(y - half), width: size, height: size }
  }
  return expandedGeometry({ x, y })
}

/**
 * 展开态几何：小球不再贴窗口四角，而是贴左/右边缘、垂直居中于球心。
 * 这样左半屏的球能向右画完整的半圆菜单、右半屏向左画，不受上下半屏影响。
 * 同时把窗口夹在工作区内，返回球心在窗口内的真实坐标（贴边时用于裁切角度）。
 */
function expandedGeometry(center: { x: number; y: number }): Electron.Rectangle & FloatingGeometry {
  const wa = screen.getDisplayNearestPoint(center).workArea
  const half = halfCollapsed()
  const side: FloatingSide = center.x < wa.x + wa.width / 2 ? 'left' : 'right'
  const maxX = Math.max(wa.x, wa.x + wa.width - EXPANDED)
  const maxY = Math.max(wa.y, wa.y + wa.height - EXPANDED)
  const wantedX = side === 'left' ? center.x - half : center.x - (EXPANDED - half)
  const x = Math.round(Math.min(Math.max(wantedX, wa.x), maxX))
  const wantedY = center.y - Math.round(EXPANDED / 2)
  const y = Math.round(Math.min(Math.max(wantedY, wa.y), maxY))
  return {
    x,
    y,
    width: EXPANDED,
    height: EXPANDED,
    side,
    orbX: Math.round(center.x - x),
    orbY: Math.round(center.y - y),
  }
}

function floatingGeometry(): FloatingGeometry & { corner: Corner } {
  const center = currentCenter()
  const corner = computeCorner(center.x, center.y)
  if (expanded) {
    const g = expandedGeometry(center)
    return { corner, side: g.side, orbX: g.orbX, orbY: g.orbY }
  }
  // 收起态窗口是居中于球心的小方窗：球心就在窗口正中
  const mid = Math.round(halfCollapsed())
  return { corner, side: computeSide(center.x, center.y), orbX: mid, orbY: mid }
}

function pushConfig(staged = false): void {
  if (!win || win.isDestroyed()) return
  const geometry = floatingGeometry()
  win.webContents.send('floating:config', {
    corner: geometry.corner,
    side: geometry.side,
    orbX: geometry.orbX,
    orbY: geometry.orbY,
    items: stored.items,
    subjects,
    expanded,
    scale: orbScale,
  }, staged)
}

/** 等渲染进程处理完这次暂存的几何后再改窗口尺寸；超时兜底，避免窗口卡死 */
function waitForConfigReady(timeoutMs = 80): Promise<void> {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return Promise.resolve()
  return new Promise((resolve) => {
    let done = false
    const finish = (): void => {
      if (done) return
      done = true
      configReadyWaiters = configReadyWaiters.filter((waiter) => waiter !== finish)
      resolve()
    }
    configReadyWaiters.push(finish)
    setTimeout(finish, timeoutMs)
  })
}

async function applyExpanded(next: boolean): Promise<boolean> {
  if (next && !expanded && win && !win.isDestroyed()) {
    // 从收起态展开时记录小球圆心，之后收起仍回到同一位置
    anchor = clampCenter(centerOf(win.getBounds()))
  }
  expanded = next
  if (win && !win.isDestroyed()) {
    const wasVisible = win.isVisible()
    // 先把新几何发给渲染进程并等它暂存完，再改窗口尺寸：保证 resize 到来时渲染进程
    // 已经拿到新坐标，不会把收起来的球按旧 left/top 画在扩大后的窗口左上角。
    pushConfig(true)
    await waitForConfigReady()
    if (!win || win.isDestroyed() || expanded !== next) return expanded
    win.setBounds(boundsFor(next), false)
    // 已上屏的窗口只改尺寸：再走 reveal 会做 1px 尺寸抖动和 moveTop，表现为每次展开闪一下。
    if (next && !wasVisible) revealFloating(4)
  }
  return expanded
}

function logFloating(message: string): void {
  try {
    appendFileSync(join(app.getPath('userData'), 'floating.log'), `[${new Date().toISOString()}] ${message}\n`)
  } catch {
    /* 诊断日志写不进去不影响功能 */
  }
}

/**
 * 透明无边框窗口在部分 Windows 显卡/驱动上会「show 了但整窗不上屏」或首帧不重绘。
 * 首帧策略（Windows）：建窗时先保持可聚焦，用 show()（而不是 showInactive）确保真正落到桌面，
 * 立刻 blur() 把焦点还给看板，500ms 后 setFocusable(false) 收回「不抢焦点」；
 * 再轻推一次尺寸触发重绘，最后挪到最上层。非 Windows 仍用 showInactive。
 */
function revealFloating(attempt: number): void {
  const target = win
  if (!target || target.isDestroyed()) return
  try {
    const wasVisible = target.isVisible()
    if (!wasVisible) {
      if (process.platform === 'win32') {
        target.show()
        target.blur()
      } else {
        target.showInactive()
        if (!target.isVisible()) target.show()
      }
    }
    // 1px 尺寸轻推只用于首帧唤醒；窗口已可见时再推会闪屏
    if (process.platform === 'win32' && !wasVisible) {
      const b = target.getBounds()
      target.setBounds({ x: b.x, y: b.y, width: b.width + 1, height: b.height }, false)
      target.setBounds(b, false)
      target.moveTop()
    }
    if (target.isVisible()) releaseFocusable(target)
  } catch (error) {
    logFloating(`reveal#${attempt} 失败：${String(error)}`)
  }
  logFloating(
    `reveal#${attempt} visible=${target.isVisible()} bounds=${JSON.stringify(target.getBounds())} platform=${process.platform}`,
  )
  if (!target.isVisible() && attempt >= 3 && !recreateTried) {
    recreateTried = true
    logFloating('多次 show 后仍不可见，销毁并重建悬浮窗')
    target.destroy()
    win = null
    setTimeout(() => {
      if (stored.enabled) createWindow()
    }, 500)
  }
}

/** Windows：首帧落屏后收回可聚焦，之后点击悬浮球不会抢走看板/其它窗口的焦点 */
function releaseFocusable(target: BrowserWindow): void {
  if (process.platform !== 'win32' || focusableReleased) return
  focusableReleased = true
  setTimeout(() => {
    if (target.isDestroyed()) return
    try {
      target.setFocusable(false)
      // 改窗口 style 后个别驱动会丢首帧，再轻推一次尺寸触发重绘并重新置顶
      const b = target.getBounds()
      target.setBounds({ x: b.x, y: b.y, width: b.width + 1, height: b.height }, false)
      target.setBounds(b, false)
      target.moveTop()
      logFloating(`首帧落屏后已收回可聚焦 visible=${target.isVisible()}`)
    } catch (error) {
      logFloating(`setFocusable(false) 失败：${String(error)}`)
    }
  }, 500)
}

function createWindow(): void {
  if (win && !win.isDestroyed()) return
  const bounds = boundsFor(false)
  focusableReleased = false
  win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: collapsedSize(),
    height: collapsedSize(),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    // Windows 透明窗默认画 1px DWM 灰边，关掉后才没有方形黑边（与工具悬浮窗一致）
    thickFrame: false,
    roundedCorners: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    // Windows 上 focusable:false 的窗口对 showInactive() 的落屏表现不稳定（部分显卡驱动整窗不上屏），
    // 这里先可聚焦，首帧落屏后再 setFocusable(false) 收回。
    focusable: true,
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
  logFloating(
    `createWindow anchor=${JSON.stringify(anchor)} bounds=${JSON.stringify(win.getBounds())} platform=${process.platform}`,
  )
  // ready-to-show 在个别显卡驱动上可能不触发（主窗口踩过同一个坑），
  // 没有兜底时悬浮球窗口会一直保持 show:false，用户只看到「开了开关但没有球」。
  const self = win
  // 透明无边框窗口在部分 Windows 显卡/驱动上会出现「show 了但整窗不上屏」，
  // 或者首帧不重绘；这里多次兜底，并在 Windows 上轻推一次尺寸强制重绘。
  self.once('ready-to-show', () => revealFloating(1))
  const revealTimer2 = setTimeout(() => revealFloating(2), 1200)
  const revealTimer3 = setTimeout(() => revealFloating(3), 4000)
  self.webContents.on('render-process-gone', (_event, details) => {
    logFloating(`渲染进程退出：${details.reason} exitCode=${details.exitCode}`)
  })
  self.on('closed', () => {
    clearTimeout(revealTimer2)
    clearTimeout(revealTimer3)
    win = null
  })
  void self.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
}

function destroyWindow(): void {
  expanded = false
  anchor = null
  dragStart = null
  dragPosition = null
  stopDragLoop()
  if (win && !win.isDestroyed()) win.destroy()
  win = null
}

const TOOL_KINDS: readonly ToolKind[] = ['random', 'homework', 'timer', 'stopwatch']

async function forwardAction(kind: string, subjectId?: string): Promise<void> {
  await applyExpanded(false)
  if (kind === 'board') {
    showMainWindow()
    return
  }
  if ((TOOL_KINDS as readonly string[]).includes(kind)) {
    // 工具弹窗直接以独立小窗在屏幕正中打开，不再拉起整个看板
    openToolWindow(kind as ToolKind, subjectId)
    return
  }
  // 其它动作仍交给主窗口的看板处理
  showMainWindow()
  const main = getMainWindow()
  if (main && !main.isDestroyed()) {
    if (!main.isVisible()) main.show()
    main.focus()
    main.webContents.send('sf:floating:action', { kind, subjectId })
  }
}

function snapCenter(): { x: number; y: number } {
  const center = currentCenter()
  const display = screen.getDisplayNearestPoint(center)
  const wa = display.workArea
  let { x, y } = center
  const margin = halfCollapsed() + EDGE
  if (Math.abs(x - wa.x) < SNAP) x = wa.x + margin
  if (Math.abs(wa.x + wa.width - x) < SNAP) x = wa.x + wa.width - margin
  if (Math.abs(y - wa.y) < SNAP) y = wa.y + margin
  if (Math.abs(wa.y + wa.height - y) < SNAP) y = wa.y + wa.height - margin
  x = Math.min(Math.max(x, wa.x + margin), wa.x + wa.width - margin)
  y = Math.min(Math.max(y, wa.y + margin), wa.y + wa.height - margin)
  return { x: Math.round(x), y: Math.round(y) }
}

function stopDragLoop(): void {
  if (!dragTimer) return
  clearInterval(dragTimer)
  dragTimer = null
}

/** 把拖动窗口落到「指针相对起点位移」上；delta 来自光标或触摸点 */
function applyDragTo(px: number, py: number): void {
  if (!win || win.isDestroyed() || !dragStart) return
  const dx = px - dragStart.x
  const dy = py - dragStart.y
  // 触屏/触控笔不做启动死区：立即跟手，松手时再用总位移判断是否算点击并回弹到原位。
  // 鼠标仍保留很小的防抖阈值，避免点击时把球蹭走。
  if (!dragStart.touch && Math.abs(dx) + Math.abs(dy) <= DRAG_THRESHOLD) return
  const pos = draggedPosition(px, py)
  if (!pos) return
  const nx = pos.x
  const ny = pos.y
  if (dragPosition && dragPosition.x === nx && dragPosition.y === ny) return
  dragPosition = { x: nx, y: ny }
  win.setPosition(nx, ny, false)
}

/** 当前触点到窗口左上角的映射：用球心做工作区钳制，拖动中球也不会被拖出屏幕/卡到任务栏下。 */
function draggedPosition(px: number, py: number): { x: number; y: number } | null {
  if (!dragStart) return null
  const dx = px - dragStart.x
  const dy = py - dragStart.y
  const half = halfCollapsed()
  const center = clampCenter({
    x: Math.round(dragStart.winX + dx + half),
    y: Math.round(dragStart.winY + dy + half),
  })
  return { x: Math.round(center.x - half), y: Math.round(center.y - half) }
}

/** 拖动节拍：鼠标读真实光标，触屏/触控笔消费渲染进程送来的最新触点（都不依赖事件逐条移动窗口） */
function applyDragStep(): void {
  if (!dragStart) return
  if (dragStart.touch) {
    applyDragTo(dragStart.lastX, dragStart.lastY)
    return
  }
  const cursor = screen.getCursorScreenPoint()
  applyDragTo(cursor.x, cursor.y)
}

function persist(): void {
  const center = currentCenter()
  anchor = center
  stored = { ...stored, x: center.x, y: center.y }
  writeJson(CONFIG_FILE, stored)
}

function registerIpc(): void {
  ipcMain.handle('floating:init', () => {
    const geometry = floatingGeometry()
    return {
      corner: geometry.corner,
      side: geometry.side,
      orbX: geometry.orbX,
      orbY: geometry.orbY,
      items: stored.items,
      subjects,
      expanded,
      scale: orbScale,
    }
  })
  ipcMain.handle('floating:set-expanded', async (_e, want: boolean) => {
    const next = await applyExpanded(Boolean(want))
    return { expanded: next, ...floatingGeometry() }
  })
  // 触摸拖动由渲染进程送触点屏幕坐标（Windows 上触屏不会移动系统光标，
  // screen.getCursorScreenPoint() 拿不到手指位置），鼠标拖动仍由主进程轮询光标。
  ipcMain.on('floating:drag-begin', (_e, payload?: { x?: number; y?: number }) => {
    if (!win || win.isDestroyed()) return
    stopDragLoop()
    const b = win.getBounds()
    dragPosition = { x: b.x, y: b.y }
    const tx = Number(payload?.x)
    const ty = Number(payload?.y)
    if (Number.isFinite(tx) && Number.isFinite(ty)) {
      dragStart = { winX: b.x, winY: b.y, x: tx, y: ty, touch: true, lastX: tx, lastY: ty }
      dragTimer = setInterval(applyDragStep, DRAG_INTERVAL_MS)
      logFloating(`drag-begin 输入=触屏 触点=${tx},${ty} 窗口=${b.x},${b.y}`)
      return
    }
    // 用主进程读到的真实光标位置作为拖动起点，并自己轮询光标移动窗口。
    // 不再依赖渲染进程的 pointermove：透明/不可聚焦窗口在某些 Windows 环境下
    // 收不到按住鼠标时的移动事件，早先的「拖动完全没反应」就是卡在这里。
    const cursor = screen.getCursorScreenPoint()
    dragStart = { winX: b.x, winY: b.y, x: cursor.x, y: cursor.y, touch: false, lastX: cursor.x, lastY: cursor.y }
    dragTimer = setInterval(applyDragStep, DRAG_INTERVAL_MS)
    logFloating(`drag-begin 输入=鼠标 光标=${cursor.x},${cursor.y} 窗口=${b.x},${b.y}`)
  })
  // 触摸拖动中的触点位置：这里只记录最新点，由主进程固定节拍统一移动窗口，
  // 高频 pointerrawupdate 只产生很小的 IPC，不会逐条触发 SetWindowPos。
  ipcMain.on('floating:drag-move', (_e, payload?: { x?: number; y?: number }) => {
    if (!dragStart || !dragStart.touch) return
    const x = Number(payload?.x)
    const y = Number(payload?.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    dragStart.lastX = x
    dragStart.lastY = y
  })
  // 取消拖动（pointercancel / 丢失指针捕获）：吸附到最近的屏幕边缘，避免球停在屏幕中间
  ipcMain.on('floating:drag-cancel', () => {
    stopDragLoop()
    if (!dragStart) {
      dragPosition = null
      return
    }
    dragStart = null
    dragPosition = null
    if (!win || win.isDestroyed()) return
    anchor = clampCenter(centerOf(win.getBounds()))
    const center = snapCenter()
    anchor = center
    const size = collapsedSize()
    const half = halfCollapsed()
    win.setBounds({ x: Math.round(center.x - half), y: Math.round(center.y - half), width: size, height: size }, false)
    persist()
    pushConfig()
  })
  ipcMain.on('floating:config-ready', () => {
    const waiters = configReadyWaiters
    configReadyWaiters = []
    waiters.forEach((waiter) => waiter())
  })
  ipcMain.handle('floating:drag-end', (_e, payload?: { x?: number; y?: number }) => {
    stopDragLoop()
    if (!win || win.isDestroyed()) {
      dragStart = null
      dragPosition = null
      return { corner: 'lt' as Corner, clicked: true }
    }
    // 没有拖动记录 = 渲染进程在展开态/科目面板点到球，按点击处理
    if (!dragStart) {
      const at = centerOf(win.getBounds())
      return { corner: computeCorner(at.x, at.y), clicked: true }
    }
    if (dragStart.touch && payload) {
      const x = Number(payload.x)
      const y = Number(payload.y)
      if (Number.isFinite(x) && Number.isFinite(y)) {
        dragStart.lastX = x
        dragStart.lastY = y
      }
    }
    // 位移没过阈值视为点击：窗口放回原位，交给渲染进程 toggle
    const pointer = dragStart.touch
      ? { x: dragStart.lastX, y: dragStart.lastY }
      : screen.getCursorScreenPoint()
    const dx = pointer.x - dragStart.x
    const dy = pointer.y - dragStart.y
    const limit = dragStart.touch ? TOUCH_THRESHOLD : DRAG_THRESHOLD
    let clicked = false
    if (Math.abs(dx) + Math.abs(dy) <= limit) {
      clicked = true
      win.setPosition(dragStart.winX, dragStart.winY, false)
    } else {
      const pos = draggedPosition(pointer.x, pointer.y)
      if (pos && (!dragPosition || dragPosition.x !== pos.x || dragPosition.y !== pos.y)) {
        win.setPosition(pos.x, pos.y, false)
      }
    }
    dragStart = null
    dragPosition = null
    if (clicked) {
      const at = centerOf(win.getBounds())
      logFloating(`drag-end 视为点击 位移未超阈值 center=${at.x},${at.y}`)
      return { corner: computeCorner(at.x, at.y), clicked: true }
    }
    anchor = clampCenter(centerOf(win.getBounds()))
    const center = snapCenter()
    anchor = center
    const size = collapsedSize()
    const half = halfCollapsed()
    win.setBounds({ x: Math.round(center.x - half), y: Math.round(center.y - half), width: size, height: size }, false)
    persist()
    logFloating(`drag-end 吸附完成后 center=${center.x},${center.y}`)
    return { corner: computeCorner(center.x, center.y), clicked: false }
  })
  ipcMain.handle('floating:action', async (_e, payload: { kind?: string; subjectId?: string }) => {
    const kind = String(payload?.kind ?? '')
    if (!FLOATING_ITEMS.includes(kind as FloatingKind)) return false
    await forwardAction(kind, payload?.subjectId)
    return true
  })

  ipcMain.handle('sf:floating:configure', (_e, config: { enabled?: boolean; items?: unknown; scale?: unknown }) => {
    applyConfig(config)
    return true
  })
  // 设置页「重置悬浮球位置」：回到默认的右下角、距整屏最下方 1/8 屏高
  ipcMain.handle('sf:floating:reset-position', () => {
    anchor = defaultAnchor()
    expanded = false
    if (win && !win.isDestroyed()) win.setBounds(boundsFor(false), false)
    persist()
    pushConfig()
    return { corner: computeCorner(anchor.x, anchor.y), x: anchor.x, y: anchor.y }
  })
  ipcMain.handle('sf:floating:subjects', (_e, list: unknown) => {
    subjects = sanitizeSubjects(list)
    pushConfig()
    return true
  })
}

function applyConfig(config: { enabled?: boolean; items?: unknown; scale?: unknown }): void {
  const nextScale = sanitizeScale(config.scale ?? orbScale)
  logFloating(
    `configure 收到 enabled=${String(config.enabled)} items=${
      Array.isArray(config.items) ? config.items.length : 'n/a'
    } scale=${nextScale}（落盘前 ${stored.enabled ? '开' : '关'} scale=${orbScale}）`,
  )
  const scaleChanged = nextScale !== orbScale
  orbScale = nextScale
  stored = {
    ...stored,
    enabled: typeof config.enabled === 'boolean' ? config.enabled : stored.enabled,
    items: sanitizeItems(config.items ?? stored.items),
    scale: nextScale,
  }
  writeJson(CONFIG_FILE, stored)
  if (stored.enabled) {
    const existed = Boolean(win && !win.isDestroyed())
    createWindow()
    if (!existed) revealFloating(0)
    pushConfig()
    // 改大小后窗口按当前状态重排（圆心不变）：收起态保持小窗，展开态同步 380 窗口内的球心位置
    if (scaleChanged && win && !win.isDestroyed()) {
      win.setBounds(boundsFor(expanded), false)
      pushConfig()
      logFloating(`scale=${orbScale} 窗口已重排 expanded=${expanded} bounds=${JSON.stringify(win.getBounds())}`)
    }
  } else {
    logFloating('configure 解析为关闭 → 不建窗')
    destroyWindow()
  }
}

export function initFloating(): void {
  stored = readJson<StoredFloating>(CONFIG_FILE, { enabled: false, items: [...FLOATING_ITEMS] })
  stored.items = sanitizeItems(stored.items)
  orbScale = sanitizeScale(stored.scale)
  logFloating(
    `initFloating 启动读取 enabled=${stored.enabled ? '开' : '关'} items=${stored.items.length} scale=${orbScale}`,
  )
  registerIpc()
  const reposition = (): void => {
    if (!win || win.isDestroyed()) return
    anchor = clampCenter(currentCenter())
    win.setBounds(boundsFor(expanded), false)
    persist()
    pushConfig()
    revealFloating(5)
  }
  screen.on('display-metrics-changed', reposition)
  screen.on('display-added', reposition)
  screen.on('display-removed', reposition)
  if (stored.enabled) {
    createWindow()
    pushConfig()
  }
}

export function destroyFloating(): void {
  destroyWindow()
}

/**
 * 悬浮球的当前窗口边界，供工具悬浮窗贴着小球定位。
 * 悬浮球关闭或尚未创建时返回 null。
 */
export function getFloatingWindowBounds(): Electron.Rectangle | null {
  if (!win || win.isDestroyed()) return null
  return win.getBounds()
}
