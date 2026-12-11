'use strict';
/**
 * x-ui-enhancer 0.2.2 离线测试（jsdom，零外部依赖，不联网）。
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
  eq(readMeta(CODE, 'version'), '0.2.2', '@version 为 0.2.2');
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
  eq(codeVer, '0.2.2', '脚本内 const VERSION 为 0.2.2');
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

  // v0.2.2 结构特征（列宽联动 / 可拖动按钮 / 分类式设置面板）
  ok(CODE.indexOf('xui-wide-host') >= 0, '含祖先 max-width 解除样式 .xui-wide-host');
  ok(CODE.indexOf('function markWideAncestors') >= 0, '含 markWideAncestors（列宽联动）');
  ok(CODE.indexOf('GM_registerMenuCommand') >= 0, '含 GM_registerMenuCommand 菜单入口');
  ok(CODE.indexOf('setupGearDrag') >= 0, '含设置按钮拖动 setupGearDrag');
  ok(CODE.indexOf('width:52px') >= 0, '设置按钮 52px（≥44px）');
  ok(CODE.indexOf('xui-overlay') >= 0 && CODE.indexOf('xui-navitem') >= 0, '含模态遮罩与左侧分类导航');
  ok(CODE.indexOf('xui-reset-cat') >= 0, '含底栏「恢复默认（当前分类）」按钮');
  ok(CODE.indexOf("action: 'resetAll'") >= 0, '含高级分类全局重置');
  ok(CODE.indexOf('width:260px') >= 0, '搜索框宽 260px');
  ok(CODE.indexOf('min(1040px,92vw)') >= 0, '面板宽 min(1040px,92vw)');
  ok(CODE.indexOf('min(86vh,820px)') >= 0, '面板高 min(86vh,820px)');
  ok(CODE.indexOf('@media (max-width:860px)') >= 0, '含 <860px 窄屏降级');
  ok(CODE.indexOf('已自动保存 · 即时生效') >= 0, '底栏含「已自动保存 · 即时生效」提示');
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
  eq(api && api.version, '0.2.2', '__xuiEnhancer.version 为 0.2.2');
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
  eq(D.colWidth, 600, '默认 colWidth=600');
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
  eq(s0.colWidth, 600, 'sanitize({}) 回落 colWidth 600');
  eq(s0.downloadButtons, true, 'sanitize({}) 回落 downloadButtons true');

  eq(api.sanitize({ fontScale: 999 }).fontScale, 150, 'fontScale 999 钳到 150');
  eq(api.sanitize({ fontScale: 50 }).fontScale, 85, 'fontScale 50 钳到 85');
  eq(api.sanitize({ fontScale: 'abc' }).fontScale, 115, 'fontScale 非数回落 115');
  eq(api.sanitize({ lineHeight: 2 }).lineHeight, 1.8, 'lineHeight 2 钳到 1.8');
  eq(api.sanitize({ lineHeight: 0.5 }).lineHeight, 1.3, 'lineHeight 0.5 钳到 1.3');
  eq(api.sanitize({ colWidth: 100 }).colWidth, 480, 'colWidth 100 钳到 480');
  eq(api.sanitize({ colWidth: 5000 }).colWidth, 760, 'colWidth 5000 钳到 760');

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
  eq(s1.colWidth, 600, '部分合并保留默认 colWidth');

  // 分区覆盖：100–160 钳制，null/'' 视为跟随
  const sov = api.sanitize({ overrides: { timeline: 130, sidebar: 50, notifications: '', modal: 200 } }).overrides;
  eq(sov.timeline, 130, 'overrides.timeline 130 保留');
  eq(sov.sidebar, 85, 'overrides.sidebar 50 钳到 85');
  eq(sov.notifications, null, "overrides.notifications '' 视为跟随(null)");
  eq(sov.modal, 150, 'overrides.modal 200 钳到 150');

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

  // ---- v0.2.2 设置面板运行时抽查 ----
  const host = win.document.getElementById('xui-host');
  const sr = host && host.shadowRoot;
  ok(!!sr, '设置面板挂载在 Shadow DOM');
  const gear = sr && sr.querySelector('.xui-gear');
  const overlay = sr && sr.querySelector('.xui-overlay');
  ok(!!gear && !!overlay, '齿轮与模态遮罩已渲染');
  eq(overlay && overlay.hidden, true, '面板默认关闭');

  const navs = sr ? sr.querySelectorAll('.xui-navitem') : [];
  eq(navs.length, 5, '左侧分类导航 5 项');
  const catSecs = sr ? sr.querySelectorAll('.xui-cat') : [];
  eq(catSecs.length, 5, '右侧 5 个分类面板');
  const readSec = sr && sr.querySelector('.xui-cat[data-cat="read"]');
  const denoiseSec = sr && sr.querySelector('.xui-cat[data-cat="denoise"]');
  eq(readSec && readSec.hidden, false, '默认展开「阅读」分类');
  eq(denoiseSec && denoiseSec.hidden, true, '「去噪」默认收起');
  ok(!!readSec && !!readSec.querySelector('.xui-row[data-key="fontScale"]'), '阅读分类含字号滑块');
  eq(!!readSec && readSec.querySelectorAll('.xui-row[data-region]').length, 4, '阅读分类含四区块覆盖');

  // 齿轮点击打开
  gear.click();
  eq(overlay.hidden, false, '点击齿轮打开面板');
  ok(sr.activeElement === sr.querySelector('.xui-search'), '打开后焦点进入搜索框');

  // 分类切换
  sr.querySelector('.xui-navitem[data-cat="denoise"]').click();
  eq(denoiseSec.hidden, false, '点击导航切到「去噪」');
  eq(readSec.hidden, true, '「阅读」同时收起');
  eq(sr.querySelector('.xui-navitem[data-cat="denoise"]').getAttribute('data-active'), 'true', '当前分类导航高亮');

  // 搜索过滤：跨分类命中 + 高亮 + 徽标
  const search = sr.querySelector('.xui-search');
  search.value = '趋势';
  search.dispatchEvent(new win.Event('input', { bubbles: true }));
  const trendRow = denoiseSec.querySelector('.xui-row[data-key="hideTrends"]');
  const boldRow = readSec.querySelector('.xui-row[data-key="bold"]');
  eq(trendRow.hidden, false, '搜索「趋势」命中 hideTrends 行');
  eq(boldRow.hidden, true, '非命中行被隐藏');
  ok(trendRow.classList.contains('xui-hit'), '命中行高亮');
  eq(readSec.hidden, true, '无命中的「阅读」分类隐藏');
  eq(sr.querySelector('.xui-navbadge[data-navbadge="denoise"]').textContent, '含匹配', '命中分类标「含匹配」');

  // 清空复原
  search.value = '';
  search.dispatchEvent(new win.Event('input', { bubbles: true }));
  eq(denoiseSec.hidden, false, '清空搜索恢复当前分类');
  eq(readSec.hidden, true, '清空搜索后仍只显示当前分类');
  eq(trendRow.classList.contains('xui-hit'), false, '清空后取消高亮');

  // 回到阅读分类，验证改动标记与单行复原
  sr.querySelector('.xui-navitem[data-cat="read"]').click();
  eq(readSec.hidden, false, '点击导航回到「阅读」');
  const fontRow = readSec.querySelector('.xui-row[data-key="fontScale"]');
  const fontInput = fontRow.querySelector('input[type="range"]');
  fontInput.value = '130';
  fontInput.dispatchEvent(new win.Event('input', { bubbles: true }));
  ok(fontRow.classList.contains('xui-changed'), '改字号后该行显示变更标记');
  eq(sr.querySelector('.xui-navbadge[data-navbadge="read"]').textContent, '改1', '分类徽标显示「改1」');
  fontRow.querySelector('.xui-revert').click();
  eq(fontInput.value, '115', '单行复原回到默认 115');
  eq(fontRow.classList.contains('xui-changed'), false, '复原后移除变更标记');

  // 底栏恢复默认（当前分类）：写明项数 + 二次确认
  const footReset = sr.querySelector('.xui-reset-cat');
  ok((footReset.textContent || '').indexOf('7 项') >= 0, '底栏按钮写明当前分类项数（阅读 7 项）');
  win.confirm = function () { return true; };
  fontInput.value = '140';
  fontInput.dispatchEvent(new win.Event('input', { bubbles: true }));
  eq(fontInput.value, '140', '改字号到 140');
  footReset.click();
  eq(fontInput.value, '115', '恢复当前分类后字号回默认');

  // 四区块覆盖：未覆盖时禁用滑块并显示跟随全局
  const tlRow = readSec.querySelector('.xui-row[data-region="timeline"]');
  const tlCb = tlRow.querySelector('.xui-ov');
  const tlRange = tlRow.querySelector('.xui-ovrange');
  const tlOut = tlRow.querySelector('.xui-ovout');
  eq(tlRange.disabled, true, '未覆盖时区块滑块禁用');
  ok((tlOut.textContent || '').indexOf('跟随全局') >= 0, '未覆盖时显示「跟随全局 X%」');
  tlCb.checked = true;
  tlCb.dispatchEvent(new win.Event('change', { bubbles: true }));
  eq(tlRange.disabled, false, '开启覆盖后滑块可用');
  ok(/^\d+%$/.test(tlOut.textContent), '开启覆盖后显示具体倍率');
  tlRow.querySelector('.xui-revert').click();
  eq(tlRange.disabled, true, '单行复原后回到跟随全局');

  // 导入 / 导出控件
  ok(!!sr.querySelector('.xui-export') && !!sr.querySelector('.xui-import'), '底栏导出/导入按钮存在');
  ok(!!sr.querySelector('input[type="file"]'), '导入文件输入存在');

  // 高级分类：全局重置与恢复按钮位置
  const advSec = sr.querySelector('.xui-cat[data-cat="advanced"]');
  ok(!!advSec.querySelector('[data-action="resetAll"]'), '高级分类含全局重置');
  ok(!!advSec.querySelector('[data-action="resetGear"]'), '高级分类含恢复按钮位置');

  // 点击遮罩关闭
  overlay.click();
  eq(overlay.hidden, true, '点击遮罩关闭面板');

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
