'use strict';
/**
 * v0.2.6 无头 Edge 列宽实测（真实布局，不是 jsdom）。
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
  '--window-size=1440,900',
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
if (!data.ok) problems.push('页面脚本报错：' + (data.errors || []).join(' | '));
if (!num(data.w700)) problems.push('w700 无值');
if (!num(data.w1200)) problems.push('w1200 无值');
if (!num(data.wAfterRewrite)) problems.push('wAfterRewrite 无值');
if (num(data.w700) && num(data.w1200) && !(data.w1200 > data.w700 + 80)) {
  problems.push('拖到 1200 后可视宽度没有明显变大：' + data.w700 + ' → ' + data.w1200);
}
if (num(data.wAfterRewrite) && num(data.w700) && !(data.wAfterRewrite > data.w700 + 80)) {
  problems.push('React 重写 style 后宽度没有压回来：' + data.wAfterRewrite);
}
const d = data.diagAfterRewrite || {};
if (!num(d.actual)) problems.push('诊断读数 actual 无值');
else if (num(data.wAfterRewrite) && Math.abs(d.actual - data.wAfterRewrite) > 3) {
  problems.push('诊断 actual 与实际可视宽度不一致：' + d.actual + ' vs ' + data.wAfterRewrite);
}
if (!num(d.cssVar) || d.cssVar <= 0) problems.push('诊断未读到 --xui-col');
if (data.grid2 !== false) problems.push('2 图仍被套进宫格（应保持原生）');
if (data.grid3 !== true) problems.push('3 图没有进入宫格');
if (data.grid3ObjectFit !== 'cover') problems.push('宫格图片 object-fit 不是 cover：' + data.grid3ObjectFit);
if (!/^rgba?\(0, 0, 0, 0\)$|^transparent$/.test(String(data.grid3Bg))) {
  problems.push('宫格容器仍有背景色：' + data.grid3Bg);
}
const dl = (data.diagWithLimiter || {}).limiter;
if (!dl) problems.push('诊断没有报出 800px 的祖先限制');
else if (!num(dl.maxWidth) || Math.abs(dl.maxWidth - 800) > 4) {
  problems.push('诊断报出的限制宽度不对：' + (dl && dl.maxWidth));
}

console.log('无头 Edge 实测（1440×900，深层嵌套 + React 重写 style）：');
console.log('  列宽 700  → primaryColumn 可视宽 ' + data.w700 + 'px');
console.log('  列宽 1200 → primaryColumn 可视宽 ' + data.w1200 + 'px');
console.log('  React 重写 600 后 → ' + data.wAfterRewrite + 'px（内联 width=' + data.inlineAfter + '）');
console.log('  诊断：actual=' + d.actual + 'px, desired=' + d.desired + ', cssVar=' + d.cssVar +
  ', limiter=' + (d.limiter ? d.limiter.label + '(max-width ' + Math.round(d.limiter.maxWidth) + ')' : 'null'));
console.log('  2 图宫格=' + data.grid2 + '；3 图宫格=' + data.grid3 + ', data-n=' + data.grid3n +
  ', object-fit=' + data.grid3ObjectFit + ', 背景=' + data.grid3Bg);
console.log('  诊断（人为加 800px 祖先限制）：' +
  (dl ? dl.label + '(max-width ' + Math.round(dl.maxWidth) + 'px)' : '未报出'));
if (problems.length) {
  console.log('FAIL: ' + problems.join('；'));
  process.exit(1);
}
console.log('PASS');
