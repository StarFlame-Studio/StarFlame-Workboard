/**
 * 更新悬浮窗的页面模板（纯字符串，风格与悬浮通知窗一致）。
 *
 * 复用 noticePage.ts 的暖色玻璃卡片语言：左侧品牌竖线、圆角 18px、
 * 1px 细描边、温暖投影；区别是这里多了进度条与三个可点击按钮。
 * 页面只暴露 window.__render(data)，内容一律用 textContent 写入。
 */
export const UPDATE_PAGE_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'" />
<title>星焰作业板更新</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; width: 100%; height: 100%; background: transparent; overflow: hidden; }
  body {
    padding: 24px;
    font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Noto Sans SC", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .card {
    position: relative; height: 100%; display: flex; flex-direction: column;
    padding: 15px 18px 15px 20px; border-radius: 18px; overflow: hidden;
    color: var(--text-1); border: 1px solid var(--border);
    background-color: var(--bg);
    box-shadow: var(--shadow);
    opacity: 0; transform: translateY(14px) scale(.97);
    transition: opacity .26s cubic-bezier(.4, 0, .2, 1), transform .26s cubic-bezier(.4, 0, .2, 1);
  }
  .card.in { opacity: 1; transform: none; }
  .card::before {
    content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 4px;
    background: var(--accent-grad);
  }
  .card::after {
    content: ""; position: absolute; inset: 0; border-radius: inherit; pointer-events: none;
    box-shadow: var(--inner-line);
  }
  .head { display: flex; align-items: center; gap: 10px; }
  .tile {
    flex: 0 0 auto; width: 32px; height: 32px; border-radius: 11px;
    display: grid; place-items: center;
    color: var(--accent-ink); background: var(--tile-bg);
    border: 1px solid var(--tile-border);
  }
  .tile svg { width: 17px; height: 17px; display: block; }
  .kicker {
    display: flex; align-items: center; gap: 7px;
    font-size: 11px; font-weight: 600; letter-spacing: .14em; color: var(--text-3);
  }
  .kicker .dot { width: 5px; height: 5px; border-radius: 50%; background: var(--accent-ink); }
  .title {
    margin: 9px 0 0; font-family: "Noto Serif CJK SC", "Noto Serif SC", "Songti SC", "SimSun", serif;
    font-size: 19px; font-weight: 700; line-height: 1.35; letter-spacing: .01em;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .body {
    margin: 5px 0 0; font-size: 13px; line-height: 1.6; color: var(--text-2);
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
    overflow: hidden; word-break: break-word;
  }
  .track-row {
    margin-top: 10px; display: none; align-items: center; gap: 10px;
  }
  .track-row.on { display: flex; }
  .track {
    flex: 1 1 auto; height: 5px; border-radius: 999px; overflow: hidden;
    background: var(--track);
  }
  .pct {
    flex: 0 0 auto; font-size: 11px; font-weight: 600; letter-spacing: .04em;
    color: var(--text-3); font-variant-numeric: tabular-nums;
  }
  .fill {
    height: 100%; width: 0%; border-radius: inherit; background: var(--accent-grad);
    transition: width .22s ease;
  }
  .actions {
    margin-top: auto; padding-top: 12px; display: flex; align-items: center; gap: 8px;
  }
  button {
    -webkit-app-region: no-drag; cursor: pointer;
    font: inherit; font-size: 12.5px; font-weight: 600; line-height: 1;
    padding: 0 14px; height: 32px; border-radius: 999px;
    border: 1px solid transparent; white-space: nowrap;
    transition: transform .14s ease, filter .14s ease;
  }
  button:active { transform: scale(.97); }
  button[hidden] { display: none; }
  .primary { margin-left: auto; color: #fff; background: var(--accent-grad); box-shadow: 0 4px 10px var(--mark-glow); }
  .primary:hover { filter: brightness(1.04); }
  .secondary { color: var(--accent-ink); background: var(--tile-bg); border-color: var(--tile-border); }
  .ghost { color: var(--text-3); background: transparent; }
  .ghost:hover { color: var(--text-2); background: var(--ghost-hover); }

  body[data-theme="dark"] {
    --bg: #211c17;
    --border: rgba(255, 255, 255, .14);
    --inner-line: inset 0 1px 0 rgba(255, 255, 255, .07);
    --text-1: #f6f1ea; --text-2: #d8cfc4; --text-3: #9b8f83;
    --accent-grad: linear-gradient(100deg, #ff8a1f 0%, #f4511e 100%);
    --accent-ink: #ffa145;
    --tile-bg: #3a2a1e; --tile-border: rgba(255, 138, 31, .22);
    --track: rgba(255, 255, 255, .1);
    --ghost-hover: rgba(255, 255, 255, .06);
    --shadow: 0 8px 18px rgba(0, 0, 0, .42), 0 2px 6px rgba(0, 0, 0, .28);
    --mark-glow: rgba(244, 81, 30, .35);
  }
  body[data-theme="light"] {
    --bg: #ffffff;
    --border: rgba(228, 221, 213, .95);
    --inner-line: inset 0 1px 0 rgba(255, 255, 255, .85);
    --text-1: #1f1b18; --text-2: #4a423c; --text-3: #8a8078;
    --accent-grad: linear-gradient(100deg, #ff8a1f 0%, #f4511e 100%);
    --accent-ink: #f2661a;
    --tile-bg: #fff1e4; --tile-border: rgba(244, 81, 30, .18);
    --track: rgba(90, 55, 25, .12);
    --ghost-hover: rgba(90, 55, 25, .06);
    --shadow: 0 8px 18px rgba(90, 55, 25, .18), 0 2px 6px rgba(90, 55, 25, .08);
    --mark-glow: rgba(244, 81, 30, .28);
  }
</style></head>
<body data-theme="dark">
  <div class="card" id="card">
    <div class="head">
      <span class="tile">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.9">
          <path d="M12 3v10" />
          <path d="m7.5 8.5 4.5 4.5 4.5-4.5" />
          <path d="M4 16.5v2.5a1.5 1.5 0 0 0 1.5 1.5h13a1.5 1.5 0 0 0 1.5-1.5v-2.5" />
        </svg>
      </span>
      <span class="kicker"><span class="dot"></span><span id="kicker">星焰作业板 · 更新</span></span>
    </div>
    <div class="title" id="title">发现新版本</div>
    <div class="body" id="body"></div>
    <div class="track-row" id="track">
      <div class="track"><div class="fill" id="fill"></div></div>
      <span class="pct" id="pct">0%</span>
    </div>
    <div class="actions">
      <button class="ghost" id="later" type="button">稍后</button>
      <button class="secondary" id="auto" type="button" hidden>在非上课时段自动更新</button>
      <button class="primary" id="now" type="button">立即更新</button>
    </div>
  </div>
<script>
  (function () {
    var send = function (name) {
      try { window.sfUpdatePopup && window.sfUpdatePopup.action(name) } catch (e) {}
    }
    document.getElementById('now').addEventListener('click', function () { send('now') })
    document.getElementById('auto').addEventListener('click', function () { send('auto') })
    document.getElementById('later').addEventListener('click', function () { send('later') })
    function text(id, value) {
      var el = document.getElementById(id)
      if (el) el.textContent = value == null ? '' : String(value)
    }
    window.__render = function (data) {
      data = data || {}
      document.body.setAttribute('data-theme', data.theme === 'light' ? 'light' : 'dark')
      text('kicker', data.kicker || '星焰作业板 · 更新')
      text('title', data.title || '发现新版本')
      text('body', data.body || '')
      var track = document.getElementById('track')
      var fill = document.getElementById('fill')
      var percent = typeof data.percent === 'number' ? Math.max(0, Math.min(100, Math.round(data.percent))) : 0
      track.classList.toggle('on', !!data.progress)
      fill.style.width = percent + '%'
      text('pct', percent + '%')
      document.getElementById('now').hidden = !data.showNow
      document.getElementById('auto').hidden = !data.showAuto
      document.getElementById('later').hidden = !data.showLater
      document.getElementById('now').textContent = data.nowLabel || '立即更新'
      var card = document.getElementById('card')
      requestAnimationFrame(function () { card.classList.add('in') })
    }
  })()
</script>
</body></html>`
