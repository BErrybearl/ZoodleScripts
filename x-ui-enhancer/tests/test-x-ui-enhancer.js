'use strict';
/**
 * x-ui-enhancer 0.7.3 离线测试（jsdom，零外部依赖，不联网）。
 *
 * 覆盖（不模拟完整 X 页面 DOM，只验证可纯逻辑判定的部分）：
 *   1) 元数据完整：@name/@namespace/@version/@author/@match/@run-at/@grant/@updateURL/@downloadURL/@noframes
 *   2) @version 与脚本内 `const VERSION` 一致
 *   3) 公开仓库隐私：脚本源码不含个人路径 / WorkHub 字样 / 主动网络或动态代码执行 API
 *   4) 脚本能装载、document 注入样式、body 就绪后挂载设置宿主、公开只读接口 window.__xuiEnhancer
 *   5) 默认设置对象正确（阅读/宽度/去噪/下载/高级）
 *   6) sanitize：范围钳制、布尔强制、缺省合并、分区覆盖 null/'' 处理、lastCat 白名单
 *   7) 纯逻辑换算：clampNum、computeColWidth、origImage（原图）、extFromUrl、safeName、buildName
 *   8) v0.2.8 回归：操作栏解除 425px / 暂停与恢复 / 引用推文媒体排除 /
 *      已知 id 不串号 / defaultFollowing /home / inlineVideo / hideTopBar position:static /
 *      ensureStyle 重建写入 / 三态主题 / copyButtons / chips 预设 / Alt+, 快捷键
 *   9) v0.2.9 回归：无整页/容器 zoom、叶级缩放变量、apply 变量缓存、增量观察器、
 *      onRoute 零合成 resize/不拆注入物、defaultFollowing 返主页不重置、history 异步派发
 *
 * 运行：node x-ui-enhancer/tests/test-x-ui-enhancer.js（在仓库根目录执行）
 */

const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const SCRIPT_PATH = path.resolve(__dirname, '..', 'x-ui-enhancer.user.js');
const RAW_CODE = fs.readFileSync(SCRIPT_PATH, 'utf8');
const CODE = RAW_CODE.replace(/\r\n/g, '\n');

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
  eq(readMeta(CODE, 'version'), '0.7.3', '@version 为 0.7.3');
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
  ok(grants.indexOf('GM_xmlhttpRequest') >= 0, '@grant 含 GM_xmlhttpRequest（仅截图时拉取头像/媒体）', grants.join(','));
  ok(new RegExp('^//\\s*@noframes\\s*$', 'm').test(CODE), '@noframes 已声明');

  eq(readMeta(CODE, 'updateURL'), UPDATE_URL, '@updateURL 指向 zoodle-scripts Raw 直链');
  eq(readMeta(CODE, 'downloadURL'), UPDATE_URL, '@downloadURL 指向 zoodle-scripts Raw 直链');
  eq(readMeta(CODE, 'updateURL'), readMeta(CODE, 'downloadURL'), '@updateURL 与 @downloadURL 一致');

  // 脚本内版本号与 @version 一致
  const codeVer = (CODE.match(/const\s+VERSION\s*=\s*['"]([^'"]+)['"]/) || [])[1];
  eq(codeVer, '0.7.3', '脚本内 const VERSION 为 0.7.3');
  eq(codeVer, readMeta(CODE, 'version'), '脚本内版本号与 @version 一致');
  ok(CODE.indexOf('X UI Enhancer v0.7.3') >= 0, '头部注释版本为 v0.7.3');
  ok(CODE.indexOf("diagnose('startup', e, true)") >= 0, 'v0.5.8：启动失败强制记录诊断');
  // v0.7.0 CSP / Trusted Types 静态检查：除 setSafeHtml 内外无裸 .innerHTML 赋值
  const innerHtmlAssigns = (CODE.match(/\.innerHTML\s*=/g) || []).length;
  eq(innerHtmlAssigns, 2, 'v0.7.0：仅 setSafeHtml 内部存在 2 处 .innerHTML 赋值（Trusted Types / fallback）');
  ok(CODE.indexOf("createPolicy('x-ui-enhancer'") >= 0, 'v0.7.0：Trusted Types policy 名为 x-ui-enhancer');

  // 隐私：源码不含个人绝对路径 / WorkHub 字样
  ok(CODE.indexOf('WorkHub') < 0, '源码不含 WorkHub 字样');
  ok(!/[A-Za-z]:[\\]Users[\\]/.test(CODE), '源码不含 Windows 用户目录绝对路径');
  ok(CODE.indexOf('/' + 'Users/') < 0 && CODE.indexOf('/' + 'home/') < 0, '源码不含 macOS/Linux 用户目录路径');

  // 动态代码执行 API 仍然禁用；v0.5.5 起零常驻监听：不包装任何网络 API、不挂 PerformanceObserver。
  // GM_download 属脚本管理器下载通道，不计入。
  ok(!/\bnew\s+WebSocket\b|\bWebSocket\s*\(/.test(CODE), '源码不创建 WebSocket 连接（注释提及不算）');
  ok(CODE.indexOf('eval(') < 0, '源码不含 eval(');
  ok(CODE.indexOf('new Function') < 0, '源码不含 new Function');
  // v0.5.5 反向门禁：静态源码绝对不含常驻监听与后台缓存
  const BANNED = [
    ['installNetHooks', '旧网络旁听安装函数'],
    ['installPerfSniffer', '旧资源嗅探安装函数'],
    ['__xuiHooked', '旧 hook 幂等标记'],
    ['__xuiRespHooked', '旧 Response hook 幂等标记'],
    ['XMLHttpRequest.prototype', 'XHR 原型挂钩'],
    ['Response.prototype', 'Response 原型挂钩'],
    ['new PerformanceObserver', 'PerformanceObserver 常驻实例'],
    ['perfMediaMap', '旧常驻性能媒体表'],
    ['videoCache', '旧常驻视频缓存'],
    ['pageWindow', '旧跨页全局 Hook 窗口'],
  ];
  for (const [needle, label] of BANNED) {
    ok(CODE.indexOf(needle) < 0, 'v0.5.5 反向门禁：源码不含 ' + needle + '（' + label + '）');
  }
  ok(!/\bnew\s+PerformanceObserver\b/.test(CODE), 'v0.5.5 反向门禁：源码不 new PerformanceObserver');
  ok(!/\bfetch\s*=/.test(CODE) && !/\.fetch\s*=/.test(CODE), 'v0.5.5 反向门禁：源码不给 fetch 赋值');
  ok(CODE.indexOf("performance.getEntriesByType('resource')") >= 0, 'v0.5.5：按需查询 performance resource 条目');
  ok(CODE.indexOf('function snapshotPerfMedia') >= 0 && CODE.indexOf('function scanPerfResources') >= 0,
    'v0.5.5：含按需快照 snapshotPerfMedia / scanPerfResources');
  ok(CODE.indexOf('function fiberVideoFallback') >= 0 && CODE.indexOf('function resolveMediaForBox') >= 0,
    'v0.5.5：点击时按需 Fiber / 媒体解析入口存在');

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
  ok(/main\[role="main"\]\{\s*max-width:\s*100%\s*!important/.test(CODE),
    'main 保留 100% 上限，防横向溢出');
  ok(CODE.indexOf('#layers{ zoom:') < 0, 'v0.2.9：删除 #layers 容器级 zoom（弹层天然 1:1）');
  ok(CODE.indexOf('#react-root{') < 0 || !/zoom\s*:/.test((CODE.match(/#react-root\{[^}]*\}/) || [''])[0]),
    'v0.2.9：删除 #react-root 整页 zoom');
  ok(/\[data-testid="primaryColumn"\]\{[^}]*width:min\(calc\(var\(--xui-col, 900\) \* 1px\), 100%\) !important;/.test(CODE) &&
    /\[data-testid="primaryColumn"\]\{[^}]*max-width:min\(calc\(var\(--xui-col, 900\) \* 1px\), 100%\) !important;/.test(CODE),
    'v0.2.9：primaryColumn 宽度纯 CSS min(--xui-col, 100%)');
  ok(CODE.indexOf('header[role="banner"]{ flex:1 0 calc(var(--xui-nav-w, 275px) + var(--xui-off-l, 0px)) !important; min-width:0 !important; }') >= 0 &&
    CODE.indexOf('main[role="main"]{ flex:1 1 auto !important; min-width:0 !important; box-sizing:border-box !important; }') >= 0 &&
    CODE.indexOf('main[role="main"]{ flex-basis:calc(var(--xui-col, 900) * 1px + var(--xui-sb-w, 350px) + var(--xui-off-r, 0px)) !important; }') >= 0,
    'v0.6.1：三栏默认 header/main flex-basis 对称（引用 --xui-sb-w 与 --xui-off-l/--xui-off-r）');
  ok(CODE.indexOf('html.xui-hide-trends:not(.xui-route-search) header[role="banner"],\nhtml.xui-no-sidebar header[role="banner"]{ flex:0 0 var(--xui-nav-w, 275px) !important; width:var(--xui-nav-w, 275px) !important; }') >= 0 &&
    CODE.indexOf('padding-left:var(--xui-pad-l, 0px) !important;') >= 0 &&
    CODE.indexOf('padding-right:var(--xui-pad-r, clamp(0px, calc(var(--xui-vw, 100vw) - var(--xui-nav-w, 275px) - var(--xui-col, 900) * 1px), var(--xui-nav-w, 275px))) !important;') >= 0,
    'v0.6.1：隐藏右栏/无侧栏模式固定导航并写 --xui-pad-l / --xui-pad-r 补偿');
  ok(CODE.indexOf('var(--xui-col, 900px)') < 0 &&
    CODE.indexOf('html.xui-hide-trends:not(.xui-route-search) [data-testid="sidebarColumn"],\nhtml.xui-no-sidebar [data-testid="sidebarColumn"],\nhtml.xui-hide-trends:not(.xui-route-search) .xui-sidebar-host,\nhtml.xui-no-sidebar .xui-sidebar-host{ display:none !important; }') >= 0 &&
    CODE.indexOf('html.xui-hide-trends:not(.xui-route-search) [data-testid="primaryColumn"],\nhtml.xui-no-sidebar [data-testid="primaryColumn"]{ margin-left:auto !important; margin-right:auto !important; }') >= 0,
    'v0.5.12：--xui-col 为无单位数字，居中只对水平 margin 使用 auto');
  ok(/\[data-testid="primaryColumn"\] \[data-testid="tweetText"\][^{]*\{[^}]*zoom:var\(--xui-fs-main, 1\) !important;/.test(CODE),
    'v0.2.9：主列内容叶级缩放 --xui-fs-main');
  ok(CODE.indexOf('[data-testid="sidebarColumn"] [dir="auto"]:not([dir="auto"] [dir="auto"]){ zoom:var(--xui-fs-sidebar, 1) !important; }') >= 0,
    'v0.3.0：右侧栏内容叶级缩放并防 [dir=auto] 嵌套叠乘');
  ok(CODE.indexOf('[role="dialog"] [data-testid="tweetText"]:not([data-testid="primaryColumn"] *, [data-testid="tweetText"] *, [dir="auto"] [dir="auto"])') >= 0 &&
    CODE.indexOf('zoom:var(--xui-fs-modal, 1) !important; }') >= 0,
    'v0.5.0：弹窗内容叶级缩放排除 primaryColumn 与嵌套 tweetText 子树');
  ok(CODE.indexOf('html.xui-ov-main [data-testid="primaryColumn"]{ zoom') < 0 &&
    CODE.indexOf('html.xui-ov-sidebar [data-testid="sidebarColumn"]{ zoom') < 0,
    'v0.2.9：删除分区块容器级 zoom 规则');
  ok(CODE.indexOf('.xui-mg') >= 0 && CODE.indexOf('data-scheme') >= 0, '含多图九宫格样式');
  ok(CODE.indexOf('xui-mg-more') >= 0, '含超 9 张「+N」展开');
  ok(CODE.indexOf('background:#000 !important') < 0, 'v0.2.6：九宫格容器不再使用黑底');
  ok(/\.xui-mg \[data-testid="tweetPhoto"\] img, \.xui-mg \[data-testid="tweetPhoto"\] video\{[^}]*object-fit:cover !important;/.test(CODE), 'v0.5.2：九宫格媒体统一 cover 铺满（无 letterbox）');
  ok(/\.xui-mg\{[^}]*overflow:hidden !important; transform:none !important;/.test(CODE) &&
    CODE.indexOf('.xui-mg-nav{ display:none !important; }') >= 0 &&
    /\.xui-mg-host\{[^}]*overflow:hidden !important; transform:none !important;/.test(CODE),
    'v0.5.3：九宫格与轮播宿主中和横向滚动/偏移，.xui-mg-nav 隐藏');
  ok(/\.xui-mg-cell\{[^}]*max-width:100% !important;[^}]*border:none !important;[^}]*transform:none !important;/.test(CODE),
    'v0.5.3：.xui-mg-cell 去边框、宽度封顶并清除位移');
  ok(CODE.indexOf('.xui-mg [data-testid="videoPlayer"], .xui-mg [data-testid="videoComponent"]{ width:100% !important; height:100% !important; min-width:0 !important;') >= 0 &&
    CODE.indexOf('.xui-mg [data-testid="videoPlayer"] div[style*="padding-bottom"], .xui-mg [data-testid="videoComponent"] div[style*="padding-bottom"]{ padding-bottom:0 !important; height:0 !important; min-height:0 !important; }') >= 0 &&
    CODE.indexOf('.xui-mg [data-testid="videoPlayer"] video, .xui-mg [data-testid="videoComponent"] video{ width:100% !important; height:100% !important; max-height:none !important; object-fit:cover !important; }') >= 0 &&
    CODE.indexOf('.xui-video-floor [data-testid="primaryColumn"] article .xui-mg [data-testid="videoComponent"]:not(:fullscreen){ min-width:0 !important; }') >= 0,
    'v0.5.3：GIF 视频盒铺满九宫格、清零比例占位、video cover 且覆盖 340px min-width');
  ok(CODE.indexOf('function isGifBox(box)') >= 0 && CODE.indexOf('function isGridNav(ch)') >= 0 &&
    CODE.indexOf('const ownGridMedia =') >= 0, 'v0.5.3：GIF 识别 / 九宫格媒体筛选 / 轮播箭头识别存在');
  ok(CODE.indexOf('applyColumnWidth') >= 0 && CODE.indexOf("setProperty('width', value, 'important')") < 0,
    'v0.2.9：applyColumnWidth 不再写主列内联样式（纯 CSS !important）');
  ok(CODE.indexOf('data-diag="colWidth"') >= 0 || CODE.indexOf("kind: 'diag'") >= 0, 'v0.2.6：设置面板含列宽诊断读数');
  ok(CODE.indexOf('已自动保存 · 即时生效') >= 0, '底栏含「已自动保存 · 即时生效」提示');

  // v0.2.4 结构特征（视频直链 / 路由往返修复）
  ok(CODE.indexOf('pickBestVariant') >= 0, '含视频 variant 择优 pickBestVariant');
  ok(CODE.indexOf('ownVideoBoxes') >= 0, '含本体视频框识别 ownVideoBoxes');
  ok(CODE.indexOf('triggerDownload') >= 0, '含 GM_download -> GM_xmlhttpRequest(blob) 下载降级');
  ok(/m3u8/i.test(CODE), '含 m3u8（HLS 直链兜底）');
  ok(CODE.indexOf('showHlsInfo') >= 0, '含 HLS m3u8 直链提示 showHlsInfo');
  ok(CODE.indexOf('videoDownload') >= 0, '含流式视频直链下载开关 videoDownload');
  ok(CODE.indexOf('function resetInjected') >= 0, '保留 resetInjected 供暂停/显式测试调用');
  ok(CODE.indexOf('isSettling') < 0, 'v0.2.9：删除路由安静期 isSettling');
  ok(CODE.indexOf('nudgeResize') < 0, 'v0.2.9：删除 nudgeResize（零合成 resize）');
  ok(CODE.indexOf("dispatchEvent(new Event('resize'))") < 0, 'v0.2.9：源码不含任何合成 resize 事件派发');

  // v0.2.7 结构特征（真机列宽彻底修复 + 性能/稳定性/交互优化）
  ok(/flex:\s*0 0 auto !important;/.test(CODE), 'v0.2.7：主列 CSS 禁止 flex 压缩（flex: 0 0 auto）');
  ok(CODE.indexOf("setProperty('flex', '0 0 auto', 'important')") < 0 && CODE.indexOf('setProperty(\'width\', value') < 0,
    'v0.2.9：删除主列/祖先内联 style 写回（原 v0.2.7 双保险已由纯 CSS 承担）');
  ok(CODE.indexOf('.xui-wide-host{ max-width:none !important; min-width:0 !important; width:auto !important; }') >= 0,
    'v0.2.7：.xui-wide-host 解除固定像素 width 钳制');
  ok(CODE.indexOf('[data-testid="primaryColumn"] > div > div{ max-width:none !important; }') >= 0,
    'v0.2.7：主列内部直系包裹层解除 max-width');
  const pcsAll = (CODE.match(/querySelectorAll\('\[data-testid="primaryColumn"\]'\)/g) || []).length;
  ok(pcsAll >= 2, 'v0.2.9：保留多 primaryColumn 遍历（markWideAncestors/诊断）', '实际 ' + pcsAll);
  ok(CODE.indexOf('Math.round(300 * gs)') >= 0, 'v0.2.7：availableColWidth 对 navW 封顶（300 * 字号倍率）');
  ok(CODE.indexOf("hdr.querySelector('nav')") >= 0, 'v0.2.7：availableColWidth 优先量 header 内 nav 宽度');
  ok(CODE.indexOf('function scheduleColSync') < 0 && CODE.indexOf('var colObserver') < 0,
    'v0.2.9：删除 colObserver 与 scheduleColSync 写回循环');
  ok(CODE.indexOf("setVarCached(st, '--xui-col'") >= 0 || CODE.indexOf("setVarCached(root.style, '--xui-col'") >= 0,
    'v0.2.9：--xui-col 经 lastVars 缓存写入');
  ok(CODE.indexOf('routeTimers') < 0 && CODE.indexOf('[120, 350, 700, 1200]') < 0,
    'v0.2.9：删除 onRoute 四次定时 apply 链');
  ok(/\.xui-mg\[data-scheme="compact"\]\{ gap:1px !important; border-radius:12px !important; aspect-ratio:16\/9 !important; \}/.test(CODE),
    'v0.2.7：compact 方案更紧凑（gap 1px / 16:9 / 圆角 12px）');
  ok(CODE.indexOf("{ v: 'grid', label: '九宫格' }") >= 0 && CODE.indexOf("{ v: 'compact', label: '紧凑封面' }") >= 0 &&
    CODE.indexOf("[data-scheme=\"compact\"]{ gap:1px !important;") >= 0,
    'v0.5.2：mediaScheme 三档与 compact/grid 样式区分保留');
  ok(CODE.indexOf('隐藏后主列可用宽度更大') >= 0, 'v0.2.7：hideTrends 描述补充可用宽度说明');
  ok(/if \(sp\.childElementCount \|\|/.test(CODE), 'v0.2.7：isPromoted 只匹配叶子 span');
  ok(CODE.indexOf('if (!el.panel || el.panel.hidden) return;') >= 0, 'v0.2.7：updateColDiag 面板关闭时跳过测量');
  ok(CODE.indexOf('function parseM3u8') >= 0 && CODE.indexOf('function pickMasterVariant') >= 0 &&
    CODE.indexOf('function downloadHlsMuxed') >= 0 && CODE.indexOf('downloadHlsVideoOnly') >= 0 &&
    CODE.indexOf('function startHlsDownload') >= 0 && CODE.indexOf('function showHlsInfo') >= 0,
    'v0.5.5：纯 JS HLS 解析与分片下载器、HLS 复制框保留');

  // v0.2.8 结构特征（多模型审查 + 真机反馈修复）
  ok(CODE.indexOf('article[data-testid="tweet"] .xui-act-group { max-width:none !important; width:100% !important; }') >= 0 &&
    CODE.indexOf(':has(') < 0,
    'v0.5.0：推文操作栏 425px 解除改用 .xui-act-group，CSS 零 :has(');
  ok(CODE.indexOf('[data-testid="primaryColumn"] [data-testid="TopBarContainer"]{ max-width:none !important;') >= 0,
    'v0.2.8：TopBarContainer 解除 max-width');
  ok(CODE.indexOf('[data-testid="primaryColumn"] [data-testid="card.wrapper"]{ max-width:none !important; }') >= 0,
    'v0.2.8：card.wrapper 解除 max-width');
  ok(!/(^|\n)\[data-testid="tweetPhoto"\] img\{[^}]*max-height:/.test(CODE) &&
    /\[data-testid="tweetPhoto"\] img\{\s*max-width:100% !important;/.test(CODE),
    'v0.2.9：删除 tweetPhoto img 的 max-height:75vh（防白块），仅限宽（v0.5.6 .xui-vhost 舞台内除外）');
  ok(!/\[data-testid="(?:tweetPhoto|videoPlayer|videoComponent)"\][^{}]*\{[^}]*position:\s*relative\s*!important/.test(CODE) &&
    CODE.indexOf('.xui-dl-anchor') < 0 && CODE.indexOf(':where(') < 0,
    'v0.5.0：零侵入媒体 DOM（无 position:relative 强制、无 :where、无 .xui-dl-anchor）');
  ok(CODE.indexOf('max-height:75vh') < 0 &&
    /\[data-testid="videoPlayer"\] video, \[data-testid="videoComponent"\] video\{[^}]*max-height:none !important;/.test(CODE) &&
    CODE.indexOf(':fullscreen video, :-webkit-full-screen video, video:fullscreen, video:-webkit-full-screen, :fullscreen [data-testid="videoPlayer"] video') >= 0 &&
    CODE.indexOf(':fullscreen [data-testid="videoPlayer"], :-webkit-full-screen [data-testid="videoPlayer"], :fullscreen [data-testid="videoComponent"], :-webkit-full-screen [data-testid="videoComponent"]') >= 0,
    'v0.5.0：视频默认无 75vh 限高，全屏规则覆盖外壳与 <video>');
  ok(CODE.indexOf('function onMediaPointerOver') >= 0 &&
    CODE.indexOf("document.addEventListener('pointerover', onMediaPointerOver, { passive: true, capture: true })") >= 0 &&
    CODE.indexOf('btn.hidden = true') >= 0 && CODE.indexOf('FLOAT_BTN_W = 36') >= 0,
    'v0.5.2：单一浮动下载按钮 .xui-float-dl（悬停显示 / 默认隐藏 / 定宽 36）');
  ok(CODE.indexOf('height: auto !important; object-fit: contain !important;') < 0, 'v0.2.8：删除全局强制 contain');
  ok(CODE.indexOf('main[role="main"]{ justify-content:center') < 0 &&
    CODE.indexOf('html.xui-no-sidebar [data-testid="primaryColumn"]{ margin-left:auto !important; margin-right:auto !important; }') >= 0,
    'v0.5.12：主列用 margin:auto 水平居中，不对 main 写 justify-content');
  ok(CODE.indexOf('html.xui-hide-topbar [data-testid="TopBarContainer"]{ position:static !important; }') >= 0,
    'v0.2.8：hideTopBar 改为 position:static（保留导航）');
  ok(CODE.indexOf('html.xui-hide-grok a[href="/i/grok"], html.xui-hide-grok a[href^="/i/grok"], html.xui-hide-grok [data-testid="grok"]') >= 0,
    'v0.3.0：Grok 隐藏补全 href^=/i/grok 与 data-testid=grok');
  ok(CODE.indexOf('a[href*="/grok"]{ display: none') < 0, 'v0.2.8：删除过宽的 href*=grok 选择器');
  ok(CODE.indexOf('restoreExternalTitles') < 0 && CODE.indexOf('xui-restore-titles') < 0 &&
    CODE.indexOf('显示卡片链接地址') < 0,
    'v0.3.0：删除脆弱无信息量的 restoreExternalTitles 开关及对应 CSS');
  ok(CODE.indexOf('.xui-root{') >= 0 && CODE.indexOf('--u:calc(1px * var(--xui-ui-gs, 1));') >= 0,
    'v0.2.8：Shadow DOM 缩放令牌 --u');
  ok(CODE.indexOf('height:calc(38 * var(--u))') >= 0 && CODE.indexOf('font-size:calc(13.5 * var(--u))') >= 0,
    'v0.2.8：胶囊尺寸全部走 --u 等比');
  ok(CODE.indexOf('width:calc(40 * var(--u))') >= 0 && CODE.indexOf('width:calc(18 * var(--u))') >= 0,
    'v0.2.8：开关宽/高/旋钮等比');
  ok(CODE.indexOf('width:calc(30 * var(--u))') >= 0, 'v0.2.8：关闭按钮 30u 正圆');
  ok(CODE.indexOf('font:calc(11 * var(--u))/1.5') >= 0, 'v0.2.8：诊断读数 11u');
  ok(CODE.indexOf('font-size:calc(12.5 * var(--u))') >= 0 && CODE.indexOf("t.setAttribute('role', 'status')") >= 0,
    'v0.2.8：toast 12.5u + role=status');
  ok(CODE.indexOf('.xui-float-dl{ position:fixed; z-index:4; width:calc(36 * var(--u)); height:calc(36 * var(--u));') >= 0 &&
    CODE.indexOf('.xui-float-dl[hidden]{ display:none; }') >= 0 &&
    CODE.indexOf('<button class="xui-float-dl"') >= 0,
    'v0.5.0：浮动下载按钮随 --u 缩放、默认 hidden');
  ok(CODE.indexOf('backdrop-filter:blur(8px)') >= 0 && CODE.indexOf('inset 0 0 0 1px rgba(255,255,255,.18)') >= 0,
    'v0.5.0：浮动下载按钮亮暗图通吃对比度');
  ok(CODE.indexOf('.xui-dl-btn') < 0 && CODE.indexOf('addDownloadButtonToBox') < 0 &&
    CODE.indexOf('box.appendChild(makeOwnButton') < 0,
    'v0.5.0：不再向 tweetPhoto/videoPlayer 媒体盒注入 .xui-dl-btn');
  ok(CODE.indexOf('.xui-float-dl[data-state="done"]{ background:#00ba7c; }') >= 0 &&
    CODE.indexOf('.xui-float-dl[data-state="fail"]{ background:#f4212e; }') >= 0 &&
    CODE.indexOf('.xui-float-dl[data-state="busy"]') >= 0,
    'v0.5.0：浮动下载按钮三态反馈配色');
  ok(CODE.indexOf("onload: () => report('done')") >= 0 && CODE.indexOf("onerror: fail") >= 0 && CODE.indexOf("report('busy')") >= 0,
    'v0.2.8：triggerDownload 接 onload/onerror 驱动三态');
  ok(/\.xui-dl-all,\s*\.xui-copy-btn,\s*\.xui-shot-btn\{[^}]*display:inline-flex; align-items:center; justify-content:center; align-self:center !important; vertical-align:middle;/.test(CODE) &&
    CODE.indexOf('color:rgb(83, 100, 113) !important;') >= 0,
    'v0.3.0：「全部下载」垂直居中与统一配色');
  ok(/\.xui-dl-all,\s*\.xui-copy-btn,\s*\.xui-shot-btn\{[^}]*align-self:center !important; vertical-align:middle;/.test(CODE) &&
    /\.xui-dl-all:hover,\s*\.xui-copy-btn:hover,\s*\.xui-shot-btn:hover\{[^}]*color:#1d9bf0 !important;/.test(CODE),
    'v0.3.0：三个操作栏按钮均 align-self:center + hover #1d9bf0');
  ok(/fill="none" stroke="currentColor" stroke-width="1\.8" stroke-linecap="round" stroke-linejoin="round"/.test(CODE),
    'v0.3.0：操作栏图标改为线性描边 SVG（1.8px round cap/join）');
  ok(CODE.indexOf('border:1px solid currentColor') < 0, 'v0.2.8：删除粗椭圆实线描边');
  ok(CODE.indexOf('.xui-copy-btn, .xui-shot-btn{') >= 0 && CODE.indexOf('copyButtons: false') >= 0, 'v0.2.8：含 copyButtons 开关与样式');
  ok(CODE.indexOf('const ownMediaBoxes =') >= 0 && CODE.indexOf('ownPhotos =') >= 0,
    'v0.2.8：公共媒体过滤 ownMediaBoxes/ownPhotos');
  ok(CODE.indexOf('function inQuotedOrCard(b, art)') >= 0 &&
    CODE.indexOf('if (excludeQuote && b !== node && inQuotedOrCard(b, node)) continue;') >= 0,
    'v0.5.3：排除引用推文与外链卡片媒体（inQuotedOrCard：仅 article 内排除，纯媒体轮播 slide 放行）');
  ok(CODE.indexOf('const outer = b.parentElement && b.parentElement.closest ? b.parentElement.closest(MEDIA_SEL) : null;') >= 0 &&
    CODE.indexOf('if (!(outer && node.contains && node.contains(outer))) out.push(b);') >= 0,
    'v0.3.0：ownMediaIn 去除媒体框嵌套重复');
  ok(CODE.indexOf("art.querySelector('[data-testid=\"reply\"]')") >= 0, 'v0.2.8：优先用 reply 所在 group 定位操作栏');
  ok(CODE.indexOf('const mediaNumFromUrl =') >= 0 && CODE.indexOf('ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb') >= 0,
    'v0.2.8：视频 poster 媒体 ID 匹配');
  ok(CODE.indexOf('if (!settings.videoDownload || settings.paused) return null;') >= 0,
    'v0.5.5：视频解析受 videoDownload 开关与暂停态约束');
  ok(CODE.indexOf('if (mediaId !== want) return;') >= 0, 'v0.5.5：Fiber 候选严格按 mediaId 过滤防串号');
  ok(CODE.indexOf('if (!singleVideo) return null;') >= 0, 'v0.5.5：多视频且无 mediaId 时不猜');
  ok(CODE.indexOf("settings.inlineVideo") >= 0 && CODE.indexOf('video.paused') < 0 &&
    /vv\.paused/.test(CODE), 'v0.2.8：inlineVideo 真实实现（原地播放/暂停）');
  ok(CODE.indexOf('/^\\/(home)?\\/?$/.test(location.pathname') >= 0, 'v0.2.8：defaultFollowing 支持 /home');
  ok(CODE.indexOf('sp.closest(\'a[href], [data-testid="tweetText"], [id$="-text"]\')') >= 0 &&
    CODE.indexOf('sp.closest(\'[data-testid="tweetText"], [id$="-text"]\')') >= 0 &&
    CODE.indexOf('^(ad|promoted|sponsored)$') >= 0,
    'v0.3.0：isPromoted 排除 tweetText 并补全裸 Ad/Promoted/Sponsored');
  ok(CODE.indexOf('data-xui-promoted="1"') >= 0 && /article\[data-xui-promoted="1"\]\{ display:none !important; \}/.test(CODE) &&
    CODE.indexOf('data-xui-has-video') >= 0 &&
    CODE.indexOf('article.xui-promoted') < 0 && CODE.indexOf("art.classList.add('xui-promoted')") < 0,
    'v0.3.0：推广标记改用 data-xui-promoted / data-xui-has-video 属性');
  ok(CODE.indexOf('clearGridOn(container);') >= 0 && CODE.indexOf('hadGrid.delete(art)') >= 0,
    'v0.5.2：宫格早退路径先清旧标记与 hadGrid');
  ok(CODE.indexOf('.xui-mg[data-expanded="1"]{ aspect-ratio:auto !important; max-height:none !important; grid-auto-rows:auto !important; }') >= 0,
    'v0.5.2：展开后不再压成扁条');
  ok(CODE.indexOf('xui-mg-other') < 0 &&
    CODE.indexOf('for (const scope of [container].concat(Array.from(cols)))') >= 0 &&
    CODE.indexOf('isGridNav(ch)') >= 0 &&
    CODE.indexOf('cells.length !== n') >= 0,
    'v0.5.3：取消 .xui-mg-other；嵌套结构与单图单元校验，仅放行纯图标翻页箭头，含文字杂项仍直接降级回原生');
  ok(CODE.indexOf('if (!group)') >= 0 && CODE.indexOf('if (hadGrid.has(art)) for (const c of art.querySelectorAll(\'.xui-mg\')) if (c !== container) clearGridOn(c);') >= 0 &&
    CODE.indexOf("for (const c of art.querySelectorAll('.xui-mg')) clearGridOn(c);") < 0,
    'v0.5.2：无分组/hadGrid 时主动清理残留 .xui-mg（保留当前容器）');
  ok(CODE.indexOf("container.querySelector('[data-testid=\"videoPlayer\"], [data-testid=\"videoComponent\"], video')") >= 0,
    'v0.3.0：图文混排排除 videoPlayer/videoComponent/video');
  ok(CODE.indexOf('.xui-mg[data-expanded="1"] .xui-mg-cell{ aspect-ratio:1/1 !important; height:auto !important; }') >= 0 &&
    CODE.indexOf('.xui-mg[data-expanded="1"] [data-testid="tweetPhoto"]{ aspect-ratio:auto !important; height:100% !important; }') >= 0 &&
    CODE.indexOf('div[style*="background-image"]{ background-size:cover !important; background-position:center !important; }') >= 0,
    'v0.5.2：九宫格展开比例盒与背景图 cover 规则');
  ok(/extrasOk = n > 9 \? extrasHas === n - 9 : extrasHas === 0/.test(CODE) && CODE.indexOf('moreOk') >= 0,
    'v0.3.0：九宫格签名早退校验折叠格数量与 +N 存在性');
  ok(CODE.indexOf('lastCss = null;') >= 0, 'v0.2.8：ensureStyle 重建时重置 lastCss');
  ok(CODE.indexOf('if (hostEl && hostEl.isConnected && el.panel && wrap && wrap.isConnected) return;') >= 0 &&
    CODE.indexOf('if (wrap && !el.mounted) mountUi();') >= 0,
    'v0.2.8：ensureHost 补挂 mountUi');
  ok(CODE.indexOf('if (el.boundWrap !== wrap) { wrap.addEventListener(\'click\', onWrapClick);') >= 0 &&
    CODE.indexOf("wrap.addEventListener('input', onWrapInput)") >= 0 && CODE.indexOf("wrap.addEventListener('change', onWrapChange)") >= 0,
    'v0.2.8：mountUi 防重复绑监听（单事件委托）');
  ok(CODE.indexOf('unsafeWindow.history') >= 0 && CODE.indexOf("let lastUrl = '';") >= 0 &&
    CODE.indexOf('const currentUrl =') >= 0,
    'v0.5.1：patchHistory 记录 lastUrl(pathname+search+hash) 且优先 unsafeWindow.history');
  ok(CODE.indexOf('queueMicrotask') >= 0 && CODE.indexOf('arguments[2]') >= 0 &&
    CODE.indexOf('cur !== lastUrl') >= 0 &&
    CODE.indexOf("window.dispatchEvent(new Event('xui:locationchange'))") >= 0,
    'v0.5.1：patchHistory 同时检查 arguments[2] 与微任务后 currentUrl 变化后派发 xui:locationchange');
  ok(CODE.indexOf("if (changed) window.dispatchEvent") < 0, 'v0.2.9：不在 history 调用栈同步派发');
  ok(CODE.indexOf('if (hlsBox) { hlsBox.remove(); hlsBox = null; }') >= 0, 'v0.2.8：resetInjected 关闭旧 hlsBox');
  ok(CODE.indexOf('function previewApply') >= 0 && CODE.indexOf('function scheduleSave') >= 0,
    'v0.2.8：previewApply + 300ms 去抖保存');
  ok(CODE.indexOf("window.addEventListener('beforeunload', flushSave)") >= 0, 'v0.2.8：beforeunload 兜底保存');
  ok(CODE.indexOf('function throttleColDiag') >= 0 && CODE.indexOf('120 - (Date.now() - lastDiagAt)') >= 0,
    'v0.2.8：诊断 120ms 节流');
  ok(CODE.indexOf('function onWrapInput') >= 0 &&
    /t\.classList\.contains\('xui-range'\)[^}]*previewApply\(\)/.test(CODE) &&
    CODE.indexOf('function onWrapChange') >= 0 &&
    /t\.classList\.contains\('xui-range'\)[^}]*persistApply\(f\.key\)/.test(CODE) &&
    CODE.indexOf('const CSS_ONLY_KEYS =') >= 0,
    'v0.5.0：range input 走预览、change 走 persistApply(key)（CSS-only 快路径）');
  ok(CODE.indexOf("document.getElementById('react-root')") >= 0 && CODE.indexOf("document.getElementById('layers')") >= 0,
    'v0.3.0：setupDomObserver 同时观察 #react-root 与 #layers');
  ok(CODE.indexOf('takeRecords()') >= 0, 'v0.3.0：disconnect 前 takeRecords()');
  ok(CODE.indexOf('function scheduleTick') < 0 &&
    /if \(document\.hidden \|\| scanning\) \{ if \(document\.hidden\) hiddenDirty = true; return; \}/.test(CODE),
    'v0.5.9：删除 250ms 全页重扫，保留 scanning 守卫并在后台 tick 记 hiddenDirty');
  ok(CODE.indexOf('isOwnInjectedNode') >= 0 && CODE.indexOf('pendingAdded') >= 0 &&
    CODE.indexOf('flushAddedNodes') >= 0, 'v0.2.9：MutationObserver 改为增量队列（跳过自身注入节点）');
  ok(CODE.indexOf('data-xui-mg-sig') >= 0, 'v0.2.9：九宫格容器带 data-xui-mg-sig 幂等签名');
  ok(CODE.indexOf('getComputedStyle(box).position') < 0 && CODE.indexOf('box.__xuiAnchorChecked') < 0 &&
    CODE.indexOf('box.style.position') < 0 &&
    CODE.indexOf('function mediaHitFromTarget') >= 0 && CODE.indexOf('function onMediaPointerOver') >= 0,
    'v0.5.0：浮动按钮只读媒体盒几何，不检查/写入媒体 position');
  ok(CODE.indexOf('lastVars') >= 0 && CODE.indexOf('function setVarCached') >= 0 &&
    CODE.indexOf('function toggleClassCached') >= 0, 'v0.2.9：apply 变量/类写入带缓存去重');
  ok(CODE.indexOf('wideMarked') < 0 && (CODE.indexOf("node.id === 'react-root' || node.id === 'layers'") >= 0),
    'v0.3.0：markWideAncestors 去掉 WeakSet 提前跳过，终止条件含 #react-root/#layers');
  ok(CODE.indexOf('function measureNavWidth') >= 0 && CODE.indexOf('navWidthCache') >= 0 &&
    CODE.indexOf('navWidthMeasured') >= 0 && CODE.indexOf('if (navW > 0) navWidthMeasured = true;') >= 0,
    'v0.3.0：measureNavWidth 仅 navW > 0 才置已测，tick 开头重测');
  ok(CODE.indexOf('function hasVisibleSidebar') >= 0 && CODE.indexOf('function measureSidebarWidth') >= 0 &&
    CODE.indexOf('function layoutPadRight') >= 0,
    'v0.5.12：含 hasVisibleSidebar / measureSidebarWidth / layoutPadRight 纯辅助函数');
  ok(CODE.indexOf("setVarCached(root.style, '--xui-nav-w'") >= 0 &&
    CODE.indexOf("setVarCached(root.style, '--xui-vw'") >= 0 &&
    CODE.indexOf("toggleClassCached(root, 'xui-no-sidebar'") >= 0 &&
    CODE.indexOf("if (hasPc && sc && root.classList.contains('xui-no-sidebar')) toggleClassCached(root, 'xui-no-sidebar', false);") >= 0,
    'v0.6.0：--xui-nav-w / --xui-vw / xui-no-sidebar 已接入并受主列挂载守卫（零冗余删类回流）');
  ok(CODE.indexOf('main[role="main"]{ justify-content:center') < 0 &&
    CODE.indexOf('html.xui-hide-trends .xui-wide-host{ flex-grow:1; }') < 0 &&
    CODE.indexOf("setProperty('width', value, 'important')") < 0 &&
    CODE.indexOf("setProperty('flex', '0 0 auto', 'important')") < 0,
    'v0.5.12 红线：不依赖 main justify-content，不写主列/祖先内联 layout style');
  ok(CODE.indexOf('document.documentElement.clientWidth') >= 0 && CODE.indexOf('document.documentElement.clientHeight') >= 0,
    'v0.3.0：视口宽高优先 documentElement.clientWidth/clientHeight');
  ok(CODE.indexOf('if (!hostEl || !hostEl.isConnected || queueOverflowed)') >= 0,
    'v0.3.0：visibilitychange 回前台按需补跑 tick()');
  ok(CODE.indexOf('routeDirty') >= 0 && CODE.indexOf('if (routeDirty) { routeDirty = false; onRoute(); }') >= 0 &&
    CODE.indexOf('lastRouteAt') < 0,
    'v0.3.0：onRoute 改为 routePending + routeDirty 尾部合并，不再 80ms 丢弃');
  ok(CODE.indexOf('function flushAddedNodes') >= 0 && CODE.indexOf('requestAnimationFrame') >= 0,
    'v0.2.9：增量队列 rAF 合并批量处理');
  ok(CODE.indexOf('lastTheme') >= 0 && CODE.indexOf('if (lastTheme === t') >= 0,
    'v0.2.9：refreshTheme 主题缓存去重');
  ok((CODE.match(/didDefaultFollowing = false;/g) || []).length === 1 &&
    CODE.indexOf('let didDefaultFollowing = false;') >= 0,
    'v0.2.9：onRoute 不再重置 didDefaultFollowing（仅初始化声明一次）');
  ok(CODE.indexOf('var settleUntil') < 0 && CODE.indexOf('isSettling') < 0,
    'v0.2.9：删除路由安静期与重置注入链');
  ok(/if \(document\.hidden \|\| scanning\) \{ if \(document\.hidden\) hiddenDirty = true; return; \}/.test(CODE) &&
    CODE.indexOf('setInterval(') < 0,
    'v0.5.9：后台不工作（记 hiddenDirty）且删除 setInterval 轮询');
  ok(CODE.indexOf("document.addEventListener('visibilitychange'") >= 0 &&
    !/visibilitychange[\s\S]{0,220}scanDynamic\(\)/.test(CODE),
    'v0.2.9：回到前台不再跑全量 scanDynamic()');
  ok(/c\.lum < 12 \? 'lights' : \(c\.lum < 128 \? 'dim' : 'light'\)/.test(CODE),
    'v0.2.8：三态主题 light/dim/lights');
  ok(CODE.indexOf('--bg:#15202b') >= 0 && CODE.indexOf('--bg:#000000') >= 0 && CODE.indexOf('data-theme="dark"') >= 0,
    'v0.2.8：UI_CSS 补 dim / lights 两套 token（保留 dark 兼容）');
  ok(CODE.indexOf('const rectsOverlap =') >= 0 && CODE.indexOf('!r || !r.width || !rectsOverlap({ left: c.left') >= 0,
    'v0.2.8：面板避让胶囊');
  ok(CODE.indexOf("const t = (e.composedPath && e.composedPath()[0]) || e.target;") >= 0,
    'v0.3.0：onKeyDown 用 composedPath 兼容 Shadow DOM 输入框');
  ok(CODE.indexOf('if (t === el.search)') >= 0, 'v0.3.0：搜索框内 Esc 清空搜索不关面板');
  ok(CODE.indexOf('if (p > cur)') >= 0 && CODE.indexOf('if (COL_PRESETS[i] < cur)') >= 0,
    'v0.3.0：cycleColPreset 按方向严格大于/小于当前值取档');
  ok(CODE.indexOf('const GEAR_MARGIN = 16;') >= 0 && CODE.indexOf('bounds: gearBounds()') >= 0 &&
    CODE.indexOf('suppressGearTimer = setTimeout') >= 0,
    'v0.3.0：胶囊 GEAR_MARGIN=16、pointerdown 缓存 gearBounds、suppressGearClick 300ms 超时');
  ok(CODE.indexOf("str.indexOf('video_info') >= 0") >= 0,
    'v0.5.5：unified_card 字符串 JSON 解析前预筛 video_info');
  ok(CODE.indexOf("entries = performance.getEntriesByType('resource') || [];") >= 0,
    'v0.5.5：点击时现查 performance.getEntriesByType(resource)');
  ok(CODE.indexOf("const dlBusyArts = typeof WeakSet === 'function' ? new WeakSet() : null;") >= 0 &&
    CODE.indexOf('var dlBusy = false') < 0,
    'v0.3.0：dlBusy 改为按 article 的 WeakSet 锁');
  ok(CODE.indexOf('复制 ffmpeg 命令') >= 0 && CODE.indexOf('ffmpeg -i "') >= 0,
    'v0.3.0：HLS 提示框含复制 ffmpeg 命令按钮');
  ok(CODE.indexOf('function textWithEmoji') >= 0 && CODE.indexOf("node.getAttribute('data-testid') === 'socialContext'") >= 0,
    'v0.3.0：textWithEmoji 保留 img alt 表达式并跳过 socialContext');
  ok(CODE.indexOf('_normal(?=\\.|\\?|$)') >= 0 && CODE.indexOf('_400x400') >= 0,
    'v0.3.0：截图头像 _normal 换 _400x400');
  ok(/setTimeout\(\(\) => \{ finish\(null\); try \{ img\.src = ''; \} catch \(e\) \{ \/\* ignore \*\/ \} \}, 8000\)/.test(CODE),
    'v0.3.0：非 GM fetchImageAsBitmap 8s 超时');
  ok(CODE.indexOf('min-width:min(340px, 100%) !important') >= 0 && CODE.indexOf('min-width:340px !important; max-width:100%') < 0,
    'v0.5.11：宽列视频保底 min(340px,100%)，窄容器不再被裁右侧');
  ok(CODE.indexOf('createImageBitmap(blob)') >= 0 && CODE.indexOf('const viaFetch') >= 0 && CODE.indexOf("responseType: 'arraybuffer'") >= 0 &&
    CODE.indexOf("'_bigger'") >= 0 && CODE.indexOf('name=orig') >= 0,
    'v0.5.11：截图取图多策略（GM→createImageBitmap→页面 fetch→crossOrigin img）与候选 URL 降级');
  ok(CODE.indexOf('up < 14') >= 0 && CODE.indexOf("csAr && csAr !== 'auto'") >= 0,
    'v0.5.11：九宫格祖先占位识别加深到 14 层并识别 computed aspect-ratio / min-height / 多余高度');
  ok(CODE.indexOf('function sweepNarrowInner(pc)') >= 0 && CODE.indexOf('sweepNarrowInner(pc);') >= 0 && CODE.indexOf('inRange(cs.maxWidth, 560, 640)') >= 0 && CODE.indexOf('[role=\"menu\"]') >= 0,
    'v0.5.12：个人主页头部按计算样式扫描无语义 600px 包装（限频，跳过推文单元/媒体/虚拟列表轨道）');
  ok(CODE.indexOf('剪贴板写入被拒绝，已改为保存 PNG') >= 0,
    'v0.3.0：剪贴板被拒 toast 文案');
  ok(CODE.indexOf('xui-inline-video') < 0, 'v0.3.0：删除死类 xui-inline-video');
  ok(CODE.indexOf('默认保持原样 100%；开启后按下方倍率') >= 0 && CODE.indexOf('保持原样 100%') >= 0,
    'v0.3.0：弹窗默认 100% 文案与 syncUi 未开启显示');
  ok(CODE.indexOf('html.xui-hide-trends:not(.xui-route-search) .xui-sidebar-host,') >= 0 &&
    CODE.indexOf('html.xui-no-sidebar .xui-sidebar-host{ display:none !important; }') >= 0 &&
    CODE.indexOf('html.xui-no-sidebar .xui-wide-host{ flex-grow:1 !important; }') >= 0 &&
    CODE.indexOf("classList.contains('xui-sidebar-host')") >= 0 &&
    CODE.indexOf('div:has(') < 0,
    'v0.5.12：隐藏右栏/无侧栏同时覆盖侧栏与 .xui-wide-host（不依赖 :has，搜索路由豁免）');
  ok(CODE.indexOf('html.xui-no-border [data-testid="primaryColumn"] article, html.xui-no-border [data-testid="primaryColumn"] [data-testid="cellInnerDiv"]{ border-bottom-color:transparent !important; }') >= 0 &&
    CODE.indexOf('html.xui-no-border [data-testid="primaryColumn"] [data-testid="cellInnerDiv"] > div { border-bottom-color: transparent !important; }') >= 0 &&
    CODE.indexOf('border-bottom-color: transparent !important; border-color: transparent !important;') < 0,
    'v0.5.1：noTimelineBorder 仅改 border-bottom-color（含 cellInnerDiv > div）');
  ok(CODE.indexOf('html.xui-hide-views article [data-testid="analytics"]') >= 0,
    'v0.3.0：hideViewCount 限定在 article 内');
  ok(CODE.indexOf('html.xui-hide-search header[role="banner"] [role="search"]') >= 0 &&
    CODE.indexOf('html.xui-hide-search [data-testid="sidebarColumn"] [role="search"]') >= 0 &&
    CODE.indexOf('html.xui-hide-search [data-testid="sidebarColumn"] [data-testid="SearchBox"]') >= 0 &&
    CODE.indexOf('html.xui-hide-search [role="search"]:not([role="dialog"] *)') < 0,
    'v0.5.1：hideSearchBar 收窄到左导航与右栏搜索框（不误杀 /search 主列搜索框）');
  ok(CODE.indexOf("const kind = row.getAttribute('data-kind');") >= 0 &&
    CODE.indexOf("kind === 'region' ? row.getAttribute('data-region') : kind === 'diag' ? row.getAttribute('data-diag') : row.getAttribute('data-key')") >= 0 &&
    CODE.indexOf('el.rows.set(`${kind}:${key}`, entry); rowByEl.set(row, entry);') >= 0,
    'v0.3.0：面板行索引统一按 data-kind/data-key 建立映射');
  ok(CODE.indexOf('@media (hover: none){ .xui-row.xui-changed .xui-revert{ opacity:1; } }') >= 0,
    'v0.3.0：触屏下改动行的单行复原按钮可见');
  ok(CODE.indexOf('tokens.every((tk) => r.hay.indexOf(tk) >= 0)') >= 0, 'v0.3.0：面板搜索支持空格分词 AND 匹配');
  ok(CODE.indexOf("action: 'presetClean'") >= 0 && CODE.indexOf("action: 'presetMinimal'") >= 0 &&
    CODE.indexOf('清爽模式') >= 0 && CODE.indexOf('极简模式') >= 0,
    'v0.3.0：去噪分类增加清爽/极简一键预设');
  ok(CODE.indexOf("'defaultFollowing'") >= 0 && CODE.indexOf('restoreExternalTitles') < 0,
    'v0.3.0：sanitize 不再包含 restoreExternalTitles');
  ok(CODE.indexOf('settings = sanitize(parsed); save(); if (settings.paused) attempt(() => teardownPaused());') >= 0,
    'v0.3.0：importJson 导入 paused:true 调用 teardownPaused');
  ok(CODE.indexOf('if (settings.paused) { syncOutputs(); return; }') >= 0,
    'v0.3.0：previewApply 暂停时仍 syncOutputs');
  ok(CODE.indexOf('function onDocumentClickCapture(e) {\n    if (settings.paused) return;') >= 0,
    'v0.3.0：onDocumentClickCapture 暂停时直接返回');
  ok(CODE.indexOf('if (settings.paused) { hideFloatDl(); return; }') >= 0 &&
    CODE.indexOf('measureNavWidth(); apply(); refreshTheme(); setupDomObserver(); scanDynamic(); maybeDefaultFollowing();') >= 0,
    'v0.5.2：reconcileRoute 入口暂停守卫，正常路径补 scanDynamic 与 maybeDefaultFollowing');
  ok(CODE.indexOf('if (sawBanner) attempt(() => { measureNavWidth(); apply(); });') >= 0 &&
    CODE.indexOf('if (sawTablist) attempt(() => maybeDefaultFollowing());') >= 0,
    'v0.3.0：flushAddedNodes 检测新 header/tablist 后补测与默认 Following');
  ok(CODE.indexOf('const parentArt = closestTweet(n); if (parentArt) arts.add(parentArt);') >= 0,
    'v0.3.0：flushAddedNodes 补齐既有 article 内部新增节点');
  ok(CODE.indexOf('if (pendingAdded.size > PENDING_LIMIT) {') >= 0 && CODE.indexOf('queueOverflowed = true;') >= 0 &&
    CODE.indexOf('overflowArts.add') >= 0 && CODE.indexOf('const arts = Array.from(overflowArts);') >= 0,
    'v0.5.0：队列溢出截断后置 queueOverflowed 并用 overflowArts 精准补扫');
  ok(CODE.indexOf('function applyPreset(name)') >= 0, 'v0.3.0：含去噪一键预设实现');
  ok(CODE.indexOf('class="xui-keys"') >= 0, 'v0.2.8：底栏快捷键提示');
  ok(CODE.indexOf("kind: 'chips'") >= 0 && CODE.indexOf('原版 600') >= 0 && CODE.indexOf('宽屏 900') >= 0 &&
    CODE.indexOf('广角 1100') >= 0 && CODE.indexOf('超宽 1300') >= 0, 'v0.2.8：列宽快捷档位 chips');
  ok(CODE.indexOf('快捷字号档位') >= 0, 'v0.2.8：字号快捷档位 chips');
  ok(CODE.indexOf('xui-empty') >= 0 && CODE.indexOf('清除搜索') >= 0, 'v0.2.8：搜索空状态');
  ok(CODE.indexOf("if (t.closest('.xui-empty-clear')) { el.search.value = ''; filterSettings();") >= 0,
    'v0.2.8：空状态「清除搜索」已接事件（单事件委托）');
  ok(CODE.indexOf("xui-navitem[data-active=\"true\"]::after") >= 0, 'v0.2.8：标签选中态 2px 底部指示条');
  ok(CODE.indexOf('lastCat') >= 0 && CODE.indexOf("lastCat: 'read'") >= 0, 'v0.2.8：记住上次分类 lastCat');
  ok(CODE.indexOf('settings.panelOpen = !!(el.panel && !el.panel.hidden);') >= 0, 'v0.2.8：resetAll 保留面板展开态');
  ok(CODE.indexOf("GM_registerMenuCommand('暂停 / 恢复脚本'") >= 0, 'v0.2.8：菜单项「暂停 / 恢复脚本」');
  ok(CODE.indexOf('function teardownPaused') >= 0 && CODE.indexOf('function setPaused') >= 0, 'v0.2.8：暂停/恢复实现');
  const tdBody = (CODE.match(/function teardownPaused[\s\S]*?\n  }\n/) || [''])[0];
  ok(tdBody.length > 0 && tdBody.indexOf("removeProperty('width')") < 0 &&
    tdBody.indexOf("removeProperty('max-width')") < 0 && tdBody.indexOf("removeProperty('flex')") < 0,
    'v0.3.0：teardownPaused 不误删 primaryColumn/.xui-wide-host 原生内联 style');
  ok(CODE.indexOf('function mediaHitFromTarget') >= 0 && CODE.indexOf('ownMediaIn') >= 0 &&
    CODE.indexOf('for (const b of ownMediaIn(document, MEDIA_SEL)) addDownloadButtonToBox(b);') < 0,
    'v0.5.0：媒体过滤经 ownMediaIn / mediaHitFromTarget，不再全页注入媒体按钮');
  ok(CODE.indexOf('取消顶栏吸顶') >= 0, 'v0.2.8：hideTopBar 文案改为「取消顶栏吸顶」');
  ok(CODE.indexOf('显示卡片链接地址') < 0, 'v0.3.0：删除「显示卡片链接地址」开关');
  ok(CODE.indexOf('function cleanUrl') >= 0 && CODE.indexOf("searchParams.delete('s')") >= 0, 'v0.2.8：纯净链接去 s/t');
  ok(CODE.indexOf('function tweetQuote') >= 0 && CODE.indexOf('> — @') >= 0, 'v0.2.8：Markdown 引用格式');
  ok(CODE.indexOf('function copyText(txt, okMsg)') >= 0, 'v0.2.8：copyText 支持自定义 toast 文案');
  ok(CODE.indexOf('screenshotButton: true') >= 0, 'v0.2.8：含 screenshotButton 默认开启项');
  ok(CODE.indexOf('.xui-shot-btn{') >= 0 && CODE.indexOf("search: '截图 分享 screenshot card png 卡片 图片'") >= 0,
    'v0.2.8：含推文截图按钮样式与设置项');
  ok(CODE.indexOf('function extractTweetCardData') >= 0 && CODE.indexOf('function renderTweetCardCanvas') >= 0 &&
    CODE.indexOf('function shareTweetScreenshot') >= 0, 'v0.2.8：含推文截图渲染与分享模块');
  ok(CODE.indexOf("'已复制 m3u8 直链')") >= 0, 'HLS 复制仍用专用文案');

  // v0.5.9：内层解锁（含 section 自身）、观察器恢复、溢出保留与 URL 兜底
  ok(CODE.indexOf('const INNER_SEEDS = \'section[role="region"], [data-testid="ScrollSnap-List"], [data-testid="UserProfileHeader_Items"]\';') >= 0 &&
    CODE.indexOf('if (!start || (start.closest && start.closest(ignoreSel))) return;') >= 0 &&
    CODE.indexOf('let node = includeSelf ? start : start.parentElement;') >= 0,
    'v0.5.9：unlockPrimaryInner 使用 INNER_SEEDS、首行 ignore 守卫与 includeSelf');
  ok(CODE.indexOf('const self = !(s.matches && s.matches(\'[data-testid="UserProfileHeader_Items"]\'));') >= 0,
    'v0.5.9：section 自身打标、UserProfileHeader_Items 保持只标包装层');
  ok(CODE.indexOf("{ childList: true, subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true }") >= 0,
    'v0.5.9：MutationObserver 观察 class 属性变更并保留旧值');
  ok(CODE.indexOf('let layoutDirty = false;') >= 0 &&
    CODE.indexOf("m.type === 'attributes' && m.attributeName === 'class' && m.oldValue") >= 0 &&
    CODE.indexOf("if (oldVal.indexOf(' ' + c + ' ') >= 0 && !cl.contains(c))") >= 0,
    'v0.5.9：仅 oldValue 含布局类且当前丢失时置 layoutDirty，防自激循环');
  ok(CODE.indexOf("if (isOwnInjectedNode(nd)) {") >= 0 &&
    CODE.indexOf("const art = m.target && closestTweet(m.target);") >= 0 &&
    CODE.indexOf('[data-testid="primaryColumn"], [data-testid="sidebarColumn"], [data-app-frame], main, aside') >= 0,
    'v0.5.9：removedNodes 恢复被移除的自身注入按钮并感知主列/侧栏移除');
  ok(CODE.indexOf('for (const n of pendingAdded) {') >= 0 &&
    CODE.indexOf('if (n.matches && n.matches(INNER_SEEDS + \', [data-testid="primaryColumn"], [data-testid="sidebarColumn"], [data-app-frame], [data-app-frame-nav], main, aside\')) needLayout = true;') >= 0 &&
    CODE.indexOf('const COMBINED_QUERY = ') >= 0 &&
    CODE.indexOf('INNER_SEEDS') >= 0 &&
    !/COMBINED_QUERY[^\n]*\[role="group"\]/.test(CODE),
    'v0.5.9：溢出分支提取 pendingAdded 剩余推文并检查布局种子，COMBINED_QUERY 纳入 INNER_SEEDS 且不含 role=group');
  ok(CODE.indexOf('let sawPrimary = false, sawBanner = false, sawTablist = false, sawSidebar = false, sawSeed = false;') >= 0 &&
    CODE.indexOf('if (sawPrimary || sawSidebar || sawSeed || layoutDirty) {') >= 0,
    'v0.5.9：flushAddedNodes 命中 INNER_SEEDS 或 layoutDirty 时补跑布局同步');
  ok(CODE.indexOf('const curU = currentUrl();') >= 0 &&
    CODE.indexOf('if (lastUrl && curU && curU !== lastUrl) { lastUrl = curU; onRoute(); }') >= 0,
    'v0.5.9：flushAddedNodes 开头增加 URL 变化兜底');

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

async function main() {
  staticChecks();

  // ---- 装载与公开接口 ----
  const ctx = boot();
  ok(ctx.threw === null, '脚本在 jsdom 中装载不抛错', ctx.threw && String(ctx.threw));
  const win = ctx.win;
  // 拖动预览 / 松手完整应用的测试助手（v0.2.8：input 走 previewApply，change 走 persistApply）
  const raf = () => new Promise((r) => (win.requestAnimationFrame ? win.requestAnimationFrame(() => r()) : setTimeout(r, 16)));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function setRange(rng, v, opts) {
    rng.value = String(v);
    rng.dispatchEvent(new win.Event('input', { bubbles: true }));
    await raf();
    if (opts && opts.full) {
      rng.dispatchEvent(new win.Event('change', { bubbles: true }));
      await raf();
    }
  }

  const api = win.__xuiEnhancer;
  ok(!!api && typeof api === 'object', 'window.__xuiEnhancer 已公开');
  ok(api && Object.isFrozen(api), '公开接口为冻结对象');
  eq(api && api.version, '0.7.3', '__xuiEnhancer.version 为 0.7.3');
  eq(api && typeof api.getDiagnostics, 'function', 'v0.5.8：公开诊断读取接口');
  eq(api && typeof api.clearDiagnostics, 'function', 'v0.5.8：公开诊断清理接口');
  eq(api && api.getSettings().debug, false, 'v0.5.8：诊断日志默认关闭');
  const quietWarn = [];
  const originalWarn = win.console.warn;
  win.console.warn = (...args) => quietWarn.push(args);
  try { api.diagnose('probe', new Error('hidden')); } catch (e) { /* 由断言报告 */ }
  eq(api.getDiagnostics().length, 0, 'v0.5.8：关闭时不记录诊断');
  eq(quietWarn.length, 0, 'v0.5.8：关闭时不输出控制台诊断');
  eq(api.sanitize({ debug: true }).debug, true, 'v0.5.8：设置允许开启诊断');
  api.clearDiagnostics();
  const fatalWarn = [];
  win.console.warn = (...args) => fatalWarn.push(args);
  api.diagnose('startup-probe', new Error('forced'), true);
  eq(api.getDiagnostics().length, 1, 'v0.5.8：启动失败即使默认关闭也记录诊断');
  eq(fatalWarn.length, 1, 'v0.5.8：启动失败即使默认关闭也输出一条控制台诊断');
  api.clearDiagnostics();
  eq(api.getDiagnostics().length, 0, 'v0.5.8：诊断可清理');
  win.console.warn = originalWarn;
  for (const fn of ['sanitize', 'clampNum', 'computeColWidth', 'availableColWidth', 'hasVisibleSidebar', 'measureSidebarWidth', 'layoutPadRight', 'applyMediaGrid', 'safeName', 'buildName', 'origImage', 'extFromUrl']) {
    eq(typeof (api && api[fn]), 'function', '接口函数 ' + fn);
  }
  for (const fn of ['pickBestVariant', 'snapshotPerfMedia', 'scanPerfResources', 'ownVideoBoxes', 'scanDynamic', 'resetInjected', 'markWideAncestors', 'applyColumnWidth', 'collectColDiag', 'onRoute', 'getRouteTimerCount']) {
    eq(typeof (api && api[fn]), 'function', '接口函数 ' + fn);
  }
  ok(api && api.ingestGraphql === undefined && api.resetVideoCache === undefined && api.getVideoCache === undefined &&
    api.getPerfMediaMap === undefined && api.ingestPerfEntries === undefined,
    'v0.5.5：旧常驻缓存/hook 导出已移除');
  for (const fn of ['previewApply', 'persistApply', 'setPaused', 'ownMediaBoxes', 'ownPhotos', 'actionGroup', 'cleanUrl', 'tweetLink', 'copyText', 'detectTheme', 'mediaNumFromUrl', 'cycleColPreset', 'isEditable', 'getSettings', 'scanNow', 'extractTweetCardData', 'wrapCardLines', 'renderTweetCardCanvas', 'shareTweetScreenshot']) {
    eq(typeof (api && api[fn]), 'function', 'v0.2.8 接口函数 ' + fn);
  }
  eq(Array.isArray(api && api.COL_PRESETS), true, 'v0.2.8 导出列宽档位表');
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
  eq(D.copyButtons, false, 'v0.2.8：默认 copyButtons=false');
  eq(D.screenshotButton, true, 'v0.2.8：默认 screenshotButton=true');
  eq(D.paused, false, 'v0.2.8：默认 paused=false');
  eq(D.lastCat, 'read', 'v0.2.8：默认 lastCat=read');
  for (const k of ['hidePromoted', 'blockAdVideoLinks', 'hideAdVideoPosts', 'hideTrends', 'hideWhoToFollow', 'hideViewCount', 'hideGrokCallsMoney', 'hideSearchBar', 'hideTopBar', 'noTimelineBorder', 'inlineVideo', 'defaultFollowing']) {
    eq(D[k], false, '默认去噪项 ' + k + '=false');
  }
  eq('restoreExternalTitles' in D, false, 'v0.3.0：DEFAULTS 不再包含 restoreExternalTitles');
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
  eq(api.sanitize({ copyButtons: 'true' }).copyButtons, true, 'v0.2.8：copyButtons 布尔强制');
  eq(api.sanitize({ screenshotButton: 'false' }).screenshotButton, false, 'v0.2.8：screenshotButton 布尔强制（false）');
  eq(api.sanitize({ screenshotButton: 1 }).screenshotButton, true, 'v0.2.8：screenshotButton 布尔强制（true）');
  eq(api.sanitize({}).screenshotButton, true, 'v0.2.8：screenshotButton 缺省回落 true');
  eq(api.sanitize({ paused: 1 }).paused, true, 'v0.2.8：paused 布尔强制');
  eq(api.sanitize({ paused: 'nope' }).paused, false, 'v0.2.8：paused 非法值回落 false');
  eq(api.sanitize({ lastCat: 'media' }).lastCat, 'media', 'v0.2.8：lastCat 白名单内保留');
  eq(api.sanitize({ lastCat: 'hacked' }).lastCat, 'read', 'v0.2.8：lastCat 非白名单回落 read');
  eq(api.sanitize({ lastCat: 42 }).lastCat, 'read', 'v0.2.8：lastCat 非字符串回落 read');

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

  // ---- computeColWidth（v0.2.9：不再缩放容器，直接返回有效视觉 px） ----
  approx(api.computeColWidth(900, 1, 1), 900, 'computeColWidth(900,1,1)=900');
  approx(api.computeColWidth(900, 1.15, 1), 900, 'v0.2.9：computeColWidth 不再除以字号倍率');
  approx(api.computeColWidth(900, 1.15, 1.2), 900, 'v0.2.9：computeColWidth 不再计入局部 zoom');
  approx(api.computeColWidth(900, 0, 0), 900, 'computeColWidth 非法 zoom 仍返回有效值');
  approx(api.computeColWidth(0, 1, 1), 0, 'computeColWidth 0 原样返回');

  // ---- 媒体命名 / URL 纯逻辑 ----
  eq(api.origImage('https://pbs.twimg.com/media/ABC?format=jpg&name=small'), 'https://pbs.twimg.com/media/ABC?format=jpg&name=orig', 'origImage 改 name=orig（有 format）');
  eq(api.origImage('https://pbs.twimg.com/media/ABC?name=medium'), 'https://pbs.twimg.com/media/ABC?name=orig', 'origImage 改 name=orig（仅 name）');
  eq(api.origImage('https://pbs.twimg.com/media/ABC'), 'https://pbs.twimg.com/media/ABC?name=orig', 'origImage 无 name 追加 name=orig');
  eq(api.origImage('data:image/png;base64,AAAA?name=small'), 'data:image/png;base64,AAAA?name=small', 'v0.2.8：origImage 不污染 data: URL');
  eq(api.origImage('blob:https://x.com/abc-123'), 'blob:https://x.com/abc-123', 'v0.2.8：origImage 不污染 blob: URL');
  eq(api.origImage('https://mirror.example.com/a.jpg?name=small'), 'https://mirror.example.com/a.jpg?name=small',
    'v0.2.8：origImage 不污染非 twimg URL');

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
  approx(parseFloat(win.document.documentElement.style.getPropertyValue('--xui-gs')), 1.15, '全局倍率 --xui-gs=1.15');
  approx(parseFloat(win.document.documentElement.style.getPropertyValue('--xui-fs-main')), 1.15, 'v0.2.9：主列文本倍率 --xui-fs-main=1.15');
  approx(parseFloat(win.document.documentElement.style.getPropertyValue('--xui-fs-sidebar')), 1.15, 'v0.2.9：侧栏文本倍率 --xui-fs-sidebar=1.15');
  approx(parseFloat(win.document.documentElement.style.getPropertyValue('--xui-fs-modal')), 1, 'v0.2.9：弹窗未覆盖时 --xui-fs-modal=1');
  eq(win.document.documentElement.style.getPropertyValue('--xui-inv'), '', 'v0.2.9：不再写入 --xui-inv');
  eq(win.document.documentElement.style.getPropertyValue('--xui-dlg-zoom'), '', 'v0.2.9：不再写入 --xui-dlg-zoom');
  eq(win.document.documentElement.style.getPropertyValue('--xui-reg-main'), '', 'v0.2.9：不再写入 --xui-reg-main');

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
  await raf();
  eq(rootEl.style.getPropertyValue('--xui-ui-gs'), '1.3', 'v0.2.8：拖动预览（input）立即更新面板倍率');
  fontInput.dispatchEvent(new win.Event('change', { bubbles: true }));
  ok(fontRow.classList.contains('xui-changed'), '改字号后该行显示变更标记');
  eq(sr.querySelector('.xui-navbadge[data-navbadge="read"]').textContent, '改1', '分类徽标显示「改1」');
  eq(rootEl.style.getPropertyValue('--xui-ui-gs'), '1.3', '面板字号倍率跟随全局变为 1.3');
  fontRow.querySelector('.xui-revert').click();
  eq(fontInput.value, '115', '单行复原回到默认 115');
  eq(rootEl.style.getPropertyValue('--xui-ui-gs'), '1.15', '复原后面板倍率回到 1.15');
  eq(fontRow.classList.contains('xui-changed'), false, '复原后移除变更标记');

  // 底栏恢复默认（当前分类）：写明项数 + 二次确认
  const footReset = sr.querySelector('.xui-reset-cat');
  ok((footReset.textContent || '').indexOf('7 项') >= 0, '底栏按钮写明当前分类项数（阅读 7 项，档位 chip 不计入）');
  win.confirm = function () { return true; };
  fontInput.value = '140';
  fontInput.dispatchEvent(new win.Event('input', { bubbles: true }));
  fontInput.dispatchEvent(new win.Event('change', { bubbles: true }));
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

  // ---- v0.2.4 视频直链纯函数（零常驻缓存） ----
  eq(api.pickBestVariant([]), null, 'pickBestVariant 空数组返回 null');
  const pv = api.pickBestVariant([
    { bitrate: 100, content_type: 'video/mp4', url: 'https://v/a.mp4' },
    { bitrate: 900, content_type: 'video/mp4', url: 'https://v/b.mp4' }
  ]);
  eq(pv && pv.url, 'https://v/b.mp4', 'pickBestVariant 取最高码率');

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
  await setRange(colRng, 1200, { full: true });
  ok(rmid.classList.contains('xui-wide-host'), '拖列宽后主列祖先带 .xui-wide-host（解除 clamp）');
  const cWide = parseFloat(win.document.documentElement.style.getPropertyValue('--xui-col'));
  ok(isFinite(cWide) && cWide > 0, '列宽 1200 时 --xui-col 有值');
  await setRange(colRng, 700);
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
  await setRange(colRng, 1200, { full: true });
  await wait(160);
  const diagWide = api.collectColDiag();
  eq(diagWide.inlineWidth, '', 'v0.2.9：列宽不再写入 primaryColumn 内联 width');
  ok(isFinite(diagWide.cssVar) && diagWide.cssVar > 0, 'v0.2.6：诊断读到 --xui-col');
  const diagBox = diagRow && diagRow.querySelector('.xui-diagval');
  ok(!!diagBox && diagBox.textContent.indexOf('实际') >= 0,
    'v0.2.6：诊断行显示实际宽度');
  // v0.2.7：面板关闭时不做 DOM 测量/更新（避免每 1.5s 强制重排）
  panelEl.hidden = true;
  diagBox.textContent = 'STALE';
  await setRange(colRng, 1210);
  await wait(160);
  eq(diagBox.textContent, 'STALE', 'v0.2.7：面板关闭时不更新诊断行（不做测量）');
  panelEl.hidden = false;
  await setRange(colRng, 1200, { full: true });
  await wait(160);
  ok(diagBox.textContent.indexOf('实际') >= 0, 'v0.2.7：面板打开后恢复刷新诊断读数');
  // v0.2.9：applyColumnWidth 只同步 --xui-col 并标记祖先，不再写内联 style（纯 CSS !important 生效）
  rpc.style.setProperty('width', '600px');
  api.applyColumnWidth(diagWide.cssVar);
  eq(rpc.style.width, '600px', 'v0.2.9：applyColumnWidth 不写主列内联 width');
  approx(parseFloat(win.document.documentElement.style.getPropertyValue('--xui-col')), diagWide.cssVar, 'v0.2.9：applyColumnWidth 同步 --xui-col', 0.5);
  rpc.style.removeProperty('width');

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
  await setRange(colRng, 1200, { full: true });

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

  // (1) 多 primaryColumn：v0.2.9 只加 .xui-wide-host 类，不写任何内联 style（交给纯 CSS !important）
  const colA = mkColTree('990px');
  const colB = mkColTree('990px');
  api.applyColumnWidth(960);
  eq(colA.pc.style.width, '', 'v0.2.9：主列不写内联 width');
  eq(colB.pc.style.width, '', 'v0.2.9：第二个主列也不写内联 width');
  eq(colA.pc.style.flex, '', 'v0.2.9：主列不写内联 flex');
  ok(colA.fixed.classList.contains('xui-wide-host') && colB.fixed.classList.contains('xui-wide-host'),
    'v0.2.7：两个主列的祖先都带 .xui-wide-host');
  eq(colA.fixed.style.width, '990px', 'v0.2.9：祖先内联固定 width 不被脚本改写（由 CSS 类覆盖）');
  eq(colA.fixed.style.maxWidth, '', 'v0.2.9：祖先不写内联 max-width');
  eq(colA.fixed.style.minWidth, '', 'v0.2.9：祖先不写内联 min-width');
  eq(colA.row.style.width, '', 'v0.2.9：flex 行容器不写内联 width');
  approx(parseFloat(doc.documentElement.style.getPropertyValue('--xui-col')), 960, 'v0.2.9：--xui-col 写入 960');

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
  api.measureNavWidth();
  eq(api.availableColWidth(1e9), 1920 - 275 - 24, 'v0.2.7：availableColWidth 量 nav(275) 而非 header(800) 居中留白');
  // v0.2.9：缓存导航宽度——导航节点变化但未重新 measure 时，availableColWidth 不读布局
  nav.getBoundingClientRect = function () { return { width: 800 }; };
  eq(api.availableColWidth(1e9), 1920 - 275 - 24, 'v0.2.9：availableColWidth 读缓存，不触发 getBoundingClientRect');
  api.measureNavWidth();
  eq(api.availableColWidth(1e9), 1920 - Math.round(300 * 1.15) - 24, 'v0.2.7：navW 封顶为 300 * 字号倍率');
  nav.getBoundingClientRect = function () { return { width: 0 }; };
  hdrInner.getBoundingClientRect = function () { return { width: 0 }; };
  hdr.getBoundingClientRect = function () { return { width: 250 }; };
  api.measureNavWidth();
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

  // (5) v0.3.0：onRoute 零合成 resize、异步、尾合并不丢新路径、不拆注入物
  let resizeEvents = 0;
  const onResizeSpy = function () { resizeEvents += 1; };
  win.addEventListener('resize', onResizeSpy);
  api.onRoute();
  eq(api.getRouteTimerCount(), 1, 'v0.3.0：onRoute 只排一个 rAF 异步更新');
  api.onRoute();
  eq(api.getRouteTimerCount(), 1, 'v0.3.0：挂起期重复 onRoute 尾部合并（不丢弃）');
  await wait(60);
  await wait(960);
  eq(api.getRouteTimerCount(), 0, 'v0.5.2：rAF 与 150/400/900ms 复查执行后无残留任务');
  eq(resizeEvents, 0, 'v0.3.0：onRoute 不派发任何合成 resize 事件');
  api.onRoute(); // 现在不再有 80ms 丢弃窗口，应立即重新排队
  eq(api.getRouteTimerCount(), 1, 'v0.3.0：不再丢弃短时间内的新路由');
  await wait(60);
  win.removeEventListener('resize', onResizeSpy);

  // (6) colLimiter 识别固定 width / max-width 限制；collectColDiag 选可见主列
  colA.main.remove(); colB.main.remove();
  await setRange(colRng, 1200, { full: true });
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
  invis.main.remove();
  if (origInnerDesc) Object.defineProperty(win, 'innerWidth', origInnerDesc);

  // ===================== v0.2.8 回归 =====================
  await v028Runtime(api, win, sr, {
    makeTweet: makeTweet,
    raf: raf,
    wait: wait,
    setRange: setRange,
    colRng: colRng,
    colRow: colRow,
    srW: srW,
  });

  await v029Runtime(api, win, sr, {
    makeTweet: makeTweet,
    wait: wait,
    raf: raf,
  });

  await v030Runtime(api, win, sr, {
    makeTweet: makeTweet,
    wait: wait,
    raf: raf,
    setRange: setRange,
  });

  await v040Runtime(api, win, sr, {
    wait: wait,
  });

  await v050Runtime(api, win, sr, {
    wait: wait,
    makeTweet: makeTweet,
  });

  await v051Runtime(api, win, sr, {
    wait: wait,
    makeTweet: makeTweet,
  });

  await v052Runtime(api, win, sr, {
    wait: wait,
    makeTweet: makeTweet,
  });

  await v053Runtime(api, win, sr, {
    wait: wait,
  });

  await v054Runtime(api, win, sr, {
    wait: wait,
    makeTweet: makeTweet,
  });

  await v056Runtime(api, win, sr, {
    wait: wait,
    makeTweet: makeTweet,
  });

  await v059Runtime(api, win, sr, {
    wait: wait,
  });

  await v0510Runtime(api, win, sr, {
    wait: wait,
  });

  finish(ctx.dom);
}

// ===================== v0.2.9 运行时回归 =====================
async function v029Runtime(api, win, sr, h) {
  const doc = win.document;
  const { wait, raf } = h;

  // (1) apply() 变量与 html 类写入带 lastVars/lastClass 缓存：稳态重跑零 DOM 写入
  api.apply();
  const rootStyle = doc.documentElement.style;
  const rootCls = doc.documentElement.classList;
  let varWrites = 0, classWrites = 0;
  const origSet = rootStyle.setProperty;
  const origToggle = rootCls.toggle;
  try {
    Object.defineProperty(rootStyle, 'setProperty', {
      configurable: true,
      value: function () { varWrites += 1; return origSet.apply(this, arguments); },
    });
    Object.defineProperty(rootCls, 'toggle', {
      configurable: true,
      value: function () { classWrites += 1; return origToggle.apply(this, arguments); },
    });
    api.apply();
  } finally {
    try { delete rootStyle.setProperty; } catch (e) { /* ignore */ }
    try { delete rootCls.toggle; } catch (e) { /* ignore */ }
  }
  eq(varWrites, 0, 'v0.2.9：apply 稳态重跑不重复写任何 --xui-* 变量');
  eq(classWrites, 0, 'v0.2.9：apply 稳态重跑不重复 toggle html 类');

  // (2) 增量 DOM 观察：新增 article/媒体自动处理，不靠 250ms 全页扫描
  const main = doc.createElement('main');
  main.setAttribute('role', 'main');
  doc.body.appendChild(main);
  api.tick(); // 先把观察器挂到 main[role=main] 上（此时无新增）
  const art = doc.createElement('article');
  art.setAttribute('data-testid', 'tweet');
  const box = doc.createElement('div');
  for (let i = 0; i < 4; i++) {
    const cell = doc.createElement('div');
    const photo = doc.createElement('div');
    photo.setAttribute('data-testid', 'tweetPhoto');
    photo.appendChild(doc.createElement('img'));
    cell.appendChild(photo);
    box.appendChild(cell);
  }
  art.appendChild(box);
  main.appendChild(art);
  await wait(120);
  eq(art.querySelectorAll('.xui-dl-btn').length, 0, 'v0.5.0：增量观察器新推文零侵入媒体 DOM（无 .xui-dl-btn）');
  eq(box.classList.contains('xui-mg'), true, 'v0.2.9：增量观察器为新推文应用九宫格');
  const schemeNow = api.getSettings().mediaScheme || 'grid';
  eq(box.getAttribute('data-xui-mg-sig'), '4:' + schemeNow, 'v0.2.9：九宫格容器写入 data-xui-mg-sig 签名');

  // 幂等签名缓存：同一容器签名未变，applyMediaGrid() 不重复写属性
  let attrWrites = 0;
  const origSetAttr = box.setAttribute;
  let boxSetAttrOk = false;
  try {
    Object.defineProperty(box, 'setAttribute', {
      configurable: true,
      value: function () { attrWrites += 1; return origSetAttr.apply(this, arguments); },
    });
    boxSetAttrOk = true;
    api.applyMediaGrid();
  } finally {
    if (boxSetAttrOk) { try { delete box.setAttribute; } catch (e) { /* ignore */ } }
  }
  eq(attrWrites, 0, 'v0.2.9：九宫格签名未变时 applyMediaGrid 跳过重复写属性');
  eq(art.querySelectorAll('.xui-dl-btn').length, 0, 'v0.5.0：applyMediaGrid 后媒体盒仍零注入（无自激循环）');

  // (3) onRoute 零合成 resize 且不拆已注入按钮/九宫格
  let resizeEvents = 0;
  const onResize = function () { resizeEvents += 1; };
  win.addEventListener('resize', onResize);
  await wait(100);
  api.onRoute();
  await wait(70);
  eq(resizeEvents, 0, 'v0.2.9：onRoute 期间 window resize 事件触发次数为 0');
  eq(art.querySelectorAll('.xui-dl-btn').length, 0, 'v0.5.0：onRoute 不在媒体盒注入或拆改按钮');
  eq(box.classList.contains('xui-mg'), true, 'v0.2.9：onRoute 不暴力清除九宫格');
  win.removeEventListener('resize', onResize);

  // (4) refreshTheme 缓存：主题未变不重复 setAttribute
  api.refreshTheme();
  const rootWrap = sr.querySelector('.xui-root');
  let themeWrites = 0;
  if (rootWrap) {
    const origSetAttr = rootWrap.setAttribute;
    try {
      Object.defineProperty(rootWrap, 'setAttribute', {
        configurable: true,
        value: function (name) {
          if (name === 'data-theme') themeWrites += 1;
          return origSetAttr.apply(this, arguments);
        },
      });
      api.refreshTheme();
    } finally {
      try { delete rootWrap.setAttribute; } catch (e) { /* ignore */ }
    }
  }
  eq(themeWrites, 0, 'v0.2.9：主题未变时 refreshTheme 不重复写 data-theme');

  // (5) patchHistory 异步派发：不在 replaceState 调用栈同步派发
  let locEvents = 0;
  const onLoc = function () { locEvents += 1; };
  win.addEventListener('xui:locationchange', onLoc);
  try {
    win.history.replaceState(null, '', '/home');
    await wait(20);
    eq(locEvents, 0, 'v0.2.9：同路径 replaceState 不派发 xui:locationchange');
    win.history.replaceState(null, '', '/notifications');
    eq(locEvents, 0, 'v0.2.9：replaceState 调用栈同步阶段不派发（异步化）');
    await wait(30);
    eq(locEvents, 1, 'v0.2.9：微任务/异步后派发一次 xui:locationchange');
    win.history.replaceState(null, '', '/home');
    await wait(120);
  } finally {
    win.removeEventListener('xui:locationchange', onLoc);
  }

  // (6) resetInjected 仍可显式清理（供暂停/测试）
  api.resetInjected();
  eq(art.querySelectorAll('.xui-dl-btn').length, 0, 'v0.5.0：媒体盒始终无注入按钮（resetInjected 后亦然）');
  eq(box.classList.contains('xui-mg'), false, 'v0.2.9：显式 resetInjected 仍能清理九宫格');
  main.remove();
}

// ===================== v0.3.0 运行时回归 =====================
async function v030Runtime(api, win, sr, h) {
  const doc = win.document;
  const { wait, raf, setRange } = h;

  // (1) v0.5.0：零侵入媒体 DOM（无 .xui-dl-btn / .xui-dl-anchor / :where，不写内联 position）
  const cssText = doc.getElementById('xui-style').textContent;
  ok(cssText.indexOf('.xui-dl-btn') < 0 && cssText.indexOf('.xui-dl-anchor') < 0 &&
    cssText.indexOf(':where(') < 0 && cssText.indexOf(':has(') < 0,
    'v0.5.0：注入样式零侵入媒体 DOM（无 .xui-dl-btn/.xui-dl-anchor/:where/:has）');
  ok(/\[data-testid="videoPlayer"\] video, \[data-testid="videoComponent"\] video\{[^}]*max-height:none !important;/.test(cssText) &&
    cssText.indexOf('75vh') < 0,
    'v0.5.0：注入样式无 75vh 限高，视频 max-height:none');

  const anchorArt = doc.createElement('article');
  anchorArt.setAttribute('data-testid', 'tweet');
  const absBox = doc.createElement('div');
  absBox.setAttribute('data-testid', 'tweetPhoto');
  absBox.style.position = 'absolute';
  const absImg = doc.createElement('img');
  absImg.src = 'https://pbs.twimg.com/media/ABS.jpg';
  absBox.appendChild(absImg);
  const staticBox = doc.createElement('div');
  staticBox.setAttribute('data-testid', 'tweetPhoto');
  staticBox.style.position = 'static';
  const stImg = doc.createElement('img');
  stImg.src = 'https://pbs.twimg.com/media/STATIC.jpg';
  staticBox.appendChild(stImg);
  anchorArt.appendChild(absBox);
  anchorArt.appendChild(staticBox);
  doc.body.appendChild(anchorArt);
  api.scanNow();
  eq(absBox.querySelectorAll('.xui-dl-btn').length, 0, 'v0.5.0：绝对定位媒体不注入 .xui-dl-btn');
  eq(staticBox.querySelectorAll('.xui-dl-btn').length, 0, 'v0.5.0：static 媒体同样不注入 .xui-dl-btn');
  eq(absBox.style.position, 'absolute', 'v0.5.0：媒体内联 position 保持 absolute');
  eq(staticBox.style.position, 'static', 'v0.5.0：媒体内联 position 保持 static');
  eq(absBox.classList.contains('xui-dl-anchor'), false, 'v0.5.0：绝对定位媒体不加 .xui-dl-anchor');
  eq(staticBox.classList.contains('xui-dl-anchor'), false, 'v0.5.0：static 媒体也不加 .xui-dl-anchor');

  // (2) 单图复用清 .xui-mg 残留
  const staleArt = doc.createElement('article');
  staleArt.setAttribute('data-testid', 'tweet');
  const staleWrap = doc.createElement('div');
  staleWrap.className = 'xui-mg';
  staleWrap.setAttribute('data-n', '4');
  const stalePhoto = doc.createElement('div');
  stalePhoto.setAttribute('data-testid', 'tweetPhoto');
  stalePhoto.appendChild(doc.createElement('img'));
  staleWrap.appendChild(stalePhoto);
  staleArt.appendChild(staleWrap);
  doc.body.appendChild(staleArt);
  api.applyMediaGrid();
  eq(staleWrap.classList.contains('xui-mg'), false, 'v0.3.0：单图复用节点清除残留 .xui-mg');
  eq(staleWrap.getAttribute('data-n'), null, 'v0.3.0：单图残留 data-n 一并清除');

  // (3) 图文混排（含 videoComponent / video）排除，且 ownMediaIn 去除嵌套重复
  const mixArt = doc.createElement('article');
  mixArt.setAttribute('data-testid', 'tweet');
  const mixBox = doc.createElement('div');
  for (let i = 0; i < 2; i++) {
    const c = doc.createElement('div');
    const p = doc.createElement('div');
    p.setAttribute('data-testid', 'tweetPhoto');
    const im = doc.createElement('img');
    im.src = 'https://pbs.twimg.com/media/MIX' + i + '.jpg';
    p.appendChild(im);
    c.appendChild(p);
    mixBox.appendChild(c);
  }
  const vCompMix = doc.createElement('div');
  vCompMix.setAttribute('data-testid', 'videoComponent');
  const vpMix = doc.createElement('div');
  vpMix.setAttribute('data-testid', 'videoPlayer');
  vpMix.appendChild(doc.createElement('video'));
  vCompMix.appendChild(vpMix);
  mixBox.appendChild(vCompMix);
  mixArt.appendChild(mixBox);
  doc.body.appendChild(mixArt);
  api.applyMediaGrid();
  eq(mixBox.classList.contains('xui-mg'), false, 'v0.5.0：含 videoComponent 的图文混排不进入 .xui-mg');
  eq(mixBox.querySelectorAll('.xui-mg-other').length, 0, 'v0.5.0：混排容器无 .xui-mg-other 子类');

  const textMixArt = doc.createElement('article');
  textMixArt.setAttribute('data-testid', 'tweet');
  const textMixBox = doc.createElement('div');
  for (let i = 0; i < 3; i++) {
    const c = doc.createElement('div');
    const p = doc.createElement('div');
    p.setAttribute('data-testid', 'tweetPhoto');
    const im = doc.createElement('img');
    im.src = 'https://pbs.twimg.com/media/TMIX' + i + '.jpg';
    p.appendChild(im);
    c.appendChild(p);
    textMixBox.appendChild(c);
  }
  const extraText = doc.createElement('div');
  extraText.textContent = '说明文字';
  textMixBox.appendChild(extraText);
  textMixArt.appendChild(textMixBox);
  doc.body.appendChild(textMixArt);
  api.applyMediaGrid();
  eq(textMixBox.classList.contains('xui-mg'), false, 'v0.5.0：含非照片直接子元素的容器直接降级回原生');
  eq(textMixBox.querySelectorAll('.xui-mg-other').length, 0, 'v0.5.0：降级容器不产生 .xui-mg-other');
  textMixArt.remove();

  const nestArt = doc.createElement('article');
  nestArt.setAttribute('data-testid', 'tweet');
  const nvc = doc.createElement('div');
  nvc.setAttribute('data-testid', 'videoComponent');
  const nvp = doc.createElement('div');
  nvp.setAttribute('data-testid', 'videoPlayer');
  const nv = doc.createElement('video');
  nv.src = 'https://video.twimg.com/x/one.mp4';
  nvp.appendChild(nv);
  nvc.appendChild(nvp);
  nestArt.appendChild(nvc);
  doc.body.appendChild(nestArt);
  eq(api.ownMediaBoxes(nestArt).length, 1, 'v0.3.0：ownMediaIn 去除 videoComponent 包裹 videoPlayer 的嵌套重复');
  api.scanNow();
  eq(nestArt.querySelectorAll('.xui-dl-btn').length, 0, 'v0.5.0：单视频媒体盒零按钮注入（无重复下载按钮）');
  eq(nestArt.querySelectorAll('.xui-dl-all').length, 0, 'v0.3.0：单视频不误触发「全部下载」');
  const nestMedia = api.extractMedia(nestArt);
  eq(nestMedia.length, 1, 'v0.3.0：嵌套视频 extractMedia 去重');

  const multiVidArt = doc.createElement('article');
  multiVidArt.setAttribute('data-testid', 'tweet');
  ['a', 'b'].forEach(function (name) {
    const p = doc.createElement('div');
    p.setAttribute('data-testid', 'videoPlayer');
    const v = doc.createElement('video');
    v.src = 'https://video.twimg.com/x/' + name + '.mp4';
    p.appendChild(v);
    multiVidArt.appendChild(p);
  });
  doc.body.appendChild(multiVidArt);
  const multiMedia = api.extractMedia(multiVidArt);
  eq(multiMedia.length, 2, 'v0.3.0：extractMedia 遍历全部去重视频 box');

  // (5) 弹窗默认 100% 与文案
  const modalRow = sr.querySelector('.xui-row[data-region="modal"]');
  const modalOut = modalRow.querySelector('.xui-ovout');
  const modalRng = modalRow.querySelector('.xui-ovrange');
  const modalCb = modalRow.querySelector('.xui-ov');
  ok(modalRow.textContent.indexOf('默认保持原样 100%；开启后按下方倍率') >= 0, 'v0.3.0：弹窗描述改为默认保持原样 100%');
  eq(modalOut.textContent, '保持原样 100%', 'v0.3.0：弹窗未开启显示「保持原样 100%」');
  eq(modalRng.value, '100', 'v0.3.0：弹窗默认滑块值 100');
  modalCb.checked = true;
  modalCb.dispatchEvent(new win.Event('change', { bubbles: true }));
  eq(api.getSettings().overrides.modal, 100, 'v0.3.0：弹窗勾选初值为 100');
  ok(modalOut.textContent === '100%', 'v0.3.0：弹窗开启后显示 100%');
  modalRow.querySelector('.xui-revert').click();
  eq(api.getSettings().overrides.modal, null, 'v0.3.0：弹窗覆盖可复原');

  // (6) Shadow DOM 快捷键守卫 / Esc 清空搜索不关面板 / cycleColPreset 严格方向与边界
  if (!sr.querySelector('.xui-panel').hidden) sr.querySelector('.xui-close').click();
  sr.querySelector('.xui-capsule').click();
  const panelNow = sr.querySelector('.xui-panel');
  eq(panelNow.hidden, false, 'v0.3.0：打开面板供快捷键测试');
  const searchNow = sr.querySelector('.xui-search');
  searchNow.value = '趋势';
  searchNow.dispatchEvent(new win.Event('input', { bubbles: true }));
  searchNow.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, composed: true }));
  eq(panelNow.hidden, false, 'v0.3.0：搜索框内按 Esc 不关面板');
  eq(searchNow.value, '', 'v0.3.0：搜索框内按 Esc 清空搜索');
  searchNow.dispatchEvent(new win.KeyboardEvent('keydown', { key: ',', code: 'Comma', altKey: true, bubbles: true, composed: true }));
  eq(panelNow.hidden, false, 'v0.3.0：Shadow DOM 输入框内 Alt+, 不失守（composedPath 守卫）');
  sr.querySelector('.xui-close').click();

  const colRng = sr.querySelector('.xui-row[data-key="colWidth"] input[type="range"]');
  await setRange(colRng, 1000, { full: true });
  api.cycleColPreset(1);
  eq(api.getSettings().colWidth, 1100, 'v0.3.0：cycleColPreset 向大取严格大于当前值的档位');
  api.cycleColPreset(1);
  api.cycleColPreset(1);
  eq(api.getSettings().colWidth, 1300, 'v0.3.0：cycleColPreset 上边界保持 1300');
  api.cycleColPreset(-1);
  eq(api.getSettings().colWidth, 1100, 'v0.3.0：cycleColPreset 向小取严格小于当前值的档位');
  await setRange(colRng, 600, { full: true });
  api.cycleColPreset(-1);
  eq(api.getSettings().colWidth, 600, 'v0.3.0：cycleColPreset 下边界保持 600');
  await setRange(colRng, 900, { full: true });

  // (7) 面板搜索空格分词 AND + 去噪一键预设
  sr.querySelector('.xui-close').click();
  sr.querySelector('.xui-capsule').click();
  const inlineRow = sr.querySelector('.xui-row[data-key="inlineVideo"]');
  searchNow.value = '视频 内嵌';
  searchNow.dispatchEvent(new win.Event('input', { bubbles: true }));
  eq(inlineRow.hidden, false, 'v0.3.0：搜索「视频 内嵌」AND 命中 inlineVideo');
  searchNow.value = '视频 绝对不存在的词';
  searchNow.dispatchEvent(new win.Event('input', { bubbles: true }));
  eq(inlineRow.hidden, true, 'v0.3.0：任一 token 不匹配则不命中');
  searchNow.value = '';
  searchNow.dispatchEvent(new win.Event('input', { bubbles: true }));
  sr.querySelector('.xui-close').click();

  const presetClean = sr.querySelector('[data-action="presetClean"]');
  const presetMinimal = sr.querySelector('[data-action="presetMinimal"]');
  ok(!!presetClean && !!presetMinimal, 'v0.3.0：去噪分类含清爽/极简一键预设按钮');
  presetClean.click();
  ok(api.getSettings().hidePromoted && api.getSettings().hideTrends && api.getSettings().hideWhoToFollow,
    'v0.3.0：清爽模式应用去噪开关');
  eq(api.getSettings().hideSearchBar, false, 'v0.3.0：清爽模式不动搜索栏');
  presetMinimal.click();
  ok(api.getSettings().hideSearchBar && api.getSettings().hideTopBar && api.getSettings().noTimelineBorder,
    'v0.3.0：极简模式进一步隐藏搜索栏/顶栏/边框');
  win.confirm = function () { return true; };
  sr.querySelector('[data-action="resetAll"]').click();
  eq(api.getSettings().hidePromoted, false, 'v0.3.0：全局重置恢复预设改动');

  // (8) isPromoted 不误伤正文 + data-xui-promoted 属性
  const promoTxtArt = doc.createElement('article');
  promoTxtArt.setAttribute('data-testid', 'tweet');
  const pName = doc.createElement('div');
  pName.setAttribute('data-testid', 'User-Name');
  const pNameSpan = doc.createElement('span');
  pNameSpan.textContent = 'Alice';
  pName.appendChild(pNameSpan);
  const pText = doc.createElement('div');
  pText.setAttribute('data-testid', 'tweetText');
  const pTextSpan = doc.createElement('span');
  pTextSpan.textContent = 'Ad';
  pText.appendChild(pTextSpan);
  promoTxtArt.appendChild(pName);
  promoTxtArt.appendChild(pText);
  doc.body.appendChild(promoTxtArt);
  eq(api.isPromoted(promoTxtArt), false, 'v0.3.0：isPromoted 不误伤 tweetText 内的 Ad 正文');

  const promoArt = doc.createElement('article');
  promoArt.setAttribute('data-testid', 'tweet');
  const promoName = doc.createElement('div');
  promoName.setAttribute('data-testid', 'User-Name');
  const promoNameSpan = doc.createElement('span');
  promoNameSpan.textContent = 'Ad';
  promoName.appendChild(promoNameSpan);
  promoArt.appendChild(promoName);
  doc.body.appendChild(promoArt);
  eq(api.isPromoted(promoArt), true, 'v0.3.0：isPromoted 命中裸 Ad');
  const promoArt2 = doc.createElement('article');
  promoArt2.setAttribute('data-testid', 'tweet');
  const promoLeaf = doc.createElement('span');
  promoLeaf.textContent = 'Sponsored';
  promoArt2.appendChild(promoLeaf);
  doc.body.appendChild(promoArt2);
  eq(api.isPromoted(promoArt2), true, 'v0.3.0：isPromoted 命中裸 Sponsored');
  const hidePromoCb = sr.querySelector('.xui-row[data-key="hidePromoted"] input[type="checkbox"]');
  hidePromoCb.checked = true;
  hidePromoCb.dispatchEvent(new win.Event('change', { bubbles: true }));
  eq(promoArt.getAttribute('data-xui-promoted'), '1', 'v0.3.0：推广推文用 data-xui-promoted="1" 标记');
  eq(promoTxtArt.getAttribute('data-xui-promoted'), null, 'v0.3.0：正文含 Ad 的普通推文不打推广标记');
  hidePromoCb.checked = false;
  hidePromoCb.dispatchEvent(new win.Event('change', { bubbles: true }));

  // (9) 截图：origImage / 头像 _400x400 / textWithEmoji 跳过 socialContext
  const shotArt = doc.createElement('article');
  shotArt.setAttribute('data-testid', 'tweet');
  const shotText = doc.createElement('div');
  shotText.setAttribute('data-testid', 'tweetText');
  shotText.appendChild(doc.createTextNode('Hello '));
  const emojiImg = doc.createElement('img');
  emojiImg.setAttribute('alt', '😀');
  shotText.appendChild(emojiImg);
  shotText.appendChild(doc.createTextNode(' world'));
  const social = doc.createElement('span');
  social.setAttribute('data-testid', 'socialContext');
  social.textContent = 'Promoted';
  shotText.appendChild(social);
  const avWrap = doc.createElement('div');
  avWrap.setAttribute('data-testid', 'Tweet-User-Avatar');
  const avImg = doc.createElement('img');
  avImg.setAttribute('src', 'https://pbs.twimg.com/profile_images/1/avatar_normal.jpg');
  avWrap.appendChild(avImg);
  const shotPhoto = doc.createElement('div');
  shotPhoto.setAttribute('data-testid', 'tweetPhoto');
  const shotImg = doc.createElement('img');
  shotImg.setAttribute('src', 'https://pbs.twimg.com/media/SHORTSHOT?format=jpg&name=small');
  shotPhoto.appendChild(shotImg);
  shotArt.appendChild(avWrap);
  shotArt.appendChild(shotText);
  shotArt.appendChild(shotPhoto);
  doc.body.appendChild(shotArt);
  const shotData = api.extractTweetCardData(shotArt);
  ok(shotData.text.indexOf('Hello') === 0 && shotData.text.indexOf('😀') >= 0 && shotData.text.indexOf('world') >= 0,
    'v0.3.0：截图正文保留 <img alt> 表情', show(shotData.text));
  eq(shotData.text.indexOf('Promoted'), -1, 'v0.3.0：截图正文跳过 socialContext');
  ok(/_400x400\.jpg$/.test(shotData.avatarUrl), 'v0.3.0：截图头像 _normal 换 _400x400', shotData.avatarUrl);
  ok(shotData.images[0] && shotData.images[0].indexOf('name=orig') >= 0,
    'v0.3.0：截图图片改用 origImage 原图地址', show(shotData.images));

  // (10) HLS 提示框增加复制 ffmpeg 命令按钮
  api.showHlsInfo('https://video.twimg.com/x/playlist.m3u8');
  const hlsBox = sr.querySelector('.xui-hlsinfo');
  ok(!!hlsBox && !!hlsBox.querySelector('.xui-hlscmd'), 'v0.3.0：HLS 提示框含「复制 ffmpeg 命令」按钮');
  if (hlsBox && hlsBox.querySelector('.xui-hlsclose')) hlsBox.querySelector('.xui-hlsclose').click();

  // (11) teardownPaused 不删除原生内联 style
  const pm = doc.createElement('main');
  pm.setAttribute('role', 'main');
  const pw = doc.createElement('div');
  const ppc = doc.createElement('div');
  ppc.setAttribute('data-testid', 'primaryColumn');
  pw.style.setProperty('width', '777px');
  pw.style.setProperty('max-width', '888px');
  ppc.style.setProperty('width', '600px');
  ppc.style.setProperty('flex', '1 1 auto');
  pw.appendChild(ppc);
  pm.appendChild(pw);
  doc.body.appendChild(pm);
  api.markWideAncestors();
  ok(pw.classList.contains('xui-wide-host'), 'v0.3.0：暂停前祖先已标记 wide-host');
  api.teardownPaused();
  eq(pw.style.width, '777px', 'v0.3.0：teardownPaused 不删 .xui-wide-host 原生内联 width');
  eq(pw.style.maxWidth, '888px', 'v0.3.0：teardownPaused 不删 .xui-wide-host 原生内联 max-width');
  eq(ppc.style.width, '600px', 'v0.3.0：teardownPaused 不删 primaryColumn 原生内联 width');
  eq(ppc.style.flex, '1 1 auto', 'v0.3.0：teardownPaused 不删 primaryColumn 原生内联 flex');
  eq(pw.classList.contains('xui-wide-host'), false, 'v0.3.0：teardownPaused 仍移除 wide-host 类');
  api.apply();
  pm.remove();

  // (12) previewApply 暂停时也 syncOutputs
  const fontRow = sr.querySelector('.xui-row[data-key="fontScale"]');
  const fontInput = fontRow.querySelector('input[type="range"]');
  const fontOut = fontRow.querySelector('.xui-out');
  api.setPaused(true);
  await setRange(fontInput, 130);
  eq(fontOut.textContent, '130%', 'v0.3.0：暂停时拖动仍更新数值显示');
  await setRange(fontInput, 115, { full: true });
  api.setPaused(false);
  await wait(30);

  // (13) importJson 导入 paused:true 时 teardown 并同步 UI
  const fileInput = sr.querySelector('.xui-file');
  const cfgFile = new win.File([JSON.stringify({ paused: true, fontScale: 120 })], 'cfg.json', { type: 'application/json' });
  try {
    Object.defineProperty(fileInput, 'files', { value: [cfgFile], configurable: true });
  } catch (e) { /* ignore */ }
  win.confirm = function () { return true; };
  fileInput.dispatchEvent(new win.Event('change', { bubbles: true }));
  await wait(120);
  eq(api.getSettings().paused, true, 'v0.3.0：importJson 导入 paused:true 生效');
  eq(doc.getElementById('xui-style').textContent, '', 'v0.3.0：importJson 导入 paused:true 触发 teardownPaused（样式清空）');
  const pausedCb2 = sr.querySelector('.xui-cat[data-cat="advanced"] .xui-row[data-key="paused"] input[type="checkbox"]');
  eq(pausedCb2.checked, true, 'v0.3.0：importJson 后暂停开关 UI 同步');
  api.setPaused(false);
  await wait(30);

  // (14) onDocumentClickCapture 暂停直接返回
  const blockRow = sr.querySelector('.xui-row[data-key="blockAdVideoLinks"] input[type="checkbox"]');
  blockRow.checked = true;
  blockRow.dispatchEvent(new win.Event('change', { bubbles: true }));
  const adArt = doc.createElement('article');
  adArt.setAttribute('data-testid', 'tweet');
  adArt.setAttribute('data-xui-promoted', '1');
  const adLink = doc.createElement('a');
  adLink.href = 'https://example.com/ad';
  adLink.textContent = 'ad';
  adArt.appendChild(adLink);
  doc.body.appendChild(adArt);
  api.setPaused(true);
  const evPaused = new win.MouseEvent('click', { bubbles: true, cancelable: true });
  adLink.dispatchEvent(evPaused);
  eq(evPaused.defaultPrevented, false, 'v0.3.0：暂停时 onDocumentClickCapture 直接返回不拦截广告链接');
  api.setPaused(false);
  await wait(10);
  adArt.setAttribute('data-xui-promoted', '1');
  const evNormal = new win.MouseEvent('click', { bubbles: true, cancelable: true });
  adLink.dispatchEvent(evNormal);
  ok(evNormal.defaultPrevented, 'v0.3.0：恢复后 blockAdVideoLinks 仍拦截推广外链');
  blockRow.checked = false;
  blockRow.dispatchEvent(new win.Event('change', { bubbles: true }));
  adArt.remove();

  // (15) 观察器覆盖 #layers；既有 article 内部新增节点也补按钮；溢出后全量补扫
  const layers = doc.createElement('div');
  layers.id = 'layers';
  doc.body.appendChild(layers);
  api.tick();
  const layerArt = doc.createElement('article');
  layerArt.setAttribute('data-testid', 'tweet');
  const layerPhoto = doc.createElement('div');
  layerPhoto.setAttribute('data-testid', 'tweetPhoto');
  layerPhoto.appendChild(doc.createElement('img'));
  layerArt.appendChild(layerPhoto);
  const layerGroup = doc.createElement('div');
  layerGroup.setAttribute('role', 'group');
  const layerReply = doc.createElement('div');
  layerReply.setAttribute('data-testid', 'reply');
  layerGroup.appendChild(layerReply);
  layerArt.appendChild(layerGroup);
  layers.appendChild(layerArt);
  await wait(90);
  ok(!!layerArt.querySelector('.xui-act-group') && !!layerArt.querySelector('.xui-shot-btn'),
    'v0.5.0：观察 #layers 内新增推文自动补操作栏按钮与 .xui-act-group');
  eq(layerArt.querySelectorAll('.xui-dl-btn').length, 0, 'v0.5.0：#layers 内新增推文媒体盒也零注入');
  layers.remove();
  api.tick();
  await wait(20);

  const rerenderArt = doc.createElement('article');
  rerenderArt.setAttribute('data-testid', 'tweet');
  const rerGroup = doc.createElement('div');
  rerGroup.setAttribute('role', 'group');
  const rerReply = doc.createElement('div');
  rerReply.setAttribute('data-testid', 'reply');
  rerGroup.appendChild(rerReply);
  rerenderArt.appendChild(rerGroup);
  doc.body.appendChild(rerenderArt);
  api.scanNow();
  ok(!!rerenderArt.querySelector('.xui-shot-btn'), 'v0.3.0：初始注入截图按钮');
  rerenderArt.querySelector('.xui-shot-btn').remove();
  const rerNew = doc.createElement('div');
  rerNew.textContent = 'rerender';
  rerGroup.appendChild(rerNew);
  await wait(90);
  ok(!!rerenderArt.querySelector('.xui-shot-btn'), 'v0.3.0：既有 article 内部新增节点被漏扫后自动补回操作栏按钮');

  const overflowArt = doc.createElement('article');
  overflowArt.setAttribute('data-testid', 'tweet');
  const overflowGroup = doc.createElement('div');
  overflowGroup.setAttribute('role', 'group');
  const overflowReply = doc.createElement('div');
  overflowReply.setAttribute('data-testid', 'reply');
  overflowGroup.appendChild(overflowReply);
  overflowArt.appendChild(overflowGroup);
  const overflowDummies = [];
  doc.body.appendChild(overflowArt);
  for (let i = 0; i < 1010; i++) {
    const d = doc.createElement('div');
    d.className = 'xui-test-dummy';
    overflowDummies.push(d);
    doc.body.appendChild(d);
  }
  await wait(180);
  ok(!!overflowArt.querySelector('.xui-shot-btn'), 'v0.5.0：队列溢出截断后经 overflowArts 精准补扫仍补上按钮');
  overflowDummies.forEach(function (d) { try { d.remove(); } catch (e) { /* ignore */ } });

  // 清理测试节点
  [anchorArt, staleArt, mixArt, nestArt, multiVidArt, promoTxtArt, promoArt, promoArt2,
    shotArt, rerenderArt, overflowArt].forEach(function (n) { try { n.remove(); } catch (e) { /* ignore */ } });
}

// ===================== v0.4.0 收尾回归 =====================
async function v040Runtime(api, win, sr, h) {
  const doc = win.document;
  const { wait } = h;

  // ① 体积门禁
  const lineCount = RAW_CODE.replace(/\r\n/g, '\n').split('\n').length - (RAW_CODE.endsWith('\n') ? 1 : 0);
  ok(lineCount > 0, 'v0.5.3：脚本非空', '实际 ' + lineCount);

  // ② 性能微基准（按需快照不依赖常驻表）
  const panelEl = sr.querySelector('.xui-panel');
  if (!panelEl.hidden) sr.querySelector('.xui-close').click();
  await wait(20);
  api.apply();
  const rootStyle = doc.documentElement.style;
  const rootCls = doc.documentElement.classList;
  let varWrites = 0, classWrites = 0;
  const origSet = rootStyle.setProperty;
  const origToggle = rootCls.toggle;
  const a0 = process.hrtime.bigint();
  try {
    Object.defineProperty(rootStyle, 'setProperty', {
      configurable: true,
      value: function () { varWrites += 1; return origSet.apply(this, arguments); },
    });
    Object.defineProperty(rootCls, 'toggle', {
      configurable: true,
      value: function () { classWrites += 1; return origToggle.apply(this, arguments); },
    });
    for (let i = 0; i < 100; i++) api.apply();
  } finally {
    try { delete rootStyle.setProperty; } catch (e) { /* ignore */ }
    try { delete rootCls.toggle; } catch (e) { /* ignore */ }
  }
  const applyMs = Number(process.hrtime.bigint() - a0) / 1e6;
  eq(varWrites, 0, 'v0.4.0：100 次重复 apply() 零冗余 --xui-* 变量写入');
  eq(classWrites, 0, 'v0.4.0：100 次重复 apply() 零冗余 html 类切换');
  ok(applyMs < 500, 'v0.4.0：100 次重复 apply() 极快（< 500ms）', '实际 ' + applyMs.toFixed(3) + 'ms');

  // ③ v0.3.1/v0.4.0：操作栏紧凑托盘 .xui-act-tray 与宽列多图 upgradePhotoQuality
  const setCb = (key, checked) => {
    const cb = sr.querySelector('.xui-row[data-key="' + key + '"] input[type="checkbox"]');
    if (cb && cb.checked !== checked) { cb.checked = checked; cb.dispatchEvent(new win.Event('change', { bubbles: true })); }
  };
  setCb('copyButtons', true);
  setCb('screenshotButton', true);
  setCb('downloadButtons', true);
  const trayArt = doc.createElement('article');
  trayArt.setAttribute('data-testid', 'tweet');
  for (let i = 0; i < 2; i++) {
    const p = doc.createElement('div');
    p.setAttribute('data-testid', 'tweetPhoto');
    const im = doc.createElement('img');
    im.setAttribute('src', 'https://pbs.twimg.com/media/TRAY' + i + '.jpg?name=small');
    p.appendChild(im);
    trayArt.appendChild(p);
  }
  const trayGroup = doc.createElement('div');
  trayGroup.setAttribute('role', 'group');
  const trayReply = doc.createElement('div');
  trayReply.setAttribute('data-testid', 'reply');
  trayGroup.appendChild(trayReply);
  trayArt.appendChild(trayGroup);
  doc.body.appendChild(trayArt);
  api.scanNow();
  const tray = trayGroup.querySelector(':scope > .xui-act-tray');
  ok(!!tray, 'v0.4.0：操作栏按钮收进统一 .xui-act-tray 托盘');
  ok(!!tray && !!tray.querySelector('.xui-dl-all') && !!tray.querySelector('.xui-copy-btn') && !!tray.querySelector('.xui-shot-btn'),
    'v0.4.0：全部下载/复制/截图按钮均在托盘内');
  eq(tray ? tray.querySelectorAll('button').length : 0, 3, 'v0.4.0：托盘内 3 个操作栏按钮无外溢');
  trayArt.remove();
  setCb('copyButtons', false);

  // v0.5.0：缩略图改为预加载成功后再替换；jsdom 不加载图片，这里用同步 onload 的 Image 替身模拟加载成功
  const OrigImageCtor = win.Image;
  function FakePreloadImage() {
    this.onload = null; this.onerror = null; this._src = '';
    Object.defineProperty(this, 'src', {
      configurable: true,
      get() { return this._src; },
      set(v) {
        this._src = String(v);
        const self = this;
        setTimeout(function () { if (typeof self.onload === 'function') self.onload(); }, 0);
      },
    });
  }
  win.Image = FakePreloadImage;
  try {
    const gridArt = doc.createElement('article');
    gridArt.setAttribute('data-testid', 'tweet');
    const gridBox = doc.createElement('div');
    const names = ['360x360', 'small', 'orig', '240x240'];
    names.forEach(function (nm, i) {
      const p = doc.createElement('div');
      p.setAttribute('data-testid', 'tweetPhoto');
      const im = doc.createElement('img');
      im.setAttribute('src', 'https://pbs.twimg.com/media/Q' + (i + 1) + '?format=jpg&name=' + nm);
      p.appendChild(im);
      if (i === 0) {
        const bg = doc.createElement('div');
        bg.style.backgroundImage = 'url("https://pbs.twimg.com/media/BG1?name=360x360")';
        p.appendChild(bg);
      }
      gridBox.appendChild(p);
    });
    gridArt.appendChild(gridBox);
    doc.body.appendChild(gridArt);
    api.applyMediaGrid();
    await wait(30);
    ok(gridBox.classList.contains('xui-mg'), 'v0.4.0：4 图容器进入九宫格以供缩略图升清');
    const qSrc = Array.from(gridBox.querySelectorAll('img')).map((im) => im.getAttribute('src') || '');
    ok(/name=medium$/.test(qSrc[0]), 'v0.5.0：360x360 缩略图预加载成功后升级为 medium', qSrc[0]);
    ok(/name=medium$/.test(qSrc[1]), 'v0.5.0：small 缩略图预加载成功后升级为 medium', qSrc[1]);
    ok(/name=orig$/.test(qSrc[2]), 'v0.4.0：orig 原图保持不变', qSrc[2]);
    ok(/name=medium$/.test(qSrc[3]), 'v0.5.0：240x240 缩略图预加载成功后升级为 medium', qSrc[3]);
    const bgDiv = gridBox.querySelector('div[style*="pbs.twimg.com/media/"]');
    ok(!!bgDiv && bgDiv.style.backgroundImage.indexOf('name=medium') >= 0,
      'v0.5.0：背景图 360x360 预加载成功后同样升级为 medium', bgDiv && bgDiv.style.backgroundImage);
    gridArt.remove();
  } finally {
    win.Image = OrigImageCtor;
  }

  // ④ 边界条件回归
  const fileInput = sr.querySelector('.xui-file');
  let importClickCount = 0;
  const origFileClick = fileInput.click;
  fileInput.click = function () { importClickCount += 1; };
  sr.querySelector('.xui-import').click();
  eq(importClickCount, 1, 'v0.4.0：底栏「导入设置」按钮经事件委托打开文件选择');
  fileInput.click = origFileClick;

  win.confirm = function () { return true; };
  const beforeBad = JSON.stringify(api.getSettings());
  let asyncErr = 0;
  const onWinError = function () { asyncErr += 1; };
  win.addEventListener('error', onWinError);
  async function dispatchImport(text) {
    const f = new win.File([text], 'bad.json', { type: 'application/json' });
    try { Object.defineProperty(fileInput, 'files', { value: [f], configurable: true }); } catch (e) { /* ignore */ }
    fileInput.dispatchEvent(new win.Event('change', { bubbles: true }));
    await wait(120);
  }
  try {
    await dispatchImport('{bad json');
    eq(JSON.stringify(api.getSettings()), beforeBad, 'v0.4.0：损坏 JSON 导入不改变现有设置');
    ok(Array.from(sr.querySelectorAll('.xui-toast')).some((t) => (t.textContent || '').indexOf('导入失败') >= 0),
      'v0.4.0：损坏 JSON 导入给出失败提示且不崩溃');
    await dispatchImport('[]');
    eq(JSON.stringify(api.getSettings()), beforeBad, 'v0.4.0：非对象 JSON 导入同样拒绝并保持设置');
  } finally {
    win.removeEventListener('error', onWinError);
  }
  eq(asyncErr, 0, 'v0.4.0：损坏 JSON 导入无未捕获异步错误');

  const vcEmpty = new VirtualConsole();
  vcEmpty.on('jsdomError', () => {});
  const domEmpty = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'https://x.com/home',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole: vcEmpty,
  });
  let emptyThrew = null;
  try { domEmpty.window.eval(CODE); } catch (e) { emptyThrew = e; }
  eq(emptyThrew, null, 'v0.4.0：空 DOM 装载不抛错');
  const eapi = domEmpty.window.__xuiEnhancer;
  ok(!!eapi && typeof eapi.apply === 'function', 'v0.4.0：空 DOM 下公开接口可用');
  let emptyCallThrew = null;
  try {
    if (eapi) {
      eapi.apply(); eapi.scanNow(); eapi.applyMediaGrid(); eapi.markWideAncestors();
      eapi.collectColDiag(); eapi.measureNavWidth(); eapi.onRoute();
    }
  } catch (e) { emptyCallThrew = e; }
  eq(emptyCallThrew, null, 'v0.4.0：空 DOM 下核心 API 调用不抛错');
  await wait(60);
  try { domEmpty.window.close(); } catch (e) { /* ignore */ }
}

// ===================== v0.2.8 运行时回归 =====================
async function v028Runtime(api, win, sr, h) {
  const doc = win.document;
  const { makeTweet, raf, wait, setRange, colRng } = h;
  await wait(120);

  // ---- (1) v0.2.9：彻底移除整页/容器级 zoom，改为内容叶级缩放 + 操作栏解除 425px ----
  const styleText = doc.getElementById('xui-style').textContent;
  ok(styleText.indexOf('#layers{ zoom:') < 0 && styleText.indexOf('width: 100vw !important; }') < 0,
    'v0.2.9：样式表删除 #layers 反向缩放/宽度改写');
  ok(!/#react-root\{[^}]*zoom\s*:/.test(styleText), 'v0.2.9：样式表删除 #react-root 整页 zoom');
  ok(/\[data-testid="primaryColumn"\]\{[^}]*width:min\(calc\(var\(--xui-col, 900\) \* 1px\), 100%\) !important;/.test(styleText),
    'v0.2.9：样式表 primaryColumn 采用纯 CSS min(--xui-col,100%)');
  ok(/\[data-testid="primaryColumn"\] \[data-testid="tweetText"\][^{]*\{[^}]*zoom:var\(--xui-fs-main, 1\) !important;/.test(styleText),
    'v0.2.9：样式表含主列内容叶级缩放 --xui-fs-main');
  ok(styleText.indexOf('header[role="banner"] nav [dir="auto"]:not([dir="auto"] [dir="auto"]),') >= 0 &&
    styleText.indexOf('header[role="banner"] nav a[aria-label] div[dir]:not([dir] [dir]){ zoom:var(--xui-gs, 1) !important; }') >= 0,
    'v0.3.0：左侧导航文本叶级缩放 --xui-gs（排除嵌套）');
  ok(styleText.indexOf('[data-testid="sidebarColumn"] [dir="auto"]:not([dir="auto"] [dir="auto"]){ zoom:var(--xui-fs-sidebar, 1) !important; }') >= 0,
    'v0.3.0：右侧栏文本叶级缩放 --xui-fs-sidebar（防嵌套叠乘）');
  ok(styleText.indexOf('[role="dialog"] [data-testid="tweetText"]:not([data-testid="primaryColumn"] *, [data-testid="tweetText"] *, [dir="auto"] [dir="auto"])') >= 0 &&
    styleText.indexOf('zoom:var(--xui-fs-modal, 1) !important; }') >= 0,
    'v0.5.0：弹窗内文本叶级缩放 --xui-fs-modal（排除嵌套子树）');
  ok(!/\[data-testid="tweetText"\][^{]*\{[^}]*width\s*:\s*100%/.test(styleText),
    'v0.2.9：叶级缩放不对内容块强写 width:100%');
  ok(styleText.indexOf('article[data-testid="tweet"] .xui-act-group { max-width:none !important; width:100% !important; }') >= 0 &&
    styleText.indexOf(':has(') < 0,
    'v0.5.0：样式表操作栏 425px 解除改用 .xui-act-group（零 :has）');
  ok(styleText.indexOf('html.xui-hide-trends:not(.xui-route-search) .xui-sidebar-host,') >= 0 &&
    styleText.indexOf('html.xui-no-sidebar .xui-sidebar-host{ display:none !important; }') >= 0,
    'v0.5.12：样式表在 hideTrends 与无侧栏模式隐藏右栏（搜索路由豁免）');
  ok(styleText.indexOf('main[role="main"]{ justify-content:center') < 0 &&
    styleText.indexOf('html.xui-no-sidebar [data-testid="primaryColumn"]{ margin-left:auto !important; margin-right:auto !important; }') >= 0,
    'v0.5.12：样式表以水平 margin:auto 居中主列');
  ok(styleText.indexOf('html.xui-hide-topbar [data-testid="TopBarContainer"]{ position:static !important; }') >= 0,
    'v0.2.8：样式表 hideTopBar 用 position:static');
  ok(styleText.indexOf('display: none !important; }\nhtml.xui-no-border') < 0, 'v0.2.8：hideTopBar 不再 display:none');
  ok(styleText.indexOf('.xui-mg[data-expanded="1"] .xui-mg-cell{ aspect-ratio:1/1 !important; height:auto !important; }') >= 0,
    'v0.5.2：展开态格高 auto');

  // ---- (2) 弹窗倍率覆盖落到 --xui-fs-modal（未覆盖为 1，开启后 1.2） ----
  eq(doc.documentElement.style.getPropertyValue('--xui-fs-modal'), '1', 'v0.2.9：未开覆盖时 --xui-fs-modal=1');
  sr.querySelector('.xui-navitem[data-cat="read"]').click();
  const modalRow = sr.querySelector('.xui-row[data-region="modal"]');
  const modalCb = modalRow.querySelector('.xui-ov');
  const modalRng = modalRow.querySelector('.xui-ovrange');
  modalCb.checked = true;
  modalCb.dispatchEvent(new win.Event('change', { bubbles: true }));
  await setRange(modalRng, 120, { full: true });
  approx(parseFloat(doc.documentElement.style.getPropertyValue('--xui-fs-modal')), 1.2,
    'v0.2.9：开启弹窗覆盖后 --xui-fs-modal=1.2', 1e-6);
  modalRow.querySelector('.xui-revert').click();
  eq(doc.documentElement.style.getPropertyValue('--xui-fs-modal'), '1', 'v0.2.9：复原后 --xui-fs-modal 回到 1');

  // ---- (3) 引用推文 / 外链卡片媒体排除 ----
  function mkImgTweet(withCard) {
    const art = doc.createElement('article');
    art.setAttribute('data-testid', 'tweet');
    const photo = doc.createElement('div');
    photo.setAttribute('data-testid', 'tweetPhoto');
    const img = doc.createElement('img');
    img.src = 'https://pbs.twimg.com/media/MAIN?name=small';
    photo.appendChild(img);
    art.appendChild(photo);
    if (withCard) {
      const card = doc.createElement('div');
      card.setAttribute('data-testid', 'card.wrapper');
      const qphoto = doc.createElement('div');
      qphoto.setAttribute('data-testid', 'tweetPhoto');
      const qimg = doc.createElement('img');
      qimg.src = 'https://pbs.twimg.com/media/QUOTED?name=small';
      qphoto.appendChild(qimg);
      card.appendChild(qphoto);
      art.appendChild(card);
    }
    doc.body.appendChild(art);
    return art;
  }
  const qArt = mkImgTweet(true);
  eq(api.ownMediaBoxes(qArt).length, 1, 'v0.2.8：ownMediaBoxes 排除外链卡片内的媒体');
  eq(api.ownPhotos(qArt).length, 1, 'v0.2.8：ownPhotos 排除外链卡片内的图片');
  const qMedia = api.extractMedia(qArt);
  eq(qMedia.length, 1, 'v0.2.8：extractMedia 不把引用推文的图算进主推文');
  ok(qMedia[0] && qMedia[0].url.indexOf('MAIN') >= 0, 'v0.2.8：extractMedia 只取本体媒体');
  const qCard = qArt.querySelector('[data-testid="card.wrapper"]');
  api.scanNow();
  eq(qCard.querySelectorAll('.xui-dl-btn').length, 0, 'v0.2.8：卡片内媒体不注入下载按钮');
  eq(qArt.querySelectorAll('.xui-dl-btn').length, 0, 'v0.5.0：本体媒体也不注入 .xui-dl-btn（改悬浮按钮）');

  // 引用卡片内的 role=link 同样排除
  const linkArt = doc.createElement('article');
  linkArt.setAttribute('data-testid', 'tweet');
  const linkWrap = doc.createElement('div');
  linkWrap.setAttribute('role', 'link');
  const linkText = doc.createElement('div');
  linkText.setAttribute('data-testid', 'tweetText');
  linkText.textContent = '引用推文正文';
  const linkPhoto = doc.createElement('div');
  linkPhoto.setAttribute('data-testid', 'tweetPhoto');
  linkWrap.appendChild(linkText);
  linkWrap.appendChild(linkPhoto);
  linkArt.appendChild(linkWrap);
  doc.body.appendChild(linkArt);
  eq(api.ownMediaBoxes(linkArt).length, 0, 'v0.2.8：div[role="link"] 内的引用推文媒体被排除');
  // v0.5.3：纯媒体轮播 slide 的 div[role="link"] 放行
  const slideArt = doc.createElement('article');
  slideArt.setAttribute('data-testid', 'tweet');
  const slideWrap = doc.createElement('div');
  slideWrap.setAttribute('role', 'link');
  const slidePhoto = doc.createElement('div');
  slidePhoto.setAttribute('data-testid', 'tweetPhoto');
  slideWrap.appendChild(slidePhoto);
  slideArt.appendChild(slideWrap);
  doc.body.appendChild(slideArt);
  eq(api.ownMediaBoxes(slideArt).length, 1, 'v0.5.3：纯媒体轮播 slide 的 div[role="link"] 不误排除');
  slideArt.remove();

  // ---- (4) tweetMeta 优先 User-Name 内的推文链接 ----
  const metaArt = doc.createElement('article');
  metaArt.setAttribute('data-testid', 'tweet');
  const nameRow = doc.createElement('div');
  nameRow.setAttribute('data-testid', 'User-Name');
  const nameLink = doc.createElement('a');
  nameLink.setAttribute('href', '/carol/status/4242?s=20&t=zz');
  nameRow.appendChild(nameLink);
  const cardWrap = doc.createElement('div');
  cardWrap.setAttribute('data-testid', 'card.wrapper');
  const quotedLink = doc.createElement('a');
  quotedLink.setAttribute('href', '/dave/status/9');
  cardWrap.appendChild(quotedLink);
  metaArt.appendChild(nameRow);
  metaArt.appendChild(cardWrap);
  doc.body.appendChild(metaArt);
  const meta = api.tweetMeta(metaArt);
  eq(meta.id, '4242', 'v0.2.8：tweetMeta 优先 User-Name 内的推文链接（非引用推文）');
  eq(meta.user, 'carol', 'v0.2.8：tweetMeta 取用户名');

  // ---- (5) 视频媒体 ID：从 poster / variant URL 提取 ----
  eq(api.mediaNumFromUrl('https://pbs.twimg.com/ext_tw_video_thumb/222/pu/img/b.jpg'), '222',
    'v0.2.8：从 poster 取媒体数字 ID');
  eq(api.mediaNumFromUrl('https://pbs.twimg.com/amplify_video_thumb/333/img/x.jpg'), '333',
    'v0.2.8：支持 amplify_video_thumb');
  eq(api.mediaNumFromUrl('https://video.twimg.com/ext_tw_video/444/vid/a.mp4'), '444',
    'v0.5.5：支持从视频直链提取媒体 ID');

  // ---- (6) 拖动预览 vs 松手完整应用 ----
  await wait(320); // 先把可能挂起的 MutationObserver 防抖定时器放掉
  const t3 = makeTweet(3);
  await wait(40); // 等增量观察器先处理新增节点（v0.3.0 观察 body 时）
  api.scanNow();
  ok(t3.box.classList.contains('xui-mg'), 'v0.2.8：预览前九宫格已应用');
  t3.box.classList.remove('xui-mg');
  await setRange(colRng, 780);
  eq(t3.box.classList.contains('xui-mg'), false, 'v0.2.8：拖动中（input）不跑 scanDynamic，不重打九宫格');
  ok(isFinite(parseFloat(doc.documentElement.style.getPropertyValue('--xui-col'))),
    'v0.2.8：拖动中（input）仍即时更新 --xui-col');
  await setRange(colRng, 780, { full: true });
  eq(api.getSettings().colWidth, 780, 'v0.5.0：松手（change）把列宽写入设置');
  eq(t3.box.classList.contains('xui-mg'), false, 'v0.5.0：CSS-only 列宽变更走快路径，不触发 scanDynamic 重打九宫格');
  api.scanNow();
  ok(t3.box.classList.contains('xui-mg'), 'v0.5.0：显式 scanNow 仍能补回九宫格');

  // ---- (7) chips 快捷档位 ----
  sr.querySelector('.xui-navitem[data-cat="width"]').click();
  const chipRow = sr.querySelector('.xui-row[data-kind="chips"][data-key="colWidth"]');
  ok(!!chipRow && chipRow.querySelectorAll('.xui-chip').length === 5, 'v0.2.8：列宽 5 个快捷档位');
  const chip1100 = chipRow.querySelector('.xui-chip[data-val="1100"]');
  chip1100.click();
  eq(api.getSettings().colWidth, 1100, 'v0.2.8：点「广角 1100」写入设置');
  eq(colRng.value, '1100', 'v0.2.8：滑块同步到档位值');
  eq(chip1100.getAttribute('data-active'), 'true', 'v0.2.8：档位按钮高亮');
  const fontChips = sr.querySelector('.xui-row[data-kind="chips"][data-key="fontScale"]');
  ok(!!fontChips && fontChips.querySelectorAll('.xui-chip').length === 3, 'v0.2.8：字号 3 个快捷档位');

  // ---- (8) 快捷键：Alt+, / Alt+[ ] / 守卫 ----
  const panelEl = sr.querySelector('.xui-panel');
  if (!panelEl.hidden) sr.querySelector('.xui-close').click();
  const key = (opts) => doc.dispatchEvent(new win.KeyboardEvent('keydown', Object.assign({ bubbles: true }, opts)));
  key({ key: ',', code: 'Comma', altKey: true });
  eq(panelEl.hidden, false, 'v0.2.8：Alt+, 打开面板');
  key({ key: ',', code: 'Comma', altKey: true });
  eq(panelEl.hidden, true, 'v0.2.8：Alt+, 再按收起面板');
  const beforeW = api.getSettings().colWidth;
  key({ key: ']', code: 'BracketRight', altKey: true });
  eq(api.getSettings().colWidth, 1300, 'v0.2.8：Alt+] 切到更宽档位 1300');
  key({ key: '[', code: 'BracketLeft', altKey: true });
  eq(api.getSettings().colWidth, beforeW, 'v0.2.8：Alt+[ 切回原档位');
  key({ key: ',', code: 'Comma', altKey: true, isComposing: true });
  eq(panelEl.hidden, true, 'v0.2.8：输入法组合中不抢快捷键');
  key({ key: ',', code: 'Comma', altKey: true, shiftKey: true });
  eq(panelEl.hidden, false, 'v0.2.8：Alt+, 可再次打开');
  const fontSizeBefore = api.getSettings().fontScale;
  key({ key: 'ArrowUp', code: 'ArrowUp', altKey: true });
  eq(api.getSettings().fontScale, Math.min(150, fontSizeBefore + 5), 'v0.2.8：Alt+↑ 仍可改字号');
  key({ key: 'ArrowDown', code: 'ArrowDown', altKey: true });
  // 在输入框里打字不触发快捷键
  const searchBox = sr.querySelector('.xui-search');
  searchBox.focus();
  searchBox.dispatchEvent(new win.KeyboardEvent('keydown', { key: ',', code: 'Comma', altKey: true, bubbles: true }));
  eq(panelEl.hidden, false, 'v0.2.8：焦点在输入框时不触发 Alt+,');
  sr.querySelector('.xui-close').click();

  // ---- (9) copyButtons：纯净链接 / Markdown 引用 ----
  sr.querySelector('.xui-navitem[data-cat="media"]').click();
  const mediaCat = sr.querySelector('.xui-cat[data-cat="media"]');
  const copyCb = mediaCat.querySelector('.xui-row[data-key="copyButtons"] input[type="checkbox"]');
  copyCb.checked = true;
  copyCb.dispatchEvent(new win.Event('change', { bubbles: true }));
  eq(api.getSettings().copyButtons, true, 'v0.2.8：copyButtons 开关写入设置');

  const cArt = doc.createElement('article');
  cArt.setAttribute('data-testid', 'tweet');
  const cName = doc.createElement('div');
  cName.setAttribute('data-testid', 'User-Name');
  const cUser = doc.createElement('a');
  cUser.setAttribute('href', '/alice');
  cUser.textContent = '@alice';
  const cTime = doc.createElement('a');
  cTime.setAttribute('href', '/alice/status/12345?s=20&t=abc');
  cName.appendChild(cUser);
  cName.appendChild(cTime);
  const cText = doc.createElement('div');
  cText.setAttribute('data-testid', 'tweetText');
  cText.textContent = '第一行\n第二行';
  const cGroup = doc.createElement('div');
  cGroup.setAttribute('role', 'group');
  const cReply = doc.createElement('div');
  cReply.setAttribute('data-testid', 'reply');
  cGroup.appendChild(cReply);
  cArt.appendChild(cName);
  cArt.appendChild(cText);
  cArt.appendChild(cGroup);
  doc.body.appendChild(cArt);
  api.scanNow();
  const copyBtn = cGroup.querySelector('.xui-copy-btn');
  ok(!!copyBtn, 'v0.2.8：开启后操作栏出现复制按钮');
  ok(!!copyBtn && !!copyBtn.querySelector('svg'), 'v0.2.8：复制按钮用内联 SVG 图标');

  const copied = [];
  try {
    Object.defineProperty(win.navigator, 'clipboard', {
      value: { writeText: (t) => { copied.push(String(t)); return Promise.resolve(); } },
      configurable: true,
    });
  } catch (e) { /* ignore */ }
  copyBtn.click();
  await wait(20);
  eq(copied[0], 'https://x.com/alice/status/12345', 'v0.2.8：单击复制纯净链接（去掉 s/t）');
  copied.length = 0;
  copyBtn.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
  await wait(20);
  const quote = copied[0] || '';
  ok(quote.indexOf('> 第一行') === 0, 'v0.2.8：Shift+单击复制 Markdown 引用正文', show(quote));
  ok(/@alice \(https:\/\/x\.com\/alice\/status\/12345\)$/.test(quote), 'v0.2.8：Markdown 引用含 @用户 与纯净链接', show(quote));
  eq(api.cleanUrl('https://twitter.com/a/status/1?s=20&t=x'), 'https://twitter.com/a/status/1', 'v0.2.8：cleanUrl 去追踪参数');
  eq(api.isEditable(doc.body), false, 'v0.2.8：isEditable 对 body 为假');
  eq(api.isEditable(searchBox), true, 'v0.2.8：isEditable 对输入框为真');

  // 关闭后按钮应被移除
  copyCb.checked = false;
  copyCb.dispatchEvent(new win.Event('change', { bubbles: true }));
  api.scanNow();
  eq(cGroup.querySelectorAll('.xui-copy-btn').length, 0, 'v0.2.8：关闭 copyButtons 后移除复制按钮');

  // ---- (9b) 推文截图：数据提取 / 换行 / 按钮注入与关闭移除 ----
  const sArt = doc.createElement('article');
  sArt.setAttribute('data-testid', 'tweet');
  const sName = doc.createElement('div');
  sName.setAttribute('data-testid', 'User-Name');
  const sDisp = doc.createElement('span');
  sDisp.textContent = '张三';
  const sHandle = doc.createElement('a');
  sHandle.setAttribute('href', '/zhangsan');
  sHandle.textContent = '@zhangsan';
  sName.appendChild(sDisp);
  sName.appendChild(sHandle);
  const sText = doc.createElement('div');
  sText.setAttribute('data-testid', 'tweetText');
  sText.textContent = '主推文正文测试';
  const sPhoto = doc.createElement('div');
  sPhoto.setAttribute('data-testid', 'tweetPhoto');
  const sImg = doc.createElement('img');
  sImg.setAttribute('src', 'https://pbs.twimg.com/media/MAIN_SHOT.jpg');
  sPhoto.appendChild(sImg);
  const sQuoteBox = doc.createElement('div');
  sQuoteBox.setAttribute('role', 'link');
  const sQuoteText = doc.createElement('div');
  sQuoteText.setAttribute('data-testid', 'tweetText');
  sQuoteText.textContent = '引用推文正文';
  const sQuotePhoto = doc.createElement('div');
  sQuotePhoto.setAttribute('data-testid', 'tweetPhoto');
  const sQuoteImg = doc.createElement('img');
  sQuoteImg.setAttribute('src', 'https://pbs.twimg.com/media/QUOTED_SHOT.jpg');
  sQuotePhoto.appendChild(sQuoteImg);
  sQuoteBox.appendChild(sQuoteText);
  sQuoteBox.appendChild(sQuotePhoto);
  const sGroup = doc.createElement('div');
  sGroup.setAttribute('role', 'group');
  const sReply = doc.createElement('div');
  sReply.setAttribute('data-testid', 'reply');
  sGroup.appendChild(sReply);
  sArt.appendChild(sName);
  sArt.appendChild(sText);
  sArt.appendChild(sPhoto);
  sArt.appendChild(sQuoteBox);
  sArt.appendChild(sGroup);
  doc.body.appendChild(sArt);
  const cardData = api.extractTweetCardData(sArt);
  eq(cardData.displayName, '张三', '推文截图：提取昵称');
  eq(cardData.handle, '@zhangsan', '推文截图：提取 handle');
  eq(cardData.text, '主推文正文测试', '推文截图：提取主推文正文');
  eq(cardData.images.length, 1, '推文截图：只取本体图片，排除引用推文图片');
  ok(cardData.images[0] && cardData.images[0].indexOf('MAIN_SHOT') >= 0,
    '推文截图：图片地址来自主推文本体', show(cardData.images[0]));
  ok(!!cardData.quote && cardData.quote.text === '引用推文正文', '推文截图：提取引用推文正文');

  const fakeCtx = { measureText: (s) => ({ width: String(s).length * 10 }) };
  eq(JSON.stringify(api.wrapCardLines(fakeCtx, '第一行\n第二行', 1000)), JSON.stringify(['第一行', '第二行']),
    '推文截图：wrapCardLines 按换行符拆行');
  const mixedLines = api.wrapCardLines(fakeCtx, '你好 world', 40);
  ok(mixedLines.length > 1, '推文截图：wrapCardLines 中英文混排超宽会自动折行', show(mixedLines));
  ok(mixedLines.every((l) => fakeCtx.measureText(l).width <= 40), '推文截图：折行后每行不超 maxWidth', show(mixedLines));
  const cutLines = api.wrapCardLines(fakeCtx, 'a\nb\nc\nd', 100, 2);
  eq(cutLines.length, 2, '推文截图：wrapCardLines 遵守 maxLines 上限');
  ok(cutLines[1].slice(-1) === '…', '推文截图：超出行数末尾加省略号', show(cutLines));

  api.scanNow();
  const shotBtn = sGroup.querySelector('.xui-shot-btn');
  ok(!!shotBtn, '推文截图：默认开启时操作栏注入 .xui-shot-btn');
  ok(!!shotBtn && !!shotBtn.querySelector('svg'), '推文截图：按钮使用内联 SVG 图标');
  eq(shotBtn && shotBtn.title, '一键复制推文截图（Shift+单击保存 PNG）', '推文截图：按钮 title 符合约定');
  // downloadButtons=false 但 screenshotButton=true 时仍应挂载操作栏截图按钮
  const dlRow = mediaCat.querySelector('.xui-row[data-key="downloadButtons"] input[type="checkbox"]');
  dlRow.checked = false;
  dlRow.dispatchEvent(new win.Event('change', { bubbles: true }));
  api.scanNow();
  ok(!!sGroup.querySelector('.xui-shot-btn'), '推文截图：downloadButtons=false 时截图按钮仍挂载');
  dlRow.checked = true;
  dlRow.dispatchEvent(new win.Event('change', { bubbles: true }));
  const shotRow = mediaCat.querySelector('.xui-row[data-key="screenshotButton"] input[type="checkbox"]');
  ok(!!shotRow, '推文截图：媒体与下载分类含 screenshotButton 开关');
  shotRow.checked = false;
  shotRow.dispatchEvent(new win.Event('change', { bubbles: true }));
  api.scanNow();
  eq(sGroup.querySelectorAll('.xui-shot-btn').length, 0, '推文截图：关闭 screenshotButton 后移除 .xui-shot-btn');
  shotRow.checked = true;
  shotRow.dispatchEvent(new win.Event('change', { bubbles: true }));
  api.scanNow();
  ok(!!sGroup.querySelector('.xui-shot-btn'), '推文截图：重新开启后恢复 .xui-shot-btn');

  // ---- (10) inlineVideo / hideTopBar / defaultFollowing（/home） ----
  sr.querySelector('.xui-navitem[data-cat="width"]').click();
  const widthCat = sr.querySelector('.xui-cat[data-cat="width"]');
  const inlineCb = sr.querySelector('.xui-row[data-key="inlineVideo"] input[type="checkbox"]');
  ok(!!inlineCb, 'v0.3.0：inlineVideo 已迁入高级分类仍可找到');
  inlineCb.checked = true;
  inlineCb.dispatchEvent(new win.Event('change', { bubbles: true }));
  const vArt = doc.createElement('article');
  vArt.setAttribute('data-testid', 'tweet');
  const vHost = doc.createElement('div');
  vHost.setAttribute('data-testid', 'videoPlayer');
  const vLink = doc.createElement('a');
  vLink.setAttribute('href', '/bob/status/999');
  const vEl = doc.createElement('video');
  let playCount = 0;
  vEl.play = function () { playCount += 1; return Promise.resolve(); };
  vEl.pause = function () { playCount += 10; };
  vLink.appendChild(vEl);
  vHost.appendChild(vLink);
  vArt.appendChild(vHost);
  doc.body.appendChild(vArt);
  const clickEv = new win.MouseEvent('click', { bubbles: true, cancelable: true });
  vEl.dispatchEvent(clickEv);
  ok(clickEv.defaultPrevented, 'v0.2.8：inlineVideo 拦截视频区跳转');
  eq(playCount, 1, 'v0.2.8：inlineVideo 改为原地播放');
  inlineCb.checked = false;
  inlineCb.dispatchEvent(new win.Event('change', { bubbles: true }));

  const topCb = widthCat.querySelector('.xui-row[data-key="hideTopBar"] input[type="checkbox"]');
  topCb.checked = true;
  topCb.dispatchEvent(new win.Event('change', { bubbles: true }));
  ok(doc.documentElement.classList.contains('xui-hide-topbar'), 'v0.2.8：取消吸顶开关加 xui-hide-topbar');
  ok(styleText.indexOf('html.xui-hide-topbar [data-testid="TopBarContainer"]{ display: none') < 0,
    'v0.2.8：顶栏不再整块隐藏');
  topCb.checked = false;
  topCb.dispatchEvent(new win.Event('change', { bubbles: true }));

  const defCb = sr.querySelector('.xui-row[data-key="defaultFollowing"] input[type="checkbox"]');
  ok(!!defCb, 'v0.3.0：defaultFollowing 已迁入高级分类仍可找到');
  defCb.checked = true;
  defCb.dispatchEvent(new win.Event('change', { bubbles: true }));
  const tablist = doc.createElement('div');
  tablist.setAttribute('role', 'tablist');
  const tab = doc.createElement('div');
  tab.setAttribute('role', 'tab');
  tab.textContent = 'Following';
  let tabClicked = false;
  tab.addEventListener('click', () => { tabClicked = true; });
  tablist.appendChild(tab);
  doc.body.appendChild(tablist);
  await wait(800); // 等路由安静期结束
  api.scanNow();
  eq(win.location.pathname, '/home', 'v0.2.8：测试页面路径为 /home');
  ok(tabClicked, 'v0.2.8：/home 下 defaultFollowing 仍然生效');
  // v0.2.9：从详情返回主页时 didDefaultFollowing 不再被 onRoute 重置，绝不再点标签导致重载
  let tabClicked2 = false;
  tablist.remove();
  const tablist2 = doc.createElement('div');
  tablist2.setAttribute('role', 'tablist');
  const tab2 = doc.createElement('div');
  tab2.setAttribute('role', 'tab');
  tab2.textContent = 'Following';
  tab2.addEventListener('click', () => { tabClicked2 = true; });
  tablist2.appendChild(tab2);
  doc.body.appendChild(tablist2);
  await wait(100);
  api.onRoute();
  await wait(60);
  api.scanNow();
  eq(tabClicked2, false, 'v0.2.9：onRoute 返回主页不再重置 didDefaultFollowing 重点 Following');
  tablist2.remove();
  defCb.checked = false;
  defCb.dispatchEvent(new win.Event('change', { bubbles: true }));

  // ---- (11) 三态主题 ----
  const bodyEl = doc.body;
  bodyEl.style.backgroundColor = 'rgb(21, 32, 43)';
  eq(api.detectTheme(), 'dim', 'v0.2.8：三态主题识别 dim（#15202b）');
  bodyEl.style.backgroundColor = 'rgb(0, 0, 0)';
  eq(api.detectTheme(), 'lights', 'v0.2.8：三态主题识别 lights（纯黑）');
  bodyEl.style.backgroundColor = 'rgb(255, 255, 255)';
  eq(api.detectTheme(), 'light', 'v0.2.8：三态主题识别 light');
  bodyEl.style.backgroundColor = '';

  // ---- (12) ensureStyle 重建后写入（lastCss 重置） ----
  const stOld = doc.getElementById('xui-style');
  stOld.remove();
  api.tick();
  const stNew = doc.getElementById('xui-style');
  ok(!!stNew && stNew.textContent.length > 1000, 'v0.2.8：样式元素被删后 tick 重建并写入内容');
  ok(!!stNew && stNew.textContent.indexOf('zoom:var(--xui-fs-main, 1) !important;') >= 0, 'v0.2.9：重建后的样式仍含完整规则');

  // ---- (13) 一键暂停 / 恢复 ----
  const mainP = doc.createElement('main');
  mainP.setAttribute('role', 'main');
  const wrapP = doc.createElement('div');
  const pcP = doc.createElement('div');
  pcP.setAttribute('data-testid', 'primaryColumn');
  wrapP.appendChild(pcP);
  mainP.appendChild(wrapP);
  doc.body.appendChild(mainP);
  api.markWideAncestors();
  api.applyColumnWidth(900);
  ok(wrapP.classList.contains('xui-wide-host'), 'v0.2.8：暂停前祖先带 wide-host');
  eq(pcP.style.width, '', 'v0.2.9：暂停前主列不写内联宽度（纯 CSS 宽度）');
  const t4 = makeTweet(4);
  api.scanNow();
  ok(t4.box.classList.contains('xui-mg'), 'v0.2.8：暂停前九宫格生效');
  ok(!!sr.querySelector('.xui-float-dl') && sr.querySelector('.xui-float-dl').hidden === true, 'v0.5.0：暂停前浮动下载按钮存在（默认隐藏）');

  const advCat = sr.querySelector('.xui-cat[data-cat="advanced"]');
  const pausedCb = advCat.querySelector('.xui-row[data-key="paused"] input[type="checkbox"]');
  ok(!!pausedCb, 'v0.2.8：高级分类含「暂停脚本」开关');
  pausedCb.checked = true;
  pausedCb.dispatchEvent(new win.Event('change', { bubbles: true }));
  eq(api.getSettings().paused, true, 'v0.2.8：暂停写入设置');
  ok(!wrapP.classList.contains('xui-wide-host'), 'v0.2.8：暂停移除祖先 wide-host');
  eq(pcP.style.width, '', 'v0.2.8：暂停移除主列内联宽度');
  eq(doc.documentElement.style.getPropertyValue('--xui-col'), '', 'v0.2.8：暂停清空 --xui-* 变量');
  const pausedClasses = Array.from(doc.documentElement.classList).filter((c) => String(c).indexOf('xui-') === 0);
  eq(pausedClasses.length, 0, 'v0.2.8：暂停移除 html 上全部 xui-* 类');
  eq(doc.getElementById('xui-style').textContent, '', 'v0.2.8：暂停清空注入样式');
  eq(t4.box.classList.contains('xui-mg'), false, 'v0.2.8：暂停清除九宫格');
  eq(doc.querySelectorAll('.xui-dl-btn, .xui-dl-all, .xui-copy-btn, .xui-act-tray').length, 0, 'v0.5.0：暂停移除操作栏注入按钮与托盘');
  eq(sr.querySelector('.xui-float-dl').hidden, true, 'v0.5.0：暂停后浮动下载按钮保持隐藏');
  eq(doc.querySelectorAll('.xui-shot-btn').length, 0, 'v0.2.8：暂停移除截图按钮');
  eq(api.getSettings().fontScale, fontSizeBefore, 'v0.2.8：暂停不改已保存的其它设置');

  pausedCb.checked = false;
  pausedCb.dispatchEvent(new win.Event('change', { bubbles: true }));
  eq(api.getSettings().paused, false, 'v0.2.8：恢复后 paused=false');
  ok(doc.getElementById('xui-style').textContent.length > 1000, 'v0.2.8：恢复后样式重建');
  await wait(320);
  api.scanNow();
  ok(doc.getElementById('xui-style').textContent.indexOf('zoom:var(--xui-fs-main, 1) !important;') >= 0, 'v0.2.9：恢复后样式内容完整');
  ok(t4.box.classList.contains('xui-mg'), 'v0.2.8：恢复后九宫格重新应用');

  // 清理暂停测试创建的主列
  mainP.remove();
}

// ===================== v0.5.0 回归 =====================
async function v050Runtime(api, win, sr, h) {
  const doc = win.document;
  const { wait, makeTweet } = h;

  // ⓪ 样式与自身注入类清单
  api.resetInjected();
  const styleText = (doc.getElementById('xui-style') || {}).textContent || '';
  ok(styleText.indexOf(':has(') < 0, 'v0.5.0：#xui-style 零 :has(');
  ok(styleText.indexOf('.xui-dl-btn') < 0 && styleText.indexOf('75vh') < 0 &&
    styleText.indexOf('xui-mg-other') < 0,
    'v0.5.0：样式表无 .xui-dl-btn / 75vh / .xui-mg-other');
  const ownLine = (CODE.match(/const OWN_CLASSES = \[[^\]]*\]/) || [''])[0];
  ok(ownLine.length > 0 && ownLine.indexOf('xui-mg-') < 0, 'v0.5.0：OWN_CLASSES 不含 xui-mg-*', ownLine);

  // ⓪b .xui-sidebar-host 标记
  const sideWrap = doc.createElement('div');
  const sideCol = doc.createElement('div');
  sideCol.setAttribute('data-testid', 'sidebarColumn');
  sideWrap.appendChild(sideCol);
  doc.body.appendChild(sideWrap);
  api.markWideAncestors();
  ok(sideWrap.classList.contains('xui-sidebar-host'), 'v0.5.0：markWideAncestors 给 sidebarColumn 父层打 .xui-sidebar-host');
  sideWrap.remove();

  // ① 浮动下载按钮：悬停显示并定位，移出 / 滚动 / 暂停隐藏
  const floatBtn = sr.querySelector('.xui-float-dl');
  ok(!!floatBtn, 'v0.5.0：Shadow DOM 内含浮动下载按钮 .xui-float-dl');
  eq(sr.querySelectorAll('.xui-float-dl').length, 1, 'v0.5.0：浮动下载按钮全局只有一个');
  eq(floatBtn && floatBtn.hidden, true, 'v0.5.0：浮动下载按钮默认隐藏');
  const hoverArt = doc.createElement('article');
  hoverArt.setAttribute('data-testid', 'tweet');
  const hoverBox = doc.createElement('div');
  hoverBox.setAttribute('data-testid', 'tweetPhoto');
  hoverBox.getBoundingClientRect = () => ({ left: 100, top: 100, right: 500, bottom: 400, width: 400, height: 300, x: 100, y: 100 });
  const hoverImg = doc.createElement('img');
  hoverImg.setAttribute('src', 'https://pbs.twimg.com/media/HOVER.jpg?name=orig');
  hoverBox.appendChild(hoverImg);
  hoverArt.appendChild(hoverBox);
  doc.body.appendChild(hoverArt);
  api.scanNow();
  eq(hoverBox.querySelectorAll('.xui-dl-btn').length, 0, 'v0.5.0：媒体盒本身不含任何注入子按钮');
  hoverBox.dispatchEvent(new win.MouseEvent('pointerover', { bubbles: true }));
  eq(floatBtn && floatBtn.hidden, false, 'v0.5.0：悬停媒体框时浮动下载按钮显示');
  eq(floatBtn && floatBtn.style.left, '456px', 'v0.5.0：浮动按钮定位 right - 按钮宽(36) - 8');
  eq(floatBtn && floatBtn.style.top, '108px', 'v0.5.0：浮动按钮定位 top + 8');
  hoverBox.dispatchEvent(new win.MouseEvent('pointerout', { bubbles: true, relatedTarget: doc.body }));
  await wait(340);
  eq(floatBtn && floatBtn.hidden, true, 'v0.5.0：移出媒体框后浮动下载按钮隐藏');
  hoverBox.dispatchEvent(new win.MouseEvent('pointerover', { bubbles: true }));
  hoverBox.dispatchEvent(new win.MouseEvent('pointerout', { bubbles: true, relatedTarget: hoverImg }));
  await wait(340);
  eq(floatBtn && floatBtn.hidden, false, 'v0.5.0：指针移到媒体框内部子节点时不隐藏');
  doc.dispatchEvent(new win.Event('scroll'));
  await wait(340);
  eq(floatBtn && floatBtn.hidden, true, 'v0.5.0：页面滚动时调度隐藏浮动下载按钮');
  hoverArt.remove();

  // ② 暂停态：onRoute 静默、悬停不显示浮动按钮
  api.setPaused(true);
  const pausedGridArt = makeTweet(4);
  api.scanNow();
  api.onRoute();
  await wait(1000);
  eq(api.getRouteTimerCount(), 0, 'v0.5.2：暂停态 onRoute 复查定时器正常回收');
  eq(doc.getElementById('xui-style').textContent, '', 'v0.5.0：暂停态 onRoute 不重建注入样式');
  eq(pausedGridArt.box.classList.contains('xui-mg'), false, 'v0.5.0：暂停态 onRoute 不应用九宫格');
  eq(Array.from(doc.documentElement.classList).filter((c) => String(c).indexOf('xui-') === 0).length, 0,
    'v0.5.0：暂停态 onRoute 不写 html xui-* 类');
  const pauseHover = makeTweet(1);
  const pauseHoverBox = pauseHover.art.querySelector('[data-testid="tweetPhoto"]');
  pauseHoverBox.getBoundingClientRect = () => ({ left: 50, top: 50, right: 350, bottom: 250, width: 300, height: 200 });
  pauseHoverBox.dispatchEvent(new win.MouseEvent('pointerover', { bubbles: true }));
  eq(floatBtn.hidden, true, 'v0.5.0：暂停态悬停媒体不显示浮动下载按钮');
  pauseHover.art.remove();
  pausedGridArt.art.remove();
  api.setPaused(false);
  await wait(40);

  // ③ v0.5.5 运行时反向门禁：装载后零网络挂钩、零 PerformanceObserver 实例化
  {
    let poNewCalls = 0, poObserveCalls = 0;
    const mockFetch = function () { return Promise.resolve({ status: 200, headers: { get: () => 'application/json' }, clone() { throw new Error('不应 clone'); } }); };
    const vcF = new VirtualConsole(); vcF.on('jsdomError', () => {});
    const domF = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
      url: 'https://x.com/home',
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      virtualConsole: vcF,
    });
    const wF = domF.window;
    wF.fetch = mockFetch;
    wF.PerformanceObserver = function () { poNewCalls += 1; };
    wF.PerformanceObserver.prototype.observe = function () { poObserveCalls += 1; };
    function MockResponse() {}
    MockResponse.prototype.json = function () { return Promise.resolve({}); };
    MockResponse.prototype.text = function () { return Promise.resolve(''); };
    wF.Response = MockResponse;
    const beforeFetch = wF.fetch;
    const beforeOpen = wF.XMLHttpRequest.prototype.open;
    const beforeSend = wF.XMLHttpRequest.prototype.send;
    const beforeJson = wF.Response.prototype.json;
    const beforeText = wF.Response.prototype.text;
    let fetchThrew = null;
    try { wF.eval(CODE); } catch (e) { fetchThrew = e; }
    eq(fetchThrew, null, 'v0.5.5：带 mock fetch / PerformanceObserver 装载不抛错');
    const fapi = wF.__xuiEnhancer;
    if (fapi) {
      fapi.setPaused(false);
      fapi.scanNow();
      await wait(30);
      ok(wF.fetch === beforeFetch, 'v0.5.5 运行时门禁：win.fetch 引用未被替换');
      ok(wF.fetch === mockFetch, 'v0.5.5 运行时门禁：win.fetch 仍是装载前原函数');
      ok(wF.XMLHttpRequest.prototype.open === beforeOpen, 'v0.5.5 运行时门禁：XHR.prototype.open 未被改写');
      ok(wF.XMLHttpRequest.prototype.send === beforeSend, 'v0.5.5 运行时门禁：XHR.prototype.send 未被改写');
      ok(wF.Response.prototype.json === beforeJson, 'v0.5.5 运行时门禁：Response.prototype.json 未被改写');
      ok(wF.Response.prototype.text === beforeText, 'v0.5.5 运行时门禁：Response.prototype.text 未被改写');
      eq(poNewCalls, 0, 'v0.5.5 运行时门禁：PerformanceObserver 未被实例化');
      eq(poObserveCalls, 0, 'v0.5.5 运行时门禁：PerformanceObserver.observe 未被调用');
    }
    try { domF.window.close(); } catch (e) { /* ignore */ }
  }

  // ④ 非 blob 的 .m3u8 不误下成 .mp4
  eq(api.extFromUrl('https://video.twimg.com/x/pl.m3u8', 'video'), 'm3u8', 'v0.5.0：extFromUrl 识别 .m3u8 为 m3u8');
  eq(api.extFromUrl('https://video.twimg.com/x/pl?format=m3u8', 'video'), 'm3u8', 'v0.5.0：extFromUrl 识别 format=m3u8');
  eq(api.extFromUrl('https://video.twimg.com/x/pl.mp4?tag=1', 'video'), 'mp4', 'v0.5.0：movie mp4 仍为 mp4');
  const hlsArt = doc.createElement('article');
  hlsArt.setAttribute('data-testid', 'tweet');
  const hlsBox = doc.createElement('div');
  hlsBox.setAttribute('data-testid', 'videoPlayer');
  hlsBox.getBoundingClientRect = () => ({ left: 10, top: 10, right: 310, bottom: 210, width: 300, height: 200, x: 10, y: 10 });
  const hlsVideo = doc.createElement('video');
  hlsVideo.setAttribute('src', 'https://video.twimg.com/x/pl.m3u8');
  hlsBox.appendChild(hlsVideo);
  hlsArt.appendChild(hlsBox);
  doc.body.appendChild(hlsArt);
  eq(api.extractMedia(hlsArt).length, 0, 'v0.5.0：非 blob 的 .m3u8 不进入 mp4 下载列表');
  const floatBtn2 = sr.querySelector('.xui-float-dl');
  let anchorClicks = 0;
  const origAnchorClick = win.HTMLAnchorElement.prototype.click;
  win.HTMLAnchorElement.prototype.click = function () { anchorClicks += 1; };
  try {
    hlsBox.dispatchEvent(new win.MouseEvent('pointerover', { bubbles: true }));
    eq(floatBtn2 && floatBtn2.hidden, false, 'v0.5.0：悬停视频盒显示浮动下载按钮');
    floatBtn2.click();
    await wait(20);
    const hlsInfo = sr.querySelector('.xui-hlsinfo');
    ok(!!hlsInfo && hlsInfo.querySelector('.xui-hlsurl').value === 'https://video.twimg.com/x/pl.m3u8',
      'v0.5.0：点击 .m3u8 视频给出 HLS 直链提示而非误下 mp4');
    eq(anchorClicks, 0, 'v0.5.0：.m3u8 不触发锚点 .mp4 下载');
  } finally {
    win.HTMLAnchorElement.prototype.click = origAnchorClick;
  }
  const hlsClose = sr.querySelector('.xui-hlsinfo .xui-hlsclose');
  if (hlsClose) hlsClose.click();
  api.resetInjected();
  hlsArt.remove();

  // ⑤ tweetLink：剥离 /photo/1 并排除引用推文链接
  const linkArt = doc.createElement('article');
  linkArt.setAttribute('data-testid', 'tweet');
  const linkQuote = doc.createElement('div');
  linkQuote.setAttribute('role', 'link');
  const qLink = doc.createElement('a');
  qLink.setAttribute('href', '/bob/status/999');
  const qTime = doc.createElement('time');
  qTime.textContent = '引用时间';
  qLink.appendChild(qTime);
  linkQuote.appendChild(qLink);
  linkArt.appendChild(linkQuote);
  const mainLink = doc.createElement('a');
  mainLink.setAttribute('href', '/alice/status/12345/photo/1?s=20&t=abc');
  const mainTime = doc.createElement('time');
  mainTime.textContent = 'now';
  mainLink.appendChild(mainTime);
  linkArt.appendChild(mainLink);
  doc.body.appendChild(linkArt);
  eq(api.tweetLink(linkArt), 'https://x.com/alice/status/12345', 'v0.5.0：tweetLink 剥离 /photo/1 并排除引用推文链接');
  linkArt.remove();

  // ⑥ 无正文引用推文截图：不把引用正文当主推文
  const quoteOnlyArt = doc.createElement('article');
  quoteOnlyArt.setAttribute('data-testid', 'tweet');
  const quoteOnlyBox = doc.createElement('div');
  quoteOnlyBox.setAttribute('role', 'link');
  const quoteOnlyText = doc.createElement('div');
  quoteOnlyText.setAttribute('data-testid', 'tweetText');
  quoteOnlyText.textContent = '引用正文';
  quoteOnlyBox.appendChild(quoteOnlyText);
  quoteOnlyArt.appendChild(quoteOnlyBox);
  doc.body.appendChild(quoteOnlyArt);
  const quoteOnlyData = api.extractTweetCardData(quoteOnlyArt);
  eq(quoteOnlyData.text, '', 'v0.5.0：无正文引用推文截图不把引用正文当主推文');
  ok(!!quoteOnlyData.quote && quoteOnlyData.quote.text === '引用正文', 'v0.5.0：引用正文仍提取进 quote');
  quoteOnlyArt.remove();

  // ⑦ Unicode emoji 换行 / 截断不出现代理对乱码 U+FFFD
  const emojiCtx = { measureText: (s) => ({ width: Array.from(String(s)).length * 10 }) };
  const emojiLines = api.wrapCardLines(emojiCtx, '😀'.repeat(8), 30, 2);
  ok(emojiLines.length <= 2 && emojiLines.every((l) => l.indexOf('\uFFFD') < 0),
    'v0.5.0：emoji 换行不出现代理对乱码 U+FFFD', show(emojiLines));
  ok(emojiLines.join('').indexOf('😀') >= 0, 'v0.5.0：emoji 换行保留完整码点', show(emojiLines));
  const emojiCut = api.wrapCardLines(emojiCtx, '😀'.repeat(10), 20, 1);
  eq(emojiCut.length, 1, 'v0.5.0：emoji 截断遵守 maxLines=1');
  ok(emojiCut[0].indexOf('\uFFFD') < 0 && emojiCut[0].slice(-1) === '…',
    'v0.5.0：emoji 截断无乱码并带省略号', show(emojiCut));
  ok(Array.from(emojiCut[0]).every((ch) => ch === '😀' || ch === '…'),
    'v0.5.0：emoji 截断只保留完整 emoji 码点', show(emojiCut));

  // ⑧ 搜索框 Esc：非空清空搜索，空框关闭面板
  const panelNow = sr.querySelector('.xui-panel');
  if (!panelNow.hidden) sr.querySelector('.xui-close').click();
  sr.querySelector('.xui-capsule').click();
  eq(panelNow.hidden, false, 'v0.5.0：打开面板测试搜索框 Esc 行为');
  const searchNow = sr.querySelector('.xui-search');
  searchNow.value = '趋势';
  searchNow.dispatchEvent(new win.Event('input', { bubbles: true }));
  searchNow.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, composed: true }));
  eq(panelNow.hidden, false, 'v0.5.0：非空搜索框按 Esc 不关面板');
  eq(searchNow.value, '', 'v0.5.0：非空搜索框按 Esc 清空搜索');
  searchNow.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, composed: true }));
  eq(panelNow.hidden, true, 'v0.5.0：空搜索框按 Esc 关闭面板');
}

// ===================== v0.5.1 搜索页 / 用户主页回归 =====================
async function v051Runtime(api, win, sr, h) {
  const doc = win.document;
  const { wait } = h;
  const htmlRoot = doc.documentElement;
  const styleText = (doc.getElementById('xui-style') || {}).textContent || '';

  // ① 路由：/search 切词与 Tab 参数（仅 search 变化）也触发 onRoute 并同步 xui-route-search
  ok(CODE.indexOf('function reconcileRoute') >= 0 && CODE.indexOf('[150, 450]') >= 0,
    'v0.6.0：onRoute 抽出 reconcileRoute 并安排 150/450ms 两次轻量复查');
  let routeEv = 0;
  const onLoc = () => { routeEv += 1; };
  win.addEventListener('xui:locationchange', onLoc);
  try {
    win.history.pushState({}, '', '/search?q=a');
    await wait(60);
    eq(win.location.search, '?q=a', 'v0.5.1：测试页面切到 /search?q=a');
    ok(htmlRoot.classList.contains('xui-route-search'), 'v0.5.1：/search 给 html 打 xui-route-search 类');
    const ev1 = routeEv;
    ok(ev1 >= 1, 'v0.5.1：/home -> /search?q=a 触发 xui:locationchange', '事件 ' + ev1);
    win.history.pushState({}, '', '/search?q=b&f=live');
    await wait(60);
    ok(routeEv > ev1, 'v0.5.1：仅 search 变化（/search?q=a -> ?q=b&f=live）也触发 onRoute', show(routeEv));
    win.history.pushState({}, '', '/home');
    await wait(60);
    eq(htmlRoot.classList.contains('xui-route-search'), false, 'v0.5.1：离开 /search 后移除 xui-route-search');
    await wait(960); // 排空 150/400/900ms 延迟复查，避免干扰后续
  } finally { win.removeEventListener('xui:locationchange', onLoc); }

  // ② 超过 8 层祖先嵌套仍全部解除限制；含主列的公共 flex 行绝不打 .xui-sidebar-host
  const deepMain = doc.createElement('main');
  deepMain.setAttribute('role', 'main');
  const deepWraps = [];
  let cur = deepMain;
  for (let i = 0; i < 12; i++) {
    const d = doc.createElement('div');
    d.className = 'xui-deep-' + i;
    d.style.setProperty('max-width', '700px');
    cur.appendChild(d); deepWraps.push(d); cur = d;
  }
  const flexRow = doc.createElement('div');
  flexRow.style.display = 'flex';
  const deepPc = doc.createElement('div');
  deepPc.setAttribute('data-testid', 'primaryColumn');
  const deepSide = doc.createElement('div');
  deepSide.setAttribute('data-testid', 'sidebarColumn');
  flexRow.appendChild(deepPc); flexRow.appendChild(deepSide); cur.appendChild(flexRow);
  doc.body.appendChild(deepMain);
  api.markWideAncestors();
  ok(deepWraps.every((d) => d.classList.contains('xui-wide-host')),
    'v0.5.1：markWideAncestors 不受 8 层限制，12 层祖先全部标记 .xui-wide-host');
  ok(!flexRow.classList.contains('xui-sidebar-host'),
    'v0.5.1：含 primaryColumn 的公共 flex 行绝不打 .xui-sidebar-host');
  ok(!deepMain.classList.contains('xui-wide-host') && !deepMain.classList.contains('xui-sidebar-host'),
    'v0.5.1：main 自身不被标记');
  deepMain.remove();

  // ③ /search 下 hideSearchBar 不藏主列搜索框、hideTrends 不藏搜索页筛选栏
  const srcBanner = doc.createElement('header');
  srcBanner.setAttribute('role', 'banner');
  const srcBannerSearch = doc.createElement('div');
  srcBannerSearch.setAttribute('role', 'search');
  srcBanner.appendChild(srcBannerSearch); doc.body.appendChild(srcBanner);
  const srcSide = doc.createElement('div');
  srcSide.setAttribute('data-testid', 'sidebarColumn');
  const srcSideSearch = doc.createElement('div');
  srcSideSearch.setAttribute('role', 'search');
  srcSide.appendChild(srcSideSearch); doc.body.appendChild(srcSide);
  const srcMain = doc.createElement('div');
  srcMain.setAttribute('data-testid', 'primaryColumn');
  const srcMainBox = doc.createElement('div');
  srcMainBox.setAttribute('data-testid', 'SearchBox');
  const srcMainInput = doc.createElement('input');
  srcMainBox.appendChild(srcMainInput); srcMain.appendChild(srcMainBox); doc.body.appendChild(srcMain);
  const hideSearchSel = 'html.xui-hide-search header[role="banner"] [role="search"], html.xui-hide-search [data-testid="sidebarColumn"] [role="search"], html.xui-hide-search [data-testid="sidebarColumn"] [data-testid="SearchBox"]';
  htmlRoot.classList.add('xui-hide-search');
  try {
    ok(srcBannerSearch.matches(hideSearchSel), 'v0.5.1：hideSearchBar 仍隐藏左导航搜索框');
    ok(srcSideSearch.matches(hideSearchSel), 'v0.5.1：hideSearchBar 仍隐藏右侧栏搜索框');
    ok(!srcMainBox.matches(hideSearchSel) && !srcMainInput.matches(hideSearchSel),
      'v0.5.1：/search 主列搜索框不被 hideSearchBar 误杀');
  } finally { htmlRoot.classList.remove('xui-hide-search'); }
  const trendSel = 'html.xui-hide-trends:not(.xui-route-search) [data-testid="sidebarColumn"]';
  htmlRoot.classList.add('xui-hide-trends');
  try {
    ok(srcSide.matches(trendSel), 'v0.5.1：非 /search 下 hideTrends 仍隐藏右栏');
    htmlRoot.classList.add('xui-route-search');
    ok(!srcSide.matches(trendSel), 'v0.5.1：/search 下 hideTrends 不隐藏右侧搜索筛选栏');
    htmlRoot.classList.remove('xui-route-search');
  } finally {
    htmlRoot.classList.remove('xui-hide-trends');
    srcBanner.remove(); srcSide.remove(); srcMain.remove();
  }
  ok(styleText.indexOf('html.xui-no-border [data-testid="primaryColumn"] [data-testid="cellInnerDiv"] > div { border-bottom-color: transparent !important; }') >= 0,
    'v0.5.1：noTimelineBorder 补上 cellInnerDiv > div 边框色规则');

  // ④ 无 article 的媒体 Tab 格子：悬停显示浮动下载按钮，tweetMeta 解析 user/id，下载命名正确
  api.resetInjected();
  const tabCell = doc.createElement('li');
  const tabLink = doc.createElement('a');
  tabLink.setAttribute('href', '/alice/status/12345');
  const tabPhoto = doc.createElement('div');
  tabPhoto.setAttribute('data-testid', 'tweetPhoto');
  const tabImg = doc.createElement('img');
  tabImg.setAttribute('src', 'https://pbs.twimg.com/media/TAB.jpg?name=orig');
  tabPhoto.appendChild(tabImg); tabLink.appendChild(tabPhoto); tabCell.appendChild(tabLink); doc.body.appendChild(tabCell);
  const metaCell = api.tweetMeta(tabCell), metaLink = api.tweetMeta(tabLink);
  eq(metaCell.user, 'alice', 'v0.5.1：媒体 Tab tweetMeta 从状态链接解析 user');
  eq(metaCell.id, '12345', 'v0.5.1：媒体 Tab tweetMeta 从状态链接解析 id');
  eq(metaLink.user + '/' + metaLink.id, 'alice/12345', 'v0.5.1：媒体格根自身为状态链接时也能解析');
  eq(api.ownMediaBoxes(tabCell).length, 1, 'v0.5.1：媒体 Tab 格子 ownMediaBoxes 不被引用卡片排除误杀');
  tabPhoto.getBoundingClientRect = () => ({ left: 40, top: 80, right: 340, bottom: 280, width: 300, height: 200, x: 40, y: 80 });
  const floatBtn = sr.querySelector('.xui-float-dl');
  eq(floatBtn.hidden, true, 'v0.5.1：悬停前浮动按钮隐藏');
  tabPhoto.dispatchEvent(new win.MouseEvent('pointerover', { bubbles: true }));
  eq(floatBtn.hidden, false, 'v0.5.1：无 article 的媒体 Tab 格子悬停仍显示 .xui-float-dl');
  const clickedNames = [];
  const origAnchorClick = win.HTMLAnchorElement.prototype.click;
  win.HTMLAnchorElement.prototype.click = function () { clickedNames.push(this.download || ''); };
  try {
    floatBtn.click();
    await wait(10);
    eq(clickedNames[0], 'alice_12345_1.jpg', 'v0.5.1：媒体 Tab 单图点击浮动按钮按 alice_12345_1.jpg 命名下载');
  } finally { win.HTMLAnchorElement.prototype.click = origAnchorClick; }
  doc.dispatchEvent(new win.Event('scroll'));
  await wait(340);
  eq(floatBtn.hidden, true, 'v0.5.1：滚动后媒体 Tab 浮动按钮隐藏');
  tabCell.remove();

  // ⑤ 队列溢出后仍补跑结构同步，新挂载 primaryColumn 补标 .xui-wide-host
  ok(CODE.indexOf('const COMBINED_QUERY = \'[data-testid="primaryColumn"], [data-testid="sidebarColumn"]') >= 0 &&
    CODE.indexOf('overflowNeedsLayout') >= 0 &&
    !/COMBINED_QUERY[^\n]*\[role="group"\]/.test(CODE) &&
    CODE.indexOf('delete art.dataset.xuiActSig') < 0,
    'v0.5.2：COMBINED_QUERY 移除 role=group、恢复签名短路并保留 overflowNeedsLayout');
  api.tick();
  const ovMain = doc.createElement('main');
  ovMain.setAttribute('role', 'main');
  const ovWrap = doc.createElement('div');
  const ovPc = doc.createElement('div');
  ovPc.setAttribute('data-testid', 'primaryColumn');
  ovWrap.appendChild(ovPc); ovMain.appendChild(ovWrap);
  doc.body.appendChild(ovMain);
  const ovDummies = [];
  for (let i = 0; i < 1010; i++) {
    const d = doc.createElement('div'); d.className = 'xui-ov-dummy';
    ovDummies.push(d); doc.body.appendChild(d);
  }
  await wait(180);
  ok(ovWrap.classList.contains('xui-wide-host'), 'v0.5.1：队列溢出后仍补标新 primaryColumn');
  ovDummies.forEach((d) => { try { d.remove(); } catch (e) { /* ignore */ } });
  ovMain.remove();
  await wait(20);

  // ⑥ 搜索页 UserCell / 用户主页 UserProfileHeader_Items 字号规则与 [role=tab] span 覆盖；按钮缓存校验
  const upStyle = (doc.getElementById('xui-style') || {}).textContent || '';
  ok(upStyle.indexOf('[data-testid="primaryColumn"] [data-testid="UserProfileHeader_Items"]') >= 0,
    'v0.5.1：用户主页 UserProfileHeader_Items 纳入 --xui-fs-main');
  ok(upStyle.indexOf('[data-testid="primaryColumn"] [data-testid="UserCell"] [dir="auto"]:not([data-testid="User-Name"] *, [data-testid="UserDescription"] *, [dir="auto"] [dir="auto"])') >= 0,
    'v0.5.1：搜索页 UserCell 文本纳入 --xui-fs-main');
  ok(upStyle.indexOf('[data-testid="primaryColumn"] [data-testid="SearchBox"] input') >= 0 &&
    upStyle.indexOf('[data-testid="primaryColumn"] [data-testid="TopBarContainer"] h2') >= 0 &&
    upStyle.indexOf('[data-testid="primaryColumn"] a[href$="/followers"]:not([role="tab"], article *, [data-testid="UserProfileHeader_Items"] *)') >= 0 &&
    upStyle.indexOf('[data-testid="primaryColumn"] a[href$="/following"]:not([role="tab"], article *, [data-testid="UserProfileHeader_Items"] *)') >= 0 &&
    upStyle.indexOf('[data-testid="primaryColumn"] [data-testid="empty_state_header_text"]') >= 0 &&
    upStyle.indexOf('[data-testid="primaryColumn"] [data-testid="empty_state_body_text"]') >= 0,
    'v0.5.1：搜索框/标题/关注数/空状态文案纳入 --xui-fs-main');
  ok(upStyle.indexOf('[data-testid="primaryColumn"] [role="tab"] span:not([dir="auto"] [dir="auto"], span *)') >= 0 &&
    upStyle.indexOf('[data-testid="primaryColumn"] [role="tab"]:not([dir="auto"] [dir="auto"])') < 0,
    'v0.5.1：Tab 字号 zoom 收窄到内部 span（避免 flex tab 盒溢出与下划线错位）');
  const cacheArt = doc.createElement('article');
  cacheArt.setAttribute('data-testid', 'tweet');
  const cacheGroup = doc.createElement('div');
  cacheGroup.setAttribute('role', 'group');
  const cacheReply = doc.createElement('div');
  cacheReply.setAttribute('data-testid', 'reply');
  cacheGroup.appendChild(cacheReply); cacheArt.appendChild(cacheGroup); doc.body.appendChild(cacheArt);
  api.scanNow();
  ok(!!cacheGroup.querySelector('.xui-shot-btn'), 'v0.5.1：操作栏截图按钮已注入');
  cacheGroup.querySelector('.xui-shot-btn').remove();
  api.scanNow();
  ok(!!cacheGroup.querySelector('.xui-shot-btn'), 'v0.5.1：按钮被原地替换抹掉后缓存校验触发补回');
  cacheArt.remove();
}


// ===================== v0.5.2 修复与性能回归 =====================
async function v052Runtime(api, win, sr, h) {
  const doc = win.document;
  const { wait } = h;
  const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1ZkAAAAASUVORK5CYII=';

  // ① 4 图真实结构：外层 padding-bottom:56.25% 比例占位盒 + 内层 absolute inset:0 + 2 列嵌套 flex
  function mkPhoto() {
    const photo = doc.createElement('div');
    photo.setAttribute('data-testid', 'tweetPhoto');
    const img = doc.createElement('img');
    img.src = PIXEL;
    photo.appendChild(img);
    return photo;
  }
  const quadArt = doc.createElement('article');
  quadArt.setAttribute('data-testid', 'tweet');
  const quadOuter = doc.createElement('div');
  quadOuter.style.position = 'relative'; quadOuter.style.paddingBottom = '56.25%';
  const quadInner = doc.createElement('div');
  quadInner.style.position = 'absolute'; quadInner.style.inset = '0'; quadInner.style.display = 'flex';
  const quadCols = [], quadCells = [];
  for (let c = 0; c < 2; c++) {
    const col = doc.createElement('div');
    col.style.display = 'flex'; col.style.flexDirection = 'column';
    quadCols.push(col);
    for (let i = 0; i < 2; i++) {
      const cell = doc.createElement('div');
      cell.appendChild(mkPhoto());
      col.appendChild(cell); quadCells.push(cell);
    }
    quadInner.appendChild(col);
  }
  quadOuter.appendChild(quadInner); quadArt.appendChild(quadOuter); doc.body.appendChild(quadArt);
  api.applyMediaGrid();
  ok(quadOuter.classList.contains('xui-mg-host'), 'v0.5.2：4 图外层比例占位盒标 .xui-mg-host');
  ok(quadInner.classList.contains('xui-mg'), 'v0.5.2：嵌套容器标 .xui-mg');
  ok(quadCols.every((c) => c.classList.contains('xui-mg-col')), 'v0.5.2：2 列嵌套包装层标 .xui-mg-col');
  ok(quadCells.every((c) => c.classList.contains('xui-mg-cell')), 'v0.5.2：4 个单图单元标 .xui-mg-cell');
  eq(quadInner.getAttribute('data-n'), '4', 'v0.5.2：嵌套 4 图 data-n=4');
  eq(quadInner.getAttribute('data-cols'), '2', 'v0.5.2：嵌套 4 图 data-cols=2');
  api.applyMediaGrid();
  ok(quadOuter.classList.contains('xui-mg-host') && quadInner.classList.contains('xui-mg'),
    'v0.5.2：签名早退后保留 .xui-mg-host/.xui-mg');
  api.resetInjected();
  ok(!quadOuter.classList.contains('xui-mg-host') && !quadInner.classList.contains('xui-mg') &&
    quadCols.every((c) => !c.classList.contains('xui-mg-col')) &&
    quadCells.every((c) => !c.classList.contains('xui-mg-cell')),
    'v0.5.2：resetInjected/clearGridOn 彻底清理 mg-host/mg-col/mg-cell');
  eq(quadInner.getAttribute('data-n'), null, 'v0.5.2：清理后移除 data-n');
  eq(quadInner.getAttribute('data-xui-mg-sig'), null, 'v0.5.2：清理后移除 data-xui-mg-sig');
  quadArt.remove();

  // 3 图左 1 右 2 嵌套：首格标 .xui-mg-first 以跨两行
  const triArt = doc.createElement('article');
  triArt.setAttribute('data-testid', 'tweet');
  const triBox = doc.createElement('div'); triBox.style.display = 'flex';
  const triLeft = doc.createElement('div'), triRight = doc.createElement('div');
  triLeft.appendChild(mkPhoto());
  triRight.appendChild(mkPhoto()); triRight.appendChild(mkPhoto());
  triBox.appendChild(triLeft); triBox.appendChild(triRight); triArt.appendChild(triBox); doc.body.appendChild(triArt);
  api.applyMediaGrid();
  const triCells = triBox.querySelectorAll('.xui-mg-cell');
  ok(triBox.classList.contains('xui-mg') && triCells.length === 3 &&
    triCells[0].classList.contains('xui-mg-first'),
    'v0.5.2：3 图左 1 右 2 嵌套结构展平并标记首格');
  triArt.remove();
  api.resetInjected();

  // ② 操作栏 20px 行盒 + ::before 光晕 + 放大 SHOT_ICON
  const styleText = doc.getElementById('xui-style').textContent;
  ok(styleText.indexOf('.xui-act-tray{ display:inline-flex !important; align-items:center !important; align-self:center !important; gap:6px !important; height:20px !important;') >= 0,
    'v0.5.2：.xui-act-tray 高 20px 与原生行盒一致');
  ok(/\.xui-dl-all, \.xui-copy-btn, \.xui-shot-btn\{[^}]*height:20px;[^}]*overflow:visible;/.test(styleText),
    'v0.5.2：操作栏按钮统一 20px 高 overflow:visible');
  ok(styleText.indexOf('.xui-dl-all::before, .xui-copy-btn::before, .xui-shot-btn::before{') >= 0 &&
    styleText.indexOf('inset:-7px') >= 0 && styleText.indexOf('.xui-dl-all:hover::before, .xui-copy-btn:hover::before, .xui-shot-btn:hover::before{ background:rgba(29,155,240,.12); }') >= 0,
    'v0.5.2：操作栏 hover 光晕改用 ::before inset:-7px，不撑高行盒');
  ok(CODE.indexOf('M3.5 7.5h3.5l1.5-4h7l1.5 4h3.5') >= 0 && CODE.indexOf('cy="13.5" r="3.5"') >= 0,
    'v0.5.2：SHOT_ICON 相机纵向撑满 y=3.5..20.5');
  const actStyle = styleText;
  ok(/\.xui-shot-btn\{ width:20px; \}/.test(actStyle), 'v0.5.2：图标按钮 .xui-shot-btn 宽 20px');

  // ③ 指针移出媒体调度隐藏 + hideFloatDl 清理状态 / 可见性 / 路由
  const floatBtn = sr.querySelector('.xui-float-dl');
  const hoverArt = doc.createElement('article'); hoverArt.setAttribute('data-testid', 'tweet');
  const hoverBox = doc.createElement('div'); hoverBox.setAttribute('data-testid', 'tweetPhoto');
  hoverBox.getBoundingClientRect = () => ({ left: 20, top: 20, right: 320, bottom: 220, width: 300, height: 200 });
  hoverBox.appendChild(doc.createElement('img'));
  hoverArt.appendChild(hoverBox); doc.body.appendChild(hoverArt);
  api.scanNow();
  hoverBox.dispatchEvent(new win.MouseEvent('pointerover', { bubbles: true }));
  eq(floatBtn.hidden, false, 'v0.5.2：悬停媒体显示浮动按钮');
  eq(floatBtn.style.left, '276px', 'v0.5.2：浮层按钮按常量宽 36 定位（320-36-8=276）');
  // 移到非媒体区域：应调度隐藏（不再取消隐藏定时器）
  doc.body.dispatchEvent(new win.MouseEvent('pointerover', { bubbles: true }));
  await wait(340);
  eq(floatBtn.hidden, true, 'v0.5.2：指针移到非媒体区域后调度隐藏生效');
  // 文档隐藏：隐藏并清理 data-state / 定时器
  hoverBox.dispatchEvent(new win.MouseEvent('pointerover', { bubbles: true }));
  eq(floatBtn.hidden, false, 'v0.5.2：再次悬停显示');
  floatBtn.setAttribute('data-state', 'busy');
  let hiddenDesc = Object.getOwnPropertyDescriptor(doc, 'hidden');
  try {
    Object.defineProperty(doc, 'hidden', { configurable: true, value: true });
    doc.dispatchEvent(new win.Event('visibilitychange'));
    ok(floatBtn.hidden === true && !floatBtn.hasAttribute('data-state'),
      'v0.5.2：document.hidden 时 hideFloatDl 隐藏并清理 data-state');
  } finally {
    try { if (hiddenDesc) Object.defineProperty(doc, 'hidden', hiddenDesc); else delete doc.hidden; } catch (e) { /* ignore */ }
    doc.dispatchEvent(new win.Event('visibilitychange'));
  }
  await wait(20);
  // 路由切换入口隐藏浮动按钮
  hoverBox.dispatchEvent(new win.MouseEvent('pointerover', { bubbles: true }));
  eq(floatBtn.hidden, false, 'v0.5.2：路由切换前显示浮动按钮');
  api.onRoute();
  await wait(40);
  eq(floatBtn.hidden, true, 'v0.5.2：reconcileRoute 入口隐藏浮动按钮');
  await wait(420);
  // 脱离文档的 activeBox 触发 hideFloatDl
  hoverBox.dispatchEvent(new win.MouseEvent('pointerover', { bubbles: true }));
  eq(floatBtn.hidden, false, 'v0.5.2：脱离检查前显示');
  hoverBox.remove();
  api.tick();
  eq(floatBtn.hidden, true, 'v0.5.2：activeBox 脱离文档时 hideFloatDl 自动隐藏');
  hoverArt.remove();

  // ④ routeRechecks 定时器：计入 getRouteTimerCount，onRoute/teardownPaused/pagehide 清理
  api.onRoute();
  await wait(40);
  eq(api.getRouteTimerCount(), 2, 'v0.6.0：getRouteTimerCount 包含两次 routeRechecks');
  api.onRoute();
  eq(api.getRouteTimerCount(), 1, 'v0.5.2：onRoute 入口清理旧 routeRechecks 后仅剩新 rAF');
  await wait(40);
  eq(api.getRouteTimerCount(), 2, 'v0.6.0：新 routeRechecks 已排入');
  win.dispatchEvent(new win.Event('pagehide'));
  eq(api.getRouteTimerCount(), 0, 'v0.5.2：pagehide 清理全部 routeRechecks');
  api.onRoute();
  await wait(40);
  eq(api.getRouteTimerCount(), 2, 'v0.6.0：再次排入两次复查');
  api.teardownPaused();
  eq(api.getRouteTimerCount(), 0, 'v0.5.2：teardownPaused 清理全部 routeRechecks');
  await wait(960);
  eq(api.getRouteTimerCount(), 0, 'v0.5.2：被清理的 routeRechecks 不再回填计数');
  api.apply(); api.scanNow();

  // ⑤ upgradePhotoQuality WeakMap 复用与失败重试
  const OrigImage = win.Image;
  let failNext = false;
  function MockImage() {
    this.onload = null; this.onerror = null; this._src = '';
    const self = this;
    Object.defineProperty(this, 'src', {
      configurable: true,
      get() { return self._src; },
      set(v) {
        self._src = String(v);
        setTimeout(() => {
          if (failNext) { failNext = false; if (typeof self.onerror === 'function') self.onerror(); }
          else if (typeof self.onload === 'function') self.onload();
        }, 0);
      },
    });
  }
  win.Image = MockImage;
  try {
    const upArt = doc.createElement('article'); upArt.setAttribute('data-testid', 'tweet');
    const upBox = doc.createElement('div');
    const upImgs = [];
    ['A', 'B', 'C'].forEach((nm) => {
      const cell = doc.createElement('div');
      const photo = doc.createElement('div'); photo.setAttribute('data-testid', 'tweetPhoto');
      const img = doc.createElement('img');
      img.setAttribute('src', 'https://pbs.twimg.com/media/' + nm + '?name=small');
      photo.appendChild(img); cell.appendChild(photo); upBox.appendChild(cell); upImgs.push(img);
    });
    upArt.appendChild(upBox); doc.body.appendChild(upArt);
    api.applyMediaGrid();
    await wait(30);
    eq(upImgs[0].getAttribute('src'), 'https://pbs.twimg.com/media/A?name=medium', 'v0.5.2：低清缩略图升级 medium');
    upImgs[0].setAttribute('src', 'https://pbs.twimg.com/media/A2?name=small');
    api.applyMediaGrid();
    await wait(30);
    eq(upImgs[0].getAttribute('src'), 'https://pbs.twimg.com/media/A2?name=medium',
      'v0.5.2：React 复用 img 换低清 src 后再次升级（WeakMap 记录目标）');
    upImgs[1].setAttribute('src', 'https://pbs.twimg.com/media/B2?name=small');
    failNext = true;
    api.applyMediaGrid();
    await wait(30);
    eq(upImgs[1].getAttribute('src'), 'https://pbs.twimg.com/media/B2?name=small',
      'v0.5.2：预加载失败保留原低清图');
    api.applyMediaGrid();
    await wait(30);
    eq(upImgs[1].getAttribute('src'), 'https://pbs.twimg.com/media/B2?name=medium',
      'v0.5.2：失败后 WeakMap delete 允许重试成功');
    upArt.remove();
    api.resetInjected();
  } finally {
    win.Image = OrigImage;
  }
}

// ===================== v0.5.3 多 GIF 九宫格回归 =====================
async function v053Runtime(api, win, sr, h) {
  const doc = win.document;
  const { wait } = h;
  const mkPhoto = () => {
    const p = doc.createElement('div'); p.setAttribute('data-testid', 'tweetPhoto');
    p.appendChild(doc.createElement('img')); return p;
  };
  const mkGif = (kind) => {
    const comp = doc.createElement('div'); comp.setAttribute('data-testid', 'videoComponent');
    const vp = doc.createElement('div'); vp.setAttribute('data-testid', 'videoPlayer');
    const v = doc.createElement('video');
    if (kind === 'poster') v.setAttribute('poster', 'https://pbs.twimg.com/tweet_video_thumb/abc.jpg');
    else if (kind === 'src') { const s = doc.createElement('source'); s.setAttribute('src', 'https://video.twimg.com/tweet_video/abc.mp4'); v.appendChild(s); }
    else if (kind === 'label') vp.setAttribute('aria-label', 'GIF');
    else if (kind === 'span') { const sp = doc.createElement('span'); sp.textContent = 'GIF'; vp.appendChild(sp); }
    else if (kind === 'loop') v.setAttribute('loop', '');
    if (!v.parentElement) vp.appendChild(v);
    comp.appendChild(vp); return comp;
  };
  const mkCarousel = (kinds, withNav) => {
    const art = doc.createElement('article'); art.setAttribute('data-testid', 'tweet');
    const outer = doc.createElement('div'); outer.style.position = 'relative'; outer.style.paddingBottom = '56.25%'; outer.style.overflowX = 'auto';
    const box = doc.createElement('div'); box.style.display = 'flex'; box.style.transform = 'translateX(-30px)';
    const cells = [], medias = [];
    for (const k of kinds) {
      const cell = doc.createElement('div');
      const media = k === 'photo' ? mkPhoto() : mkGif(k);
      cell.appendChild(media); box.appendChild(cell); cells.push(cell); medias.push(media);
    }
    const navs = [];
    if (withNav) {
      const prev = doc.createElement('button'); prev.setAttribute('type', 'button'); prev.setAttribute('aria-label', 'Previous slide');
      const next = doc.createElement('button'); next.setAttribute('type', 'button'); next.innerHTML = '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>';
      box.appendChild(prev); box.appendChild(next); navs.push(prev, next);
    }
    outer.appendChild(box); art.appendChild(outer); doc.body.appendChild(art);
    return { art, outer, box, cells, medias, navs };
  };
  const resetAll = () => { api.resetInjected(); };

  // ① 3 张 GIF（poster / source src / 叶子 GIF 文案）进入九宫格
  const g3 = mkCarousel(['poster', 'src', 'span'], false);
  api.applyMediaGrid();
  ok(g3.box.classList.contains('xui-mg'), 'v0.5.3：3 张 GIF 进入 .xui-mg 九宫格');
  eq(g3.box.getAttribute('data-n'), '3', 'v0.5.3：3 张 GIF data-n=3');
  eq(g3.box.querySelectorAll('.xui-mg-cell').length, 3, 'v0.5.3：3 张 GIF 各占 1 个 .xui-mg-cell');
  ok(g3.outer.classList.contains('xui-mg-host'), 'v0.5.3：GIF 轮播外层占位盒标 .xui-mg-host');

  // ② 4 张 GIF（aria-label + 叶子 GIF + loop + poster）2×2 + 翻页箭头
  const g4 = mkCarousel(['poster', 'label', 'span', 'src'], true);
  api.applyMediaGrid();
  ok(g4.box.classList.contains('xui-mg') && g4.box.getAttribute('data-n') === '4' &&
    g4.box.getAttribute('data-cols') === '2' && g4.box.getAttribute('data-rows') === '2',
    'v0.5.3：4 张 GIF 进入 2×2 九宫格');
  eq(g4.medias.filter((m) => api.isGifBox(m)).length, 4, 'v0.5.3：4 种 GIF 特征均被 isGifBox 识别');
  ok(g4.navs.every((n) => n.classList.contains('xui-mg-nav')), 'v0.5.3：轮播左右翻页按钮标 .xui-mg-nav');
  ok(g4.outer.classList.contains('xui-mg-host'), 'v0.5.3：overflow/transform 轮播宿主标 .xui-mg-host');

  // ③ 2 图 + 2 GIF 共 4 项进入 2×2 九宫格
  const gMix = mkCarousel(['photo', 'photo', 'span', 'label'], false);
  api.applyMediaGrid();
  ok(gMix.box.classList.contains('xui-mg') && gMix.box.getAttribute('data-n') === '4' &&
    gMix.box.getAttribute('data-cols') === '2' && gMix.box.getAttribute('data-rows') === '2',
    'v0.5.3：2 图 + 2 GIF 共 4 项进入 2×2 九宫格');

  // ④ 普通视频 + 3 图混排仍降级；带进度条的类 GIF 视频也不放行
  const vMix = mkCarousel(['photo', 'photo', 'photo'], false);
  const vCell = doc.createElement('div');
  const vComp = doc.createElement('div'); vComp.setAttribute('data-testid', 'videoComponent');
  const vPlay = doc.createElement('div'); vPlay.setAttribute('data-testid', 'videoPlayer');
  const vEl = doc.createElement('video'); vEl.setAttribute('src', 'https://video.twimg.com/x/normal.mp4');
  vPlay.appendChild(vEl); vComp.appendChild(vPlay); vCell.appendChild(vComp); vMix.box.appendChild(vCell);
  const sMix = mkCarousel(['photo', 'photo', 'photo'], false);
  const sCell = doc.createElement('div');
  const sComp = doc.createElement('div'); sComp.setAttribute('data-testid', 'videoComponent');
  const sPlay = doc.createElement('div'); sPlay.setAttribute('data-testid', 'videoPlayer');
  const sVid = doc.createElement('video'); sVid.setAttribute('poster', 'https://pbs.twimg.com/tweet_video_thumb/slider.jpg');
  const sBar = doc.createElement('div'); sBar.setAttribute('role', 'slider');
  sPlay.appendChild(sVid); sPlay.appendChild(sBar); sComp.appendChild(sPlay); sCell.appendChild(sComp); sMix.box.appendChild(sCell);
  api.applyMediaGrid();
  eq(vMix.box.classList.contains('xui-mg'), false, 'v0.5.3：普通视频 + 3 图混排仍不进九宫格');
  eq(sMix.box.classList.contains('xui-mg'), false, 'v0.5.3：带 [role=slider] 的视频不当作 GIF 进九宫格');
  eq(api.isGifBox(sComp), false, 'v0.5.3：isGifBox 拒绝含进度条的媒体盒');

  // ⑥ v0.5.3 加固：负向优先与裸 loop 不再误判；video[poster] 命中 posterFor / isGifBox
  const negExt = doc.createElement('div'); negExt.setAttribute('data-testid', 'videoComponent');
  const negExtPlay = doc.createElement('div'); negExtPlay.setAttribute('data-testid', 'videoPlayer');
  const negExtV = doc.createElement('video');
  negExtV.setAttribute('poster', 'https://pbs.twimg.com/ext_tw_video_thumb/12/pu/img/x.jpg');
  negExtV.setAttribute('loop', '');
  negExtPlay.appendChild(negExtV); negExt.appendChild(negExtPlay);
  eq(api.isGifBox(negExt), false, 'v0.5.3：ext_tw_video + loop 判非 GIF');

  const negAmp = doc.createElement('div'); negAmp.setAttribute('data-testid', 'videoComponent');
  const negAmpPlay = doc.createElement('div'); negAmpPlay.setAttribute('data-testid', 'videoPlayer');
  const negAmpV = doc.createElement('video');
  negAmpV.setAttribute('poster', 'https://pbs.twimg.com/amplify_video_thumb/34/img/y.jpg');
  const negAmpSpan = doc.createElement('span'); negAmpSpan.textContent = 'GIF';
  negAmpPlay.appendChild(negAmpV); negAmpPlay.appendChild(negAmpSpan); negAmp.appendChild(negAmpPlay);
  eq(api.isGifBox(negAmp), false, 'v0.5.3：amplify_video + 叶子 GIF 负向优先判非 GIF');

  const posterBox = mkGif('poster');
  eq(api.posterFor(posterBox), 'https://pbs.twimg.com/tweet_video_thumb/abc.jpg?name=orig',
    'v0.5.3：posterFor 读取 video[poster]');
  eq(api.isGifBox(posterBox), true, 'v0.5.3：video[poster] tweet_video_thumb 命中 isGifBox');

  // ⑤ 清理：.xui-mg-nav 与九宫格类同步移除
  resetAll();
  ok(!g4.box.classList.contains('xui-mg') && g4.navs.every((n) => !n.classList.contains('xui-mg-nav')) &&
    !g3.box.classList.contains('xui-mg') && !gMix.box.classList.contains('xui-mg'),
    'v0.5.3：clearGridOn / clearMediaGrid 同步清理 .xui-mg 与 .xui-mg-nav');
  [g3, g4, gMix, vMix, sMix].forEach((x) => x.art.remove());
  api.applyMediaGrid();
  await wait(10);
}

// ===================== v0.5.5 视频下载四层嗅探 + HLS 下载器回归 =====================
async function v054Runtime(api, win, sr, h) {
  const doc = win.document;
  const { wait } = h;

  function bootWith(setup) {
    const vc = new VirtualConsole();
    vc.on('jsdomError', () => {});
    const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
      url: 'https://x.com/home',
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      virtualConsole: vc,
      beforeParse(w) { if (setup) setup(w); },
    });
    let threw = null;
    try { dom.window.eval(CODE); } catch (e) { threw = e; }
    return { dom, win: dom.window, threw };
  }

  // ⓪ v0.5.5 新导出接口
  for (const fn of ['twMediaId', 'safeTwUrl', 'parseM3u8', 'pickMasterVariant', 'downloadHlsMuxed',
    'snapshotPerfMedia', 'scanPerfResources', 'ownVideoBoxes', 'resolveMediaForBox', 'fiberVideoFallback', 'mediaHitFromTarget']) {
    eq(typeof api[fn], 'function', 'v0.5.5 导出接口 ' + fn);
  }
  eq(api.safeTwUrl('https://video.twimg.com/a/b.mp4'), 'https://video.twimg.com/a/b.mp4', 'v0.5.5：safeTwUrl 放行 video.twimg.com');
  eq(api.safeTwUrl('https://video.twimg.com.evil.com/a.mp4'), '', 'v0.5.5：safeTwUrl 拒绝伪造子域');
  eq(api.safeTwUrl('http://video.twimg.com/a.mp4'), '', 'v0.5.5：safeTwUrl 拒绝非 https');
  eq(api.safeTwUrl('https://video.twimg.com:8443/a.mp4'), '', 'v0.5.5：safeTwUrl 拒绝非 443 端口');
  eq(api.twMediaId('https://video.twimg.com/ext_tw_video/123/vid/a.mp4'), '123', 'v0.5.5：twMediaId 提取 ext_tw_video');
  eq(api.twMediaId('https://video.twimg.com/amplify_video/abc_9/vid/a.mp4'), 'abc_9', 'v0.5.5：twMediaId 提取 base62 媒体段');

  // ① 按需 React Fiber 深度提取：box/article 根、memoizedProps / memoizedState / return 链、
  //    unified_card 字符串 JSON、严格 mediaId 过滤防串号
  {
    const mkArt = () => {
      const art = doc.createElement('article'); art.setAttribute('data-testid', 'tweet');
      const box = doc.createElement('div'); box.setAttribute('data-testid', 'videoPlayer');
      const v = doc.createElement('video'); v.setAttribute('poster', 'https://pbs.twimg.com/ext_tw_video_thumb/5101/pu/img/x.jpg');
      box.appendChild(v); art.appendChild(box); doc.body.appendChild(art);
      return { art, box };
    };
    // (1) __reactProps$ + 严格 mediaId 过滤 + 白名单过滤
    const t1 = mkArt();
    t1.box.__reactProps$ = {
      tweet: { rest_id: '5101', legacy: { id_str: '5101' }, video_info: { variants: [
        { bitrate: 300, content_type: 'video/mp4', url: 'https://video.twimg.com/ext_tw_video/5101/vid/low.mp4' },
        { bitrate: 2200, content_type: 'video/mp4', url: 'https://video.twimg.com/ext_tw_video/5101/vid/high.mp4' },
        { bitrate: 100, content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/ext_tw_video/5101/pl/hls.m3u8' },
        { bitrate: 9999, content_type: 'video/mp4', url: 'https://evil.example.com/x.mp4' },
      ] }, media_key: 'mk_5101', media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/5101/pu/img/x.jpg' },
      // 不同 mediaId 的候选必须被忽略（防引用推文/相邻视频串号）
      quoted: { rest_id: '9999', legacy: { id_str: '9999' }, video_info: { variants: [
        { bitrate: 5000, content_type: 'video/mp4', url: 'https://video.twimg.com/ext_tw_video/9999/vid/wrong.mp4' },
      ] }, media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/9999/pu/img/y.jpg' },
    };
    const f1 = api.fiberVideoFallback(t1.box, t1.art, '');
    eq(f1 && f1.url, 'https://video.twimg.com/ext_tw_video/5101/vid/high.mp4', 'v0.5.5：__reactProps$ 提取最高码率 MP4（白名单过滤 + 严格 mediaId）');
    delete t1.box.__reactProps$;
    t1.art.remove();

    // (2) __reactFiber$ return 链
    const t2 = mkArt();
    t2.box.__reactFiber$ = {
      memoizedProps: { nothing: true },
      return: { memoizedProps: { rest_id: '5101', legacy: { id_str: '5101' }, media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/5101/pu/img/x.jpg', video_info: { variants: [
        { bitrate: 1200, content_type: 'video/mp4', url: 'https://video.twimg.com/amplify_video/5101/vid/ret.mp4' },
      ] } } },
    };
    const f2 = api.fiberVideoFallback(t2.box, t2.art, '');
    eq(f2 && f2.url, 'https://video.twimg.com/amplify_video/5101/vid/ret.mp4', 'v0.5.5：__reactFiber$ return 链提取 video_info');
    delete t2.box.__reactFiber$;
    t2.art.remove();

    // (3) 穿过 article 根 + memoizedState + card.legacy.binding_values 字符串 JSON + 忽略引用推文候选
    const t3 = mkArt();
    const unified = JSON.stringify({
      video_info: { variants: [
        { bitrate: 600, content_type: 'video/mp4', url: 'https://video.twimg.com/amplify_video/5101/vid/u.mp4' },
        { bitrate: 1800, content_type: 'video/mp4', url: 'https://video.twimg.com/amplify_video/5101/vid/u_high.mp4' },
      ] },
      media_url_https: 'https://pbs.twimg.com/amplify_video_thumb/5101/img/x.jpg',
    });
    t3.art.__reactFiber$ = {
      memoizedProps: {
        quoteTweet: { rest_id: '8888', legacy: { id_str: '8888' }, media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/8888/pu/img/q.jpg', video_info: { variants: [
          { bitrate: 9000, content_type: 'video/mp4', url: 'https://video.twimg.com/ext_tw_video/8888/vid/quote.mp4' },
        ] } },
      },
      memoizedState: { memoizedState: { value: { card: { legacy: { binding_values: [
        { key: 'unified_card', value: { string_value: unified } },
        { key: 'noise', value: { string_value: 'not-json-without-video' } },
      ] } } } } },
    };
    const f3 = api.fiberVideoFallback(t3.box, t3.art, '');
    eq(f3 && f3.url, 'https://video.twimg.com/amplify_video/5101/vid/u_high.mp4', 'v0.5.5：穿过 article + memoizedState 解析 unified_card 字符串 JSON，忽略引用推文候选');
    delete t3.art.__reactFiber$;
    t3.art.remove();

    // (4) 无 mediaId 的多视频框不兜底；单视频且候选唯一才接受
    const t4 = mkArt();
    const t4vid = t4.box.querySelector('video'); if (t4vid) t4vid.removeAttribute('poster');
    const box2 = doc.createElement('div'); box2.setAttribute('data-testid', 'videoPlayer');
    const v2 = doc.createElement('video'); box2.appendChild(v2); t4.art.appendChild(box2);
    t4.box.__reactProps$ = { video_info: { variants: [{ bitrate: 400, content_type: 'video/mp4', url: 'https://video.twimg.com/ext_tw_video/7777/vid/a.mp4' }] } };
    eq(api.fiberVideoFallback(t4.box, t4.art, ''), null, 'v0.5.5：多视频框且无 mediaId 时 Fiber 不猜');
    delete t4.box.__reactProps$;
    v2.remove(); box2.remove();
    t4.box.__reactProps$ = { video_info: { variants: [{ bitrate: 400, content_type: 'video/mp4', url: 'https://video.twimg.com/ext_tw_video/7777/vid/a.mp4' }] } };
    const f4 = api.fiberVideoFallback(t4.box, t4.art, '');
    eq(f4 && f4.url, 'https://video.twimg.com/ext_tw_video/7777/vid/a.mp4', 'v0.5.5：单视频且候选唯一时无 mediaId 接受兜底');
    delete t4.box.__reactProps$;
    t4.art.remove();

    // (5) ownVideoBoxes 识别本体视频框
    const t5 = mkArt();
    eq(api.ownVideoBoxes(t5.art).length, 1, 'v0.5.5：ownVideoBoxes 识别本体视频框');
    t5.art.remove();
  }

  // ② 按需 performance 快照：白名单 / 碎片过滤 / 精确 mediaId / 多视频不串号 / 同击共用快照
  {
    let perfQueries = 0;
    const entries = [
      { name: 'https://video.twimg.com/ext_tw_video/6201/vid/one.mp4' },
      { name: 'https://video.twimg.com/ext_tw_video/6201/pl/master.m3u8' },
      { name: 'https://video.twimg.com/ext_tw_video/6202/vid/two.mp4' },
      { name: 'https://video.twimg.com/ext_tw_video/6201/seg.m4s' },
      { name: 'https://video.twimg.com/ext_tw_video/6201/seg.ts' },
      { name: 'https://video.twimg.com/ext_tw_video/6201/sub.vtt' },
      { name: 'https://video.twimg.com/ext_tw_video_thumb/6201/pu/img/x.jpg' },
      { name: 'https://video.twimg.com.evil.com/x/a.mp4' },
      { name: 'http://video.twimg.com/x/b.mp4' },
      { name: 'https://video.twimg.com:8443/x/c.mp4' },
      { name: 'https://example.com/x/d.mp4' },
      { name: 'https://video.twimg.com/x/nope.json' },
    ];
    const env = bootWith((w) => {
      try {
        w.performance.getEntriesByType = (t) => {
          if (t !== 'resource') return [];
          perfQueries += 1;
          return entries;
        };
      } catch (e) { /* ignore */ }
    });
    eq(env.threw, null, 'v0.5.5：带 mock performance resource 的 jsdom 装载不抛错');
    const eapi = env.win.__xuiEnhancer;
    if (eapi) {
      const scan = eapi.scanPerfResources();
      ok(Array.isArray(scan) && scan.length === 3, 'v0.5.5：scanPerfResources 只保留白名单 video.twimg.com 的 mp4/m3u8', '实际 ' + (scan && scan.length));
      ok(!scan.some((e) => /\.(?:m4s|ts|vtt)(?:[?#]|$)/.test(e.url)), 'v0.5.5：忽略 .m4s/.ts/.vtt 碎片');
      ok(!scan.some((e) => /evil\.com|example\.com|:8443|^http:/.test(e.url)), 'v0.5.5：伪造域名/非 https/非 443 全部拒绝');
      ok(!scan.some((e) => /\.json/.test(e.url)), 'v0.5.5：非 mp4/m3u8 资源被忽略');
      const p6201 = eapi.snapshotPerfMedia('6201', false, null);
      eq(p6201 && p6201.kind, 'mp4', 'v0.5.5：同一媒体 ID 的 mp4 优先于 m3u8');
      eq(p6201 && p6201.url, 'https://video.twimg.com/ext_tw_video/6201/vid/one.mp4', 'v0.5.5：按 mediaId 精确命中 mp4');
      const p6202 = eapi.snapshotPerfMedia('6202', false, null);
      eq(p6202 && p6202.url, 'https://video.twimg.com/ext_tw_video/6202/vid/two.mp4', 'v0.5.5：按 mediaId 精确命中另一视频');
      eq(eapi.snapshotPerfMedia('6299', false, null), null, 'v0.5.5：有明确 mediaId 却不匹配时绝不跨视频兜底');
      eq(eapi.snapshotPerfMedia('', false, null), null, 'v0.5.5：多视频且无 mediaId 不猜');

      // 通过 resolveMediaForBox 验证同一击 ctx 共用一次 perf 扫描 + memo 缓存
      perfQueries = 0;
      const art = doc.createElement('article'); art.setAttribute('data-testid', 'tweet');
      const mkBox = (id) => {
        const box = doc.createElement('div'); box.setAttribute('data-testid', 'videoPlayer');
        const v = doc.createElement('video'); v.setAttribute('poster', 'https://pbs.twimg.com/ext_tw_video_thumb/' + id + '/pu/img/x.jpg');
        box.appendChild(v); return box;
      };
      const boxA = mkBox('6201'), boxB = mkBox('6202');
      art.appendChild(boxA); art.appendChild(boxB); doc.body.appendChild(art);
      const ctx = { memo: new Map(), perfList: null };
      const hitA = eapi.resolveMediaForBox({ id: 't1', user: 'a' }, boxA, art, ctx);
      eq(hitA && hitA.url, 'https://video.twimg.com/ext_tw_video/6201/vid/one.mp4', 'v0.5.5：resolveMediaForBox 按需命中 mp4');
      eq(perfQueries, 1, 'v0.5.5：点击时现查 performance resource 一次');
      const hitB = eapi.resolveMediaForBox({ id: 't2', user: 'b' }, boxB, art, ctx);
      eq(hitB && hitB.url, 'https://video.twimg.com/ext_tw_video/6202/vid/two.mp4', 'v0.5.5：同击多视频框各自按 mediaId 命中，不串号');
      eq(perfQueries, 1, 'v0.5.5：同一击内多视频框共用一次资源快照（ctx.perfList）');
      ok(ctx.memo.has(boxA) && ctx.memo.has(boxB), 'v0.5.5：同一击内 memo 缓存各 box 解析结果');
      const hitAAgain = eapi.resolveMediaForBox({ id: 't1', user: 'a' }, boxA, art, ctx);
      ok(hitAAgain === hitA && perfQueries === 1, 'v0.5.5：同击重复解析命中 memo，不再扫描');
      // 多视频且无 mediaId：不跨视频兜底
      const boxC = doc.createElement('div'); boxC.setAttribute('data-testid', 'videoPlayer');
      boxC.appendChild(doc.createElement('video')); art.appendChild(boxC);
      eq(eapi.resolveMediaForBox({ id: 't3', user: 'c' }, boxC, art, { memo: new Map(), perfList: null }), null,
        'v0.5.5：多视频框无 mediaId 时 resolveMediaForBox 返回 null（不串号）');
      art.remove();
      try { env.dom.window.close(); } catch (e) { /* ignore */ }
    }
  }

  // ②b 单视频无 mediaId 且唯一候选：按需 perf 兜底采用
  {
    const envSingle = bootWith((w) => {
      try {
        w.performance.getEntriesByType = (t) => (t === 'resource' ? [
          { name: 'https://video.twimg.com/ext_tw_video/6301/vid/only.mp4' },
        ] : []);
      } catch (e) { /* ignore */ }
    });
    const sapi = envSingle.win.__xuiEnhancer;
    if (sapi) {
      const only = sapi.snapshotPerfMedia('', true, null);
      eq(only && only.url, 'https://video.twimg.com/ext_tw_video/6301/vid/only.mp4', 'v0.5.5：单视频且候选唯一时无 mediaId 采用 perf 快照');
      eq(sapi.snapshotPerfMedia('', false, null), null, 'v0.5.5：未确认单视频时无 mediaId 仍拒绝兜底');
      try { envSingle.dom.window.close(); } catch (e) { /* ignore */ }
    }
  }

  // ④ 纯 JS .m3u8 解析与 4 并发分片合并 / 独立音轨 / 失败 abort
  {
    const mkHlsEnv = () => {
      const files = {}, calls = [], aborted = [], progressCalls = [];
      let maxActive = 0, active = 0, blobCreated = 0, lastBlob = null, anchorClicks = [], stateLog = [];
      const env = bootWith((w) => {
        w.URL.createObjectURL = (blob) => { blobCreated += 1; lastBlob = blob; return 'blob:mock-' + blobCreated; };
        w.URL.revokeObjectURL = () => {};
        w.HTMLAnchorElement.prototype.click = function () { anchorClicks.push({ href: this.getAttribute('href') || this.href, download: this.download }); };
        w.GM_download = undefined;
        w.GM_xmlhttpRequest = function (cfg) {
          calls.push(cfg.url);
          const spec = files[cfg.url];
          let finished = false;
          active += 1; if (active > maxActive) maxActive = active;
          const handle = { abort() {
            if (finished) return; finished = true; clearTimeout(timer); active -= 1; aborted.push(cfg.url);
            if (typeof cfg.onabort === 'function') cfg.onabort();
          } };
          const delay = (spec && spec.delay) || 8;
          const timer = setTimeout(() => {
            if (finished) return;
            if (!spec || spec.error) { finished = true; active -= 1; if (typeof cfg.onerror === 'function') cfg.onerror(new Error('mock error')); return; }
            finished = true; active -= 1;
            if (cfg.responseType === 'blob') cfg.onload({ status: 200, response: new w.Blob([spec.text || 'x'], { type: 'application/octet-stream' }) });
            else if (cfg.responseType === 'arraybuffer') cfg.onload({ status: 200, response: spec.buffer || new w.Uint8Array([1, 2, 3, 4]).buffer });
            else cfg.onload({ status: 200, responseText: spec.text || '' });
          }, delay);
          return handle;
        };
      });
      return { env, files, calls, get aborted() { return aborted; }, get maxActive() { return maxActive; },
        get blobCreated() { return blobCreated; }, get lastBlob() { return lastBlob; },
        get anchorClicks() { return anchorClicks; }, get stateLog() { return stateLog; }, progressCalls };
    };

    const masterUrl = 'https://video.twimg.com/ext_tw_video/123/vid/master.m3u8';
    const highUrl = 'https://video.twimg.com/ext_tw_video/123/vid/high/pl.m3u8';
    const masterText = [
      '#EXTM3U', '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360', 'low/pl.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720', 'high/pl.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=1920x1080', 'https://evil.example.com/fake.m3u8',
    ].join('\n');
    const parsedMaster = api.parseM3u8(masterText, masterUrl);
    eq(parsedMaster.isMaster, true, 'v0.5.5：parseM3u8 识别 master');
    eq(parsedMaster.variants.length, 2, 'v0.5.5：parseM3u8 过滤非白名单 variant');
    const topVariant = api.pickMasterVariant(parsedMaster);
    eq(topVariant && topVariant.url, highUrl, 'v0.5.5：pickMasterVariant 按码率/分辨率选最高清');

    // 单轨 fMP4：init + 5 分片，4 并发合并 Blob
    const hEnv = mkHlsEnv();
    hEnv.files[masterUrl] = { text: masterText, delay: 2 };
    hEnv.files[highUrl] = { text: ['#EXTM3U', '#EXT-X-MAP:URI="init.mp4"', '#EXTINF:2,', 'seg0.m4s', '#EXTINF:2,', 'seg1.m4s', '#EXTINF:2,', 'seg2.m4s', '#EXTINF:2,', 'seg3.m4s', '#EXTINF:2,', 'seg4.m4s'].join('\n'), delay: 2 };
    hEnv.files['https://video.twimg.com/ext_tw_video/123/vid/high/init.mp4'] = { buffer: new hEnv.env.win.Uint8Array([1, 1, 1, 1]).buffer, delay: 12 };
    for (let i = 0; i < 5; i++) hEnv.files['https://video.twimg.com/ext_tw_video/123/vid/high/seg' + i + '.m4s'] = { buffer: new hEnv.env.win.Uint8Array([2, 2, 2, 2]).buffer, delay: 15 };
    const hApi = hEnv.env.win.__xuiEnhancer;
    const p1 = hApi.downloadHlsMuxed(masterUrl, { meta: { user: 'alice', id: '123' }, idx: 1, onState: (s) => hEnv.stateLog.push(s) }, (d, t) => hEnv.progressCalls.push([d, t]));
    const blob1 = await p1;
    eq(hEnv.maxActive, 4, 'v0.5.5：HLS 分片下载并发上限 4');
    ok(hEnv.progressCalls.length === 6 && hEnv.progressCalls[hEnv.progressCalls.length - 1][0] === 6 &&
      hEnv.progressCalls[hEnv.progressCalls.length - 1][1] === 6, 'v0.5.5：HLS 进度回调 d/t 完整');
    ok(blob1 && hEnv.blobCreated === 1 && blob1.size === 24, 'v0.5.5：init + 5 分片合并为单个 Blob（4×6=24）');
    ok(hEnv.lastBlob && hEnv.lastBlob.type === 'video/mp4', 'v0.5.5：fMP4 合并 Blob 类型 video/mp4');
    eq(hEnv.anchorClicks[0] && hEnv.anchorClicks[0].download, 'alice_123_1.mp4', 'v0.5.5：HLS 合并后按 用户名_推文ID_序号.mp4 下载');
    ok(hEnv.stateLog.indexOf('done') >= 0, 'v0.5.5：HLS 下载完成回调 onState done');
    try { hEnv.env.dom.window.close(); } catch (e) { /* ignore */ }

    // 独立音轨：抛出 AUDIO_SEPARATE → 弹选择框、不产出无声视频；点「仅下载视频轨」再合并下载
    const aEnv = mkHlsEnv();
    const audioMasterUrl = 'https://video.twimg.com/ext_tw_video/124/vid/master.m3u8';
    const audioVideoUrl = 'https://video.twimg.com/ext_tw_video/124/vid/video.m3u8';
    aEnv.files[audioMasterUrl] = { text: ['#EXTM3U', '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="en",URI="audio.m3u8"', '#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1280x720', 'video.m3u8'].join('\n'), delay: 2 };
    aEnv.files[audioVideoUrl] = { text: ['#EXTM3U', '#EXT-X-MAP:URI="init.mp4"', '#EXTINF:2,', 'v0.m4s'].join('\n'), delay: 2 };
    aEnv.files['https://video.twimg.com/ext_tw_video/124/vid/init.mp4'] = { buffer: new aEnv.env.win.Uint8Array([5, 5, 5, 5]).buffer, delay: 8 };
    aEnv.files['https://video.twimg.com/ext_tw_video/124/vid/v0.m4s'] = { buffer: new aEnv.env.win.Uint8Array([6, 6, 6, 6]).buffer, delay: 8 };
    const aApi = aEnv.env.win.__xuiEnhancer;
    let sepErr = null;
    try { await aApi.downloadHlsMuxed(audioMasterUrl, { meta: { user: 'bob', id: '124' }, idx: 1 }); }
    catch (e) { sepErr = e; }
    eq(sepErr && sepErr.code, 'AUDIO_SEPARATE', 'v0.5.5：音画分离抛 AUDIO_SEPARATE，不静默合并无声视频');
    const aDoc = aEnv.env.win.document;
    const aArt = aDoc.createElement('article'); aArt.setAttribute('data-testid', 'tweet');
    const aName = aDoc.createElement('div'); aName.setAttribute('data-testid', 'User-Name');
    const aLink = aDoc.createElement('a'); aLink.setAttribute('href', '/bob/status/124'); aName.appendChild(aLink); aArt.appendChild(aName);
    const aBox = aDoc.createElement('div'); aBox.setAttribute('data-testid', 'videoPlayer');
    aBox.getBoundingClientRect = () => ({ left: 10, top: 10, right: 310, bottom: 210, width: 300, height: 200 });
    const aVid = aDoc.createElement('video'); aVid.setAttribute('src', audioMasterUrl);
    aBox.appendChild(aVid); aArt.appendChild(aBox); aDoc.body.appendChild(aArt);
    const aShadow = aDoc.getElementById('xui-host').shadowRoot;
    const aFloat = aShadow.querySelector('.xui-float-dl');
    aBox.dispatchEvent(new aEnv.env.win.MouseEvent('pointerover', { bubbles: true }));
    aFloat.click();
    await wait(40);
    const sepBox = aShadow.querySelector('.xui-hlsinfo');
    ok(!!sepBox && !!sepBox.querySelector('.xui-hlsvideodl'), 'v0.5.5：音画分离弹出选择框（含仅下载视频轨按钮）');
    eq(aEnv.anchorClicks.length, 0, 'v0.5.5：音画分离不直接产出无声视频下载');
    eq(sepBox && sepBox.querySelector('.xui-hlsurl') && sepBox.querySelector('.xui-hlsurl').value, audioMasterUrl, 'v0.5.5：选择框展示最高清 master m3u8');
    if (sepBox && sepBox.querySelector('.xui-hlsvideodl')) sepBox.querySelector('.xui-hlsvideodl').click();
    await wait(80);
    ok(aEnv.anchorClicks.length === 1 && aEnv.anchorClicks[0].download === 'bob_124_1.mp4', 'v0.5.5：点击仅下载视频轨后再拉分片合并下载');
    try { aEnv.env.dom.window.close(); } catch (e) { /* ignore */ }

    // 失败 abort 回收：一个分片失败时中止其余在途请求，不产出 Blob/下载
    const fEnv = mkHlsEnv();
    const failPl = 'https://video.twimg.com/ext_tw_video/125/vid/pl.m3u8';
    fEnv.files[failPl] = { text: ['#EXTM3U', '#EXTINF:2,', 's0.m4s', '#EXTINF:2,', 's1.m4s', '#EXTINF:2,', 's2.m4s', '#EXTINF:2,', 's3.m4s', '#EXTINF:2,', 's4.m4s'].join('\n'), delay: 2 };
    fEnv.files['https://video.twimg.com/ext_tw_video/125/vid/s0.m4s'] = { error: true, delay: 4 };
    for (let i = 1; i < 5; i++) fEnv.files['https://video.twimg.com/ext_tw_video/125/vid/s' + i + '.m4s'] = { buffer: new fEnv.env.win.Uint8Array([3, 3]).buffer, delay: 120 };
    const fApi = fEnv.env.win.__xuiEnhancer;
    let failErr = null;
    try { await fApi.downloadHlsMuxed(failPl, { meta: { user: 'c', id: '125' }, idx: 1 }); }
    catch (e) { failErr = e; }
    ok(!!failErr, 'v0.5.5：HLS 分片失败 Promise 拒绝');
    await wait(20);
    ok(fEnv.aborted.length >= 1, 'v0.5.5：分片失败自动 abort 其余在途请求');
    eq(fEnv.blobCreated, 0, 'v0.5.5：分片失败不创建 Blob');
    eq(fEnv.anchorClicks.length, 0, 'v0.5.5：分片失败不触发下载');
    try { fEnv.env.dom.window.close(); } catch (e) { /* ignore */ }
  }

  // ⑤ triggerDownload：GM_download 失败自动降级 GM_xmlhttpRequest blob；成功时不重复触发
  {
    const mkDlEnv = (dlBehavior) => {
      const log = { states: [], xhr: [], blobs: 0, anchors: [], downloadCalls: [] };
      const env = bootWith((w) => {
        w.URL.createObjectURL = () => { log.blobs += 1; return 'blob:dl-' + log.blobs; };
        w.URL.revokeObjectURL = () => {};
        w.HTMLAnchorElement.prototype.click = function () { log.anchors.push({ href: this.getAttribute('href') || this.href, download: this.download }); };
        w.GM_download = function (cfg) {
          log.downloadCalls.push(cfg);
          if (dlBehavior === 'throw') throw new Error('sync');
          setTimeout(() => {
            if (dlBehavior === 'ok') { if (typeof cfg.onload === 'function') cfg.onload(); }
            else if (dlBehavior === 'error') { if (typeof cfg.onerror === 'function') cfg.onerror({ error: 'net' }); }
          }, 1);
        };
        w.GM_xmlhttpRequest = function (cfg) {
          log.xhr.push(cfg);
          setTimeout(() => {
            if (cfg.responseType === 'blob') {
              const blob = new w.Blob([new w.Uint8Array([9, 8, 7])], { type: 'image/jpeg' });
              cfg.onload({ status: 200, response: blob });
            }
          }, 2);
        };
      });
      return { env, log };
    };
    const mkPhotoArt = (w, url) => {
      const d = w.document;
      const art = d.createElement('article'); art.setAttribute('data-testid', 'tweet');
      const un = d.createElement('div'); un.setAttribute('data-testid', 'User-Name');
      const a = d.createElement('a'); a.setAttribute('href', '/alice/status/321'); un.appendChild(a); art.appendChild(un);
      const box = d.createElement('div'); box.setAttribute('data-testid', 'tweetPhoto');
      box.getBoundingClientRect = () => ({ left: 20, top: 20, right: 320, bottom: 220, width: 300, height: 200 });
      const img = d.createElement('img'); img.setAttribute('src', url); box.appendChild(img); art.appendChild(box);
      d.body.appendChild(art); return { art, box };
    };
    // GM_download 成功：只走级 1，不调 GM_xmlhttpRequest，不再触发 blob/anchor
    const okEnv = mkDlEnv('ok');
    const okApi = okEnv.env.win.__xuiEnhancer;
    const okPhoto = mkPhotoArt(okEnv.env.win, 'https://pbs.twimg.com/media/OKDL?name=orig');
    okPhoto.box.dispatchEvent(new okEnv.env.win.MouseEvent('pointerover', { bubbles: true }));
    const okBtn = okEnv.env.win.document.getElementById('xui-host').shadowRoot.querySelector('.xui-float-dl');
    okBtn.click();
    await wait(30);
    eq(okEnv.log.downloadCalls.length, 1, 'v0.5.5：GM_download 级 1 被调用');
    eq(okEnv.log.xhr.length, 0, 'v0.5.5：GM_download 成功时不触发 GM_xmlhttpRequest 降级');
    eq(okEnv.log.blobs + okEnv.log.anchors.length, 0, 'v0.5.5：GM_download 成功时不重复触发 blob/anchor');
    eq(okEnv.log.states.length, 0, 'v0.5.5：triggerDownload 内部三态由按钮回调驱动（无外部 report 不报错）');
    try { okEnv.env.dom.window.close(); } catch (e) { /* ignore */ }

    // GM_download 失败 → 级 2 blob → createObjectURL + clickAnchor(obj,true)
    for (const mode of ['error', 'throw']) {
      const fb = mkDlEnv(mode);
      const fbApi = fb.env.win.__xuiEnhancer;
      const fbPhoto = mkPhotoArt(fb.env.win, 'https://pbs.twimg.com/media/FBDL?name=orig');
      fbPhoto.box.dispatchEvent(new fb.env.win.MouseEvent('pointerover', { bubbles: true }));
      const fbBtn = fb.env.win.document.getElementById('xui-host').shadowRoot.querySelector('.xui-float-dl');
      fbBtn.click();
      await wait(40);
      eq(fb.log.xhr.length, 1, 'v0.5.5：GM_download ' + mode + ' 后降级 GM_xmlhttpRequest 一次');
      ok(fb.log.xhr[0] && fb.log.xhr[0].method === 'GET' && fb.log.xhr[0].responseType === 'blob' && fb.log.xhr[0].timeout === 180000,
        'v0.5.5：blob 降级使用 GET + responseType blob + 180s 超时');
      ok(fb.log.xhr[0] && fb.log.xhr[0].url.indexOf('https://pbs.twimg.com/') === 0, 'v0.5.5：blob 降级只向白名单 pbs.twimg.com 发起');
      eq(fb.log.blobs, 1, 'v0.5.5：blob 成功创建本地 ObjectURL');
      ok(fb.log.anchors.length === 1 && fb.log.anchors[0].href.indexOf('blob:') === 0 &&
        fb.log.anchors[0].download === 'alice_321_1.jpg', 'v0.5.5：blob 经 clickAnchor(..., true) 保存为 用户名_推文ID_序号.jpg');
      try { fb.env.dom.window.close(); } catch (e) { /* ignore */ }
    }
  }

  // ⑥ 本体 card.wrapper 视频放行 / 引用卡片视频排除；详情页 tweetMeta 防污染；reconcileRoute 不秒删 hlsBox
  {
    const art1 = doc.createElement('article'); art1.setAttribute('data-testid', 'tweet');
    const card1 = doc.createElement('div'); card1.setAttribute('data-testid', 'card.wrapper');
    const vp1 = doc.createElement('div'); vp1.setAttribute('data-testid', 'videoPlayer');
    vp1.appendChild(doc.createElement('video')); card1.appendChild(vp1); art1.appendChild(card1); doc.body.appendChild(art1);
    eq(api.ownMediaBoxes(art1).length, 1, 'v0.5.5：本体推文 Video/Unified/Amplify Card 视频放行');
    art1.remove();

    const art2 = doc.createElement('article'); art2.setAttribute('data-testid', 'tweet');
    const quote2 = doc.createElement('div'); quote2.setAttribute('data-testid', 'quoteTweet');
    const card2 = doc.createElement('div'); card2.setAttribute('data-testid', 'card.wrapper');
    const vp2 = doc.createElement('div'); vp2.setAttribute('data-testid', 'videoPlayer');
    vp2.appendChild(doc.createElement('video')); card2.appendChild(vp2); quote2.appendChild(card2); art2.appendChild(quote2); doc.body.appendChild(art2);
    eq(api.ownMediaBoxes(art2).length, 0, 'v0.5.5：引用推文卡片视频仍被排除');
    art2.remove();

    // 详情页 tweetMeta：引用推文链接/正文链接不污染主推文
    const detail = doc.createElement('article'); detail.setAttribute('data-testid', 'tweet');
    const quote = doc.createElement('div'); quote.setAttribute('data-testid', 'quoteTweet');
    const quoteLink = doc.createElement('a'); quoteLink.setAttribute('href', '/bob/status/999');
    const quoteTime = doc.createElement('time'); quoteLink.appendChild(quoteTime); quote.appendChild(quoteLink); detail.appendChild(quote);
    const ownLink = doc.createElement('a'); ownLink.setAttribute('href', '/alice/status/123456');
    const ownTime = doc.createElement('time'); ownLink.appendChild(ownTime); detail.appendChild(ownLink);
    const text = doc.createElement('div'); text.setAttribute('data-testid', 'tweetText');
    const textLink = doc.createElement('a'); textLink.setAttribute('href', '/evil/status/888'); text.appendChild(textLink); detail.appendChild(text);
    doc.body.appendChild(detail);
    const dm = api.tweetMeta(detail);
    eq(dm.user + '/' + dm.id, 'alice/123456', 'v0.5.5：详情页 tweetMeta 不被引用推文/正文链接污染');
    detail.remove();

    // 评论区回复 article 不套用 location.pathname 焦点 id
    const pc = doc.createElement('div'); pc.setAttribute('data-testid', 'primaryColumn');
    const focusArt = doc.createElement('article'); focusArt.setAttribute('data-testid', 'tweet');
    const replyArt = doc.createElement('article'); replyArt.setAttribute('data-testid', 'tweet');
    pc.appendChild(focusArt); pc.appendChild(replyArt); doc.body.appendChild(pc);
    const prevUrl = win.location.pathname;
    win.history.pushState({}, '', '/alice/status/123456');
    await wait(30);
    eq(api.tweetMeta(replyArt).id, 'tweet', 'v0.5.5：评论区回复 article 不被 location.pathname 焦点 id 污染');
    win.history.pushState({}, '', prevUrl || '/home');
    await wait(450);
    pc.remove();

    api.showHlsInfo('https://video.twimg.com/x/keep.m3u8');
    const keepBox = sr.querySelector('.xui-hlsinfo');
    ok(!!keepBox && keepBox.querySelector('.xui-hlsurl').value === 'https://video.twimg.com/x/keep.m3u8', 'v0.5.5：showHlsInfo 创建 HLS 框');
    api.onRoute();
    await wait(480);
    ok(!!sr.querySelector('.xui-hlsinfo') && sr.querySelector('.xui-hlsinfo').querySelector('.xui-hlsurl').value === 'https://video.twimg.com/x/keep.m3u8',
      'v0.5.5：reconcileRoute 不再秒删 hlsBox');
    const closeBtn = sr.querySelector('.xui-hlsinfo .xui-hlsclose');
    if (closeBtn) closeBtn.click();
  }
}


// ===================== v0.5.6 宽列媒体 / 九宫格 / 个人主页回归 =====================
async function v056Runtime(api, win, sr, h) {
  const doc = win.document;
  const { wait } = h;
  const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1ZkAAAAASUVORK5CYII=';
  const styleText = (doc.getElementById('xui-style') || {}).textContent || '';

  // ① CSS 契约：.xui-vhost / .xui-vchain / .xui-wide-inner / 九宫格 5–9 比例 / 单元格包装层
  ok(styleText.indexOf('.xui-vhost{ padding-top:0 !important; padding-bottom:0 !important; width:100% !important;') >= 0 &&
    styleText.indexOf('aspect-ratio:var(--xui-vr, 16 / 9) !important; max-height:min(560px, 68vh) !important;') >= 0,
    'v0.5.6：.xui-vhost 有界 aspect-ratio 舞台样式存在');
  ok(styleText.indexOf('.xui-vchain{ width:100% !important; max-width:100% !important; min-width:0 !important;') >= 0,
    'v0.5.6：.xui-vchain 中间包装层铺满样式存在');
  ok(styleText.indexOf('.xui-vhost [data-testid="videoComponent"]:not(:fullscreen):not(:-webkit-full-screen), .xui-vhost [data-testid="videoPlayer"]:not(:fullscreen):not(:-webkit-full-screen){') >= 0 &&
    styleText.indexOf('.xui-vhost [data-testid="videoPlayer"]:fullscreen, .xui-vhost [data-testid="videoPlayer"]:-webkit-full-screen,') >= 0,
    'v0.5.6：视频链路铺满与全屏还原规则存在');
  ok(styleText.indexOf('.xui-wide-inner{ max-width:none !important; width:100% !important; min-width:0 !important; }') >= 0,
    'v0.5.6：.xui-wide-inner 解除深层 max-width 规则存在');
  ok(styleText.indexOf('.xui-mg[data-cols="3"]{ aspect-ratio:16/10; }') >= 0 &&
    styleText.indexOf('.xui-mg[data-n="7"], .xui-mg[data-n="8"], .xui-mg[data-n="9"]{ aspect-ratio:4/3; }') >= 0,
    'v0.5.6：5–9 图九宫格显式 aspect-ratio 规则存在');
  ok(styleText.indexOf('.xui-mg-cell > a, .xui-mg-cell > div, .xui-mg-cell a[href*="/photo/"]{ display:block !important; width:100% !important; height:100% !important;') >= 0,
    'v0.5.6：.xui-mg-cell 中间 a/div 包装层铺满（防 4 竖图缩成窄条）');
  ok(styleText.indexOf('.xui-mg [data-testid="tweetPhoto"] div[style*="background-image"]{ width:100% !important; height:100% !important; }') >= 0,
    'v0.5.6：九宫格背景图 div 铺满');
  ok(!/\[data-testid="(?:tweetPhoto|videoPlayer|videoComponent)"\][^{}]*\{[^}]*position:\s*(?:relative|absolute)\s*!important/.test(
    (styleText.match(/\.xui-vhost[^{]*\{[^}]*\}|\.xui-mg\{[^}]*\}|\.xui-mg-cell\{[^}]*\}/g) || []).join('')) &&
    styleText.indexOf(':has(') < 0,
    'v0.5.6：新增规则不写媒体盒 position、不用 :has()');
  for (const fn of ['applyVideoFitForArticle', 'clearVideoFit', 'unlockPrimaryInner', 'syncGridHosts']) {
    eq(typeof api[fn], 'function', 'v0.5.6 导出接口 ' + fn);
  }

  // ② applyVideoFitForArticle：2 视频并排共用外层 56.25% 占位盒 + 单竖屏 125%
  const mkVideoArt = (outerPad, single) => {
    const art = doc.createElement('article'); art.setAttribute('data-testid', 'tweet');
    const outer = doc.createElement('div');
    outer.style.position = 'relative'; outer.style.paddingBottom = outerPad;
    const inner = doc.createElement('div');
    inner.style.position = 'absolute'; inner.style.inset = '0';
    const comp = doc.createElement('div'); comp.setAttribute('data-testid', 'videoComponent');
    const player = doc.createElement('div'); player.setAttribute('data-testid', 'videoPlayer');
    player.appendChild(doc.createElement('video')); comp.appendChild(player); inner.appendChild(comp);
    if (!single) {
      const col2 = doc.createElement('div');
      const comp2 = doc.createElement('div'); comp2.setAttribute('data-testid', 'videoComponent');
      const player2 = doc.createElement('div'); player2.setAttribute('data-testid', 'videoPlayer');
      player2.appendChild(doc.createElement('video')); comp2.appendChild(player2); col2.appendChild(comp2); inner.appendChild(col2);
    }
    outer.appendChild(inner); art.appendChild(outer); doc.body.appendChild(art);
    return { art, outer, inner, comp };
  };
  const twoV = mkVideoArt('56.25%', false);
  api.applyVideoFitForArticle(twoV.art);
  ok(twoV.outer.classList.contains('xui-vhost'), 'v0.5.6：2 视频外层占位盒标 .xui-vhost');
  eq(twoV.outer.style.getPropertyValue('--xui-vr'), '1.7778', 'v0.5.6：56.25% 换算 --xui-vr=1.7778');
  ok(twoV.inner.classList.contains('xui-vchain'), 'v0.5.6：占位盒与媒体盒间 absolute 包装层标 .xui-vchain');
  eq(twoV.art.getAttribute('data-xui-vsig'), '2:videoComponent,videoComponent', 'v0.5.6：视频舞台签名写入 data-xui-vsig');
  api.clearVideoFit(twoV.art);
  ok(!twoV.outer.classList.contains('xui-vhost') && !twoV.inner.classList.contains('xui-vchain') &&
    !twoV.outer.style.getPropertyValue('--xui-vr') && !twoV.art.hasAttribute('data-xui-vsig'),
    'v0.5.6：clearVideoFit 清理完整');
  twoV.art.remove();

  const oneV = mkVideoArt('177.78%', true);
  api.applyVideoFitForArticle(oneV.art);
  eq(oneV.outer.style.getPropertyValue('--xui-vr'), '0.5625', 'v0.5.6：177.78% 换算 --xui-vr=0.5625');
  api.clearVideoFit(oneV.art);
  const vertV = mkVideoArt('125%', true);
  api.applyVideoFitForArticle(vertV.art);
  eq(vertV.outer.style.getPropertyValue('--xui-vr'), '0.8', 'v0.5.6：125% 换算 --xui-vr=0.8');
  api.clearVideoFit(vertV.art);
  vertV.art.remove();

  // 视频 + 图片混排：两格共享外层占位盒，均被 .xui-vhost/.xui-vchain 覆盖
  const mixArt = doc.createElement('article'); mixArt.setAttribute('data-testid', 'tweet');
  const mixOuter = doc.createElement('div'); mixOuter.style.paddingBottom = '56.25%';
  const mixInner = doc.createElement('div'); mixInner.style.position = 'absolute'; mixInner.style.inset = '0';
  const mixV = doc.createElement('div'); mixV.setAttribute('data-testid', 'videoComponent');
  const mixVP = doc.createElement('div'); mixVP.setAttribute('data-testid', 'videoPlayer');
  mixVP.appendChild(doc.createElement('video')); mixV.appendChild(mixVP);
  const mixCol = doc.createElement('div'); mixCol.appendChild(mixV);
  const mixPhoto = doc.createElement('div'); mixPhoto.setAttribute('data-testid', 'tweetPhoto');
  const mixImg = doc.createElement('img'); mixImg.src = PIXEL; mixPhoto.appendChild(mixImg);
  mixInner.appendChild(mixCol); mixInner.appendChild(mixPhoto);
  mixOuter.appendChild(mixInner); mixArt.appendChild(mixOuter); doc.body.appendChild(mixArt);
  api.applyVideoFitForArticle(mixArt);
  ok(mixOuter.classList.contains('xui-vhost') && mixInner.classList.contains('xui-vchain') && mixCol.classList.contains('xui-vchain'),
    'v0.5.6：视频+图混排外层标 .xui-vhost，中间包装层标 .xui-vchain');
  api.resetInjected();
  ok(!mixOuter.classList.contains('xui-vhost') && !mixInner.classList.contains('xui-vchain'),
    'v0.5.6：resetInjected/clearMediaGrid 清理视频舞台');
  mixArt.remove();

  // .xui-mg 内媒体不被视频舞台触碰
  const gifArt = doc.createElement('article'); gifArt.setAttribute('data-testid', 'tweet');
  const gifOuter = doc.createElement('div'); gifOuter.style.paddingBottom = '56.25%'; gifOuter.style.overflowX = 'auto';
  const gifBox = doc.createElement('div');
  for (let i = 0; i < 4; i++) {
    const cell = doc.createElement('div');
    const comp = doc.createElement('div'); comp.setAttribute('data-testid', 'videoComponent');
    const vp = doc.createElement('div'); vp.setAttribute('data-testid', 'videoPlayer'); vp.setAttribute('aria-label', 'GIF');
    vp.appendChild(doc.createElement('video')); comp.appendChild(vp); cell.appendChild(comp); gifBox.appendChild(cell);
  }
  gifOuter.appendChild(gifBox); gifArt.appendChild(gifOuter); doc.body.appendChild(gifArt);
  api.applyMediaGrid();
  api.applyVideoFitForArticle(gifArt);
  ok(gifOuter.classList.contains('xui-mg-host') && !gifOuter.classList.contains('xui-vhost') &&
    !gifArt.querySelector('.xui-vhost, .xui-vchain'),
    'v0.5.6：.xui-mg 内 GIF 媒体不被 applyVideoFit 二次触碰');
  gifArt.remove();
  api.resetInjected();

  // ③ 5 图九宫格：4 层嵌套含中间 absolute 祖先 -> 深层 .xui-mg-host 标记与清理
  const g5art = doc.createElement('article'); g5art.setAttribute('data-testid', 'tweet');
  const wrap1 = doc.createElement('div'); wrap1.style.paddingBottom = '56.25%';
  const wrap2 = doc.createElement('div'); wrap2.style.position = 'absolute'; wrap2.style.inset = '0';
  const wrap3 = doc.createElement('div');
  const wrap4 = doc.createElement('div');
  const g5box = doc.createElement('div');
  for (let i = 0; i < 5; i++) {
    const cell = doc.createElement('div');
    const photo = doc.createElement('div'); photo.setAttribute('data-testid', 'tweetPhoto');
    const im = doc.createElement('img'); im.src = PIXEL; photo.appendChild(im); cell.appendChild(photo); g5box.appendChild(cell);
  }
  wrap4.appendChild(g5box); wrap3.appendChild(wrap4); wrap2.appendChild(wrap3); wrap1.appendChild(wrap2); g5art.appendChild(wrap1);
  doc.body.appendChild(g5art);
  api.applyMediaGrid();
  ok(g5box.classList.contains('xui-mg') && g5box.getAttribute('data-n') === '5' && g5box.getAttribute('data-cols') === '3',
    'v0.5.6：5 图容器进入 data-cols=3 九宫格');
  ok(wrap1.classList.contains('xui-mg-host') && wrap2.classList.contains('xui-mg-host'),
    'v0.5.6：5 图 4 层嵌套（外层占位 + 中间 absolute，超出旧 3 层上限）标 .xui-mg-host');
  // 签名命中早退仍同步宿主（先清掉宿主类再调用 applyMediaGrid）
  wrap1.classList.remove('xui-mg-host'); wrap2.classList.remove('xui-mg-host');
  api.applyMediaGrid();
  ok(wrap1.classList.contains('xui-mg-host') && wrap2.classList.contains('xui-mg-host'),
    'v0.5.6：签名早退前 syncGridHosts 仍补回 .xui-mg-host');
  api.resetInjected();
  ok(!wrap1.classList.contains('xui-mg-host') && !wrap2.classList.contains('xui-mg-host') &&
    !g5box.classList.contains('xui-mg'),
    'v0.5.6：clearGridOn/clearMediaGrid 深度清理 4 层外的 .xui-mg-host 与 .xui-mg');
  g5art.remove();

  // ④ 4 竖屏图带窄 <a> 包装：cell 包装 CSS 规则存在且宫格结构正确
  const v4art = doc.createElement('article'); v4art.setAttribute('data-testid', 'tweet');
  const v4box = doc.createElement('div');
  for (let i = 0; i < 4; i++) {
    const cell = doc.createElement('div');
    const a = doc.createElement('a'); a.setAttribute('href', '/alice/status/1/photo/' + (i + 1));
    const photo = doc.createElement('div'); photo.setAttribute('data-testid', 'tweetPhoto');
    const im = doc.createElement('img'); im.src = PIXEL; photo.appendChild(im); a.appendChild(photo); cell.appendChild(a); v4box.appendChild(cell);
  }
  v4art.appendChild(v4box); doc.body.appendChild(v4art);
  api.applyMediaGrid();
  ok(v4box.classList.contains('xui-mg') && v4box.querySelectorAll('.xui-mg-cell').length === 4,
    'v0.5.6：4 竖屏图（含窄 a 包装）进入 2×2 九宫格');
  ok(v4box.querySelectorAll('.xui-mg-cell > a').length === 4 &&
    /\.xui-mg-cell > a, \.xui-mg-cell > div, \.xui-mg-cell a\[href\*="\/photo\/"\]\{[^}]*width:100% !important; height:100% !important;/.test(styleText),
    'v0.5.6：.xui-mg-cell 直接 a/div 包装层被规则拉满');
  v4art.remove();
  api.resetInjected();

  // ⑤ 个人主页：primaryColumn 内深层 max-width:600px 包装被 unlockPrimaryInner 标 .xui-wide-inner
  const pc = doc.createElement('div'); pc.setAttribute('data-testid', 'primaryColumn');
  const lv1 = doc.createElement('div');
  const lv2 = doc.createElement('div');
  const lv3 = doc.createElement('div'); lv3.style.maxWidth = '600px';
  const section = doc.createElement('section'); section.setAttribute('role', 'region');
  const cellDiv = doc.createElement('div'); cellDiv.setAttribute('data-testid', 'cellInnerDiv');
  const art = doc.createElement('article'); art.setAttribute('data-testid', 'tweet');
  const photo = doc.createElement('div'); photo.setAttribute('data-testid', 'tweetPhoto');
  art.appendChild(photo); cellDiv.appendChild(art); section.appendChild(cellDiv);
  lv3.appendChild(section); lv2.appendChild(lv3); lv1.appendChild(lv2); pc.appendChild(lv1);
  const profHeader = doc.createElement('div'); profHeader.setAttribute('data-testid', 'UserProfileHeader_Items');
  const hWrap = doc.createElement('div');
  hWrap.appendChild(profHeader); lv2.appendChild(hWrap);
  doc.body.appendChild(pc);
  api.unlockPrimaryInner();
  ok(lv1.classList.contains('xui-wide-inner') && lv2.classList.contains('xui-wide-inner') &&
    lv3.classList.contains('xui-wide-inner') &&
    !cellDiv.classList.contains('xui-wide-inner') && !art.classList.contains('xui-wide-inner'),
    'v0.5.7：个人主页 section 以上 max-width:600px 包装层标 .xui-wide-inner，但不标 cellInnerDiv/article');
  ok(!cellDiv.classList.contains('xui-wide-inner'),
    'v0.5.7：unlockPrimaryInner 绝不给 [data-testid="cellInnerDiv"] 打 .xui-wide-inner');
  ok(hWrap.classList.contains('xui-wide-inner') && !profHeader.classList.contains('xui-wide-inner'),
    'v0.5.6：UserProfileHeader_Items 包装层标 .xui-wide-inner（内容盒本身不动）');
  ok(!pc.classList.contains('xui-wide-inner') && !photo.classList.contains('xui-wide-inner'),
    'v0.5.6：unlockPrimaryInner 不标 primaryColumn 自身，也不碰 article 内部子节点');
  // 传入 article / cellInnerDiv 作用域时也不得向上污染虚拟列表行
  lv1.classList.remove('xui-wide-inner'); lv2.classList.remove('xui-wide-inner');
  lv3.classList.remove('xui-wide-inner'); section.classList.remove('xui-wide-inner'); hWrap.classList.remove('xui-wide-inner');
  api.unlockPrimaryInner(art);
  ok(!cellDiv.classList.contains('xui-wide-inner') && !art.classList.contains('xui-wide-inner'),
    'v0.5.7：unlockPrimaryInner(article) 不向上污染 cellInnerDiv / article');
  api.unlockPrimaryInner();
  ok(lv3.classList.contains('xui-wide-inner') && !cellDiv.classList.contains('xui-wide-inner') &&
    !art.classList.contains('xui-wide-inner'),
    'v0.5.7：全量种子仍解除个人主页 section 以上 max-width:600px，但不标 cellInnerDiv');
  api.teardownPaused();
  ok(!lv1.classList.contains('xui-wide-inner') && !lv3.classList.contains('xui-wide-inner'),
    'v0.5.6：teardownPaused 清理 .xui-wide-inner');
  pc.remove();
  api.apply(); api.scanNow();
  await wait(10);

  // ⑥ v0.5.7：带 padding:12px 16px 外壳的无比例盒视频推文不被误打 .xui-vhost / .xui-vchain
  {
    const art = doc.createElement('article'); art.setAttribute('data-testid', 'tweet');
    const shell = doc.createElement('div'); shell.style.padding = '12px 16px';
    const row = doc.createElement('div');
    const col = doc.createElement('div');
    const un = doc.createElement('div'); un.setAttribute('data-testid', 'User-Name'); un.textContent = '@alice';
    const txt = doc.createElement('div'); txt.setAttribute('data-testid', 'tweetText'); txt.textContent = '无比例盒视频';
    const media = doc.createElement('div');
    const comp = doc.createElement('div'); comp.setAttribute('data-testid', 'videoComponent');
    const player = doc.createElement('div'); player.setAttribute('data-testid', 'videoPlayer');
    player.appendChild(doc.createElement('video')); comp.appendChild(player); media.appendChild(comp);
    const bar = doc.createElement('div'); bar.setAttribute('role', 'group');
    const reply = doc.createElement('button'); reply.setAttribute('data-testid', 'reply'); bar.appendChild(reply);
    col.appendChild(un); col.appendChild(txt); col.appendChild(media); col.appendChild(bar);
    row.appendChild(col); shell.appendChild(row); art.appendChild(shell); doc.body.appendChild(art);
    api.applyVideoFitForArticle(art);
    ok(!shell.classList.contains('xui-vhost') && !shell.classList.contains('xui-vchain') &&
      !row.classList.contains('xui-vhost') && !col.classList.contains('xui-vhost') &&
      !art.querySelector('.xui-vhost, .xui-vchain'),
      'v0.5.7：padding:12px 16px 外壳的无比例盒视频推文不被打 .xui-vhost/.xui-vchain');
    // 有内联百分比占位盒时只标纯媒体占位盒，不标外壳
    const ratioOuter = doc.createElement('div'); ratioOuter.style.position = 'relative'; ratioOuter.style.paddingBottom = '56.25%';
    const ratioInner = doc.createElement('div'); ratioInner.style.position = 'absolute'; ratioInner.style.inset = '0';
    const vComp = doc.createElement('div'); vComp.setAttribute('data-testid', 'videoComponent');
    const vPlayer = doc.createElement('div'); vPlayer.setAttribute('data-testid', 'videoPlayer');
    vPlayer.appendChild(doc.createElement('video')); vComp.appendChild(vPlayer); ratioInner.appendChild(vComp); ratioOuter.appendChild(ratioInner);
    media.appendChild(ratioOuter);
    api.applyVideoFitForArticle(art);
    ok(ratioOuter.classList.contains('xui-vhost') && ratioInner.classList.contains('xui-vchain') &&
      !shell.classList.contains('xui-vhost') && !shell.classList.contains('xui-vchain') &&
      !row.classList.contains('xui-vchain') && !col.classList.contains('xui-vchain'),
      'v0.5.7：内联百分比占位盒仅标自身与纯媒体链，不污染外壳');
    api.clearVideoFit(art);
    art.remove();
  }

  // ⑦ v0.5.7：4 图 / 5 图推文外壳（含 User-Name/tweetText/reply）绝不被打 .xui-mg-host
  for (const n of [4, 5]) {
    const art = doc.createElement('article'); art.setAttribute('data-testid', 'tweet');
    const shell = doc.createElement('div'); shell.style.padding = '12px 16px';
    const row = doc.createElement('div');
    const col = doc.createElement('div');
    const un = doc.createElement('div'); un.setAttribute('data-testid', 'User-Name'); un.textContent = '@alice';
    const txt = doc.createElement('div'); txt.setAttribute('data-testid', 'tweetText'); txt.textContent = n + ' 图推文';
    const box = doc.createElement('div');
    for (let i = 0; i < n; i++) {
      const cell = doc.createElement('div');
      const photo = doc.createElement('div'); photo.setAttribute('data-testid', 'tweetPhoto');
      const img = doc.createElement('img'); img.src = PIXEL; photo.appendChild(img); cell.appendChild(photo); box.appendChild(cell);
    }
    const bar = doc.createElement('div'); bar.setAttribute('role', 'group');
    const reply = doc.createElement('button'); reply.setAttribute('data-testid', 'reply'); bar.appendChild(reply);
    col.appendChild(un); col.appendChild(txt); col.appendChild(box); col.appendChild(bar);
    row.appendChild(col); shell.appendChild(row); art.appendChild(shell); doc.body.appendChild(art);
    api.applyMediaGrid();
    ok(box.classList.contains('xui-mg') && box.getAttribute('data-n') === String(n),
      'v0.5.7：' + n + ' 图推文进入九宫格');
    ok(!shell.classList.contains('xui-mg-host') && !row.classList.contains('xui-mg-host') &&
      !col.classList.contains('xui-mg-host') &&
      !Array.prototype.some.call(art.querySelectorAll('.xui-mg-host'), (x) =>
        x.querySelector && x.querySelector('[data-testid="User-Name"], [data-testid="tweetText"], [data-testid="reply"]')),
      'v0.5.7：' + n + ' 图推文外壳（含 User-Name/tweetText/reply）绝不被打 .xui-mg-host');
    api.resetInjected();
    art.remove();
  }
  api.resetInjected();
  api.apply(); api.scanNow();
  await wait(10);
}

// ===================== v0.5.9 回归 =====================
async function v059Runtime(api, win, sr, h) {
  const doc = win.document;
  const { wait } = h;
  const drainRoute = async () => {
    for (let i = 0; i < 120; i++) {
      if (!api.getRouteTimerCount()) break;
      await wait(50);
    }
  };

  // ① section[role="region"] 自身带 max-width:600px，路由复查后才异步挂载 → 自动补标且不污染虚拟列表
  const routePc = doc.createElement('div');
  routePc.setAttribute('data-testid', 'primaryColumn');
  const routeWrapOuter = doc.createElement('div');
  const routeWrapInner = doc.createElement('div');
  routePc.appendChild(routeWrapOuter); routeWrapOuter.appendChild(routeWrapInner);
  doc.body.appendChild(routePc);
  api.tick();
  api.onRoute();
  await wait(220);
  const lateSection = doc.createElement('section');
  lateSection.setAttribute('role', 'region'); lateSection.style.maxWidth = '600px';
  const lateCell = doc.createElement('div'); lateCell.setAttribute('data-testid', 'cellInnerDiv');
  const lateArt = doc.createElement('article'); lateArt.setAttribute('data-testid', 'tweet');
  lateCell.appendChild(lateArt); lateSection.appendChild(lateCell); routeWrapInner.appendChild(lateSection);
  await wait(140);
  ok(lateSection.classList.contains('xui-wide-inner'),
    'v0.5.9：路由复查后异步挂载的 section[role="region"] 自身补标 .xui-wide-inner');
  ok(routeWrapInner.classList.contains('xui-wide-inner') && routeWrapOuter.classList.contains('xui-wide-inner'),
    'v0.5.9：异步挂载 section 的深层包装同步解除');
  ok(!lateCell.classList.contains('xui-wide-inner') && !lateArt.classList.contains('xui-wide-inner'),
    'v0.5.9：异步挂载解除不污染 cellInnerDiv / article');
  await drainRoute();
  routePc.remove();
  await wait(20);

  // ② React 重写 className 抹掉 .xui-wide-host / .xui-wide-inner → attributes 观察器恢复，无自激循环
  const reactWrap = doc.createElement('div');
  const reactPc = doc.createElement('div');
  reactPc.setAttribute('data-testid', 'primaryColumn');
  const reactHost = doc.createElement('div');
  const reactHost2 = doc.createElement('div');
  const reactSection = doc.createElement('section');
  reactSection.setAttribute('role', 'region'); reactSection.style.maxWidth = '600px';
  reactPc.appendChild(reactHost); reactHost.appendChild(reactHost2); reactHost2.appendChild(reactSection);
  reactWrap.appendChild(reactPc); doc.body.appendChild(reactWrap);
  api.tick();
  await wait(120);
  ok(reactWrap.classList.contains('xui-wide-host') &&
    reactHost.classList.contains('xui-wide-inner') && reactHost2.classList.contains('xui-wide-inner') &&
    reactSection.classList.contains('xui-wide-inner'),
    'v0.5.9：React 重写前已标记 .xui-wide-host / .xui-wide-inner');
  let rewrites = 0;
  const attrMo = new win.MutationObserver((recs) => { rewrites += recs.length; });
  attrMo.observe(doc.body, { attributes: true, attributeFilter: ['class'], subtree: true });
  reactWrap.className = 'react-rewritten';
  reactHost.className = 'react-rewritten';
  reactHost2.className = 'react-rewritten';
  reactSection.className = 'react-rewritten';
  await wait(140);
  ok(reactWrap.classList.contains('xui-wide-host') &&
    reactHost.classList.contains('xui-wide-inner') && reactHost2.classList.contains('xui-wide-inner') &&
    reactSection.classList.contains('xui-wide-inner'),
    'v0.5.9：attributes 观察器在 React 抹掉 className 后自动恢复 .xui-wide-host / .xui-wide-inner');
  rewrites = 0;
  await wait(160);
  attrMo.disconnect();
  eq(rewrites, 0, 'v0.5.9：恢复后不再重复改写 class（无自激循环）');
  reactWrap.remove();
  await wait(20);

  // ③ React 移除 .xui-shot-btn / .xui-act-tray → removedNodes 观察器自动补回相机按钮
  const remArt = doc.createElement('article'); remArt.setAttribute('data-testid', 'tweet');
  const remGroup = doc.createElement('div'); remGroup.setAttribute('role', 'group');
  const remReply = doc.createElement('button'); remReply.setAttribute('data-testid', 'reply');
  remGroup.appendChild(remReply); remArt.appendChild(remGroup); doc.body.appendChild(remArt);
  api.scanNow();
  ok(!!remArt.querySelector('.xui-shot-btn'), 'v0.5.9：移除测试前已注入相机按钮');
  remArt.querySelector('.xui-shot-btn').remove();
  await wait(120);
  ok(!!remArt.querySelector('.xui-shot-btn'), 'v0.5.9：React 移除 .xui-shot-btn 后自动补回相机按钮');
  const remTray = remArt.querySelector('.xui-act-tray');
  if (remTray) remTray.remove();
  await wait(120);
  ok(!!remArt.querySelector('.xui-shot-btn') && !!remArt.querySelector('.xui-act-tray'),
    'v0.5.9：React 移除 .xui-act-tray 后自动补回相机按钮与托盘');
  remArt.remove();
  await wait(20);

  // ④ 溢出分支不丢弃随后进入 pendingAdded 的推文与布局种子
  const ovPc = doc.createElement('div'); ovPc.setAttribute('data-testid', 'primaryColumn');
  const ovWrap = doc.createElement('div'); ovPc.appendChild(ovWrap); doc.body.appendChild(ovPc);
  api.tick();
  await wait(30);
  const ovDummies = [];
  for (let i = 0; i < 1010; i++) {
    const d = doc.createElement('div'); d.className = 'xui-v059-dummy';
    ovDummies.push(d); doc.body.appendChild(d);
  }
  await wait(0); // MutationObserver 已置 queueOverflowed，rAF 尚未 flush
  const ovArt = doc.createElement('article'); ovArt.setAttribute('data-testid', 'tweet');
  const ovGroup = doc.createElement('div'); ovGroup.setAttribute('role', 'group');
  const ovReply = doc.createElement('button'); ovReply.setAttribute('data-testid', 'reply');
  ovGroup.appendChild(ovReply); ovArt.appendChild(ovGroup);
  const ovSecWrap = doc.createElement('div');
  const ovSec = doc.createElement('section'); ovSec.setAttribute('role', 'region'); ovSec.style.maxWidth = '600px';
  ovSecWrap.appendChild(ovSec);
  ovWrap.appendChild(ovArt); ovWrap.appendChild(ovSecWrap);
  await wait(180);
  ok(!!ovArt.querySelector('.xui-shot-btn'),
    'v0.5.9：溢出后新进入 pendingAdded 的推文不被丢弃，仍处理操作栏');
  ok(ovSec.classList.contains('xui-wide-inner') && ovSecWrap.classList.contains('xui-wide-inner'),
    'v0.5.9：溢出后新进入 pendingAdded 的布局种子仍触发布局同步');
  ovDummies.forEach((d) => { try { d.remove(); } catch (e) { /* ignore */ } });
  ovPc.remove();
  await wait(30);

  // ⑤ patchHistory 失效时，flushAddedNodes 以 currentUrl() !== lastUrl 兜底触发路由复查
  await drainRoute();
  eq(api.getRouteTimerCount(), 0, 'v0.5.9：URL 兜底测试前路由定时器已清空');
  try {
    win.History.prototype.replaceState.call(win.history, null, '', '/search?q=v059fallback');
  } catch (e) { ok(false, 'v0.5.9：可绕过 patchHistory 改写 URL', String(e)); }
  const fallbackNode = doc.createElement('div'); fallbackNode.className = 'xui-v059-url';
  doc.body.appendChild(fallbackNode);
  await wait(140);
  ok(win.location.pathname === '/search' && doc.documentElement.classList.contains('xui-route-search'),
    'v0.5.9：currentUrl() !== lastUrl 时 flushAddedNodes 兜底触发路由复查');
  fallbackNode.remove();
  try { win.History.prototype.replaceState.call(win.history, null, '', '/home'); } catch (e) { /* ignore */ }
  api.onRoute();
  await drainRoute();
  api.resetInjected();
  api.apply(); await wait(10);
}

// ===================== v0.5.12 回归 =====================
async function v0510Runtime(api, win, sr, h) {
  const doc = win.document, root = doc.documentElement;
  const { wait } = h;
  const origInnerWidth = Object.getOwnPropertyDescriptor(win, 'innerWidth');
  const setVw = (v) => Object.defineProperty(win, 'innerWidth', { value: v, configurable: true, writable: true });
  const setPath = (p) => win.History.prototype.replaceState.call(win.history, null, '', p);
  const rect = (w) => ({ width: w, left: 0, right: w, top: 0, bottom: 10, height: 10 });
  const css = () => (doc.getElementById('xui-style') || {}).textContent || '';

  const setSwitch = (key, on) => {
    const cb = sr.querySelector('.xui-row[data-key="' + key + '"] input[type="checkbox"]');
    cb.checked = !!on;
    cb.dispatchEvent(new win.Event('change', { bubbles: true }));
  };
  const colRng = sr.querySelector('.xui-row[data-key="colWidth"] input[type="range"]');
  const setCol = (v) => {
    colRng.value = String(v);
    colRng.dispatchEvent(new win.Event('input', { bubbles: true }));
    colRng.dispatchEvent(new win.Event('change', { bubbles: true }));
  };

  doc.querySelectorAll('[data-testid="primaryColumn"], [data-testid="sidebarColumn"], header[role="banner"]').forEach((n) => n.remove());
  setPath('/home');
  setVw(1920);

  // (1) measureNavWidth 同步 --xui-nav-w；未测到时回退 275px
  const hdr = doc.createElement('header'); hdr.setAttribute('role', 'banner');
  const nav = doc.createElement('nav'); hdr.appendChild(nav); doc.body.appendChild(hdr);
  hdr.getBoundingClientRect = () => rect(400);
  nav.getBoundingClientRect = () => rect(270);
  api.measureNavWidth();
  eq(root.style.getPropertyValue('--xui-nav-w'), '270px', 'v0.5.12：measureNavWidth 写入实测 --xui-nav-w');
  hdr.remove();
  api.measureNavWidth();
  eq(root.style.getPropertyValue('--xui-nav-w'), '275px', 'v0.5.12：未测到 nav 时 --xui-nav-w 回退 275px');
  nav.getBoundingClientRect = () => rect(275);
  doc.body.appendChild(hdr);
  api.measureNavWidth();
  eq(root.style.getPropertyValue('--xui-nav-w'), '275px', 'v0.5.12：恢复实测 275px 导航宽度');

  // (2) 侧栏可见性、宽度与 availableColWidth（含搜索页/隐藏侧栏/1024/下限）
  const pc = doc.createElement('div'); pc.setAttribute('data-testid', 'primaryColumn');
  const side = doc.createElement('div'); side.setAttribute('data-testid', 'sidebarColumn');
  side.getBoundingClientRect = () => rect(350);
  pc.getBoundingClientRect = () => rect(900);
  doc.body.appendChild(pc); doc.body.appendChild(side);
  setSwitch('hideTrends', false); setCol(900); api.apply();

  ok(api.hasVisibleSidebar(), 'v0.5.12：默认三栏 hasVisibleSidebar 为 true');
  eq(api.measureSidebarWidth(), 350, 'v0.5.12：measureSidebarWidth 取实测 350px');
  eq(api.availableColWidth(1e9), 1920 - 275 - 350 - 16, 'v0.5.12：1920 可用列宽扣除可见侧栏 350 与 16 边距');
  side.getBoundingClientRect = () => rect(600);
  eq(api.measureSidebarWidth(), 350, 'v0.5.12：侧栏实测宽度 >500 时回退 350px');
  side.getBoundingClientRect = () => rect(350);

  setSwitch('hideTrends', true);
  ok(!api.hasVisibleSidebar(), 'v0.5.12：hideTrends=true 非搜索路由直接判定侧栏不可见');
  eq(api.measureSidebarWidth(), 0, 'v0.5.12：侧栏不可见时 measureSidebarWidth 返回 0');
  eq(api.availableColWidth(1e9), 1920 - 275 - 24, 'v0.5.12：无可见侧栏时 availableColWidth 保持 24px 边距');

  setPath('/search?q=v0510');
  api.apply();
  ok(api.hasVisibleSidebar(), 'v0.5.12：/search 下 hideTrends 不隐藏既有侧栏');
  eq(api.availableColWidth(1e9), 1279, 'v0.5.12：/search 有侧栏时可用宽度为 1279px');
  ok(root.classList.contains('xui-route-search') && !root.classList.contains('xui-no-sidebar'),
    'v0.5.12：/search 有侧栏时 xui-route-search 生效且不切 xui-no-sidebar');

  setVw(1024);
  eq(api.availableColWidth(1e9), 1024 - 275 - 350 - 16, 'v0.5.12：1024px 有侧栏时可用列宽为 383px');
  setVw(800);
  eq(api.availableColWidth(1e9), 360, 'v0.5.12：有侧栏时 availableColWidth 下限 360px');
  setVw(1920);

  side.style.display = 'none'; api.apply();
  ok(!api.hasVisibleSidebar() && root.classList.contains('xui-no-sidebar'),
    'v0.5.12：搜索页无可见侧栏时启用 xui-no-sidebar');
  setVw(1024);
  eq(api.availableColWidth(1e9), 1024 - 275 - 24, 'v0.5.12：1024px 无侧栏时可用列宽为 725px');
  setVw(700);
  eq(api.availableColWidth(1e9), 480, 'v0.5.12：无侧栏时 availableColWidth 下限 480px');
  setVw(1920);
  side.style.display = 'block'; api.apply();
  ok(api.hasVisibleSidebar() && !root.classList.contains('xui-no-sidebar'),
    'v0.5.12：搜索页侧栏恢复可见后移除 xui-no-sidebar');

  setPath('/home'); setSwitch('hideTrends', false); api.apply();
  ok(api.hasVisibleSidebar() && !root.classList.contains('xui-no-sidebar'),
    'v0.5.12：回 /home 且 hideTrends=false 时侧栏与三栏模式恢复');
  side.style.display = 'none'; api.apply();
  ok(!api.hasVisibleSidebar() && root.classList.contains('xui-no-sidebar'),
    'v0.5.12：默认路由手动无侧栏时启用 xui-no-sidebar');
  eq(api.availableColWidth(1e9), 1920 - 275 - 24, 'v0.5.12：默认路由无侧栏时可用列宽按无侧栏公式');
  side.style.display = 'block'; api.apply();
  ok(!root.classList.contains('xui-no-sidebar'), 'v0.5.12：默认路由恢复侧栏后移除 xui-no-sidebar');

  // (3) 未挂载 primaryColumn 时不误切 xui-no-sidebar
  pc.remove(); side.style.display = 'none'; setSwitch('hideTrends', true);
  ok(!root.classList.contains('xui-no-sidebar'),
    'v0.5.12：primaryColumn 未挂载时 apply 不误切 xui-no-sidebar');
  doc.body.appendChild(pc); api.apply();
  ok(root.classList.contains('xui-no-sidebar'),
    'v0.5.12：primaryColumn 挂载后 apply 按 !hasVisibleSidebar 切 xui-no-sidebar');
  side.style.display = 'block'; setSwitch('hideTrends', false); api.apply();
  ok(!root.classList.contains('xui-no-sidebar') && root.classList.contains('xui-hide-trends') === false,
    'v0.5.12：切换回有侧栏三栏后类状态正确');

  // (4) layoutPadRight 纯函数
  eq(api.layoutPadRight(1920, 275, 900), 275, 'v0.5.12：layoutPadRight 宽屏封顶 navW');
  eq(api.layoutPadRight(1440, 275, 900), 265, 'v0.5.12：layoutPadRight 按剩余空间计算右补偿');
  eq(api.layoutPadRight(1024, 275, 700), 49, 'v0.5.12：layoutPadRight 1024px 窄屏右补偿 49px');
  eq(api.layoutPadRight(1024, 275, 900), 0, 'v0.5.12：layoutPadRight 空间不足时下限 0');
  eq(api.layoutPadRight(NaN, 275, 900), 0, 'v0.5.12：layoutPadRight 非有限 vw 返回 0');
  eq(api.layoutPadRight(1920, Infinity, 900), 0, 'v0.5.12：layoutPadRight 非有限 navW 返回 0');
  eq(api.layoutPadRight(1920, 275, NaN), 0, 'v0.5.12：layoutPadRight 非有限 col 返回 0');

  // (5) apply / applyColumnWidth / resize 同步 --xui-vw 与 --xui-nav-w
  setVw(1440); api.measureNavWidth(); api.apply();
  eq(root.style.getPropertyValue('--xui-vw'), '1440px', 'v0.5.12：apply 写入 --xui-vw');
  eq(root.style.getPropertyValue('--xui-nav-w'), '275px', 'v0.5.12：apply 写入 --xui-nav-w');
  setVw(1600); api.applyColumnWidth(900);
  eq(root.style.getPropertyValue('--xui-vw'), '1600px', 'v0.5.12：applyColumnWidth 写入 --xui-vw');
  eq(root.style.getPropertyValue('--xui-nav-w'), '275px', 'v0.5.12：applyColumnWidth 写入 --xui-nav-w');
  setVw(1366); win.dispatchEvent(new win.Event('resize')); await wait(60);
  eq(root.style.getPropertyValue('--xui-vw'), '1366px', 'v0.5.12：window resize 立即 rAF 同步 --xui-vw');
  await wait(130);

  // (6) collectColDiag 的 centerOffset 与 updateColDiag 标题（不改 textContent 格式）
  setVw(1920); setCol(900);
  const panel = sr.querySelector('.xui-panel'); panel.hidden = false;
  sr.querySelector('.xui-navitem[data-cat="width"]').click();
  pc.getBoundingClientRect = () => ({ width: 900, left: 522.3, right: 1422.3, top: 0, bottom: 20, height: 20 });
  const d = api.collectColDiag();
  eq(d.centerOffset, 12.3, 'v0.5.12：collectColDiag centerOffset 保留 1 位小数');
  api.apply();
  const diagBox = (sr.querySelector('[data-diag="colWidth"]') || { querySelector: () => null }).querySelector('.xui-diagval');
  ok(!!diagBox && diagBox.title.indexOf('居中偏差 12.3px') >= 0,
    'v0.5.12：updateColDiag 在 title 追加居中偏差', diagBox && diagBox.title);
  ok(!!diagBox && diagBox.textContent.indexOf('居中偏差') < 0,
    'v0.5.12：updateColDiag 不改变 textContent 格式');

  // (7) v0.5.12 红线：零 :has(、不写主列内联布局样式
  ok(css().indexOf(':has(') < 0 && css().indexOf('main[role="main"]{ justify-content:center') < 0,
    'v0.5.12 红线：CSS 不含 :has(，也不对 main 写 justify-content:center');
  ok(pc.style.width === '' && pc.style.marginLeft === '' && pc.style.marginRight === '' && pc.style.position === '',
    'v0.5.12 红线：脚本不向 primaryColumn 写入内联布局 style');

  // (8) v0.6.0 布局防跳动、热路径优化、边界修复与精简重构回归
  ok(css().indexOf('scrollbar-gutter:stable') < 0, 'v0.6.0：不强制全局 scrollbar-gutter:stable，避免无滚动条/叠层滚动条下偏左 7.5px');
  ok(root.style.getPropertyValue('--xui-sb-w') === '350px', 'v0.6.0：syncViewportVars 写入 --xui-sb-w');
  ok(CODE.indexOf('bmp.close()') >= 0, 'v0.6.0：截图渲染后释放 ImageBitmap 显存');
  ok(CODE.indexOf('const activeReqs = new Set()') >= 0 && CODE.indexOf('req.abort()') >= 0,
    'v0.6.0：fetchImageAsBitmap 超时真正 abort 在途 GM 请求');
  ok(CODE.indexOf('function renderHlsModal(') >= 0, 'v0.6.0：合并 HLS/直链/音画分离弹窗模板辅助');
  ok(CODE.indexOf('if (budget > 0) sweptPcPath.set(pc, cur);') >= 0, 'v0.6.0：sweepNarrowInner 仅在种子存在且未耗尽预算时缓存');
  api.setPaused(true);
  eq(root.style.getPropertyValue('--xui-sb-w'), '', 'v0.6.0：teardownPaused 清理 --xui-sb-w');
  eq(root.style.getPropertyValue('--xui-vw'), '', 'v0.6.0：teardownPaused 清理 --xui-vw');
  eq(root.style.getPropertyValue('--xui-nav-w'), '', 'v0.6.0：teardownPaused 清理 --xui-nav-w');
  ok(!root.classList.contains('xui-no-sidebar'), 'v0.6.0：teardownPaused 清理 xui-no-sidebar');
  api.setPaused(false);
  // 路由过渡期防闪跳：onRoute() 后 250ms 内侧栏短暂缺失时不立刻切 xui-no-sidebar
  api.onRoute(); await wait(25);
  side.remove(); api.apply();
  ok(!root.classList.contains('xui-no-sidebar'), 'v0.6.0：路由过渡期内侧栏短暂缺失不闪跳 xui-no-sidebar');
  await wait(260);
  api.apply();
  ok(root.classList.contains('xui-no-sidebar'), 'v0.6.0：过渡期结束后真实无侧栏才切换 xui-no-sidebar');

  // (9) v0.6.1 水平居中偏移 layoutOffset + 可视化拖动对齐 HUD
  eq(api.sanitize({ layoutOffset: 999 }).layoutOffset, 400, 'v0.6.1：layoutOffset 上限 400');
  eq(api.sanitize({ layoutOffset: -999 }).layoutOffset, -400, 'v0.6.1：layoutOffset 下限 -400');
  const o3_0 = api.computeLayoutOffsets(1920, 275, 900, 350, false, 0);
  eq(o3_0.hdrExtra, 0, 'v0.6.1：三栏 offset=0 hdrExtra=0');
  eq(o3_0.mainExtra, 0, 'v0.6.1：三栏 offset=0 mainExtra=0');
  const o3_p = api.computeLayoutOffsets(1920, 275, 900, 350, false, 100);
  eq(o3_p.eff, 100, 'v0.6.1：三栏 offset=+100 eff=100');
  eq(o3_p.hdrExtra, 200, 'v0.6.1：三栏 offset=+100 hdrExtra=200');
  const o3_m = api.computeLayoutOffsets(1920, 275, 900, 350, false, -100);
  eq(o3_m.eff, -100, 'v0.6.1：三栏 offset=-100 eff=-100');
  eq(o3_m.mainExtra, 200, 'v0.6.1：三栏 offset=-100 mainExtra=200');
  const o3_cap = api.computeLayoutOffsets(1920, 275, 900, 350, false, 400);
  eq(o3_cap.eff, 197, 'v0.6.1：三栏 offset=+400 自动限幅至 maxShift=197');
  const o1_0 = api.computeLayoutOffsets(1920, 275, 900, 0, true, 0);
  eq(o1_0.padL, 0, 'v0.6.1：居中模式 offset=0 padL=0');
  eq(o1_0.padR, 275, 'v0.6.1：居中模式 offset=0 padR=275');
  const o1_p = api.computeLayoutOffsets(1920, 275, 900, 0, true, 120);
  eq(o1_p.eff, 120, 'v0.6.1：居中模式 offset=+120 eff=120');
  eq(o1_p.padR, 35, 'v0.6.1：居中模式 offset=+120 padR=35');
  const o1_p2 = api.computeLayoutOffsets(1920, 275, 900, 0, true, 200);
  eq(o1_p2.padL, 125, 'v0.6.1：居中模式 offset=+200 转用 padL=125');
  eq(o1_p2.padR, 0, 'v0.6.1：居中模式 offset=+200 padR=0');
  const o1_m = api.computeLayoutOffsets(1920, 275, 900, 0, true, -100);
  eq(o1_m.eff, -100, 'v0.6.1：居中模式 offset=-100 eff=-100');
  eq(o1_m.padR, 475, 'v0.6.1：居中模式 offset=-100 padR=475');
  const hostShadow = doc.getElementById('xui-host') && doc.getElementById('xui-host').shadowRoot;
  ok(!!(hostShadow && hostShadow.querySelector('.xui-row[data-key="layoutOffset"] input.xui-range')),
    'v0.6.1：设置面板「宽度与布局」含 layoutOffset 滑块');
  ok(!!(hostShadow && hostShadow.querySelector('[data-action="dragAlign"]')),
    'v0.6.1：设置面板含「可视化拖动对齐」按钮');
  api.openDragAlign();
  ok(!!(hostShadow && hostShadow.querySelector('.xui-align-hud') && hostShadow.querySelector('.xui-align-guide')),
    'v0.6.1：openDragAlign 挂载 HUD 与中线参考线');
  ok(api.closeDragAlign(false) === true, 'v0.6.1：closeDragAlign(false) 正常关闭并还原');
  ok(!(hostShadow && hostShadow.querySelector('.xui-align-hud')), 'v0.6.1：关闭后移除 HUD');
  api.openDragAlign();
  const offsetRange = hostShadow.querySelector('.xui-row[data-key="layoutOffset"] input.xui-range');
  offsetRange.value = '100'; offsetRange.dispatchEvent(new win.Event('input', { bubbles: true }));
  await wait(30);
  api.closeDragAlign(true);
  eq(api.getSettings().layoutOffset, 100, 'v0.6.1：closeDragAlign(true) 保存偏移值');
  offsetRange.value = '0'; offsetRange.dispatchEvent(new win.Event('change', { bubbles: true }));
  await wait(20);
  eq(api.getSettings().layoutOffset, 0, 'v0.6.1：重置 layoutOffset 为 0');

  pc.remove(); side.remove(); hdr.remove();
  api.apply(); await wait(20);
  if (origInnerWidth) Object.defineProperty(win, 'innerWidth', origInnerWidth);

  await runXdsV070Checks(win, doc, api, wait);
}

// ---------- v0.7.0：XDS（Tailwind + Base UI + data-app-frame）双架构适配测试 ----------
async function runXdsV070Checks(win, doc, api, wait) {
  const root = doc.documentElement;
  const origInnerWidth = Object.getOwnPropertyDescriptor(win, 'innerWidth');
  const setVw = (w) => {
    Object.defineProperty(win, 'innerWidth', { value: w, configurable: true });
    Object.defineProperty(root, 'clientWidth', { value: w, configurable: true });
  };
  const rect = (w, h = 40, left = 0) => ({ width: w, height: h, left, right: left + w, top: 0, bottom: h });
  const setPath = (url) => { win.history.replaceState({}, '', url); };
  const setSetting = (key, val) => {
    const sr = doc.getElementById('xui-host').shadowRoot;
    const row = sr.querySelector(`.xui-row[data-key="${key}"]`);
    const inp = row && row.querySelector('input');
    if (!inp) return;
    if (inp.type === 'checkbox') { inp.checked = !!val; inp.dispatchEvent(new win.Event('change', { bubbles: true })); }
    else { inp.value = String(val); inp.dispatchEvent(new win.Event('change', { bubbles: true })); }
  };

  // 清空旧版残留，构造完整 XDS DOM 骨架（零 data-testid）
  doc.querySelectorAll('[data-testid="primaryColumn"], [data-testid="sidebarColumn"], header[role="banner"], article[data-testid="tweet"], [data-app-frame]').forEach((n) => n.remove());
  setPath('/home'); setVw(1920);
  setSetting('hideTrends', false); setSetting('colWidth', 900); setSetting('layoutOffset', 0);
  setSetting('downloadButtons', true); setSetting('screenshotButton', true); setSetting('copyButtons', true);
  setSetting('mediaGrid', true); setSetting('hidePromoted', true); setSetting('videoDownload', true);

  const frame = doc.createElement('div');
  frame.setAttribute('data-app-frame', '');
  frame.className = 'max-w-[1024px] xl:max-w-[1280px]';
  frame.style.setProperty('--x-main-column-width', '600px');
  frame.style.setProperty('--x-timeline-max-width', '600px');
  const outer = doc.createElement('div');
  outer.className = 'grid grow justify-center';
  const navWrap = doc.createElement('div');
  navWrap.setAttribute('data-app-frame-nav', '');
  const nav = doc.createElement('nav');
  nav.getBoundingClientRect = () => rect(275, 900, 0);
  navWrap.getBoundingClientRect = () => rect(275, 900, 0);
  navWrap.appendChild(nav);
  const inner = doc.createElement('div');
  inner.className = 'col-start-2 min-w-0 grid grid-cols-1';
  const main = doc.createElement('main');
  main.className = 'border-normal mx-auto flex w-full min-w-0 flex-col sm:border-x';
  main.getBoundingClientRect = () => rect(900, 1200, 275);
  const aside = doc.createElement('aside');
  aside.getBoundingClientRect = () => rect(350, 900, 1175);
  inner.appendChild(main); inner.appendChild(aside);
  outer.appendChild(navWrap); outer.appendChild(inner);
  frame.appendChild(outer);
  doc.body.appendChild(frame);

  // 1) 架构检测与锚点
  eq(api.isXdsMode(), true, 'v0.7.0：无 data-testid 且含 data-app-frame 时识别为 XDS 模式');
  eq(api.queryPrimaryColumns()[0], main, 'v0.7.0：queryPrimaryColumns 命中 [data-app-frame] main');
  eq(api.querySidebars()[0], aside, 'v0.7.0：querySidebars 命中 [data-app-frame] aside');

  // 2) 导航宽 / 侧栏宽 / 列宽变量同步 / Grid 标记
  api.measureNavWidth();
  eq(root.style.getPropertyValue('--xui-nav-w'), '275px', 'v0.7.0：measureNavWidth 支持 [data-app-frame-nav] nav');
  eq(api.hasVisibleSidebar(), true, 'v0.7.0：XDS aside 可见时 hasVisibleSidebar 为 true');
  eq(api.measureSidebarWidth(), 350, 'v0.7.0：measureSidebarWidth 测量 aside 宽度');

  api.markWideAncestors(); api.apply();
  ok(root.classList.contains('xui-xds'), 'v0.7.0：html 打上 xui-xds 类');
  ok(main.classList.contains('xui-xds-main'), 'v0.7.0：main 打上 xui-xds-main 类');
  ok(aside.classList.contains('xui-xds-aside'), 'v0.7.0：aside 打上 xui-xds-aside 类');
  ok(inner.classList.contains('xui-xds-grid-inner'), 'v0.7.0：内层 Grid 打上 xui-xds-grid-inner');
  ok(outer.classList.contains('xui-xds-grid-outer'), 'v0.7.0：外层 Grid 打上 xui-xds-grid-outer');
  eq(frame.style.getPropertyValue('--x-main-column-width'), '900px', 'v0.7.0：frame --x-main-column-width 同步为 900px');
  eq(frame.style.getPropertyValue('--x-timeline-max-width'), '900px', 'v0.7.0：frame --x-timeline-max-width 同步为 900px');
  eq(main.style.getPropertyValue('--x-main-column-width'), '900px', 'v0.7.0：main --x-main-column-width 同步为 900px');
  eq(root.classList.contains('xui-no-sidebar'), false, 'v0.7.0：XDS 三栏模式不设置 xui-no-sidebar');

  // 切换列宽至 1200 与 hideTrends 居中
  setSetting('colWidth', 1200);
  eq(frame.style.getPropertyValue('--x-main-column-width'), '1200px', 'v0.7.0：列宽改 1200 同步更新 --x-main-column-width');
  setSetting('hideTrends', true);
  eq(api.hasVisibleSidebar(), false, 'v0.7.0：XDS hideTrends=true 判定侧栏不可见');
  ok(root.classList.contains('xui-no-sidebar'), 'v0.7.0：XDS hideTrends=true 启用 xui-no-sidebar 居中');
  setPath('/search?q=xds'); api.apply();
  eq(api.hasVisibleSidebar(), true, 'v0.7.0：XDS /search 下 hideTrends 保留 aside');
  ok(!root.classList.contains('xui-no-sidebar'), 'v0.7.0：XDS /search 有侧栏时不设 xui-no-sidebar');
  setPath('/home'); setSetting('hideTrends', false); setSetting('colWidth', 900);

  // 3) CSS 覆盖检查（含去噪、缩放防叠乘、零 :has(）
  const styleTxt = (doc.getElementById('xui-style') || {}).textContent || '';
  ok(styleTxt.indexOf('--x-main-column-width:calc(var(--xui-col, 900) * 1px) !important') >= 0, 'v0.7.0：CSS 覆写 --x-main-column-width');
  ok(styleTxt.indexOf('[data-app-frame]{ max-width:100% !important;') >= 0, 'v0.7.0：CSS 解除 [data-app-frame] max-width 钳制');
  ok(styleTxt.indexOf('[data-app-frame] main [class*="sticky"]') < 0, 'v0.7.1：XDS hideTopBar 不再含过宽的 main [class*="sticky"]');
  ok(styleTxt.indexOf('html.xui-hide-topbar [data-app-frame] main > .sticky.top-0:not([class*="h-screen"]):not([class*="h-dvh"]):not([class*="inset-0"]),\nhtml.xui-hide-topbar [data-app-frame] main > div > .sticky.top-0:not([class*="h-screen"]):not([class*="h-dvh"]):not([class*="inset-0"]),\nhtml.xui-hide-topbar [data-app-frame] main > div > .sticky[class*="top-["]:not([class*="h-screen"]):not([class*="h-dvh"]):not([class*="inset-0"]),\nhtml.xui-hide-topbar [data-app-frame] main > div > div > .sticky[class*="top-["]:not([class*="h-screen"]):not([class*="h-dvh"]):not([class*="inset-0"]){ position:relative !important; top:auto !important; }') >= 0,
    'v0.7.2：XDS hideTopBar 仅命中主顶栏与非 section/ul/article 次级顶栏且改用 position:relative !important（保留包含块防白屏）');
  {
    const topbarRules = styleTxt.match(/html\.xui-hide-topbar[^\n{}]*/g) || [];
    ok(topbarRules.length >= 2, 'v0.7.2：存在旧版与 XDS hideTopBar CSS 规则');
    ok(topbarRules.every((r) => !/\b(section|ul)\b|div\[role="article"\]|\[class\*="sticky"\]|:has\(/.test(r)),
      'v0.7.2：hideTopBar 规则严禁匹配 section / ul / div[role="article"] 或 [class*="sticky"] / :has(');
    const xdsTopbarBlock = styleTxt.match(/html\.xui-hide-topbar \[data-app-frame\][^{]*\{[^}]*\}/);
    ok(!!xdsTopbarBlock && xdsTopbarBlock[0].indexOf('position:relative !important;') >= 0 && xdsTopbarBlock[0].indexOf('position:static') < 0,
      'v0.7.2：XDS hideTopBar 规则使用 position:relative !important 且禁用 position:static');
    // 选择器匹配边界验证：命中主顶栏与非 section/ul/article 次级顶栏，排除 section 内 / h-screen / h-dvh / inset-0
    const selList = xdsTopbarBlock[0].slice(0, xdsTopbarBlock[0].indexOf('{')).split(',').map((s) => s.trim()).filter(Boolean);
    const tbWrap = doc.createElement('div');
    const tbMain = doc.createElement('div'); tbMain.className = 'sticky top-0';
    const tbSubWrap = doc.createElement('div');
    const tbSub = doc.createElement('div'); tbSub.className = 'sticky top-[53px]';
    const tbHscr = doc.createElement('div'); tbHscr.className = 'sticky top-0 h-screen';
    const tbHdvh = doc.createElement('div'); tbHdvh.className = 'sticky top-0 h-dvh';
    const tbInset = doc.createElement('div'); tbInset.className = 'sticky top-0 inset-0';
    const tbSec = doc.createElement('section');
    const tbInSec = doc.createElement('div'); tbInSec.className = 'sticky top-0';
    tbSubWrap.appendChild(tbSub); tbWrap.appendChild(tbMain); tbWrap.appendChild(tbSubWrap);
    tbSec.appendChild(tbInSec);
    main.appendChild(tbWrap); main.appendChild(tbHscr); main.appendChild(tbHdvh); main.appendChild(tbInset); main.appendChild(tbSec);
    root.classList.add('xui-hide-topbar');
    const matchesXdsTopbar = (el) => selList.some((s) => el.matches(s));
    eq(matchesXdsTopbar(tbMain), true, 'v0.7.2：hideTopBar 选择器命中 main > div > .sticky.top-0 主顶栏');
    eq(matchesXdsTopbar(tbSub), true, 'v0.7.2：hideTopBar 选择器命中 main > div > div > .sticky[class*="top-["] 次级顶栏');
    eq(matchesXdsTopbar(tbHscr), false, 'v0.7.2：hideTopBar 选择器排除 h-screen');
    eq(matchesXdsTopbar(tbHdvh), false, 'v0.7.2：hideTopBar 选择器排除 h-dvh');
    eq(matchesXdsTopbar(tbInset), false, 'v0.7.2：hideTopBar 选择器排除 inset-0');
    eq(matchesXdsTopbar(tbInSec), false, 'v0.7.2：hideTopBar 选择器不匹配 section 内部 sticky');
    root.classList.remove('xui-hide-topbar');
    tbWrap.remove(); tbHscr.remove(); tbHdvh.remove(); tbInset.remove(); tbSec.remove();
  }
  ok(styleTxt.indexOf('html.xui-no-border [data-app-frame] main{ border-left-color:transparent !important;') >= 0, 'v0.7.0：XDS 去时间线边框');
  ok(styleTxt.indexOf('html.xui-hide-views div[role="article"] [data-engagement-action="view"]') >= 0, 'v0.7.0：XDS 隐藏浏览量');
  ok(styleTxt.indexOf('html.xui-hide-promoted div[role="article"][data-xui-promoted="1"]{ display:none !important; }') >= 0, 'v0.7.0：XDS 隐藏推广帖');
  ok(styleTxt.indexOf(':has(') < 0, 'v0.7.0：XDS CSS 零 :has(');

  // 4) detectTheme 兼容 [data-app-frame] / main
  frame.style.backgroundColor = 'rgb(21, 32, 43)';
  eq(api.detectTheme(), 'dim', 'v0.7.0：detectTheme 采样 [data-app-frame] 识别 dim');
  frame.style.backgroundColor = 'rgb(0, 0, 0)';
  eq(api.detectTheme(), 'lights', 'v0.7.0：detectTheme 采样 [data-app-frame] 识别 lights');
  frame.style.backgroundColor = '';

  // 5) XDS 推文、嵌套引用排除、元数据、操作栏挂载、4 图九宫格、截图提取
  const sec = doc.createElement('section');
  const tweet = doc.createElement('div');
  tweet.setAttribute('role', 'article'); tweet.id = '_r_1_';
  const innerArt = doc.createElement('article');
  innerArt.setAttribute('role', 'none');
  innerArt.innerHTML = `
    <div id="_r_1_-author">
      <a href="/alice"><span>Alice</span><span>@alice</span></a>
      <a href="/alice/status/999001"><time id="_r_1_-time" datetime="2026-12-28T00:00:00Z">2h</time></a>
    </div>
    <div id="_r_1_-text">XDS 正文测试 hello</div>
    <div id="_r_1_-attachments">
      <div class="xds-grid">
        <a href="/alice/status/999001/photo/1"><img src="https://pbs.twimg.com/media/X1?format=jpg&name=small"></a>
        <a href="/alice/status/999001/photo/2"><img src="https://pbs.twimg.com/media/X2?format=jpg&name=small"></a>
        <a href="/alice/status/999001/photo/3"><img src="https://pbs.twimg.com/media/X3?format=jpg&name=small"></a>
        <a href="/alice/status/999001/photo/4"><img src="https://pbs.twimg.com/media/X4?format=jpg&name=small"></a>
      </div>
      <div role="article" id="_r_q1_">
        <article role="none">
          <div id="_r_q1_-author"><a href="/bob"><span>Bob</span><span>@bob</span></a></div>
          <div id="_r_q1_-text">被引用正文</div>
          <div id="_r_q1_-attachments">
            <a href="/bob/status/888002/photo/1"><img src="https://pbs.twimg.com/media/Q1?format=jpg&name=small"></a>
          </div>
          <div id="_r_q1_-counts" role="group">
            <button data-engagement-action="reply">7</button>
          </div>
        </article>
      </div>
      <a href="https://example.com/article" target="_blank" rel="noopener">
        <img src="https://pbs.twimg.com/media/EXT1?format=jpg&name=small">
      </a>
    </div>
    <div id="_r_1_-counts" role="group">
      <button data-engagement-action="reply">12</button>
      <button data-engagement-action="retweet">3</button>
      <button data-engagement-action="like">45</button>
      <a href="/alice/status/999001/analytics">1.2K</a>
    </div>
  `;
  tweet.appendChild(innerArt);
  sec.appendChild(tweet); main.appendChild(sec);

  const quotedTweet = tweet.querySelector('#_r_q1_');
  const allTweets = api.queryTweets(doc);
  eq(allTweets.length, 1, 'v0.7.0：queryTweets 仅返回顶层推文，排除嵌套引用推文');
  eq(allTweets[0], tweet, 'v0.7.0：queryTweets 命中外层 div[role="article"]');
  eq(api.isNestedTweet(quotedTweet), true, 'v0.7.0：isNestedTweet 识别附件内嵌套引用推文');
  eq(api.isNestedTweet(tweet), false, 'v0.7.0：isNestedTweet 对顶层推文返回 false');
  eq(api.closestTweet(tweet.querySelector('#_r_1_-text')), tweet, 'v0.7.0：closestTweet 定位外层 div[role="article"]');

  const meta = api.tweetMeta(tweet);
  eq(meta.user, 'alice', 'v0.7.0：tweetMeta 提取 XDS 作者 handle');
  eq(meta.id, '999001', 'v0.7.0：tweetMeta 提取 XDS 推文 ID（不串到引用推文）');
  eq(api.tweetLink(tweet), 'https://x.com/alice/status/999001', 'v0.7.0：tweetLink 提取 XDS 纯净链接');
  ok(api.tweetQuote(tweet, 'https://x.com/alice/status/999001').indexOf('XDS 正文测试 hello') >= 0, 'v0.7.0：tweetQuote 提取 XDS 正文');

  const photos = api.ownPhotos(tweet);
  eq(photos.length, 4, 'v0.7.0：ownPhotos 仅返回主推文 4 张图（排除引用图与外链卡图）');
  eq(api.ownMediaBoxes(tweet).length, 4, 'v0.7.0：ownMediaBoxes 仅返回主推文 4 项媒体');
  eq(api.ownGridMedia(tweet).length, 4, 'v0.7.0：ownGridMedia 命中 4 张 XDS 照片');

  const cardData = api.extractTweetCardData(tweet);
  eq(cardData.displayName, 'Alice', 'v0.7.0：extractTweetCardData 提取 XDS 昵称');
  eq(cardData.handle, '@alice', 'v0.7.0：extractTweetCardData 提取 XDS handle');
  eq(cardData.text, 'XDS 正文测试 hello', 'v0.7.0：extractTweetCardData 提取 XDS 正文');
  eq(cardData.images.length, 4, 'v0.7.0：extractTweetCardData 排除引用推文图片与外链卡图');
  ok(!!cardData.quote && cardData.quote.text === '被引用正文', 'v0.7.0：extractTweetCardData 提取 XDS 嵌套引用推文');
  eq(cardData.stats.reply, '12', 'v0.7.0：extractTweetCardData 提取 XDS reply 数');
  eq(cardData.stats.retweet, '3', 'v0.7.0：extractTweetCardData 提取 XDS retweet 数');
  eq(cardData.stats.like, '45', 'v0.7.0：extractTweetCardData 提取 XDS like 数');
  eq(cardData.stats.views, '1.2K', 'v0.7.0：extractTweetCardData 提取 XDS views 数');

  const ag = api.actionGroup(tweet);
  eq(ag, tweet.querySelector('#_r_1_-counts'), 'v0.7.0：actionGroup 精准选中主推文 [id$="-counts"]（排除引用操作栏）');

  api.scanDynamic();
  ok(ag.classList.contains('xui-act-group'), 'v0.7.0：scanDynamic 给 XDS 操作栏打 xui-act-group');
  ok(!!ag.querySelector('.xui-act-tray'), 'v0.7.0：XDS 操作栏挂载 .xui-act-tray');
  ok(!!ag.querySelector('.xui-shot-btn'), 'v0.7.0：XDS 操作栏挂载截图按钮');
  ok(!!ag.querySelector('.xui-copy-btn'), 'v0.7.0：XDS 操作栏挂载复制按钮');
  ok(!!ag.querySelector('.xui-dl-all'), 'v0.7.0：XDS 4 图操作栏挂载全部下载按钮');
  eq(quotedTweet.querySelectorAll('.xui-act-tray, .xui-shot-btn, .xui-dl-all').length, 0, 'v0.7.0：嵌套引用推文不重复挂载按钮');
  const grid = tweet.querySelector('.xds-grid');
  ok(grid.classList.contains('xui-mg') && grid.getAttribute('data-n') === '4' && grid.getAttribute('data-cols') === '2',
    'v0.7.0：XDS 4 图自动进 2×2 九宫格');

  // 悬停命中测试（主图命中、引用图排除）
  const ownPhotoHit = api.mediaHitFromTarget(photos[0].querySelector('img'));
  ok(!!ownPhotoHit && ownPhotoHit.art === tweet && ownPhotoHit.box === photos[0], 'v0.7.0：mediaHitFromTarget 命中 XDS 主图');
  eq(api.mediaHitFromTarget(quotedTweet.querySelector('img')), null, 'v0.7.0：mediaHitFromTarget 排除引用推文图片');

  // 5b) v0.7.3：XDS 用户主页包装结构（div[role="article"] > div.px-4 > article[role="none"] + 置顶/转帖头 + 嵌套引用推文）与 article[role="article"] 兜底
  const wrappedTweet = doc.createElement('div');
  wrappedTweet.setAttribute('role', 'article'); wrappedTweet.id = '_r_w1_';
  wrappedTweet.innerHTML = `
    <div class="px-4 py-3">
      <div class="xds-repost-hdr"><a href="/reposter">Dave reposted</a></div>
      <article role="none">
        <div id="_r_w1_-author">
          <a href="/carol"><span>Carol</span><span>@carol</span></a>
          <a href="/carol/status/777001"><time id="_r_w1_-time" datetime="2026-12-29T00:00:00Z">1h</time></a>
        </div>
        <div id="_r_w1_-text">用户主页包装推文正文 hello</div>
        <div id="_r_w1_-attachments">
          <div class="xds-grid">
            <a href="/carol/status/777001/photo/1"><img src="https://pbs.twimg.com/media/W1?format=jpg&name=small"></a>
            <a href="/carol/status/777001/photo/2"><img src="https://pbs.twimg.com/media/W2?format=jpg&name=small"></a>
          </div>
          <div role="article" id="_r_wq1_">
            <div class="px-3">
              <article role="none">
                <div id="_r_wq1_-author"><a href="/erin"><span>Erin</span><span>@erin</span></a></div>
                <div id="_r_wq1_-text">包装推文内引用正文</div>
                <div id="_r_wq1_-attachments">
                  <a href="/erin/status/777002/photo/1"><img src="https://pbs.twimg.com/media/WQ1?format=jpg&name=small"></a>
                </div>
                <div id="_r_wq1_-counts" role="group">
                  <button data-engagement-action="reply">5</button>
                </div>
              </article>
            </div>
          </div>
        </div>
        <div id="_r_w1_-counts" role="group">
          <button data-engagement-action="reply">8</button>
          <button data-engagement-action="retweet">2</button>
          <button data-engagement-action="like">31</button>
          <a href="/carol/status/777001/analytics">900</a>
        </div>
      </article>
    </div>
  `;
  sec.appendChild(wrappedTweet);

  const wCounts = wrappedTweet.querySelector('#_r_w1_-counts');
  const wText = wrappedTweet.querySelector('#_r_w1_-text');
  const wPhoto = wrappedTweet.querySelector('a[href="/carol/status/777001/photo/1"]');
  const wAuthor = wrappedTweet.querySelector('#_r_w1_-author');
  const wQuote = wrappedTweet.querySelector('#_r_wq1_');
  const wqCounts = wrappedTweet.querySelector('#_r_wq1_-counts');
  const wqText = wrappedTweet.querySelector('#_r_wq1_-text');
  const wqPhoto = wrappedTweet.querySelector('a[href="/erin/status/777002/photo/1"]');

  eq(api.inQuotedOrCard(wCounts, wrappedTweet), false, 'v0.7.3：包装推文主操作栏 inQuotedOrCard 返回 false');
  eq(api.inQuotedOrCard(wText, wrappedTweet), false, 'v0.7.3：包装推文主正文 inQuotedOrCard 返回 false');
  eq(api.inQuotedOrCard(wPhoto, wrappedTweet), false, 'v0.7.3：包装推文主配图 inQuotedOrCard 返回 false');
  eq(api.inQuotedOrCard(wAuthor, wrappedTweet), false, 'v0.7.3：包装推文主作者 inQuotedOrCard 返回 false');
  eq(api.inQuotedOrCard(wqCounts, wrappedTweet), true, 'v0.7.3：包装推文嵌套引用操作栏 inQuotedOrCard 返回 true');
  eq(api.inQuotedOrCard(wqText, wrappedTweet), true, 'v0.7.3：包装推文嵌套引用正文 inQuotedOrCard 返回 true');
  eq(api.inQuotedOrCard(wqPhoto, wrappedTweet), true, 'v0.7.3：包装推文嵌套引用配图 inQuotedOrCard 返回 true');

  eq(api.closestTweet(wCounts), wrappedTweet, 'v0.7.3：closestTweet 定位包装推文外层 div[role="article"]');
  eq(api.actionGroup(wrappedTweet), wCounts, 'v0.7.3：actionGroup 命中包装推文主操作栏');

  api.scanDynamic();
  ok(!!wCounts.querySelector('.xui-shot-btn'), 'v0.7.3：包装推文操作栏正常挂载 .xui-shot-btn');
  ok(!!wCounts.querySelector('.xui-copy-btn'), 'v0.7.3：包装推文操作栏正常挂载 .xui-copy-btn');
  ok(!!wCounts.querySelector('.xui-dl-all'), 'v0.7.3：包装推文 2 图操作栏正常挂载 .xui-dl-all');
  eq(wQuote.querySelectorAll('.xui-act-tray, .xui-shot-btn, .xui-copy-btn, .xui-dl-all').length, 0,
    'v0.7.3：包装推文嵌套引用推文内 0 注入按钮');

  const wMeta = api.tweetMeta(wrappedTweet);
  eq(wMeta.user, 'carol', 'v0.7.3：tweetMeta 正确提取包装推文作者（不被转帖头干扰）');
  eq(wMeta.id, '777001', 'v0.7.3：tweetMeta 正确提取包装推文 ID');
  eq(api.tweetLink(wrappedTweet), 'https://x.com/carol/status/777001', 'v0.7.3：tweetLink 正确提取包装推文链接');
  eq(api.ownMediaBoxes(wrappedTweet).length, 2, 'v0.7.3：ownMediaBoxes 仅返回包装推文主推文 2 张图');

  const wCard = api.extractTweetCardData(wrappedTweet);
  eq(wCard.displayName, 'Carol', 'v0.7.3：extractTweetCardData 提取包装推文昵称');
  eq(wCard.handle, '@carol', 'v0.7.3：extractTweetCardData 提取包装推文 handle');
  eq(wCard.text, '用户主页包装推文正文 hello', 'v0.7.3：extractTweetCardData 提取包装推文正文');
  eq(wCard.images.length, 2, 'v0.7.3：extractTweetCardData 仅提取主推文 2 张配图');
  ok(!!wCard.quote && wCard.quote.text === '包装推文内引用正文', 'v0.7.3：extractTweetCardData 提取包装推文嵌套引用正文');
  eq(wCard.stats.reply, '8', 'v0.7.3：extractTweetCardData 提取包装推文 reply');
  eq(wCard.stats.retweet, '2', 'v0.7.3：extractTweetCardData 提取包装推文 retweet');
  eq(wCard.stats.like, '31', 'v0.7.3：extractTweetCardData 提取包装推文 like');
  eq(wCard.stats.views, '900', 'v0.7.3：extractTweetCardData 提取包装推文 views');

  // article[role="article"] 兜底测试
  const artRoleTweet = doc.createElement('article');
  artRoleTweet.setAttribute('role', 'article'); artRoleTweet.id = '_r_ar1_';
  artRoleTweet.innerHTML = `
    <div id="_r_ar1_-author"><a href="/frank"><span>Frank</span><span>@frank</span></a><a href="/frank/status/666001"><time id="_r_ar1_-time">3h</time></a></div>
    <div id="_r_ar1_-text">article[role=article] 兜底正文</div>
    <div id="_r_ar1_-attachments">
      <article role="article" id="_r_arq1_">
        <div id="_r_arq1_-author"><a href="/grace">@grace</a></div>
        <div id="_r_arq1_-text">兜底内嵌套引用</div>
        <div id="_r_arq1_-counts" role="group"><button data-engagement-action="reply">1</button></div>
      </article>
    </div>
    <div id="_r_ar1_-counts" role="group"><button data-engagement-action="reply">4</button></div>
  `;
  sec.appendChild(artRoleTweet);
  const arCounts = artRoleTweet.querySelector('#_r_ar1_-counts');
  const arqCounts = artRoleTweet.querySelector('#_r_arq1_-counts');
  ok(api.queryTweets(doc).includes(artRoleTweet), 'v0.7.3：queryTweets 命中顶层 article[role="article"] 兜底节点');
  ok(!api.queryTweets(doc).includes(artRoleTweet.querySelector('#_r_arq1_')), 'v0.7.3：queryTweets 排除 article[role="article"] 内嵌套引用');
  eq(api.inQuotedOrCard(arCounts, artRoleTweet), false, 'v0.7.3：article[role="article"] 主操作栏不被误判为引用');
  eq(api.inQuotedOrCard(arqCounts, artRoleTweet), true, 'v0.7.3：article[role="article"] 嵌套引用操作栏判定为引用');
  api.scanDynamic();
  ok(!!arCounts.querySelector('.xui-shot-btn'), 'v0.7.3：article[role="article"] 主操作栏挂载截图按钮');
  eq(arqCounts.querySelectorAll('.xui-shot-btn, .xui-act-tray').length, 0, 'v0.7.3：article[role="article"] 引用操作栏 0 按钮');
  const arCard = api.extractTweetCardData(artRoleTweet);
  eq(arCard.text, 'article[role=article] 兜底正文', 'v0.7.3：article[role="article"] 提取正文');
  ok(!!arCard.quote && arCard.quote.text === '兜底内嵌套引用', 'v0.7.3：article[role="article"] 提取引用推文');

  // 6) XDS 视频/GIF 识别 + 推广帖识别
  const promoTweet = doc.createElement('div');
  promoTweet.setAttribute('role', 'article'); promoTweet.id = '_r_p1_';
  promoTweet.innerHTML = `<article role="none"><div id="_r_p1_-author"><span>SponsoredCo</span><span>Promoted</span></div><div id="_r_p1_-text">promo body</div><div id="_r_p1_-attachments"><div><video poster="https://pbs.twimg.com/tweet_video_thumb/G1.jpg"></video></div><div><video poster="https://pbs.twimg.com/ext_tw_video_thumb/999/pu/img/v.jpg" src="blob:https://x.com/123"></video></div></div></article>`;
  sec.appendChild(promoTweet);
  eq(api.isPromoted(promoTweet), true, 'v0.7.0：isPromoted 识别 XDS Promoted 标签');
  api.scanDynamic();
  eq(promoTweet.getAttribute('data-xui-promoted'), '1', 'v0.7.0：XDS 推广帖打 data-xui-promoted="1"');
  eq(promoTweet.getAttribute('data-xui-has-video'), '1', 'v0.7.0：XDS 带视频推广帖打 data-xui-has-video="1"');
  const pVids = api.ownMediaBoxes(promoTweet);
  eq(pVids.length, 2, 'v0.7.0：XDS 视频/GIF 盒均被识别');
  eq(api.isGifBox(pVids[0]), true, 'v0.7.0：XDS tweet_video_thumb 识别为 GIF');
  eq(api.isGifBox(pVids[1]), false, 'v0.7.0：XDS ext_tw_video_thumb 不误判为 GIF');

  // 7) Relay / XDS fiberVideoFallback 按需提取（零常驻监听）
  const rVidBox = pVids[1];
  rVidBox.__reactFiber$xds = {
    memoizedProps: {
      media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/999/pu/img/v.jpg',
      playbackUrl: 'https://video.twimg.com/ext_tw_video/999/pu/vid/1280x720/relay.mp4?tag=12',
      hlsUrl: 'https://video.twimg.com/ext_tw_video/999/pl/relay.m3u8',
    },
    return: null,
  };
  const relayPick = api.fiberVideoFallback(rVidBox, promoTweet, 'https://pbs.twimg.com/ext_tw_video_thumb/999/pu/img/v.jpg');
  ok(!!relayPick && relayPick.kind === 'mp4' && relayPick.url.indexOf('/999/') >= 0,
    'v0.7.0：fiberVideoFallback 提取 Relay playbackUrl 且 mp4 优先于 hls', JSON.stringify(relayPick));
  // 串号防护：不同 mediaId 不得命中
  const wrongPick = api.fiberVideoFallback(rVidBox, promoTweet, 'https://pbs.twimg.com/ext_tw_video_thumb/888/pu/img/other.jpg');
  // rVidBox 内 video poster 是 999，因此传入 888 时 boxMediaId 仍为 999；测试一个无 poster 的新 box 匹配 888 应返回 null
  const otherBox = doc.createElement('div');
  const otherV = doc.createElement('video');
  otherV.setAttribute('poster', 'https://pbs.twimg.com/ext_tw_video_thumb/888/pu/img/other.jpg');
  otherBox.appendChild(otherV);
  otherBox.__reactFiber$xds = rVidBox.__reactFiber$xds;
  eq(api.fiberVideoFallback(otherBox, null, ''), null, 'v0.7.0：Relay fiberVideoFallback 严格按 mediaId 防串号');
  ok(wrongPick === null || wrongPick.mediaId === '999', 'v0.7.0：box poster mediaId 优先级高于外部参数防串号');

  // 8) teardownPaused 清理 XDS 类与内联 CSS 变量
  api.setPaused(true);
  ok(!root.classList.contains('xui-xds'), 'v0.7.0：teardownPaused 清理 xui-xds 类');
  ok(!main.classList.contains('xui-xds-main'), 'v0.7.0：teardownPaused 清理 xui-xds-main');
  eq(frame.style.getPropertyValue('--x-main-column-width'), '', 'v0.7.0：teardownPaused 清理 frame --x-main-column-width');
  eq(main.style.getPropertyValue('--x-main-column-width'), '', 'v0.7.0：teardownPaused 清理 main --x-main-column-width');
  api.setPaused(false);

  // 9) Trusted Types setSafeHtml 运行时行为（无 trustedTypes 时直接写入，另起 JSDOM 测真实 createPolicy 调用路径）
  const ttEl = doc.createElement('div');
  api.setSafeHtml(ttEl, '<span>safe-ok</span>');
  eq(ttEl.textContent, 'safe-ok', 'v0.7.0：setSafeHtml 正常写入 HTML');
  {
    const ttDom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'https://x.com/home', runScripts: 'dangerously' });
    const policyCalls = [];
    ttDom.window.trustedTypes = {
      createPolicy(name, rules) {
        policyCalls.push(name);
        return { createHTML: (s) => rules.createHTML(s) };
      },
    };
    ttDom.window.eval(CODE);
    const ttApi = ttDom.window.__xuiEnhancer;
    const probe = ttDom.window.document.createElement('div');
    ttApi.setSafeHtml(probe, '<b>tt-ok</b>');
    eq(policyCalls.length, 1, 'v0.7.0：Trusted Types 环境下仅创建并复用一次 policy');
    eq(policyCalls[0], 'x-ui-enhancer', 'v0.7.0：Trusted Types 创建 policy 名为 x-ui-enhancer');
    eq(probe.textContent, 'tt-ok', 'v0.7.0：Trusted Types 环境下 setSafeHtml 写入成功');
    ttDom.window.close();
  }

  // 清理 XDS 夹具
  frame.remove();
  api.apply(); await wait(20);
  if (origInnerWidth) Object.defineProperty(win, 'innerWidth', origInnerWidth);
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

main().catch((e) => {
  process.stdout.write('测试框架异常：' + ((e && e.stack) || e) + '\n');
  process.exit(1);
});
