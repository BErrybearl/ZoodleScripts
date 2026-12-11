'use strict';
/**
 * x-ui-enhancer 0.2.1 离线测试（jsdom，零外部依赖，不联网）。
 *
 * 覆盖（不模拟完整 X 页面 DOM，只验证可纯逻辑判定的部分）：
 *   1) 元数据完整：@name/@namespace/@version/@author/@match/@run-at/@grant/@updateURL/@downloadURL/@noframes
 *   2) @version 与脚本内 `const VERSION` 一致
 *   3) 公开仓库隐私：脚本源码不含个人路径 / WorkHub 字样 / 主动网络或动态代码执行 API
 *   4) 脚本能装载、document 注入样式、body 就绪后挂载设置宿主、公开只读接口 window.__xuiEnhancer
 *   5) 默认设置对象正确（阅读/宽度/去噪/下载/高级）
 *   6) sanitize：范围钳制、布尔强制、缺省合并、分区覆盖 null/'' 处理
 *   7) 纯逻辑换算：clampNum、computeColWidth、origImage（原图）、extFromUrl、safeName、buildName
 *
 * 运行：node x-ui-enhancer/tests/test-x-ui-enhancer.js（在仓库根目录执行）
 */

const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const SCRIPT_PATH = path.resolve(__dirname, '..', 'x-ui-enhancer.user.js');
const CODE = fs.readFileSync(SCRIPT_PATH, 'utf8');

const UPDATE_URL = 'https://raw.githubusercontent.com/BErrybearl/zoodle-scripts/main/x-ui-enhancer/x-ui-enhancer.user.js';

// ---------- 自计数断言 ----------
let passed = 0;
const failures = [];
const show = (v) => {
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(show).join(', ') + ']';
  if (v && typeof v === 'object') { try { return JSON.stringify(v); } catch { return String(v); } }
  return String(v);
};
function ok(cond, name, detail) {
  if (cond) { passed += 1; return true; }
  failures.push(name + (detail ? '  ← ' + detail : ''));
  return false;
}
function eq(actual, expected, name) {
  const same = actual === expected || (Number.isNaN(actual) && Number.isNaN(expected));
  return ok(same, name, same ? '' : '实际 ' + show(actual) + '，期望 ' + show(expected));
}
function approx(actual, expected, name, tol) {
  const same = typeof actual === 'number' && Math.abs(actual - expected) <= (tol == null ? 1e-6 : tol);
  return ok(same, name, same ? '' : '实际 ' + show(actual) + '，期望约 ' + show(expected));
}

// ---------- 元数据 / 源码静态解析 ----------
function readMeta(text, key) {
  const re = new RegExp('^//\\s*@' + key + '\\s+(\\S+)\\s*$', 'm');
  const m = text.match(re);
  return m ? m[1] : null;
}
function readMetaAll(text, key) {
  const re = new RegExp('^//\\s*@' + key + '\\s+(\\S+)\\s*$', 'gm');
  const out = [];
  let m;
  while ((m = re.exec(text))) out.push(m[1]);
  return out;
}
// 取整行值（允许空格，用于 @name/@author 这类多词值）
function readMetaLine(text, key) {
  const re = new RegExp('^//\\s*@' + key + '\\s+(.+?)\\s*$', 'm');
  const m = text.match(re);
  return m ? m[1] : null;
}

