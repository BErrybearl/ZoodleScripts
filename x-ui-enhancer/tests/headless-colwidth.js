'use strict';
/**
 * v0.5.0 无头 Edge 实测（还原真实 X.com 布局，不是 jsdom）。
 * 运行方式：启动 Edge（--headless=new + 远程调试端口），通过 CDP 读取页面测量结果，
 * 并用带 userGesture 的 Runtime.evaluate 实测视频全屏样式。
 * 覆盖：
 *   ① 列宽 700/1200 与 React 重写普通 inline style 后保持预期宽度（含 #layers 对齐、操作栏、诊断）
 *   ② 容器 #react-root/#layers/primaryColumn 等 computed zoom 恒为 1；推文正文随 fontScale 放大
 *   ③ 真实 X 单图结构（比例盒 + tweetPhoto absolute inset:0 + 背景图 + opacity:0 img）不塌陷，
 *      媒体盒零侵入（无 .xui-dl-btn），悬停后 Shadow DOM .xui-float-dl 显示并贴合右上角
 *   ④ 视频无 75vh 限高，全屏外壳与 <video> 解除限制，宽列单视频宽度保底 >=340px
 *   ⑤ 图文混排不进 .xui-mg 且无 .xui-mg-other
 *   ⑥ #xui-style 零 :has(；操作栏 .xui-act-group 与 .xui-act-tray 垂直居中偏差 0px
 *   ⑦ 详情页被拉高的操作栏里 .xui-shot-btn align-self:center，与 reply 垂直中心偏差 <= 2px
 *   ⑧ 嵌套两层 [dir="auto"] 的 computed zoom 不叠乘（仍为单倍）
 *   ⑨ 胶囊等比缩放、推文截图 Canvas、onRoute 零 resize 且不销毁注入物
 *   ⑩ v0.5.10：CDP 多视口实测三栏对称、隐藏右栏/无侧栏居中、column main 与溢出
 * 运行：node x-ui-enhancer/tests/headless-colwidth.js
 * 需要本机 Edge；找不到时退出码 0 并打印 SKIP（不阻塞离线套件）。
 */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const EDGES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];
const edge = EDGES.find((p) => fs.existsSync(p));
if (!edge) {
  console.log('SKIP: 未找到 Microsoft Edge');
  process.exit(0);
}

