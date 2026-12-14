'use strict';
/**
 * v0.2.8 无头 Edge 实测（还原真实 X.com 布局，不是 jsdom）。
 * 布局：header[role=banner] flex-grow:1 居中留白 + 实际 275px nav；
 *       main > div（固定 width:990px，无 max-width）> flex 行（primaryColumn + sidebarColumn 350px）；
 *       #react-root 内另有 #layers（X 的弹层容器）与两种 [role=dialog]。
 * 实测：① 列宽 700/1200 + React 重写压回；② #layers 分享菜单定位对齐（zoom 1.15 下误差 ≤ 2px）；
 *       ③ 操作栏 [role=group] 解除 425px 随列宽拉宽；④ 弹窗倍率覆盖生效；⑤ 胶囊随字号等比缩放。
 * 运行：node x-ui-enhancer/tests/headless-colwidth.js
 * 需要本机 Edge；找不到时退出码 0 并打印 SKIP（不阻塞离线套件）。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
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
const args = [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--user-data-dir=' + profile,
  '--window-size=1920,1080',
  '--virtual-time-budget=6000',
  '--dump-dom',
  pathToFileURL(html).href,
];
const r = spawnSync(edge, args, { encoding: 'utf8', timeout: 60000 });
const stdout = r.stdout || '';
const stderr = r.stderr || '';
try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }

function decode(s) {
  return s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
const m = decode(stdout).match(/XUI_JSON:(\{[\s\S]*?\})\s*<\/pre>/);
if (!m) {
  console.log('FAIL: 没拿到测量结果（Edge 退出码 ' + r.status + '）');
  if (stdout) console.log(stdout.slice(-2000));
  if (stderr) console.log(stderr.slice(-2000));
  process.exit(1);
}
let data;
try { data = JSON.parse(m[1]); } catch (e) {
  console.log('FAIL: 结果 JSON 解析失败：' + e.message);
  process.exit(1);
}

const problems = [];
const num = (v) => typeof v === 'number' && isFinite(v);
const toNum = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));
if (!data.ok) problems.push('页面脚本报错：' + (data.errors || []).join(' | '));
if (!num(data.w700)) problems.push('w700 无值');
if (!num(data.w1200)) problems.push('w1200 无值');
if (!num(data.wAfterRewrite)) problems.push('wAfterRewrite 无值');
if (num(data.w700) && num(data.w1200) && !(data.w1200 > data.w700 + 200)) {
  problems.push('拖到 1200 后可视宽度没有明显变大：' + data.w700 + ' → ' + data.w1200);
}
// 真实 X 结构下不应被 990 - 350 = 640 或旧算法（扣 header 整宽）夹死
if (num(data.w1200) && data.w1200 < 1100) {
  problems.push('列宽 1200 被夹住（未突破 990px 固定宽包裹层 / header 留白误扣）：' + data.w1200);
}
if (num(data.wAfterRewrite) && num(data.w700) && !(data.wAfterRewrite > data.w700 + 200)) {
  problems.push('React 重写 style 后宽度没有压回来：' + data.wAfterRewrite);
}
if (data.fixedInlineAfterRewrite !== 'auto') {
  problems.push('祖先固定 width 未被解除为 auto：' + data.fixedInlineAfterRewrite);
}
if (data.fixedMaxWidthAfterRewrite !== 'none') {
  problems.push('祖先 max-width 未被解除为 none：' + data.fixedMaxWidthAfterRewrite);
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

// ---------- v0.2.8 新增实测判定 ----------
// ① #layers 反向缩放：zoom 应约等于 1/1.15；分享菜单应与按钮对齐（误差 ≤ 2px）
if (!isFinite(toNum(data.layersZoom)) || Math.abs(toNum(data.layersZoom) - 1 / 1.15) > 0.02) {
  problems.push('#layers 反向缩放系数不对：' + data.layersZoom + '（期望约 ' + (1 / 1.15).toFixed(4) + '）');
}
if (!num(data.menuDx) || Math.abs(data.menuDx) > 2) {
  problems.push('#layers 分享菜单横向偏移过大：dx=' + data.menuDx + 'px（按钮 ' + data.btnLeft + ' / 菜单 ' + data.menuLeft + '）');
}
if (!num(data.menuDy) || Math.abs(data.menuDy) > 2) {
  problems.push('#layers 分享菜单纵向偏移过大：dy=' + data.menuDy + 'px');
}
// ② 操作栏解除 425px 并随列宽拉宽
if (String(data.groupMaxWidth) !== 'none') {
  problems.push('操作栏 max-width 未解除：' + data.groupMaxWidth);
}
if (!num(data.groupW700) || data.groupW700 < 426) {
  problems.push('操作栏仍被 425px 夹住：' + data.groupW700);
}
if (num(data.groupW700) && num(data.groupW1200) && !(data.groupW1200 > data.groupW700 + 200)) {
  problems.push('操作栏宽度未随列宽等比拉宽：' + data.groupW700 + ' → ' + data.groupW1200);
}
// ③ 弹窗倍率覆盖生效：#layers 内 = dlg，root 内 = dlg / 全局倍率
if (!isFinite(toNum(data.dlgZoomDefaultLayers)) || Math.abs(toNum(data.dlgZoomDefaultLayers) - 1) > 0.01) {
  problems.push('未开弹窗覆盖时 #layers 内弹窗 zoom 应为 1：' + data.dlgZoomDefaultLayers);
}
if (!isFinite(toNum(data.dlgZoomLayers)) || Math.abs(toNum(data.dlgZoomLayers) - 1.2) > 0.02) {
  problems.push('弹窗倍率覆盖未生效（#layers 内应为 1.2）：' + data.dlgZoomLayers);
}
if (!isFinite(toNum(data.dlgZoomRoot)) || Math.abs(toNum(data.dlgZoomRoot) - 1.2 / 1.15) > 0.02) {
  problems.push('#react-root 内弹窗 zoom 应为 1.2/1.15≈1.0435：' + data.dlgZoomRoot);
}
// ④ 胶囊随字号倍率等比缩放（115% → 140% 高度比约 1.217）
if (!num(data.capH115) || Math.abs(data.capH115 - 38 * 1.15) > 1) {
  problems.push('胶囊 115% 时高度应约 ' + (38 * 1.15).toFixed(1) + 'px：' + data.capH115);
}
if (num(data.capH115) && num(data.capH140) && Math.abs(data.capH140 / data.capH115 - 1.4 / 1.15) > 0.03) {
  problems.push('胶囊未随字号倍率等比缩放：' + data.capH115 + ' → ' + data.capH140);
}

// ⑤ 推文截图 Canvas 渲染 PNG 实测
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
console.log('  v0.2.8 #layers：zoom=' + data.layersZoom + '（期望 ' + (1 / 1.15).toFixed(4) +
  '）；分享菜单对齐 dx=' + data.menuDx + 'px, dy=' + data.menuDy + 'px');
console.log('  v0.2.8 操作栏：max-width=' + data.groupMaxWidth + '，700→' + data.groupW700 +
  'px，1200→' + data.groupW1200 + 'px');
console.log('  v0.2.8 弹窗倍率：默认 layers=' + data.dlgZoomDefaultLayers + '；覆盖 120% 后 layers=' +
  data.dlgZoomLayers + '，root=' + data.dlgZoomRoot + '（--xui-dlg-zoom=' + data.dlgVar + '）');
console.log('  v0.2.8 胶囊高度：115% → ' + data.capH115 + 'px，140% → ' + data.capH140 +
  'px（--xui-ui-gs 140% 时 ' + data.uiGs140 + '）');
console.log('  v0.2.8 推文截图：canvas=' + data.shotIsCanvas + '，' + data.shotWidth + '×' + data.shotHeight +
  '，PNG 前缀=' + data.shotPngPrefix);
if (problems.length) {
  console.log('FAIL: ' + problems.join('；'));
  process.exit(1);
}
console.log('PASS');