function staticChecks() {
  const name = readMetaLine(CODE, 'name') || '';
  eq(/X UI Enhancer/.test(name), true, '@name 含 X UI Enhancer');
  eq(readMeta(CODE, 'namespace'), 'zoodle-scripts/x-ui-enhancer', '@namespace 为中性值 zoodle-scripts/x-ui-enhancer');
  eq(readMeta(CODE, 'version'), '0.2.1', '@version 为 0.2.1');
  const author = readMetaLine(CODE, 'author') || '';
  ok(author.length > 0, '@author 已声明');
  ok(!/workhub/i.test(author) && author.indexOf('开发') < 0, '@author 不含 WorkHub/个人署名', author);

  const matches = readMetaAll(CODE, 'match');
  ok(matches.indexOf('https://x.com/*') >= 0, '@match 覆盖 https://x.com/*', matches.join(','));
  ok(matches.indexOf('https://twitter.com/*') >= 0, '@match 覆盖 https://twitter.com/*', matches.join(','));

  eq(readMeta(CODE, 'run-at'), 'document-start', '@run-at 为 document-start');
  const grants = readMetaAll(CODE, 'grant');
  ok(grants.indexOf('GM_setValue') >= 0, '@grant 含 GM_setValue', grants.join(','));
  ok(grants.indexOf('GM_getValue') >= 0, '@grant 含 GM_getValue', grants.join(','));
  ok(new RegExp('^//\\s*@noframes\\s*$', 'm').test(CODE), '@noframes 已声明');

  eq(readMeta(CODE, 'updateURL'), UPDATE_URL, '@updateURL 指向 zoodle-scripts Raw 直链');
  eq(readMeta(CODE, 'downloadURL'), UPDATE_URL, '@downloadURL 指向 zoodle-scripts Raw 直链');
  eq(readMeta(CODE, 'updateURL'), readMeta(CODE, 'downloadURL'), '@updateURL 与 @downloadURL 一致');

  // 脚本内版本号与 @version 一致
  const codeVer = (CODE.match(/const\s+VERSION\s*=\s*['"]([^'"]+)['"]/) || [])[1];
  eq(codeVer, '0.2.1', '脚本内 const VERSION 为 0.2.1');
  eq(codeVer, readMeta(CODE, 'version'), '脚本内版本号与 @version 一致');

  // 隐私：源码不含个人绝对路径 / WorkHub 字样
  ok(CODE.indexOf('WorkHub') < 0, '源码不含 WorkHub 字样');
  ok(!/[A-Za-z]:[\\]Users[\\]/.test(CODE), '源码不含 Windows 用户目录绝对路径');
  ok(CODE.indexOf('/' + 'Users/') < 0 && CODE.indexOf('/' + 'home/') < 0, '源码不含 macOS/Linux 用户目录路径');

  // 无主动网络 / 动态代码执行 API（GM_download 属脚本管理器下载通道，不计入）
  ok(CODE.indexOf('fetch(') < 0, '源码不含 fetch(');
  ok(CODE.indexOf('XMLHttpRequest') < 0, '源码不含 XMLHttpRequest');
  ok(CODE.indexOf('WebSocket') < 0, '源码不含 WebSocket');
  ok(CODE.indexOf('eval(') < 0, '源码不含 eval(');
  ok(CODE.indexOf('new Function') < 0, '源码不含 new Function');

  // v0.2.1 结构特征（列宽联动 / 可拖动设置按钮）
  ok(CODE.indexOf('xui-wide-host') >= 0, '含祖先 max-width 解除样式 .xui-wide-host');
  ok(CODE.indexOf('function markWideAncestors') >= 0, '含 markWideAncestors（列宽联动）');
  ok(CODE.indexOf('GM_registerMenuCommand') >= 0, '含 GM_registerMenuCommand 菜单入口');
  ok(CODE.indexOf('setupGearDrag') >= 0, '含设置按钮拖动 setupGearDrag');
  ok(CODE.indexOf('xui-reset-pos') >= 0, '含恢复按钮位置控件');
  ok(CODE.indexOf('width:52px') >= 0, '设置按钮 52px（≥44px）');
}

// ---------- jsdom 装载 ----------
function boot() {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', () => {});
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'https://x.com/home',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
  });
  let threw = null;
  try { dom.window.eval(CODE); } catch (e) { threw = e; }
  return { dom, threw, win: dom.window };
}

