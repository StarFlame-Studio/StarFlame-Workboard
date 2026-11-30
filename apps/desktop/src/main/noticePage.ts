/**
 * 悬浮通知窗的页面模板（纯字符串，不依赖 Electron，方便单独渲染与截图核对）。
 *
 * 视觉对齐星焰作业板整体语言（styles/tokens.css）：
 * - 暖橙品牌色 #ff8a1f → #f4511e，加急用语义红 #e5484d / #ff6b6f；
 * - 卡片圆角 18px、1px 细描边、柔和暖色投影，与看板卡片同一套质感
 *   （窗口本身透明，Windows 下 backdrop-filter 取不到桌面像素，因此用高不透明度 + 柔光模拟）；
 * - 标题用衬线体（Noto Serif / 宋体），正文用无衬线体；
 * - 纯色温暖卡片底 + 细描边（与看板卡片一致），底部一条品牌渐变进度线。
 *
 * 页面只暴露 window.__render(data)，内容全部通过 textContent 写入，避免 HTML 注入。
 */
export const NOTICE_PAGE_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'" />
<title>星焰通知</title>
<style>
  * { box-sizing: border-box; }
  /* 用 100% 铺满整个窗口，而不是写死 456×232：
     主进程会按 scale 放大窗口并设置 zoom，zoom 后视口宽度会带小数（如 468.4px），
     固定像素的 body 会差出不到 1px 的空隙，那块空隙在透明窗口上就是一缕白边/黑边。
     100% 始终跟着视口走，任何缩放下都不会露缝。
     设计尺寸：卡片 420×196，四周 24px 透明边距；与 noticePopup.ts 的 WIDTH(468)/HEIGHT(244) 对应。 */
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
  .tile .ico-urgent { display: none; }
  .card.urgent .tile .ico-normal { display: none; }
  .card.urgent .tile .ico-urgent { display: block; }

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
    margin: 5px 0 0; font-size: 13px; line-height: 1.62; color: var(--text-2);
    display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical;
    overflow: hidden; word-break: break-word;
  }

  .foot {
    margin-top: auto; display: flex; align-items: center; justify-content: space-between;
    gap: 8px; font-size: 11px; color: var(--text-3);
  }
  .brand { display: flex; align-items: center; gap: 6px; letter-spacing: .02em; }
  .brand .mark {
    width: 11px; height: 11px; border-radius: 4px; background: var(--accent-grad);
    box-shadow: 0 2px 6px var(--mark-glow);
  }
  .bar {
    position: absolute; left: 20px; right: 18px; bottom: 7px; height: 2px;
    border-radius: 2px;
    background: var(--accent-grad); transform-origin: left center; opacity: .85;
  }

  body[data-theme="dark"] {
    --bg: #211c17;
    --border: rgba(255, 255, 255, .14);
    --inner-line: inset 0 1px 0 rgba(255, 255, 255, .07);
    --text-1: #f6f1ea; --text-2: #d8cfc4; --text-3: #9b8f83;
    --accent-grad: linear-gradient(100deg, #ff8a1f 0%, #f4511e 100%);
    --accent-ink: #ffa145;
    --tile-bg: #3a2a1e; --tile-border: rgba(255, 138, 31, .22);
    /* blur/偏移收在 24px 边距内，投影能自然淡出，不会在窗口边缘被切出黑边 */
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
    --shadow: 0 8px 18px rgba(90, 55, 25, .18), 0 2px 6px rgba(90, 55, 25, .08);
    --mark-glow: rgba(244, 81, 30, .28);
  }
  .card.urgent {
    --accent-grad: linear-gradient(100deg, #ff6b6f 0%, #e5484d 100%);
    --accent-ink: #e5484d;
    --tile-bg: #fdeceb; --tile-border: rgba(229, 72, 77, .25);
  }
  body[data-theme="dark"] .card.urgent {
    --accent-ink: #ff8a8d;
    --tile-bg: #3a2422; --tile-border: rgba(255, 107, 111, .24);
  }
</style></head>
<body data-theme="dark">
  <div class="card" id="card">
    <div class="head">
      <span class="tile">
        <svg class="ico-normal" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.9">
          <path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1Z" />
          <path d="M14 9a3.2 3.2 0 0 1 0 6" />
          <path d="M17 6.2a7.5 7.5 0 0 1 0 11.6" />
        </svg>
        <svg class="ico-urgent" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.9">
          <path d="M8.6 3.4h6.8l5.2 5.2v6.8l-5.2 5.2H8.6l-5.2-5.2V8.6Z" />
          <path d="M12 8v5.2" />
          <path d="M12 16.6h.01" />
        </svg>
      </span>
      <span class="kicker"><span class="dot"></span><span id="kicker">班级通知</span></span>
    </div>
    <h1 class="title" id="title">通知</h1>
    <p class="body" id="body"></p>
    <div class="foot">
      <span class="brand"><span class="mark"></span>星焰作业板</span>
      <span id="time"></span>
    </div>
    <div class="bar" id="bar"></div>
  </div>
  <script>
    window.__render = function (data) {
      var scale = typeof data.scale === 'number' && data.scale > 0 ? data.scale : 1;
      document.documentElement.style.zoom = String(scale);
      document.body.dataset.theme = data.theme === 'light' ? 'light' : 'dark';
      var card = document.getElementById('card');
      card.classList.toggle('urgent', !!data.urgent);
      document.getElementById('kicker').textContent = data.urgent ? '加急通知' : '班级通知';
      document.getElementById('title').textContent = data.title || '班级通知';
      document.getElementById('body').textContent = data.content || '点击查看通知详情';
      document.getElementById('time').textContent = data.time || '';
      var bar = document.getElementById('bar');
      bar.style.transition = 'none';
      bar.style.transform = 'scaleX(1)';
      void bar.offsetWidth;
      bar.style.transition = 'transform ' + Math.max(1200, data.duration || 10000) + 'ms linear';
      bar.style.transform = 'scaleX(0)';
      card.classList.remove('in');
      void card.offsetWidth;
      card.classList.add('in');
    };
  </script>
</body></html>`;
