'use strict';
/**
 * x-ui-enhancer 0.2.7 离线测试（jsdom，零外部依赖，不联网）。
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
  eq(readMeta(CODE, 'version'), '0.2.7', '@version 为 0.2.7');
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
  eq(codeVer, '0.2.7', '脚本内 const VERSION 为 0.2.7');
  eq(codeVer, readMeta(CODE, 'version'), '脚本内版本号与 @version 一致');
  ok(CODE.indexOf('X UI Enhancer v0.2.7') >= 0, '头部注释版本为 v0.2.7');

  // 隐私：源码不含个人绝对路径 / WorkHub 字样
  ok(CODE.indexOf('WorkHub') < 0, '源码不含 WorkHub 字样');
  ok(!/[A-Za-z]:[\\]Users[\\]/.test(CODE), '源码不含 Windows 用户目录绝对路径');
  ok(CODE.indexOf('/' + 'Users/') < 0 && CODE.indexOf('/' + 'home/') < 0, '源码不含 macOS/Linux 用户目录路径');

  // 动态代码执行 API 仍然禁用；v0.2.4 起允许【被动旁听】页面 fetch/XHR 读取 GraphQL
  // （不发起请求、不改原请求与返回）。GM_download 属脚本管理器下载通道，不计入。
  ok(CODE.indexOf('WebSocket') < 0, '源码不含 WebSocket');
  ok(CODE.indexOf('eval(') < 0, '源码不含 eval(');
  ok(CODE.indexOf('new Function') < 0, '源码不含 new Function');
  ok(CODE.indexOf('__xuiHooked') >= 0, '网络 hook 带幂等标记 __xuiHooked');
  ok(CODE.indexOf('installNetHooks') >= 0, '含网络旁听安装 installNetHooks');

  // v0.2.3 结构特征（列宽联动 / 胶囊浮层 / 多图九宫格 / 缩放修复）
  ok(CODE.indexOf('xui-wide-host') >= 0, '含祖先 max-width 解除样式 .xui-wide-host');
  ok(CODE.indexOf('function markWideAncestors') >= 0, '含 markWideAncestors（列宽联动）');
  ok(CODE.indexOf('GM_registerMenuCommand') >= 0, '含 GM_registerMenuCommand 菜单入口');
  ok(CODE.indexOf('setupGearDrag') >= 0, '含胶囊拖动 setupGearDrag');
  ok(CODE.indexOf('xui-capsule') >= 0, '含右下角胶囊按钮');
  ok(CODE.indexOf('.xui-panel{ position:fixed') >= 0, '面板为就地浮层（position:fixed）');
  ok(CODE.indexOf('xui-overlay') < 0, '不再使用全屏遮罩');
  ok(CODE.indexOf('xui-navitem') >= 0, '含顶部分类标签页');
  ok(CODE.indexOf('xui-seg') >= 0, '含分段控件（多图方案）');
  ok(CODE.indexOf('xui-reset-cat') >= 0, '含底栏「恢复默认（当前分类）」按钮');
  ok(CODE.indexOf("action: 'resetAll'") >= 0, '含高级分类全局重置');
  ok(CODE.indexOf("action: 'hideGear'") >= 0, '含隐藏胶囊按钮');
  ok(CODE.indexOf('width:clamp(480px,56vw,560px)') >= 0, '面板宽 480–560px 自适应');
  ok(CODE.indexOf('height:min(80vh,760px)') >= 0, '面板高上限 80vh');
  ok(CODE.indexOf('--xui-ui-gs') >= 0, '面板字体跟随全局倍率');
  ok(CODE.indexOf('main[role="main"]{ max-width: 100%') >= 0, 'main 保留 100% 上限，防横向溢出');
  ok(CODE.indexOf('#react-root [role="dialog"]{ zoom: var(--xui-inv, 1)') >= 0, '弹窗/灯箱反向缩放');
  ok(CODE.indexOf('.xui-mg') >= 0 && CODE.indexOf('data-scheme') >= 0, '含多图九宫格样式');
  ok(CODE.indexOf('xui-mg-more') >= 0, '含超 9 张「+N」展开');
  ok(CODE.indexOf('background:#000 !important') < 0, 'v0.2.6：九宫格容器不再使用黑底');
  ok(/data-scheme="grid"[^\n]*object-fit:cover/.test(CODE), 'v0.2.6：默认宫格方案 cover 铺满（无 letterbox）');
  ok(CODE.indexOf('applyColumnWidth') >= 0 && CODE.indexOf("setProperty('width', value, 'important')") >= 0,
    'v0.2.6：主列内联 !important 宽度双保险');
  ok(CODE.indexOf('data-diag="colWidth"') >= 0 || CODE.indexOf("kind: 'diag'") >= 0, 'v0.2.6：设置面板含列宽诊断读数');
  ok(CODE.indexOf('已自动保存 · 即时生效') >= 0, '底栏含「已自动保存 · 即时生效」提示');

  // v0.2.4 结构特征（视频直链 hook / 路由往返修复）
  ok(CODE.indexOf('installNetHooks()') >= 0, '启动时安装网络旁听 hook');
  ok(CODE.indexOf('__xuiHooked = true') >= 0, 'hook 幂等标记赋值');
  ok(CODE.indexOf('resp.clone') >= 0, 'fetch 用 clone() 旁听，不改原响应');
  ok(CODE.indexOf('pickBestVariant') >= 0, '含视频 variant 择优 pickBestVariant');
  ok(CODE.indexOf('resolveVideoFromCache') >= 0, '含视频直链解析 resolveVideoFromCache');
  ok(/m3u8/i.test(CODE), '含 m3u8（HLS 直链兜底）');
  ok(CODE.indexOf('showHlsInfo') >= 0, '含 HLS m3u8 直链提示 showHlsInfo');
  ok(CODE.indexOf('videoDownload') >= 0, '含流式视频直链下载开关 videoDownload');
  ok(CODE.indexOf('resetInjected') >= 0, '含路由往返清理 resetInjected');
  ok(CODE.indexOf('isSettling') >= 0, '含路由安静期 isSettling');
  ok(CODE.indexOf('nudgeResize') >= 0, '含路由后 resize 触发重测');

  // v0.2.7 结构特征（真机列宽彻底修复 + 性能/稳定性/交互优化）
  ok(CODE.indexOf('flex: 0 0 auto !important;') >= 0, 'v0.2.7：主列 CSS 禁止 flex 压缩（flex: 0 0 auto）');
  ok(CODE.indexOf("setProperty('flex', '0 0 auto', 'important')") >= 0, 'v0.2.7：主列内联 flex 0 0 auto !important');
  ok(CODE.indexOf('.xui-wide-host{ max-width: none !important; min-width: 0 !important; width: auto !important; }') >= 0,
    'v0.2.7：.xui-wide-host 解除固定像素 width 钳制');
  ok(CODE.indexOf('[data-testid="primaryColumn"] > div > div{ max-width: none !important; }') >= 0,
    'v0.2.7：主列内部直系包裹层解除 max-width');
  const pcsAll = (CODE.match(/querySelectorAll\('\[data-testid="primaryColumn"\]'\)/g) || []).length;
  ok(pcsAll >= 4, 'v0.2.7：多 primaryColumn 遍历（querySelectorAll 至少 4 处）', '实际 ' + pcsAll);
  ok(CODE.indexOf('Math.round(300 * gs)') >= 0, 'v0.2.7：availableColWidth 对 navW 封顶（300 * 字号倍率）');
  ok(CODE.indexOf("hdr.querySelector('nav')") >= 0, 'v0.2.7：availableColWidth 优先量 header 内 nav 宽度');
  ok(CODE.indexOf("setProperty('--xui-col', String(want))") >= 0, 'v0.2.7：scheduleColSync 同步 --xui-col');
  ok(CODE.indexOf('routeTimers') >= 0 && /clearTimeout\(id\)/.test(CODE), 'v0.2.7：onRoute 清理上一轮路由定时器');
  ok(CODE.indexOf('VIDEO_TWEET_LIMIT = 300') >= 0 && CODE.indexOf('VIDEO_KEY_LIMIT = 400') >= 0,
    'v0.2.7：videoCache byTweet 300 / byKey 400 上限');
  ok(/\.xui-mg\[data-scheme="compact"\]\{ gap:1px !important; border-radius:12px !important; aspect-ratio:16\/9 !important; \}/.test(CODE),
    'v0.2.7：compact 方案更紧凑（gap 1px / 16:9 / 圆角 12px）');
  ok(CODE.indexOf('grid=九宫格 cover') >= 0, 'v0.2.7：修正 mediaScheme 过时注释为 grid=九宫格 cover');
  ok(CODE.indexOf('隐藏后主列可用宽度更大') >= 0, 'v0.2.7：hideTrends 描述补充可用宽度说明');
  ok(/if \(smalls\[j\]\.childElementCount\) continue;/.test(CODE), 'v0.2.7：isPromoted 只匹配叶子 span');
  ok(CODE.indexOf('if (!el.panel || el.panel.hidden) return;') >= 0, 'v0.2.7：updateColDiag 面板关闭时跳过测量');
  const hlsCalls = (CODE.match(/showHlsInfo\(cv\.url\)/g) || []).length;
  ok(hlsCalls >= 2, 'v0.2.7：downloadAll 纯 HLS 视频也给 m3u8 复制框', '实际 ' + hlsCalls);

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
  eq(api && api.version, '0.2.7', '__xuiEnhancer.version 为 0.2.7');
  for (const fn of ['sanitize', 'clampNum', 'computeColWidth', 'availableColWidth', 'applyMediaGrid', 'safeName', 'buildName', 'origImage', 'extFromUrl']) {
    eq(typeof (api && api[fn]), 'function', '接口函数 ' + fn);
  }
  for (const fn of ['ingestGraphql', 'pickBestVariant', 'resolveVideoFromCache', 'resetVideoCache', 'getVideoCache', 'scanDynamic', 'resetInjected', 'markWideAncestors', 'applyColumnWidth', 'collectColDiag', 'onRoute', 'getRouteTimerCount']) {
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
  eq(D.videoDownload, true, '默认 videoDownload=true（流式视频直链下载开）');
  eq(D.filenamePrefix, '', '默认 filenamePrefix 空');
  eq(D.mediaGrid, true, '默认 mediaGrid=true');
  eq(D.mediaScheme, 'grid', '默认 mediaScheme=grid');
  eq(D.panelOpen, false, '默认 panelOpen=false');
  eq(D.gearHidden, false, '默认 gearHidden=false');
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
  eq(s0.videoDownload, true, 'sanitize({}) 回落 videoDownload true');

  eq(api.sanitize({ fontScale: 999 }).fontScale, 150, 'fontScale 999 钳到 150');
  eq(api.sanitize({ fontScale: 50 }).fontScale, 85, 'fontScale 50 钳到 85');
  eq(api.sanitize({ fontScale: 'abc' }).fontScale, 115, 'fontScale 非数回落 115');
  eq(api.sanitize({ lineHeight: 2 }).lineHeight, 1.8, 'lineHeight 2 钳到 1.8');
  eq(api.sanitize({ lineHeight: 0.5 }).lineHeight, 1.3, 'lineHeight 0.5 钳到 1.3');
  eq(api.sanitize({ colWidth: 100 }).colWidth, 600, 'colWidth 100 钳到 600');
  eq(api.sanitize({ colWidth: 5000 }).colWidth, 1400, 'colWidth 5000 钳到 1400');

  eq(api.sanitize({ bold: 'true' }).bold, true, "bold 'true' 强制为 true");
  eq(api.sanitize({ hidePromoted: 1 }).hidePromoted, true, 'hidePromoted 1 强制为 true');
  eq(api.sanitize({ downloadButtons: 'false' }).downloadButtons, false, "downloadButtons 'false' 强制为 false");
  eq(api.sanitize({ videoDownload: 'false' }).videoDownload, false, "videoDownload 'false' 强制为 false");
  eq(api.sanitize({ videoDownload: 1 }).videoDownload, true, 'videoDownload 1 强制为 true');
  eq(api.sanitize({ filenamePrefix: 123 }).filenamePrefix, '', 'filenamePrefix 非字符串回落空');
  eq(api.sanitize({ customCss: 5 }).customCss, '', 'customCss 非字符串回落空');
  eq(api.sanitize({ mediaGrid: 'false' }).mediaGrid, false, "mediaGrid 'false' 强制为 false");
  eq(api.sanitize({ mediaScheme: 'compact' }).mediaScheme, 'compact', 'mediaScheme compact 保留');
  eq(api.sanitize({ mediaScheme: 'bogus' }).mediaScheme, 'grid', 'mediaScheme 非法回落 grid');
  eq(api.sanitize({ panelOpen: 1 }).panelOpen, true, 'panelOpen 1 强制为 true');
  eq(api.sanitize({ gearHidden: 'true' }).gearHidden, true, "gearHidden 'true' 强制为 true");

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

  // ---- v0.2.3 胶囊浮层运行时抽查 ----
  const host = win.document.getElementById('xui-host');
  const sr = host && host.shadowRoot;
  ok(!!sr, '设置浮层挂载在 Shadow DOM');
  const capsule = sr && sr.querySelector('.xui-capsule');
  const panel = sr && sr.querySelector('.xui-panel');
  ok(!!capsule && !!panel, '胶囊按钮与浮层面板已渲染');
  eq(panel && panel.hidden, true, '面板默认收起');
  eq(!!sr.querySelector('.xui-overlay'), false, '无全屏遮罩元素');
  ok(!!sr.querySelector('.xui-nav') && !!sr.querySelector('.xui-content'), '面板为顶部标签 + 内容区结构');

  const navs = sr ? sr.querySelectorAll('.xui-navitem') : [];
  eq(navs.length, 5, '顶部标签页 5 项');
  const catSecs = sr ? sr.querySelectorAll('.xui-cat') : [];
  eq(catSecs.length, 5, '5 个分类内容');
  const readSec = sr && sr.querySelector('.xui-cat[data-cat="read"]');
  const mediaSec = sr && sr.querySelector('.xui-cat[data-cat="media"]');
  eq(readSec && readSec.hidden, false, '默认展开「阅读」分类');
  eq(mediaSec && mediaSec.hidden, true, '「媒体与下载」默认收起');
  eq(!!readSec && readSec.querySelectorAll('.xui-row[data-region]').length, 4, '阅读分类含四区块覆盖');
  ok(!!mediaSec && !!mediaSec.querySelector('.xui-row[data-key="mediaGrid"]'), '媒体分类含九宫格开关');
  eq(!!mediaSec && mediaSec.querySelectorAll('.xui-segbtn').length, 3, '多图方案为 3 段控件');

  // 面板字体倍率跟随全局
  const rootEl = sr.querySelector('.xui-root');
  eq(rootEl.style.getPropertyValue('--xui-ui-gs'), '1.15', '面板字号倍率默认 1.15');
  approx(parseFloat(win.document.documentElement.style.getPropertyValue('--xui-gs')), 1.15, '全局 zoom 倍率 --xui-gs=1.15');
  approx(parseFloat(win.document.documentElement.style.getPropertyValue('--xui-inv')), 1 / 1.15, '弹窗反向缩放系数 --xui-inv=1/1.15', 1e-6);

  // 胶囊点击打开（就地浮层，不遮全屏）
  capsule.click();
  eq(panel.hidden, false, '点击胶囊打开面板');
  ok(panel.style.left !== '' && panel.style.top !== '', '打开后计算面板位置（left/top）');

  // 分类切换
  sr.querySelector('.xui-navitem[data-cat="denoise"]').click();
  const denoiseSec = sr.querySelector('.xui-cat[data-cat="denoise"]');
  eq(denoiseSec.hidden, false, '点击标签切到「去噪」');
  eq(readSec.hidden, true, '「阅读」同时收起');
  eq(sr.querySelector('.xui-navitem[data-cat="denoise"]').getAttribute('data-active'), 'true', '当前分类标签高亮');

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
  eq(readSec.hidden, false, '点击标签回到「阅读」');
  const fontRow = readSec.querySelector('.xui-row[data-key="fontScale"]');
  const fontInput = fontRow.querySelector('input[type="range"]');
  fontInput.value = '130';
  fontInput.dispatchEvent(new win.Event('input', { bubbles: true }));
  ok(fontRow.classList.contains('xui-changed'), '改字号后该行显示变更标记');
  eq(sr.querySelector('.xui-navbadge[data-navbadge="read"]').textContent, '改1', '分类徽标显示「改1」');
  eq(rootEl.style.getPropertyValue('--xui-ui-gs'), '1.3', '面板字号倍率跟随全局变为 1.3');
  fontRow.querySelector('.xui-revert').click();
  eq(fontInput.value, '115', '单行复原回到默认 115');
  eq(rootEl.style.getPropertyValue('--xui-ui-gs'), '1.15', '复原后面板倍率回到 1.15');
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

  // 展开状态持久化
  function readStore() {
    for (let i = 0; i < win.localStorage.length; i++) {
      const k = win.localStorage.key(i);
      try {
        const v = JSON.parse(win.localStorage.getItem(k));
        if (v && typeof v.fontScale === 'number') return v;
      } catch (e) { /* ignore */ }
    }
    return null;
  }
  eq((readStore() || {}).panelOpen, true, '展开状态写入存储（panelOpen=true）');

  // 点击面板外收起
  win.document.body.dispatchEvent(new win.Event('pointerdown', { bubbles: true }));
  eq(panel.hidden, true, '点击面板外收起');
  eq((readStore() || {}).panelOpen, false, '收起状态写入存储（panelOpen=false）');

  // Esc 收起
  capsule.click();
  eq(panel.hidden, false, '再次点击胶囊打开');
  win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  eq(panel.hidden, true, 'Esc 收起面板');

  // 多图方案分段控件
  sr.querySelector('.xui-navitem[data-cat="media"]').click();
  eq(mediaSec.hidden, false, '切到「媒体与下载」');
  const segBtns = mediaSec.querySelectorAll('.xui-segbtn');
  const segActive = mediaSec.querySelector('.xui-segbtn[data-active="true"]');
  eq(segActive && segActive.getAttribute('data-val'), 'grid', '多图方案默认选中九宫格');
  const featureBtn = mediaSec.querySelector('.xui-segbtn[data-val="feature"]');
  featureBtn.click();
  eq(featureBtn.getAttribute('data-active'), 'true', '切换到大图优先方案');

  // 导入 / 导出控件
  ok(!!sr.querySelector('.xui-export') && !!sr.querySelector('.xui-import'), '底栏导出/导入按钮存在');
  ok(!!sr.querySelector('input[type="file"]'), '导入文件输入存在');

  // ---- 多图九宫格运行时抽查 ----
  function makeTweet(n) {
    const art = win.document.createElement('article');
    art.setAttribute('data-testid', 'tweet');
    const box = win.document.createElement('div');
    for (let i = 0; i < n; i++) {
      const cell = win.document.createElement('div');
      const photo = win.document.createElement('div');
      photo.setAttribute('data-testid', 'tweetPhoto');
      photo.appendChild(win.document.createElement('img'));
      cell.appendChild(photo);
      box.appendChild(cell);
    }
    art.appendChild(box);
    win.document.body.appendChild(art);
    return { art, box };
  }

  const t4 = makeTweet(4);
  api.applyMediaGrid();
  ok(t4.box.classList.contains('xui-mg'), '4 图容器打上九宫格类');
  eq(t4.box.getAttribute('data-n'), '4', '4 图 data-n=4');
  eq(t4.box.getAttribute('data-cols'), '2', '4 图分两列');
  eq(t4.box.getAttribute('data-rows'), '2', '4 图分两行');
  eq(t4.box.getAttribute('data-scheme'), 'feature', '当前方案 feature 写入容器');

  const t12 = makeTweet(12);
  api.applyMediaGrid();
  eq(t12.box.querySelectorAll('.xui-mg-extra').length, 3, '超过 9 张隐藏后 3 格');
  const more = t12.box.querySelector('.xui-mg-more');
  ok(!!more && more.textContent === '+3', '第 9 格显示「+3」');
  more.click();
  eq(t12.box.getAttribute('data-expanded'), '1', '点击「+N」标记展开');

  // v0.2.6：1–2 张保持 X 原生，3 张及以上才进宫格
  const t2 = makeTweet(2);
  const t3 = makeTweet(3);
  api.applyMediaGrid();
  eq(t2.box.classList.contains('xui-mg'), false, 'v0.2.6：2 图保持原生（不进九宫格）');
  eq(t2.box.getAttribute('data-n'), null, 'v0.2.6：2 图无 data-n');
  ok(t3.box.classList.contains('xui-mg'), 'v0.2.6：3 图进入九宫格');
  eq(t3.box.getAttribute('data-n'), '3', 'v0.2.6：3 图 data-n=3');

  // 关闭九宫格后清除标记
  const mgRow = mediaSec.querySelector('.xui-row[data-key="mediaGrid"]');
  const mgCb = mgRow.querySelector('input[type="checkbox"]');
  mgCb.checked = false;
  mgCb.dispatchEvent(new win.Event('change', { bubbles: true }));
  eq(t4.box.classList.contains('xui-mg'), false, '关闭九宫格后清除容器标记');
  eq(t12.box.querySelectorAll('.xui-mg-extra').length, 0, '关闭后清除折叠格');

  // 高级分类：全局重置、恢复按钮位置、隐藏胶囊
  sr.querySelector('.xui-navitem[data-cat="advanced"]').click();
  const advSec = sr.querySelector('.xui-cat[data-cat="advanced"]');
  ok(!!advSec.querySelector('[data-action="resetAll"]'), '高级分类含全局重置');
  ok(!!advSec.querySelector('[data-action="resetGear"]'), '高级分类含恢复按钮位置');
  ok(!!advSec.querySelector('[data-action="hideGear"]'), '高级分类含隐藏胶囊按钮');
  advSec.querySelector('[data-action="hideGear"]').click();
  eq(capsule.hidden, true, '点击隐藏后胶囊不可见');
  eq((readStore() || {}).gearHidden, true, '隐藏状态写入存储（gearHidden=true）');

  // ---- 记忆展开状态：带 panelOpen=true 重新装载 ----
  function findStoreKey(w) {
    for (let i = 0; i < w.localStorage.length; i++) {
      const k = w.localStorage.key(i);
      try {
        const v = JSON.parse(w.localStorage.getItem(k));
        if (v && typeof v.fontScale === 'number') return k;
      } catch (e) { /* ignore */ }
    }
    return null;
  }
  const storeKey = findStoreKey(win);
  ok(!!storeKey, '找到设置存储键');
  if (storeKey) {
    const vc2 = new VirtualConsole();
    vc2.on('jsdomError', () => {});
    const dom2 = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
      url: 'https://x.com/home',
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      virtualConsole: vc2,
      beforeParse(w) {
        try { w.localStorage.setItem(storeKey, JSON.stringify({ fontScale: 115, panelOpen: true })); } catch (e) { /* ignore */ }
      },
    });
    let threw2 = null;
    try { dom2.window.eval(CODE); } catch (e) { threw2 = e; }
    eq(threw2 === null, true, '带 panelOpen 装载不抛错');
    const sr2 = dom2.window.document.getElementById('xui-host').shadowRoot;
    eq(!!sr2 && sr2.querySelector('.xui-panel').hidden, false, '记忆展开：重新装载后自动展开面板');
    try { dom2.window.close(); } catch (e) { /* ignore */ }
  }

  // ---- v0.2.4 视频直链解析（mock GraphQL 响应） ----
  api.resetVideoCache();
  const mockDetail = JSON.stringify({
    data: { tweetResult: { result: {
      __typename: 'Tweet',
      rest_id: '1234567890',
      legacy: { id_str: '1234567890', extended_entities: { media: [
        { media_key: '7_abc', type: 'video', video_info: { variants: [
          { bitrate: 832000, content_type: 'video/mp4', url: 'https://video.twimg.com/a/low.mp4?tag=1' },
          { bitrate: 2176000, content_type: 'video/mp4', url: 'https://video.twimg.com/a/high.mp4?tag=1' },
          { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/a/playlist.m3u8' }
        ] } }
      ] } }
    } } }
  });
  let ingThrew = null;
  try { api.ingestGraphql(mockDetail); } catch (e) { ingThrew = e; }
  eq(ingThrew, null, 'ingestGraphql 解析 mock 响应不抛错');
  const rv = api.resolveVideoFromCache('1234567890');
  ok(!!rv && rv.kind === 'mp4', '按推文 ID 解析到 mp4 直链');
  eq(rv && rv.url, 'https://video.twimg.com/a/high.mp4?tag=1', '选最高码率 mp4（2.176Mbps）');

  // 仅有 m3u8 → 返回 hls
  api.resetVideoCache();
  api.ingestGraphql(JSON.stringify({ result: { rest_id: '999', legacy: { id_str: '999', extended_entities: { media: [
    { media_key: '7_x', type: 'video', video_info: { variants: [
      { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/x/pl.m3u8' }
    ] } }
  ] } } } }));
  const hv = api.resolveVideoFromCache('999');
  ok(!!hv && hv.kind === 'hls', '仅 m3u8 时解析为 hls');
  eq(hv && hv.url, 'https://video.twimg.com/x/pl.m3u8', 'hls 取 m3u8 直链');

  // pickBestVariant 纯函数
  eq(api.pickBestVariant([]), null, 'pickBestVariant 空数组返回 null');
  const pv = api.pickBestVariant([
    { bitrate: 100, content_type: 'video/mp4', url: 'https://v/a.mp4' },
    { bitrate: 900, content_type: 'video/mp4', url: 'https://v/b.mp4' }
  ]);
  eq(pv && pv.url, 'https://v/b.mp4', 'pickBestVariant 取最高码率');

  // 非法 JSON 静默不抛
  let badThrew = null;
  try { api.ingestGraphql('not-json{'); } catch (e) { badThrew = e; }
  eq(badThrew, null, 'ingestGraphql 非法 JSON 静默不抛');

  // 未知 ID + 全局唯一视频 → 兜底采用
  api.resetVideoCache();
  api.ingestGraphql(JSON.stringify({ result: { rest_id: '555', legacy: { id_str: '555', extended_entities: { media: [
    { video_info: { variants: [ { bitrate: 500, content_type: 'video/mp4', url: 'https://v/only.mp4' } ] } }
  ] } } } }));
  const fb = api.resolveVideoFromCache('no-such-id');
  eq(fb && fb.url, 'https://v/only.mp4', '全局唯一视频直链时兜底采用');
  api.resetVideoCache();

  // ---- v0.2.4 路由往返：注入物清理 + 幂等重应用（不空白） ----
  mgCb.checked = true; // 重新开启九宫格（前一段测试关掉了）
  mgCb.dispatchEvent(new win.Event('change', { bubbles: true }));
  const rt1 = makeTweet(4);
  api.applyMediaGrid();
  ok(rt1.box.classList.contains('xui-mg'), '路由前：4 图打上九宫格类');
  rt1.art.remove(); // 模拟 React 卸载旧列表节点
  const rt2 = makeTweet(4); // 返回时间线后全新渲染的节点
  api.resetInjected();
  api.applyMediaGrid();
  ok(rt2.box.isConnected && rt2.box.classList.contains('xui-mg'), '路由后：新节点重新打上九宫格');
  eq(rt2.box.querySelectorAll('[data-testid="tweetPhoto"]').length, 4, '路由后：时间线内容非空（4 张图仍在）');

  // markWideAncestors：只加不删（v0.2.5 修正：不再按固定定位 break、不再清理“残留”）
  const rmain = win.document.createElement('main');
  rmain.setAttribute('role', 'main');
  const rmid = win.document.createElement('div');
  const rpc = win.document.createElement('div');
  rpc.setAttribute('data-testid', 'primaryColumn');
  rmid.appendChild(rpc); rmain.appendChild(rmid); win.document.body.appendChild(rmain);
  api.markWideAncestors();
  ok(rmid.classList.contains('xui-wide-host'), 'markWideAncestors 标记主列包裹层');
  eq(rmain.classList.contains('xui-wide-host'), false, '不标记 main 自身');
  // 只加不删：不影响、也不误删其它已存在的 .xui-wide-host（避免误删当前有效祖先链导致列宽失效）
  const stale = win.document.createElement('div');
  stale.className = 'xui-wide-host';
  win.document.body.appendChild(stale);
  api.markWideAncestors();
  ok(stale.classList.contains('xui-wide-host'), 'markWideAncestors 只加不删（不误删已有类）');
  ok(rmid.classList.contains('xui-wide-host'), '幂等：祖先链标记保留');

  // ---- v0.2.5 回归：拖动列宽立即生效，且路由安静期/清理后不被清回 ----
  const srW = win.document.getElementById('xui-host').shadowRoot;
  srW.querySelector('.xui-navitem[data-cat="width"]').click();
  const colRow = srW.querySelector('.xui-row[data-key="colWidth"]');
  const colRng = colRow.querySelector('input[type="range"]');
  colRng.value = '1200'; colRng.dispatchEvent(new win.Event('input', { bubbles: true }));
  ok(rmid.classList.contains('xui-wide-host'), '拖列宽后主列祖先带 .xui-wide-host（解除 clamp）');
  const cWide = parseFloat(win.document.documentElement.style.getPropertyValue('--xui-col'));
  ok(isFinite(cWide) && cWide > 0, '列宽 1200 时 --xui-col 有值');
  colRng.value = '700'; colRng.dispatchEvent(new win.Event('input', { bubbles: true }));
  const cNarrow = parseFloat(win.document.documentElement.style.getPropertyValue('--xui-col'));
  ok(isFinite(cNarrow) && cNarrow < cWide, '拖小列宽后 --xui-col 变小（立即生效）');
  // 模拟路由安静期：resetInjected + markWideAncestors 之后宽度仍生效
  api.resetInjected();
  ok(rmid.classList.contains('xui-wide-host'), 'resetInjected 不清除 .xui-wide-host（列宽不被清回）');
  api.markWideAncestors();
  const cAfter = parseFloat(win.document.documentElement.style.getPropertyValue('--xui-col'));
  ok(Math.abs(cAfter - cNarrow) < 1e-6, '路由往返重应用后 --xui-col 仍为当前值（宽度保持）');
  ok(rmid.classList.contains('xui-wide-host'), '路由往返后祖先仍带 .xui-wide-host');

  // v0.2.6：内联 !important 双保险 + 面板诊断读数
  const diagRow = srW.querySelector('[data-diag="colWidth"]');
  ok(!!diagRow, 'v0.2.6：设置面板含列宽诊断读数');
  const panelEl = srW.querySelector('.xui-panel');
  panelEl.hidden = false; // 诊断仅在面板打开且诊断行可见时测量（v0.2.7）
  srW.querySelector('.xui-navitem[data-cat="width"]').click();
  colRng.value = '1200'; colRng.dispatchEvent(new win.Event('input', { bubbles: true }));
  const diagWide = api.collectColDiag();
  ok(!!diagWide.inlineWidth && /px$/.test(diagWide.inlineWidth), 'v0.2.6：列宽写入 primaryColumn 内联 width');
  ok(isFinite(diagWide.cssVar) && diagWide.cssVar > 0, 'v0.2.6：诊断读到 --xui-col');
  const diagBox = diagRow && diagRow.querySelector('.xui-diagval');
  ok(!!diagBox && diagBox.textContent.indexOf('实际') >= 0,
    'v0.2.6：诊断行显示实际宽度');
  // v0.2.7：面板关闭时不做 DOM 测量/更新（避免每 1.5s 强制重排）
  panelEl.hidden = true;
  diagBox.textContent = 'STALE';
  colRng.value = '1210'; colRng.dispatchEvent(new win.Event('input', { bubbles: true }));
  eq(diagBox.textContent, 'STALE', 'v0.2.7：面板关闭时不更新诊断行（不做测量）');
  panelEl.hidden = false;
  colRng.value = '1200'; colRng.dispatchEvent(new win.Event('input', { bubbles: true }));
  ok(diagBox.textContent.indexOf('实际') >= 0, 'v0.2.7：面板打开后恢复刷新诊断读数');
  // 模拟 React 重写 style，applyColumnWidth 能立即压回
  rpc.style.setProperty('width', '600px', 'important');
  api.applyColumnWidth(diagWide.cssVar);
  approx(parseFloat(rpc.style.width), diagWide.cssVar, 'v0.2.6：applyColumnWidth 压回 React 重写的宽度', 0.5);

  // 两个 primaryColumn 并存（路由过渡的真实情形）：markWideAncestors 不得删掉已有主列的 wide-host
  const rdetail = win.document.createElement('main');
  rdetail.setAttribute('role', 'main');
  const rdw = win.document.createElement('div');
  const rdpc = win.document.createElement('div');
  rdpc.setAttribute('data-testid', 'primaryColumn');
  rdw.appendChild(rdpc); rdetail.appendChild(rdw);
  win.document.body.insertBefore(rdetail, rmain); // 详情主列排在前面，querySelector 优先命中它
  api.markWideAncestors();
  ok(rmid.classList.contains('xui-wide-host'), '出现第二个主列后原主列 wide-host 不被误删（旧 v0.2.4 会删）');
  ok(rdw.classList.contains('xui-wide-host'), '第二个主列包裹也被标记');

  // ===================== v0.2.7 回归 =====================
  const doc = win.document;
  // 清理前面的测试节点，避免影响后续 collectColDiag 选中的主列
  [rmain, rdetail, stale].forEach(function (n) { try { n.remove(); } catch (e) { /* ignore */ } });
  const origInnerDesc = Object.getOwnPropertyDescriptor(win, 'innerWidth');
  Object.defineProperty(win, 'innerWidth', { value: 1920, configurable: true, writable: true });
  colRng.value = '1200'; colRng.dispatchEvent(new win.Event('input', { bubbles: true }));

  function mkColTree(widthStyle) {
    const m = doc.createElement('main');
    m.setAttribute('role', 'main');
    const fixed = doc.createElement('div');
    fixed.className = 'xui-fixed';
    if (widthStyle) fixed.style.setProperty('width', widthStyle, 'important');
    const row = doc.createElement('div');
    row.className = 'xui-row';
    row.style.display = 'flex';
    const pc = doc.createElement('div');
    pc.setAttribute('data-testid', 'primaryColumn');
    const side = doc.createElement('div');
    side.setAttribute('data-testid', 'sidebarColumn');
    row.appendChild(pc); row.appendChild(side);
    fixed.appendChild(row); m.appendChild(fixed);
    doc.body.appendChild(m);
    return { main: m, fixed: fixed, row: row, pc: pc, side: side };
  }

  // (1) 多 primaryColumn 均被处理 + flex:0 0 auto + 祖先固定 width 解除
  const colA = mkColTree('990px');
  const colB = mkColTree('990px');
  api.applyColumnWidth();
  ok(colA.pc.style.width === colB.pc.style.width && /px$/.test(colA.pc.style.width), 'v0.2.7：两个 primaryColumn 都写入内联宽度');
  eq(colA.pc.style.getPropertyPriority('width'), 'important', 'v0.2.7：主列宽度内联 !important');
  eq(colA.pc.style.flex, '0 0 auto', 'v0.2.7：主列内联 flex 0 0 auto（禁止被压缩）');
  eq(colA.pc.style.getPropertyPriority('flex'), 'important', 'v0.2.7：主列 flex 内联 !important');
  eq(colB.pc.style.flex, '0 0 auto', 'v0.2.7：第二个主列同样禁止 flex 压缩');
  ok(colA.fixed.classList.contains('xui-wide-host') && colB.fixed.classList.contains('xui-wide-host'),
    'v0.2.7：两个主列的祖先都带 .xui-wide-host');
  eq(colA.fixed.style.width, 'auto', 'v0.2.7：祖先固定 width:990px 被解除为 auto');
  eq(colA.fixed.style.getPropertyPriority('width'), 'important', 'v0.2.7：祖先 width auto 为 !important');
  eq(colA.fixed.style.maxWidth, 'none', 'v0.2.7：祖先 max-width 解除为 none');
  eq(colA.fixed.style.minWidth, '0px', 'v0.2.7：祖先 min-width 置 0');
  eq(colB.fixed.style.width, 'auto', 'v0.2.7：第二个主列祖先固定 width 也解除');
  eq(colA.row.style.width, 'auto', 'v0.2.7：flex 行容器（含 sidebarColumn）width 解除为 auto');

  // (2) 大屏 header 居中留白不误扣（优先量 nav + navW 封顶）
  const hdr = doc.createElement('header');
  hdr.setAttribute('role', 'banner');
  const hdrWrap = doc.createElement('div');
  const hdrInner = doc.createElement('div');
  const nav = doc.createElement('nav');
  hdrInner.appendChild(nav); hdrWrap.appendChild(hdrInner); hdr.appendChild(hdrWrap);
  doc.body.appendChild(hdr);
  hdr.getBoundingClientRect = function () { return { width: 800 }; };
  nav.getBoundingClientRect = function () { return { width: 275 }; };
  eq(api.availableColWidth(1e9), 1920 - 275 - 24, 'v0.2.7：availableColWidth 量 nav(275) 而非 header(800) 居中留白');
  nav.getBoundingClientRect = function () { return { width: 800 }; };
  eq(api.availableColWidth(1e9), 1920 - Math.round(300 * 1.15) - 24, 'v0.2.7：navW 封顶为 300 * 字号倍率');
  nav.getBoundingClientRect = function () { return { width: 0 }; };
  hdrInner.getBoundingClientRect = function () { return { width: 0 }; };
  hdr.getBoundingClientRect = function () { return { width: 250 }; };
  eq(api.availableColWidth(1e9), 1920 - 250 - 24, 'v0.2.7：取不到 nav 时回退 header 宽度');
  hdr.remove();

  // (3) compact 与 grid 样式区分
  const styleText = doc.getElementById('xui-style').textContent;
  ok(/\.xui-mg\[data-scheme="compact"\]\{ gap:1px !important;/.test(styleText), 'v0.2.7：样式表含 compact 独立规则（gap 1px）');
  ok(!/\.xui-mg\[data-scheme="grid"\]\{[^}]*gap:1px/.test(styleText), 'v0.2.7：grid 方案不含 compact 的 1px 缝隙');
  const t3c = makeTweet(3);
  srW.querySelector('.xui-segbtn[data-val="compact"]').click();
  api.applyMediaGrid();
  eq(t3c.box.getAttribute('data-scheme'), 'compact', 'v0.2.7：选择 compact 后容器 data-scheme=compact');
  srW.querySelector('.xui-segbtn[data-val="grid"]').click();
  api.applyMediaGrid();
  eq(t3c.box.getAttribute('data-scheme'), 'grid', 'v0.2.7：切回 grid 后 data-scheme=grid');

  // (4) videoCache 上限淘汰（byTweet 300 / byKey 400）
  api.resetVideoCache();
  for (let i = 1; i <= 405; i++) {
    api.ingestGraphql(JSON.stringify({
      rest_id: String(i),
      media_key: 'k' + i,
      video_info: { variants: [{ bitrate: 100, content_type: 'video/mp4', url: 'https://v/' + i + '.mp4' }] },
    }));
  }
  const vc = api.getVideoCache();
  eq(Object.keys(vc.byTweet).length, 300, 'v0.2.7：byTweet 最多 300 条推文 ID（FIFO）');
  eq(Object.keys(vc.byKey).length, 400, 'v0.2.7：byKey 最多 400 个 media_key（FIFO）');
  eq(vc.byTweet['1'], undefined, 'v0.2.7：最早的推文 ID 已被淘汰');
  ok(!!vc.byTweet['405'], 'v0.2.7：最新推文 ID 保留');
  eq(vc.byKey['k1'], undefined, 'v0.2.7：最早的 media_key 已被淘汰');
  ok(!!vc.byKey['k405'], 'v0.2.7：最新 media_key 保留');
  api.resetVideoCache();

  // (5) onRoute 连续调用不残留旧定时器
  const created = [], cleared = [];
  const origST = win.setTimeout, origCT = win.clearTimeout;
  win.setTimeout = function (fn, ms) { const id = origST.call(win, fn, ms); created.push(id); return id; };
  win.clearTimeout = function (id) { cleared.push(id); return origCT.call(win, id); };
  try {
    api.onRoute();
    const firstIds = created.slice();
    eq(firstIds.length, 4, 'v0.2.7：onRoute 首次排 4 个定时器');
    api.onRoute();
    const secondIds = created.slice(firstIds.length);
    eq(secondIds.length, 4, 'v0.2.7：onRoute 再次调用只排新 4 个定时器');
    ok(firstIds.every(function (id) { return cleared.indexOf(id) >= 0; }), 'v0.2.7：onRoute 连续调用先清掉上一轮 4 个定时器');
    eq(api.getRouteTimerCount(), 4, 'v0.2.7：当前只保留最新一轮 4 个路由定时器');
    secondIds.forEach(function (id) { origCT.call(win, id); });
  } finally {
    win.setTimeout = origST; win.clearTimeout = origCT;
  }

  // (6) colLimiter 识别固定 width / max-width 限制；collectColDiag 选可见主列
  colA.main.remove(); colB.main.remove();
  colRng.value = '1200'; colRng.dispatchEvent(new win.Event('input', { bubbles: true }));
  const lim = mkColTree('');
  const wrapW = doc.createElement('div');
  wrapW.style.display = 'flex';
  wrapW.style.setProperty('width', '800px', 'important');
  doc.body.appendChild(wrapW);
  wrapW.appendChild(lim.main);
  const dW = api.collectColDiag();
  ok(!!dW.limiter && dW.limiter.prop === 'width' && Math.abs(dW.limiter.limitPx - 800) < 1,
    'v0.2.7：colLimiter 报出固定 width:800px 限制（属性名+像素值）', dW.limiter && JSON.stringify(dW.limiter));
  wrapW.style.removeProperty('width');
  wrapW.style.setProperty('max-width', '600px', 'important');
  wrapW.style.display = 'block';
  lim.pc.getBoundingClientRect = function () { return { width: 700 }; };
  const dMW = api.collectColDiag();
  ok(!!dMW.limiter && dMW.limiter.prop === 'max-width' && Math.abs(dMW.limiter.limitPx - 600) < 1,
    'v0.2.7：colLimiter 报出 max-width:600px 限制', dMW.limiter && JSON.stringify(dMW.limiter));
  eq(dMW.actual, 700, 'v0.2.7：collectColDiag 取到可视主列的实际宽度');
  // 不可见主列排在前面时，仍选可见的那个
  const invis = mkColTree('');
  invis.pc.getBoundingClientRect = function () { return { width: 0 }; };
  doc.body.insertBefore(invis.main, wrapW);
  lim.pc.getBoundingClientRect = function () { return { width: 900 }; };
  const dVis = api.collectColDiag();
  eq(dVis.actual, 900, 'v0.2.7：多主列并存时 collectColDiag 选可见的那个（宽度 > 0）');
  lim.pc.getBoundingClientRect = function () { return { width: 0 }; };
  const dFall = api.collectColDiag();
  eq(dFall.actual, 0, 'v0.2.7：都不可见时回落第一个主列');
  wrapW.remove();
  if (origInnerDesc) Object.defineProperty(win, 'innerWidth', origInnerDesc);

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
  process.stdout.write('\n通过 ' + passed + ' / 失败 ' + failures.length + '（断言 ' + total + '）\n');
  process.stdout.write('测试全部通过（脚本：' + SCRIPT_PATH + '）\n');
  process.exit(0);
}

try {
  main();
} catch (e) {
  process.stdout.write('测试框架异常：' + ((e && e.stack) || e) + '\n');
  process.exit(1);
}