function main() {
  staticChecks();

  // ---- 装载与公开接口 ----
  const ctx = boot();
  ok(ctx.threw === null, '脚本在 jsdom 中装载不抛错', ctx.threw && String(ctx.threw));
  const win = ctx.win;
  const api = win.__xuiEnhancer;
  ok(!!api && typeof api === 'object', 'window.__xuiEnhancer 已公开');
  ok(api && Object.isFrozen(api), '公开接口为冻结对象');
  eq(api && api.version, '0.2.1', '__xuiEnhancer.version 为 0.2.1');
  for (const fn of ['sanitize', 'clampNum', 'computeColWidth', 'safeName', 'buildName', 'origImage', 'extFromUrl']) {
    eq(typeof (api && api[fn]), 'function', '接口函数 ' + fn);
  }
  // 装载后注入样式与挂载宿主（body 已存在）
  ok(!!win.document.getElementById('xui-style'), '注入 <style id="xui-style">');
  ok(!!win.document.getElementById('xui-host'), '挂载设置浮层宿主 #xui-host');

  if (!api) {
    finish(ctx.dom);
    return;
  }

  // ---- 默认设置对象 ----
  const D = api.DEFAULTS;
  eq(D.fontScale, 115, '默认 fontScale=115');
  eq(D.lineHeight, 1.5, '默认 lineHeight=1.5');
  eq(D.bold, false, '默认 bold=false');
  eq(D.colWidth, 900, '默认 colWidth=900');
  eq(D.downloadButtons, true, '默认 downloadButtons=true');
  eq(D.filenamePrefix, '', '默认 filenamePrefix 空');
  eq(D.customCss, '', '默认 customCss 空');
  eq(D.gearPos, null, '默认 gearPos=null（默认右下角）');
  for (const k of ['hidePromoted', 'blockAdVideoLinks', 'hideAdVideoPosts', 'hideTrends', 'hideWhoToFollow', 'hideViewCount', 'hideGrokCallsMoney', 'hideSearchBar', 'hideTopBar', 'noTimelineBorder', 'inlineVideo', 'defaultFollowing', 'restoreExternalTitles']) {
    eq(D[k], false, '默认去噪项 ' + k + '=false');
  }
  for (const k of ['timeline', 'sidebar', 'notifications', 'modal']) {
    eq(D.overrides[k], null, '默认分区块覆盖 ' + k + '=null');
  }

  // ---- sanitize：缺省合并 + 钳制 + 布尔强制 ----
  const s0 = api.sanitize({});
  eq(s0.fontScale, 115, 'sanitize({}) 回落 fontScale 115');
  eq(s0.lineHeight, 1.5, 'sanitize({}) 回落 lineHeight 1.5');
  eq(s0.colWidth, 900, 'sanitize({}) 回落 colWidth 900');
  eq(s0.downloadButtons, true, 'sanitize({}) 回落 downloadButtons true');

  eq(api.sanitize({ fontScale: 999 }).fontScale, 160, 'fontScale 999 钳到 160');
  eq(api.sanitize({ fontScale: 50 }).fontScale, 100, 'fontScale 50 钳到 100');
  eq(api.sanitize({ fontScale: 'abc' }).fontScale, 115, 'fontScale 非数回落 115');
  eq(api.sanitize({ lineHeight: 2 }).lineHeight, 1.8, 'lineHeight 2 钳到 1.8');
  eq(api.sanitize({ lineHeight: 0.5 }).lineHeight, 1.3, 'lineHeight 0.5 钳到 1.3');
  eq(api.sanitize({ colWidth: 100 }).colWidth, 600, 'colWidth 100 钳到 600');
  eq(api.sanitize({ colWidth: 5000 }).colWidth, 1200, 'colWidth 5000 钳到 1200');

  eq(api.sanitize({ bold: 'true' }).bold, true, "bold 'true' 强制为 true");
  eq(api.sanitize({ hidePromoted: 1 }).hidePromoted, true, 'hidePromoted 1 强制为 true');
  eq(api.sanitize({ downloadButtons: 'false' }).downloadButtons, false, "downloadButtons 'false' 强制为 false");
  eq(api.sanitize({ filenamePrefix: 123 }).filenamePrefix, '', 'filenamePrefix 非字符串回落空');
  eq(api.sanitize({ customCss: 5 }).customCss, '', 'customCss 非字符串回落空');

  // gearPos（设置按钮位置）
  eq(api.sanitize({ gearPos: null }).gearPos, null, 'gearPos null 保持 null');
  eq(JSON.stringify(api.sanitize({ gearPos: { x: 0.5, y: 0.5 } }).gearPos), '{"x":0.5,"y":0.5}', 'gearPos 正常保留');
  eq(JSON.stringify(api.sanitize({ gearPos: { x: 2, y: -1 } }).gearPos), '{"x":1,"y":0}', 'gearPos 钳制到 [0,1]');
  eq(api.sanitize({ gearPos: { x: 'abc', y: 1 } }).gearPos, null, 'gearPos 非法数回落 null');
  eq(api.sanitize({ gearPos: 'nope' }).gearPos, null, 'gearPos 非对象回落 null');

  // 合并：只传一项，其余保持默认
  const s1 = api.sanitize({ fontScale: 120 });
  eq(s1.fontScale, 120, '部分合并保留指定 fontScale');
  eq(s1.lineHeight, 1.5, '部分合并保留默认 lineHeight');
  eq(s1.colWidth, 900, '部分合并保留默认 colWidth');

  // 分区覆盖：100–160 钳制，null/'' 视为跟随
  const sov = api.sanitize({ overrides: { timeline: 130, sidebar: 50, notifications: '', modal: 200 } }).overrides;
  eq(sov.timeline, 130, 'overrides.timeline 130 保留');
  eq(sov.sidebar, 100, 'overrides.sidebar 50 钳到 100');
  eq(sov.notifications, null, "overrides.notifications '' 视为跟随(null)");
  eq(sov.modal, 160, 'overrides.modal 200 钳到 160');

  // ---- clampNum ----
  eq(api.clampNum(5, 1, 10, 0), 5, 'clampNum 区间内原样');
  eq(api.clampNum(-5, 1, 10, 0), 1, 'clampNum 下界');
  eq(api.clampNum(50, 1, 10, 0), 10, 'clampNum 上界');
  eq(api.clampNum('abc', 1, 10, 7), 7, 'clampNum 非数回落默认');

  // ---- computeColWidth：视觉宽度反算 CSS px ----
  approx(api.computeColWidth(900, 1, 1), 900, 'computeColWidth(900,1,1)=900');
  approx(api.computeColWidth(900, 1.15, 1), 900 / 1.15, 'computeColWidth(900,1.15,1)≈782.6');
  approx(api.computeColWidth(900, 1.15, 1.2), 900 / (1.15 * 1.2), 'computeColWidth 计入主列局部 zoom');
  approx(api.computeColWidth(900, 0, 0), 900, 'computeColWidth 非法 zoom 回落原值');

  // ---- 媒体命名 / URL 纯逻辑 ----
  eq(api.origImage('https://pbs.twimg.com/media/ABC?format=jpg&name=small'), 'https://pbs.twimg.com/media/ABC?format=jpg&name=orig', 'origImage 改 name=orig（有 format）');
  eq(api.origImage('https://pbs.twimg.com/media/ABC?name=medium'), 'https://pbs.twimg.com/media/ABC?name=orig', 'origImage 改 name=orig（仅 name）');
  eq(api.origImage('https://pbs.twimg.com/media/ABC'), 'https://pbs.twimg.com/media/ABC?name=orig', 'origImage 无 name 追加 name=orig');

  eq(api.extFromUrl('https://pbs.twimg.com/media/ABC?format=png&name=orig', 'image'), 'png', 'extFromUrl 取 format');
  eq(api.extFromUrl('https://video.twimg.com/x/abc.mp4?tag=12', 'video'), 'mp4', 'extFromUrl 视频 mp4');
  eq(api.extFromUrl('https://pbs.twimg.com/media/ABC?name=orig', 'image'), 'jpg', 'extFromUrl 图片缺省 jpg');

  eq(api.safeName('a b/c:d'), 'a_b_c_d', 'safeName 替换非法字符');
  eq(api.buildName({ user: 'alice', id: '123' }, 2, 'jpg'), 'alice_123_2.jpg', 'buildName 默认命名');
  eq(api.buildName({ user: 'a b', id: '9' }, 1, 'mp4', 'my pre'), 'my_pre_a_b_9_1.mp4', 'buildName 带前缀命名');

  finish(ctx.dom);
}

function finish(dom) {
  try { dom.window.close(); } catch (e) { /* ignore */ }
  const total = passed + failures.length;
  if (failures.length) {
    process.stdout.write('\n失败 ' + failures.length + ' / 断言 ' + total + '：\n');
    for (const f of failures) process.stdout.write('  ✗ ' + f + '\n');
    process.stdout.write('\n测试未通过（脚本：' + SCRIPT_PATH + '）\n');
    process.exit(1);
  }
  process.stdout.write('\n通过 ' + passed + ' / 断言 ' + total + '\n');
  process.stdout.write('测试全部通过（脚本：' + SCRIPT_PATH + '）\n');
  process.exit(0);
}

try {
  main();
} catch (e) {
  process.stdout.write('测试框架异常：' + ((e && e.stack) || e) + '\n');
  process.exit(1);
}