const html = path.join(__dirname, 'headless-colwidth.html');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'xui-edge-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const XDS_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>XUI XDS headless</title>
<style>
  html, body { margin: 0; padding: 0; background: #fff; font: 15px/1.4 system-ui, sans-serif; }
  [data-app-frame] {
    --x-main-column-width: 600px;
    --x-timeline-max-width: 600px;
    max-width: 1280px;
    margin: 0 auto;
  }
  .xds-outer {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    justify-content: center;
  }
  [data-app-frame-nav] nav { width: 275px; min-height: 100vh; background: #f2f2f2; }
  .xds-inner {
    grid-column-start: 2;
    min-width: 0;
    display: grid;
    grid-template-columns: var(--x-main-column-width) minmax(0, 1fr);
  }
  main {
    width: 100%;
    max-width: var(--x-main-column-width);
    min-width: 0;
    display: flex;
    flex-direction: column;
    border-left: 1px solid rgb(239, 243, 244);
    border-right: 1px solid rgb(239, 243, 244);
    box-sizing: border-box;
    background: #fff;
  }
  aside { min-width: 0; background: #f7f9f9; padding: 12px; box-sizing: border-box; }
  .xds-grid { display: flex; flex-wrap: wrap; gap: 2px; }
  .xds-grid a { display: block; width: 49%; }
  .xds-grid img { display: block; width: 100%; height: 120px; }
  [id$="-counts"] { max-width: 425px; display: flex; gap: 16px; align-items: center; height: 24px; margin-top: 8px; }
  .sticky { position: sticky; }
  .top-0 { top: 0; }
  .h-screen { height: 100vh; }
  .h-dvh { height: 100dvh; }
  .inset-0 { inset: 0; }
</style>
</head>
<body>
<div data-app-frame class="max-w-[1024px] xl:max-w-[1280px]">
  <div class="xds-outer grid grow justify-center">
    <div data-app-frame-nav><nav>XDS Nav</nav></div>
    <div class="xds-inner col-start-2 min-w-0 grid grid-cols-1">
      <main class="border-normal mx-auto flex w-full min-w-0 flex-col sm:border-x">
        <div>
          <div class="sticky top-0 xds-topbar" style="height:53px;background:#fff;box-sizing:border-box;">
            <div class="xds-topbar-bg" style="position:absolute;inset:0;pointer-events:none;background:#fff;z-index:1;"></div>
            <span style="position:relative;z-index:2;">For you / Following</span>
          </div>
        </div>
        <section>
          <div role="article" id="_r_1_" style="padding:12px 16px;border-bottom:1px solid rgb(239,243,244);">
            <article role="none">
              <div id="_r_1_-author"><a href="/alice"><span>Alice</span><span>@alice</span></a> · <a href="/alice/status/999001"><time id="_r_1_-time">2h</time></a></div>
              <div id="_r_1_-text">XDS headless test tweet body</div>
              <div id="_r_1_-attachments">
                <div class="xds-grid">
                  <a href="/alice/status/999001/photo/1"><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1ZkAAAAASUVORK5CYII=" alt=""></a>
                  <a href="/alice/status/999001/photo/2"><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1ZkAAAAASUVORK5CYII=" alt=""></a>
                  <a href="/alice/status/999001/photo/3"><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1ZkAAAAASUVORK5CYII=" alt=""></a>
                  <a href="/alice/status/999001/photo/4"><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1ZkAAAAASUVORK5CYII=" alt=""></a>
                </div>
                <div role="article" id="_r_q1_" style="margin-top:8px;padding:8px;border:1px solid #ddd;">
                  <article role="none">
                    <div id="_r_q1_-author"><a href="/bob">@bob</a></div>
                    <div id="_r_q1_-text">quoted text</div>
                    <div id="_r_q1_-counts" role="group"><button data-engagement-action="reply">2</button></div>
                  </article>
                </div>
              </div>
              <div id="_r_1_-counts" role="group">
                <button data-engagement-action="reply">12</button>
                <button data-engagement-action="retweet">3</button>
                <button data-engagement-action="like">45</button>
              </div>
            </article>
          </div>
          <div role="article" id="_r_2_" style="padding:12px 16px;border-bottom:1px solid rgb(239,243,244);">
            <div class="px-4 py-3">
              <div class="xds-pinned">Pinned</div>
              <article role="none">
                <div id="_r_2_-author"><a href="/carol"><span>Carol</span><span>@carol</span></a> · <a href="/carol/status/777001"><time id="_r_2_-time">1h</time></a></div>
                <div id="_r_2_-text">XDS profile wrapped tweet body</div>
                <div id="_r_2_-attachments">
                  <div class="xds-wrapped-media">
                    <a href="/carol/status/777001/photo/1"><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1ZkAAAAASUVORK5CYII=" alt=""></a>
                    <a href="/carol/status/777001/photo/2"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt=""></a>
                  </div>
                  <div role="article" id="_r_q2_" style="margin-top:8px;padding:8px;border:1px solid #ddd;">
                    <div class="px-2">
                      <article role="none">
                        <div id="_r_q2_-author"><a href="/erin"><span>Erin</span><span>@erin</span></a></div>
                        <div id="_r_q2_-text">wrapped quoted text</div>
                        <div id="_r_q2_-counts" role="group"><button data-engagement-action="reply">4</button></div>
                      </article>
                    </div>
                  </div>
                </div>
                <div id="_r_2_-counts" role="group">
                  <button data-engagement-action="reply">9</button>
                  <button data-engagement-action="retweet">2</button>
                  <button data-engagement-action="like">33</button>
                  <a href="/carol/status/777001/analytics">880</a>
                </div>
              </article>
            </div>
          </div>
          <div class="sticky top-0 xds-sec-sticky" style="height:24px;">section sticky</div>
          <div style="height:700px;"></div>
        </section>
        <div class="sticky top-0 h-screen xds-hscreen-sticky" style="pointer-events:none;"></div>
      </main>
      <aside>XDS Aside</aside>
    </div>
  </div>
</div>
<script src="/x-ui-enhancer.user.js"></script>
</body>
</html>`;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

function startLayoutServer() {
  return new Promise((resolve, reject) => {
    const htmlText = fs.readFileSync(html, 'utf8');
    const userJs = fs.readFileSync(path.join(__dirname, '..', 'x-ui-enhancer.user.js'), 'utf8');
    const server = http.createServer((req, res) => {
      let pathname = '/';
      try { pathname = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname); } catch (e) { /* ignore */ }
      if (pathname === '/x-ui-enhancer.user.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(userJs);
      } else if (pathname === '/xds') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(XDS_HTML);
      } else if (pathname === '/' || pathname === '/layout' || pathname === '/search' || pathname === '/home') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(htmlText);
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('not found');
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

async function cdpEval(send, expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r && r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'CDP evaluate exception');
  return r && r.result ? r.result.value : undefined;
}

async function runLayoutPhase(send) {
  const { server, port } = await startLayoutServer();
  try {
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    const origin = 'http://127.0.0.1:' + port;
    await send('Page.navigate', { url: origin + '/layout?layout-only=1' });
    let ready = false;
    for (let i = 0; i < 120; i++) {
      try {
        ready = await cdpEval(send,
          "!!(location.protocol==='http:' && location.origin==='" + origin + "' && (document.readyState==='interactive' || document.readyState==='complete') && window.__xuiLayoutReady && window.__xuiMeasureLayout && window.__xuiEnhancer && document.getElementById('xui-host') && document.getElementById('xui-host').shadowRoot && document.getElementById('xui-host').shadowRoot.querySelector('.xui-row[data-key=\"hideTrends\"] input[type=\"checkbox\"]'))");
        if (ready) break;
      } catch (e) { /* retry */ }
      await sleep(50);
    }
    if (!ready) {
      let diag = '';
      try {
        diag = await cdpEval(send,
          "JSON.stringify({href:location.href,ready:document.readyState,layoutReady:!!window.__xuiLayoutReady,enhancer:!!window.__xuiEnhancer,host:!!document.getElementById('xui-host'),body:(document.body&&document.body.innerText||'').slice(0,200)})");
      } catch (e) { diag = String(e && e.message || e); }
      return { error: 'layout hook 未就绪 ' + diag, viewports: [] };
    }
    await sleep(120);

    const scenarios = [
      { name: 'three-col-1920', vw: 1920, vh: 1080, hideTrends: false, colWidth: 900, sidebarVisible: true, mainColumn: false, searchRoute: false },
      { name: 'three-col-1440', vw: 1440, vh: 900, hideTrends: false, colWidth: 900, sidebarVisible: true, mainColumn: false, searchRoute: false },
      { name: 'three-col-1280', vw: 1280, vh: 800, hideTrends: false, colWidth: 900, sidebarVisible: true, mainColumn: false, searchRoute: false },
      { name: 'three-col-1024', vw: 1024, vh: 768, hideTrends: false, colWidth: 900, sidebarVisible: true, mainColumn: false, searchRoute: false },
      { name: 'three-col-2560', vw: 2560, vh: 1440, hideTrends: false, colWidth: 900, sidebarVisible: true, mainColumn: false, searchRoute: false },
      { name: 'hidden-wide-1920-900', vw: 1920, vh: 1080, hideTrends: true, colWidth: 900, sidebarVisible: true, mainColumn: false, searchRoute: false },
      { name: 'hidden-wide-1920-1100', vw: 1920, vh: 1080, hideTrends: true, colWidth: 1100, sidebarVisible: true, mainColumn: false, searchRoute: false },
      { name: 'hidden-wide-2560-900', vw: 2560, vh: 1440, hideTrends: true, colWidth: 900, sidebarVisible: true, mainColumn: false, searchRoute: false },
      { name: 'hidden-wide-2560-1100', vw: 2560, vh: 1440, hideTrends: true, colWidth: 1100, sidebarVisible: true, mainColumn: false, searchRoute: false },
      { name: 'hidden-column-1920-1100', vw: 1920, vh: 1080, hideTrends: true, colWidth: 1100, sidebarVisible: true, mainColumn: true, searchRoute: false },
      { name: 'hidden-column-2560-1100', vw: 2560, vh: 1440, hideTrends: true, colWidth: 1100, sidebarVisible: true, mainColumn: true, searchRoute: false },
      { name: 'hidden-narrow-1440', vw: 1440, vh: 900, hideTrends: true, colWidth: 900, sidebarVisible: true, mainColumn: false, searchRoute: false },
      { name: 'hidden-narrow-1280', vw: 1280, vh: 800, hideTrends: true, colWidth: 900, sidebarVisible: true, mainColumn: false, searchRoute: false },
      { name: 'hidden-narrow-1024', vw: 1024, vh: 768, hideTrends: true, colWidth: 700, sidebarVisible: true, mainColumn: false, searchRoute: false },
      { name: 'search-with-sidebar-1920', vw: 1920, vh: 1080, hideTrends: true, colWidth: 900, sidebarVisible: true, mainColumn: false, searchRoute: true },
      { name: 'search-no-sidebar-1920', vw: 1920, vh: 1080, hideTrends: true, colWidth: 900, sidebarVisible: false, mainColumn: false, searchRoute: true },
      { name: 'no-sidebar-1920', vw: 1920, vh: 1080, hideTrends: false, colWidth: 900, sidebarVisible: false, mainColumn: false, searchRoute: false },
      { name: 'three-col-1920-off100', vw: 1920, vh: 1080, hideTrends: false, colWidth: 900, layoutOffset: 100, sidebarVisible: true, mainColumn: false, searchRoute: false },
      { name: 'hidden-wide-1920-off120', vw: 1920, vh: 1080, hideTrends: true, colWidth: 900, layoutOffset: 120, sidebarVisible: true, mainColumn: false, searchRoute: false },
    ];
    const viewports = [];
    for (const sc of scenarios) {
      await send('Emulation.setDeviceMetricsOverride', { width: sc.vw, height: sc.vh, deviceScaleFactor: 1, mobile: false });
      await sleep(40);
      await cdpEval(send, `(function(){var h=window.__xuiLayoutHooks;h.reset();h.setColWidth(${sc.colWidth});h.setHideTrends(${sc.hideTrends});h.setSidebarVisible(${sc.sidebarVisible});h.setMainColumn(${sc.mainColumn});h.setSearchRoute(${sc.searchRoute});h.setLayoutOffset(${sc.layoutOffset || 0});return true;})()`);
      await sleep(100);
      const measured = await cdpEval(send, 'window.__xuiMeasureLayout()');
      viewports.push(Object.assign({ name: sc.name, expectVw: sc.vw, expectCol: sc.colWidth, mainColumn: sc.mainColumn, searchRoute: sc.searchRoute, sidebarVisible: sc.sidebarVisible }, measured || {}));
    }
    return { viewports };
  } catch (e) {
    return { error: String(e && e.message || e), viewports: [] };
  } finally {
    await new Promise((resolve) => server.close(() => resolve()));
  }
}

async function runXdsPhase(send) {
  const { server, port } = await startLayoutServer();
  try {
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    const origin = 'http://127.0.0.1:' + port;
    await send('Page.navigate', { url: origin + '/xds' });
    let ready = false;
    for (let i = 0; i < 120; i++) {
      try {
        ready = await cdpEval(send, "!!(window.__xuiEnhancer && document.getElementById('xui-host') && document.getElementById('xui-host').shadowRoot && document.querySelector('[data-app-frame] main'))");
        if (ready) break;
      } catch (e) { /* retry */ }
      await sleep(50);
    }
    if (!ready) return { error: 'XDS page hook 未就绪' };
    await sleep(120);

    const setSetting = async (key, val) => {
      await cdpEval(send, `(function(){
        var sr = document.getElementById('xui-host').shadowRoot;
        var inp = sr.querySelector('.xui-row[data-key="${key}"] input');
        if (!inp) return false;
        if (inp.type === 'checkbox') inp.checked = ${JSON.stringify(!!val)};
        else inp.value = ${JSON.stringify(String(val))};
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        window.__xuiEnhancer.apply();
        window.__xuiEnhancer.scanDynamic();
        return true;
      })()`);
      await sleep(80);
    };
    const measure = () => cdpEval(send, `(function(){
      var vw = document.documentElement.clientWidth || window.innerWidth;
      var body = document.body;
      var q2 = function(n){ return Math.round(n * 100) / 100; };
      var main = document.querySelector('[data-app-frame] main');
      var nav = document.querySelector('[data-app-frame-nav] nav');
      var aside = document.querySelector('[data-app-frame] aside');
      var mr = main.getBoundingClientRect(), nr = nav.getBoundingClientRect(), ar = aside.getBoundingClientRect();
      var ag = document.getElementById('_r_1_-counts');
      var qt = document.getElementById('_r_q1_');
      var ag2 = document.getElementById('_r_2_-counts');
      var qt2 = document.getElementById('_r_q2_');
      var grid = document.querySelector('.xds-grid');
      var img0 = grid && grid.querySelector('img');
      var topbar = document.querySelector('.xds-topbar');
      var topbarBg = document.querySelector('.xds-topbar-bg');
      var secSticky = document.querySelector('.xds-sec-sticky');
      var hscreenSticky = document.querySelector('.xds-hscreen-sticky');
      var firstTweet = document.getElementById('_r_1_');
      var overflow = Math.max((document.documentElement.scrollWidth || 0) - vw, body ? (body.scrollWidth || 0) - vw : 0, 0);
      var tbBgRect = topbarBg ? topbarBg.getBoundingClientRect() : null;
      return {
        isXds: window.__xuiEnhancer.isXdsMode(),
        mainW: q2(mr.width),
        mainLeft: q2(mr.left),
        mainCenterOffset: q2(mr.left + mr.width / 2 - vw / 2),
        navLeft: q2(nr.left),
        asideDisplay: getComputedStyle(aside).display,
        rightMargin: getComputedStyle(aside).display !== 'none' ? q2(vw - ar.right) : q2(vw - mr.right),
        overflow: q2(overflow),
        mainBorderLeft: getComputedStyle(main).borderLeftColor,
        gridOk: !!(grid && grid.classList.contains('xui-mg') && grid.getAttribute('data-n') === '4' && grid.getAttribute('data-cols') === '2'),
        gridImgFit: img0 ? getComputedStyle(img0).objectFit : null,
        agMaxW: ag ? getComputedStyle(ag).maxWidth : null,
        hasTray: !!(ag && ag.querySelector('.xui-act-tray')),
        hasShot: !!(ag && ag.querySelector('.xui-shot-btn')),
        hasDlAll: !!(ag && ag.querySelector('.xui-dl-all')),
        quoteBtnCount: qt ? qt.querySelectorAll('.xui-act-tray, .xui-shot-btn, .xui-dl-all').length : -1,
        wrappedHasTray: !!(ag2 && ag2.querySelector('.xui-act-tray')),
        wrappedHasShot: !!(ag2 && ag2.querySelector('.xui-shot-btn')),
        wrappedHasDlAll: !!(ag2 && ag2.querySelector('.xui-dl-all')),
        wrappedQuoteBtnCount: qt2 ? qt2.querySelectorAll('.xui-act-tray, .xui-shot-btn, .xui-dl-all').length : -1,
        frameVar: document.querySelector('[data-app-frame]').style.getPropertyValue('--x-main-column-width').trim(),
        topbarPos: topbar ? getComputedStyle(topbar).position : null,
        topbarH: topbar ? q2(topbar.getBoundingClientRect().height) : null,
        topbarBgW: tbBgRect ? q2(tbBgRect.width) : null,
        topbarBgH: tbBgRect ? q2(tbBgRect.height) : null,
        secStickyPos: secSticky ? getComputedStyle(secSticky).position : null,
        hscreenStickyPos: hscreenSticky ? getComputedStyle(hscreenSticky).position : null,
        firstTweetY: firstTweet ? q2(firstTweet.getBoundingClientRect().top) : null,
      };
    })()`);

    await setSetting('hideTrends', false);
    await setSetting('layoutOffset', 0);
    await setSetting('colWidth', 700);
    const m700 = await measure();
    await setSetting('colWidth', 1200);
    const m1200 = await measure();
    await setSetting('colWidth', 900);
    await setSetting('layoutOffset', 0);
    const m900 = await measure();
    await setSetting('layoutOffset', 100);
    const m3Off = await measure();
    await setSetting('hideTrends', true);
    await setSetting('colWidth', 900);
    await setSetting('layoutOffset', 0);
    const mHid = await measure();
    await setSetting('layoutOffset', 100);
    const mHidOff = await measure();
    await setSetting('noTimelineBorder', true);
    const mNoBorder = await measure();
    await setSetting('hideTopBar', true);
    const mHideTop = await measure();
    const mHideTopScroll = await cdpEval(send, `(function(){
      window.scrollTo(0, 400);
      var tb = document.querySelector('.xds-topbar');
      var bg = document.querySelector('.xds-topbar-bg');
      var res = {
        scrollY: Math.round(window.scrollY * 100) / 100,
        topbarY400: tb ? Math.round(tb.getBoundingClientRect().y * 100) / 100 : null,
        topbarBgH400: bg ? Math.round(bg.getBoundingClientRect().height * 100) / 100 : null,
        topbarBgW400: bg ? Math.round(bg.getBoundingClientRect().width * 100) / 100 : null,
      };
      window.scrollTo(0, 0);
      return res;
    })()`);
    await setSetting('hideTopBar', false);
    const wrappedShot = await cdpEval(send, `(function(){
      var api = window.__xuiEnhancer;
      var w = document.getElementById('_r_2_');
      var data = api.extractTweetCardData(w);
      var canvas = api.renderTweetCardCanvas(data, {});
      var url = canvas && canvas.toDataURL ? canvas.toDataURL('image/png') : '';
      return {
        displayName: data.displayName,
        handle: data.handle,
        text: data.text,
        imgCount: data.images.length,
        quoteText: data.quote ? data.quote.text : '',
        reply: data.stats.reply,
        isCanvas: !!(canvas && canvas.tagName === 'CANVAS'),
        width: canvas ? canvas.width : 0,
        height: canvas ? canvas.height : 0,
        pngPrefix: url.slice(0, 22),
      };
    })()`);
    return { m700, m1200, m900, m3Off, mHid, mHidOff, mNoBorder, mHideTop, mHideTopScroll, wrappedShot };
  } catch (e) {
    return { error: String(e && e.message || e) };
  } finally {
    await new Promise((resolve) => server.close(() => resolve()));
  }
}

async function runEdge() {
  const port = await freePort();
  const child = spawn(edge, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--user-data-dir=' + profile,
    '--window-size=1920,1080',
    '--remote-debugging-port=' + port,
    pathToFileURL(html).href,
  ], { stdio: 'ignore' });

  let ws = null;
  try {
    let target = null;
    for (let i = 0; i < 80; i++) {
      try {
        const r = await fetch('http://127.0.0.1:' + port + '/json');
        if (r.ok) {
          const arr = await r.json();
          target = arr.find((t) => t.type === 'page' && t.url && t.url.indexOf('headless-colwidth.html') >= 0)
            || arr.find((t) => t.type === 'page');
          if (target) break;
        }
      } catch (e) { /* retry */ }
      await sleep(150);
    }
    if (!target) throw new Error('无法连接 Edge 远程调试端口');

    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve);
      ws.addEventListener('error', reject);
    });

    let nextId = 0;
    const pending = new Map();
    ws.addEventListener('message', (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message || JSON.stringify(m.error)));
        else p.resolve(m.result);
      }
    });
    const send = (method, params) => new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id: id, method: method, params: params || {} }));
    });

    await send('Runtime.enable');

    let raw = '';
    for (let i = 0; i < 150; i++) {
      try {
        const r = await send('Runtime.evaluate', {
          expression: "(document.getElementById('result')||{}).textContent||''",
          returnByValue: true,
        });
        raw = (r && r.result && r.result.value) || '';
        if (raw.indexOf('XUI_JSON:') === 0) break;
      } catch (e) { /* retry */ }
      await sleep(100);
    }
    if (raw.indexOf('XUI_JSON:') !== 0) {
      let body = '';
      try {
        const r = await send('Runtime.evaluate', { expression: 'document.body && document.body.innerText', returnByValue: true });
        body = (r && r.result && r.result.value) || '';
      } catch (e) { /* ignore */ }
      throw new Error('没拿到测量结果：' + String(raw || body).slice(0, 1200));
    }
    const data = JSON.parse(raw.slice('XUI_JSON:'.length));

    // 视频全屏实测：通过 CDP userGesture 赋予用户激活，确保 requestFullscreen 可用
    try {
      const fr = await send('Runtime.evaluate', {
        expression: 'window.__xuiRunFullscreenTest && window.__xuiRunFullscreenTest()',
        awaitPromise: true,
        userGesture: true,
        returnByValue: true,
      });
      const fval = fr && fr.result && fr.result.value;
      data.fullscreen = typeof fval === 'string' ? JSON.parse(fval) : { error: 'no fullscreen result' };
    } catch (e) {
      data.fullscreen = { error: String(e && e.message || e) };
    }

    try {
      const vr = await send('Runtime.evaluate', {
        expression: 'window.__xuiRunVerticalFullscreenTest && window.__xuiRunVerticalFullscreenTest()',
        awaitPromise: true,
        userGesture: true,
        returnByValue: true,
      });
      const vval = vr && vr.result && vr.result.value;
      data.verticalFullscreen = typeof vval === 'string' ? JSON.parse(vval) : { error: 'no vertical fullscreen result' };
    } catch (e) {
      data.verticalFullscreen = { error: String(e && e.message || e) };
    }

    data.layout = await runLayoutPhase(send);
    data.xds = await runXdsPhase(send);

    try { await send('Browser.close'); } catch (e) { /* ignore */ }
    return data;
  } finally {
    try { if (ws && ws.readyState === 1) ws.close(); } catch (e) { /* ignore */ }
    try { child.kill(); } catch (e) { /* ignore */ }
    await sleep(300);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch (e) { /* ignore */ }
  }
}

async function main() {
  let data;
  try {
    data = await runEdge();
  } catch (e) {
    console.log('FAIL: ' + String(e && e.message || e));
    process.exit(1);
  }

  const problems = [];
  const num = (v) => typeof v === 'number' && isFinite(v);
  const toNum = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));
  if (!data.ok) problems.push('页面脚本报错：' + (data.errors || []).join(' | '));
  if (!num(data.w700)) problems.push('w700 无值');
  if (!num(data.w1200)) problems.push('w1200 无值');
  if (!num(data.wAfterRewrite)) problems.push('wAfterRewrite 无值');
  if (num(data.w700) && Math.abs(data.w700 - 700) > 2) {
    problems.push('列宽 700 实测应约 700px：' + data.w700);
  }
  if (num(data.w1200) && Math.abs(data.w1200 - 1200) > 2) {
    problems.push('列宽 1200 实测应约 1200px：' + data.w1200);
  }
  if (num(data.w700) && num(data.w1200) && !(data.w1200 > data.w700 + 200)) {
    problems.push('拖到 1200 后可视宽度没有明显变大：' + data.w700 + ' → ' + data.w1200);
  }
  if (num(data.w1200) && data.w1200 < 1100) {
    problems.push('列宽 1200 被夹住（未突破 990px 固定宽包裹层 / header 留白误扣）：' + data.w1200);
  }
  if (num(data.wAfterRewrite) && num(data.w1200) && Math.abs(data.wAfterRewrite - data.w1200) > 2) {
    problems.push('React 重写普通 inline style 后宽度未保持预期：' + data.wAfterRewrite + '（期望 ' + data.w1200 + '）');
  }
  if (data.fixedMaxWidthAfterRewrite !== 'none') {
    problems.push('祖先 max-width 未被 CSS 覆盖为 none：' + data.fixedMaxWidthAfterRewrite);
  }
  const fixedCompW = parseFloat(String(data.fixedComputedWidthAfterRewrite || ''));
  if (!isFinite(fixedCompW) || fixedCompW <= 1000) {
    problems.push('祖先固定 990px 未被 CSS 解除（computed width=' + data.fixedComputedWidthAfterRewrite + '）');
  }
  const d = data.diagAfterRewrite || {};
  if (!num(d.actual)) problems.push('诊断读数 actual 无值');
  else if (num(data.wAfterRewrite) && Math.abs(d.actual - data.wAfterRewrite) > 3) {
    problems.push('诊断 actual 与实际可视宽度不一致：' + d.actual + ' vs ' + data.wAfterRewrite);
  }
  if (!num(d.cssVar) || d.cssVar <= 0) problems.push('诊断未读到 --xui-col');
  const expectedAvail = (num(data.clientWidthAtDiag) ? data.clientWidthAtDiag : 1920) - 275 - 350 - 16;
  if (num(d.available) && Math.abs(d.available - expectedAvail) > 2) {
    problems.push('v0.5.10：available 应扣除可见侧栏 350 与边距 16（期望约 ' + expectedAvail + '，实际 ' + d.available +
      '，clientWidth=' + data.clientWidthAtDiag + '，--xui-vw=' + data.vwVarAtDiag + '）');
  }
  if (data.grid2 !== false) problems.push('2 图仍被套进宫格（应保持原生）');
  if (data.grid3 !== true) problems.push('3 图没有进入宫格');
  if (data.grid3ObjectFit !== 'cover') problems.push('宫格图片 object-fit 不是 cover：' + data.grid3ObjectFit);
  if (!/^rgba?\(0, 0, 0, 0\)$|^transparent$/.test(String(data.grid3Bg))) {
    problems.push('宫格容器仍有背景色：' + data.grid3Bg);
  }
  if (data.grid3Gap !== '4px') problems.push('标准九宫格 gap 应为 4px（v0.5.2）：' + data.grid3Gap);
  if (data.compactScheme !== 'compact') problems.push('切到紧凑封面后 data-scheme 不是 compact：' + data.compactScheme);
  if (data.compactGap !== '1px') problems.push('紧凑封面 gap 应为 1px（与标准九宫格区分）：' + data.compactGap);

  const dl = (data.diagWithLimiter || {}).limiter;
  if (!dl) problems.push('诊断没有报出 800px 的祖先 max-width 限制');
  else if (dl.prop !== 'max-width' || !num(dl.limitPx) || Math.abs(dl.limitPx - 800) > 4) {
    problems.push('max-width 限制诊断不对：' + JSON.stringify(dl));
  }
  const dw = (data.diagWithWidthLimiter || {}).limiter;
  if (!dw) problems.push('诊断没有报出 800px 的固定 width 限制');
  else if (dw.prop !== 'width' || !num(dw.limitPx) || Math.abs(dw.limitPx - 800) > 4) {
    problems.push('固定 width 限制诊断不对：' + JSON.stringify(dw));
  }

  // ---------- v0.5.6 宽列媒体 / 九宫格 / 个人主页实测判定 ----------
  const tvm = data.twoVideo || {};
  if (!num(tvm.bottomGap) || Math.abs(tvm.bottomGap) > 8) {
    problems.push('2 视频并排媒体外层到底部视频留白过大（bottomGap 应 <= 8px）：' + tvm.bottomGap);
  }
  if (!num(tvm.barGap) || tvm.barGap < -2 || tvm.barGap > 12) {
    problems.push('2 视频并排操作栏未紧贴媒体下方（barGap 应 -2~12px）：' + tvm.barGap);
  }
  if (tvm.visible !== true) {
    problems.push('2 视频并排存在不可见视频（要求 width>100 且 height>150）：' + JSON.stringify([tvm.mediaW, tvm.mediaH]));
  }
  if (tvm.overlap !== false) problems.push('2 视频并排的两个视频互相重叠');

  const svm = data.singleVertical || {};
  if (!num(svm.bottomGap) || Math.abs(svm.bottomGap) > 8) {
    problems.push('单竖屏视频宽列下方出现大空白（bottomGap 应 <= 8px）：' + svm.bottomGap);
  }
  if (svm.visible !== true) {
    problems.push('单竖屏视频不可见或塌陷（要求 width>100 且 height>150）：' + JSON.stringify([svm.mediaW, svm.mediaH]));
  }
  if (!num(svm.barGap) || svm.barGap < -2 || svm.barGap > 12) {
    problems.push('单竖屏视频操作栏未紧贴媒体下方：' + svm.barGap);
  }

  for (const [label, key] of [['1 视频 + 1 图', 'videoImg'], ['1 视频 + 2 图', 'videoImg2']]) {
    const m = data[key] || {};
    if (m.gridClasses !== false) problems.push(label + '混排被套进宫格 .xui-mg（应保持混排保护）');
    if (!num(m.bottomGap) || Math.abs(m.bottomGap) > 8) {
      problems.push(label + '混排媒体外层下方出现大空白（bottomGap 应 <= 8px）：' + m.bottomGap);
    }
    if (m.overlap !== false) problems.push(label + '混排媒体互相重叠');
    if (m.visible !== true) {
      problems.push(label + '混排存在塌陷/不可见媒体：' + JSON.stringify([m.mediaW, m.mediaH]));
    }
    if (!num(m.barGap) || m.barGap < -2 || m.barGap > 12) {
      problems.push(label + '混排操作栏未紧贴媒体下方：' + m.barGap);
    }
  }

  const wsi = data.wideSingleImg || {};
  if (wsi.pos !== 'absolute') problems.push('单图 tweetPhoto 宽列下 computed position 应为 absolute：' + wsi.pos);
  if (!num(wsi.photoH) || wsi.photoH < 200) problems.push('单图 tweetPhoto 宽列下高度塌陷：' + wsi.photoH);
  if (!num(wsi.bottomGap) || Math.abs(wsi.bottomGap) > 2) {
    problems.push('单图比例占位盒与 tweetPhoto 底部不一致（bottomGap 应 <= 2px）：' + wsi.bottomGap);
  }
  if (wsi.imgFills !== true) problems.push('单图 opacity:0 图片未铺满 tweetPhoto');
  if (wsi.gridClasses !== false) problems.push('单图被误标九宫格类');
  if (wsi.dlBtnCount !== 0) problems.push('单图不应注入 .xui-dl-btn：' + wsi.dlBtnCount);

  const vfs = data.verticalFullscreen || {};
  if (vfs.beforeVideoH !== undefined && !num(vfs.beforeVideoH)) problems.push('单竖屏视频全屏前高度无值');
  if (vfs.entered !== true) {
    problems.push('单竖屏视频无法进入全屏实测：' + (vfs.error || 'entered=false'));
  } else {
    if (String(vfs.fsVideoMaxH) !== 'none') problems.push('单竖屏全屏后 video max-height 应为 none：' + vfs.fsVideoMaxH);
    if (String(vfs.fsVideoMaxW) !== 'none') problems.push('单竖屏全屏后 video max-width 应为 none：' + vfs.fsVideoMaxW);
    if (String(vfs.fsShellMaxH) === '510px') problems.push('单竖屏全屏后外壳仍被 510px 限高');
    if (vfs.fsShellMatches !== true) problems.push('单竖屏 videoPlayer 未成为 :fullscreen 元素');
    if (!num(vfs.fsShellW) || vfs.fsShellW < 350) problems.push('单竖屏全屏后外壳宽度未铺开：' + vfs.fsShellW);
    if (!num(vfs.fsShellH) || vfs.fsShellH < 250) problems.push('单竖屏全屏后外壳高度未铺开：' + vfs.fsShellH);
    if (!num(vfs.fsVideoW) || vfs.fsVideoW < 350 || !num(vfs.fsVideoH) || vfs.fsVideoH < 250) {
      problems.push('单竖屏全屏后 video 未铺开：' + vfs.fsVideoW + '×' + vfs.fsVideoH);
    }
    if (String(vfs.afterExitVideoMaxH) !== 'none') {
      problems.push('单竖屏退出全屏后 video max-height 应恢复 none：' + vfs.afterExitVideoMaxH);
    }
  }

  // ⑤ 5 图九宫格（4 层嵌套含 absolute 中间祖先）
  const g5 = data.grid5 || {};
  if (g5.gridOk !== true) problems.push('5 图未进入 data-cols=3 九宫格');
  if (g5.hostOuter !== true) problems.push('5 图外层 4 层占位盒未标 .xui-mg-host');
  if (g5.hostAbs !== true) problems.push('5 图中间 absolute 祖先未标 .xui-mg-host（宫格可能脱离文档流覆盖操作栏）');
  if (g5.visible !== true) problems.push('5 图存在不可见照片');
  if (g5.overlap !== false) problems.push('5 图照片互相重叠');
  if (!num(g5.barGap) || g5.barGap < 0) {
    problems.push('5 图九宫格底部与操作栏重叠或覆盖操作栏（barGap 应 >= 0）：' + g5.barGap);
  }
  if (!num(g5.bottomGap) || Math.abs(g5.bottomGap) > 4) {
    problems.push('5 图九宫格底部留白过大（bottomGap 应 <= 4px）：' + g5.bottomGap);
  }

  // ⑥ 4 竖屏图带窄 <a> 包装
  const g4v = data.grid4Vert || {};
  if (g4v.gridOk !== true) problems.push('4 竖屏图未进入九宫格');
  if (g4v.cellCount !== 4) problems.push('4 竖屏图 .xui-mg-cell 数量不是 4：' + g4v.cellCount);
  if (!num(g4v.minImgW) || g4v.minImgW < 200) {
    problems.push('4 竖屏图被缩成窄条（最小图宽应 >= 200px）：' + g4v.minImgW);
  }
  if (!num(g4v.maxWidthGap) || Math.abs(g4v.maxWidthGap) > 2) {
    problems.push('4 竖屏图未填充网格列宽（列宽 - 图宽应 <= 2px）：' + g4v.maxWidthGap);
  }
  if (!num(g4v.bottomGap) || Math.abs(g4v.bottomGap) > 2) {
    problems.push('4 竖屏图底部留白过大（bottomGap 应 <= 2px）：' + g4v.bottomGap);
  }
  if (g4v.visible !== true) problems.push('4 竖屏图存在不可见图片');

  // ⑦ 个人主页深层 max-width:600px 包装
  const prof = data.profile || {};
  if (!(prof.headW1 >= prof.colWidth - 2 && prof.headW2 >= prof.colWidth - 2)) problems.push('v0.5.12：个人主页头部无语义 600px 包装未拉宽：' + prof.headW1 + '/' + prof.headW2 + ' vs ' + prof.colWidth);
if (prof.wrapInner !== true) problems.push('个人主页深层 max-width:600px 包装未标 .xui-wide-inner');
  if (prof.sectionInner !== true) problems.push('个人主页 section[role="region"] 自身未标 .xui-wide-inner');
  if (!num(prof.sectionW) || Math.abs(prof.sectionW - 1200) > 2) {
    problems.push('个人主页 section 自身 max-width:600px 未解除（应约 1200px）：' + prof.sectionW);
  }
  if (!num(prof.articleW) || Math.abs(prof.articleW - 1200) > 2) {
    problems.push('个人主页 article 未拉宽到约 1200px：' + prof.articleW);
  }
  const rrw = data.reactRewrite || {};
  if (rrw.removed !== true) problems.push('v0.5.9：React 重写夹具未移除 .xui-wide-host / .xui-wide-inner');
  if (!num(rrw.primaryWAfterRemove) || rrw.primaryWAfterRemove > 700) {
    problems.push('v0.5.9：移除宽列类后主列应被 600px 限制（夹具未生效）：' + rrw.primaryWAfterRemove);
  }
  if (!num(rrw.sectionWAfterRemove) || rrw.sectionWAfterRemove > 700) {
    problems.push('v0.5.9：移除 section 自身 .xui-wide-inner 后应回到 600px：' + rrw.sectionWAfterRemove);
  }
  if (rrw.hostRestored !== true || rrw.sectionInnerRestored !== true || rrw.wrapInnerRestored !== true) {
    problems.push('v0.5.9：React 抹掉 className 后 attributes 观察器未自动恢复布局类：' + JSON.stringify(rrw));
  }
  if (!num(rrw.primaryWAfterRestore) || Math.abs(rrw.primaryWAfterRestore - 1200) > 2) {
    problems.push('v0.5.9：恢复后主列宽度未回到 1200px：' + rrw.primaryWAfterRestore);
  }
  if (!num(rrw.sectionWAfterRestore) || Math.abs(rrw.sectionWAfterRestore - 1200) > 2) {
    problems.push('v0.5.9：恢复后 section 宽度未回到 1200px：' + rrw.sectionWAfterRestore);
  }

  // ---------- v0.2.9/v0.3.0 实测判定 ----------
  for (const [label, v] of [
    ['#react-root', data.reactRootZoom],
    ['#layers', data.layersZoom],
    ['primaryColumn', data.primaryColumnZoom],
    ['sidebarColumn', data.sidebarZoom],
    ['main', data.mainZoom],
  ]) {
    if (!isFinite(toNum(v)) || Math.abs(toNum(v) - 1) > 0.001) {
      problems.push(label + ' computed zoom 应为 1（不得缩放容器）：' + v);
    }
  }
  if (!isFinite(toNum(data.tweetZoom115)) || Math.abs(toNum(data.tweetZoom115) - 1.15) > 0.01) {
    problems.push('115% 时 tweetText zoom 应为 1.15：' + data.tweetZoom115);
  }
  if (!isFinite(toNum(data.tweetZoom140)) || Math.abs(toNum(data.tweetZoom140) - 1.4) > 0.01) {
    problems.push('140% 时 tweetText zoom 应为 1.4：' + data.tweetZoom140);
  }
  if (String(data.tweetFsMain140) !== '1.4') {
    problems.push('140% 时 --xui-fs-main 应为 1.4：' + data.tweetFsMain140);
  }
  if (num(data.tweetH115) && num(data.tweetH140) && !(data.tweetH140 > data.tweetH115)) {
    problems.push('字号放大后 tweetText 渲染高度未变大：' + data.tweetH115 + ' → ' + data.tweetH140);
  }
  if (!isFinite(toNum(data.tweetZoomAfter)) || Math.abs(toNum(data.tweetZoomAfter) - 1.15) > 0.01) {
    problems.push('字号调回 115% 后 tweetText zoom 未复原：' + data.tweetZoomAfter);
  }
  if (!num(data.menuDx) || Math.abs(data.menuDx) > 2) {
    problems.push('#layers 分享菜单横向偏移过大：dx=' + data.menuDx + 'px（按钮 ' + data.btnLeft + ' / 菜单 ' + data.menuLeft + '）');
  }
  if (!num(data.menuDy) || Math.abs(data.menuDy) > 2) {
    problems.push('#layers 分享菜单纵向偏移过大：dy=' + data.menuDy + 'px');
  }
  if (String(data.groupMaxWidth) !== 'none') {
    problems.push('操作栏 max-width 未解除：' + data.groupMaxWidth);
  }
  if (!num(data.groupW700) || data.groupW700 < 426) {
    problems.push('操作栏仍被 425px 夹住：' + data.groupW700);
  }
  if (num(data.groupW700) && num(data.groupW1200) && !(data.groupW1200 > data.groupW700 + 200)) {
    problems.push('操作栏宽度未随列宽等比拉宽：' + data.groupW700 + ' → ' + data.groupW1200);
  }
  if (String(data.fsModalDefault) !== '1') {
    problems.push('未开弹窗覆盖时 --xui-fs-modal 应为 1：' + data.fsModalDefault);
  }
  if (!isFinite(toNum(data.dlgTextDefaultZoom)) || Math.abs(toNum(data.dlgTextDefaultZoom) - 1) > 0.01) {
    problems.push('未开弹窗覆盖时弹窗正文 zoom 应为 1：' + data.dlgTextDefaultZoom);
  }
  if (!isFinite(toNum(data.dlgZoomDefaultLayers)) || Math.abs(toNum(data.dlgZoomDefaultLayers) - 1) > 0.01) {
    problems.push('未开弹窗覆盖时 #layers 内弹窗容器 zoom 应为 1：' + data.dlgZoomDefaultLayers);
  }
  if (String(data.fsModal) !== '1.2') {
    problems.push('弹窗覆盖 120% 后 --xui-fs-modal 应为 1.2：' + data.fsModal);
  }
  if (!isFinite(toNum(data.dlgTextZoomLayers)) || Math.abs(toNum(data.dlgTextZoomLayers) - 1.2) > 0.02) {
    problems.push('弹窗覆盖未作用到 #layers 内正文（应为 1.2）：' + data.dlgTextZoomLayers);
  }
  if (!isFinite(toNum(data.dlgTextZoomRoot)) || Math.abs(toNum(data.dlgTextZoomRoot) - 1.2) > 0.02) {
    problems.push('弹窗覆盖未作用到 #react-root 内正文（应为 1.2）：' + data.dlgTextZoomRoot);
  }
  if (!isFinite(toNum(data.dlgZoomLayers)) || Math.abs(toNum(data.dlgZoomLayers) - 1) > 0.01 ||
      !isFinite(toNum(data.dlgZoomRoot)) || Math.abs(toNum(data.dlgZoomRoot) - 1) > 0.01) {
    problems.push('弹窗容器 zoom 不应被缩放：layers=' + data.dlgZoomLayers + ', root=' + data.dlgZoomRoot);
  }
  if (!isFinite(toNum(data.dlgTextAfterRevertZoom)) || Math.abs(toNum(data.dlgTextAfterRevertZoom) - 1) > 0.01) {
    problems.push('复原弹窗覆盖后正文 zoom 应回到 1：' + data.dlgTextAfterRevertZoom);
  }
  if (!num(data.capH115) || Math.abs(data.capH115 - 38 * 1.15) > 1) {
    problems.push('胶囊 115% 时高度应约 ' + (38 * 1.15).toFixed(1) + 'px：' + data.capH115);
  }
  if (num(data.capH115) && num(data.capH140) && Math.abs(data.capH140 / data.capH115 - 1.4 / 1.15) > 0.03) {
    problems.push('胶囊未随字号倍率等比缩放：' + data.capH115 + ' → ' + data.capH140);
  }
  if (data.routeResizeEvents !== 0) {
    problems.push('onRoute() 期间派发了合成 resize 事件：' + data.routeResizeEvents + ' 次');
  }
  if (data.routeBtnsBefore !== 0 || data.routeBtnsAfter !== 0) {
    problems.push('媒体盒不应出现 .xui-dl-btn（零侵入）：' + data.routeBtnsBefore + ' → ' + data.routeBtnsAfter);
  }
  if (!(data.routeShotBefore >= 1) || data.routeShotAfter !== data.routeShotBefore) {
    problems.push('onRoute() 拆除了已注入操作栏按钮：' + data.routeShotBefore + ' → ' + data.routeShotAfter);
  }
  if (data.routeGridBefore !== true || data.routeGridAfter !== true) {
    problems.push('onRoute() 清除了已应用九宫格：' + data.routeGridBefore + ' → ' + data.routeGridAfter);
  }
  if (!/^4:/.test(String(data.routeGridSig))) {
    problems.push('九宫格幂等签名不对：' + data.routeGridSig);
  }

  // ---------- v0.3.0 新增实测判定 ----------
  // ① 真实 X 单图结构：position 保持 absolute、高度 270px、媒体盒零侵入
  if (data.singlePhotoPos !== 'absolute') {
    problems.push('单图 tweetPhoto computed position 应为 absolute：' + data.singlePhotoPos);
  }
  if (!num(data.singlePhotoHeight) || Math.abs(data.singlePhotoHeight - 270) > 0.5) {
    problems.push('单图 tweetPhoto 渲染高度应为 270px：' + data.singlePhotoHeight);
  }
  if (data.singlePhotoAnchor === true) {
    problems.push('单图 tweetPhoto 不应被加 .xui-dl-anchor');
  }
  if (data.singlePhotoBtnCount !== 0) {
    problems.push('单图 tweetPhoto 内不应注入 .xui-dl-btn：' + data.singlePhotoBtnCount);
  }

  // ①a v0.5.2：4 图外层 56.25% 占比盒 + 2 列嵌套 flex 几何实测
  if (data.quadHostClass !== true) problems.push('4 图外层比例占位盒未标 .xui-mg-host');
  if (data.quadContainerClass !== true) problems.push('4 图嵌套媒体容器未标 .xui-mg');
  if (data.quadColClassOk !== true) problems.push('4 图 2 列嵌套包装层未标 .xui-mg-col');
  if (data.quadCellClassOk !== true) problems.push('4 图单图单元未全部标 .xui-mg-cell');
  if (data.quadOuterPaddingBottom !== '0px') {
    problems.push('4 图外层占位盒 padding-bottom 未清零：' + data.quadOuterPaddingBottom);
  }
  if (!num(data.quadRightGap) || Math.abs(data.quadRightGap) > 2) {
    problems.push('4 图容器未贴合推文列宽（rightGap 应 <= 2px）：' + data.quadRightGap);
  }
  if (!num(data.quadBottomGap) || Math.abs(data.quadBottomGap) > 2) {
    problems.push('4 图容器底部与最后一行图片存在多余空白（bottomGap 应 <= 2px）：' + data.quadBottomGap);
  }
  if (data.quadCellsVisible !== true) problems.push('4 图照片格存在不可见（宽/高 <= 1px）');
  if (data.quadCellsOverlap !== false) problems.push('4 图照片格存在重叠');

  // ①a2 v0.5.2：操作栏对齐夹具（20px 行盒 + Grok/书签/分享 + 注入托盘）
  if (!num(data.alignGroupHeight) || data.alignGroupHeight > 22) {
    problems.push('[role="group"] 高度被按钮撑高（应 <= 22px）：' + data.alignGroupHeight);
  }
  if (data.alignHasTray !== true) problems.push('对齐夹具操作栏缺少 .xui-act-tray');
  if (data.alignHasShot !== true) problems.push('对齐夹具缺少 .xui-shot-btn');
  if (data.alignHasDlAll !== true) problems.push('对齐夹具缺少 .xui-dl-all');
  if (data.alignBtnCount !== 6) problems.push('对齐夹具应有 6 个按钮参与对齐测量：' + data.alignBtnCount);
  if (!num(data.alignCenterMaxDev) || data.alignCenterMaxDev > 2) {
    problems.push('操作栏按钮垂直中心偏差 > 2px：' + data.alignCenterMaxDev);
  }
  if (!num(data.alignCenterSpread) || data.alignCenterSpread > 2) {
    problems.push('操作栏按钮垂直中心最大差值 > 2px：' + data.alignCenterSpread);
  }

  // ①b v0.5.0：浮动下载按钮 .xui-float-dl
  if (data.floatFound !== true) problems.push('Shadow DOM 缺少 .xui-float-dl 浮动下载按钮');
  if (data.floatHiddenInitial !== true) problems.push('浮动下载按钮默认应隐藏：' + data.floatHiddenInitial);
  if (data.floatVisibleAfterOver !== true) problems.push('悬停媒体框后浮动下载按钮未显示');
  // v0.5.2：定位用常量宽 36，按钮视觉宽随 --u 缩放，右间距按缩放折算
  const expectFloatRightGap = 8 - ((num(data.floatBtnW) ? data.floatBtnW : 36) - 36);
  if (!num(data.floatGapRight) || Math.abs(data.floatGapRight - expectFloatRightGap) > 2) {
    problems.push('浮动按钮未贴合媒体框右上角（距右边应约 ' + expectFloatRightGap.toFixed(2) + 'px）：' + data.floatGapRight);
  }
  if (!num(data.floatGapTop) || Math.abs(data.floatGapTop - 8) > 2) {
    problems.push('浮动按钮未贴合媒体框右上角（距上边应约 8px）：' + data.floatGapTop);
  }
  if (data.floatWithinBox !== true) problems.push('浮动按钮位置超出媒体框范围');
  if (data.floatHiddenAfterOut !== true) problems.push('移出媒体框后浮动按钮未隐藏：' + data.floatHiddenAfterOut);

  // ①c v0.5.0：#xui-style 零 :has(，操作栏 .xui-act-group / .xui-act-tray 垂直居中
  if (data.styleHasHas !== false) problems.push('#xui-style 仍含 :has(：' + data.styleHasHas);
  if (data.styleHas75vh !== false) problems.push('#xui-style 仍含 75vh 限高：' + data.styleHas75vh);
  if (data.styleHasDlBtn !== false) problems.push('#xui-style 仍含 .xui-dl-btn：' + data.styleHasDlBtn);
  if (data.styleHasMgOther !== false) problems.push('#xui-style 仍含 .xui-mg-other：' + data.styleHasMgOther);
  if (data.actGroupHasClass !== true) problems.push('推文操作栏未标 .xui-act-group：' + data.actGroupHasClass);
  if (data.actTrayFound !== true) problems.push('推文操作栏缺少 .xui-act-tray 托盘');
  if (!num(data.actGroupTrayCenterDiff) || Math.abs(data.actGroupTrayCenterDiff) > 0.01) {
    problems.push('.xui-act-group 与 .xui-act-tray 垂直中心偏差应为 0px：' + data.actGroupTrayCenterDiff);
  }

  // ② 含 videoComponent 的 3 媒体图文混排不进入九宫格；含文字杂项直接降级
  if (data.mixGridClass !== false) {
    problems.push('含 videoComponent 的 3 媒体混排不应进入 .xui-mg：' + data.mixGridClass);
  }
  if (data.mixOtherCount !== 0) problems.push('混排容器不应出现 .xui-mg-other：' + data.mixOtherCount);
  if (data.textMixGridClass !== false) {
    problems.push('含非照片直接子元素的容器应降级回原生：' + data.textMixGridClass);
  }
  if (data.textMixOtherCount !== 0) problems.push('降级容器不应出现 .xui-mg-other：' + data.textMixOtherCount);

  // ②b v0.5.0：宽列单视频宽度保底 >= 340px，非全屏视频无 75vh 限高
  if (data.videoFloorClass !== true) problems.push('列宽 1200 时 html 未带 .xui-video-floor');
  if (!/^(340px|min\(340px, 100%\))$/.test(String(data.wideVideoMinWidth))) {
    problems.push('宽列 videoComponent min-width 应为 340px：' + data.wideVideoMinWidth);
  }
  if (!num(data.wideVideoWidth) || data.wideVideoWidth < 340) {
    problems.push('宽列单视频被压成窄条（应 >= 340px）：' + data.wideVideoWidth);
  }
  if (String(data.fsVideoNormalMaxH) !== 'none') {
    problems.push('非全屏视频 max-height 应为 none（无 75vh 限制）：' + data.fsVideoNormalMaxH);
  }
  if (num(data.fsVideoNormalW) && Math.abs(data.fsVideoNormalW - 300) > 2) {
    problems.push('非全屏视频宽度应填满 300px 容器：' + data.fsVideoNormalW);
  }
  if (num(data.fsVideoNormalH) && Math.abs(data.fsVideoNormalH - 200) > 2) {
    problems.push('非全屏视频高度应填满 200px 容器：' + data.fsVideoNormalH);
  }

  // ②c v0.5.3：4 张 GIF 横向轮播进入 2×2 九宫格
  if (data.gifHost !== true) problems.push('GIF 轮播外层占位盒未标 .xui-mg-host');
  if (data.gifGrid !== true) problems.push('4 张 GIF 未进入 .xui-mg 九宫格');
  if (String(data.gifN) !== '4' || String(data.gifCols) !== '2' || String(data.gifRows) !== '2') {
    problems.push('4 张 GIF 未按 2×2 九宫格布局：n=' + data.gifN + ' cols=' + data.gifCols + ' rows=' + data.gifRows);
  }
  if (data.gifNavMarked !== true || data.gifNavHidden !== true) {
    problems.push('GIF 轮播翻页箭头未标 .xui-mg-nav 并隐藏：marked=' + data.gifNavMarked + ' hidden=' + data.gifNavHidden);
  }
  if (String(data.gifMinWidth) !== '0px') {
    problems.push('GIF videoComponent min-width 未清零（应为 0px）：' + data.gifMinWidth);
  }
  if (!num(data.gifMaxCompWidth) || data.gifMaxCompWidth >= 340) {
    problems.push('GIF videoComponent 被 340px min-width 撑爆：' + data.gifMaxCompWidth);
  }
  if (data.gifVideoFit !== true) problems.push('GIF <video> object-fit 不是 cover：' + data.gifVideoFit);
  if (!num(data.gifRightGap) || Math.abs(data.gifRightGap) > 2) {
    problems.push('GIF 九宫格未贴合容器宽度（rightGap 应 <= 2px）：' + data.gifRightGap);
  }
  if (!num(data.gifBottomGap) || Math.abs(data.gifBottomGap) > 2) {
    problems.push('GIF 九宫格底部存在多余空白（bottomGap 应 <= 2px）：' + data.gifBottomGap);
  }
  if (data.gifCellsVisible !== true) problems.push('4 个 GIF 媒体格存在不可见（宽/高 <= 1px）');
  if (data.gifCellsOverlap !== false) problems.push('4 个 GIF 媒体格存在重叠');
  if (data.gifNoOverflow !== true) problems.push('GIF 九宫格存在横向溢出');

  // ③ 详情页操作栏按钮对齐
  if (data.detailShotFound !== true) {
    problems.push('详情推文操作栏未注入 .xui-shot-btn');
  }
  if (data.detailShotAlignSelf !== 'center') {
    problems.push('详情页 .xui-shot-btn align-self 应为 center：' + data.detailShotAlignSelf);
  }
  if (!num(data.detailCenterDiff) || data.detailCenterDiff > 2) {
    problems.push('详情页操作栏按钮垂直中心与 reply 偏差 > 2px：' + data.detailCenterDiff);
  }

  // ④ 嵌套两层 [dir="auto"] 的 computed zoom 不叠乘
  const zo = toNum(data.dirOuterZoom);
  const zi = toNum(data.dirInnerZoom);
  if (!isFinite(zo) || Math.abs(zo - 1.15) > 0.02) {
    problems.push('外层 [dir="auto"] computed zoom 应为 1.15：' + data.dirOuterZoom);
  }
  if (!isFinite(zi) || Math.abs(zi - 1) > 0.02) {
    problems.push('内层 [dir="auto"] 不应再次 zoom（应保持 1，避免平方叠乘）：' + data.dirInnerZoom);
  }

  // ⑤ 视频全屏规则（CDP userGesture 实测）
  const fsz = data.fullscreen || {};
  if (fsz.hasMediaBtn !== 0) {
    problems.push('全屏测试视频媒体盒不应注入 .xui-dl-btn：' + fsz.hasMediaBtn);
  }
  if (String(fsz.normalMaxH) !== 'none') {
    problems.push('非全屏视频 max-height 应为 none（无 75vh 限高）：' + fsz.normalMaxH);
  }
  if (num(fsz.normalW) && Math.abs(fsz.normalW - 300) > 2) {
    problems.push('非全屏测试视频宽度应为 300px：' + fsz.normalW);
  }
  if (num(fsz.normalH) && Math.abs(fsz.normalH - 200) > 2) {
    problems.push('非全屏测试视频高度应为 200px：' + fsz.normalH);
  }
  if (fsz.floatShownBeforeFs !== true) {
    problems.push('全屏前悬停视频未显示浮动下载按钮');
  }
  if (fsz.entered !== true) {
    problems.push('无法进入全屏实测：' + (fsz.error || 'entered=false'));
  } else {
    if (String(fsz.fsMaxH) !== 'none') {
      problems.push('全屏后 video max-height 未解除为 none：' + fsz.fsMaxH);
    }
    if (String(fsz.fsMaxW) !== 'none') {
      problems.push('全屏后 video max-width 未解除为 none：' + fsz.fsMaxW);
    }
    if (String(fsz.fsShellMaxH) !== 'none' || String(fsz.fsShellMaxW) !== 'none') {
      problems.push('全屏后外壳 videoPlayer 不应残留 max-height/max-width 限制（应为 none）：' +
        fsz.fsShellMaxH + ' / ' + fsz.fsShellMaxW);
    }
    if (fsz.fsShellMatches !== true) problems.push('videoPlayer 未成为 :fullscreen 元素');
    if (!num(parseFloat(String(fsz.fsShellW))) || parseFloat(String(fsz.fsShellW)) < 350) {
      problems.push('全屏后外壳宽度未铺开（仍为 300px 内联宽）：' + fsz.fsShellW);
    }
    if (!num(parseFloat(String(fsz.fsShellH))) || parseFloat(String(fsz.fsShellH)) < 250) {
      problems.push('全屏后外壳高度未铺开（仍为 200px 内联高）：' + fsz.fsShellH);
    }
    if (fsz.fsFloatHidden !== true) {
      problems.push('全屏后浮动下载按钮未隐藏：' + fsz.fsFloatHidden);
    }
  }

  // ---------- 推文截图 Canvas 渲染 PNG 实测 ----------
  if (data.shotIsCanvas !== true) {
    problems.push('推文截图渲染未返回真实 canvas');
  }
  if (data.shotWidth !== 1376) {
    problems.push('推文截图 canvas.width 应为 1376：' + data.shotWidth);
  }
  if (!num(data.shotHeight) || !(data.shotHeight > 200)) {
    problems.push('推文截图 canvas.height 应大于 200：' + data.shotHeight);
  }
  if (String(data.shotPngPrefix) !== 'data:image/png;base64,') {
    problems.push('推文截图 toDataURL 未返回 PNG data URL：' + data.shotPngPrefix);
  }

  // ---------- v0.5.7 真实 X 多壳推文流回归 ----------
  const rf = data.realFlow || {};
  if (!num(rf.colWidth) || rf.colWidth < 1100) {
    problems.push('真实推文流未在 1200px 宽列下测量：' + rf.colWidth);
  }
  if (rf.articleCount !== 5) problems.push('真实推文流应含 5 条连续推文：' + rf.articleCount);
  if (!Array.isArray(rf.cellWideInner) || rf.cellWideInner.some(Boolean)) {
    problems.push('cellInnerDiv 不应获得 .xui-wide-inner：' + JSON.stringify(rf.cellWideInner));
  }
  const adj = Array.isArray(rf.adjacent) ? rf.adjacent : [];
  if (adj.length !== 4) problems.push('相邻推文对数应为 4：' + adj.length);
  for (const p of adj) {
    if (!num(p.gap) || p.gap < -1) {
      problems.push('相邻推文重叠：' + p.from + ' → ' + p.to +
        '（next.top - prev.bottom = ' + p.gap + 'px）');
    }
  }

  // ① 无比例占位盒视频推文
  const v1 = rf.videoNoRatio || {};
  if ((v1.shell && v1.shell.badge || []).length) {
    problems.push('无比例盒视频推文外层被误标：' + v1.shell.badge.join(','));
  }
  if (v1.artHasVhost !== 0) problems.push('无比例盒视频推文内出现 .xui-vhost：' + v1.artHasVhost);
  if (!num(v1.articleH) || v1.articleH < 200) {
    problems.push('无比例盒视频推文被压扁（article 高应 >= 200px）：' + v1.articleH);
  }
  if (v1.unVisible !== true || v1.textVisible !== true ||
      v1.mediaVisible !== true || v1.barVisible !== true) {
    problems.push('无比例盒视频推文区块不可见：' + JSON.stringify({
      un: v1.unVisible, text: v1.textVisible, media: v1.mediaVisible, bar: v1.barVisible
    }));
  }
  if (v1.sectionsOverlap !== false) problems.push('无比例盒视频推文内部区块重叠');
  if (v1.allInside !== true) problems.push('无比例盒视频推文内容被外壳裁断');

  // ② 2 视频 + 比例占位盒
  const v2 = rf.twoVideoRatio || {};
  if (v2.hostHasClass !== true || JSON.stringify(v2.vhostIds) !== JSON.stringify(['flow2Outer'])) {
    problems.push('2 视频 .xui-vhost 应仅打在纯媒体比例盒 flow2Outer：' + JSON.stringify(v2.vhostIds));
  }
  if ((v2.shell && v2.shell.badge || []).length) {
    problems.push('2 视频推文外壳被误标：' + v2.shell.badge.join(','));
  }
  if (!v2.shell || v2.shell.padTop !== '12px' || v2.shell.padBottom !== '12px' ||
      v2.shell.padLeft !== '16px' || v2.shell.padRight !== '16px') {
    problems.push('2 视频推文外壳 padding 被破坏：' + JSON.stringify(v2.shell));
  }
  if (!num(v2.bottomGap) || Math.abs(v2.bottomGap) > 8) {
    problems.push('2 视频比例盒底部空隙 > 8px：' + v2.bottomGap);
  }
  if (v2.mediaVisible !== true) problems.push('2 视频存在不可见/塌陷媒体');
  if (v2.unVisible !== true || v2.textVisible !== true || v2.barVisible !== true) {
    problems.push('2 视频推文正文或操作栏不可见：' + JSON.stringify({
      un: v2.unVisible, text: v2.textVisible, bar: v2.barVisible
    }));
  }
  if (!num(v2.barGap) || v2.barGap < -2 || v2.barGap > 12) {
    problems.push('2 视频推文操作栏未紧贴媒体下方（barGap 应 -2~12px）：' + v2.barGap);
  }

  // ③ / ④ 4 图、5 图九宫格
  for (const [label, g, expN] of [['4 图', rf.grid4 || {}, 4], ['5 图', rf.grid5 || {}, 5]]) {
    if (g.photoCount !== expN || g.photoCountOk !== true) {
      problems.push(label + '照片数量不对：' + g.photoCount);
    }
    if (g.mgContainer !== true) problems.push(label + '未进入九宫格 .xui-mg');
    if (g.mgCols !== g.expectCols) {
      problems.push(label + '九宫格列数不对：' + g.mgCols + '（期望 ' + g.expectCols + '）');
    }
    if (Array.isArray(g.badHosts) && g.badHosts.length) {
      problems.push(label + ' .xui-mg-host 打到了含 User-Name/tweetText/reply 的祖先：' +
        JSON.stringify(g.badHosts));
    }
    if ((g.shell && g.shell.badge || []).length) {
      problems.push(label + '推文外壳被误标：' + g.shell.badge.join(','));
    }
    if (!g.shell || g.shell.padTop !== '12px' || g.shell.padBottom !== '12px' ||
        g.shell.padLeft !== '16px' || g.shell.padRight !== '16px') {
      problems.push(label + '推文外壳 padding 被破坏：' + JSON.stringify(g.shell));
    }
    if (!num(g.barGap) || g.barGap < 0) {
      problems.push(label + '九宫格覆盖或重叠操作栏（barGap 应 >= 0）：' + g.barGap);
    }
    if (g.photosVisible !== true) problems.push(label + '存在不可见照片');
    if (g.photoOverlap !== false) problems.push(label + '照片互相重叠');
    if (g.unVisible !== true || g.unInside !== true) {
      problems.push(label + ' User-Name 不可见或被裁断');
    }
    if (g.textVisible !== true || g.barVisible !== true) {
      problems.push(label + '正文或操作栏不可见');
    }
  }

  // ⑤ 相邻纯文推文
  const pt = rf.pureText || {};
  if (!num(pt.articleH) || pt.articleH < 60) {
    problems.push('相邻纯文推文被压扁（article 高应 >= 60px）：' + pt.articleH);
  }
  if (pt.unVisible !== true || pt.textVisible !== true || pt.barVisible !== true) {
    problems.push('相邻纯文推文内容不可见：' + JSON.stringify({
      un: pt.unVisible, text: pt.textVisible, bar: pt.barVisible
    }));
  }
  if (pt.overlapWithPrev !== false) problems.push('相邻纯文推文与上一条重叠');
  if ((pt.shellBadge || []).length) {
    problems.push('相邻纯文推文外壳被误标：' + pt.shellBadge.join(','));
  }

  // ---------- v0.5.10 多视口布局回归 ----------
  const layoutPhase = data.layout || {};
  if (layoutPhase.error) problems.push('v0.5.10 多视口布局阶段失败：' + layoutPhase.error);
  const layoutRows = Array.isArray(layoutPhase.viewports) ? layoutPhase.viewports : [];
  const layoutByName = {};
  for (const row of layoutRows) layoutByName[row.name] = row;
  const mustLayout = (name) => {
    const row = layoutByName[name];
    if (!row) problems.push('v0.5.10 缺少布局场景：' + name);
    return row || null;
  };
  for (const row of layoutRows) {
    if (!num(row.vw) || Math.abs(row.vw - row.expectVw) > 1) {
      problems.push(row.name + ' vw 不对：' + row.vw + '（期望 ' + row.expectVw + '）');
    }
    if (row.vwVar !== row.expectVw + 'px') {
      problems.push(row.name + ' --xui-vw 未同步：' + row.vwVar);
    }
    if (row.navVar !== '275px') problems.push(row.name + ' --xui-nav-w 不对：' + row.navVar);
    if (!num(parseFloat(row.colVar)) || parseFloat(row.colVar) <= 0) {
      problems.push(row.name + ' --xui-col 无有效值：' + row.colVar);
    }
    if (!num(row.overflow) || row.overflow > 1) {
      problems.push(row.name + ' 页面横向溢出：' + row.overflow);
    }
  }

  for (const row of layoutRows) {
    if (!/^three-col-/.test(row.name) || /-off\d+$/.test(row.name)) continue;
    if (!row.nav || !row.pc || !row.sidebar) { problems.push(row.name + ' 缺少 nav/pc/sidebar 几何'); continue; }
    if (!num(row.leftMargin) || !num(row.rightMargin) || Math.abs(row.leftMargin - row.rightMargin) > 2) {
      problems.push(row.name + ' 三栏整体未左右对称：left=' + row.leftMargin + ', right=' + row.rightMargin);
    }
    if (row.nav.right > row.pc.left + 0.5) problems.push(row.name + ' nav 与主列重叠：' + row.nav.right + ' > ' + row.pc.left);
    if (row.pc.right > row.sidebar.left + 0.5) problems.push(row.name + ' 主列与右栏重叠：' + row.pc.right + ' > ' + row.sidebar.left);
    if (row.sidebarDisplay === 'none' || row.hasNoSidebar !== false) problems.push(row.name + ' 三栏状态被误隐藏侧栏');
  }

  for (const row of layoutRows) {
    if (!/^(hidden-wide|hidden-column|hidden-narrow)-/.test(row.name) || /-off\d+$/.test(row.name)) continue;
    const expectCol = parseFloat(row.colVar);
    if (!row.nav || !row.pc) { problems.push(row.name + ' 缺少 nav/pc 几何'); continue; }
    if (row.sidebarDisplay !== 'none') problems.push(row.name + ' 隐藏模式侧栏仍可见：' + row.sidebarDisplay);
    if (row.hasNoSidebar !== true) problems.push(row.name + ' 隐藏模式未设置 xui-no-sidebar');
    if (row.nav.right > row.pc.left + 0.5) problems.push(row.name + ' 主列与 nav 重叠：' + row.nav.right + ' > ' + row.pc.left);
    if (/^hidden-narrow-/.test(row.name)) {
      if (!num(row.pc.width) || Math.abs(row.pc.width - expectCol) > 2) {
        problems.push(row.name + ' 窄屏主列被挤压：' + row.pc.width + '（--xui-col=' + row.colVar + '）');
      }
      if (Math.abs(expectCol - row.expectCol) > 2) {
        problems.push(row.name + ' 窄屏列宽未保持请求值：' + row.colVar + '（期望 ' + row.expectCol + '）');
      }
    } else {
      if (!num(row.pcCenterOffset) || Math.abs(row.pcCenterOffset) > 2) {
        problems.push(row.name + ' 主列未居中：centerOffset=' + row.pcCenterOffset);
      }
      if (row.mainColumn && (!row.nav || !row.pc || row.pc.top > row.nav.top + 2)) {
        problems.push(row.name + ' flex-direction:column 时主列被垂直推下：pc.top=' + row.pc.top + ', nav.top=' + row.nav.top);
      }
    }
  }

  const searchSide = mustLayout('search-with-sidebar-1920');
  if (searchSide) {
    if (searchSide.sidebarDisplay === 'none' || searchSide.hasNoSidebar !== false || searchSide.hasRouteSearch !== true) {
      problems.push('v0.5.10 /search 有侧栏时应保持侧栏可见：' + JSON.stringify({
        sidebarDisplay: searchSide.sidebarDisplay, hasNoSidebar: searchSide.hasNoSidebar, route: searchSide.hasRouteSearch
      }));
    }
    if (!num(searchSide.leftMargin) || !num(searchSide.rightMargin) || Math.abs(searchSide.leftMargin - searchSide.rightMargin) > 2) {
      problems.push('/search 三栏不居中：left=' + searchSide.leftMargin + ', right=' + searchSide.rightMargin);
    }
  }
  const searchNoSide = mustLayout('search-no-sidebar-1920');
  if (searchNoSide) {
    if (searchNoSide.hasNoSidebar !== true || searchNoSide.sidebarDisplay !== 'none' ||
        !num(searchNoSide.pcCenterOffset) || Math.abs(searchNoSide.pcCenterOffset) > 2) {
      problems.push('v0.5.10 /search 无侧栏时应启用 xui-no-sidebar 并居中：' + JSON.stringify({
        hasNoSidebar: searchNoSide.hasNoSidebar, sidebarDisplay: searchNoSide.sidebarDisplay,
        centerOffset: searchNoSide.pcCenterOffset
      }));
    }
  }
  const plainNoSide = mustLayout('no-sidebar-1920');
  if (plainNoSide) {
    if (plainNoSide.hasNoSidebar !== true || plainNoSide.sidebarDisplay !== 'none' ||
        !num(plainNoSide.pcCenterOffset) || Math.abs(plainNoSide.pcCenterOffset) > 2) {
      problems.push('v0.5.10 默认路由无侧栏时应启用 xui-no-sidebar 并居中：' + JSON.stringify({
        hasNoSidebar: plainNoSide.hasNoSidebar, sidebarDisplay: plainNoSide.sidebarDisplay,
        centerOffset: plainNoSide.pcCenterOffset
      }));
    }
  }
  const threeBase = mustLayout('three-col-1920');
  const threeOff100 = mustLayout('three-col-1920-off100');
  if (threeBase && threeOff100) {
    const dlNav = threeOff100.leftMargin - threeBase.leftMargin;
    const dlPc = threeOff100.pcCenterOffset - threeBase.pcCenterOffset;
    if (Math.abs(dlNav - 100) > 2 || Math.abs(dlPc - 100) > 2 || !num(threeOff100.overflow) || threeOff100.overflow > 1) {
      problems.push('v0.6.1 三栏 layoutOffset=+100 位移异常：dlNav=' + dlNav + ', dlPc=' + dlPc + ', overflow=' + threeOff100.overflow);
    }
  }
  const hidOff120 = mustLayout('hidden-wide-1920-off120');
  if (hidOff120) {
    if (!num(hidOff120.pcCenterOffset) || Math.abs(hidOff120.pcCenterOffset - 120) > 2 || !num(hidOff120.overflow) || hidOff120.overflow > 1) {
      problems.push('v0.6.1 隐藏右栏 layoutOffset=+120 居中偏移异常：centerOffset=' + hidOff120.pcCenterOffset + ', overflow=' + hidOff120.overflow);
    }
  }

  console.log('  v0.5.7 真实多壳推文流：' + (rf.articleCount || 0) + ' 条，列宽=' + rf.colWidth +
    'px，相邻间隙=' + JSON.stringify((rf.adjacent || []).map(function (x) { return x.gap; })) +
    '，cellInnerDiv .xui-wide-inner=' + JSON.stringify(rf.cellWideInner));
  console.log('无头 Edge 实测（1920×1080，真实 X 结构：header flex-grow 居中 + main > div 固定 990px + sidebar 350px）：');
  console.log('  header 可视宽 ' + data.headerWidth + 'px（含居中留白），nav 实际宽 ' + data.navWidth + 'px');
  console.log('  列宽 700  → primaryColumn 可视宽 ' + data.w700 + 'px');
  console.log('  列宽 1200 → primaryColumn 可视宽 ' + data.w1200 + 'px（窗口可用上限 ' +
    (data.diagAfterDrag && data.diagAfterDrag.available) + 'px）');
  console.log('  React 重写 600/990 后 → ' + data.wAfterRewrite + 'px（内联 width=' + data.inlineAfter +
    '；祖先 width=' + data.fixedInlineAfterRewrite + ', max-width=' + data.fixedMaxWidthAfterRewrite + '）');
  console.log('  诊断：actual=' + d.actual + 'px, desired=' + d.desired + ', cssVar=' + d.cssVar +
    ', limiter=' + (d.limiter ? d.limiter.label + '(' + d.limiter.prop + ' ' + Math.round(d.limiter.limitPx) + 'px)' : 'null'));
  console.log('  2 图宫格=' + data.grid2 + '；3 图宫格=' + data.grid3 + ', data-n=' + data.grid3n +
    ', object-fit=' + data.grid3ObjectFit + ', 背景=' + data.grid3Bg + ', gap=' + data.grid3Gap);
  console.log('  紧凑封面：data-scheme=' + data.compactScheme + ', gap=' + data.compactGap +
    ', aspect-ratio=' + data.compactAspect);
  console.log('  诊断（人为加 max-width:800px）：' +
    (dl ? dl.label + '(' + dl.prop + ' ' + Math.round(dl.limitPx) + 'px)' : '未报出'));
  console.log('  诊断（人为加固定 width:800px）：' +
    (dw ? dw.label + '(' + dw.prop + ' ' + Math.round(dw.limitPx) + 'px)' : '未报出'));
  console.log('  容器 zoom：#react-root=' + data.reactRootZoom + ', #layers=' + data.layersZoom +
    ', primaryColumn=' + data.primaryColumnZoom + ', sidebar=' + data.sidebarZoom + ', main=' + data.mainZoom);
  console.log('  v0.3.0 单图：position=' + data.singlePhotoPos + ', height=' + data.singlePhotoHeight +
    'px, .xui-dl-btn=' + data.singlePhotoBtnCount + ', anchor=' + data.singlePhotoAnchor);
  console.log('  v0.5.2 4 图嵌套：host=' + data.quadHostClass + ', container=' + data.quadContainerClass +
    ', col=' + data.quadColClassOk + ', cell=' + data.quadCellClassOk + ', padding-bottom=' + data.quadOuterPaddingBottom +
    ', rightGap=' + data.quadRightGap + 'px, bottomGap=' + data.quadBottomGap + 'px, 可见=' + data.quadCellsVisible +
    ', 重叠=' + data.quadCellsOverlap);
  console.log('  v0.5.3 GIF 九宫格：host=' + data.gifHost + ', grid=' + data.gifGrid + ', n=' + data.gifN +
    ', cols=' + data.gifCols + ', rows=' + data.gifRows + ', nav=' + data.gifNavMarked + '/' + data.gifNavHidden +
    ', min-width=' + data.gifMinWidth + ', 最大媒体宽=' + data.gifMaxCompWidth + 'px, cover=' + data.gifVideoFit +
    ', rightGap=' + data.gifRightGap + 'px, bottomGap=' + data.gifBottomGap + 'px, 可见=' + data.gifCellsVisible +
    ', 重叠=' + data.gifCellsOverlap + ', 横向溢出=' + (data.gifNoOverflow === true ? '无' : '有'));
  console.log('  v0.5.2 操作栏对齐：groupH=' + data.alignGroupHeight + 'px, tray=' + data.alignHasTray +
    ', shot=' + data.alignHasShot + ', dlAll=' + data.alignHasDlAll + ', 按钮数=' + data.alignBtnCount +
    ', 中心最大偏差=' + data.alignCenterMaxDev + 'px, 中心差值=' + data.alignCenterSpread + 'px');
  console.log('  v0.5.0 浮动按钮：exists=' + data.floatFound + ', 默认隐藏=' + data.floatHiddenInitial +
    ', 悬停显示=' + data.floatVisibleAfterOver + ', 距右=' + data.floatGapRight +
    'px, 距上=' + data.floatGapTop + 'px, 框内=' + data.floatWithinBox + ', 移出隐藏=' + data.floatHiddenAfterOut);
  console.log('  v0.5.0 样式：:has(=' + data.styleHasHas + ', 75vh=' + data.styleHas75vh +
    ', .xui-dl-btn=' + data.styleHasDlBtn + ', .xui-mg-other=' + data.styleHasMgOther);
  console.log('  v0.5.0 操作栏：.xui-act-group=' + data.actGroupHasClass + ', .xui-act-tray=' + data.actTrayFound +
    ', group/tray 垂直中心偏差=' + data.actGroupTrayCenterDiff + 'px');
  console.log('  v0.5.0 混排：含 videoComponent 的 3 媒体 mixGridClass=' + data.mixGridClass +
    ', .xui-mg-other=' + data.mixOtherCount + '；含文字杂项 textMixGridClass=' + data.textMixGridClass +
    ', .xui-mg-other=' + data.textMixOtherCount);
  console.log('  v0.5.0 宽列视频：xui-video-floor=' + data.videoFloorClass +
    ', videoComponent min-width=' + data.wideVideoMinWidth + ', 实测宽=' + data.wideVideoWidth +
    'px；测试视频非全屏 max-height=' + data.fsVideoNormalMaxH + ', 尺寸=' +
    data.fsVideoNormalW + '×' + data.fsVideoNormalH);
  console.log('  v0.3.0 详情操作栏：shotBtn=' + data.detailShotFound + ', align-self=' + data.detailShotAlignSelf +
    ', 垂直中心偏差=' + data.detailCenterDiff + 'px');
  console.log('  v0.3.0 嵌套 [dir=auto]：外层 zoom=' + data.dirOuterZoom + ', 内层 zoom=' + data.dirInnerZoom);
  console.log('  v0.3.0 视频全屏：normal max-height=' + fsz.normalMaxH + ', entered=' + fsz.entered +
    ', 全屏 video max-height=' + fsz.fsMaxH + ', max-width=' + fsz.fsMaxW +
    ', 外壳 max-height/max-width=' + fsz.fsShellMaxH + ' / ' + fsz.fsShellMaxW +
    ', 外壳尺寸=' + fsz.fsShellW + '×' + fsz.fsShellH + '（视口 ' + fsz.fsViewportW + '×' + fsz.fsViewportH +
    ', matches :fullscreen=' + fsz.fsShellMatches + '）' +
    ', 全屏前浮动按钮显示=' + fsz.floatShownBeforeFs + ', 全屏后隐藏=' + fsz.fsFloatHidden +
    (fsz.error ? '（error=' + fsz.error + '）' : ''));
  console.log('  v0.5.6 宽列媒体（1200px）：2 视频 bottomGap=' + (data.twoVideo || {}).bottomGap +
    'px, barGap=' + (data.twoVideo || {}).barGap + 'px, 尺寸=' + JSON.stringify((data.twoVideo || {}).mediaW) + '/' + JSON.stringify((data.twoVideo || {}).mediaH) +
    ', 重叠=' + (data.twoVideo || {}).overlap);
  console.log('  v0.5.6 单竖屏：bottomGap=' + (data.singleVertical || {}).bottomGap +
    'px, barGap=' + (data.singleVertical || {}).barGap + 'px, 高=' + JSON.stringify((data.singleVertical || {}).mediaH) +
    '；全屏 entered=' + (data.verticalFullscreen || {}).entered +
    ', video max-height=' + (data.verticalFullscreen || {}).fsVideoMaxH +
    ', 外壳 max-height=' + (data.verticalFullscreen || {}).fsShellMaxH +
    ', 外壳=' + (data.verticalFullscreen || {}).fsShellW + '×' + (data.verticalFullscreen || {}).fsShellH);
  console.log('  v0.5.6 混排：1+1 grid=' + (data.videoImg || {}).gridClasses + ', bottomGap=' + (data.videoImg || {}).bottomGap +
    ', barGap=' + (data.videoImg || {}).barGap + ', 重叠=' + (data.videoImg || {}).overlap +
    '；1+2 grid=' + (data.videoImg2 || {}).gridClasses + ', bottomGap=' + (data.videoImg2 || {}).bottomGap +
    ', barGap=' + (data.videoImg2 || {}).barGap + ', 重叠=' + (data.videoImg2 || {}).overlap);
  console.log('  v0.5.6 宽列单图：position=' + (data.wideSingleImg || {}).pos +
    ', height=' + (data.wideSingleImg || {}).photoH + 'px, bottomGap=' + (data.wideSingleImg || {}).bottomGap +
    ', imgFills=' + (data.wideSingleImg || {}).imgFills + ', .xui-dl-btn=' + (data.wideSingleImg || {}).dlBtnCount);
  console.log('  v0.5.6 5 图九宫格：grid=' + (data.grid5 || {}).gridOk + ', hostOuter=' + (data.grid5 || {}).hostOuter +
    ', hostAbs=' + (data.grid5 || {}).hostAbs + ', aspect=' + (data.grid5 || {}).aspect +
    ', barGap=' + (data.grid5 || {}).barGap + 'px, bottomGap=' + (data.grid5 || {}).bottomGap + 'px');
  console.log('  v0.5.6 4 竖屏图：cells=' + (data.grid4Vert || {}).cellCount + ', 最小图宽=' + (data.grid4Vert || {}).minImgW +
    'px, 列宽差=' + (data.grid4Vert || {}).maxWidthGap + 'px, bottomGap=' + (data.grid4Vert || {}).bottomGap + 'px');
  console.log('  v0.5.6 个人主页：wrapInner=' + (data.profile || {}).wrapInner +
    ', section=' + (data.profile || {}).sectionW + 'px, article=' + (data.profile || {}).articleW + 'px');
  console.log('  v0.5.9 section 自身解除：sectionInner=' + (data.profile || {}).sectionInner +
    '；React 重写 className 后恢复：' + JSON.stringify(data.reactRewrite || {}));
  console.log('  分享菜单对齐 dx=' + data.menuDx + 'px, dy=' + data.menuDy + 'px');
  console.log('  推文正文 zoom：115%→' + data.tweetZoom115 + '（高 ' + data.tweetH115 +
    'px），140%→' + data.tweetZoom140 + '（高 ' + data.tweetH140 + 'px，--xui-fs-main=' + data.tweetFsMain140 + '）');
  console.log('  操作栏：max-width=' + data.groupMaxWidth + '，700→' + data.groupW700 +
    'px，1200→' + data.groupW1200 + 'px');
  console.log('  弹窗文本倍率：默认 --xui-fs-modal=' + data.fsModalDefault + '（正文 zoom=' +
    data.dlgTextDefaultZoom + '）；覆盖 120% 后 --xui-fs-modal=' + data.fsModal +
    '（layers 正文=' + data.dlgTextZoomLayers + ', root 正文=' + data.dlgTextZoomRoot +
    '；容器 zoom layers=' + data.dlgZoomLayers + ', root=' + data.dlgZoomRoot + '）');
  console.log('  胶囊高度：115% → ' + data.capH115 + 'px，140% → ' + data.capH140 +
    'px（--xui-ui-gs 140% 时 ' + data.uiGs140 + '）');
  console.log('  onRoute：resize 事件=' + data.routeResizeEvents + '，媒体盒 .xui-dl-btn ' +
    data.routeBtnsBefore + '→' + data.routeBtnsAfter + '，操作栏 .xui-shot-btn ' +
    data.routeShotBefore + '→' + data.routeShotAfter + '，九宫格 ' +
    data.routeGridBefore + '→' + data.routeGridAfter + '（sig=' + data.routeGridSig + '）');
  console.log('  推文截图：canvas=' + data.shotIsCanvas + '，' + data.shotWidth + '×' + data.shotHeight +
    '，PNG 前缀=' + data.shotPngPrefix);
  if (layoutRows.length) {
    console.log('  v0.5.10 多视口布局（' + layoutRows.length + ' 组）：');
    for (const row of layoutRows) {
      console.log('    ' + row.name + '：center=' + row.pcCenterOffset + 'px, left=' + row.leftMargin +
        'px, right=' + row.rightMargin + 'px, overflow=' + row.overflow + 'px, col=' + row.colVar +
        ', padR=' + row.padR + 'px, sidebar=' + row.sidebarDisplay + ', noSidebar=' + row.hasNoSidebar);
    }
  }
  // ---------- v0.7.0 XDS 新架构实测判定 ----------
  const xds = data.xds || {};
  if (xds.error) {
    problems.push('v0.7.0 XDS 实测阶段失败：' + xds.error);
  } else {
    const { m700 = {}, m1200 = {}, m900 = {}, m3Off = {}, mHid = {}, mHidOff = {}, mNoBorder = {}, mHideTop = {}, mHideTopScroll = {}, wrappedShot = {} } = xds;
    if (m700.isXds !== true) problems.push('v0.7.0 XDS 未识别为 XDS 模式');
    if (!num(m700.mainW) || Math.abs(m700.mainW - 700) > 2) problems.push('v0.7.0 XDS 列宽 700 实测异常：' + m700.mainW);
    if (!num(m1200.mainW) || Math.abs(m1200.mainW - 1200) > 2) problems.push('v0.7.0 XDS 列宽 1200 实测异常：' + m1200.mainW);
    if (m1200.frameVar !== '1200px') problems.push('v0.7.0 XDS frame --x-main-column-width 未同步为 1200px：' + m1200.frameVar);
    if (!num(m1200.overflow) || m1200.overflow > 1) problems.push('v0.7.0 XDS 1200 三栏横向溢出：' + m1200.overflow);
    if (!num(m1200.navLeft) || !num(m1200.rightMargin) || Math.abs(m1200.navLeft - m1200.rightMargin) > 2) {
      problems.push('v0.7.0 XDS 三栏未左右对称：left=' + m1200.navLeft + ', right=' + m1200.rightMargin);
    }
    if (!num(m3Off.mainCenterOffset) || !num(m900.mainCenterOffset) || Math.abs((m3Off.mainCenterOffset - m900.mainCenterOffset) - 100) > 2 || m3Off.overflow > 1) {
      problems.push('v0.7.0 XDS 三栏 layoutOffset=+100 位移异常：delta=' + (m3Off.mainCenterOffset - m900.mainCenterOffset) + ', overflow=' + m3Off.overflow);
    }
    if (mHid.asideDisplay !== 'none' || !num(mHid.mainCenterOffset) || Math.abs(mHid.mainCenterOffset) > 2 || mHid.overflow > 1) {
      problems.push('v0.7.0 XDS 隐藏右栏未居中：aside=' + mHid.asideDisplay + ', center=' + mHid.mainCenterOffset + ', overflow=' + mHid.overflow);
    }
    if (!num(mHidOff.mainCenterOffset) || Math.abs(mHidOff.mainCenterOffset - 100) > 2 || mHidOff.overflow > 1) {
      problems.push('v0.7.0 XDS 隐藏右栏 layoutOffset=+100 异常：center=' + mHidOff.mainCenterOffset + ', overflow=' + mHidOff.overflow);
    }
    if (!m1200.gridOk || m1200.gridImgFit !== 'cover') {
      problems.push('v0.7.0 XDS 4 图九宫格异常：gridOk=' + m1200.gridOk + ', fit=' + m1200.gridImgFit);
    }
    if (m1200.agMaxW !== 'none' || !m1200.hasTray || !m1200.hasShot || !m1200.hasDlAll || m1200.quoteBtnCount !== 0) {
      problems.push('v0.7.0 XDS 操作栏异常：' + JSON.stringify({ agMaxW: m1200.agMaxW, tray: m1200.hasTray, shot: m1200.hasShot, dlAll: m1200.hasDlAll, quoteBtns: m1200.quoteBtnCount }));
    }
    if (!m1200.wrappedHasTray || !m1200.wrappedHasShot || !m1200.wrappedHasDlAll || m1200.wrappedQuoteBtnCount !== 0) {
      problems.push('v0.7.3 XDS 个人主页包装推文操作栏异常：' + JSON.stringify({ tray: m1200.wrappedHasTray, shot: m1200.wrappedHasShot, dlAll: m1200.wrappedHasDlAll, quoteBtns: m1200.wrappedQuoteBtnCount }));
    }
    if (wrappedShot.displayName !== 'Carol' || wrappedShot.handle !== '@carol' || wrappedShot.text !== 'XDS profile wrapped tweet body' ||
        wrappedShot.imgCount !== 2 || wrappedShot.quoteText !== 'wrapped quoted text' || wrappedShot.reply !== '9' ||
        !wrappedShot.isCanvas || !num(wrappedShot.width) || wrappedShot.width <= 0 || !num(wrappedShot.height) || wrappedShot.height <= 0 ||
        wrappedShot.pngPrefix !== 'data:image/png;base64,') {
      problems.push('v0.7.3 XDS 个人主页包装推文截图生成异常：' + JSON.stringify(wrappedShot));
    }
    if (mNoBorder.mainBorderLeft !== 'rgba(0, 0, 0, 0)') {
      problems.push('v0.7.0 XDS 去边框未生效：' + mNoBorder.mainBorderLeft);
    }
    if (mNoBorder.topbarPos !== 'sticky' || mHideTop.topbarPos !== 'relative') {
      problems.push('v0.7.2 XDS hideTopBar 未将 53px 顶栏改为 relative：before=' + mNoBorder.topbarPos + ', after=' + mHideTop.topbarPos);
    }
    if (!num(mHideTop.topbarBgH) || !num(mHideTop.topbarBgW) || mHideTop.topbarBgH > 60 || mHideTop.topbarBgW > 1210) {
      problems.push('v0.7.2 XDS hideTopBar 内部 absolute inset-0 背景逃逸遮屏：w=' + mHideTop.topbarBgW + ', h=' + mHideTop.topbarBgH);
    }
    if (!num(mHideTopScroll.topbarY400) || mHideTopScroll.topbarY400 > -300) {
      problems.push('v0.7.2 XDS hideTopBar 滚动 400px 后顶栏未滚出视口：scrollY=' + mHideTopScroll.scrollY + ', topbarY=' + mHideTopScroll.topbarY400);
    }
    if (mHideTop.secStickyPos !== 'sticky' || mHideTop.hscreenStickyPos !== 'sticky') {
      problems.push('v0.7.2 XDS hideTopBar 误伤内部/全屏 sticky 容器：section=' + mHideTop.secStickyPos + ', hScreen=' + mHideTop.hscreenStickyPos);
    }
    if (!num(mHideTop.firstTweetY) || !num(mNoBorder.firstTweetY) || mHideTop.firstTweetY > 60 || Math.abs(mHideTop.firstTweetY - mNoBorder.firstTweetY) > 2) {
      problems.push('v0.7.2 XDS hideTopBar 首条推文 y 坐标被顶下：before=' + mNoBorder.firstTweetY + ', after=' + mHideTop.firstTweetY);
    }
    console.log('  v0.7.3 XDS 新架构：700→' + m700.mainW + 'px, 1200→' + m1200.mainW +
      'px (var=' + m1200.frameVar + '), 三栏对称=' + m1200.navLeft + '/' + m1200.rightMargin +
      ', 三栏900+100 delta=' + (m3Off.mainCenterOffset - m900.mainCenterOffset) + 'px' +
      ', 隐藏右栏 center=' + mHid.mainCenterOffset + 'px/+100=' + mHidOff.mainCenterOffset + 'px' +
      ', grid=' + m1200.gridOk + '/' + m1200.gridImgFit + ', tray=' + m1200.hasTray +
      ', quoteBtns=' + m1200.quoteBtnCount +
      ', wrappedShot=' + m1200.wrappedHasShot + '/qBtns=' + m1200.wrappedQuoteBtnCount + '/' + wrappedShot.width + '×' + wrappedShot.height + ' (' + wrappedShot.pngPrefix + ')' +
      ', hideTopBar=' + mNoBorder.topbarPos + '→' + mHideTop.topbarPos +
      ' (bg=' + mHideTop.topbarBgW + '×' + mHideTop.topbarBgH + 'px, scroll400_y=' + mHideTopScroll.topbarY400 +
      'px, sec=' + mHideTop.secStickyPos + ', hScreen=' + mHideTop.hscreenStickyPos + ', tweetY=' + mNoBorder.firstTweetY + '→' + mHideTop.firstTweetY + 'px)' +
      ', overflow=' + Math.max(m1200.overflow || 0, m900.overflow || 0, m3Off.overflow || 0, mHid.overflow || 0, mHidOff.overflow || 0) + 'px');
  }

  if (problems.length) {
    console.log('FAIL: ' + problems.join('；'));
    process.exit(1);
  }
  console.log('PASS');
}

main();
