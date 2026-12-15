'use strict';
/**
 * v0.3.0 无头 Edge 实测（还原真实 X.com 布局，不是 jsdom）。
 * 运行方式：启动 Edge（--headless=new + 远程调试端口），通过 CDP 读取页面测量结果，
 * 并用带 userGesture 的 Runtime.evaluate 实测视频全屏样式。
 * 覆盖：
 *   ① 列宽 700/1200 与 React 重写普通 inline style 后保持预期宽度（含 #layers 对齐、操作栏、诊断）
 *   ② 容器 #react-root/#layers/primaryColumn 等 computed zoom 恒为 1；推文正文随 fontScale 放大
 *   ③ 真实 X 单图结构（比例盒 + tweetPhoto absolute inset:0 + 背景图 + opacity:0 img）不塌陷
 *   ④ 视频全屏规则解除 max-height/max-width 且隐藏下载按钮
 *   ⑤ 含 videoComponent 的图文混排不进入 .xui-mg
 *   ⑥ 详情页被拉高的操作栏里 .xui-shot-btn align-self:center，与 reply 垂直中心偏差 <= 2px
 *   ⑦ 嵌套两层 [dir="auto"] 的 computed zoom 不叠乘（仍为单倍）
 *   ⑧ 胶囊等比缩放、推文截图 Canvas、onRoute 零 resize 且不销毁注入物
 * 运行：node x-ui-enhancer/tests/headless-colwidth.js
 * 需要本机 Edge；找不到时退出码 0 并打印 SKIP（不阻塞离线套件）。
 */
const fs = require('node:fs');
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

async function runEdge() {
  const port = await freePort();
  const child = spawn(edge, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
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
  if (num(d.available) && num(data.w1200) && d.available < 1300) {
    problems.push('available 仍被 header 居中留白误扣：' + d.available);
  }
  if (data.grid2 !== false) problems.push('2 图仍被套进宫格（应保持原生）');
  if (data.grid3 !== true) problems.push('3 图没有进入宫格');
  if (data.grid3ObjectFit !== 'cover') problems.push('宫格图片 object-fit 不是 cover：' + data.grid3ObjectFit);
  if (!/^rgba?\(0, 0, 0, 0\)$|^transparent$/.test(String(data.grid3Bg))) {
    problems.push('宫格容器仍有背景色：' + data.grid3Bg);
  }
  if (data.grid3Gap !== '2px') problems.push('标准九宫格 gap 应为 2px：' + data.grid3Gap);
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
  if (data.routeBtnsBefore !== 4 || data.routeBtnsAfter !== 4) {
    problems.push('onRoute() 拆除了已注入下载按钮：' + data.routeBtnsBefore + ' → ' + data.routeBtnsAfter);
  }
  if (data.routeGridBefore !== true || data.routeGridAfter !== true) {
    problems.push('onRoute() 清除了已应用九宫格：' + data.routeGridBefore + ' → ' + data.routeGridAfter);
  }
  if (!/^4:/.test(String(data.routeGridSig))) {
    problems.push('九宫格幂等签名不对：' + data.routeGridSig);
  }

  // ---------- v0.3.0 新增实测判定 ----------
  // ① 真实 X 单图结构：position 保持 absolute 且渲染高度 > 100px
  if (data.singlePhotoPos !== 'absolute') {
    problems.push('单图 tweetPhoto computed position 应为 absolute：' + data.singlePhotoPos);
  }
  if (!num(data.singlePhotoHeight) || data.singlePhotoHeight <= 100) {
    problems.push('单图 tweetPhoto 渲染高度塌陷（应 > 100px）：' + data.singlePhotoHeight);
  }
  if (data.singlePhotoAnchor === true) {
    problems.push('单图 tweetPhoto 原生 absolute 不应被加 .xui-dl-anchor');
  }
  if (!(data.singlePhotoBtnCount >= 1)) {
    problems.push('单图 tweetPhoto 未注入下载按钮：' + data.singlePhotoBtnCount);
  }

  // ② 含 videoComponent 的 3 媒体图文混排不进入九宫格
  if (data.mixGridClass !== false) {
    problems.push('含 videoComponent 的 3 媒体混排不应进入 .xui-mg：' + data.mixGridClass);
  }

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
  if (fsz.hasBtn !== true) {
    problems.push('全屏测试视频缺少下载按钮');
  }
  if (!fsz.normalMaxH || String(fsz.normalMaxH) === 'none') {
    problems.push('非全屏视频 max-height 应有 75vh 限制：' + fsz.normalMaxH);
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
    if (String(fsz.fsBtnDisplay) !== 'none') {
      problems.push('全屏后 .xui-dl-btn 未隐藏：' + fsz.fsBtnDisplay);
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
    'px, 下载按钮=' + data.singlePhotoBtnCount + ', anchor=' + data.singlePhotoAnchor);
  console.log('  v0.3.0 混排：含 videoComponent 的 3 媒体 mixGridClass=' + data.mixGridClass);
  console.log('  v0.3.0 详情操作栏：shotBtn=' + data.detailShotFound + ', align-self=' + data.detailShotAlignSelf +
    ', 垂直中心偏差=' + data.detailCenterDiff + 'px');
  console.log('  v0.3.0 嵌套 [dir=auto]：外层 zoom=' + data.dirOuterZoom + ', 内层 zoom=' + data.dirInnerZoom);
  console.log('  v0.3.0 视频全屏：normal max-height=' + fsz.normalMaxH + ', entered=' + fsz.entered +
    ', 全屏 max-height=' + fsz.fsMaxH + ', max-width=' + fsz.fsMaxW + ', 按钮 display=' + fsz.fsBtnDisplay +
    (fsz.error ? '（error=' + fsz.error + '）' : ''));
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
  console.log('  onRoute：resize 事件=' + data.routeResizeEvents + '，下载按钮 ' +
    data.routeBtnsBefore + '→' + data.routeBtnsAfter + '，九宫格 ' +
    data.routeGridBefore + '→' + data.routeGridAfter + '（sig=' + data.routeGridSig + '）');
  console.log('  推文截图：canvas=' + data.shotIsCanvas + '，' + data.shotWidth + '×' + data.shotHeight +
    '，PNG 前缀=' + data.shotPngPrefix);
  if (problems.length) {
    console.log('FAIL: ' + problems.join('；'));
    process.exit(1);
  }
  console.log('PASS');
}

main();
