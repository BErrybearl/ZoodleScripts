// ==UserScript==
// @name         X UI Enhancer · 放大字号 + 时间线 + 去噪 + 媒体下载
// @namespace    zoodle-scripts/x-ui-enhancer
// @version      0.7.3
// @description  放大 X/Twitter 字号、加宽时间线、行高与加粗、媒体自适应；三大去噪（推广/页面杂物/布局精简）；多图九宫格与媒体下载（点击下载时按需解析视频直链，零常驻监听）；双架构自适应（旧版 React Native Web + 新版 Tailwind/Base UI/XDS data-app-frame）。右下角胶囊按钮就地展开分类式设置浮层（可拖动/可隐藏/记忆位置），实时生效并持久化，支持导出/导入。
// @author       zoodle-scripts
// @match        https://x.com/*
// @match        https://twitter.com/*
// @run-at       document-start
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addStyle
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      pbs.twimg.com
// @connect      video.twimg.com
// @updateURL    https://raw.githubusercontent.com/BErrybearl/zoodle-scripts/main/x-ui-enhancer/x-ui-enhancer.user.js
// @downloadURL  https://raw.githubusercontent.com/BErrybearl/zoodle-scripts/main/x-ui-enhancer/x-ui-enhancer.user.js
// @noframes
// ==/UserScript==
/*
 * X UI Enhancer v0.7.3
 * 单文件用户脚本，分层结构：
 *   ① 常量与配置 Schema   ② 样式引擎   ③ 布局与主题   ④ 媒体解析与下载
 *   ⑤ 推文截图引擎        ⑥ DOM 增量引擎   ⑦ 声明式设置面板   ⑧ 路由与启动
 *
 * 隐私与安全：零外部依赖 / CDN，不采集不上报；不使用 WebSocket / eval / 动态构造函数；
 * 零常驻监听、零网络挂钩、零后台缓存：平时浏览 X 不包装任何网络 API、不挂性能观察器；
 * 仅在用户点击下载瞬间按需解析（只读 React Fiber / performance 资源快照），
 * 并在点击下载 / 截图时向 X 的 CDN 请求该媒体文件本身。
 */
(function () {
  'use strict'; const VERSION = '0.7.3'; const STORE_KEY = 'xui-settings-v2';
  const CAT_IDS = ['read', 'width', 'denoise', 'media', 'advanced'];
  // ===========================================================================
  // ① 常量与配置 Schema
  // ===========================================================================
  const DEFAULTS = {
    fontScale: 115, lineHeight: 1.5, bold: false,
    overrides: { timeline: null, sidebar: null, notifications: null, modal: null },
    colWidth: 900, layoutOffset: 0,
    hidePromoted: false, blockAdVideoLinks: false, hideAdVideoPosts: false,
    hideTrends: false, hideWhoToFollow: false, hideViewCount: false, hideGrokCallsMoney: false,
    hideSearchBar: false, hideTopBar: false, noTimelineBorder: false,
    inlineVideo: false, defaultFollowing: false,
    downloadButtons: true, videoDownload: true, filenamePrefix: '', debug: false,
    mediaGrid: true, mediaScheme: 'grid', copyButtons: false, screenshotButton: true,
    customCss: '', gearPos: null, panelOpen: false, gearHidden: false, paused: false, lastCat: 'read',
  };
  const BOOL_KEYS = [
    'bold', 'hidePromoted', 'blockAdVideoLinks', 'hideAdVideoPosts', 'hideTrends', 'hideWhoToFollow',
    'hideViewCount', 'hideGrokCallsMoney', 'hideSearchBar', 'hideTopBar', 'noTimelineBorder', 'inlineVideo',
    'defaultFollowing', 'downloadButtons', 'videoDownload', 'mediaGrid', 'copyButtons', 'screenshotButton',
    'panelOpen', 'gearHidden', 'paused', 'debug',
  ]; const isFn = (v) => typeof v === 'function';
  const raf = (fn) => (isFn(window.requestAnimationFrame) ? window.requestAnimationFrame(fn) : setTimeout(fn, 16));
  const deepCopy = (v) => JSON.parse(JSON.stringify(v));
  const DIAG_LIMIT = 30;
  const diagnosticEntries = [];
  let diagnosticsEnabled = false;
  function diagnose(stage, error, force) {
    if (!force && !diagnosticsEnabled) return;
    const message = error && error.message ? String(error.message) : String(error || '');
    diagnosticEntries.push({ at: Date.now(), stage: String(stage || 'error'), message: message.slice(0, 300) });
    if (diagnosticEntries.length > DIAG_LIMIT) diagnosticEntries.splice(0, diagnosticEntries.length - DIAG_LIMIT);
    try { if (typeof console !== 'undefined' && isFn(console.warn)) console.warn('[X UI Enhancer]', String(stage || 'error'), message.slice(0, 300)); } catch (e) { /* ignore */ }
  }
  const attempt = (fn, alt) => { try { return fn(); } catch (e) { diagnose('attempt', e); return alt; } };
  let ttPolicy = undefined;
  function getTtPolicy() {
    if (ttPolicy !== undefined) return ttPolicy;
    ttPolicy = null;
    try {
      const tt = (typeof window !== 'undefined' && window.trustedTypes)
        || (typeof globalThis !== 'undefined' && globalThis.trustedTypes)
        || null;
      if (!tt) return null;
      if (isFn(tt.getPolicy)) {
        try { const existing = tt.getPolicy('x-ui-enhancer'); if (existing) { ttPolicy = existing; return ttPolicy; } } catch (e) { /* ignore */ }
      }
      if (isFn(tt.createPolicy)) {
        ttPolicy = tt.createPolicy('x-ui-enhancer', { createHTML: (s) => s });
      }
    } catch (e) { ttPolicy = null; }
    return ttPolicy;
  }
  function setSafeHtml(node, html) {
    if (!node) return;
    const s = String(html == null ? '' : html);
    const p = getTtPolicy();
    if (p && isFn(p.createHTML)) { node.innerHTML = p.createHTML(s); return; }
    node.innerHTML = s;
  }
  function clampNum(v, min, max, fallback) {
    let n = typeof v === 'number' ? v : parseFloat(v); if (!isFinite(n)) return fallback;
    return n < min ? min : (n > max ? max : n);
  }
  // 列宽换算：视觉 px 即 CSS px，保留三参数签名兼容旧调用。
  function computeColWidth(colWidth) {
    const n = typeof colWidth === 'number' ? colWidth : parseFloat(colWidth);
    return !isFinite(n) || n <= 0 ? colWidth : n;
  }
  const boolOf = (v, def) => {
    if (typeof v === 'boolean') return v; if (v === 'true' || v === 1 || v === '1') return true;
    if (v === 'false' || v === 0 || v === '0') return false; return def;
  };
  function sanitizePos(p) {
    if (!p || typeof p !== 'object') return null; const x = typeof p.x === 'number' ? p.x : parseFloat(p.x);
    const y = typeof p.y === 'number' ? p.y : parseFloat(p.y); if (!isFinite(x) || !isFinite(y)) return null;
    return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
  }
  function sanitize(input) {
    const src = input && typeof input === 'object' ? input : {};
    const ov = src.overrides && typeof src.overrides === 'object' ? src.overrides : {};
    const ovOne = (k) => (ov[k] == null || ov[k] === '' ? null : clampNum(ov[k], 85, 150, null));
    const out = {
      fontScale: clampNum(src.fontScale, 85, 150, DEFAULTS.fontScale),
      lineHeight: clampNum(src.lineHeight, 1.3, 1.8, DEFAULTS.lineHeight),
      overrides: { timeline: ovOne('timeline'), sidebar: ovOne('sidebar'), notifications: ovOne('notifications'), modal: ovOne('modal') },
      colWidth: clampNum(src.colWidth, 600, 1400, DEFAULTS.colWidth),
      layoutOffset: clampNum(src.layoutOffset, -400, 400, DEFAULTS.layoutOffset),
      filenamePrefix: typeof src.filenamePrefix === 'string' ? src.filenamePrefix : DEFAULTS.filenamePrefix,
      mediaScheme: ['grid', 'feature', 'compact'].includes(src.mediaScheme) ? src.mediaScheme : DEFAULTS.mediaScheme,
      customCss: typeof src.customCss === 'string' ? src.customCss : DEFAULTS.customCss,
      gearPos: sanitizePos(src.gearPos),
      lastCat: CAT_IDS.includes(src.lastCat) ? src.lastCat : DEFAULTS.lastCat,
    }; for (const k of BOOL_KEYS) out[k] = boolOf(src[k], DEFAULTS[k]); return out;
  }
  const cloneDefaults = () => sanitize(deepCopy(DEFAULTS));
  function gmGet(key, def) {
    try { if (isFn(GM_getValue)) return GM_getValue(key, def); } catch (e) { /* ignore */ }
    try { const raw = localStorage.getItem(key); if (raw != null) return JSON.parse(raw); } catch (e) { /* ignore */ }
    return def;
  }
  function gmSet(key, val) {
    try { if (isFn(GM_setValue)) { GM_setValue(key, val); return; } } catch (e) { /* ignore */ }
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* ignore */ }
  }
  let settings = sanitize(gmGet(STORE_KEY, null));
  diagnosticsEnabled = !!settings.debug;
  const save = () => { diagnosticsEnabled = !!settings.debug; gmSet(STORE_KEY, settings); };
  // ===========================================================================
  // ② 样式引擎
  // ===========================================================================
  const CSS_BASE = `
/* 主列宽度：纯 CSS !important 驱动，不写内联 style */
[data-testid="primaryColumn"]{ width:min(calc(var(--xui-col, 900) * 1px), 100%) !important; max-width:min(calc(var(--xui-col, 900) * 1px), 100%) !important; min-width:0 !important; flex:0 0 auto !important; }[data-testid="primaryColumn"] > div{ max-width:none !important; width:100% !important; min-width:0 !important; }[data-testid="primaryColumn"] > div > div{ max-width:none !important; }.xui-wide-host{ max-width:none !important; min-width:0 !important; width:auto !important; }.xui-wide-inner{ max-width:none !important; width:100% !important; min-width:0 !important; }main[role="main"]{ max-width:100% !important; min-width:0 !important; }
/* 操作栏随列宽等比拉开 */
article[data-testid="tweet"] .xui-act-group { max-width:none !important; width:100% !important; }[data-testid="primaryColumn"] [data-testid="TopBarContainer"]{ max-width:none !important; width:100% !important; }[data-testid="primaryColumn"] [data-testid="card.wrapper"]{ max-width:none !important; }
/* 行高 / 加粗 */
[data-testid="tweetText"]{ line-height:var(--xui-lh, 1.5) !important; }html.xui-bold [data-testid="tweetText"]{ font-weight:500 !important; }
/* 字号缩放只施加到内容叶级，绝不缩放任何滚动/虚拟化容器；防 [dir=auto] 嵌套叠乘 */
[data-testid="primaryColumn"] [data-testid="tweetText"]:not([data-testid="tweetText"] *, [dir="auto"] [dir="auto"]),[data-testid="primaryColumn"] [data-testid="User-Name"]:not([data-testid="User-Name"] *, [dir="auto"] [dir="auto"], [data-testid="UserProfileHeader_Items"] *),[data-testid="primaryColumn"] [data-testid="UserDescription"]:not([data-testid="tweetText"] *, [data-testid="UserDescription"] *, [dir="auto"] [dir="auto"], [data-testid="UserProfileHeader_Items"] *),[data-testid="primaryColumn"] [data-testid="UserName"]:not([dir="auto"] [dir="auto"], [data-testid="UserProfileHeader_Items"] *),[data-testid="primaryColumn"] [data-testid="tweetTextarea_0"]:not([dir="auto"] [dir="auto"]),[data-testid="primaryColumn"] [data-testid="TopBarContainer"] h2,[data-testid="primaryColumn"] [data-testid="UserProfileHeader_Items"],[data-testid="primaryColumn"] a[href$="/followers"]:not([role="tab"], article *, [data-testid="UserProfileHeader_Items"] *),[data-testid="primaryColumn"] a[href$="/following"]:not([role="tab"], article *, [data-testid="UserProfileHeader_Items"] *),[data-testid="primaryColumn"] [data-testid="SearchBox"] input,[data-testid="primaryColumn"] [data-testid="UserCell"] [dir="auto"]:not([data-testid="User-Name"] *, [data-testid="UserDescription"] *, [dir="auto"] [dir="auto"]),[data-testid="primaryColumn"] [data-testid="empty_state_header_text"],[data-testid="primaryColumn"] [data-testid="empty_state_body_text"],[data-testid="primaryColumn"] [role="tab"] span:not([dir="auto"] [dir="auto"], span *),
[data-testid="primaryColumn"] [data-testid="card.wrapper"] [dir="auto"]:not([data-testid="User-Name"] *, [data-testid="tweetText"] *, [data-testid="socialContext"] *, [dir="auto"] [dir="auto"]),[data-testid="primaryColumn"] [data-testid="notification"] [dir="auto"]:not([data-testid="User-Name"] *, [data-testid="tweetText"] *, [data-testid="socialContext"] *, [dir="auto"] [dir="auto"]),[data-testid="primaryColumn"] article [data-testid="socialContext"]:not([data-testid="socialContext"] *, [dir="auto"] [dir="auto"]){ zoom:var(--xui-fs-main, 1) !important; }header[role="banner"] nav [dir="auto"]:not([dir="auto"] [dir="auto"]),header[role="banner"] nav a[aria-label] div[dir]:not([dir] [dir]){ zoom:var(--xui-gs, 1) !important; }[data-testid="sidebarColumn"] [dir="auto"]:not([dir="auto"] [dir="auto"]){ zoom:var(--xui-fs-sidebar, 1) !important; }
[role="dialog"] [data-testid="tweetText"]:not([data-testid="primaryColumn"] *, [data-testid="tweetText"] *, [dir="auto"] [dir="auto"]),[role="dialog"] [data-testid="User-Name"]:not([data-testid="primaryColumn"] *, [data-testid="User-Name"] *, [dir="auto"] [dir="auto"]){ zoom:var(--xui-fs-modal, 1) !important; }
/* 媒体自适应：不侵入 X 媒体 DOM，视频自然填满容器 */
[data-testid="tweetPhoto"] img{ max-width:100% !important; }[data-testid="videoPlayer"] video, [data-testid="videoComponent"] video{ width:100% !important; height:100% !important; max-width:100% !important; max-height:none !important; object-fit:contain !important; }:fullscreen video, :-webkit-full-screen video, video:fullscreen, video:-webkit-full-screen, :fullscreen [data-testid="videoPlayer"] video, :-webkit-full-screen [data-testid="videoPlayer"] video, :fullscreen [data-testid="videoComponent"] video, :-webkit-full-screen [data-testid="videoComponent"] video{ max-width:none !important; max-height:none !important; width:100% !important; height:100% !important; object-fit:contain !important; }[data-testid="videoPlayer"]:fullscreen, [data-testid="videoPlayer"]:-webkit-full-screen, [data-testid="videoComponent"]:fullscreen, [data-testid="videoComponent"]:-webkit-full-screen, :fullscreen [data-testid="videoPlayer"], :-webkit-full-screen [data-testid="videoPlayer"], :fullscreen [data-testid="videoComponent"], :-webkit-full-screen [data-testid="videoComponent"]{ width:100% !important; height:100% !important; max-width:100% !important; max-height:100% !important; min-width:0 !important; }
/* 宽列单视频可读宽度保底（由 JS 切换根类，非全屏） */
.xui-video-floor [data-testid="primaryColumn"] article [data-testid="videoComponent"]:not(:fullscreen){ min-width:min(340px, 100%) !important; max-width:100% !important; }
/* 视频 / 混排媒体舞台：把随宽度无界放大的 padding-bottom 占比占位换成有界 aspect-ratio 舞台（不写 position/display，不用 :has） */
.xui-vhost{ padding-top:0 !important; padding-bottom:0 !important; width:100% !important; max-width:100% !important; min-width:0 !important; height:auto !important; min-height:0 !important; aspect-ratio:var(--xui-vr, 16 / 9) !important; max-height:min(560px, 68vh) !important; overflow:hidden !important; box-sizing:border-box !important; }
.xui-vchain{ width:100% !important; max-width:100% !important; min-width:0 !important; height:100% !important; max-height:100% !important; min-height:0 !important; aspect-ratio:auto !important; margin-left:0 !important; margin-right:0 !important; }
.xui-vhost [data-testid="videoComponent"]:not(:fullscreen):not(:-webkit-full-screen), .xui-vhost [data-testid="videoPlayer"]:not(:fullscreen):not(:-webkit-full-screen){ width:100% !important; max-width:100% !important; min-width:0 !important; height:100% !important; max-height:100% !important; min-height:0 !important; aspect-ratio:auto !important; }
.xui-vhost video:not(:fullscreen):not(:-webkit-full-screen){ width:100% !important; height:100% !important; max-width:100% !important; max-height:none !important; object-fit:contain !important; }
.xui-vhost [data-testid="tweetPhoto"]{ width:100% !important; max-width:100% !important; min-width:0 !important; height:100% !important; max-height:100% !important; min-height:0 !important; margin:0 !important; padding:0 !important; aspect-ratio:auto !important; }
.xui-vhost [data-testid="tweetPhoto"] > div{ width:100% !important; height:100% !important; min-height:0 !important; padding-top:0 !important; padding-bottom:0 !important; aspect-ratio:auto !important; }
.xui-vhost [data-testid="tweetPhoto"] img{ width:100% !important; height:100% !important; max-width:100% !important; max-height:100% !important; object-fit:cover !important; }
html.xui-video-floor [data-testid="primaryColumn"] article .xui-vhost [data-testid="videoComponent"]:not(:fullscreen):not(:-webkit-full-screen), html.xui-video-floor [data-testid="primaryColumn"] article .xui-vhost [data-testid="videoPlayer"]:not(:fullscreen):not(:-webkit-full-screen){ min-width:0 !important; max-width:100% !important; }
.xui-vhost [data-testid="videoPlayer"]:fullscreen, .xui-vhost [data-testid="videoPlayer"]:-webkit-full-screen, .xui-vhost [data-testid="videoComponent"]:fullscreen, .xui-vhost [data-testid="videoComponent"]:-webkit-full-screen, .xui-vhost :fullscreen [data-testid="videoPlayer"], .xui-vhost :fullscreen [data-testid="videoComponent"]{ width:100% !important; height:100% !important; max-width:100% !important; max-height:100% !important; min-width:0 !important; min-height:0 !important; aspect-ratio:auto !important; }
.xui-vhost [data-testid="videoPlayer"]:fullscreen video, .xui-vhost [data-testid="videoPlayer"]:-webkit-full-screen video, .xui-vhost [data-testid="videoComponent"]:fullscreen video, .xui-vhost [data-testid="videoComponent"]:-webkit-full-screen video, .xui-vhost :fullscreen [data-testid="videoPlayer"] video, .xui-vhost :-webkit-full-screen [data-testid="videoPlayer"] video, .xui-vhost :fullscreen [data-testid="videoComponent"] video, .xui-vhost :-webkit-full-screen [data-testid="videoComponent"] video, .xui-vhost video:fullscreen, .xui-vhost video:-webkit-full-screen{ width:100% !important; height:100% !important; max-width:none !important; max-height:none !important; object-fit:contain !important; }
/* 多图九宫格（v0.5.2：外层比例占位盒清零 + 嵌套 flex 展平） */
.xui-mg-host{ padding-top:0 !important; padding-bottom:0 !important; height:auto !important; max-height:none !important; min-width:0 !important; min-height:0 !important; aspect-ratio:auto !important; overflow:hidden !important; transform:none !important; position:relative !important; inset:auto !important; width:100% !important; max-width:100% !important; }
.xui-mg{ display:grid !important; position:relative !important; inset:auto !important; width:100% !important; max-width:100% !important; height:auto !important; align-self:stretch !important; flex:1 1 auto !important; padding:0 !important; margin:0 !important; gap:4px !important; border-radius:12px !important; overflow:hidden !important; transform:none !important; box-sizing:border-box !important; grid-template-rows:none !important; grid-auto-rows:minmax(0,1fr) !important; max-height:min(560px,68vh) !important; background:transparent !important; grid-template-areas:none !important; grid-auto-flow:row !important; }
.xui-mg[data-cols="2"]{ grid-template-columns:repeat(2,minmax(0,1fr)) !important; }.xui-mg[data-cols="3"]{ grid-template-columns:repeat(3,minmax(0,1fr)) !important; }
.xui-mg-col{ display:contents !important; }
.xui-mg-cell{ position:relative !important; inset:auto !important; display:block !important; width:100% !important; max-width:100% !important; height:100% !important; min-width:0 !important; min-height:0 !important; margin:0 !important; padding:0 !important; overflow:hidden !important; border:none !important; border-radius:0 !important; flex:none !important; aspect-ratio:auto !important; transform:none !important; grid-area:auto !important; background:transparent !important; }
.xui-mg [data-testid="tweetPhoto"]{ width:100% !important; height:100% !important; min-height:0 !important; margin:0 !important; padding:0 !important; aspect-ratio:auto !important; overflow:hidden !important; }
.xui-mg [data-testid="tweetPhoto"] > div{ padding-top:0 !important; padding-bottom:0 !important; margin:0 !important; width:100% !important; height:100% !important; min-height:0 !important; aspect-ratio:auto !important; }
.xui-mg [data-testid="tweetPhoto"] img, .xui-mg [data-testid="tweetPhoto"] video{ width:100% !important; height:100% !important; max-height:none !important; object-fit:cover !important; }
.xui-mg-cell > a, .xui-mg-cell > div, .xui-mg-cell a[href*="/photo/"]{ display:block !important; width:100% !important; height:100% !important; max-width:100% !important; min-width:0 !important; min-height:0 !important; margin:0 !important; padding:0 !important; aspect-ratio:auto !important; border-radius:0 !important; overflow:hidden !important; }
.xui-mg [data-testid="tweetPhoto"] div[style*="background-image"]{ width:100% !important; height:100% !important; }
.xui-mg-nav{ display:none !important; }
.xui-mg [data-testid="videoPlayer"], .xui-mg [data-testid="videoComponent"]{ width:100% !important; height:100% !important; min-width:0 !important; min-height:0 !important; max-width:100% !important; max-height:100% !important; margin:0 !important; padding:0 !important; aspect-ratio:auto !important; overflow:hidden !important; background:transparent !important; }
.xui-mg [data-testid="videoPlayer"] div[style*="padding-bottom"], .xui-mg [data-testid="videoComponent"] div[style*="padding-bottom"]{ padding-bottom:0 !important; height:0 !important; min-height:0 !important; }
.xui-mg [data-testid="videoPlayer"] video, .xui-mg [data-testid="videoComponent"] video{ width:100% !important; height:100% !important; max-height:none !important; object-fit:cover !important; }
.xui-video-floor [data-testid="primaryColumn"] article .xui-mg [data-testid="videoComponent"]:not(:fullscreen){ min-width:0 !important; }
html.xui-video-floor [data-testid="primaryColumn"] article .xui-mg [data-testid="videoComponent"], html.xui-video-floor [data-testid="primaryColumn"] article .xui-mg [data-testid="videoPlayer"]{ min-width:0 !important; max-width:100% !important; }
.xui-mg[data-n="3"], .xui-mg[data-n="4"]{ aspect-ratio:16/10; }.xui-mg[data-cols="3"]{ aspect-ratio:16/10; }.xui-mg[data-n="7"], .xui-mg[data-n="8"], .xui-mg[data-n="9"]{ aspect-ratio:4/3; }.xui-mg[data-n="3"] .xui-mg-first{ grid-row:span 2 !important; }
.xui-mg[data-scheme="compact"]{ gap:1px !important; border-radius:12px !important; aspect-ratio:16/9 !important; }
.xui-mg[data-scheme="feature"]{ grid-template-columns:repeat(4,minmax(0,1fr)) !important; grid-auto-rows:minmax(0,1fr) !important; aspect-ratio:16/10; }.xui-mg[data-scheme="feature"] .xui-mg-first{ grid-column:1 / -1 !important; grid-row:span 2 !important; }
.xui-mg .xui-mg-extra{ display:none !important; }.xui-mg[data-expanded="1"] .xui-mg-extra{ display:block !important; }
.xui-mg[data-expanded="1"]{ aspect-ratio:auto !important; max-height:none !important; grid-auto-rows:auto !important; }.xui-mg[data-expanded="1"] .xui-mg-cell{ aspect-ratio:1/1 !important; height:auto !important; }.xui-mg[data-expanded="1"] [data-testid="tweetPhoto"]{ aspect-ratio:auto !important; height:100% !important; }
.xui-mg [data-testid="tweetPhoto"] div[style*="background-image"]{ background-size:cover !important; background-position:center !important; }.xui-mg .xui-mg-more{ position:absolute !important; inset:0 !important; display:flex !important; align-items:center !important; justify-content:center !important; border:none !important; background:rgba(0,0,0,.55) !important; color:#fff !important; font-size:26px !important; font-weight:700 !important; cursor:pointer !important; z-index:3 !important; }
/* 去噪：页面杂物 / 布局精简 / 推广 */
/* v0.5.10：三栏整体对称；隐藏右栏/无侧栏时用 margin:auto 水平居中，不依赖 main 的 flex-direction */
header[role="banner"]{ flex:1 0 calc(var(--xui-nav-w, 275px) + var(--xui-off-l, 0px)) !important; min-width:0 !important; }
main[role="main"]{ flex:1 1 auto !important; min-width:0 !important; box-sizing:border-box !important; }
main[role="main"]{ flex-basis:calc(var(--xui-col, 900) * 1px + var(--xui-sb-w, 350px) + var(--xui-off-r, 0px)) !important; }
html.xui-hide-trends:not(.xui-route-search) header[role="banner"],
html.xui-no-sidebar header[role="banner"]{ flex:0 0 var(--xui-nav-w, 275px) !important; width:var(--xui-nav-w, 275px) !important; }
html.xui-hide-trends:not(.xui-route-search) main[role="main"],
html.xui-no-sidebar main[role="main"]{
  flex:1 1 0 !important;
  padding-left:var(--xui-pad-l, 0px) !important;
  padding-right:var(--xui-pad-r, clamp(0px, calc(var(--xui-vw, 100vw) - var(--xui-nav-w, 275px) - var(--xui-col, 900) * 1px), var(--xui-nav-w, 275px))) !important;
}
html.xui-hide-trends:not(.xui-route-search) [data-testid="sidebarColumn"],
html.xui-no-sidebar [data-testid="sidebarColumn"],
html.xui-hide-trends:not(.xui-route-search) .xui-sidebar-host,
html.xui-no-sidebar .xui-sidebar-host{ display:none !important; }
html.xui-hide-trends:not(.xui-route-search) main[role="main"] > .xui-wide-host,
html.xui-no-sidebar main[role="main"] > .xui-wide-host,
html.xui-hide-trends:not(.xui-route-search) [data-testid="primaryColumn"],
html.xui-no-sidebar [data-testid="primaryColumn"]{ margin-left:auto !important; margin-right:auto !important; }
html.xui-hide-trends:not(.xui-route-search) .xui-wide-host,
html.xui-no-sidebar .xui-wide-host{ flex-grow:1 !important; }
html.xui-hide-who [data-testid="sidebarColumn"] [aria-label*="Who to follow"], html.xui-hide-who [data-testid="sidebarColumn"] [aria-label*="推荐"], html.xui-hide-who [data-testid="sidebarColumn"] [aria-label*="You might like"]{ display:none !important; }
html.xui-hide-views article [data-testid="analytics"], html.xui-hide-views article a[href$="/analytics"]{ display:none !important; }html.xui-hide-grok a[href="/i/grok"], html.xui-hide-grok a[href^="/i/grok"], html.xui-hide-grok [data-testid="grok"], html.xui-hide-grok a[href="/i/calls"], html.xui-hide-grok a[href*="/i/money"]{ display:none !important; }html.xui-hide-search header[role="banner"] [role="search"], html.xui-hide-search [data-testid="sidebarColumn"] [role="search"], html.xui-hide-search [data-testid="sidebarColumn"] [data-testid="SearchBox"]{ display:none !important; }html.xui-hide-topbar [data-testid="TopBarContainer"]{ position:static !important; }html.xui-no-border [data-testid="primaryColumn"] article, html.xui-no-border [data-testid="primaryColumn"] [data-testid="cellInnerDiv"]{ border-bottom-color:transparent !important; }html.xui-no-border [data-testid="primaryColumn"] [data-testid="cellInnerDiv"] > div { border-bottom-color: transparent !important; }html.xui-hide-promoted article[data-xui-promoted="1"]{ display:none !important; }
html.xui-hide-advideo article[data-xui-promoted="1"][data-xui-has-video="1"]{ display:none !important; }
/* 操作栏紧凑托盘 + 统一按钮尺寸与对齐（v0.5.2：20px 行盒 + ::before 光晕不外扩行高） */
.xui-act-tray{ display:inline-flex !important; align-items:center !important; align-self:center !important; gap:6px !important; height:20px !important; flex-shrink:0 !important; line-height:1 !important; margin-left:6px !important; overflow:visible !important; }.xui-dl-all, .xui-copy-btn, .xui-shot-btn{ position:relative; display:inline-flex; align-items:center; justify-content:center; align-self:center !important; vertical-align:middle; height:20px; padding:0; margin:0; border:none; border-radius:999px; background:transparent; color:rgb(83, 100, 113) !important; font:inherit; line-height:1; opacity:.9; flex-shrink:0; overflow:visible; cursor:pointer; transition:color .12s, opacity .12s; }.xui-dl-all, .xui-copy-btn{ padding:0 4px; }.xui-dl-all{ gap:4px; font-size:13px; }.xui-shot-btn{ width:20px; }.xui-dl-all svg, .xui-copy-btn svg, .xui-shot-btn svg{ width:18.75px; height:18.75px; display:block; flex-shrink:0; }.xui-dl-all::before, .xui-copy-btn::before, .xui-shot-btn::before{ content:''; position:absolute; inset:-7px; border-radius:999px; background:transparent; pointer-events:none; transition:background .15s; }.xui-dl-all:hover::before, .xui-copy-btn:hover::before, .xui-shot-btn:hover::before{ background:rgba(29,155,240,.12); }.xui-dl-all:hover, .xui-copy-btn:hover, .xui-shot-btn:hover{ opacity:1; color:#1d9bf0 !important; }
.xui-shot-btn[data-state="busy"]{ opacity:1; color:#1d9bf0 !important; }.xui-shot-btn[data-state="done"]{ opacity:1; color:#00ba7c !important; }.xui-shot-btn[data-state="fail"]{ opacity:1; color:#f4212e !important; }
/* ==== XDS（Tailwind CSS + Base UI + data-app-frame）双架构适配 ==== */
:root, [data-app-frame], .xui-xds-main, .xui-xds-grid-outer, .xui-xds-grid-inner{ --x-main-column-width:calc(var(--xui-col, 900) * 1px) !important; --x-timeline-max-width:calc(var(--xui-col, 900) * 1px) !important; }
[data-app-frame]{ max-width:100% !important; width:100% !important; min-width:0 !important; box-sizing:border-box !important; }
[data-app-frame] main, .xui-xds-main{ width:min(calc(var(--xui-col, 900) * 1px), 100%) !important; max-width:min(calc(var(--xui-col, 900) * 1px), 100%) !important; min-width:0 !important; box-sizing:border-box !important; }
[data-app-frame-nav]{ min-width:0 !important; }
html.xui-xds:not(.xui-hide-trends):not(.xui-no-sidebar) .xui-xds-grid-outer,
html.xui-xds.xui-route-search:not(.xui-no-sidebar) .xui-xds-grid-outer{ display:grid !important; grid-template-columns:auto minmax(0, calc(var(--xui-col, 900) * 1px + var(--xui-sb-w, 350px))) !important; justify-content:center !important; padding-left:var(--xui-off-l, 0px) !important; padding-right:var(--xui-off-r, 0px) !important; width:100% !important; max-width:100% !important; box-sizing:border-box !important; }
html.xui-xds:not(.xui-hide-trends):not(.xui-no-sidebar) .xui-xds-grid-inner,
html.xui-xds.xui-route-search:not(.xui-no-sidebar) .xui-xds-grid-inner{ display:grid !important; grid-template-columns:minmax(0, calc(var(--xui-col, 900) * 1px)) minmax(0, 1fr) !important; width:100% !important; max-width:100% !important; min-width:0 !important; box-sizing:border-box !important; }
html.xui-xds [data-app-frame] aside, html.xui-xds .xui-xds-aside{ min-width:0 !important; }
html.xui-xds.xui-hide-trends:not(.xui-route-search) [data-app-frame] aside,
html.xui-xds.xui-no-sidebar [data-app-frame] aside,
html.xui-xds.xui-hide-trends:not(.xui-route-search) .xui-xds-aside,
html.xui-xds.xui-no-sidebar .xui-xds-aside{ display:none !important; }
html.xui-xds.xui-hide-trends:not(.xui-route-search) .xui-xds-grid-outer,
html.xui-xds.xui-no-sidebar .xui-xds-grid-outer{ display:grid !important; grid-template-columns:auto minmax(0, 1fr) !important; justify-content:stretch !important; padding-left:0 !important; padding-right:0 !important; width:100% !important; max-width:100% !important; box-sizing:border-box !important; }
html.xui-xds.xui-hide-trends:not(.xui-route-search) .xui-xds-grid-inner,
html.xui-xds.xui-no-sidebar .xui-xds-grid-inner{ display:grid !important; grid-template-columns:minmax(0, 1fr) !important; width:100% !important; max-width:100% !important; min-width:0 !important; padding-left:var(--xui-pad-l, 0px) !important; padding-right:var(--xui-pad-r, clamp(0px, calc(var(--xui-vw, 100vw) - var(--xui-nav-w, 275px) - var(--xui-col, 900) * 1px), var(--xui-nav-w, 275px))) !important; box-sizing:border-box !important; }
html.xui-xds.xui-hide-trends:not(.xui-route-search) [data-app-frame] main,
html.xui-xds.xui-no-sidebar [data-app-frame] main,
html.xui-xds.xui-hide-trends:not(.xui-route-search) .xui-xds-main,
html.xui-xds.xui-no-sidebar .xui-xds-main{ margin-left:auto !important; margin-right:auto !important; }
/* XDS 操作栏、排版与字号缩放（防嵌套叠乘） */
div[role="article"] .xui-act-group{ max-width:none !important; width:100% !important; }
article[role="article"] .xui-act-group{ max-width:none !important; width:100% !important; }
[id$="-text"]{ line-height:var(--xui-lh, 1.5) !important; }html.xui-bold [id$="-text"]{ font-weight:500 !important; }
[data-app-frame] main [id$="-text"]:not([id$="-text"] *, [id$="-attachments"] *),
[data-app-frame] main [id$="-author"]:not([id$="-author"] *, [id$="-attachments"] *),
[data-app-frame] main [id$="-time"]:not([id$="-time"] *, [id$="-attachments"] *),
[data-app-frame] main [id$="-attachments"] [id$="-text"]:not([id$="-text"] *),
[data-app-frame] main [id$="-attachments"] [id$="-author"]:not([id$="-author"] *){ zoom:var(--xui-fs-main, 1) !important; }
[data-app-frame-nav] nav a span:not(span *), [data-app-frame] nav a span:not(span *){ zoom:var(--xui-gs, 1) !important; }
[data-app-frame] aside [dir="auto"]:not([dir="auto"] [dir="auto"]), [data-app-frame] aside a span:not(span *){ zoom:var(--xui-fs-sidebar, 1) !important; }
[role="dialog"] [id$="-text"]:not([data-app-frame] main *, [id$="-text"] *),
[role="dialog"] [id$="-author"]:not([data-app-frame] main *, [id$="-author"] *){ zoom:var(--xui-fs-modal, 1) !important; }
/* XDS 媒体九宫格与视频自适应 */
.xui-mg a[href*="/photo/"] img, .xui-mg-cell > img, .xui-mg-cell video{ width:100% !important; height:100% !important; max-height:none !important; object-fit:cover !important; display:block !important; }
.xui-vhost a[href*="/photo/"] img{ width:100% !important; height:100% !important; max-width:100% !important; max-height:100% !important; object-fit:cover !important; }
.xui-video-floor [data-app-frame] main div[role="article"] [id$="-attachments"] video:not(:fullscreen){ min-width:min(340px, 100%) !important; max-width:100% !important; }
html.xui-video-floor [data-app-frame] main div[role="article"] .xui-mg video,
html.xui-video-floor [data-app-frame] main div[role="article"] .xui-vhost video{ min-width:0 !important; max-width:100% !important; }
/* XDS 去噪开关 */
html.xui-hide-who [data-app-frame] aside [aria-label*="Who to follow"],
html.xui-hide-who [data-app-frame] aside [aria-label*="推荐"],
html.xui-hide-who [data-app-frame] aside [aria-label*="You might like"]{ display:none !important; }
html.xui-hide-views div[role="article"] a[href$="/analytics"],
html.xui-hide-views div[role="article"] [data-engagement-action="view"]{ display:none !important; }
html.xui-hide-views article[role="article"] [data-engagement-action="view"]{ display:none !important; }
html.xui-hide-search [data-app-frame-nav] [role="search"],
html.xui-hide-search [data-app-frame] aside [role="search"],
html.xui-hide-search [data-app-frame] aside input[type="search"]{ display:none !important; }
html.xui-hide-topbar [data-app-frame] main > .sticky.top-0:not([class*="h-screen"]):not([class*="h-dvh"]):not([class*="inset-0"]),
html.xui-hide-topbar [data-app-frame] main > div > .sticky.top-0:not([class*="h-screen"]):not([class*="h-dvh"]):not([class*="inset-0"]),
html.xui-hide-topbar [data-app-frame] main > div > .sticky[class*="top-["]:not([class*="h-screen"]):not([class*="h-dvh"]):not([class*="inset-0"]),
html.xui-hide-topbar [data-app-frame] main > div > div > .sticky[class*="top-["]:not([class*="h-screen"]):not([class*="h-dvh"]):not([class*="inset-0"]){ position:relative !important; top:auto !important; }
html.xui-no-border [data-app-frame] main{ border-left-color:transparent !important; border-right-color:transparent !important; }
html.xui-no-border [data-app-frame] main div[role="article"],
html.xui-no-border [data-app-frame] main section > div > div{ border-bottom-color:transparent !important; }
html.xui-hide-promoted div[role="article"][data-xui-promoted="1"]{ display:none !important; }
html.xui-hide-advideo div[role="article"][data-xui-promoted="1"][data-xui-has-video="1"]{ display:none !important; }
`;
  const UI_CSS = `
:host{ all:initial; }.xui-root{ --bg:#ffffff; --fg:#0f1419; --muted:#536471; --line:#e1e8ed; --field:#f7f9f9; --accent:#1d9bf0; --danger:#f4212e; --u:calc(1px * var(--xui-ui-gs, 1)); font-family:-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,"Microsoft YaHei",sans-serif; font-size:13px; line-height:1.5; color:var(--fg); }.xui-root *{ box-sizing:border-box; }.xui-root[data-theme="dark"], .xui-root[data-theme="dim"]{ --bg:#15202b; --fg:#e7e9ea; --muted:#8b98a5; --line:#38444d; --field:#1e2732; }.xui-root[data-theme="lights"]{ --bg:#000000; --fg:#e7e9ea; --muted:#8b98a5; --line:#2f3336; --field:#16181c; }.xui-capsule{ position:relative; z-index:3; display:flex; align-items:center; gap:calc(6 * var(--u)); height:calc(38 * var(--u)); padding:0 calc(13 * var(--u)); border:none; border-radius:999px; cursor:grab; touch-action:none; user-select:none; background:#1d9bf0; color:#fff; font-size:calc(13.5 * var(--u)); font-weight:700; box-shadow:0 2px 10px rgba(0,0,0,.28), inset 0 0 0 1px rgba(255,255,255,.12); transition:filter .12s, transform .12s; }
.xui-capsule:hover{ filter:brightness(1.07); }.xui-capsule[data-dragging="true"]{ cursor:grabbing; filter:brightness(1.12); transform:scale(.97); }.xui-capsule[hidden]{ display:none; }.xui-capicon{ display:flex; align-items:center; justify-content:center; line-height:1; }.xui-capicon svg{ width:1.15em; height:1.15em; display:block; }.xui-float-dl{ position:fixed; z-index:4; width:calc(36 * var(--u)); height:calc(36 * var(--u)); border-radius:999px; border:none; cursor:pointer; background:rgba(15,20,25,.64); backdrop-filter:blur(8px); color:#fff; line-height:1; display:flex; align-items:center; justify-content:center; box-shadow:inset 0 0 0 1px rgba(255,255,255,.18), 0 1px 3px rgba(0,0,0,.35); padding:0; transition:background .15s; }
.xui-float-dl[hidden]{ display:none; }.xui-float-dl svg{ width:1.1em; height:1.1em; display:block; }.xui-float-dl[data-state="busy"]{ background:rgba(15,20,25,.86); }.xui-float-dl[data-state="done"]{ background:#00ba7c; }.xui-float-dl[data-state="fail"]{ background:#f4212e; }.xui-panel{ position:fixed; display:flex; flex-direction:column; width:clamp(480px,56vw,560px); height:min(80vh,760px); background:var(--bg); color:var(--fg); border:1px solid var(--line); border-radius:14px; box-shadow:0 18px 50px rgba(0,0,0,.42); overflow:hidden; z-index:2; font-size:calc(13px * var(--xui-ui-gs, 1)); }
.xui-panel[hidden]{ display:none; }.xui-phead{ flex:0 0 auto; display:flex; align-items:center; gap:8px; padding:10px 12px; border-bottom:1px solid var(--line); background:var(--bg); }.xui-title{ font-size:1.08em; font-weight:700; white-space:nowrap; }.xui-title small{ margin-left:4px; color:var(--muted); font-weight:400; font-size:.7em; }.xui-searchwrap{ flex:1 1 auto; min-width:70px; display:flex; justify-content:flex-end; }.xui-search{ width:100%; max-width:200px; padding:6px 10px; border-radius:9px; border:1px solid var(--line); background:var(--field); color:var(--fg); font-size:.9em; outline:none; }
.xui-search:focus{ border-color:var(--accent); }.xui-close{ flex:0 0 auto; display:flex; align-items:center; justify-content:center; width:calc(30 * var(--u)); height:calc(30 * var(--u)); border:none; border-radius:999px; background:transparent; color:var(--muted); font-size:1.2em; line-height:1; cursor:pointer; padding:0; }.xui-close:hover{ background:var(--field); color:var(--fg); }.xui-nav{ flex:0 0 auto; display:flex; gap:4px; padding:8px 10px; overflow-x:auto; overflow-y:hidden; border-bottom:1px solid var(--line); background:var(--field); }.xui-navitem{ position:relative; display:flex; align-items:center; gap:5px; flex:0 0 auto; padding:6px 10px 8px; border-radius:8px; border:1px solid transparent; background:transparent; color:var(--muted); font-size:.9em; white-space:nowrap; cursor:pointer; }.xui-navitem:hover{ background:rgba(29,155,240,.10); }
.xui-navitem[data-active="true"]{ background:transparent; color:var(--fg); border-color:transparent; font-weight:700; border-radius:0; }.xui-navitem[data-active="true"]::after{ content:""; position:absolute; left:8px; right:8px; bottom:0; height:2px; border-radius:2px; background:var(--accent); }.xui-navicon{ opacity:.85; }.xui-navbadge, .xui-catbadge{ color:var(--accent); font-size:.72em; font-weight:600; }.xui-content{ flex:1 1 auto; min-height:0; overflow-y:auto; overscroll-behavior:contain; padding:14px 16px 28px; }.xui-cat[hidden]{ display:none; }
.xui-cathead{ display:flex; align-items:baseline; gap:8px; margin:0 0 4px; font-size:1.1em; font-weight:700; }.xui-catdesc{ margin:0 0 12px; color:var(--muted); font-size:.85em; }.xui-sub{ margin:16px 0 4px; color:var(--muted); font-size:.78em; font-weight:700; letter-spacing:.04em; }.xui-sub[hidden]{ display:none; }.xui-row{ position:relative; display:flex; align-items:center; gap:14px; padding:10px 0 10px 12px; border-bottom:1px solid var(--line); }.xui-row:last-child{ border-bottom:none; }
.xui-row[hidden]{ display:none; }.xui-row::before{ content:""; position:absolute; left:0; top:8px; bottom:8px; width:2px; border-radius:2px; background:transparent; }.xui-row.xui-changed::before{ background:var(--accent); }.xui-row.xui-hit, .xui-note.xui-hit{ background:rgba(29,155,240,.08); border-radius:8px; }.xui-row-block{ display:block; }.xui-blockhead{ display:flex; align-items:flex-start; gap:12px; }
.xui-label{ flex:1 1 auto; min-width:0; }.xui-ltext{ font-size:1em; }.xui-ldesc{ margin-top:2px; color:var(--muted); font-size:.82em; }.xui-diagval{ margin-top:6px; padding:8px 10px; border:1px solid var(--line); border-radius:8px; font:calc(11 * var(--u))/1.5 ui-monospace,SFMono-Regular,Consolas,monospace; color:var(--muted); word-break:break-word; }.xui-ctl{ flex:0 0 auto; display:flex; align-items:center; gap:8px; }.xui-switch{ position:relative; display:inline-flex; width:calc(40 * var(--u)); height:calc(22 * var(--u)); flex:0 0 auto; }
.xui-switch input{ position:absolute; inset:0; width:100%; height:100%; margin:0; opacity:0; cursor:pointer; }.xui-switch .xui-track{ position:absolute; inset:0; border-radius:999px; background:var(--line); transition:background .15s; pointer-events:none; }.xui-switch .xui-track::after{ content:""; position:absolute; top:calc(2 * var(--u)); left:calc(2 * var(--u)); width:calc(18 * var(--u)); height:calc(18 * var(--u)); border-radius:50%; background:#fff; box-shadow:0 1px 3px rgba(0,0,0,.35); transition:transform .15s; }.xui-switch input:checked + .xui-track{ background:var(--accent); }.xui-switch input:checked + .xui-track::after{ transform:translateX(calc(18 * var(--u))); }.xui-switch input:focus-visible + .xui-track{ outline:2px solid var(--accent); outline-offset:2px; }
.xui-switch input:disabled + .xui-track{ opacity:.5; }.xui-range{ flex:0 0 140px; min-width:96px; accent-color:var(--accent); }.xui-range:disabled{ opacity:.45; }.xui-out{ flex:0 0 58px; text-align:right; color:var(--muted); font-size:.86em; font-variant-numeric:tabular-nums; }.xui-row.xui-region .xui-range{ flex-basis:120px; }.xui-row.xui-region .xui-out{ flex-basis:96px; }
.xui-text{ width:200px; max-width:100%; padding:6px 10px; border-radius:8px; border:1px solid var(--line); background:var(--field); color:var(--fg); font-size:.92em; outline:none; }.xui-text:focus{ border-color:var(--accent); }.xui-css{ width:100%; height:160px; margin-top:8px; padding:10px; border-radius:8px; border:1px solid var(--line); background:var(--field); color:var(--fg); font-size:.86em; font-family:ui-monospace,Consolas,"Courier New",monospace; line-height:1.5; resize:vertical; outline:none; }.xui-css:focus{ border-color:var(--accent); }.xui-seg{ display:inline-flex; border:1px solid var(--line); border-radius:9px; overflow:hidden; background:var(--field); }.xui-segbtn{ border:none; background:transparent; color:var(--muted); font-size:.85em; padding:6px 10px; cursor:pointer; white-space:nowrap; }
.xui-segbtn + .xui-segbtn{ border-left:1px solid var(--line); }.xui-segbtn:hover{ color:var(--fg); }.xui-segbtn[data-active="true"]{ background:var(--accent); color:#fff; font-weight:600; }.xui-chips{ display:flex; flex-wrap:wrap; gap:6px; margin-top:2px; }.xui-chip{ border:1px solid var(--line); background:var(--field); color:var(--muted); border-radius:999px; padding:5px 11px; font-size:.82em; cursor:pointer; white-space:nowrap; transition:color .12s, border-color .12s, background .12s; }.xui-chip:hover{ color:var(--fg); border-color:var(--accent); }
.xui-chip[data-active="true"]{ background:rgba(29,155,240,.12); border-color:var(--accent); color:var(--accent); font-weight:600; }.xui-empty{ margin:8px 0 12px; padding:18px 14px; border:1px dashed var(--line); border-radius:12px; color:var(--muted); font-size:.88em; text-align:center; display:flex; flex-direction:column; align-items:center; gap:10px; }.xui-empty[hidden]{ display:none; }.xui-revert{ border:none; background:transparent; color:var(--muted); font-size:1.1em; line-height:1; cursor:pointer; padding:2px 4px; border-radius:6px; opacity:0; transition:opacity .12s; }.xui-row:hover .xui-revert, .xui-revert:focus-visible{ opacity:1; }.xui-revert:hover{ background:var(--field); color:var(--accent); }
.xui-row:not(.xui-changed) .xui-revert{ display:none; }@media (hover: none){ .xui-row.xui-changed .xui-revert{ opacity:1; } }.xui-btn{ border:1px solid var(--line); background:var(--field); color:var(--fg); border-radius:9px; padding:6px 12px; font-size:.88em; cursor:pointer; }.xui-btn:hover{ border-color:var(--accent); }.xui-btn.xui-danger{ color:var(--danger); border-color:rgba(244,33,46,.45); }.xui-btn.xui-danger:hover{ background:rgba(244,33,46,.08); }
.xui-actions{ display:flex; flex-wrap:wrap; gap:8px; margin-top:10px; }.xui-note{ margin:12px 0 0; padding:10px 12px; border:1px dashed var(--line); border-radius:10px; color:var(--muted); font-size:.84em; }.xui-note[hidden]{ display:none; }.xui-pfoot{ flex:0 0 auto; display:flex; align-items:center; gap:8px; padding:10px 12px; border-top:1px solid var(--line); background:var(--bg); flex-wrap:wrap; }.xui-footright{ margin-left:auto; display:flex; align-items:center; gap:8px; flex-wrap:wrap; }.xui-saved{ color:var(--muted); font-size:.76em; white-space:nowrap; }
.xui-keys{ color:var(--muted); font-size:.72em; white-space:nowrap; }.xui-toast{ position:fixed; left:50%; bottom:28px; transform:translate(-50%,8px); background:var(--fg); color:var(--bg); padding:9px 14px; border-radius:9px; font-size:calc(12.5 * var(--u)); box-shadow:0 8px 24px rgba(0,0,0,.35); opacity:0; transition:opacity .2s, transform .2s; pointer-events:none; z-index:4; }.xui-toast.show{ opacity:1; transform:translate(-50%,0); }.xui-hlsinfo{ position:fixed; left:50%; bottom:24px; transform:translateX(-50%); width:min(560px,calc(100vw - 24px)); background:var(--bg); color:var(--fg); border:1px solid var(--line); border-radius:12px; box-shadow:0 14px 40px rgba(0,0,0,.42); padding:14px 16px; z-index:5; font-size:calc(13px * var(--xui-ui-gs,1)); }.xui-hlstitle{ font-weight:700; margin-bottom:6px; }.xui-hlsdesc{ color:var(--muted); font-size:.85em; margin-bottom:8px; line-height:1.45; }
.xui-hlsrow{ display:flex; gap:8px; align-items:center; }.xui-hlsurl{ flex:1 1 auto; min-width:0; padding:6px 10px; border-radius:8px; border:1px solid var(--line); background:var(--field); color:var(--fg); font-size:.85em; outline:none; }
.xui-align-guide{ position:fixed; top:0; bottom:0; left:50%; width:0; border-left:1px dashed rgba(29,155,240,.65); pointer-events:none; z-index:4; }
.xui-align-hud{ position:fixed; top:14px; left:50%; transform:translateX(-50%); display:flex; align-items:center; gap:8px; padding:8px 12px; background:var(--bg); color:var(--fg); border:1px solid var(--accent); border-radius:999px; box-shadow:0 12px 32px rgba(0,0,0,.35); z-index:6; font-size:calc(12.5 * var(--u)); white-space:nowrap; }
.xui-align-grip{ display:inline-flex; align-items:center; gap:6px; padding:5px 12px; border-radius:999px; background:rgba(29,155,240,.14); color:var(--accent); font-weight:700; cursor:ew-resize; user-select:none; touch-action:none; }
.xui-align-grip:active{ background:rgba(29,155,240,.24); }
.xui-align-val{ min-width:58px; text-align:center; font-variant-numeric:tabular-nums; color:var(--fg); font-weight:600; }
.xui-align-hud .xui-btn{ padding:4px 10px; font-size:.9em; border-radius:999px; }
.xui-align-hud .xui-align-save{ background:var(--accent); color:#fff; border-color:var(--accent); font-weight:600; }
@media (max-width:560px){  .xui-panel{ width:calc(100vw - 12px); height:calc(100vh - 80px); border-radius:12px; }  .xui-content{ padding:12px 14px 24px; }  .xui-row{ flex-direction:column; align-items:stretch; gap:8px; padding-left:10px; }
  .xui-ctl{ width:100%; }  .xui-range, .xui-row.xui-region .xui-range{ flex:1 1 auto; }  .xui-text{ width:100%; }  .xui-footright{ width:100%; justify-content:flex-end; }}
`;
  let styleEl = null, lastCss = null, lastCustomCss = null, lastBuiltCss = null;
  function fullCss() {
    const custom = settings.customCss || ''; if (lastBuiltCss !== null && lastCustomCss === custom) return lastBuiltCss;
    lastCustomCss = custom; lastBuiltCss = CSS_BASE + (custom ? `\n/* ==== 用户自定义 CSS ==== */\n${custom}` : '');
    return lastBuiltCss;
  }
  function ensureStyle() {
    if (settings.paused) return;
    if (!styleEl || !styleEl.isConnected) {
      styleEl = document.getElementById('xui-style');
      if (!styleEl) {
        const parent = document.head || document.documentElement; if (!parent) return;
        styleEl = document.createElement('style'); styleEl.id = 'xui-style'; parent.appendChild(styleEl);
        lastCss = null; // 新建 style 时重置缓存，避免样式内容为空
      }
    }
    const css = fullCss();
    if (lastCss !== css) { styleEl.textContent = css; lastCss = css; }
  }
  // ===========================================================================
  // ③ 布局与主题
  // ===========================================================================
  let lastVars = {}, lastClass = {}, navWidthCache = 0, navWidthMeasured = false;
  const routeIsNotifications = () => /^\/notifications/.test(location.pathname || '');
  function setVarCached(st, name, value) {
    if (!st) return false; const v = String(value); if (lastVars[name] === v) return false;
    lastVars[name] = v; st.setProperty(name, v); return true;
  }
  function toggleClassCached(root, name, on) {
    if (!root) return false; const val = !!on; if (lastClass[name] === val) return false;
    lastClass[name] = val; root.classList.toggle(name, val); return true;
  }
  function fontRates() {
    const gs = settings.fontScale / 100;
    const mainOv = routeIsNotifications() ? settings.overrides.notifications : settings.overrides.timeline;
    const rate = (ov, def) => (ov == null ? def : ov / 100);
    return { gs, fsMain: rate(mainOv, gs), fsSidebar: rate(settings.overrides.sidebar, gs), fsModal: rate(settings.overrides.modal, 1) };
  }
  function writeLayoutVars(st, r) {
    const vals = {
      '--xui-gs': r.gs, '--xui-fs-main': r.fsMain, '--xui-fs-sidebar': r.fsSidebar, '--xui-fs-modal': r.fsModal,
      '--xui-lh': settings.lineHeight, '--xui-ui-gs': Math.max(0.85, Math.min(1.5, r.gs)),
    }; for (const k of Object.keys(vals)) setVarCached(st, k, vals[k]);
  }
  // 双架构统一锚点层（旧版 React Native Web 优先，缺失自动走 XDS data-app-frame）
  function isXdsMode() {
    try {
      if (document.querySelector('[data-testid="primaryColumn"]')) return false;
      return !!document.querySelector('[data-app-frame], [data-app-frame-nav], [id$="-counts"][role="group"], [id$="-author"], [id$="-attachments"], main:not([role="main"])');
    } catch (e) { return false; }
  }
  function queryPrimaryColumns() {
    try {
      const legacy = document.querySelectorAll('[data-testid="primaryColumn"]');
      if (legacy.length) return Array.from(legacy);
      const xdsMain = document.querySelectorAll('[data-app-frame] main');
      if (xdsMain.length) return Array.from(xdsMain);
      const m = document.querySelectorAll('main:not([role="main"])');
      if (m.length) return Array.from(m);
      return [];
    } catch (e) { return []; }
  }
  function querySidebars() {
    try {
      const legacy = document.querySelectorAll('[data-testid="sidebarColumn"]');
      if (legacy.length) return Array.from(legacy);
      const xds = document.querySelectorAll('[data-app-frame] aside');
      if (xds.length) return Array.from(xds);
      const asides = document.querySelectorAll('main:not([role="main"]) ~ aside');
      if (asides.length) return Array.from(asides);
      return [];
    } catch (e) { return []; }
  }
  function querySidebar() {
    const list = querySidebars();
    return list.find((s) => {
      try { const cs = window.getComputedStyle(s); return cs && cs.display !== 'none' && s.getBoundingClientRect().width > 0; } catch (e) { return false; }
    }) || list[0] || null;
  }
  function isNestedTweet(el) {
    if (!el || el.nodeType !== 1) return true;
    const p = el.parentElement;
    if (!p || !p.closest) return false;
    if (p.closest('[id$="-attachments"]')) return true;
    if (p.closest('div[role="article"], article[role="article"], article[data-testid="tweet"], [data-testid="quoteTweet"]')) return true;
    return false;
  }
  function isTweetEl(el) {
    if (!el || el.nodeType !== 1 || !el.matches) return false;
    if (el.matches('article[data-testid="tweet"]')) return true;
    if (el.matches('div[role="article"], article[role="article"]') && !isNestedTweet(el)) return true;
    return false;
  }
  function queryTweets(root) {
    try {
      const scope = root && root.querySelectorAll ? root : document;
      const legacy = scope.querySelectorAll('article[data-testid="tweet"]');
      if (legacy.length) return Array.from(legacy);
      const out = [];
      for (const el of scope.querySelectorAll('div[role="article"], article[role="article"]')) {
        if (!isNestedTweet(el)) out.push(el);
      }
      return out;
    } catch (e) { return []; }
  }
  function closestTweet(el) {
    try {
      if (!el || !el.closest) return null;
      const legacy = el.closest('article[data-testid="tweet"]');
      if (legacy) return legacy;
      let cur = el.closest('div[role="article"], article[role="article"]');
      while (cur && isNestedTweet(cur)) {
        cur = cur.parentElement && cur.parentElement.closest ? cur.parentElement.closest('div[role="article"], article[role="article"]') : null;
      }
      return cur || el.closest('article') || null;
    } catch (e) { return null; }
  }
  function syncXdsColVars(colPx) {
    try {
      if (!isXdsMode()) return;
      const px = (typeof colPx === 'number' && isFinite(colPx) && colPx > 0) ? `${colPx}px` : '';
      if (!px) return;
      const targets = [];
      const frame = document.querySelector('[data-app-frame]');
      if (frame) targets.push(frame);
      for (const m of queryPrimaryColumns()) {
        targets.push(m);
        if (m.parentElement && m.parentElement !== frame && m.parentElement !== document.body) targets.push(m.parentElement);
      }
      for (const t of targets) {
        if (!t || !t.style) continue;
        if (t.style.getPropertyValue('--x-main-column-width') !== px) t.style.setProperty('--x-main-column-width', px, 'important');
        if (t.style.getPropertyValue('--x-timeline-max-width') !== px) t.style.setProperty('--x-timeline-max-width', px, 'important');
      }
    } catch (e) { /* ignore */ }
  }
  // 给主列到 main 之间的祖先链打 .xui-wide-host（无深度上限，只加不删；搜索/个人页路由骨架层数不固定）
  let wideDirty = true;
  function markWideAncestors() {
    try {
      for (const pc of document.querySelectorAll('[data-testid="primaryColumn"]')) {
        let node = pc.parentElement;
        while (node && node !== document.body && node !== document.documentElement) {
          if (node.id === 'react-root' || node.id === 'layers' || (node.matches && node.matches('main[role="main"]'))) break;
          if (node.classList && !node.classList.contains('xui-wide-host')) node.classList.add('xui-wide-host');
          node = node.parentElement;
        }
      }
      for (const sc of document.querySelectorAll('[data-testid="sidebarColumn"]')) {
        const p = sc.parentElement;
        if (!p || p === document.body || p === document.documentElement || !p.classList) continue;
        // 父层若同时包含主列（公共 flex 行），绝不能整层隐藏；只由 CSS 隐藏 sidebarColumn 本身
        if (p.querySelector('[data-testid="primaryColumn"]')) { p.classList.remove('xui-sidebar-host'); continue; }
        if (!p.classList.contains('xui-sidebar-host')) p.classList.add('xui-sidebar-host');
      }
      // XDS 双层 Grid 与主列/侧栏标记
      if (isXdsMode()) {
        const frame = document.querySelector('[data-app-frame]');
        for (const m of queryPrimaryColumns()) {
          if (m.classList && !m.classList.contains('xui-xds-main')) m.classList.add('xui-xds-main');
          const p = m.parentElement;
          let inner = null, outer = null;
          if (p && p !== document.body && p !== document.documentElement && p !== frame) {
            const pCls = String(p.className || '');
            const hasAside = !!(p.querySelector && p.querySelector('aside'));
            if (hasAside || /\bgrid\b/.test(pCls) || (p.matches && p.matches('.xui-xds-grid-inner'))) {
              inner = p;
              if (p.classList && !p.classList.contains('xui-xds-grid-inner')) p.classList.add('xui-xds-grid-inner');
            } else if (p.classList && !p.classList.contains('xui-wide-host')) {
              p.classList.add('xui-wide-host');
            }
          }
          let anc = (inner || m).parentElement;
          while (anc && anc !== document.body && anc !== document.documentElement) {
            if (anc === frame) break;
            const hasNav = !!(anc.querySelector && anc.querySelector('[data-app-frame-nav], nav'));
            if (!outer && hasNav) {
              outer = anc;
              if (anc.classList && !anc.classList.contains('xui-xds-grid-outer')) anc.classList.add('xui-xds-grid-outer');
              break;
            }
            if (!inner && anc.querySelector && anc.querySelector('aside')) {
              inner = anc;
              if (anc.classList && !anc.classList.contains('xui-xds-grid-inner')) anc.classList.add('xui-xds-grid-inner');
            } else if (anc.classList && !anc.classList.contains('xui-wide-host')) {
              anc.classList.add('xui-wide-host');
            }
            anc = anc.parentElement;
          }
        }
        for (const s of querySidebars()) {
          if (s.classList && !s.classList.contains('xui-xds-aside')) s.classList.add('xui-xds-aside');
        }
      }
    } catch (e) { /* ignore */ }
    unlockPrimaryInner(); wideDirty = false;
  }
  // 个人主页等深层 max-width:600px 容器解除：只从静态语义区域向上爬，绝不碰时间线虚拟列表行/轨道
  const INNER_SEEDS = 'section[role="region"], [data-testid="ScrollSnap-List"], [data-testid="UserProfileHeader_Items"]';
  // 个人主页等非时间线区域：X 常把 max-width:600px / width:600px 写在没有语义标记的深层包装上，
  // 种子爬升够不到；按计算样式扫描主列子树（剪掉推文单元 / 媒体 / 菜单弹层 / 虚拟列表轨道），仅个人主页类页面、限频执行
  let lastNarrowSweep = 0, sweptPcPath = new WeakMap();
  function sweepNarrowInner(pc) {
    try {
      if (!pc || !pc.isConnected) return;
      const cur = currentUrl();
      if (!layoutDirty && sweptPcPath.get(pc) === cur) return;
      const now = Date.now(); if (now - lastNarrowSweep < 500) return;
      lastNarrowSweep = now; const pcW = pc.getBoundingClientRect().width; if (!(pcW > 660)) return;
      if (!pc.querySelector('[data-testid="UserName"], [data-testid="UserDescription"], [data-testid="UserProfileHeader_Items"], [data-testid="ScrollSnap-List"]')) return;
      const skip = '[data-testid="cellInnerDiv"], article[data-testid="tweet"], [role="menu"], [role="tooltip"], [role="dialog"]'; let budget = 150;
      const inRange = (raw, lo, hi) => { const v = parseFloat(raw); return /px$/i.test(String(raw)) && isFinite(v) && v >= lo && v <= hi; };
      const walk = (node, depth) => {
        if (depth > 12) return;
        for (const ch of node.children) {
          if (budget-- <= 0) return;
          if (ch.matches(skip) || ch.matches(MEDIA_SEL) || ch.tagName === 'svg' || ch.tagName === 'SVG') continue;
          const st = ch.style; if (st && st.height && /px$/.test(st.height) && /relative|absolute/.test(st.position || '')) continue; // 虚拟列表轨道
          const cs = window.getComputedStyle(ch);
          if (ch.classList && !ch.classList.contains('xui-wide-inner') && (inRange(cs.maxWidth, 560, 640) || inRange(cs.width, 590, 610)) && ch.parentElement && ch.parentElement.getBoundingClientRect().width > 640) ch.classList.add('xui-wide-inner');
          walk(ch, depth + 1);
        }
      };
      walk(pc, 0); if (budget > 0) sweptPcPath.set(pc, cur);
    } catch (e) { /* ignore */ }
  }
  function unlockPrimaryInner(scope) {
    try {
      const isPc = (n) => !!(n && n.matches && n.matches('[data-testid="primaryColumn"]'));
      const ignoreSel = '[data-testid="cellInnerDiv"], article[data-testid="tweet"]';
      const markUp = (start, pc, includeSelf) => {
        if (!start || (start.closest && start.closest(ignoreSel))) return;
        let node = includeSelf ? start : start.parentElement;
        while (node && node !== pc) {
          if (node.nodeType === 1 && node.classList &&
            !(node.matches && node.matches(MEDIA_SEL)) &&
            !(node.matches && node.matches(ignoreSel))) {
            node.classList.add('xui-wide-inner');
          }
          node = node.parentElement;
        }
      };
      if (scope && scope.nodeType === 1) {
        const pc = scope.closest ? scope.closest('[data-testid="primaryColumn"]') : null;
        if (pc && !isPc(scope) && !(scope.matches && scope.matches(ignoreSel))) {
          const self = !!(scope.matches && scope.matches('section[role="region"], [data-testid="ScrollSnap-List"]'));
          markUp(scope, pc, self); return;
        }
      }
      for (const pc of document.querySelectorAll('[data-testid="primaryColumn"]')) {
        sweepNarrowInner(pc);
        for (const s of pc.querySelectorAll(INNER_SEEDS)) {
          const self = !(s.matches && s.matches('[data-testid="UserProfileHeader_Items"]'));
          markUp(s, pc, self);
        }
      }
    } catch (e) { /* ignore */ }
  }
  function measureNavWidth() {
    try {
      const gs = settings.fontScale / 100; let navW = 0; const hdr = document.querySelector('header[role="banner"]');
      if (hdr) {
        const inner = hdr.querySelector('nav') || hdr.querySelector('div > div');
        navW = (inner && inner.getBoundingClientRect().width) || hdr.getBoundingClientRect().width || 0;
        const cap = Math.round(300 * gs); if (navW > cap) navW = cap;
      } else {
        const xdsNavWrap = document.querySelector('[data-app-frame-nav]');
        const xdsNav = (xdsNavWrap && (xdsNavWrap.querySelector('nav') || xdsNavWrap)) || document.querySelector('[data-app-frame] nav');
        if (xdsNav) {
          navW = xdsNav.getBoundingClientRect().width || (xdsNavWrap ? xdsNavWrap.getBoundingClientRect().width : 0) || 0;
          const cap = Math.round(300 * gs); if (navW > cap) navW = cap;
        }
      }
      navWidthCache = navW || 0; if (navW > 0) navWidthMeasured = true;
    } catch (e) { navWidthCache = 0; }
    const root = document.documentElement;
    if (root && root.style) setVarCached(root.style, '--xui-nav-w', `${navWidthCache || 275}px`);
    return navWidthCache;
  }
  let lastSidebarW = 350, routeSettlingUntil = 0;
  const viewportW = () => attempt(() => document.documentElement.clientWidth || window.innerWidth || 0, window.innerWidth || 0);
  const viewportH = () => attempt(() => document.documentElement.clientHeight || window.innerHeight || 0, window.innerHeight || 0);
  function computeLayoutOffsets(vw, navW, colPx, sideW, centered, offset) {
    const num = (x) => (typeof x === 'number' && isFinite(x) && x > 0 ? x : 0);
    const V = num(vw), N = num(navW), C = num(colPx), S = num(sideW);
    const off = clampNum(offset, -400, 400, 0);
    if (!centered) {
      const maxShift = Math.max(0, Math.floor((V - N - C - S) / 2));
      const eff = Math.max(-maxShift, Math.min(maxShift, off));
      return { eff, hdrExtra: eff > 0 ? eff * 2 : 0, mainExtra: eff < 0 ? -eff * 2 : 0, padL: 0, padR: 0, maxShift };
    }
    const free = Math.max(0, V - N - C), basePadR = Math.min(N, free);
    const diff = Math.max(-free, Math.min(free, basePadR - 2 * off));
    const padL = diff < 0 ? Math.round(-diff) : 0, padR = diff > 0 ? Math.round(diff) : 0;
    const eff = Math.round((basePadR - diff) / 2);
    return { eff, hdrExtra: 0, mainExtra: 0, padL, padR, maxShift: Math.floor(free / 2) };
  }
  function isCenteredMode() {
    const root = document.documentElement;
    return (settings.hideTrends && !isSearchRoute()) || !!(root && root.classList && root.classList.contains('xui-no-sidebar'));
  }
  function syncViewportVars(root, colPx, centered) {
    if (!root || !root.style) return null;
    const vw = viewportW(), navW = navWidthCache || 275, sideW = lastSidebarW || 350;
    const c = typeof colPx === 'number' && isFinite(colPx) && colPx > 0 ? colPx : currentColPx();
    const isCen = typeof centered === 'boolean' ? centered : isCenteredMode();
    setVarCached(root.style, '--xui-vw', `${vw}px`);
    setVarCached(root.style, '--xui-nav-w', `${navW}px`);
    setVarCached(root.style, '--xui-sb-w', `${sideW}px`);
    const o = computeLayoutOffsets(vw, navW, c, sideW, isCen, settings.layoutOffset);
    setVarCached(root.style, '--xui-off-l', `${o.hdrExtra}px`);
    setVarCached(root.style, '--xui-off-r', `${o.mainExtra}px`);
    setVarCached(root.style, '--xui-pad-l', `${o.padL}px`);
    setVarCached(root.style, '--xui-pad-r', `${o.padR}px`);
    return o;
  }
  function hasVisibleSidebar() {
    try {
      if (settings.hideTrends && !isSearchRoute()) return false;
      const sc = querySidebar();
      if (!sc) return false;
      const cs = window.getComputedStyle(sc);
      if (!cs || cs.display === 'none') return false;
      const r = sc.getBoundingClientRect();
      return !!(r && r.width > 0);
    } catch (e) { return false; }
  }
  function measureSidebarWidth() {
    try {
      if (!hasVisibleSidebar()) return 0;
      const sc = querySidebar();
      if (sc) {
        const w = sc.getBoundingClientRect().width;
        if (isFinite(w) && w > 0 && w <= 500) {
          if (w >= 200) lastSidebarW = w;
          return w;
        }
      }
      return lastSidebarW || 350;
    } catch (e) { return 0; }
  }
  function layoutPadRight(vw, navW, colPx) {
    if (!isFinite(vw) || !isFinite(navW) || !isFinite(colPx)) return 0;
    return Math.max(0, Math.min(navW, vw - navW - colPx));
  }
  function availableColWidth(want) {
    try {
      if (!navWidthMeasured) measureNavWidth();
      const vw = viewportW(); let avail, minAvail;
      if (hasVisibleSidebar()) {
        avail = vw - (navWidthCache || 0) - measureSidebarWidth() - 16; minAvail = 360;
      } else {
        avail = vw - (navWidthCache || 0) - 24; minAvail = 480;
      }
      if (!isFinite(avail) || avail < minAvail) avail = minAvail;
      return Math.max(minAvail, Math.min(want, Math.floor(avail)));
    } catch (e) { return want; }
  }
  const currentColPx = () => computeColWidth(availableColWidth(settings.colWidth));
  const isFlexRowWithSidebar = (node) => attempt(() => {
    const cs = window.getComputedStyle(node);
    if (!/flex/.test(cs.display || '') || /column/.test(cs.flexDirection || 'row')) return false;
    return !!(node.querySelector && node.querySelector('[data-testid="sidebarColumn"], aside'));
  }, false);
  // 只同步 --xui-col 并标记主列祖先，不写主列/祖先内联 width（纯 CSS !important 生效；XDS 同步写 --x-main-column-width）
  function applyColumnWidth(px) {
    try {
      const root = document.documentElement; if (!root) return null; let v = isFinite(px) ? px : currentColPx();
      if (!isFinite(v) || v <= 0) return null; syncViewportVars(root); setVarCached(root.style, '--xui-col', String(v));
      syncXdsColVars(v); markWideAncestors(); return `${Math.round(v * 100) / 100}px`;
    } catch (e) { return null; }
  }
  function lengthPx(raw, node) {
    if (!raw || raw === 'none') return NaN; const m = parseFloat(raw); if (!isFinite(m) || m <= 0) return NaN;
    if (/px$/i.test(raw)) return m;
    if (/%$/.test(raw) && node.parentElement) {
      const base = attempt(() => node.parentElement.getBoundingClientRect().width, 0);
      if (base > 0) return (m / 100) * base;
    }
    return NaN;
  }
  function colLimiter(pc, actual, want) {
    try {
      let node = pc.parentElement, depth = 0, best = null;
      while (node && node !== document.body && node !== document.documentElement && depth < 10) {
        const cs = window.getComputedStyle(node), mw = lengthPx(cs.maxWidth, node), w = lengthPx(cs.width, node);
        const cls = node.className && typeof node.className === 'string' ? '.' + node.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
        const label = node.tagName.toLowerCase() + cls;
        const isMain = !!(node.matches && node.matches('main[role="main"]'));
        const isWideHost = !!(node.classList && node.classList.contains('xui-wide-host'));
        if (!isMain && isFinite(mw) && mw > 0 && (!isFinite(actual) || mw <= actual + 1) && (!best || mw < best.limitPx)) {
          best = { label, prop: 'max-width', limitPx: mw, raw: cs.maxWidth, width: isFinite(w) ? w : null };
        }
        if (!isMain && !isWideHost && isFinite(w) && w > 0) {
          const clampsActual = isFinite(actual) && actual > 0 && w <= actual + 1;
          const flexClamp = isFlexRowWithSidebar(node) && isFinite(want) && want > 0 && w < want - 1;
          if ((clampsActual || flexClamp) && (!best || w < best.limitPx)) best = { label, prop: 'width', limitPx: w, raw: cs.width, width: w };
        }
        node = node.parentElement; depth++;
      }
      return best;
    } catch (e) { return null; }
  }
  const emptyDiag = () => ({ actual: null, desired: settings.colWidth, cssVar: null, inlineWidth: '', limiter: null, available: null, centerOffset: null });
  function collectColDiag() {
    try {
      const pcs = document.querySelectorAll('[data-testid="primaryColumn"]');
      const candidates = pcs.length ? Array.from(pcs) : queryPrimaryColumns();
      let pc = candidates.find((c) => { const rr = c.getBoundingClientRect(); return rr && rr.width > 0; }) || candidates[0] || null;
      const out = emptyDiag(); out.available = availableColWidth(1e9);
      if (pc) {
        const r = pc.getBoundingClientRect();
        out.actual = r && isFinite(r.width) ? Math.round(r.width * 10) / 10 : null;
        const center = r ? r.left + r.width / 2 : NaN, vw = viewportW();
        out.centerOffset = isFinite(center) && isFinite(vw) ? Math.round((center - vw / 2) * 10) / 10 : null;
        out.inlineWidth = (pc.style && pc.style.width) || ''; out.limiter = colLimiter(pc, out.actual, currentColPx());
      }
      const n = parseFloat(document.documentElement.style.getPropertyValue('--xui-col'));
      out.cssVar = isFinite(n) ? Math.round(n * 10) / 10 : null; return out;
    } catch (e) { return emptyDiag(); }
  }
  function updateColDiag() {
    try {
      if (!el.panel || el.panel.hidden) return; const entry = el.rows && el.rows.get('diag:colWidth');
      if (!entry || !entry.box || entry.row.hidden || (el.cats && el.cats.width && el.cats.width.hidden)) return;
      const d = collectColDiag(); const bits = [`实际 ${d.actual == null ? '—' : d.actual + 'px'}`, `目标 ${d.desired}px`];
      if (isFinite(d.available) && d.desired > d.available + 1) bits.push(`窗口上限 ${Math.round(d.available)}px`);
      if (d.limiter) bits.push(`限制 ${d.limiter.label}（${d.limiter.prop} ${Math.round(d.limiter.limitPx)}px` +
        (d.limiter.prop === 'max-width' && isFinite(d.limiter.width) ? ` / width ${Math.round(d.limiter.width)}px` : '') + '）');
      else bits.push('限制 未发现'); entry.box.textContent = bits.join(' · ');
      const offset = d.centerOffset == null ? '—' : `${d.centerOffset}px`;
      entry.box.title = `CSS 变量 --xui-col=${d.cssVar == null ? '—' : d.cssVar + 'px'}；内联 width=${d.inlineWidth || '—'}；居中偏差 ${offset}`;
    } catch (e) { /* ignore */ }
  }
  function apply() {
    if (settings.paused) return; ensureStyle(); const root = document.documentElement;
    if (!root) return; writeLayoutVars(root.style, fontRates());
    const legacyPc = document.querySelector('[data-testid="primaryColumn"]');
    const xds = !legacyPc && isXdsMode();
    const hasPc = !!legacyPc || (xds && queryPrimaryColumns().length > 0);
    const cls = {
      'xui-bold': settings.bold, 'xui-hide-trends': settings.hideTrends, 'xui-hide-topbar': settings.hideTopBar,
      'xui-hide-views': settings.hideViewCount, 'xui-hide-promoted': settings.hidePromoted,
      'xui-hide-advideo': settings.hideAdVideoPosts, 'xui-hide-who': settings.hideWhoToFollow,
      'xui-hide-grok': settings.hideGrokCallsMoney, 'xui-hide-search': settings.hideSearchBar,
      'xui-no-border': settings.noTimelineBorder, 'xui-route-search': isSearchRoute(),
      'xui-xds': xds,
    }; for (const k of Object.keys(cls)) toggleClassCached(root, k, cls[k]);
    const hideSide = settings.hideTrends && !isSearchRoute();
    const sc = !hideSide && hasPc ? querySidebar() : null;
    if (hasPc && sc && root.classList.contains('xui-no-sidebar')) toggleClassCached(root, 'xui-no-sidebar', false);
    const sideVis = !hideSide && !!sc && hasVisibleSidebar();
    const colPx = currentColPx();
    let centered = hideSide;
    if (hasPc) {
      if (!sideVis && !hideSide && !sc && routeSettlingUntil > Date.now()) centered = root.classList.contains('xui-no-sidebar');
      else { centered = !sideVis; toggleClassCached(root, 'xui-no-sidebar', centered); }
    } else centered = root.classList.contains('xui-no-sidebar') || hideSide;
    syncViewportVars(root, colPx, centered); setVarCached(root.style, '--xui-col', String(colPx));
    if (xds) syncXdsColVars(colPx);
    if (wideDirty) markWideAncestors();
    toggleClassCached(root, 'xui-video-floor', colPx >= 750 && viewportH() >= 620); updateColDiag();
  }
  // 拖动滑块流畅化：rAF 合并预览 + 300ms 去抖保存 + 120ms 诊断节流
  let previewRaf = 0, previewSaveTimer = 0, diagTimer = 0, lastDiagAt = 0;
  function scheduleSave() {
    if (previewSaveTimer) clearTimeout(previewSaveTimer);
    previewSaveTimer = setTimeout(() => { previewSaveTimer = 0; save(); }, 300);
  }
  function flushSave() {
    if (previewSaveTimer) { clearTimeout(previewSaveTimer); previewSaveTimer = 0; }
    save();
  }
  function throttleColDiag() {
    const waitMs = 120 - (Date.now() - lastDiagAt);
    if (waitMs <= 0) { lastDiagAt = Date.now(); updateColDiag(); return; }
    if (diagTimer) return;
    diagTimer = setTimeout(() => { diagTimer = 0; lastDiagAt = Date.now(); updateColDiag(); }, waitMs);
  }
  function regionOutText(f, v) {
    return v != null ? Math.round(v) + '%' : (f.key === 'modal' ? '保持原样 100%' : `跟随全局 ${Math.round(settings.fontScale)}%`);
  }
  function syncOutputs() {
    if (!wrap || !el.rows) return;
    for (const f of FIELDS) {
      if (f.kind !== 'range' && f.kind !== 'region') continue; const entry = el.rows.get(rowKey(f));
      if (!entry || !entry.row || entry.row.hidden || !entry.out) continue;
      entry.out.textContent = f.kind === 'range' ? fmtVal(f, settings[f.key]) : regionOutText(f, settings.overrides[f.key]);
    }
  }
  function applyPreviewVars() {
    const root = document.documentElement; if (!root) return; const r = fontRates(); writeLayoutVars(root.style, r);
    const colPx = currentColPx(); setVarCached(root.style, '--xui-col', String(colPx));
    if (isXdsMode()) syncXdsColVars(colPx);
    const o = syncViewportVars(root, colPx); updateAlignHudVal(o);
    toggleClassCached(root, 'xui-video-floor', colPx >= 750 && viewportH() >= 620);
    if (wrap) wrap.style.setProperty('--xui-ui-gs', String(Math.max(0.85, Math.min(1.5, r.gs))));
  }
  function previewApply() {
    if (previewRaf) return;
    previewRaf = raf(() => {
      previewRaf = 0;
      try {
        scheduleSave();
        if (settings.paused) { syncOutputs(); return; }
        applyPreviewVars(); syncOutputs(); throttleColDiag();
      } catch (e) { /* ignore */ }
    });
  }
  // 一键暂停：移除全部注入效果，不删 X 原生内联 style，不改已保存的其它设置
  function teardownPaused() {
    attempt(() => closeDragAlign(false));
    clearRouteRechecks(); wideDirty = true;
    try {
      const root = document.documentElement;
      if (root) {
        for (const c of Array.from(root.classList)) if (String(c).indexOf('xui-') === 0) root.classList.remove(c);
        const props = [];
        for (let i = 0; i < root.style.length; i++) { const p = root.style.item(i); if (p && p.indexOf('--xui-') === 0) props.push(p); }
        for (const prop of props) root.style.removeProperty(prop);
      }
    } catch (e) { /* ignore */ }
    attempt(() => {
      for (const n of document.querySelectorAll('.xui-wide-host, .xui-sidebar-host, .xui-wide-inner, .xui-xds-main, .xui-xds-aside, .xui-xds-grid-outer, .xui-xds-grid-inner')) {
        n.classList.remove('xui-wide-host', 'xui-sidebar-host', 'xui-wide-inner', 'xui-xds-main', 'xui-xds-aside', 'xui-xds-grid-outer', 'xui-xds-grid-inner');
      }
      for (const n of document.querySelectorAll('[data-app-frame], [data-app-frame] main, [data-app-frame] main *')) {
        if (n.style && n.style.getPropertyValue('--x-main-column-width')) n.style.removeProperty('--x-main-column-width');
        if (n.style && n.style.getPropertyValue('--x-timeline-max-width')) n.style.removeProperty('--x-timeline-max-width');
      }
    });
    attempt(() => { clearVideoFit(document); hadVfit = new WeakSet(); });
    attempt(() => resetInjected()); lastVars = {}; lastClass = {};
    routeSettlingUntil = 0; sweptPcPath = new WeakMap();
    attempt(() => { if (styleEl) styleEl.textContent = ''; lastCss = null; });
  }
  function setPaused(v) {
    settings.paused = !!v; save();
    if (settings.paused) { attempt(() => teardownPaused()); toast('脚本已暂停（设置与位置保留）'); }
    else { lastCss = null; attempt(() => apply()); attempt(() => scanDynamic()); toast('脚本已恢复'); }
    attempt(() => syncUi()); attempt(() => filterSettings());
  }
  // 三态主题：light / dim / lights
  function parseOpaqueBg(raw) {
    const m = String(raw || '').match(/rgba?\(([^)]+)\)/); if (!m) return null;
    const p = m[1].split(',').map((x) => parseFloat(x));
    if (p.length < 3 || !isFinite(p[0]) || !isFinite(p[1]) || !isFinite(p[2]) || (p.length >= 4 && !(p[3] > 0.05))) return null;
    return { lum: 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2] };
  }
  function detectTheme() {
    let c = null;
    for (const sel of ['[data-testid="primaryColumn"]', '#react-root', '[data-app-frame]', 'main', 'body', 'html']) {
      if (c) break;
      try { const node = document.querySelector(sel); if (node) c = parseOpaqueBg(window.getComputedStyle(node).backgroundColor); } catch (e) { /* ignore */ }
    }
    if (!c) {
      const dark = attempt(() => !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches), false);
      return dark ? 'dim' : 'light';
    }
    return c.lum < 12 ? 'lights' : (c.lum < 128 ? 'dim' : 'light');
  }
  let lastTheme = null;
  function refreshTheme() {
    try {
      if (!wrap) return; const t = detectTheme(); if (lastTheme === t && wrap.getAttribute('data-theme') === t) return;
      lastTheme = t; if (wrap.getAttribute('data-theme') !== t) wrap.setAttribute('data-theme', t);
    } catch (e) { /* ignore */ }
  }
  // ④ 媒体解析与下载
  const PROMO_LABELS = /^(ad|promoted|sponsored|推广|广告|贊助|贊助內容)$/i;
  const PROMO_TEXT_RE = /(^Ad from |^Promoted by |^Sponsored by |^(ad|promoted|sponsored)$|^推广[:：]?$|^广告[:：]?$)/i;
  const MEDIA_SEL = '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"]';
  function isPromoted(article) {
    try {
      const check = (scope) => {
        for (const sp of scope.querySelectorAll('span, div')) {
          if (sp.closest && sp.closest('a[href], [data-testid="tweetText"], [id$="-text"]')) continue;
          const t = (sp.textContent || '').trim();
          if (t && t.length <= 48 && (PROMO_LABELS.test(t) || PROMO_TEXT_RE.test(t))) return true;
        }
        return false;
      };
      for (const sc of article.querySelectorAll('[data-testid="User-Name"], [data-testid="socialContext"], [id$="-author"]')) {
        if (inQuotedOrCard(sc, article)) continue;
        if (check(sc)) return true;
      }
      for (const sp of article.querySelectorAll('span')) {
        if (sp.childElementCount || (sp.closest && sp.closest('[data-testid="tweetText"], [id$="-text"]'))) continue;
        if (inQuotedOrCard(sp, article)) continue;
        const s = (sp.textContent || '').trim(); if (s.length && s.length <= 48 && PROMO_TEXT_RE.test(s)) return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }
  const hasVideo = (a) => attempt(() => !!(a.querySelector('[data-testid="videoPlayer"], [data-testid="videoComponent"], video')), false);
  // 引用推文 / 外链卡片判定：卡片包装直接排除；XDS 嵌套引用推文（div[role="article"] / 内层 <article>）及外链卡片排除；div[role="link"] 内含文本/卡片或跨 article 才排除，纯媒体轮播 slide 放行
  function inQuotedOrCard(b, art) {
    try {
      if (!b || !b.closest) return false;
      const card = b.closest('[data-testid="card.wrapper"]');
      if (card) {
        const inQuote = !!card.closest('[data-testid="quoteTweet"]') || !!(art && b.closest('article') !== art);
        const isVideo = !!(card.querySelector && card.querySelector('[data-testid="videoPlayer"], [data-testid="videoComponent"], video'));
        if (inQuote || !isVideo) return true;
        return false; // 本体推文的 Video / Unified / Amplify Card 视频放行
      }
      if (art && art.matches && art.matches('div[role="article"], article[role="article"]')) {
        const qRole = b.closest('div[role="article"], article[role="article"]');
        if (qRole && qRole !== art && art.contains && art.contains(qRole)) return true;
        const bArt = b.closest('article');
        if (bArt && bArt !== art && art.contains && art.contains(bArt)) {
          if (art.tagName === 'ARTICLE') return true;
          const bAtt = bArt.closest ? bArt.closest('[id$="-attachments"]') : null;
          if (bAtt && art.contains && art.contains(bAtt)) return true;
          let mainInner = null;
          if (art.querySelectorAll) {
            for (const cand of art.querySelectorAll('article')) {
              const cAtt = cand.closest ? cand.closest('[id$="-attachments"]') : null;
              if (cAtt && art.contains && art.contains(cAtt)) continue;
              if (cand.closest && cand.closest('div[role="article"]') === art) { mainInner = cand; break; }
            }
          }
          if (mainInner && bArt !== mainInner) return true;
        }
        const att = b.closest('[id$="-attachments"]');
        if (att && art.contains && art.contains(att)) {
          const extA = b.closest('a[href]');
          if (extA && att.contains && att.contains(extA)) {
            const href = String(extA.getAttribute('href') || '');
            const isInternal = href.charAt(0) === '/' || /^https?:\/\/(www\.)?(x|twitter)\.com\//i.test(href);
            const isPhotoVid = /\/(photo|video)\//i.test(href);
            const hasVid = !!(extA.querySelector && extA.querySelector('video'));
            if (!isPhotoVid && !isInternal && !hasVid) return true;
          }
        }
      }
      const link = b.closest('div[role="link"]');
      if (!link) return false;
      if (art && !(art.contains && art.contains(link))) return false;
      if (art && b.closest('article') !== art && !(art.matches && art.matches('div[role="article"]'))) return true;
      return !!(link.querySelector && link.querySelector('[data-testid="tweetText"], [data-testid="User-Name"], [data-testid*="card."], [id$="-text"], [id$="-author"]'));
    } catch (e) { return false; }
  }
  function xdsMediaBoxes(node, kindFilter) {
    const out = [], seen = new Set();
    if (!node || !node.querySelectorAll) return out;
    const isTopArt = isTweetEl(node);
    const excludeQuote = isTopArt || !!(node.querySelector && node.querySelector('div[role="article"], article[role="article"], article[data-testid="tweet"]'));
    const rawScopes = (isTopArt && node.querySelector('[id$="-attachments"]'))
      ? Array.from(node.querySelectorAll('[id$="-attachments"]')).filter((s) => !inQuotedOrCard(s, node))
      : [node];
    for (const sc of rawScopes) {
      for (const a of sc.querySelectorAll('a[href*="/photo/"]')) {
        if (excludeQuote && inQuotedOrCard(a, node)) continue;
        if (!a.querySelector || !a.querySelector('img')) continue;
        if (!seen.has(a)) { seen.add(a); out.push(a); }
      }
      for (const img of sc.querySelectorAll('img[src*="pbs.twimg.com/media/"]')) {
        if (excludeQuote && inQuotedOrCard(img, node)) continue;
        if (img.closest && img.closest('a[href*="/photo/"]')) continue;
        const p = img.parentElement;
        const box = (p && p !== sc && !(p.matches && p.matches('[id$="-attachments"]')) && p.querySelectorAll &&
          p.querySelectorAll('img[src*="pbs.twimg.com/media/"], video').length === 1) ? p : img;
        if (!seen.has(box)) { seen.add(box); out.push(box); }
      }
      if (kindFilter === 'photo') continue;
      for (const v of sc.querySelectorAll('video')) {
        if (excludeQuote && inQuotedOrCard(v, node)) continue;
        let box = v;
        const vp = v.parentElement;
        if (vp && vp !== sc && !(vp.matches && vp.matches('[id$="-attachments"]')) && vp.querySelectorAll &&
          vp.querySelectorAll('video, img[src*="pbs.twimg.com/media/"]').length === 1) box = vp;
        if (!seen.has(box)) { seen.add(box); out.push(box); }
      }
    }
    return out;
  }
  function isPhotoBox(b) {
    if (!b || !b.matches) return false;
    if (b.matches('[data-testid="tweetPhoto"]')) return true;
    if (b.matches('a[href*="/photo/"]')) return true;
    if (b.matches('img[src*="pbs.twimg.com/media/"]')) return true;
    if (b.closest && b.closest('[id$="-attachments"]') && b.querySelector && b.querySelector('img[src*="pbs.twimg.com/media/"]') && !b.querySelector('video')) return true;
    return false;
  }
  // 推文本体媒体框：引用推文/外链卡片仅在 article 内排除；媒体 Tab 格子根不被排除
  function ownMediaIn(node, selector) {
    const out = []; if (!node || !node.querySelectorAll) return out;
    const isArticle = !!(node.matches && node.matches('article[data-testid="tweet"], article, div[role="article"]'));
    const docWide = !!(node.querySelector && node.querySelector('article[data-testid="tweet"], article, div[role="article"]'));
    const excludeQuote = isArticle || docWide;
    for (const b of node.querySelectorAll(selector)) {
      if (excludeQuote && b !== node && inQuotedOrCard(b, node)) continue;
      const outer = b.parentElement && b.parentElement.closest ? b.parentElement.closest(MEDIA_SEL) : null;
      if (!(outer && node.contains && node.contains(outer))) out.push(b);
    }
    return out;
  }
  const ownMediaBoxes = (a) => {
    const legacy = ownMediaIn(a, MEDIA_SEL);
    if (legacy.length) return legacy;
    if (a && ((a.matches && a.matches('div[role="article"], article[role="article"]')) || (a.querySelector && a.querySelector('[id$="-attachments"]')))) return xdsMediaBoxes(a, 'all');
    return [];
  };
  const ownPhotos = (a) => {
    const legacy = ownMediaIn(a, '[data-testid="tweetPhoto"]');
    if (legacy.length) return legacy;
    if (a && ((a.matches && a.matches('div[role="article"], article[role="article"]')) || (a.querySelector && a.querySelector('[id$="-attachments"]')))) return xdsMediaBoxes(a, 'photo');
    return [];
  };
  // GIF 媒体盒：负向信号（进度条/全屏按钮/ext_tw_video/amplify_video）优先；正向仅 tweet_video_thumb/tweet_video URL、aria-label GIF 或叶子 GIF 文案，裸 loop 不算
  function isGifBox(box) {
    try {
      if (!box || !box.querySelector) return false;
      const isLegacyVid = (box.matches && box.matches('[data-testid="videoPlayer"], [data-testid="videoComponent"]')) || !!box.querySelector('[data-testid="videoPlayer"], [data-testid="videoComponent"]');
      const isXdsVid = !!(box.closest && box.closest('[id$="-attachments"]')) && ((box.matches && box.matches('video')) || !!box.querySelector('video'));
      if (!isLegacyVid && !isXdsVid) return false;
      if (box.querySelector('[role="slider"]')) return false;
      for (const el of [box].concat(Array.from(box.querySelectorAll('[aria-label]')))) {
        const l = String((el.getAttribute && el.getAttribute('aria-label')) || '');
        if (/fullscreen|全屏/i.test(l)) return false;
      }
      const urls = [];
      const vids = (box.matches && box.matches('video')) ? [box] : Array.from(box.querySelectorAll('video'));
      for (const v of vids) {
        urls.push(v.getAttribute('poster'), v.getAttribute('src'), v.currentSrc, v.src);
        for (const s of v.querySelectorAll('source[src]')) urls.push(s.getAttribute('src'));
      }
      for (const im of box.querySelectorAll('img[src]')) urls.push(im.getAttribute('src'), im.src);
      if (urls.some((u) => /ext_tw_video|amplify_video/i.test(String(u || '')))) return false;
      if (urls.some((u) => /tweet_video_thumb|tweet_video/i.test(String(u || '')))) return true;
      const labels = [box.getAttribute && box.getAttribute('aria-label')]; for (const el of box.querySelectorAll('[aria-label]')) labels.push(el.getAttribute('aria-label'));
      if (labels.some((l) => /\bgif\b/i.test(String(l || '')))) return true;
      for (const el of box.querySelectorAll('span, div')) if (el.childElementCount === 0 && /^gif$/i.test(String(el.textContent || '').trim())) return true;
    } catch (e) { /* ignore */ }
    return false;
  }
  const ownGridMedia = (art) => ownMediaBoxes(art).filter((b) => isPhotoBox(b) || isGifBox(b));
  function origImage(u) {
    if (!u) return u; const url = String(u);
    if (!/^https:\/\/(pbs|video)\.twimg\.com\//i.test(url)) return url;
    return /[?&]name=[^&]*/.test(url) ? url.replace(/([?&])name=[^&]*/, '$1name=orig') : url + (url.indexOf('?') >= 0 ? '&' : '?') + 'name=orig';
  }
  const isM3u8Url = (u) => /\.m3u8(?:[?#]|$)/i.test(String(u || ''));
  function extFromUrl(u, kind) {
    const s = String(u || ''); if (isM3u8Url(s) || /[?&]format=m3u8/i.test(s)) return 'm3u8';
    const m = s.match(/[?&]format=(\w+)/) || s.match(/\.(jpg|jpeg|png|webp|gif)(?:[?#]|$)/i);
    return m ? m[1].toLowerCase() : (kind === 'video' ? 'mp4' : 'jpg');
  }
  function videoSrc(v) {
    try {
      const u = v.currentSrc || v.src || '', s = v.querySelector('source[src]');
      if (u && u.indexOf('blob:') !== 0) return u; return s && s.src && s.src.indexOf('blob:') !== 0 ? s.src : null;
    } catch (e) { return null; }
  }
  const posterFor = (box) => attempt(() => {
    if (!box) return '';
    const vids = []; if (box.matches && box.matches('video')) vids.push(box);
    if (box.querySelectorAll) for (const v of box.querySelectorAll('video[poster]')) vids.push(v);
    for (const v of vids) { const p = v && v.getAttribute && v.getAttribute('poster'); if (p) return origImage(p); }
    if (box.querySelectorAll) for (const d of box.querySelectorAll('div[style*="background-image"]')) {
      const m = String(d.getAttribute('style') || '').match(/background-image\s*:\s*url\((['"]?)(.*?)\1\)/i);
      if (m && m[2]) return origImage(m[2]);
    }
    const imgs = []; if (box.matches && box.matches('img')) imgs.push(box);
    if (box.querySelectorAll) for (const im of box.querySelectorAll('img[src]')) imgs.push(im);
    let fallback = '';
    for (const im of imgs) {
      const u = im && (im.getAttribute('src') || im.src); if (!u) continue;
      if (/pbs\.twimg\.com/i.test(u)) return origImage(u);
      if (!fallback) fallback = u;
    }
    return fallback ? origImage(fallback) : '';
  }, '');
  function boxUrl(box) {
    try {
      if (isPhotoBox(box)) {
        const img = (box.matches && box.matches('img')) ? box : (box.querySelector && box.querySelector('img'));
        if (img && img.src) return { kind: 'image', url: origImage(img.src) };
      }
      const v = (box.matches && box.matches('video')) ? box : box.querySelector('video');
      const u = v ? videoSrc(v) : null;
      if (u) return { kind: isM3u8Url(u) ? 'hls' : 'video', url: u };
    } catch (e) { /* ignore */ }
    return null;
  }
  function tweetMeta(article) {
    let id = '', user = '';
    try {
      const root = article || document;
      const hrefOf = (n) => (n && (n.getAttribute('href') || n.href || '')) || '';
      const inBad = (n) => !!(n && n.closest && n.closest('[data-testid="quoteTweet"], [data-testid="card.wrapper"], [data-testid="tweetText"], [id$="-text"]'))
        || !!(root && root !== document && inQuotedOrCard(n, root));
      const parseLink = (link) => {
        if (!link) return false; const href = hrefOf(link);
        const full = href.match(/\/([A-Za-z0-9_]+)\/status\/(\d+)/);
        if (full) { user = full[1]; id = full[2]; return true; }
        const only = href.match(/\/status\/(\d+)/); if (only) { id = only[1]; return true; }
        return false;
      };
      // ① 推文内非引用 <time> 或 [id$="-time"] 的祖先状态链接
      if (root.querySelectorAll) {
        for (const te of root.querySelectorAll('time, [id$="-time"]')) {
          const link = te.closest && te.closest('a[href*="/status/"]');
          if (!link || inBad(link)) continue;
          if (link.closest && link.closest('div[role="link"]') && link.closest('div[role="link"]') !== root && link.closest('div[role="link"]').querySelector && link.closest('div[role="link"]').querySelector('[data-testid="tweetText"], [data-testid="User-Name"], [id$="-text"], [id$="-author"]')) continue;
          if (parseLink(link)) break;
        }
      }
      // ② 最外层 User-Name / XDS [id$="-author"] 内的非引用状态链接
      if (!id && root.querySelectorAll) {
        let un = null;
        for (const n of root.querySelectorAll('[data-testid="User-Name"], [id$="-author"]')) {
          if (inBad(n)) continue;
          if (n.parentElement && n.parentElement.closest && n.parentElement.closest('[data-testid="User-Name"], [id$="-author"]')) continue;
          un = n; break;
        }
        if (un) {
          let link = null;
          for (const a of un.querySelectorAll('a[href*="/status/"]')) { if (!inBad(a)) { link = a; break; } }
          if (link) parseLink(link);
          if (!user) {
            const uh = un.querySelector('a[href^="/"]');
            if (uh) { const h = hrefOf(uh), um = h.match(/^\/([A-Za-z0-9_]+)(?:\/status\/|\/?$)/); user = um ? um[1] : h.replace(/\//g, '').split('?')[0]; }
          }
        }
      }
      // ③ 其它排除引用 / 卡片 / 正文的状态链接
      if (!id) {
        if (root.matches && root.matches('a[href*="/status/"]') && !inBad(root)) parseLink(root);
        if (!id && root.querySelectorAll) {
          for (const a of root.querySelectorAll('a[href*="/status/"]')) {
            if (inBad(a)) continue;
            if (a.closest && a.closest('div[role="link"]') && a.closest('div[role="link"]').querySelector && a.closest('div[role="link"]').querySelector('[data-testid="tweetText"], [data-testid="User-Name"], [id$="-text"], [id$="-author"]')) continue;
            if (root !== document && a.closest && a.closest('article') && a.closest('article') !== root && !(root.matches && root.matches('div[role="article"]'))) continue;
            if (parseLink(a)) break;
          }
        }
        if (!id && !user && root.closest) { const p = root.closest('a[href*="/status/"]'); if (p && !inBad(p)) parseLink(p); }
      }
      // 详情页主焦点才回退 location.pathname，绝不套给评论区回复 article
      if (!id) {
        const pm = String((typeof location !== 'undefined' && location.pathname) || '').match(/\/status\/(\d+)/);
        if (pm) {
          const rootIsDoc = root === document;
          const noLinks = !root.querySelector || !root.querySelector('a[href*="/status/"]');
          const pc = queryPrimaryColumns()[0] || null;
          const first = pc && (queryTweets(pc)[0] || pc.querySelector('article[data-testid="tweet"], article'));
          const isFocus = !rootIsDoc && !!article && noLinks && (!first || first === article);
          if (rootIsDoc || isFocus) id = pm[1];
        }
      }
    } catch (e) { /* ignore */ }
    return { user: user || 'author', id: id || 'tweet' };
  }
  function extractMedia(article, ctx) {
    const out = [], seen = new Set(), push = (kind, url) => { if (url && !seen.has(url)) { seen.add(url); out.push({ kind, url }); } };
    try {
      for (const box of ownPhotos(article)) { const img = box.querySelector('img'); if (img && img.src) push('image', origImage(img.src)); }
      const videoBoxes = [];
      for (const box of ownMediaBoxes(article)) {
        const v = (box.matches && box.matches('video')) ? box : box.querySelector('video'); if (!v) continue;
        videoBoxes.push(box); const u = videoSrc(v);
        if (u && !isM3u8Url(u)) push('video', u);
      }
      if (settings.videoDownload && videoBoxes.length) {
        const meta = tweetMeta(article);
        for (const box of videoBoxes) {
          const v = (box.matches && box.matches('video')) ? box : box.querySelector('video'), u = v ? videoSrc(v) : null;
          if (u && !isM3u8Url(u)) continue;
          const cv = resolveMediaForBox(meta, box, article, ctx); if (cv && cv.kind === 'mp4') push('video', cv.url);
        }
      }
    } catch (e) { /* ignore */ }
    return out;
  }
  function pickBestVariant(variants) {
    if (!Array.isArray(variants) || !variants.length) return null; let mp4 = null, hls = null;
    for (const v of variants) {
      if (!v || !v.url) continue; const url = String(v.url), ct = String(v.content_type || '').toLowerCase();
      const isM3u8 = /mpegurl|m3u8/i.test(ct) || /\.m3u8($|\?)/i.test(url), isMp4 = /mp4/i.test(ct) || /\.mp4($|\?)/i.test(url);
      if (isMp4 && !isM3u8) { const br = typeof v.bitrate === 'number' ? v.bitrate : (parseInt(v.bitrate, 10) || 0); if (!mp4 || br > mp4.bitrate) mp4 = { kind: 'mp4', url, bitrate: br }; }
      else if (isM3u8 && !hls) hls = { kind: 'hls', url, bitrate: 0 };
    }
    return mp4 || hls;
  }
  // 严格白名单：HLS 分片 / 音视频直链只允许 https://video.twimg.com/
  function safeTwUrl(raw, base) {
    try {
      const s = String(raw == null ? '' : raw).trim(); if (!s) return '';
      const u = new URL(s, base || 'https://video.twimg.com/');
      if (u.protocol !== 'https:') return '';
      if (u.hostname !== 'video.twimg.com') return '';
      if (u.port && u.port !== '443') return '';
      if (u.username || u.password) return '';
      return u.href;
    } catch (e) { return ''; }
  }
  function twMediaId(u) {
    const m = String(u || '').match(/\/(?:ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb|ext_tw_video|amplify_video|tweet_video)\/([A-Za-z0-9_]+)/);
    return m ? m[1] : '';
  }
  const mediaNumFromUrl = (u) => twMediaId(u);
  const isDigits = (s) => {
    if (typeof s !== 'string' || !s.length) return false;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c < 48 || c > 57) return false; }
    return true;
  };
  function pickBestFromList(list) {
    let mp4 = null, hls = null;
    for (const v of list) {
      if (!v) continue;
      if (v.kind === 'mp4' && (!mp4 || v.bitrate > mp4.bitrate)) mp4 = v; else if (v.kind === 'hls' && !hls) hls = v;
    }
    return mp4 || hls || null;
  }
  // ===== 按需视频取链（零常驻：无网络钩子 / 无性能观察器 / 无跨点击缓存） =====
  const PERF_NOISE_RE = /\.(?:m4s|ts|vtt|jpg|jpeg|png|webp|gif)(?:[?#]|$)/i;
  const FIBER_SKIP_KEYS = new Set(['return', 'stateNode', '_owner', 'alternate', 'ref',
    'updateQueue', 'dependencies', 'queue', 'type', 'elementType', 'child', 'sibling',
    'selfBaseDuration', 'actualDuration']);
  function bestTwVariant(variants) {
    if (!Array.isArray(variants) || !variants.length) return null;
    const okList = [];
    for (const v of variants) {
      if (!v || !v.url) continue;
      const u = safeTwUrl(v.url); if (!u) continue; // 白名单 video.twimg.com/https/443
      okList.push({ url: u, content_type: v.content_type, bitrate: v.bitrate });
    }
    return pickBestVariant(okList);
  }
  function ownVideoBoxes(article) {
    const out = [];
    for (const b of (article ? ownMediaBoxes(article) : [])) {
      if ((b.matches && b.matches('video')) || (b.querySelector && b.querySelector('video'))) out.push(b);
    }
    return out;
  }
  // 只读快照：点击下载那一刻现查浏览器自带的 performance resource 条目，不建常驻表
  function scanPerfResources() {
    const out = [];
    let entries = [];
    try {
      if (typeof performance === 'undefined' || !isFn(performance.getEntriesByType)) return out;
      entries = performance.getEntriesByType('resource') || [];
    } catch (e) { return out; }
    for (let i = entries.length - 1; i >= 0; i--) { // 倒序：最新在前
      const e = entries[i];
      const u = safeTwUrl(e && (e.name || e.url));
      if (!u || PERF_NOISE_RE.test(u)) continue;
      const kind = (isM3u8Url(u) || /[?&]format=m3u8/i.test(u)) ? 'hls'
        : ((/\.mp4(?:[?#]|$)/i.test(u) || /[?&]format=mp4/i.test(u)) ? 'mp4' : '');
      if (!kind) continue;
      out.push({ url: u, kind, mediaId: twMediaId(u) });
    }
    return out;
  }
  function pickFromCandidates(list) {
    let mp4 = null, hls = null;
    for (const x of list) {
      if (x.kind === 'mp4' && !mp4) mp4 = x;
      else if (x.kind === 'hls' && !hls) hls = x;
    }
    const p = mp4 || hls;
    return p ? { kind: p.kind, url: p.url, bitrate: 0, mediaId: p.mediaId } : null;
  }
  function snapshotPerfMedia(wantMediaId, singleVideo, ctx) {
    const all = ctx && ctx.perfList ? ctx.perfList : scanPerfResources();
    if (ctx && !ctx.perfList) ctx.perfList = all; // 同一击内多视频框共用一次扫描
    if (!all.length) return null;
    if (wantMediaId) {
      const hit = all.filter((x) => x.mediaId === wantMediaId);
      return hit.length ? pickFromCandidates(hit) : null; // 有明确 mediaId 却不匹配：绝不跨视频兜底
    }
    if (!singleVideo) return null; // 多视频且无 mediaId：不猜
    const urls = new Set(all.map((x) => x.url));
    if (urls.size === 1) return pickFromCandidates(all);
    const ids = new Set(all.map((x) => x.mediaId).filter(Boolean));
    if (ids.size === 1) { // 同一 mediaId 的多码率/多协议，视为唯一视频
      const only = ids.values().next().value;
      return pickFromCandidates(all.filter((x) => x.mediaId === only));
    }
    return null;
  }
  function boxMediaId(box) {
    try {
      if (!box) return ''; const urls = [];
      const add = (u) => { if (u) urls.push(String(u)); };
      if (box.matches && box.matches('video')) { add(box.getAttribute('poster')); add(box.getAttribute('src')); add(box.currentSrc); }
      if (box.querySelectorAll) {
        for (const v of box.querySelectorAll('video')) {
          add(v.getAttribute('poster')); add(v.getAttribute('src')); add(v.currentSrc);
          for (const s of v.querySelectorAll('source[src]')) add(s.getAttribute('src'));
        }
        for (const im of box.querySelectorAll('img[src]')) add(im.getAttribute('src'));
        for (const d of box.querySelectorAll('div[style*="background-image"]')) {
          const m = String(d.getAttribute('style') || '').match(/url\((['"]?)(.*?)\1\)/i); if (m) add(m[2]);
        }
      }
      for (const u of urls) { const id = twMediaId(u); if (id) return id; }
    } catch (e) { /* ignore */ }
    return '';
  }
  // 按需 React Fiber 深挖：box / video / videoPlayer / videoComponent → 祖先链至 article
  // 只返回与 want(mediaId) 严格匹配的候选；无 mediaId 时仅单视频接受唯一候选
  function fiberVideoFallback(box, article, poster) {
    if (!settings.videoDownload || settings.paused) return null;
    if (!box && !article) return null;
    try {
      const want = box ? (boxMediaId(box) || mediaNumFromUrl(poster)) : mediaNumFromUrl(poster);
      const singleVideo = article ? ownVideoBoxes(article).length <= 1 : true;
      // 1) 收集挂 __reactFiber$ / __reactProps$ 的 DOM 根（去重）
      const roots = [];
      const seenDom = typeof WeakSet === 'function' ? new WeakSet() : new Set();
      const addDom = (el, scope) => {
        if (!el || el.nodeType !== 1 || seenDom.has(el)) return;
        seenDom.add(el);
        let keys = []; try { keys = Object.keys(el); } catch (e) { return; }
        for (const k of keys) {
          if (k.indexOf('__reactFiber$') === 0) roots.push({ node: el[k], fiber: true, scope });
          else if (k.indexOf('__reactProps$') === 0) roots.push({ node: el[k], fiber: false, scope });
        }
      };
      addDom(box, 0);
      if (box && box.querySelectorAll) {
        for (const v of box.querySelectorAll('video')) addDom(v, 0);
        for (const n of box.querySelectorAll('[data-testid="videoPlayer"], [data-testid="videoComponent"]')) addDom(n, 0);
      }
      if (article) {
        addDom(article, 1);
        if (article.querySelectorAll) {
          for (const n of article.querySelectorAll('[data-testid="videoPlayer"], [data-testid="videoComponent"]')) {
            if (!inQuotedOrCard(n, article)) addDom(n, 1); // 不采引用推文/外链卡片
          }
          for (const te of article.querySelectorAll('time')) {
            if (!inQuotedOrCard(te, article)) addDom(te.closest && te.closest('a[href*="/status/"]'), 1);
          }
        }
      }
      let anc = box && box.nodeType === 1 ? box : null;
      for (let i = 0; anc && i < 16; i++) { // 祖先链爬到 article（含）为止，封顶 16 层
        anc = anc.parentElement; if (!anc) break;
        addDom(anc, 0);
        if (anc === article) break;
      }
      if (!roots.length) return null;
      // 2) 迭代 DFS：总步数 3000 + WeakSet 防环 + return 链 16 + 值对象深度 12 + 数组/键 200 上限
      const seen = typeof WeakSet === 'function' ? new WeakSet() : new Set();
      const stack = [];
      for (const r of roots) stack.push({ node: r.node, fiber: r.fiber, scope: r.scope, depth: 0, ret: 0, id: '' });
      let steps = 0, best = null, bestScope = 9, loose = null, looseConflict = false;
      const offer = (pick, mediaId, scope) => {
        if (!pick || !pick.url) return;
        if (want) { if (mediaId !== want) return; }          // 有 mediaId：严格等值，引用推文天然被挡
        else if (!singleVideo) return;                        // 无 mediaId 且多视频：不猜
        else if (!mediaId) {                                  // 单视频 + 候选无 mediaId：只当唯一候选
          if (!loose) loose = pick; else if (loose.url !== pick.url) looseConflict = true;
          return;
        }
        const better = !best
          || (pick.kind === 'mp4' && best.kind !== 'mp4')
          || (pick.kind === best.kind && (pick.bitrate || 0) > (best.bitrate || 0))
          || (pick.kind === best.kind && (pick.bitrate || 0) === (best.bitrate || 0) && scope < bestScope);
        if (better) { best = pick; bestScope = scope; }
      };
      while (stack.length && steps < 3000) {
        const it = stack.pop(); steps++;
        const node = it.node;
        if (!node || (typeof node !== 'object' && typeof node !== 'function')) continue;
        if (seen.has(node)) continue; seen.add(node);
        if (typeof Node !== 'undefined' && node instanceof Node) continue;
        if (node.nodeType) continue; // 跳过真实 DOM 节点
        let id = it.id;
        if (typeof node.rest_id === 'string' && isDigits(node.rest_id)) id = node.rest_id;
        if (node.legacy && typeof node.legacy.id_str === 'string' && isDigits(node.legacy.id_str)) id = node.legacy.id_str;
        // 2a) video_info.variants / videoInfo.variants / 直接 variants（覆盖旧版 mediaEntity 与 Relay/XDS 对象）
        const vlist = node.video_info && node.video_info.variants ? node.video_info.variants
          : (node.videoInfo && node.videoInfo.variants ? node.videoInfo.variants
            : (Array.isArray(node.variants) ? node.variants : null));
        if (vlist) {
          const pick = bestTwVariant(vlist);
          if (pick) {
            const mediaId = twMediaId(node.media_url_https) || twMediaId(node.posterUrl) || twMediaId(pick.url)
              || (isDigits(node.id_str) ? node.id_str : '');
            offer({ kind: pick.kind, url: pick.url, bitrate: pick.bitrate || 0, mediaId }, mediaId, it.scope);
          }
        }
        // 2a-bis) Relay / XDS 直链字段（playbackUrl / streamUrl / hlsUrl / videoUrl / mp4Url），严格过 safeTwUrl 白名单与 mediaId 过滤
        for (const uk of ['playbackUrl', 'streamUrl', 'hlsUrl', 'videoUrl', 'mp4Url']) {
          const rawU = node[uk];
          if (typeof rawU !== 'string' || !rawU || rawU.indexOf('video.twimg.com') < 0) continue;
          const su = safeTwUrl(rawU); if (!su || PERF_NOISE_RE.test(su)) continue;
          const kind = (isM3u8Url(su) || /[?&]format=m3u8/i.test(su)) ? 'hls'
            : ((/\.mp4(?:[?#]|$)/i.test(su) || /[?&]format=mp4/i.test(su)) ? 'mp4' : '');
          if (!kind) continue;
          const mediaId = twMediaId(node.media_url_https) || twMediaId(node.posterUrl) || twMediaId(su)
            || (isDigits(node.id_str) ? node.id_str : '') || (isDigits(node.rest_id) ? node.rest_id : '');
          const br = typeof node.bitrate === 'number' ? node.bitrate : 0;
          offer({ kind, url: su, bitrate: br, mediaId }, mediaId, it.scope);
        }
        if (it.fiber) {
          if (node.memoizedProps) stack.push({ node: node.memoizedProps, fiber: false, scope: it.scope, depth: it.depth, ret: 0, id });
          if (node.pendingProps && node.pendingProps !== node.memoizedProps) stack.push({ node: node.pendingProps, fiber: false, scope: it.scope, depth: it.depth, ret: 0, id });
          if (node.memoizedState) stack.push({ node: node.memoizedState, fiber: false, scope: it.scope, depth: it.depth, ret: 0, id });
          if (node.return && it.ret < 16) stack.push({ node: node.return, fiber: true, scope: it.scope, depth: it.depth, ret: it.ret + 1, id });
          continue;
        }
        if (it.depth >= 12) continue;
        if (Array.isArray(node)) {
          for (let i = node.length - 1, n = 0; i >= 0 && n < 200; i--, n++) stack.push({ node: node[i], fiber: false, scope: it.scope, depth: it.depth + 1, ret: 0, id });
          continue;
        }
        let keys = []; try { keys = Object.keys(node); } catch (e) { continue; }
        for (let i = keys.length - 1, n = 0; i >= 0 && n < 200; i--, n++) {
          const k = keys[i]; if (FIBER_SKIP_KEYS.has(k)) continue;
          const val = node[k]; if (!val || (typeof val !== 'object' && typeof val !== 'function')) continue;
          stack.push({ node: val, fiber: false, scope: it.scope, depth: it.depth + 1, ret: 0, id });
        }
        // 2b) card.legacy.binding_values 的 unified_card 字符串 JSON（预筛 video_info / video.twimg.com）
        if (typeof node.string_value === 'string') {
          const str = node.string_value;
          if (str.length < 200000 && (str.indexOf('video_info') >= 0 || str.indexOf('video.twimg.com') >= 0) && (str.charAt(0) === '{' || str.charAt(0) === '[')) {
            try { stack.push({ node: JSON.parse(str), fiber: false, scope: it.scope, depth: it.depth + 1, ret: 0, id }); } catch (e) { /* ignore */ }
          }
        }
      }
      if (best) return best;
      if (!want && singleVideo && loose && !looseConflict) return loose;
      return null;
    } catch (e) { return null; }
  }
  function resolveMediaForBox(meta, box, article, ctx) {
    try {
      if (!settings.videoDownload || settings.paused) return null;
      if (!box && !article) return null;
      if (ctx && ctx.memo && box && ctx.memo.has(box)) return ctx.memo.get(box);
      const poster = box ? posterFor(box) : '';
      const want = box ? (boxMediaId(box) || mediaNumFromUrl(poster)) : mediaNumFromUrl(poster);
      const singleVideo = article ? ownVideoBoxes(article).length <= 1 : true;
      const out = (c) => { if (ctx && ctx.memo && box) ctx.memo.set(box, c); return c; };
      // ① box 内 <video> 直链：非 HLS 且白名单通过 → 直接命中，点击零扫描
      const info = box ? boxUrl(box) : null;
      const direct = info && info.kind !== 'image' ? safeMediaUrl(info.url) : '';
      if (direct && !isM3u8Url(direct)) return out({ kind: 'mp4', url: direct, bitrate: 0, mediaId: want });
      const cands = [];
      const push = (c) => { if (c && c.url) cands.push(c); };
      if (direct && isM3u8Url(direct)) push({ kind: 'hls', url: direct, bitrate: 0, mediaId: want });
      // ② 按需 Fiber 深挖（仅本次点击）
      const fb = fiberVideoFallback(box, article, poster);
      if (fb) push(fb);
      // ③ 按需 performance 快照（仅本次点击）
      const perf = snapshotPerfMedia(want, singleVideo, ctx);
      if (perf) push(perf);
      return out(pickBestFromList(cands));
    } catch (e) { return null; }
  }
  const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '');
  const fitPrefix = (raw) => (raw ? safeName(raw) + '_' : '');
  function buildName(meta, idx, ext, prefix) {
    const raw = prefix == null ? settings.filenamePrefix : prefix;
    return `${fitPrefix(raw)}${safeName(meta.user)}_${safeName(meta.id)}_${idx}.${ext}`;
  }
  function clickAnchor(url, name, isObjUrl) {
    try {
      const a = document.createElement('a'); a.href = url; a.download = name;
      if (!isObjUrl) { a.rel = 'noopener'; a.target = '_blank'; }
      (document.body || document.documentElement).appendChild(a); a.click();
      setTimeout(() => { try { a.remove(); } catch (e) { /* ignore */ } if (isObjUrl) { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } } }, isObjUrl ? 4000 : 1000);
    } catch (e) { /* ignore */ }
  }
  const anchorDownload = (url, name) => clickAnchor(url, name, false);
  function safeMediaUrl(raw) {
    try {
      const u = new URL(String(raw || ''), 'https://x.com');
      if (u.protocol !== 'https:') return '';
      if (u.hostname !== 'pbs.twimg.com' && u.hostname !== 'video.twimg.com') return '';
      if (u.port && u.port !== '443') return '';
      if (u.username || u.password) return '';
      return u.href;
    } catch (e) { return ''; }
  }
  function triggerDownload(url, name, onState) {
    const report = isFn(onState) ? onState : () => {};
    const safe = safeMediaUrl(url);
    const level3 = (reason) => {
      report('fail');
      attempt(() => showUrlFallback(url, reason || '下载失败'));
      attempt(() => toast('下载失败：' + (reason || '未知原因') + '，已弹出直链复制框'));
    };
    const level2 = (prevReason) => {
      if (typeof GM_xmlhttpRequest !== 'function' || !safe) { level3(prevReason || (!safe ? '非白名单媒体地址' : 'GM_xmlhttpRequest 不可用')); return; }
      let done = false;
      const fail2 = (reason) => { if (done) return; done = true; level3(reason); };
      try {
        report('busy');
        GM_xmlhttpRequest({
          method: 'GET', url: safe, responseType: 'blob', timeout: 180000,
          onload: (res) => {
            if (done) return;
            try {
              const status = res && res.status, blob = res && res.response;
              if (status && status >= 200 && status < 300 && blob && blob.size > 0) {
                done = true; const obj = URL.createObjectURL(blob); clickAnchor(obj, name, true); report('done');
              } else fail2('HTTP ' + ((res && res.status) || 0));
            } catch (e) { fail2('保存失败：' + e); }
          },
          onerror: () => fail2('网络错误'), ontimeout: () => fail2('请求超时'), onabort: () => fail2('请求被取消'),
        });
      } catch (e) { fail2('请求异常：' + e); }
    };
    if (typeof GM_download === 'function') {
      let failed = false;
      const fail = (reason) => { if (failed) return; failed = true; level2(reason && reason.error ? String(reason.error) : (typeof reason === 'string' ? reason : 'GM_download 失败')); };
      try {
        report('busy');
        GM_download({ url, name, saveAs: false, onload: () => report('done'), onerror: fail, ontimeout: fail, onabort: fail });
        return;
      } catch (e) { fail('GM_download 异常：' + e); return; }
    }
    if (typeof GM_xmlhttpRequest !== 'function') { anchorDownload(url, name); return; }
    level2('');
  }
  // ===== 纯 JS HLS .m3u8 解析与 4 并发分片下载器 =====
  function hlsAttrs(s) {
    const out = {}, re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g; let m;
    while ((m = re.exec(String(s || '')))) { let v = m[2]; if (v.charAt(0) === '"') v = v.slice(1, -1); out[m[1]] = v; }
    return out;
  }
  function parseM3u8(text, baseUrl) {
    const out = { isMaster: false, variants: [], media: [], audioSeparate: false, audioUri: '', map: '', key: null, encrypted: false, segments: [], targetDuration: 0 };
    const lines = String(text || '').replace(/^\ufeff/, '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    let pending = null;
    for (const line of lines) {
      if (line.charAt(0) !== '#') {
        const u = safeTwUrl(line, baseUrl || 'https://video.twimg.com/');
        if (pending) { if (u) out.variants.push({ url: u, bandwidth: pending.BANDWIDTH || pending.bandwidth || '', resolution: pending.RESOLUTION || pending.resolution || '', codecs: pending.CODECS || pending.codecs || '', attrs: pending }); pending = null; }
        else if (u) out.segments.push(u);
        continue;
      }
      if (line.indexOf('#EXT-X-STREAM-INF:') === 0) { out.isMaster = true; pending = hlsAttrs(line.slice(line.indexOf(':') + 1)); continue; }
      if (line.indexOf('#EXT-X-MEDIA:') === 0) {
        const a = hlsAttrs(line.slice(line.indexOf(':') + 1)); out.media.push(a);
        if (String(a.TYPE || '').toUpperCase() === 'AUDIO' && a.URI) { out.audioSeparate = true; const au = safeTwUrl(a.URI, baseUrl); if (au) out.audioUri = au; }
        continue;
      }
      if (line.indexOf('#EXT-X-MAP:') === 0) { const a = hlsAttrs(line.slice(line.indexOf(':') + 1)); const mu = safeTwUrl(a.URI, baseUrl); if (mu) out.map = mu; continue; }
      if (line.indexOf('#EXT-X-KEY:') === 0) { const a = hlsAttrs(line.slice(line.indexOf(':') + 1)); const meth = String(a.METHOD || '').toUpperCase(); if (meth && meth !== 'NONE') out.encrypted = true; out.key = a; continue; }
      if (line.indexOf('#EXT-X-TARGETDURATION:') === 0) { out.targetDuration = parseFloat(line.slice(line.indexOf(':') + 1)) || 0; continue; }
    }
    return out;
  }
  function pickMasterVariant(m) {
    const list = m && Array.isArray(m.variants) ? m.variants : [];
    let best = null, bestBw = -1, bestArea = -1;
    for (const v of list) {
      const bw = parseInt(v.bandwidth || (v.attrs && v.attrs.BANDWIDTH), 10) || 0;
      const res = String(v.resolution || (v.attrs && v.attrs.RESOLUTION) || ''), rm = res.match(/^(\d+)x(\d+)$/);
      const area = rm ? (parseInt(rm[1], 10) || 0) * (parseInt(rm[2], 10) || 0) : 0;
      if (bw > bestBw || (bw === bestBw && area > bestArea)) { bestBw = bw; bestArea = area; best = v; }
    }
    return best;
  }
  function mapPool(items, limit, worker) {
    return new Promise((resolve, reject) => {
      const arr = Array.from(items || []); if (!arr.length) { resolve([]); return; }
      const results = new Array(arr.length); let next = 0, active = 0, settled = false;
      const launch = () => {
        if (settled) return;
        if (next >= arr.length && active === 0) { settled = true; resolve(results); return; }
        while (active < Math.max(1, limit || 1) && next < arr.length) {
          const i = next++; active++;
          Promise.resolve().then(() => worker(arr[i], i)).then((res) => { results[i] = res; active--; if (!settled) launch(); },
            (err) => { if (settled) return; settled = true; reject(err); });
        }
      };
      launch();
    });
  }
  function hlsGetText(url) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest !== 'function') { reject(new Error('GM_xmlhttpRequest 不可用')); return; }
      const safe = safeTwUrl(url); if (!safe) { reject(new Error('非白名单 m3u8 地址')); return; }
      let done = false;
      const bad = (msg) => { if (!done) { done = true; reject(new Error(msg)); } };
      try {
        GM_xmlhttpRequest({ method: 'GET', url: safe, responseType: 'text', timeout: 30000,
          onload: (res) => {
            if (done) return; const st = res && res.status;
            const txt = res && typeof res.responseText === 'string' ? res.responseText : (res && typeof res.response === 'string' ? res.response : null);
            if (st && st >= 200 && st < 300 && typeof txt === 'string') { done = true; resolve(txt); } else bad('HTTP ' + ((res && res.status) || 0));
          },
          onerror: () => bad('网络错误'), ontimeout: () => bad('超时'), onabort: () => bad('已取消') });
      } catch (e) { bad('请求异常：' + e); }
    });
  }
  function hlsGetBuffer(url, active) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest !== 'function') { reject(new Error('GM_xmlhttpRequest 不可用')); return; }
      const safe = safeTwUrl(url); if (!safe) { reject(new Error('非白名单分片地址')); return; }
      let done = false, req = null;
      const finish = (fn, v) => { if (done) return; done = true; if (active && req) active.delete(req); fn(v); };
      const bad = (msg) => finish(reject, new Error(msg));
      try {
        req = GM_xmlhttpRequest({ method: 'GET', url: safe, responseType: 'arraybuffer', timeout: 180000,
          onload: (res) => { const st = res && res.status; if (st && st >= 200 && st < 300 && res.response) finish(resolve, res.response); else bad('HTTP ' + ((res && res.status) || 0)); },
          onerror: () => bad('网络错误'), ontimeout: () => bad('超时'), onabort: () => bad('已取消') });
        if (active && req) active.add(req);
      } catch (e) { bad('请求异常：' + e); }
    });
  }
  async function downloadHlsInternal(url, st, onProgress, videoOnly) {
    const safe = safeTwUrl(url);
    if (!safe) { const e = new Error('非白名单 m3u8 地址'); e.code = 'BAD_URL'; throw e; }
    const text = await hlsGetText(safe);
    const m = parseM3u8(text, safe);
    if (m.isMaster || m.variants.length) {
      const v = pickMasterVariant(m);
      if (!videoOnly && m.audioSeparate) {
        const e = new Error('HLS 为音画分离流（独立音频轨），不静默产出无声视频'); e.code = 'AUDIO_SEPARATE'; e.masterUrl = safe; e.variant = v; throw e;
      }
      if (!v) { const e = new Error('master m3u8 无可用清晰度'); e.code = 'NO_VARIANT'; throw e; }
      return downloadHlsInternal(v.url, st, onProgress, videoOnly);
    }
    if (!videoOnly && m.audioSeparate) {
      const e = new Error('HLS 为音画分离流（独立音频轨），不静默产出无声视频'); e.code = 'AUDIO_SEPARATE'; e.masterUrl = safe; throw e;
    }
    if (m.encrypted) { const e = new Error('HLS 已加密'); e.code = 'ENCRYPTED'; e.masterUrl = safe; throw e; }
    if (!m.segments.length) { const e = new Error('m3u8 无分片'); e.code = 'NO_SEGS'; throw e; }
    const jobs = m.map ? [m.map].concat(m.segments) : m.segments.slice();
    const total = jobs.length, active = new Set(); let done = 0;
    const abortAll = () => { for (const r of active) if (r && isFn(r.abort)) attempt(() => r.abort()); active.clear(); };
    const fetchOne = (u) => hlsGetBuffer(u, active).then((buf) => {
      done++; try { if (isFn(onProgress)) onProgress(done, total); } catch (e) { /* ignore */ }
      return buf;
    }, (err) => { abortAll(); throw err; });
    let parts;
    try { parts = await mapPool(jobs, 4, fetchOne); }
    catch (err) { abortAll(); throw err; }
    const blob = new Blob(parts, { type: m.map ? 'video/mp4' : 'video/mp2t' });
    const obj = URL.createObjectURL(blob);
    const meta = st && st.meta ? st.meta : { user: 'video', id: 'hls' };
    const idx = st && st.idx ? st.idx : 1;
    clickAnchor(obj, buildName(meta, idx, m.map ? 'mp4' : 'ts'), true);
    if (st && isFn(st.onState)) attempt(() => st.onState('done'));
    return blob;
  }
  function downloadHlsMuxed(url, st, onProgress) { return downloadHlsInternal(url, st, onProgress, false); }
  function downloadHlsVideoOnly(url, st, onProgress) { return downloadHlsInternal(url, st, onProgress, true); }
  function setBtnState(btn, state) {
    if (!btn) return;
    if (btn.__xuiStateTimer) { clearTimeout(btn.__xuiStateTimer); btn.__xuiStateTimer = 0; }
    if (!state) { btn.removeAttribute('data-state'); return; }
    btn.setAttribute('data-state', state);
    btn.__xuiStateTimer = setTimeout(() => { btn.removeAttribute('data-state'); btn.__xuiStateTimer = 0; }, state === 'busy' ? 8000 : 1200);
  }
  const FLOAT_HIDE_MS = 300, FLOAT_BTN_W = 36; let activeBox = null, activeCtx = null, floatHideTimer = 0;
  function cancelFloatHide() { if (floatHideTimer) { clearTimeout(floatHideTimer); floatHideTimer = 0; } }
  function hideFloatDl() {
    cancelFloatHide(); const had = !!(activeBox || activeCtx); activeBox = null; activeCtx = null;
    const btn = el.floatDl; if (!btn) return;
    // 同步清理三态残留与定时器，避免隐藏后状态/计时器泄漏
    if (btn.getAttribute('data-state') || btn.__xuiStateTimer) setBtnState(btn, ''); if (btn.hidden && !had) return;
    try { btn.hidden = true; } catch (e) { /* ignore */ }
  }
  function scheduleFloatHide() {
    cancelFloatHide(); floatHideTimer = setTimeout(() => { floatHideTimer = 0; hideFloatDl(); }, FLOAT_HIDE_MS);
  }
  function isFloatEvent(e) {
    try {
      const t = e && e.target; if (t && (t === el.floatDl || t.id === 'xui-host')) return true;
      if (t && hostEl && hostEl.contains && hostEl.contains(t)) {
        const path = e.composedPath ? e.composedPath() : null;
        return !!(path && el.floatDl && path.indexOf(el.floatDl) >= 0);
      }
      return false;
    } catch (err) { return false; }
  }
  function outerMediaBox(box, root) {
    let cur = box, outer = cur.parentElement && cur.parentElement.closest ? cur.parentElement.closest(MEDIA_SEL) : null;
    while (outer && root && root.contains(outer)) { cur = outer; outer = cur.parentElement && cur.parentElement.closest ? cur.parentElement.closest(MEDIA_SEL) : null; }
    return cur;
  }
  function mediaHitFromTarget(t) {
    if (!t || !t.closest) return null; const hit = t.closest(MEDIA_SEL);
    if (hit) {
      const art = closestTweet(hit);
      if (art) {
        // 仅 article 内部排除引用推文 / 外链卡片（纯媒体轮播 slide 的 div[role=link] 放行）
        if (inQuotedOrCard(hit, art)) return null;
        return { box: outerMediaBox(hit, art), art };
      }
      // 无 article（用户主页媒体 Tab / 搜索媒体 Tab）：取媒体格稳定单元，要求含状态链接
      const cell = hit.closest('[data-testid="cellInnerDiv"], li, a[href*="/status/"], div[role="link"]');
      if (!cell) return null;
      const isStatus = (cell.matches && cell.matches('a[href*="/status/"]')) || !!(cell.querySelector && cell.querySelector('a[href*="/status/"]')) || !!(hit.closest && hit.closest('a[href*="/status/"]'));
      if (!isStatus) return null; return { box: outerMediaBox(hit, cell), art: cell };
    }
    // XDS 兜底：[id$="-attachments"] 内的照片与视频（排除嵌套引用推文与外链卡片）
    const att = t.closest('[id$="-attachments"]');
    if (att) {
      const art = closestTweet(att); if (!art) return null;
      const photoLink = t.closest('a[href*="/photo/"]');
      if (photoLink && att.contains(photoLink)) {
        if (inQuotedOrCard(photoLink, art)) return null;
        return { box: photoLink, art };
      }
      const img = (t.matches && t.matches('img[src*="pbs.twimg.com/media/"]')) ? t : t.closest('img[src*="pbs.twimg.com/media/"]');
      if (img && att.contains(img)) {
        if (inQuotedOrCard(img, art)) return null;
        const p = img.parentElement;
        const box = (p && p !== att && !(p.matches && p.matches('[id$="-attachments"]')) && p.querySelectorAll &&
          p.querySelectorAll('img[src*="pbs.twimg.com/media/"], video').length === 1) ? p : img;
        return { box, art };
      }
      const vid = (t.matches && t.matches('video')) ? t : t.closest('video');
      if (vid && att.contains(vid)) {
        if (inQuotedOrCard(vid, art)) return null;
        const p = vid.parentElement;
        const box = (p && p !== att && !(p.matches && p.matches('[id$="-attachments"]')) && p.querySelectorAll &&
          p.querySelectorAll('video, img[src*="pbs.twimg.com/media/"]').length === 1) ? p : vid;
        return { box, art };
      }
    }
    return null;
  }
  function onMediaPointerOver(e) {
    if (settings.paused || !settings.downloadButtons || document.fullscreenElement) { if (activeBox) hideFloatDl(); return; }
    if (isFloatEvent(e)) { cancelFloatHide(); return; }
    const hit = mediaHitFromTarget(e.target);
    if (!hit) { if (activeBox) scheduleFloatHide(); return; }
    if (hit.box === activeBox && el.floatDl && !el.floatDl.hidden) { cancelFloatHide(); return; }
    const rect = hit.box.getBoundingClientRect(); if (!(rect.width > 20 && rect.height > 20)) { if (activeBox) scheduleFloatHide(); return; }
    cancelFloatHide();
    try { ensureHost(); } catch (err) { /* ignore */ }
    const btn = el.floatDl; if (!btn) return;
    const bw = btn.offsetWidth || FLOAT_BTN_W, bh = btn.offsetHeight || FLOAT_BTN_W;
    const vw = viewportW(), vh = viewportH();
    const left = Math.max(4, Math.min(Math.max(4, vw - bw - 4), Math.round(rect.right - bw - 8)));
    const top = Math.max(4, Math.min(Math.max(4, vh - bh - 4), Math.round(rect.top + 8)));
    activeBox = hit.box; activeCtx = hit.art;
    btn.hidden = false; btn.style.left = left + 'px'; btn.style.top = top + 'px';
  }
  function onMediaPointerOut(e) {
    if (!activeBox) return; const rel = e.relatedTarget;
    if (rel && (rel === hostEl || (hostEl && hostEl.contains && hostEl.contains(rel)))) return;
    if (rel && activeBox.contains && activeBox.contains(rel)) return;
    scheduleFloatHide();
  }
  function startHlsDownload(url, meta, idx, btn) {
    if (typeof GM_xmlhttpRequest !== 'function') { showHlsInfo(url); return; }
    const report = (s) => setBtnState(btn, s);
    report('busy');
    const st = { meta: meta, idx: idx, onState: report };
    downloadHlsMuxed(url, st, (d, t) => toast(`HLS 分片 ${d}/${t}`)).then(() => { report('done'); }, (err) => {
      if (err && err.code === 'AUDIO_SEPARATE') { report(''); showHlsAudioChoice(err.masterUrl || (err.variant && err.variant.url) || url, meta, idx, btn); return; }
      if (err && err.code === 'ENCRYPTED') { report('fail'); toast('该 HLS 流已加密，无法在脚本内合并下载'); showHlsInfo(url, '该 HLS 流已加密，请复制直链用外部工具下载。'); return; }
      report('fail'); toast('HLS 下载失败：' + ((err && err.message) || err)); showHlsInfo(url, '自动分片下载失败，可复制直链用外部工具下载。');
    });
  }
  function downloadOne(box, article, btn) {
    try {
      const meta = tweetMeta(article), boxes = ownMediaBoxes(article);
      let idx = boxes.indexOf(box) + 1; if (idx <= 0) idx = 1; const info = boxUrl(box);
      const isVideoBox = !info || info.kind !== 'image';
      const ctx = { memo: new Map(), perfList: null };
      const media = isVideoBox ? resolveMediaForBox(meta, box, article, ctx) : null;
      if (media && media.kind === 'mp4') { triggerDownload(media.url, buildName(meta, idx, 'mp4'), (s) => setBtnState(btn, s)); return; }
      if (media && media.kind === 'hls') { startHlsDownload(media.url, meta, idx, btn); return; }
      if (!info) {
        const vid = (box.matches && box.matches('video')) || !!(box.querySelector && box.querySelector('video'));
        if (!settings.videoDownload) { setBtnState(btn, 'fail'); toast('视频直链下载已关闭，请在设置中开启「流式视频直链下载」'); return; }
        setBtnState(btn, 'fail'); toast(vid ? '检测到视频但尚未捕获直链：请先播放视频或打开推文详情后重试' : '无法解析该媒体地址'); return;
      }
      if (info.kind === 'hls' || isM3u8Url(info.url)) { startHlsDownload(info.url, meta, idx, btn); return; }
      triggerDownload(info.url, buildName(meta, idx, extFromUrl(info.url, info.kind)), (s) => setBtnState(btn, s));
    } catch (e) { setBtnState(btn, 'fail'); toast('下载失败：' + e); }
  }
  const dlBusyArts = typeof WeakSet === 'function' ? new WeakSet() : null;
  const isDlBusy = (article) => attempt(() => !article ? false : (dlBusyArts ? dlBusyArts.has(article) : !!article.__xuiDlBusy), false);
  const setDlBusy = (article, on) => attempt(() => { if (!article) return; if (dlBusyArts) { if (on) dlBusyArts.add(article); else dlBusyArts.delete(article); } else article.__xuiDlBusy = !!on; });
  function downloadAll(article) {
    if (isDlBusy(article)) { toast('下载进行中，请稍候'); return; }
    try {
      const meta = tweetMeta(article);
      const ctx = { memo: new Map(), perfList: null };
      const media = extractMedia(article, ctx);
      const hlsSeen = new Set(), hlsTargets = [];
      if (settings.videoDownload) {
        for (const b of ownMediaBoxes(article)) {
          const isVid = (b.matches && b.matches('video')) || !!(b.querySelector && b.querySelector('video')) || !!(b.matches && b.matches('[data-testid="videoPlayer"], [data-testid="videoComponent"]'));
          if (!isVid) continue;
          const cv = resolveMediaForBox(meta, b, article, ctx);
          if (!cv || !cv.url) continue;
          if (cv.kind === 'mp4') {
            if (!media.some((m) => m.kind === 'video' && m.url === cv.url)) media.push({ kind: 'video', url: cv.url });
          } else if (cv.kind === 'hls' && !hlsSeen.has(cv.url)) { hlsSeen.add(cv.url); hlsTargets.push(cv.url); }
        }
      }
      if (!media.length && !hlsTargets.length) {
        if (hasVideo(article)) {
          if (!settings.videoDownload) toast('视频直链下载已关闭，请在设置中开启「流式视频直链下载」');
          else toast('检测到视频但尚未捕获直链：请先播放视频或打开推文详情后重试');
          return;
        }
        toast('本条推文没有可下载媒体'); return;
      }
      const total = media.length + hlsTargets.length;
      setDlBusy(article, true); setTimeout(() => setDlBusy(article, false), Math.max(800, total * 400 + 600));
      media.forEach((m, i) => setTimeout(() => {
        const fileName = buildName(meta, i + 1, extFromUrl(m.url, m.kind));
        triggerDownload(m.url, fileName, (s) => {
          if (s === 'busy' && i === 0) toast(`开始下载 ${total} 项媒体…`);
          else if (s === 'fail') toast('下载失败：' + fileName);
        });
      }, i * 400));
      if (hlsTargets.length) setTimeout(() => {
        hlsTargets.forEach((u, i) => startHlsDownload(u, meta, media.length + i + 1, null));
      }, media.length * 400 + 300);
    } catch (e) { setDlBusy(article, false); toast('批量下载失败：' + e); }
  }
  const SVG_OPEN = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">';
  const DL_ICON = SVG_OPEN + '<path d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14"/></svg>';
  const COPY_ICON = SVG_OPEN + '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  const SHOT_ICON = SVG_OPEN + '<path d="M3.5 7.5h3.5l1.5-4h7l1.5 4h3.5a1.2 1.2 0 0 1 1.2 1.2v10.6a1.2 1.2 0 0 1-1.2 1.2H3.5a1.2 1.2 0 0 1-1.2-1.2V8.7a1.2 1.2 0 0 1 1.2-1.2z"/><circle cx="12" cy="13.5" r="3.5"/></svg>';
  // 只创建按钮节点，点击统一由 document 捕获委托处理（零逐按钮监听器）；走 setSafeHtml 兼容 Trusted Types
  function makeOwnButton(html, title, cls) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = cls; setSafeHtml(b, html); b.title = title; b.setAttribute('aria-label', title); b.setAttribute('data-xui-own', '');
    return b;
  }
  function actionGroup(art) {
    try {
      const reply = art.querySelector('[data-testid="reply"]'), g = reply && reply.closest ? reply.closest('[role="group"]') : null;
      if (g && !inQuotedOrCard(reply, art) && !inQuotedOrCard(g, art)) return g;
      // XDS：优先自身 [id$="-counts"][role="group"] 或含 [data-engagement-action="reply"] 的 [role="group"]（排除嵌套引用推文）
      for (const cg of art.querySelectorAll('[id$="-counts"][role="group"]')) {
        if (inQuotedOrCard(cg, art)) continue;
        return cg;
      }
      for (const xr of art.querySelectorAll('[data-engagement-action="reply"]')) {
        if (inQuotedOrCard(xr, art)) continue;
        const xg = xr.closest ? xr.closest('[role="group"]') : null;
        if (xg && !inQuotedOrCard(xg, art)) return xg;
      }
      const groups = art.querySelectorAll('[role="group"]');
      for (let i = groups.length - 1; i >= 0; i--) {
        if (groups[i].closest && groups[i].closest('[data-testid="card.wrapper"], div[role="link"]')) continue;
        if (inQuotedOrCard(groups[i], art)) continue;
        return groups[i];
      }
    } catch (e) { /* ignore */ }
    return null;
  }
  function cleanUrl(raw) {
    try {
      const u = new URL(String(raw), (typeof location !== 'undefined' && location.origin) || 'https://x.com');
      u.searchParams.delete('s'); u.searchParams.delete('t'); return u.toString();
    } catch (e) { return String(raw || ''); }
  }
  function tweetLink(art) {
    try {
      let a = null;
      for (const te of art.querySelectorAll('time, [id$="-time"]')) {
        const link = te.closest ? te.closest('a[href]') : null; if (!link) continue;
        if (insideQuoteOrCard(link, art)) continue; a = link; break;
      }
      if (!a) {
        for (const cand of art.querySelectorAll('a[href*="/status/"]')) {
          if (insideQuoteOrCard(cand, art)) continue; a = cand; break;
        }
      }
      if (a) {
        let href = a.getAttribute('href') || ''; href = href.replace(/\/?(?:photo|video|analytics)\/\d+/g, '');
        if (/\/status\/\d+/.test(href)) return cleanUrl(href);
      }
      const m = tweetMeta(art); return cleanUrl(`${location.origin}/${m.user}/status/${m.id}`);
    } catch (e) { return String((typeof location !== 'undefined' && location.href) || ''); }
  }
  function tweetQuote(art, url) {
    let body = '';
    try {
      const list = Array.from(art.querySelectorAll('[data-testid="tweetText"], [id$="-text"]'));
      const t = list.find((el) => !insideQuoteOrCard(el, art)) || null;
      body = (t && t.textContent ? t.textContent : '').trim();
    } catch (e) { /* ignore */ }
    const quoted = body ? body.split(/\n+/).map((l) => '> ' + l).join('\n') : '';
    return `${quoted ? quoted + '\n' : ''}> — @${tweetMeta(art).user} (${url})`;
  }
  // 注入按钮的统一点击委托：dl-all / copy / shot / mg-more
  function handleInjectedClick(btn, e) {
    const cl = btn.classList;
    if (!cl.contains('xui-mg-more') && !cl.contains('xui-dl-all') && !cl.contains('xui-copy-btn') && !cl.contains('xui-shot-btn')) return false;
    e.preventDefault(); e.stopPropagation(); const art = closestTweet(btn);
    if (cl.contains('xui-mg-more')) { const container = btn.closest('.xui-mg'); if (container) { container.setAttribute('data-expanded', '1'); btn.remove(); } }
    else if (cl.contains('xui-dl-all')) { if (art) downloadAll(art); }
    else if (cl.contains('xui-copy-btn')) { if (art) { const url = tweetLink(art); if (e.shiftKey) copyText(tweetQuote(art, url), '已复制 Markdown 引用'); else copyText(url, '已复制链接'); } }
    else if (art) shareTweetScreenshot(art, { downloadOnly: !!(e && e.shiftKey), btn });
    return true;
  }
  // 操作栏紧凑托盘：把注入按钮收进同一 flex 容器，避免被 X space-between 撕开
  function ensureActionTray(group) {
    if (!group) return null; let tray = attempt(() => group.querySelector(':scope > .xui-act-tray'));
    if (!tray) { tray = document.createElement('span'); tray.className = 'xui-act-tray'; tray.setAttribute('data-xui-own', ''); attempt(() => group.appendChild(tray)); }
    return tray;
  }
  function cleanupEmptyTray(group) {
    if (!group) return; const tray = attempt(() => group.querySelector(':scope > .xui-act-tray'));
    if (tray && !tray.childElementCount) tray.remove();
  }
  const removeAll = (root, sel) => attempt(() => { for (const el of root.querySelectorAll(sel)) el.remove(); });
  // 操作栏按钮（复制链接 / 推文截图 / 全部下载）同步；不依赖 downloadButtons 开关
  function syncActionButtonForArticle(art) {
    try {
      if (!art || !art.isConnected) return; const group = actionGroup(art); if (!group) return;
      if (!group.classList.contains('xui-act-group')) group.classList.add('xui-act-group');
      const sig = `${settings.copyButtons ? 1 : 0}|${settings.screenshotButton ? 1 : 0}|${settings.downloadButtons ? 1 : 0}`;
      if (art.dataset.xuiActSig === sig && art.__xuiActGroup === group &&
        !(settings.screenshotButton && !group.querySelector('.xui-shot-btn')) &&
        !(settings.copyButtons && !group.querySelector('.xui-copy-btn'))) return;
      art.dataset.xuiActSig = sig; art.__xuiActGroup = group;
      if (settings.copyButtons) { if (!group.querySelector('.xui-copy-btn')) ensureActionTray(group).appendChild(makeOwnButton(COPY_ICON, '复制链接（Shift+单击复制 Markdown 引用）', 'xui-copy-btn')); }
      else removeAll(art, '.xui-copy-btn');
      if (settings.screenshotButton) { if (!group.querySelector('.xui-shot-btn')) ensureActionTray(group).appendChild(makeOwnButton(SHOT_ICON, '一键复制推文截图（Shift+单击保存 PNG）', 'xui-shot-btn')); }
      else removeAll(art, '.xui-shot-btn');
      if (!settings.downloadButtons) { removeAll(art, '.xui-dl-all'); cleanupEmptyTray(group); return; }
      if (!group.querySelector('.xui-dl-all')) {
        const boxes = ownMediaBoxes(art);
        if (boxes.length >= 2 && !group.querySelector('[data-testid="tweetPhoto"]')) ensureActionTray(group).appendChild(makeOwnButton(DL_ICON + '<span>全部</span>', '下载本条推文全部媒体', 'xui-dl-all'));
      }
      cleanupEmptyTray(group);
    } catch (e) { /* ignore */ }
  }
  const removeMediaButtons = () => { removeAll(document, '.xui-dl-all'); hideFloatDl(); };
  const removeDownloadButtons = () => {
    removeAll(document, '.xui-dl-all, .xui-copy-btn, .xui-shot-btn, .xui-act-tray');
    attempt(() => { for (const g of document.querySelectorAll('.xui-act-group')) g.classList.remove('xui-act-group'); });
    attempt(() => { for (const a of document.querySelectorAll('article[data-testid="tweet"], div[role="article"], article[role="article"]')) delete a.dataset.xuiActSig; });
    hideFloatDl();
  };
  // 多图九宫格：仅 3 张及以上重排；>9 折叠 +N；混排/异常结构降级回原生
  const hadGrid = new WeakSet();
  function mediaGroupFor(art) {
    const items = ownGridMedia(art); if (!items.length) return null; let node = items[0].parentElement, depth = 0;
    while (node && node !== art && depth < 12) {
      if (node.querySelector && node.querySelector('[data-testid="tweetText"], [data-testid="User-Name"], [data-testid="reply"], [id$="-text"], [id$="-author"], [id$="-counts"], [data-engagement-action="reply"]')) break;
      if (items.every((p) => node.contains(p))) return { container: node, boxes: items };
      node = node.parentElement; depth++;
    }
    return null;
  }
  function clearGridOn(container) {
    if (!container) return;
    const clean = (n) => {
      if (!n || !n.classList) return;
      n.classList.remove('xui-mg', 'xui-mg-col', 'xui-mg-cell', 'xui-mg-host', 'xui-mg-extra', 'xui-mg-first', 'xui-mg-nav');
      if (n.removeAttribute) for (const a of ['data-n', 'data-cols', 'data-rows', 'data-scheme', 'data-expanded', 'data-xui-mg-sig']) n.removeAttribute(a);
    }; clean(container);
    if (container.querySelectorAll) {
      for (const n of container.querySelectorAll('.xui-mg, .xui-mg-col, .xui-mg-cell, .xui-mg-extra, .xui-mg-first, .xui-mg-host, .xui-mg-nav')) clean(n);
      for (const b of container.querySelectorAll('.xui-mg-more')) b.remove();
    }
    let p = container.parentElement;
    while (p && p !== document.body && p !== document.documentElement && p.tagName !== 'ARTICLE') {
      if (p.classList && !(p.querySelector && p.querySelector('.xui-mg'))) p.classList.remove('xui-mg-host');
      p = p.parentElement;
    }
  }
  function clearMediaGrid() {
    try {
      for (const c of document.querySelectorAll('.xui-mg')) clearGridOn(c);
      for (const n of document.querySelectorAll('.xui-mg-host, .xui-mg-col, .xui-mg-cell, .xui-mg-extra, .xui-mg-first, .xui-mg-nav')) {
        if (n.classList) n.classList.remove('xui-mg-host', 'xui-mg-col', 'xui-mg-cell', 'xui-mg-extra', 'xui-mg-first', 'xui-mg-nav');
      }
      for (const b of document.querySelectorAll('.xui-mg-more')) b.remove();
      clearVideoFit(document); hadVfit = new WeakSet();
    } catch (e) { /* ignore */ }
  }
  // 视频 / 混排 / 1–2 GIF 宽列下方空白与右侧留白：把无界 padding 比例占位换成有界 aspect-ratio 舞台
  let hadVfit = new WeakSet();
  function clearVideoFit(art) {
    try {
      if (!art || !art.querySelectorAll) return;
      for (const n of art.querySelectorAll('.xui-vhost')) {
        n.classList.remove('xui-vhost'); if (n.style) n.style.removeProperty('--xui-vr');
      }
      for (const n of art.querySelectorAll('.xui-vchain')) n.classList.remove('xui-vchain');
      if (art !== document) {
        if (art.classList && art.classList.contains('xui-vhost')) { art.classList.remove('xui-vhost'); if (art.style) art.style.removeProperty('--xui-vr'); }
        if (art.classList && art.classList.contains('xui-vchain')) art.classList.remove('xui-vchain');
        if (art.removeAttribute) art.removeAttribute('data-xui-vsig');
        hadVfit.delete(art);
      } else {
        for (const n of document.querySelectorAll('[data-xui-vsig]')) n.removeAttribute('data-xui-vsig');
      }
    } catch (e) { /* ignore */ }
  }
  function applyVideoFitForArticle(art) {
    try {
      if (!art || !art.isConnected) return;
      if (settings.paused) { if (hadVfit.has(art)) clearVideoFit(art); return; }
      const wide = currentColPx() >= 750 && viewportH() >= 620;
      const boxes = ownMediaBoxes(art).filter((b) => !b.closest || !b.closest('.xui-mg'));
      const hasVid = boxes.some((b) => (b.matches && b.matches('video, [data-testid="videoPlayer"], [data-testid="videoComponent"]')) || !!(b.querySelector && b.querySelector('video')));
      if (!wide || !hasVid) {
        if (hadVfit.has(art) || art.querySelector('.xui-vhost, .xui-vchain') || art.hasAttribute('data-xui-vsig')) clearVideoFit(art);
        return;
      }
      // 幂等：结构签名未变且节点上类仍存在时不重复清空 / 重建
      const sig = boxes.length + ':' + boxes.map((b) => b.getAttribute('data-testid') || b.tagName).join(',');
      if (art.getAttribute('data-xui-vsig') === sig && art.querySelector('.xui-vhost')) return;
      clearVideoFit(art);
      const stopSel = '[data-testid="tweetText"], [data-testid="User-Name"], [data-testid="reply"], [data-testid="quoteTweet"], [id$="-text"], [id$="-author"], [id$="-counts"], [data-engagement-action="reply"]';
      for (const b of boxes) {
        let node = b.parentElement, depth = 0, host = null, R = NaN; const chain = [];
        while (node && node !== art && depth < 8) {
          // 祖先自身或其内部包含文本 / 用户名 / 回复 / 引用推文，说明已爬出媒体子树
          if (node.matches && node.matches(stopSel)) break;
          if (node.querySelector && node.querySelector(stopSel)) break;
          const st = node.style || {};
          const raw = String(st.paddingBottom || st.paddingTop || '').trim();
          // 只接受内联百分比 padding（X 比例占位盒的真实形式），绝不从 computed px 反推
          const m = /^([\d.]+)%$/.exec(raw);
          if (m) {
            const r = parseFloat(m[1]);
            if (isFinite(r) && r > 0 && r < 400) { host = node; R = r; break; }
          }
          if (!(node.matches && node.matches(MEDIA_SEL))) chain.push(node);
          node = node.parentElement; depth++;
        }
        if (!host) continue; // 没找到比例占位盒时，绝不能给普通祖先加 .xui-vchain
        host.classList.add('xui-vhost');
        try { host.style.setProperty('--xui-vr', String(Math.round(1000000 / R) / 10000)); } catch (e) { /* ignore */ }
        for (const c of chain) {
          if (!c || c === b || (c.matches && c.matches(MEDIA_SEL))) continue;
          if (c.tagName === 'DIV' || c.tagName === 'A') c.classList.add('xui-vchain');
        }
      }
      art.setAttribute('data-xui-vsig', sig);
      hadVfit.add(art);
    } catch (e) { /* ignore */ }
  }
  // 宽列多图缩略图自动升清：预加载成功后再替换，失败保留原图
  const LOW_QUALITY_RE = /([?&]name=)(?:240x240|360x360|small)(?=[&"')]|$)/i; const upgradedEls = new WeakMap();
  const loadedUpgradeUrls = new Set(), upgradeWaiters = new Map();
  const UPGRADE_TIMEOUT_MS = 8000, LOADED_UPGRADE_LIMIT = 500;
  function rememberUpgradeUrl(url) {
    loadedUpgradeUrls.add(url);
    while (loadedUpgradeUrls.size > LOADED_UPGRADE_LIMIT) {
      const first = loadedUpgradeUrls.values().next().value; if (first === undefined) break;
      loadedUpgradeUrls.delete(first);
    }
  }
  function swapWhenLoaded(url, swap, onFail) {
    if (!url) return;
    if (loadedUpgradeUrls.has(url)) { attempt(() => swap(url)); return; }
    let entry = upgradeWaiters.get(url);
    if (!entry) {
      entry = { list: [], fails: [], timer: 0 }; upgradeWaiters.set(url, entry);
      const finish = (ok) => {
        const cur = upgradeWaiters.get(url);
        if (cur && cur.timer) { try { clearTimeout(cur.timer); } catch (e) { /* ignore */ } }
        upgradeWaiters.delete(url);
        if (ok) {
          rememberUpgradeUrl(url); for (const fn of (cur ? cur.list : entry.list)) attempt(() => fn(url));
        } else {
          for (const fn of (cur ? cur.fails : entry.fails)) attempt(() => fn());
        }
      }; const im = new Image(); im.onload = () => finish(true); im.onerror = () => finish(false);
      entry.timer = setTimeout(() => finish(false), UPGRADE_TIMEOUT_MS);
      try { im.src = url; } catch (e) { finish(false); }
    }
    entry.list.push(swap); if (isFn(onFail)) entry.fails.push(onFail);
  }
  function upgradePhotoQuality(box) {
    if (!box || !box.querySelectorAll) return;
    for (const img of box.querySelectorAll('img[src*="pbs.twimg.com/media/"]')) {
      const s = img.getAttribute('src') || ''; if (!LOW_QUALITY_RE.test(s)) continue;
      const target = s.replace(LOW_QUALITY_RE, '$1medium');
      if (upgradedEls.get(img) === target && !loadedUpgradeUrls.has(target)) continue; upgradedEls.set(img, target);
      swapWhenLoaded(target, (u) => { if (img.isConnected) img.setAttribute('src', u); }, () => { if (upgradedEls.get(img) === target) upgradedEls.delete(img); });
    }
    for (const d of box.querySelectorAll('div[style*="pbs.twimg.com/media/"]')) {
      const bg = d.style && d.style.backgroundImage; if (!bg || !LOW_QUALITY_RE.test(bg)) continue;
      const rawM = bg.match(/https?:\/\/[^"')]+/), raw = rawM ? rawM[0] : '';
      const target = raw ? raw.replace(LOW_QUALITY_RE, '$1medium') : ''; if (!target) continue;
      if (upgradedEls.get(d) === target && !loadedUpgradeUrls.has(target)) continue; upgradedEls.set(d, target);
      swapWhenLoaded(target, (u) => { if (d.isConnected) d.style.backgroundImage = bg.replace(raw, u); }, () => { if (upgradedEls.get(d) === target) upgradedEls.delete(d); });
    }
  }
  function isGridNav(ch) {
    try {
      if (!ch || !ch.matches || !ch.matches('button, [role="button"]') || String(ch.textContent || '').trim()) return false;
      if (ch.querySelector('img, video, [data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"], [role="slider"]')) return false;
      const label = String(ch.getAttribute('aria-label') || ch.getAttribute('title') || ''), svg = ch.querySelector('svg');
      if (/prev|next|previous|arrow|chevron|翻页|箭头|上一|下一|向前|向后/i.test(label)) return true;
      if (!svg) return false;
      for (const el of ch.querySelectorAll('*')) if (el !== svg && !(el.closest && el.closest('svg'))) return false;
      return true;
    } catch (e) { return false; }
  }
  // 祖先仅包裹当前子链（其余兄弟均不占流内高度）却比子链高出 >8px：说明有占位高度，需要清零
  function extraHeightOver(anc, child) {
    try {
      if (!anc || !child || !anc.children) return false;
      for (const s of anc.children) {
        if (s === child) continue; const cs = window.getComputedStyle(s);
        if (cs.display === 'none' || cs.position === 'absolute' || cs.position === 'fixed') continue;
        if (s.getBoundingClientRect().height > 0) return false;
      }
      return anc.getBoundingClientRect().height > child.getBoundingClientRect().height + 8;
    } catch (e) { return false; }
  }
  // 向上遍历至 article（不限深度）：外层比例占位盒清零并中和中间 absolute 祖先，保证宫格留在文档流不盖操作栏
  function syncGridHosts(container, art) {
    try {
      let anc = container.parentElement, child = container, up = 0;
      const stopSel = '[data-testid="tweetText"], [data-testid="User-Name"], [data-testid="reply"], [role="group"], [id$="-text"], [id$="-author"], [id$="-counts"], [data-engagement-action="reply"]';
      while (anc && anc !== art && up < 14) {
        // 关键：祖先自身或其内部包含推文正文 / 用户名 / 操作栏就停止，绝不爬出纯媒体子树
        if (anc.matches && anc.matches(stopSel)) break;
        if (anc.querySelector && anc.querySelector(stopSel)) break;
        if (!(anc.matches && anc.matches(MEDIA_SEL))) {
          const inlinePb = anc.style && anc.style.paddingBottom;
          const fixedH = !!(anc.style && anc.style.height && anc.style.height !== 'auto');
          const fixedAr = !!(anc.style && anc.style.aspectRatio && anc.style.aspectRatio !== 'auto');
          const inlinePos = (anc.style && anc.style.position) || '';
          const childInlinePos = (child && child.style && child.style.position) || '';
          if (fixedH || fixedAr || inlinePos === 'absolute' || childInlinePos === 'absolute' ||
            (inlinePb && parseFloat(inlinePb) > 0)) { anc.classList.add('xui-mg-host'); child = anc; anc = anc.parentElement; up++; continue; }
          let cs = null; try { cs = window.getComputedStyle(anc); } catch (e) { /* ignore */ }
          const padB = parseFloat(inlinePb || (cs && cs.paddingBottom) || '0');
          let pos = childInlinePos;
          if (!pos && child) { try { pos = window.getComputedStyle(child).position; } catch (e) { /* ignore */ } }
          const ownPos = inlinePos || (cs && cs.position) || '';
          const ox = (anc.style && (anc.style.overflowX || anc.style.overflow)) || (cs && cs.overflowX) || '';
          const tf = (anc.style && anc.style.transform) || (cs && cs.transform) || '';
          const csAr = (cs && cs.aspectRatio) || '', csMinH = cs ? parseFloat(cs.minHeight) : 0;
          if ((csAr && csAr !== 'auto') || (isFinite(csMinH) && csMinH > 0) || (isFinite(padB) && padB > 0) || extraHeightOver(anc, child) || pos === 'absolute' || ownPos === 'absolute' ||
            /auto|scroll/i.test(ox) || (/translate|matrix/i.test(tf) && tf !== 'none')) anc.classList.add('xui-mg-host');
        }
        child = anc; anc = anc.parentElement; up++;
      }
    } catch (e) { /* ignore */ }
  }
  function applyMediaGridForArticle(art, scheme) {
    try {
      if (!art || !art.isConnected) return; const group = mediaGroupFor(art);
      const container = group ? group.container : null, boxes = group ? group.boxes : [];
      if (hadGrid.has(art)) for (const c of art.querySelectorAll('.xui-mg')) if (c !== container) clearGridOn(c);
      if (!group) { if (hadGrid.has(art)) { clearGridOn(art); hadGrid.delete(art); } return; }
      if (!container || container === art || container.tagName === 'ARTICLE' || !container.isConnected || !container.childElementCount) {
        if (hadGrid.has(art) || (container && container.classList.contains('xui-mg'))) { clearGridOn(container); hadGrid.delete(art); }
        return;
      }
      const n = boxes.length; const dirty = hadGrid.has(art) || container.classList.contains('xui-mg');
      if (n < 3) {
        if (dirty) { clearGridOn(container); hadGrid.delete(art); }
        return;
      }
      const anyVideo = !!container.querySelector('[data-testid="videoPlayer"], [data-testid="videoComponent"], video');
      if (anyVideo) {
        let nonGifVideo = false;
        for (const vn of container.querySelectorAll('[data-testid="videoPlayer"], [data-testid="videoComponent"], video')) {
          let owner = vn.closest ? vn.closest('[data-testid="videoPlayer"], [data-testid="videoComponent"]') : null;
          while (owner) { const up = owner.parentElement && owner.parentElement.closest ? owner.parentElement.closest('[data-testid="videoPlayer"], [data-testid="videoComponent"]') : null; if (up && container.contains(up)) owner = up; else break; }
          if (!owner && vn.tagName === 'VIDEO' && vn.closest && vn.closest('[id$="-attachments"]')) {
            owner = (boxes.find((b) => b === vn || (b.contains && b.contains(vn)))) || vn.parentElement || vn;
          }
          if (!(owner && (boxes.some((b) => b === owner || b.contains(vn)) || isGifBox(owner)))) { nonGifVideo = true; break; }
        }
        if (nonGifVideo) { if (dirty) { clearGridOn(container); hadGrid.delete(art); } return; }
      }
      const cells = [], seen = new Set(), cols = new Set(); let valid = true;
      for (const b of boxes) {
        let cell = b;
        while (cell.parentElement && cell.parentElement !== container) {
          const parent = cell.parentElement; let count = 0; for (const p of boxes) if (parent.contains(p)) count++;
          if (count !== 1) break; cell = parent;
        }
        if (seen.has(cell)) { valid = false; break; }
        let cellPhotos = 0; for (const p of boxes) if (cell.contains(p)) cellPhotos++;
        if (cellPhotos !== 1) { valid = false; break; }
        seen.add(cell); cells.push(cell); let p = cell.parentElement;
        while (p && p !== container) { cols.add(p); p = p.parentElement; }
      }
      const navs = [];
      if (valid) for (const scope of [container].concat(Array.from(cols))) {
        for (const ch of scope.children) {
          if (boxes.some((b) => ch.contains(b))) continue;
          if (isGridNav(ch)) { if (!navs.includes(ch)) navs.push(ch); continue; }
          valid = false; break;
        }
        if (!valid) break;
      }
      if (!valid || cells.length !== n || !cells.length) {
        if (dirty) { clearGridOn(container); hadGrid.delete(art); }
        return;
      }
      for (const v of navs) v.classList.add('xui-mg-nav');
      syncGridHosts(container, art);
      const sig = `${n}:${scheme}`, first = cells[0];
      if (container.classList.contains('xui-mg') && container.getAttribute('data-xui-mg-sig') === sig) {
        const extrasHas = container.querySelectorAll('.xui-mg-extra').length, extrasOk = n > 9 ? extrasHas === n - 9 : extrasHas === 0;
        const moreOk = n > 9 ? (container.getAttribute('data-expanded') === '1' || !!container.querySelector('.xui-mg-more')) : !container.querySelector('.xui-mg-more');
        if (extrasOk && moreOk) { hadGrid.add(art); for (const b of boxes) upgradePhotoQuality(b); return; }
      }
      for (const b of boxes) upgradePhotoQuality(b);
      if (dirty) {
        for (const x of container.querySelectorAll('.xui-mg-col')) if (!cols.has(x)) x.classList.remove('xui-mg-col');
        for (const x of container.querySelectorAll('.xui-mg-cell')) if (!seen.has(x)) x.classList.remove('xui-mg-cell', 'xui-mg-first', 'xui-mg-extra');
        for (const x of container.querySelectorAll('.xui-mg-nav')) if (!navs.includes(x)) x.classList.remove('xui-mg-nav');
      }
      if (container.getAttribute('data-n') !== String(n)) { container.removeAttribute('data-expanded'); for (const b of container.querySelectorAll('.xui-mg-more')) b.remove(); }
      container.classList.add('xui-mg'); for (const c of cols) c.classList.add('xui-mg-col');
      cells.forEach((cell, i) => {
        cell.classList.add('xui-mg-cell'); cell.classList.toggle('xui-mg-first', i === 0);
        cell.classList.toggle('xui-mg-extra', n > 9 && i >= 9);
      }); container.setAttribute('data-n', String(n)); container.setAttribute('data-cols', n >= 5 ? '3' : '2');
      if (n === 3 || n === 4) container.setAttribute('data-rows', '2'); else container.removeAttribute('data-rows');
      container.setAttribute('data-scheme', scheme); container.setAttribute('data-xui-mg-sig', sig);
      hadGrid.add(art); const ninth = cells[8];
      if (n > 9) {
        if (container.getAttribute('data-expanded') === '1') { for (const b of container.querySelectorAll('.xui-mg-more')) b.remove(); }
        else if (ninth && !ninth.querySelector('.xui-mg-more')) { const more = makeOwnButton('', `展开全部 ${n} 张`, 'xui-mg-more'); more.textContent = '+' + (n - 9); ninth.appendChild(more); }
      } else { for (const b of container.querySelectorAll('.xui-mg-more')) b.remove(); container.removeAttribute('data-expanded'); }
    } catch (e) { /* ignore */ }
  }
  function applyMediaGridForArticles(arts) {
    if (!settings.mediaGrid) { clearMediaGrid(); return; }
    const scheme = settings.mediaScheme || 'grid'; for (const art of arts) applyMediaGridForArticle(art, scheme);
  }
  const applyMediaGrid = () => attempt(() => applyMediaGridForArticles(queryTweets(document)));
  // 阻止广告外链跳转 + inlineVideo；并统一委托处理注入按钮（document 捕获阶段）
  function onDocumentClickCapture(e) {
    if (settings.paused) return;
    const t = e.target;
    try {
      const own = t && t.closest ? t.closest('.xui-dl-all, .xui-copy-btn, .xui-shot-btn, .xui-mg-more') : null;
      if (own && handleInjectedClick(own, e)) return;
    } catch (err) { /* ignore */ }
    try {
      if (settings.inlineVideo && t && t.closest) {
        const vlink = t.closest('[data-testid="videoPlayer"] a[href*="/status/"], [data-testid="videoComponent"] a[href*="/status/"], [id$="-attachments"] a[href*="/status/"]');
        const vhost = vlink && (vlink.closest('[data-testid="videoPlayer"], [data-testid="videoComponent"]') || (vlink.querySelector && vlink.querySelector('video') ? vlink : vlink.closest('[id$="-attachments"]')));
        const vv = vhost && vhost.querySelector('video');
        if (vv) {
          e.preventDefault(); e.stopPropagation();
          if (vv.paused) { const pp = vv.play(); if (pp && pp.catch) pp.catch(() => {}); } else vv.pause();
          return;
        }
      }
    } catch (err) { /* ignore */ }
    if (!settings.blockAdVideoLinks) return;
    try {
      const a = t && t.closest ? t.closest('a[href]') : null, art = a && closestTweet(a);
      if (!art || art.getAttribute('data-xui-promoted') !== '1') return;
      const href = a.href || '';
      if (/^https?:\/\//i.test(href) && !/^https?:\/\/(www\.)?(x|twitter)\.com\//i.test(href)) {
        e.preventDefault(); e.stopPropagation();
        const v = art.querySelector('video'); if (v) { try { v.play(); } catch (err) { /* ignore */ } }
        toast('已阻止广告外链，尝试内嵌播放');
      }
    } catch (err) { /* ignore */ }
  }
  // 默认停在 Following（实验）/ 首页（/ 或 /home）
  let didDefaultFollowing = false;
  function maybeDefaultFollowing() {
    if (settings.paused || !settings.defaultFollowing || didDefaultFollowing || !/^\/(home)?\/?$/.test(location.pathname || '')) return;
    try {
      for (const tab of document.querySelectorAll('[role="tablist"] [role="tab"]')) {
        if (/^(Following|正在关注)$/i.test((tab.textContent || '').trim())) {
          if (tab.getAttribute('aria-selected') !== 'true') tab.click(); didDefaultFollowing = true; break;
        }
      }
    } catch (e) { /* ignore */ }
  }
  function markPromo(art) {
    try {
      const promo = isPromoted(art), hasP = art.getAttribute('data-xui-promoted') === '1';
      if (promo !== hasP) { if (promo) art.setAttribute('data-xui-promoted', '1'); else art.removeAttribute('data-xui-promoted'); }
      const wantV = promo && hasVideo(art), hasV = art.getAttribute('data-xui-has-video') === '1';
      if (wantV !== hasV) { if (wantV) art.setAttribute('data-xui-has-video', '1'); else art.removeAttribute('data-xui-has-video'); }
    } catch (e) { /* ignore */ }
  }
  // 统一动态扫描：一次 tweet 查询复用于推广 / 下载按钮 / 操作栏 / 九宫格
  function scanDynamic() {
    if (settings.paused) return; if (activeBox && !activeBox.isConnected) hideFloatDl();
    let arts = [];
    try { arts = queryTweets(document); } catch (e) { /* ignore */ }
    try {
      if (settings.hidePromoted || settings.hideAdVideoPosts || settings.blockAdVideoLinks) for (const art of arts) markPromo(art);
      if (settings.downloadButtons) {
        for (const art of arts) syncActionButtonForArticle(art);
      } else {
        removeMediaButtons();
        if (settings.screenshotButton || settings.copyButtons) for (const art of arts) syncActionButtonForArticle(art);
        else removeDownloadButtons();
      }
      applyMediaGridForArticles(arts);
      for (const art of arts) applyVideoFitForArticle(art);
      maybeDefaultFollowing();
    } catch (e) { /* ignore */ }
  }
  // ⑤ 推文截图引擎
  const CARD_THEMES = {
    light: { outer: '#f0f3f5', card: '#ffffff', text: '#0f1419', sub: '#536471', border: '#eff3f4', accent: '#1d9bf0', shadow: 'rgba(15,20,25,0.10)', quoteBg: 'rgba(15,20,25,0.02)' },
    dim: { outer: '#0f171e', card: '#15202b', text: '#e7e9ea', sub: '#8b98a5', border: '#38444d', accent: '#1d9bf0', shadow: 'rgba(0,0,0,0.45)', quoteBg: 'rgba(255,255,255,0.02)' },
    lights: { outer: '#0a0a0a', card: '#000000', text: '#e7e9ea', sub: '#71767b', border: '#2f3336', accent: '#1d9bf0', shadow: 'rgba(0,0,0,0.55)', quoteBg: 'rgba(255,255,255,0.02)' },
  };
  const insideQuoteOrCard = (node, art) => attempt(() => {
    if (!node || !node.closest) return false;
    const link = node.closest('div[role="link"]');
    if (link && (!art || (art.contains && art.contains(link)))) return true;
    const card = node.closest('[data-testid="card.wrapper"]');
    if (card && (!art || (art.contains && art.contains(card)))) return true;
    if (art && art.matches && art.matches('div[role="article"], article[role="article"]')) return inQuotedOrCard(node, art);
    return false;
  }, false);
  function firstTextNode(root) {
    if (!root) return '';
    try {
      const w = document.createTreeWalker(root, 4, null, false);
      for (let n = w.nextNode(); n; n = w.nextNode()) { const t = String(n.nodeValue == null ? '' : n.nodeValue).replace(/\s+/g, ' ').trim(); if (t) return t; }
    } catch (e) { /* ignore */ }
    return '';
  }
  function pureUrl(url) { const u = url == null ? '' : String(url); return u ? u.split('#')[0].split('?')[0] : ''; }
  function handleOf(node) {
    try { const m = String((node && node.textContent) || '').match(/@[A-Za-z0-9_]{1,20}/); return m ? m[0] : ''; } catch (e) { return ''; }
  }
  function parseTweetMeta(url) {
    const re = /\/([A-Za-z0-9_]{1,20})\/status\/(\d+)/, m = (url == null ? '' : String(url)).match(re) || String((typeof location !== 'undefined' && location.pathname) || '').match(re);
    return m ? { user: m[1], id: m[2] } : { user: '', id: '' };
  }
  // 提取带表情的正文：保留 <img alt> 表情字符，跳过 socialContext（迭代栈）
  function textWithEmoji(root) {
    if (!root) return '';
    try {
      const parts = [], stack = [root];
      while (stack.length) {
        const node = stack.pop(); if (!node) continue;
        if (node.nodeType === 3) { parts.push(node.nodeValue || ''); continue; }
        if (node.nodeType !== 1) continue; const tag = node.tagName;
        if (node.getAttribute && node.getAttribute('data-testid') === 'socialContext') continue;
        if (tag === 'IMG') { const alt = node.getAttribute('alt'); if (alt) parts.push(alt); continue; }
        if (tag === 'BR') { parts.push('\n'); continue; }
        if (tag === 'SCRIPT' || tag === 'STYLE') continue;
        for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]);
      }
      return parts.join('').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
    } catch (e) { return String(root.innerText || root.textContent || '').replace(/\r\n?/g, '\n').trim(); }
  }
  function extractTweetCardData(article) {
    const data = { displayName: '', handle: '', timeText: '', url: '', avatarUrl: '', text: '', images: [], hasVideo: false, quote: null,
      stats: { reply: '', retweet: '', like: '', views: '' }, theme: 'light', meta: { user: '', id: '' } };
    try {
      if (!article) return data;
      const unList = Array.from(article.querySelectorAll('[data-testid="User-Name"], [id$="-author"]'));
      const un = unList.find((el) => !insideQuoteOrCard(el, article)) || unList[0] || null;
      if (un) { data.displayName = firstTextNode(un); data.handle = handleOf(un); }
      if (!data.handle) for (const el of article.querySelectorAll('a[href^="/"] span, a[role="link"] span')) {
        if (insideQuoteOrCard(el, article)) continue;
        const t = String(el.textContent || '').trim(); if (/^@[A-Za-z0-9_]{1,20}$/.test(t)) { data.handle = t; break; }
      }
      const abs = (h) => pureUrl(h.charAt(0) === '/' ? 'https://x.com' + h : h);
      const teList = Array.from(article.querySelectorAll('time, [id$="-time"]'));
      const te = teList.find((el) => !insideQuoteOrCard(el, article)) || null;
      if (te) { data.timeText = String(te.textContent || '').trim() || String(te.getAttribute('datetime') || '').trim(); const tl = te.closest ? te.closest('a') : null, h = tl ? String(tl.getAttribute('href') || '') : ''; if (h) data.url = abs(h); }
      if (!data.url) {
        const le = Array.from(article.querySelectorAll('a[href*="/status/"]')).find((el) => !insideQuoteOrCard(el, article)) || null;
        const h = le ? String(le.getAttribute('href') || '') : ''; if (h) data.url = abs(h);
      }
      const pm = parseTweetMeta(data.url), tm = tweetMeta(article);
      data.meta = { user: pm.user || tm.user, id: pm.id || tm.id };
      const av = Array.from(article.querySelectorAll('[data-testid="Tweet-User-Avatar"] img, img[src*="profile_images"]')).find((el) => !insideQuoteOrCard(el, article)) || null;
      if (av) data.avatarUrl = String(av.getAttribute('src') || av.src || '').replace(/_normal(?=\.|\?|$)/i, '_400x400');
      const tc = Array.from(article.querySelectorAll('[data-testid="tweetText"], [id$="-text"]'));
      const mainTextEl = tc.find((el) => !insideQuoteOrCard(el, article)) || null;
      if (mainTextEl) data.text = textWithEmoji(mainTextEl); const seen = new Set();
      for (const box of ownPhotos(article)) {
        if (data.images.length >= 4) break;
        const img = (box.matches && box.matches('img')) ? box : box.querySelector('img'); if (!img) continue;
        const src = String(img.getAttribute('src') || '') || String(img.currentSrc || '') || String(img.src || ''), orig = origImage(src);
        if (src && !seen.has(orig)) { seen.add(orig); data.images.push(orig); }
      }
      if (!data.images.length) {
        const v = Array.from(article.querySelectorAll('video')).find((x) => !insideQuoteOrCard(x, article));
        if (v) {
          let poster = String(v.getAttribute('poster') || ''); data.hasVideo = true;
          if (!poster) {
            const scope = v.parentNode || article, vi = scope.querySelector ? scope.querySelector('img[src*="amplify_video_thumb"], img[src*="ext_tw_video_thumb"], img[src*="video_thumb"]') : null;
            if (vi) poster = String(vi.getAttribute('src') || vi.src || '');
          }
          if (poster) data.images = [origImage(poster)];
        }
      }
      const quoteBoxes = Array.from(article.querySelectorAll('div[role="link"], div[role="article"], article[role="article"], [id$="-attachments"] article'));
      for (const box of quoteBoxes) {
        if (box === article) continue;
        const qt = box.querySelector('[data-testid="tweetText"], [id$="-text"]'); if (!qt || qt === mainTextEl) continue;
        const qn = box.querySelector('[data-testid="User-Name"], [id$="-author"]'); let author = qn ? firstTextNode(qn) : '';
        if (!author) for (const s of box.querySelectorAll('span')) { const t = String(s.textContent || '').trim(); if (/^@[A-Za-z0-9_]{1,20}$/.test(t)) { author = t; break; } }
        const qText = textWithEmoji(qt); if (qText) { data.quote = { author: author || '引用推文', text: qText }; break; }
      }
      const readOwnStat = (sel) => {
        try {
          for (const el of article.querySelectorAll(sel)) {
            if (insideQuoteOrCard(el, article)) continue;
            const t = (el.textContent || el.innerText || '').trim(); if (t) return t;
            const m = String(el.getAttribute('aria-label') || '').trim().match(/([\d.,]+[KkMm万亿]?)/); if (m) return m[1];
          }
        } catch (e) { /* ignore */ }
        return '';
      };
      data.stats.reply = readOwnStat('[data-testid="reply"]') || readOwnStat('[data-engagement-action="reply"]');
      data.stats.retweet = readOwnStat('[data-testid="retweet"]') || readOwnStat('[data-engagement-action="retweet"]');
      data.stats.like = readOwnStat('[data-testid="like"]') || readOwnStat('[data-engagement-action="like"]');
      data.stats.views = readOwnStat('a[href$="/analytics"]') || readOwnStat('[data-testid="analytics"], [data-engagement-action="view"], [aria-label*="查看"], [aria-label*="View"]');
      data.theme = detectTheme();
    } catch (e) { /* 返回已收集到的部分数据 */ }
    return data;
  }
  // 中英文混排 + \n + 长词/URL 折行的 Canvas 文本换行
  const CJK_RE = /[\u1100-\u11ff\u2e80-\u303f\u3040-\u30ff\u3100-\u312f\u31a0-\u31bf\u3200-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]/;
  function fitCardText(ctx, text, maxWidth) {
    try {
      const s = String(text == null ? '' : text); if (!s || !ctx || !isFn(ctx.measureText)) return s;
      if (ctx.measureText(s).width <= maxWidth) return s; const chars = Array.from(s); let lo = 0, hi = chars.length;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (ctx.measureText(chars.slice(0, mid).join('') + '…').width <= maxWidth) lo = mid; else hi = mid - 1;
      }
      return chars.slice(0, lo).join('') + '…';
    } catch (e) { return String(text == null ? '' : text); }
  }
  function wrapCardLines(ctx, text, maxWidth, maxLines) {
    const limit = typeof maxLines === 'number' && maxLines > 0 ? maxLines : 40;
    const mw = typeof maxWidth === 'number' && maxWidth > 0 ? maxWidth : 560;
    const measure = (s) => { try { const w = ctx.measureText(s).width; return typeof w === 'number' && isFinite(w) ? w : s.length * 8; } catch (e) { return s.length * 8; } };
    const splitLong = (token) => {
      const pieces = []; let cur = '', width = 0;
      for (const ch of Array.from(token)) {
        const w = measure(ch);
        if (cur && width + w > mw) { pieces.push(cur); cur = ch; width = w; }
        else { cur += ch; width += w; }
      }
      if (cur) pieces.push(cur); return pieces;
    }; let lines = [];
    try {
      if (!ctx || !isFn(ctx.measureText)) return [''];
      const src = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
      for (const para of src.split('\n')) {
        if (!para) { lines.push(''); continue; }
        const chars = Array.from(para), toks = []; let buf = '';
        for (let i = 0; i < chars.length; i++) {
          const ch = chars[i];
          if (/\s/.test(ch)) { if (buf) { toks.push(buf); buf = ''; } while (i + 1 < chars.length && /\s/.test(chars[i + 1])) i++; toks.push(' '); continue; }
          if (CJK_RE.test(ch)) { if (buf) { toks.push(buf); buf = ''; } toks.push(ch); continue; }
          buf += ch;
        }
        if (buf) toks.push(buf); let line = '', lineW = 0;
        for (const tok of toks) {
          if (tok === ' ') {
            if (!line) continue; const sw = measure(' ');
            if (lineW + sw <= mw) { line += ' '; lineW += sw; } else { lines.push(line); line = ''; lineW = 0; }
            continue;
          }
          const tw = measure(tok);
          if (lineW + tw <= mw) { line += tok; lineW += tw; continue; }
          if (line) { lines.push(line); line = ''; lineW = 0; }
          if (tw <= mw) { line = tok; lineW = tw; continue; }
          const pieces = splitLong(tok);
          for (let q = 0; q < pieces.length; q++) {
            if (q < pieces.length - 1) lines.push(pieces[q]);
            else { line = pieces[q]; lineW = measure(line); }
          }
        }
        lines.push(line);
      }
    } catch (e) { if (!lines.length) lines = [String(text == null ? '' : text)]; }
    if (!lines.length) lines = [''];
    try {
      if (lines.length > limit) {
        lines = lines.slice(0, limit); const last = lines[limit - 1] || '';
        const chars = Array.from(last); let lo = 0, hi = chars.length;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (ctx.measureText(chars.slice(0, mid).join('') + '…').width <= mw) lo = mid; else hi = mid - 1;
        }
        lines[limit - 1] = chars.slice(0, lo).join('') + '…';
      }
    } catch (e2) { /* ignore */ }
    return lines;
  }
  // 仅在点击截图时拉取头像/媒体，避开画布污染；多策略 + 多候选 URL 逐级回退，全部失败才回 null（v0.5.11）
  function fetchImageAsBitmap(url) {
    const src = String(url == null ? '' : url); if (!src) return Promise.resolve(null);
    const usable = (r) => !!(r && (r.naturalWidth || r.width));
    const loadUrl = (obj, revoke) => new Promise((resolve) => {
      const img = new Image(); let done = false, timer = 0;
      const finish = (r) => { if (done) return; done = true; if (timer) clearTimeout(timer); if (revoke) { try { URL.revokeObjectURL(obj); } catch (e) { /* ignore */ } } resolve(r); };
      timer = setTimeout(() => { finish(null); try { img.src = ''; } catch (e) { /* ignore */ } }, 8000); img.onload = () => finish(img); img.onerror = () => finish(null);
      try { if (revoke) img.decoding = 'async'; else img.crossOrigin = 'anonymous'; img.src = obj; } catch (e) { finish(null); }
    });
    const loadBlob = (blob) => { let obj = ''; try { obj = URL.createObjectURL(blob); } catch (e) { return Promise.resolve(null); } return loadUrl(obj, true); };
    // blob → ImageBitmap（不受页面 CSP img-src / blob: 限制，不污染画布）；不可用或失败再退回 objectURL + <img>
    const decodeBlob = (blob) => {
      if (!blob || !(blob.size > 0)) return Promise.resolve(null);
      const viaUrl = () => loadBlob(blob);
      if (typeof createImageBitmap !== 'function') return viaUrl();
      return Promise.resolve().then(() => createImageBitmap(blob)).then((bmp) => (usable(bmp) ? bmp : viaUrl()), viaUrl);
    };
    const typeOf = (headers, u) => {
      const m = /content-type:\s*([^\r\n;]+)/i.exec(String(headers || '')); if (m && /^image\//i.test(m[1].trim())) return m[1].trim();
      const e = /\.(png|webp|gif|jpe?g)(?=$|[?#])/i.exec(u) || /[?&]format=(png|webp|gif|jpe?g)/i.exec(u);
      return e ? 'image/' + e[1].toLowerCase().replace('jpg', 'jpeg') : '';
    };
    const activeReqs = new Set();
    const abortAll = () => {
      for (const req of activeReqs) { try { if (req && isFn(req.abort)) req.abort(); } catch (e) { /* ignore */ } }
      activeReqs.clear();
    };
    const viaGM = (u) => new Promise((resolve) => {
      if (!isFn(GM_xmlhttpRequest)) { resolve(null); return; }
      let settled = false, req = null;
      const finish = (r) => { if (!settled) { settled = true; if (req) activeReqs.delete(req); resolve(r); } };
      try {
        req = GM_xmlhttpRequest({ method: 'GET', url: u, responseType: 'arraybuffer', timeout: 8000,
          onload: (res) => {
            try {
              const ok = res && (res.status === 0 || (res.status >= 200 && res.status < 300)) && res.response;
              if (!ok) { diagnose('shot-gm-status', 'HTTP ' + (res && res.status) + ' ' + u); finish(null); return; }
              const buf = res.response, blob = buf instanceof Blob ? buf : new Blob([buf], { type: typeOf(res.responseHeaders, u) });
              decodeBlob(blob).then(finish, () => finish(null));
            } catch (e) { diagnose('shot-gm-decode', e); finish(null); }
          },
          onerror: () => { diagnose('shot-gm-error', u); finish(null); }, ontimeout: () => { diagnose('shot-gm-timeout', u); finish(null); }, onabort: () => finish(null) });
        if (req && !settled) activeReqs.add(req);
      } catch (e) { diagnose('shot-gm-throw', e); finish(null); }
    });
    const viaFetch = (u) => {
      if (typeof fetch !== 'function') return Promise.resolve(null);
      let ctl = null, timer = 0; try { ctl = typeof AbortController === 'function' ? new AbortController() : null; } catch (e) { ctl = null; }
      if (ctl) timer = setTimeout(() => { try { ctl.abort(); } catch (e) { /* ignore */ } }, 8000);
      return Promise.resolve().then(() => fetch(u, { mode: 'cors', credentials: 'omit', cache: 'force-cache', signal: ctl ? ctl.signal : undefined }))
        .then((r) => (r && r.ok ? r.blob() : null)).then((b) => decodeBlob(b))
        .catch((e) => { diagnose('shot-fetch', e); return null; }).then((r) => { if (timer) clearTimeout(timer); return r; });
    };
    // 候选：先试请求的（最高清）地址，再逐级降到 X 一定存在的较小尺寸，避免个别原图 / 400x400 404 时整张图缺失
    const candidates = []; const push = (u) => { if (u && candidates.indexOf(u) < 0) candidates.push(u); };
    push(src);
    if (/_400x400(?=\.|\?|$)/i.test(src)) { push(src.replace(/_400x400(?=\.|\?|$)/i, '_bigger')); push(src.replace(/_400x400(?=\.|\?|$)/i, '_normal')); }
    if (/[?&]name=orig\b/i.test(src)) { push(src.replace(/([?&]name=)orig\b/i, '$1large')); push(src.replace(/([?&]name=)orig\b/i, '$1medium')); push(src.replace(/([?&]name=)orig\b/i, '$1small')); }
    if (/^(data|blob):/i.test(src)) return loadUrl(src, false).then((r) => (usable(r) ? r : null));
    let cancelled = false; const step = (fn) => (r) => (usable(r) || cancelled ? r : fn());
    const attemptOne = (u) => (cancelled ? Promise.resolve(null) : viaGM(u).then(step(() => viaFetch(u))).then(step(() => loadUrl(u, false))).then((r) => (usable(r) ? r : null)));
    const run = candidates.reduce((p, u) => p.then((got) => (usable(got) ? got : attemptOne(u))), Promise.resolve(null));
    let dl = 0; const deadline = new Promise((resolve) => { dl = setTimeout(() => { cancelled = true; abortAll(); resolve(null); }, 22000); });
    return Promise.race([run, deadline]).then((r) => { clearTimeout(dl); cancelled = true; abortAll(); if (!usable(r)) diagnose('shot-image-failed', src); return usable(r) ? r : null; }, () => { clearTimeout(dl); cancelled = true; abortAll(); return null; });
  }
  // 圆角矩形：优先 ctx.roundRect，缺失时用轻量 arcTo 兜底
  function addRoundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    if (isFn(ctx.roundRect)) { ctx.roundRect(x, y, w, h, rr); return; }
    ctx.moveTo(x + rr, y); ctx.lineTo(x + w - rr, y); ctx.arcTo(x + w, y, x + w, y + rr, rr);
    ctx.lineTo(x + w, y + h - rr); ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    ctx.lineTo(x + rr, y + h); ctx.arcTo(x, y + h, x, y + h - rr, rr); ctx.lineTo(x, y + rr); ctx.arcTo(x, y, x + rr, y, rr); ctx.closePath();
  }
  const roundRectPath = (ctx, x, y, w, h, r) => { ctx.beginPath(); addRoundRect(ctx, x, y, w, h, r); };
  // 4 个互动统计小图标（16x16 线框）的紧凑路径数据表
  const STAT_ICON_PATHS = {
    reply: [['rr', 1, 2, 14, 11, 3.5], ['m', 4.5, 13], ['l', 4.5, 15.5], ['l', 8, 13]],
    retweet: [['m', 3.5, 6.5], ['l', 3.5, 4.5], ['l', 10.5, 4.5], ['m', 8.6, 2.2], ['l', 10.9, 4.5], ['l', 8.6, 6.8], ['m', 12.5, 9.5], ['l', 12.5, 11.5], ['l', 5.5, 11.5], ['m', 7.4, 9.2], ['l', 5.1, 11.5], ['l', 7.4, 13.8]],
    like: [['m', 8, 13], ['c', 1, 8.5, 1.5, 2, 5.5, 2], ['c', 7, 2, 8, 3, 8, 4], ['c', 8, 3, 9, 2, 10.5, 2], ['c', 14.5, 2, 15, 8.5, 8, 13], ['z']],
    views: [['m', 3.5, 13], ['l', 3.5, 9], ['m', 8, 13], ['l', 8, 4], ['m', 12.5, 13], ['l', 12.5, 7]],
  };
  function drawStatIcon(ctx, type, x, y, color) {
    const cmds = STAT_ICON_PATHS[type]; if (!cmds) return;
    ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath();
    for (const c of cmds) {
      const op = c[0];
      if (op === 'm') ctx.moveTo(x + c[1], y + c[2]); else if (op === 'l') ctx.lineTo(x + c[1], y + c[2]);
      else if (op === 'c') ctx.bezierCurveTo(x + c[1], y + c[2], x + c[3], y + c[4], x + c[5], y + c[6]);
      else if (op === 'z') ctx.closePath(); else if (op === 'rr') addRoundRect(ctx, x + c[1], y + c[2], c[3], c[4], c[5]);
    }
    ctx.stroke(); ctx.restore();
  }
  function firstCardChar(s) {
    const t = String(s == null ? '' : s).trim(); if (!t) return 'X';
    try { return Array.from(t)[0].toUpperCase(); } catch (e) { return t.charAt(0).toUpperCase(); }
  }
  function drawCover(ctx, img, x, y, w, h, radius) {
    const iw = img.naturalWidth || img.width || 0, ih = img.naturalHeight || img.height || 0; if (!iw || !ih) return;
    ctx.save(); roundRectPath(ctx, x, y, w, h, radius || 0); ctx.clip();
    const k = Math.max(w / iw, h / ih), dw = iw * k, dh = ih * k; ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh); ctx.restore();
  }
  // 纯 Canvas 2D 绘制，2x Retina
  function renderTweetCardCanvas(data, loadedMedia) {
    let canvas = null;
    try {
      data = data || {}; loadedMedia = loadedMedia || {}; const T = CARD_THEMES[data.theme] || CARD_THEMES.light;
      const SCALE = 2, OUTER_PAD = 24, CARD_W = 640, CARD_X = OUTER_PAD, CANVAS_W = CARD_W + OUTER_PAD * 2;
      const PAD = 24, CONTENT_X = CARD_X + PAD, CONTENT_W = CARD_W - PAD * 2;
      const FS = '-apple-system,"Segoe UI","Helvetica Neue",Arial,"PingFang SC","Microsoft YaHei",sans-serif';
      const F_NAME = `700 16px ${FS}`, F_HANDLE = `400 15px ${FS}`, F_TIME = `400 14px ${FS}`, F_BODY = `400 17px ${FS}`;
      const F_Q_AUTHOR = `700 14px ${FS}`, F_Q_TEXT = `400 15px ${FS}`, F_STAT = `400 13px ${FS}`, F_WM = `400 12px ${FS}`, F_AVATAR = `700 20px ${FS}`;
      canvas = document.createElement('canvas'); const mctx = canvas.getContext('2d'); if (!mctx) return canvas;
      let textLines = [], quoteLines = [];
      if (data.text) { mctx.font = F_BODY; textLines = wrapCardLines(mctx, data.text, CONTENT_W, 40); }
      if (data.quote && data.quote.text) { mctx.font = F_Q_TEXT; quoteLines = wrapCardLines(mctx, data.quote.text, CONTENT_W - 28, 4); }
      const bodyLineH = 26, quoteLineH = 22, mediaImgs = [], mediaCells = [];
      if (loadedMedia.images && loadedMedia.images.length) for (const im of loadedMedia.images) if (im && (im.naturalWidth || im.width)) mediaImgs.push(im);
      const hasVideo = !!(loadedMedia.hasVideo || data.hasVideo), GAP = 6; let mediaH = 0;
      if (mediaImgs.length) {
        const colW = Math.floor((CONTENT_W - GAP) / 2), cell = (img, x, y, w, h) => ({ img, x, y, w, h });
        if (mediaImgs.length === 1) {
          const iw = mediaImgs[0].naturalWidth || mediaImgs[0].width || 1, ih = mediaImgs[0].naturalHeight || mediaImgs[0].height || 1;
          const h1 = Math.max(140, Math.min(420, Math.round(CONTENT_W * (ih / iw))));
          mediaCells.push(cell(mediaImgs[0], CONTENT_X, 0, CONTENT_W, h1)); mediaH = h1;
        } else if (mediaImgs.length === 2) {
          mediaCells.push(cell(mediaImgs[0], CONTENT_X, 0, colW, 200), cell(mediaImgs[1], CONTENT_X + colW + GAP, 0, colW, 200)); mediaH = 200;
        } else if (mediaImgs.length === 3) {
          mediaCells.push(cell(mediaImgs[0], CONTENT_X, 0, colW, 398), cell(mediaImgs[1], CONTENT_X + colW + GAP, 0, colW, 196), cell(mediaImgs[2], CONTENT_X + colW + GAP, 196 + GAP, colW, 196)); mediaH = 398;
        } else {
          mediaCells.push(cell(mediaImgs[0], CONTENT_X, 0, colW, 196), cell(mediaImgs[1], CONTENT_X + colW + GAP, 0, colW, 196), cell(mediaImgs[2], CONTENT_X, 196 + GAP, colW, 196), cell(mediaImgs[3], CONTENT_X + colW + GAP, 196 + GAP, colW, 196)); mediaH = 196 * 2 + GAP;
        }
      }
      const AVATAR = 48, headerTop = OUTER_PAD + 20; let cursorY = headerTop + AVATAR;
      const textTop = cursorY + (textLines.length ? 12 : 0); if (textLines.length) cursorY = textTop + textLines.length * bodyLineH;
      let mediaTop = cursorY; if (mediaCells.length) { mediaTop = cursorY + 14; cursorY = mediaTop + mediaH; }
      let quoteTop = cursorY, quoteH = 0; if (quoteLines.length) { quoteTop = cursorY + 14; quoteH = 14 + 18 + 6 + quoteLines.length * quoteLineH + 12; cursorY = quoteTop + quoteH; }
      const footerTop = cursorY + 16, cardH = footerTop + 44 - OUTER_PAD, canvasH = cardH + OUTER_PAD * 2;
      canvas.width = Math.round(CANVAS_W * SCALE); canvas.height = Math.round(canvasH * SCALE);
      const ctx = canvas.getContext('2d'); if (!ctx) return canvas;
      ctx.scale(SCALE, SCALE); ctx.textBaseline = 'alphabetic'; ctx.fillStyle = T.outer; ctx.fillRect(0, 0, CANVAS_W, canvasH);
      ctx.save(); ctx.shadowColor = T.shadow; ctx.shadowBlur = 16; ctx.shadowOffsetY = 3; ctx.fillStyle = T.card;
      roundRectPath(ctx, CARD_X, OUTER_PAD, CARD_W, cardH, 16); ctx.fill(); ctx.restore();
      const avX = CONTENT_X, avY = headerTop, avatar = loadedMedia.avatar;
      if (avatar && (avatar.naturalWidth || avatar.width)) drawCover(ctx, avatar, avX, avY, AVATAR, AVATAR, AVATAR / 2);
      else {
        ctx.save(); ctx.beginPath(); ctx.arc(avX + AVATAR / 2, avY + AVATAR / 2, AVATAR / 2, 0, Math.PI * 2); ctx.closePath();
        ctx.fillStyle = T.accent; ctx.fill(); ctx.fillStyle = '#ffffff'; ctx.font = F_AVATAR; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(firstCardChar(data.displayName || data.handle || 'X'), avX + AVATAR / 2, avY + AVATAR / 2 + 1);
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.restore();
      }
      const nameX = CONTENT_X + AVATAR + 12, rightEdge = CONTENT_X + CONTENT_W, timeText = String(data.timeText || ''); let timeW = 0;
      if (timeText) { ctx.font = F_TIME; timeW = ctx.measureText(timeText).width; ctx.fillStyle = T.sub; ctx.textAlign = 'right'; ctx.fillText(fitCardText(ctx, timeText, 150), rightEdge, headerTop + 20); ctx.textAlign = 'left'; }
      const nameMaxW = (rightEdge - nameX) - (timeW ? Math.min(timeW, 150) + 12 : 0);
      ctx.font = F_NAME; ctx.fillStyle = T.text; ctx.fillText(fitCardText(ctx, String(data.displayName || data.handle || 'X'), Math.max(60, nameMaxW)), nameX, headerTop + 20);
      const handleText = String(data.handle || '');
      if (handleText) { ctx.font = F_HANDLE; ctx.fillStyle = T.sub; ctx.fillText(fitCardText(ctx, handleText, CONTENT_W - AVATAR - 12), nameX, headerTop + 42); }
      if (textLines.length) { ctx.font = F_BODY; ctx.fillStyle = T.text; ctx.textAlign = 'left'; textLines.forEach((line, i) => ctx.fillText(line, CONTENT_X, textTop + 20 + i * bodyLineH)); }
      for (const cell of mediaCells) drawCover(ctx, cell.img, cell.x, mediaTop + cell.y, cell.w, cell.h, 12);
      if (hasVideo && mediaCells.length) {
        const fc = mediaCells[0], cx = fc.x + fc.w / 2, cy = mediaTop + fc.y + fc.h / 2;
        ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, 28, 0, Math.PI * 2); ctx.closePath(); ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fill();
        ctx.beginPath(); ctx.moveTo(cx - 9, cy - 13); ctx.lineTo(cx + 14, cy); ctx.lineTo(cx - 9, cy + 13); ctx.closePath(); ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.restore();
      }
      if (quoteLines.length) {
        ctx.save(); ctx.fillStyle = T.quoteBg; roundRectPath(ctx, CONTENT_X, quoteTop, CONTENT_W, quoteH, 12); ctx.fill();
        ctx.strokeStyle = T.border; ctx.lineWidth = 1; roundRectPath(ctx, CONTENT_X + 0.5, quoteTop + 0.5, CONTENT_W - 1, quoteH - 1, 12); ctx.stroke();
        const qPad = 14, qAuthor = String((data.quote && data.quote.author) || '引用推文');
        ctx.font = F_Q_AUTHOR; ctx.fillStyle = T.text; ctx.fillText(fitCardText(ctx, qAuthor, CONTENT_W - qPad * 2), CONTENT_X + qPad, quoteTop + qPad + 12);
        ctx.font = F_Q_TEXT; ctx.fillStyle = T.sub; const qTextTop = quoteTop + qPad + 18 + 6;
        quoteLines.forEach((line, i) => ctx.fillText(line, CONTENT_X + qPad, qTextTop + 14 + i * quoteLineH)); ctx.restore();
      }
      ctx.save(); ctx.strokeStyle = T.border; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(CONTENT_X, footerTop + 0.5); ctx.lineTo(CONTENT_X + CONTENT_W, footerTop + 0.5); ctx.stroke(); ctx.restore();
      const statItems = [], statY = footerTop + 15; let statX = CONTENT_X;
      if (data.stats) for (const key of ['reply', 'retweet', 'like', 'views']) if (data.stats[key]) statItems.push({ icon: key, text: String(data.stats[key]) });
      ctx.font = F_STAT; ctx.fillStyle = T.sub;
      for (const item of statItems) {
        drawStatIcon(ctx, item.icon, statX, statY, T.sub); const tw = ctx.measureText(item.text).width;
        if (statX + 20 + tw > CONTENT_X + CONTENT_W - 120) break;
        ctx.fillText(item.text, statX + 20, statY + 13); statX += 20 + tw + 20;
      }
      const wmText = 'x.com/' + (handleText ? handleText.replace(/^@/, '') : ((data.meta && data.meta.user) || 'x'));
      ctx.font = F_WM; ctx.textAlign = 'right'; ctx.fillStyle = T.sub; ctx.globalAlpha = 0.75;
      ctx.fillText(wmText, CONTENT_X + CONTENT_W, footerTop + 28); ctx.globalAlpha = 1; ctx.textAlign = 'left';
    } catch (e) { /* 绘制异常时仍返回已创建的画布 */ }
    return canvas;
  }
  function downloadCardBlob(blob, filename) {
    try { clickAnchor(URL.createObjectURL(blob), filename || 'tweet-card.png', true); } catch (e) { /* ignore */ }
  }
  function shareTweetScreenshot(article, opts) {
    opts = opts || {}; const downloadOnly = !!opts.downloadOnly, btn = opts.btn || null;
    const setState = (state) => attempt(() => setBtnState(btn, state)); setState('busy');
    const fail = () => { setState('fail'); toast('推文截图生成失败'); return false; };
    return Promise.resolve().then(() => {
      const data = extractTweetCardData(article), urls = [data.avatarUrl || '', ...(data.images || [])];
      return Promise.all(urls.map((u) => (u ? fetchImageAsBitmap(u) : Promise.resolve(null)))).then((results) => {
        const loaded = { avatar: results[0] || null, images: results.slice(1), hasVideo: !!data.hasVideo }, canvas = renderTweetCardCanvas(data, loaded);
        for (const bmp of [loaded.avatar, ...loaded.images]) { try { if (bmp && isFn(bmp.close)) bmp.close(); } catch (e) { /* ignore */ } }
        return new Promise((resolve, reject) => {
          try {
            if (canvas && isFn(canvas.toBlob)) canvas.toBlob((blob) => { if (blob) resolve(blob); else reject(new Error('toBlob returned empty')); }, 'image/png');
            else reject(new Error('toBlob unavailable'));
          } catch (e) { reject(e); }
        }).then((blob) => ({ data, blob }));
      });
    }).then((res) => {
      const { data, blob } = res, fileName = buildName(data.meta, 'card', 'png');
      const fallbackDownload = (msg) => { downloadCardBlob(blob, fileName); toast(msg || '已保存推文截图 PNG'); setState('done'); };
      const canClipboard = !downloadOnly && typeof ClipboardItem !== 'undefined' && typeof navigator !== 'undefined' && navigator.clipboard && isFn(navigator.clipboard.write);
      if (!canClipboard) { fallbackDownload(); return false; }
      let clipPromise;
      try { clipPromise = navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); } catch (e) { clipPromise = Promise.reject(e); }
      return Promise.resolve(clipPromise).then(() => { toast('已复制推文截图到剪贴板，可直接粘贴分享'); setState('done'); return true; },
        () => { fallbackDownload('剪贴板写入被拒绝，已改为保存 PNG'); return false; });
    }, fail).catch(fail);
  }
  // ⑥ DOM 增量引擎
  let scanning = false, domObserver = null, pendingAddedRaf = 0, processingIncremental = false, queueOverflowed = false;
  let domObservedTargets = []; const pendingAdded = new Set(), overflowArts = new Set(), PENDING_LIMIT = 1000;
  let overflowNeedsLayout = false; // 溢出分支需补跑结构同步（measureNavWidth/apply/refreshTheme）
  let hiddenDirty = false;
  let layoutDirty = false;
  function tick() {
    if (document.hidden || scanning) { if (document.hidden) hiddenDirty = true; return; }
    if (activeBox && !activeBox.isConnected) hideFloatDl();
    scanning = true;
    try {
      measureNavWidth(); ensureStyle(); ensureHost(); apply(); scanDynamic(); setupDomObserver();
    } finally { scanning = false; }
  }
  // O(1) 判断脚本自身注入的节点（避免自激循环）
  const OWN_CLASSES = ['xui-act-tray', 'xui-copy-btn', 'xui-shot-btn', 'xui-dl-all'];
  function isOwnInjectedNode(node) {
    try {
      if (!node || node.nodeType !== 1) return false;
      if (node.id === 'xui-host' || node.id === 'xui-style' || (node.hasAttribute && node.hasAttribute('data-xui-own'))) return true;
      const cl = node.classList; if (!cl) return false; for (const c of OWN_CLASSES) if (cl.contains(c)) return true;
      return false;
    } catch (e) { return false; }
  }
  function scheduleIncrementalFlush() {
    if (pendingAddedRaf) return; pendingAddedRaf = raf(flushAddedNodes);
  }
  function processArticle(art) {
    if (!art || !art.isConnected) return;
    if (settings.hidePromoted || settings.hideAdVideoPosts || settings.blockAdVideoLinks) markPromo(art);
    syncActionButtonForArticle(art);
    if (settings.mediaGrid) applyMediaGridForArticle(art, settings.mediaScheme || 'grid');
    applyVideoFitForArticle(art);
  }
  // 增量处理新增节点：Set 去重 + 只处理新增 article / 媒体，零全页扫描、零滚动期布局读
  const COMBINED_QUERY = '[data-testid="primaryColumn"], [data-testid="sidebarColumn"], header[role="banner"], [role="tablist"], article[data-testid="tweet"], [data-app-frame], [data-app-frame-nav], main, aside, div[role="article"], article[role="article"], [id$="-attachments"], ' + INNER_SEEDS + ', ' + MEDIA_SEL;
  function flushAddedNodes() {
    pendingAddedRaf = 0; if (processingIncremental) return;
    const curU = currentUrl();
    if (lastUrl && curU && curU !== lastUrl) { lastUrl = curU; onRoute(); }
    if (domObservedTargets.some((t) => !t.isConnected)) attempt(() => setupDomObserver());
    if (settings.paused) { pendingAdded.clear(); overflowArts.clear(); overflowNeedsLayout = false; queueOverflowed = false; return; }
    const overflow = queueOverflowed; queueOverflowed = false;
    if (overflow) {
      let needLayout = overflowNeedsLayout || layoutDirty;
      overflowNeedsLayout = false; layoutDirty = false;
      for (const n of pendingAdded) {
        if (!n || !n.isConnected || isOwnInjectedNode(n)) continue;
        try {
          const a = isTweetEl(n) ? n : closestTweet(n);
          if (a && a.isConnected) overflowArts.add(a);
          if (n.matches && n.matches(INNER_SEEDS + ', [data-testid="primaryColumn"], [data-testid="sidebarColumn"], [data-app-frame], [data-app-frame-nav], main, aside')) needLayout = true;
          if (n.querySelectorAll) {
            for (const sub of queryTweets(n)) overflowArts.add(sub);
            if (n.querySelector(INNER_SEEDS + ', [data-testid="primaryColumn"], [data-testid="sidebarColumn"], [data-app-frame], [data-app-frame-nav], main, aside')) needLayout = true;
          }
        } catch (e) { /* ignore */ }
      }
      pendingAdded.clear();
      const arts = Array.from(overflowArts); overflowArts.clear(); processingIncremental = true;
      try {
        for (const art of arts) if (art && art.isConnected) processArticle(art);
        if (needLayout) { wideDirty = true; attempt(() => { markWideAncestors(); measureNavWidth(); apply(); refreshTheme(); }); }
      } catch (e) { /* ignore */ } finally { processingIncremental = false; }
      return;
    }
    const nodes = Array.from(pendingAdded); pendingAdded.clear();
    if (!nodes.length) {
      if (layoutDirty) { layoutDirty = false; wideDirty = true; attempt(() => { markWideAncestors(); apply(); refreshTheme(); }); }
      return;
    }
    processingIncremental = true;
    try {
      const arts = new Set(), boxes = new Set(); let sawPrimary = false, sawBanner = false, sawTablist = false, sawSidebar = false, sawSeed = false;
      for (const n of nodes) {
        try {
          if (!n || n.nodeType !== 1 || !n.isConnected || isOwnInjectedNode(n)) continue;
          const tag = n.tagName, tid = n.getAttribute('data-testid'), role = n.getAttribute('role');
          if (!n.firstElementChild && !tid && !role && tag !== 'ARTICLE' && tag !== 'HEADER' && tag !== 'MAIN' && tag !== 'ASIDE' && tag !== 'NAV') {
            const leafArt = closestTweet(n); if (leafArt) arts.add(leafArt);
            continue;
          }
          if (tid === 'primaryColumn' || tag === 'MAIN' || n.hasAttribute('data-app-frame')) sawPrimary = true;
          else if (tid === 'sidebarColumn' || tag === 'ASIDE') sawSidebar = true;
          else if ((tid === 'tweet' && tag === 'ARTICLE') || (role === 'article' && isTweetEl(n))) arts.add(n);
          else if (tid === 'tweetPhoto' || tid === 'videoPlayer' || tid === 'videoComponent') boxes.add(n);
          else if ((tag === 'HEADER' && role === 'banner') || n.hasAttribute('data-app-frame-nav') || tag === 'NAV') sawBanner = true;
          if (n.matches && n.matches(INNER_SEEDS)) sawSeed = true;
          if (role === 'tablist' || (n.closest && n.closest('[role="tablist"]'))) sawTablist = true;
          const parentArt = closestTweet(n); if (parentArt) arts.add(parentArt);
          if (n.firstElementChild && n.querySelectorAll) {
            for (const f of n.querySelectorAll(COMBINED_QUERY)) {
              const ftid = f.getAttribute('data-testid'), frole = f.getAttribute('role'), ftag = f.tagName;
              if (ftid === 'primaryColumn' || ftag === 'MAIN' || f.hasAttribute('data-app-frame')) sawPrimary = true;
              else if (ftid === 'sidebarColumn' || ftag === 'ASIDE') sawSidebar = true;
              else if ((ftid === 'tweet' && ftag === 'ARTICLE') || (frole === 'article' && isTweetEl(f))) arts.add(f);
              else if (ftid === 'tweetPhoto' || ftid === 'videoPlayer' || ftid === 'videoComponent') boxes.add(f);
              else if ((ftag === 'HEADER' && frole === 'banner') || f.hasAttribute('data-app-frame-nav')) sawBanner = true;
              else if (frole === 'tablist') sawTablist = true;
              if (f.id && /-attachments$/.test(f.id)) { const fa = closestTweet(f); if (fa) arts.add(fa); }
              if (f.matches && f.matches(INNER_SEEDS)) sawSeed = true;
            }
          }
        } catch (e) { /* ignore */ }
      }
      if (sawPrimary || sawSidebar || sawSeed || layoutDirty) {
        layoutDirty = false; wideDirty = true;
        attempt(() => { markWideAncestors(); apply(); refreshTheme(); });
      }
      if (sawBanner) attempt(() => { measureNavWidth(); apply(); });
      if (sawTablist) attempt(() => maybeDefaultFollowing());
      for (const b of boxes) attempt(() => { const a = closestTweet(b); if (a) arts.add(a); });
      if (!arts.size) return; for (const art of arts) attempt(() => processArticle(art));
    } finally { processingIncremental = false; }
  }
  function handleDomMutations(mutations) {
    if (processingIncremental || settings.paused) return;
    if (document.hidden) { hiddenDirty = true; return; }
    let addedAny = false;
    const watchedClasses = ['xui-wide-host', 'xui-wide-inner', 'xui-sidebar-host', 'xui-xds-main', 'xui-xds-aside', 'xui-xds-grid-outer', 'xui-xds-grid-inner'];
    for (const m of mutations) {
      if (m.type === 'attributes' && m.attributeName === 'class' && m.oldValue) {
        const oldVal = ' ' + m.oldValue + ' ';
        const cl = m.target && m.target.classList;
        if (cl) {
          for (const c of watchedClasses) {
            if (oldVal.indexOf(' ' + c + ' ') >= 0 && !cl.contains(c)) { layoutDirty = true; addedAny = true; }
          }
        }
        continue;
      }
      const removed = m.removedNodes;
      if (removed && removed.length) {
        for (const nd of removed) {
          if (!nd || nd.nodeType !== 1) continue;
          if (isOwnInjectedNode(nd)) {
            const art = m.target && closestTweet(m.target);
            if (art) { pendingAdded.add(art); addedAny = true; }
          } else if ((nd.matches && nd.matches('[data-testid="primaryColumn"], [data-testid="sidebarColumn"], [data-app-frame], main, aside')) ||
            (nd.querySelector && nd.querySelector('[data-testid="primaryColumn"], [data-testid="sidebarColumn"], [data-app-frame], main, aside'))) {
            layoutDirty = true; addedAny = true;
          }
        }
      }
      const list = m.addedNodes; if (!list || !list.length) continue;
      for (const nd of list) { if (!nd || nd.nodeType !== 1 || isOwnInjectedNode(nd)) continue; pendingAdded.add(nd); addedAny = true; }
    }
    if (pendingAdded.size > PENDING_LIMIT) {
      for (const n of pendingAdded) {
        if (!n || !n.isConnected) continue;
        try {
          const a = isTweetEl(n) ? n : closestTweet(n);
          if (a && a.isConnected) overflowArts.add(a);
          if (n.querySelectorAll) for (const sub of queryTweets(n)) overflowArts.add(sub);
        } catch (e) { /* ignore */ }
      }
      pendingAdded.clear(); queueOverflowed = true; overflowNeedsLayout = true; addedAny = true;
    }
    if (addedAny) scheduleIncrementalFlush();
  }
  // 只观察 #react-root / [data-app-frame] / #layers（main 与 body 仅在前者不存在时作兜底）
  function setupDomObserver() {
    try {
      if (typeof MutationObserver === 'undefined') return;
      const desired = [], rr = document.getElementById('react-root') || document.querySelector('[data-app-frame]'), ly = document.getElementById('layers'), main = document.querySelector('main[role="main"]') || document.querySelector('main');
      if (rr) desired.push(rr); else if (main) desired.push(main); if (ly && desired.indexOf(ly) < 0) desired.push(ly);
      if (!desired.length && document.body) desired.push(document.body); if (!desired.length) return;
      if (domObserver && desired.length === domObservedTargets.length && desired.every((t, i) => t === domObservedTargets[i])) return;
      if (!domObserver) domObserver = new MutationObserver(handleDomMutations);
      else {
        try { const recs = domObserver.takeRecords(); if (recs && recs.length) handleDomMutations(recs); } catch (e) { /* ignore */ }
        try { domObserver.disconnect(); } catch (e) { /* ignore */ }
      }
      domObservedTargets = desired;
      for (const target of desired) {
        try {
          domObserver.observe(target, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true });
        } catch (e) { /* ignore */ }
      }
    } catch (e) { /* ignore */ }
  }
  // ===========================================================================
  // ⑦ 声明式设置面板
  // ===========================================================================
  const CATS = [
    {
      id: 'read', icon: 'Aa', label: '阅读',
      desc: '整页字号、分区块倍率、行高与字重。拖动滑块即时生效。',
      items: [
        { kind: 'range', key: 'fontScale', label: '全局字号', desc: '85%–150% 等比缩放整页文字；快捷键 Alt+↑ / Alt+↓', min: 85, max: 150, step: 5, fmt: 'percent', search: '字号 字体 大小 font size scale 缩放 倍率' },
        { kind: 'chips', key: 'fontScale', label: '快捷字号档位', desc: '', options: [{ v: 100, label: '100%' }, { v: 115, label: '115%' }, { v: 130, label: '130%' }], search: '字号 快捷 预设 档位 preset chip 100 115 130' },
        { kind: 'sub', label: '分区块单独倍率' },
        { kind: 'region', key: 'timeline', label: '时间线主列', desc: '未开启时跟随全局字号', search: 'timeline 时间线 主列' },
        { kind: 'region', key: 'sidebar', label: '侧栏', desc: '未开启时跟随全局字号', search: 'sidebar 侧栏 侧边栏' },
        { kind: 'region', key: 'notifications', label: '通知页', desc: '未开启时跟随全局字号', search: 'notifications 通知' },
        { kind: 'region', key: 'modal', label: '弹窗 / 详情', desc: '默认保持原样 100%；开启后按下方倍率', search: 'modal 弹窗 详情 dialog' },
        { kind: 'range', key: 'lineHeight', label: '正文行高', desc: '只作用于推文正文', min: 1.3, max: 1.8, step: 0.05, fmt: 'lh', search: '行高 line height 间距' },
        { kind: 'switch', key: 'bold', label: '正文略加粗', desc: '推文正文使用更粗字重', search: '加粗 bold 字重 粗体' },
      ],
    },
    {
      id: 'width', icon: '↔', label: '宽度与布局',
      desc: '时间线宽度与页面布局精简。列宽为视觉 px，窗口过窄时自动收敛。',
      items: [
        { kind: 'range', key: 'colWidth', label: '时间线宽度', desc: '主列视觉宽度（600–1400px），窗口窄时自动收敛；快捷键 Alt+[ / Alt+]', min: 600, max: 1400, step: 10, fmt: 'px', search: '宽度 列宽 width column 时间线' },
        { kind: 'chips', key: 'colWidth', label: '快捷档位', desc: '', options: [{ v: 600, label: '原版 600' }, { v: 750, label: '舒适 750' }, { v: 900, label: '宽屏 900' }, { v: 1100, label: '广角 1100' }, { v: 1300, label: '超宽 1300' }], search: '宽度 快捷 预设 档位 preset chip 600 750 900 1100 1300' },
        { kind: 'range', key: 'layoutOffset', label: '水平居中偏移', desc: '适配 Edge 垂直标签栏或个人阅读习惯（负值偏左、正值偏右，自动限幅不溢出）', min: -400, max: 400, step: 5, fmt: 'offset', search: '居中 偏移 位置 垂直标签 左移 右移 offset center align' },
        { kind: 'chips', key: 'layoutOffset', label: '位置快捷档位', desc: '', options: [{ v: -120, label: '偏左 -120' }, { v: 0, label: '默认居中 0' }, { v: 100, label: '垂直标签 +100' }, { v: 180, label: '右移 +180' }], search: '位置 居中 垂直标签 快捷 预设 offset' },
        { kind: 'button', action: 'dragAlign', label: '可视化拖动对齐', desc: '收起面板并在页面顶部显示拖动手柄，直接左右拖动时间线实时对齐', search: '可视化 拖动 对齐 drag align 手柄 位置' },
        { kind: 'diag', key: 'colWidth', label: '列宽诊断', desc: '主列实际宽度与限制来源（拖动滑块时实时刷新）', search: '诊断 diag 列宽 宽度 限制 祖先 排查' },
        { kind: 'switch', key: 'hideTopBar', label: '取消顶栏吸顶', desc: '只取消吸顶（保留导航与返回键），不隐藏顶栏', search: '顶栏 topbar 吸顶 header 头部' },
        { kind: 'switch', key: 'noTimelineBorder', label: '去时间线边框', search: '边框 border 分隔线 线条' },
      ],
    },
    {
      id: 'denoise', icon: '⊘', label: '去噪',
      desc: '全部默认关闭；每个开关独立生效，失效只影响自身。',
      items: [
        { kind: 'sub', label: '一键预设' },
        { kind: 'button', action: 'presetClean', label: '清爽模式', desc: '隐藏推广 / 趋势 / 推荐 / 浏览量 / Grok 入口', search: '预设 preset 清爽 clean 一键 去噪' },
        { kind: 'button', action: 'presetMinimal', label: '极简模式', desc: '清爽模式基础上再隐藏搜索栏、取消顶栏吸顶、去时间线边框、屏蔽广告视频', search: '预设 preset 极简 minimal 一键 去噪' },
        { kind: 'sub', label: '推广 / 广告' },
        { kind: 'switch', key: 'hidePromoted', label: '隐藏推广帖', desc: '识别 Ad / Promoted / 推广 标签', search: '推广 广告 promoted ad 推广帖' },
        { kind: 'switch', key: 'blockAdVideoLinks', label: '阻止广告外链跳转', desc: '改为内嵌播放，不打开广告链接', search: '广告 外链 ad link 跳转 内嵌' },
        { kind: 'switch', key: 'hideAdVideoPosts', label: '隐藏带外链的广告视频帖', desc: '更激进，可能少见到部分视频', search: '广告视频 ad video 隐藏' },
        { kind: 'sub', label: '页面杂物' },
        { kind: 'switch', key: 'hideTrends', label: '隐藏右侧趋势栏', desc: '隐藏整个右侧栏（趋势 / 推荐 / 侧栏搜索），隐藏后主列可用宽度更大', search: '趋势 trends 右侧栏 侧栏' },
        { kind: 'switch', key: 'hideWhoToFollow', label: '隐藏「Who to follow / 为你推荐」', search: '推荐 who to follow 为你推荐 you might like' },
        { kind: 'switch', key: 'hideViewCount', label: '隐藏浏览量等虚荣数字', search: '浏览量 查看数 views 虚荣 数字' },
        { kind: 'switch', key: 'hideGrokCallsMoney', label: '隐藏 Grok / Calls / Money 入口', search: 'grok calls money 新入口' },
        { kind: 'switch', key: 'hideSearchBar', label: '隐藏搜索栏', desc: '谨慎：会同时隐藏页面顶部搜索', search: '搜索 search bar 搜索栏' },
      ],
    },
    {
      id: 'media', icon: '▦', label: '媒体与下载',
      desc: '多图按张数重排，右上角下载按钮可单独关闭。',
      items: [
        { kind: 'switch', key: 'downloadButtons', label: '显示媒体下载按钮', desc: '悬停图片 / 视频时出现，不干扰原点击与全屏', search: '下载 download 按钮 媒体' },
        { kind: 'switch', key: 'videoDownload', label: '流式视频直链下载', desc: '点击下载时按需解析（React Fiber / performance 资源）；仅 m3u8 时给直链+复制', search: '视频 video 流式 blob mse 直链 mp4 m3u8 下载' },
        { kind: 'switch', key: 'mediaGrid', label: '多图九宫格', desc: '仅 3 张及以上重排；1–2 张保持 X 原生。3 左大右两小 / 4 四宫格 / 5–9 九宫格', search: '九宫格 网格 grid 多图 布局 相册 media' },
        { kind: 'switch', key: 'copyButtons', label: '操作栏复制按钮', desc: '在推文操作栏加一个图标按钮：单击复制纯净链接（去 ?s=&t=），Shift+单击复制 Markdown 引用', search: '复制 copy 链接 分享 markdown 引用 clipboard 按钮' },
        { kind: 'switch', key: 'screenshotButton', label: '推文截图一键分享', desc: '操作栏加截图按钮：单击复制高清 PNG 到剪贴板，Shift+单击直接保存 PNG', search: '截图 分享 screenshot card png 卡片 图片' },
        { kind: 'seg', key: 'mediaScheme', label: '多图方案', desc: '方案 1 九宫格铺满；方案 2 首图大图；方案 3 紧凑封面（1px 小缝隙 + 16:9 横向比例，均 cover 无黑边）', search: '方案 布局 scheme contain cover 裁切 大图 缩略图', options: [{ v: 'grid', label: '九宫格' }, { v: 'feature', label: '大图优先' }, { v: 'compact', label: '紧凑封面' }] },
        { kind: 'text', key: 'filenamePrefix', label: '文件名前缀', placeholder: '可留空（默认无前缀）', desc: '命名：前缀_用户名_推文ID_序号.扩展名', search: '前缀 prefix 文件名 filename 命名' },
        { kind: 'note', label: '说明', text: '超过 9 张先铺满 9 格，点第 9 格「+N」展开；点图仍走 X 原生大图。流式视频（blob:/MSE）在点击下载时按需解析（零常驻监听），仅有 m3u8 时给直链+复制。无法识别的结构保持原样（自动降级）。', search: '媒体 布局 media layout 图片 视频 说明' },
      ],
    },
    {
      id: 'advanced', icon: '⋯', label: '高级',
      desc: '自定义样式与批量操作。批量操作会二次确认。',
      items: [
        { kind: 'switch', key: 'paused', label: '暂停脚本', desc: '临时移除全部注入效果（样式 / 列宽 / 九宫格 / 下载按钮），保留已保存的设置；也可用脚本菜单「暂停 / 恢复脚本」', search: '暂停 pause 恢复 resume 关闭 停用 disabled' },
        { kind: 'switch', key: 'debug', label: '诊断日志', desc: '在控制台记录被降级的异常，并保留最近 30 条诊断；默认关闭，不采集页面内容', search: '诊断 debug 日志 报错 排查 异常' },
        { kind: 'switch', key: 'inlineVideo', label: '视频内嵌播放', desc: '实验项，失败自动降级', search: '视频 video 内嵌 inline 实验' },
        { kind: 'switch', key: 'defaultFollowing', label: '默认停在 Following', desc: '实验项，失败自动降级', search: 'following 正在关注 默认 实验' },
        { kind: 'css', key: 'customCss', label: '自定义 CSS', desc: '追加在脚本样式之后，留空即禁用', placeholder: '例如：.r-1habvwh { color: red; }', search: '自定义 css custom 样式 兜底' },
        { kind: 'button', action: 'resetAll', label: '恢复全部默认', desc: '重置所有分类，并恢复按钮位置', danger: true, search: '重置 恢复 全部 reset 默认' },
        { kind: 'button', action: 'resetGear', label: '恢复按钮位置', desc: '把胶囊按钮移回默认右下角', search: '按钮 位置 胶囊 gear position 复位' },
        { kind: 'button', action: 'hideGear', label: '隐藏胶囊按钮', desc: '隐藏后可从脚本菜单「显示/隐藏设置按钮」恢复', search: '隐藏 按钮 hide capsule 收起' },
      ],
    },
  ]; const FIELD_KINDS = new Set(['switch', 'range', 'text', 'css', 'region', 'seg']);
  const FIELDS = [], CHIP_FIELDS = [];
  for (const cat of CATS) {
    for (const it of cat.items) {
      if (it.kind === 'chips') CHIP_FIELDS.push({ kind: 'chips', key: it.key, cat: cat.id, min: it.min, max: it.max, step: it.step, options: it.options });
      else if (FIELD_KINDS.has(it.kind)) FIELDS.push({ kind: it.kind, key: it.key, cat: cat.id, min: it.min, max: it.max, step: it.step, fmt: it.fmt, options: it.options });
    }
  }
  const CAT_FIELD_COUNT = {}; for (const f of FIELDS) CAT_FIELD_COUNT[f.cat] = (CAT_FIELD_COUNT[f.cat] || 0) + 1;
  const rowKey = (f) => `${f.kind}:${f.key}`;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function uiNum(v, min, max, def, step) {
    let n = typeof v === 'number' ? v : parseFloat(v); if (!isFinite(n)) return def;
    n = Math.max(min, Math.min(max, n)); if (step) n = Math.round(n / step) * step;
    return Math.round(n * 10000) / 10000;
  }
  function rowAttrs(it) {
    const hay = `${it.label} ${it.search || ''}${it.desc ? ' ' + it.desc : ''}`;
    let attrs = ` data-search="${esc(hay)}"`; if (it.kind === 'region') attrs += ` data-region="${it.key}"`;
    else if (it.kind === 'diag') attrs += ` data-diag="${it.key}"`; else if (it.key) attrs += ` data-key="${it.key}"`;
    return attrs;
  }
  const labelHtml = (it) => `<div class="xui-label"><div class="xui-ltext">${esc(it.label)}</div>` + (it.desc ? `<div class="xui-ldesc">${esc(it.desc)}</div>` : '') + '</div>';
  const revertBtn = (extra) => `<button class="xui-revert" type="button" title="恢复此项默认" aria-label="恢复此项默认"${extra || ''}>\u21ba</button>`;
  // 统一声明式行渲染分发器（取代 10 个独立 row*() 拼接函数）
  function renderRow(it) {
    const attrs = rowAttrs(it), label = labelHtml(it);
    switch (it.kind) {
      case 'sub': return `<div class="xui-sub">${esc(it.label)}</div>`;
      case 'note': return `<div class="xui-note" data-kind="note"${attrs}><strong>${esc(it.label)}</strong>\u3000${esc(it.text)}</div>`;
      case 'switch': return `<div class="xui-row" data-kind="switch"${attrs}>${label}<div class="xui-ctl"><label class="xui-switch"><input type="checkbox" class="xui-in"><span class="xui-track"></span></label>${revertBtn()}</div></div>`;
      case 'range': return `<div class="xui-row" data-kind="range"${attrs}>${label}<div class="xui-ctl"><input type="range" class="xui-range xui-in" min="${it.min}" max="${it.max}" step="${it.step}"><output class="xui-out"></output>${revertBtn()}</div></div>`;
      case 'region': return `<div class="xui-row xui-region" data-kind="region"${attrs}>${label}<div class="xui-ctl"><label class="xui-switch"><input type="checkbox" class="xui-ov" data-region="${it.key}"><span class="xui-track"></span></label><input type="range" class="xui-range xui-ovrange" data-region="${it.key}" min="85" max="150" step="5" disabled><output class="xui-out xui-ovout" data-region="${it.key}"></output>${revertBtn(` data-region="${it.key}"`)}</div></div>`;
      case 'text': return `<div class="xui-row" data-kind="text"${attrs}>${label}<div class="xui-ctl"><input type="text" class="xui-text xui-in" placeholder="${esc(it.placeholder || '')}">${revertBtn()}</div></div>`;
      case 'css': return `<div class="xui-row xui-row-block" data-kind="css"${attrs}><div class="xui-blockhead">${label}${revertBtn()}</div><textarea class="xui-css xui-in" placeholder="${esc(it.placeholder || '')}" spellcheck="false"></textarea></div>`;
      case 'seg': {
        const btns = (it.options || []).map((o) => `<button type="button" class="xui-segbtn" data-val="${esc(o.v)}">${esc(o.label)}</button>`).join('');
        return `<div class="xui-row" data-kind="seg"${attrs}>${label}<div class="xui-ctl"><div class="xui-seg">${btns}</div>${revertBtn()}</div></div>`;
      }
      case 'chips': {
        const btns = (it.options || []).map((o) => `<button type="button" class="xui-chip" data-val="${esc(o.v)}">${esc(o.label)}</button>`).join('');
        return `<div class="xui-row xui-row-block" data-kind="chips"${attrs}><div class="xui-blockhead">${label}</div><div class="xui-chips">${btns}</div></div>`;
      }
      case 'button': return `<div class="xui-row xui-row-block" data-kind="button"${attrs}><div class="xui-blockhead">${label}</div><div class="xui-actions"><button class="xui-btn${it.danger ? ' xui-danger' : ''}" type="button" data-action="${it.action}">${esc(it.label)}</button></div></div>`;
      case 'diag': return `<div class="xui-row xui-row-block" data-kind="diag"${attrs}><div class="xui-blockhead">${label}</div><div class="xui-diagval">正在读取…</div></div>`;
      default: return '';
    }
  }
  const catHtml = (cat) => `<section class="xui-cat" data-cat="${cat.id}" hidden><h3 class="xui-cathead">${esc(cat.label)}<span class="xui-catbadge" data-catbadge="${cat.id}"></span></h3>` +
    (cat.desc ? `<p class="xui-catdesc">${esc(cat.desc)}</p>` : '') + cat.items.map(renderRow).join('') + '</section>';
  const navHtml = () => CATS.map((c) => `<button class="xui-navitem" type="button" data-cat="${c.id}"><span class="xui-navicon">${esc(c.icon)}</span><span class="xui-navlabel">${esc(c.label)}</span><span class="xui-navbadge" data-navbadge="${c.id}"></span></button>`).join('');
  let hostEl = null, shadow = null, wrap = null; const el = { activeCat: 'read' }; const rowByEl = new WeakMap();
  const GEAR_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M9.405 1.05c-.413-1.4-2.397-1.4-2.81 0l-.1.34a1.464 1.464 0 0 1-2.105.872l-.31-.17c-1.283-.698-2.686.705-1.987 1.987l.169.311c.446.82.023 1.841-.872 2.105l-.34.1c-1.4.413-1.4 2.397 0 2.81l.34.1a1.464 1.464 0 0 1 .872 2.105l-.17.31c-.698 1.283.705 2.686 1.987 1.987l.311-.169a1.464 1.464 0 0 1 2.105.872l.1.34c.413 1.4 2.397 1.4 2.81 0l.1-.34a1.464 1.464 0 0 1 2.105-.872l.31.17c1.283.698 2.686-.705 1.987-1.987l-.169-.311a1.464 1.464 0 0 1 .872-2.105l.34-.1c1.4-.413 1.4-2.397 0-2.81l-.34-.1a1.464 1.464 0 0 1-.872-2.105l.17-.31c.698-1.283-.705-2.686-1.987-1.987l-.311.169a1.464 1.464 0 0 1-2.105-.872l-.1-.34zM8 10.93a2.929 2.929 0 1 1 0-5.86 2.929 2.929 0 0 1 0 5.858z"/></svg>';
  function buildUi() {
    const c = document.createElement('div'); c.className = 'xui-root'; c.setAttribute('data-theme', 'light');
    setSafeHtml(c, `<style>${UI_CSS}</style>` +
      `<button class="xui-capsule" type="button" title="X 界面设置（可拖动）" aria-label="X 界面设置"><span class="xui-capicon">${GEAR_ICON}</span><span>设置</span></button>` +
      `<button class="xui-float-dl" type="button" title="下载此媒体" aria-label="下载此媒体" hidden>${DL_ICON}</button>` +
      `<section class="xui-panel" role="dialog" aria-label="X 界面设置" hidden>` +
        `<header class="xui-phead"><div class="xui-title">X 界面优化<small>v${VERSION}</small></div><div class="xui-searchwrap"><input type="search" class="xui-search" placeholder="搜索设置项"></div><button class="xui-close" type="button" title="关闭" aria-label="关闭">\u00d7</button></header>` +
        `<nav class="xui-nav">${navHtml()}</nav>` +
        `<div class="xui-content"><div class="xui-empty" hidden>没有匹配的设置项<button class="xui-btn xui-empty-clear" type="button">清除搜索</button></div>${CATS.map(catHtml).join('')}</div>` +
        `<footer class="xui-pfoot"><button class="xui-btn xui-reset-cat" type="button">恢复默认（当前分类）</button><div class="xui-footright"><span class="xui-keys">Alt+, 面板 · Alt+[ ] 列宽 · Alt+↑↓ 字号</span><span class="xui-saved">已自动保存 · 即时生效</span>` +
        `<button class="xui-btn xui-export" type="button">导出设置</button><button class="xui-btn xui-import" type="button">导入设置</button><input type="file" class="xui-file" accept="application/json,.json" hidden></div></footer></section>`);
    return c;
  }
  function toast(msg) {
    try {
      if (!wrap) attempt(ensureHost);
      if (!wrap) return;
      const t = document.createElement('div'); t.className = 'xui-toast'; t.setAttribute('role', 'status'); t.textContent = msg; wrap.appendChild(t);
      requestAnimationFrame(() => t.classList.add('show'));
      setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 250); }, 2400);
    } catch (e) { /* ignore */ }
  }
  function fallbackCopy(txt, okMsg) {
    try {
      const i = document.createElement('textarea'); i.value = txt; i.style.cssText = 'position:fixed;opacity:0;left:-9999px;';
      document.body.appendChild(i); i.select(); document.execCommand('copy'); i.remove(); toast(okMsg || '已复制');
    } catch (e) { toast('复制失败，请手动选择文本'); }
  }
  function copyText(txt, okMsg) {
    const msg = okMsg || '已复制';
    try { const cb = navigator.clipboard; if (cb && isFn(cb.writeText)) { Promise.resolve(cb.writeText(txt)).then(() => toast(msg), () => fallbackCopy(txt, msg)); return; } } catch (e) { /* ignore */ }
    fallbackCopy(txt, msg);
  }
  let hlsBox = null;
  function ensureHlsBox() {
    attempt(ensureHost);
    if (!wrap) return null;
    if (!hlsBox || !hlsBox.isConnected) { hlsBox = document.createElement('div'); hlsBox.className = 'xui-hlsinfo'; wrap.appendChild(hlsBox); }
    return hlsBox;
  }
  function renderHlsModal(title, desc, url, btnsHtml, toastMsg, fallbackMsg, selectInput) {
    try {
      const box = ensureHlsBox();
      if (!box) { if (fallbackMsg) toast(fallbackMsg); return null; }
      box.__xuiMeta = null; box.__xuiIdx = 0; box.__xuiBtn = null; box.__xuiUrl = '';
      setSafeHtml(box, `<div class="xui-hlstitle">${esc(title)}</div><div class="xui-hlsdesc">${esc(desc)}</div><div class="xui-hlsrow"><input class="xui-hlsurl" type="text" readonly spellcheck="false"><button class="xui-btn xui-hlscopy" type="button">复制</button>${btnsHtml}<button class="xui-btn xui-hlsclose" type="button">关闭</button></div>`);
      const inp = box.querySelector('.xui-hlsurl');
      if (inp) { inp.value = url; if (selectInput) { try { inp.focus(); inp.select(); } catch (e) { /* ignore */ } } }
      if (toastMsg) toast(toastMsg);
      return box;
    } catch (e) { if (fallbackMsg) try { toast(fallbackMsg); } catch (e2) { /* ignore */ } return null; }
  }
  function showHlsInfo(url, desc) {
    renderHlsModal(
      '该视频是流式（HLS），没有直连 mp4',
      desc || '可用 ffmpeg / Gopeed / N_m3u8DL-RE 等外部工具下载下面的 m3u8；或复制到播放器。',
      url,
      '<button class="xui-btn xui-hlscmd" type="button">复制 ffmpeg 命令</button>',
      '该视频为 HLS，已给出 m3u8 直链',
      '该视频为 HLS 流式，m3u8 直链：' + url,
      true
    );
  }
  function showUrlFallback(url, reason) {
    const safe = safeMediaUrl(url) || '';
    renderHlsModal(
      '下载失败，已保留直链',
      reason || '无法自动保存，请复制直链或手动打开下载。',
      url,
      safe ? '<a class="xui-btn xui-hlsopen" target="_blank" rel="noopener" href="' + esc(safe) + '">打开链接</a>' : '',
      '',
      '下载失败：' + (reason || '') + '，直链：' + url,
      false
    );
  }
  function showHlsAudioChoice(masterUrl, meta, idx, btn) {
    const box = renderHlsModal(
      '该视频是音画分离（独立音频轨）',
      '为避免静默产出无声视频，请用下面最高清 master m3u8 配合外部工具下载；也可只下载视频轨（无音频）。',
      masterUrl,
      '<button class="xui-btn xui-hlscmd" type="button">复制 ffmpeg 命令</button><button class="xui-btn xui-hlsvideodl" type="button">仅下载视频轨</button>',
      'HLS 为音画分离流，已给出 master 与选项',
      '该 HLS 为音画分离流，master：' + masterUrl,
      true
    );
    if (box) { box.__xuiMeta = meta; box.__xuiIdx = idx; box.__xuiBtn = btn; box.__xuiUrl = masterUrl; }
  }
  function startHlsVideoOnlyDownload(url, meta, idx, btn) {
    if (typeof GM_xmlhttpRequest !== 'function') { showHlsInfo(url); return; }
    const report = (s) => setBtnState(btn, s); report('busy');
    downloadHlsVideoOnly(url, { meta: meta, idx: idx, onState: report }, (d, t) => toast(`HLS 视频分片 ${d}/${t}`)).then(() => { report('done'); }, (err) => {
      report('fail'); toast('HLS 视频轨下载失败：' + ((err && err.message) || err)); showHlsInfo(url);
    });
  }
  const GEAR_MARGIN = 16; let suppressGearClick = false, suppressGearTimer = 0;
  function gearSize() {
    const r = hostEl ? hostEl.getBoundingClientRect() : null, u = Math.max(0.85, Math.min(1.5, settings.fontScale / 100));
    return { w: (r && r.width) || Math.round(96 * u), h: (r && r.height) || Math.round(38 * u) };
  }
  function gearBounds() {
    const s = gearSize(), vw = viewportW(), vh = viewportH(), right = Math.max(0, vw - s.w - GEAR_MARGIN), bottom = Math.max(0, vh - s.h - GEAR_MARGIN);
    return { left: Math.min(GEAR_MARGIN, right), top: Math.min(GEAR_MARGIN, bottom), right, bottom };
  }
  function applyFloatingPosition() {
    if (!hostEl) return; const pos = settings.gearPos;
    if (!pos || !isFinite(pos.x) || !isFinite(pos.y)) { hostEl.style.left = ''; hostEl.style.top = ''; hostEl.style.right = '20px'; hostEl.style.bottom = '20px'; return; }
    const b = gearBounds(), cp = (n) => Math.max(0, Math.min(1, n));
    hostEl.style.left = `${b.left + cp(pos.x) * (b.right - b.left)}px`; hostEl.style.top = `${b.top + cp(pos.y) * (b.bottom - b.top)}px`; hostEl.style.right = 'auto'; hostEl.style.bottom = 'auto';
  }
  function saveGearPosFromDom() {
    try {
      const b = gearBounds(), left = parseFloat(hostEl.style.left), top = parseFloat(hostEl.style.top);
      if (!isFinite(left) || !isFinite(top)) return;
      settings.gearPos = { x: (left - b.left) / Math.max(1, b.right - b.left), y: (top - b.top) / Math.max(1, b.bottom - b.top) }; save();
    } catch (e) { /* ignore */ }
  }
  const resetGearPosition = () => { settings.gearPos = null; save(); applyFloatingPosition(); };
  const applyGearVisibility = () => attempt(() => { if (el.gear) el.gear.hidden = !!settings.gearHidden; });
  function setupGearDrag() {
    if (!el.gear) return; let drag = null;
    const move = (left, top, bounds) => {
      const b = bounds || gearBounds(), l = Math.max(b.left, Math.min(b.right, left)), t = Math.max(b.top, Math.min(b.bottom, top));
      hostEl.style.left = l + 'px'; hostEl.style.top = t + 'px'; hostEl.style.right = 'auto'; hostEl.style.bottom = 'auto';
    };
    el.gear.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.isPrimary === false) return; const r = hostEl.getBoundingClientRect();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: r.left, top: r.top, moved: false, bounds: gearBounds() };
      suppressGearClick = false; try { el.gear.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    el.gear.addEventListener('pointermove', (e) => {
      if (!drag || drag.id !== e.pointerId) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved) { if (Math.sqrt(dx * dx + dy * dy) < 6) return; drag.moved = true; el.gear.setAttribute('data-dragging', 'true'); }
      move(drag.left + dx, drag.top + dy, drag.bounds); e.preventDefault();
    });
    const finish = () => {
      if (!drag) return; const moved = drag.moved; drag = null; el.gear.removeAttribute('data-dragging');
      if (!moved) return;
      suppressGearClick = true; if (suppressGearTimer) { try { clearTimeout(suppressGearTimer); } catch (e) { /* ignore */ } }
      suppressGearTimer = setTimeout(() => { suppressGearClick = false; suppressGearTimer = 0; }, 300); saveGearPosFromDom(); positionPanel();
    }; el.gear.addEventListener('pointerup', (e) => { if (drag && e.pointerId === drag.id) finish(); });
    el.gear.addEventListener('pointercancel', () => { drag = null; el.gear.removeAttribute('data-dragging'); suppressGearClick = false; });
    el.gear.addEventListener('lostpointercapture', (e) => { if (drag && e.pointerId === drag.id) finish(); });
  }
  function ensureHost() {
    if (hostEl && hostEl.isConnected && el.panel && wrap && wrap.isConnected) return;
    if (!document.body) return; let host = document.getElementById('xui-host');
    if (!host) {
      host = document.createElement('div'); host.id = 'xui-host'; host.style.cssText = 'all:initial;position:fixed;right:20px;bottom:20px;z-index:2147483647;';
      const sh = host.attachShadow({ mode: 'open' }), root = buildUi();
      sh.appendChild(root); document.body.appendChild(host);
      hostEl = host; shadow = sh; wrap = root; lastTheme = null; el.mounted = false;
    } else {
      hostEl = host; try { shadow = host.shadowRoot; } catch (e) { shadow = null; }
      if (!wrap || !wrap.isConnected) { wrap = shadow ? shadow.querySelector('.xui-root') : null; el.mounted = false; }
    }
    if (wrap && !el.mounted) mountUi(); refreshTheme();
  }
  const rectsOverlap = (a, b) => !!(a && b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom);
  function positionPanel() {
    try {
      if (!el.panel || el.panel.hidden) return;
      const vw = viewportW(), vh = viewportH(), m = 8, gap = 10, pw = el.panel.offsetWidth || 520, ph = el.panel.offsetHeight || Math.min(vh * 0.8, 760);
      const r = el.gear && !el.gear.hidden ? hostEl.getBoundingClientRect() : null;
      const clampL = (v) => Math.max(m, Math.min(v, vw - pw - m)), clampT = (v) => Math.max(m, Math.min(v, vh - ph - m));
      const cands = r && r.width ? [{ left: clampL(r.right - pw), top: clampT(r.top - ph - gap) }, { left: clampL(r.left - pw - gap), top: clampT(r.top - ph - gap) }, { left: clampL(r.right - pw), top: clampT(r.bottom + gap) }]
        : [{ left: clampL(vw - pw - 16), top: clampT(vh - ph - 16) }]; let pick = cands[0];
      for (const c of cands) if (!r || !r.width || !rectsOverlap({ left: c.left, top: c.top, right: c.left + pw, bottom: c.top + ph }, r)) { pick = c; break; }
      el.panel.style.left = Math.round(pick.left) + 'px'; el.panel.style.top = Math.round(pick.top) + 'px';
    } catch (e) { /* ignore */ }
  }
  const isFocused = (node) => attempt(() => (shadow && shadow.activeElement === node) || (wrap && wrap.activeElement === node), false);
  function fmtVal(f, v) {
    if (f.fmt === 'percent') return Math.round(v) + '%';
    if (f.fmt === 'px') return Math.round(v) + 'px';
    if (f.fmt === 'offset') { const n = Math.round(v); return n > 0 ? `+${n}px` : `${n}px`; }
    return f.fmt === 'lh' ? Number(v).toFixed(2) : String(v);
  }
  // ---- 可视化拖动对齐 HUD（Shadow DOM 内，零页面 transform） ----
  let alignHud = null, alignGuide = null, alignOrigOffset = 0;
  function updateAlignHudVal(o) {
    if (!alignHud) return;
    const valEl = alignHud.querySelector('.xui-align-val'); if (!valEl) return;
    const want = Math.round(settings.layoutOffset || 0);
    const fmt = (n) => (n > 0 ? `+${n}px` : `${n}px`);
    valEl.textContent = (o && Math.abs(o.eff - want) > 1) ? `${fmt(want)}（上限 ${fmt(o.eff)}）` : fmt(want);
  }
  function closeDragAlign(commit) {
    if (!alignHud && !alignGuide) return false;
    if (alignHud) { try { alignHud.remove(); } catch (e) { /* ignore */ } alignHud = null; }
    if (alignGuide) { try { alignGuide.remove(); } catch (e) { /* ignore */ } alignGuide = null; }
    if (commit) {
      save(); apply(); syncUi();
      const n = Math.round(settings.layoutOffset || 0);
      toast(`已保存水平偏移 ${n > 0 ? '+' : ''}${n}px`);
    } else {
      settings.layoutOffset = alignOrigOffset;
      apply(); syncUi();
    }
    return true;
  }
  function openDragAlign() {
    attempt(ensureHost); if (!wrap) return;
    if (alignHud) { updateAlignHudVal(); return; }
    alignOrigOffset = settings.layoutOffset;
    closeSettingsPanel();
    alignGuide = document.createElement('div'); alignGuide.className = 'xui-align-guide'; alignGuide.setAttribute('aria-hidden', 'true');
    alignHud = document.createElement('div'); alignHud.className = 'xui-align-hud';
    setSafeHtml(alignHud, '<span class="xui-align-grip" title="按住左右拖动实时对齐">↔ 左右拖动对齐</span><span class="xui-align-val">0px</span><button class="xui-btn xui-align-reset" type="button">重置 0</button><button class="xui-btn xui-align-cancel" type="button">取消</button><button class="xui-btn xui-align-save" type="button">保存</button>');
    wrap.appendChild(alignGuide); wrap.appendChild(alignHud);
    const grip = alignHud.querySelector('.xui-align-grip');
    if (grip) {
      let dragging = false, startX = 0, startOff = 0;
      grip.addEventListener('pointerdown', (e) => {
        if (e.button && e.button !== 0) return;
        dragging = true; startX = e.clientX || 0; startOff = settings.layoutOffset || 0;
        try { if (isFn(grip.setPointerCapture)) grip.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        e.preventDefault();
      });
      grip.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const dx = (e.clientX || 0) - startX;
        settings.layoutOffset = clampNum(Math.round((startOff + dx) / 5) * 5, -400, 400, 0);
        previewApply(); updateAlignHudVal(syncViewportVars(document.documentElement));
      });
      const end = () => { dragging = false; };
      grip.addEventListener('pointerup', end); grip.addEventListener('pointercancel', end);
    }
    alignHud.querySelector('.xui-align-reset').addEventListener('click', () => {
      settings.layoutOffset = 0; previewApply(); updateAlignHudVal(syncViewportVars(document.documentElement));
    });
    alignHud.querySelector('.xui-align-cancel').addEventListener('click', () => closeDragAlign(false));
    alignHud.querySelector('.xui-align-save').addEventListener('click', () => closeDragAlign(true));
    updateAlignHudVal(syncViewportVars(document.documentElement));
  }
  const isChanged = (f) => (f.kind === 'region' ? settings.overrides[f.key] != null : settings[f.key] !== DEFAULTS[f.key]);
  function revertField(f) { if (f.kind === 'region') settings.overrides[f.key] = null; else settings[f.key] = deepCopy(DEFAULTS[f.key]); persistApply(f.key); }
  const rowEntryOf = (target) => { const row = target && target.closest ? target.closest('.xui-row') : null; return row ? rowByEl.get(row) : null; };
  // ---- 单一事件委托：click / input / change 全部挂在 wrap（Shadow DOM 根）----
  function onWrapClick(e) {
    const t = e.target; if (!t || !t.closest) return;
    if (t.closest('.xui-capsule')) { if (suppressGearClick) { suppressGearClick = false; e.preventDefault(); e.stopPropagation(); return; } if (el.panel.hidden) openSettingsPanel(); else closeSettingsPanel(); return; }
    if (t.closest('.xui-close')) { closeSettingsPanel(); return; }
    if (t.closest('.xui-export')) { exportJson(); return; }
    if (t.closest('.xui-import')) { if (el.file) el.file.click(); return; }
    if (t.closest('.xui-reset-cat')) { resetCategory(el.activeCat); return; }
    if (t.closest('.xui-empty-clear')) { el.search.value = ''; filterSettings(); try { el.search.focus(); } catch (err) { /* ignore */ } return; }
    const nav = t.closest('.xui-navitem');
    if (nav) { el.search.value = ''; setActiveCat(nav.getAttribute('data-cat')); filterSettings(); return; }
    const hls = t.closest('.xui-hlsinfo');
    if (hls) {
      const inp = hls.querySelector('.xui-hlsurl'), val = inp ? inp.value : '';
      if (t.closest('.xui-hlscopy')) copyText(val, '已复制 m3u8 直链');
      else if (t.closest('.xui-hlscmd')) copyText(`ffmpeg -i "${val}" -c copy output.mp4`, '已复制 ffmpeg 命令');
      else if (t.closest('.xui-hlsvideodl')) {
        const u = val || hls.__xuiUrl || ''; const meta = hls.__xuiMeta || { user: 'video', id: 'hls' }, idx = hls.__xuiIdx || 1, btn = hls.__xuiBtn || null;
        hls.remove(); hlsBox = null; if (u) startHlsVideoOnlyDownload(u, meta, idx, btn);
      }
      else if (t.closest('.xui-hlsclose')) { hls.remove(); hlsBox = null; } return;
    }
    const rev = t.closest('.xui-revert');
    if (rev) { const entry = rowEntryOf(rev); if (entry && entry.item) revertField(entry.item); return; }
    const seg = t.closest('.xui-segbtn');
    if (seg) { const entry = rowEntryOf(seg); if (entry && entry.item) { settings[entry.item.key] = seg.getAttribute('data-val'); persistApply(entry.item.key); } return; }
    const chip = t.closest('.xui-chip');
    if (chip) {
      const entry = rowEntryOf(chip);
      if (entry && entry.item) { const f = entry.item, v = parseFloat(chip.getAttribute('data-val')); if (isFinite(v)) { settings[f.key] = uiNum(v, f.min == null ? 0 : f.min, f.max == null ? 1e9 : f.max, DEFAULTS[f.key], f.step); persistApply(f.key); } }
      return;
    }
    const act = t.closest('[data-action]'); if (act) handleAction(act.getAttribute('data-action'));
  }
  function onWrapInput(e) {
    const t = e.target; if (!t) return;
    if (t.classList.contains('xui-search')) { filterSettings(); return; }
    if (t.classList.contains('xui-file')) return; const entry = rowEntryOf(t); if (!entry || !entry.item) return;
    const f = entry.item;
    if (t.classList.contains('xui-ovrange')) { settings.overrides[f.key] = uiNum(t.value, 85, 150, f.key === 'modal' ? 100 : settings.fontScale, 5); previewApply(); }
    else if (t.classList.contains('xui-range')) { settings[f.key] = uiNum(t.value, f.min, f.max, DEFAULTS[f.key], f.step); previewApply(); }
    else if (t.classList.contains('xui-text')) { settings[f.key] = t.value; save(); syncUi(); }
    else if (t.classList.contains('xui-css')) { settings[f.key] = t.value; if (entry.timer) clearTimeout(entry.timer); entry.timer = setTimeout(() => { entry.timer = 0; save(); ensureStyle(); syncUi(); }, 300); }
  }
  function onWrapChange(e) {
    const t = e.target; if (!t) return;
    if (t.classList.contains('xui-file')) { importJson(); return; }
    const entry = rowEntryOf(t); if (!entry || !entry.item) return; const f = entry.item;
    if (t.classList.contains('xui-ov')) {
      const base = f.key === 'modal' ? 100 : settings.fontScale;
      settings.overrides[f.key] = t.checked ? uiNum(settings.overrides[f.key] != null ? settings.overrides[f.key] : base, 85, 150, base, 5) : null; persistApply(f.key); return;
    }
    if (t.classList.contains('xui-ovrange')) { const base = f.key === 'modal' ? 100 : settings.fontScale; settings.overrides[f.key] = uiNum(t.value, 85, 150, base, 5); persistApply(f.key); return; }
    if (t.classList.contains('xui-range')) { settings[f.key] = uiNum(t.value, f.min, f.max, DEFAULTS[f.key], f.step); persistApply(f.key); return; }
    if (f.kind === 'switch') { if (f.key === 'paused') { setPaused(!!t.checked); return; } settings[f.key] = !!t.checked; persistApply(f.key); }
  }
  function handleAction(a) {
    if (a === 'resetAll') resetAll(); else if (a === 'presetClean' || a === 'presetMinimal') applyPreset(a);
    else if (a === 'resetGear') { resetGearPosition(); toast('胶囊按钮已恢复默认位置'); }
    else if (a === 'dragAlign') openDragAlign();
    else if (a === 'hideGear') { settings.gearHidden = true; save(); applyGearVisibility(); toast('胶囊按钮已隐藏；可从脚本菜单「显示/隐藏设置按钮」恢复'); }
  }
  function setActiveCat(id) {
    if (!el.cats || !el.cats[id]) return;
    el.activeCat = id; if (settings.lastCat !== id) { settings.lastCat = id; save(); }
    for (const c of CATS) { if (el.cats[c.id]) el.cats[c.id].hidden = c.id !== id; if (el.navItems[c.id]) el.navItems[c.id].setAttribute('data-active', c.id === id ? 'true' : 'false'); }
    updateResetLabel(); attempt(() => updateColDiag());
  }
  function updateResetLabel() {
    if (!el.footReset) return; const cat = CATS.find((c) => c.id === el.activeCat);
    if (cat) el.footReset.textContent = `恢复默认（${cat.label} · ${CAT_FIELD_COUNT[cat.id] || 0} 项）`;
  }
  function changedCount(catId) { let n = 0; for (const f of FIELDS) if (f.cat === catId && isChanged(f)) n++; return n; }
  const currentBadgeMode = () => (String((el.search && el.search.value) || '').trim() ? 'search' : 'changed');
  function updateBadges(mode) {
    if (!el.cats) return;
    for (const cat of CATS) {
      const sec = el.cats[cat.id], n = changedCount(cat.id);
      const text = mode === 'search' ? (parseInt((sec && sec.getAttribute('data-hits')) || '0', 10) > 0 ? '含匹配' : '') : (n > 0 ? '改' + n : '');
      const nb = el.navBadges[cat.id], cb = el.catBadges[cat.id];
      if (nb) nb.textContent = text; if (cb) cb.textContent = text;
    }
  }
  // syncUi / syncOutputs 全部走 rowMap 缓存引用，零重复 querySelector
  function syncUi() {
    if (!wrap || !el.rows) return;
    try { wrap.style.setProperty('--xui-ui-gs', String(Math.max(0.85, Math.min(1.5, settings.fontScale / 100)))); } catch (e) { /* ignore */ }
    for (const f of FIELDS) {
      const entry = el.rows.get(rowKey(f)); if (!entry) continue;
      entry.row.classList.toggle('xui-changed', isChanged(f));
      if (f.kind === 'region') {
        const v = settings.overrides[f.key]; if (entry.ov) entry.ov.checked = v != null;
        if (entry.rng) { entry.rng.disabled = v == null; entry.rng.value = v != null ? v : (f.key === 'modal' ? 100 : settings.fontScale); }
        if (entry.out) entry.out.textContent = regionOutText(f, v);
      } else if (f.kind === 'seg') {
        for (const btn of entry.segs || []) btn.setAttribute('data-active', String(settings[f.key]) === btn.getAttribute('data-val') ? 'true' : 'false');
      } else if (entry.input) {
        if (f.kind === 'switch') entry.input.checked = !!settings[f.key];
        else if (f.kind === 'range') { entry.input.value = settings[f.key]; if (entry.out) entry.out.textContent = fmtVal(f, settings[f.key]); }
        else if (!isFocused(entry.input)) entry.input.value = settings[f.key] || '';
      }
    }
    for (const f of CHIP_FIELDS) {
      const entry = el.rows.get(rowKey(f)); if (!entry) continue;
      for (const btn of entry.chips || []) btn.setAttribute('data-active', String(settings[f.key]) === btn.getAttribute('data-val') ? 'true' : 'false');
    }
    updateBadges(currentBadgeMode());
  }
  function filterSettings() {
    if (!el.cats || !wrap || !el.searchRows) return;
    const q = String((el.search && el.search.value) || '').trim().toLowerCase(), tokens = q ? q.split(/\s+/).filter(Boolean) : [], searching = tokens.length > 0, hitsByCat = {};
    for (const r of el.searchRows) {
      const hit = !searching || tokens.every((tk) => r.hay.indexOf(tk) >= 0);
      r.row.hidden = !hit; r.row.classList.toggle('xui-hit', searching && hit);
      if (hit) hitsByCat[r.cat] = (hitsByCat[r.cat] || 0) + 1;
    }
    let totalHits = 0;
    for (const cat of CATS) {
      const sec = el.cats[cat.id]; if (!sec) continue; const hits = hitsByCat[cat.id] || 0; totalHits += hits;
      sec.setAttribute('data-hits', String(hits)); sec.hidden = searching ? hits === 0 : cat.id !== el.activeCat;
    }
    for (const s of el.subs) { let any = false; for (const row of s.rows) if (!row.hidden) { any = true; break; } s.sub.hidden = searching ? !any : false; }
    if (el.empty) el.empty.hidden = !(searching && totalHits === 0); updateBadges(searching ? 'search' : 'changed');
    attempt(() => updateColDiag());
  }
  const CSS_ONLY_KEYS = new Set(['fontScale', 'lineHeight', 'colWidth', 'layoutOffset', 'bold', 'timeline', 'sidebar', 'notifications', 'modal']);
  function persistApply(key) {
    save(); if (settings.paused) attempt(() => teardownPaused()); else apply(); syncUi(); filterSettings();
    if (!key || !CSS_ONLY_KEYS.has(key)) scanDynamic();
  }
  function applyAll(extra) {
    save(); apply(); ensureStyle(); syncUi(); filterSettings(); scanDynamic(); if (isFn(extra)) extra();
  }
  function resetCategory(catId) {
    const cat = CATS.find((c) => c.id === catId), keys = FIELDS.filter((f) => f.cat === catId);
    if (!cat || !keys.length || !window.confirm(`恢复「${cat.label}」分类的 ${keys.length} 项设置为默认？\n（只影响该分类，其它分类保持不变）`)) return;
    for (const f of keys) { if (f.kind === 'region') settings.overrides[f.key] = null; else settings[f.key] = deepCopy(DEFAULTS[f.key]); }
    applyAll(); toast(`已恢复「${cat.label}」默认（${keys.length} 项）`);
  }
  function resetAll() {
    if (!window.confirm('恢复全部设置为默认？这会重置所有分类，并恢复按钮位置。')) return; settings = cloneDefaults();
    applyAll(() => { applyFloatingPosition(); applyGearVisibility(); });
    settings.panelOpen = !!(el.panel && !el.panel.hidden); save(); toast('已恢复全部默认设置');
  }
  function applyPreset(name) {
    const clean = { hidePromoted: true, blockAdVideoLinks: false, hideAdVideoPosts: false, hideTrends: true, hideWhoToFollow: true, hideViewCount: true, hideGrokCallsMoney: true, hideSearchBar: false, hideTopBar: false, noTimelineBorder: false };
    const minimal = { hidePromoted: true, blockAdVideoLinks: true, hideAdVideoPosts: true, hideTrends: true, hideWhoToFollow: true, hideViewCount: true, hideGrokCallsMoney: true, hideSearchBar: true, hideTopBar: true, noTimelineBorder: true };
    if (name === 'presetClean') { Object.assign(settings, clean); toast('已应用「清爽模式」'); }
    else if (name === 'presetMinimal') { Object.assign(settings, minimal); toast('已应用「极简模式」'); } else return;
    applyAll();
  }
  function openSettingsPanel() {
    try {
      ensureHost(); if (!el.panel) return;
      el.panel.hidden = false; el.search.value = ''; refreshTheme(); syncUi(); setActiveCat(el.activeCat); filterSettings(); attempt(() => updateColDiag()); positionPanel();
      if (settings.panelOpen !== true) { settings.panelOpen = true; save(); } try { requestAnimationFrame(positionPanel); } catch (e) { /* ignore */ }
    } catch (e) { /* ignore */ }
  }
  function closeSettingsPanel() { try { if (el.panel) el.panel.hidden = true; } catch (e) { /* ignore */ } if (settings.panelOpen) { settings.panelOpen = false; save(); } }
  function onDocPointerDown(e) {
    try {
      if (!el.panel || el.panel.hidden) return;
      if ((e.composedPath ? e.composedPath() : []).indexOf(hostEl) >= 0) return; closeSettingsPanel();
    } catch (err) { /* ignore */ }
  }
  function exportJson() {
    try {
      const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
      clickAnchor(URL.createObjectURL(blob), 'x-ui-enhancer-settings.json', true); toast('已导出设置 JSON');
    } catch (e) { toast('导出失败：' + e); }
  }
  function importJson() {
    const f = el.file && el.file.files && el.file.files[0]; if (!f) return; const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad shape');
        if (!window.confirm('导入将覆盖当前全部设置，继续？')) { el.file.value = ''; return; }
        settings = sanitize(parsed); save(); if (settings.paused) attempt(() => teardownPaused()); else { apply(); ensureStyle(); scanDynamic(); }
        if (el.panel) el.panel.hidden = !settings.panelOpen; setActiveCat(settings.lastCat);
        syncUi(); filterSettings(); applyFloatingPosition(); applyGearVisibility(); positionPanel(); toast('已导入设置');
      } catch (e) { toast('导入失败：JSON 解析错误'); }
      try { el.file.value = ''; } catch (e) { /* ignore */ }
    }; reader.onerror = () => { toast('导入失败：无法读取文件'); try { el.file.value = ''; } catch (e) { /* ignore */ } };
    reader.readAsText(f);
  }
  function mountUi() {
    if (!wrap) return;
    for (const [k, sel] of [['gear', '.xui-capsule'], ['floatDl', '.xui-float-dl'], ['panel', '.xui-panel'], ['search', '.xui-search'], ['empty', '.xui-empty'], ['footReset', '.xui-reset-cat'], ['file', '.xui-file']]) el[k] = wrap.querySelector(sel);
    if (el.floatDl && !el.floatDl.__xuiDlBound) {
      el.floatDl.__xuiDlBound = true;
      el.floatDl.addEventListener('pointerenter', cancelFloatHide);
      el.floatDl.addEventListener('pointerdown', cancelFloatHide);
      el.floatDl.addEventListener('click', (e) => {
        e.preventDefault(); e.stopPropagation();
        if (activeBox && activeCtx && activeBox.isConnected) downloadOne(activeBox, activeCtx, el.floatDl);
        else { setBtnState(el.floatDl, 'fail'); toast('下载目标已失效，请重新悬停媒体后重试'); }
      });
    }
    el.navItems = {}; el.cats = {}; el.navBadges = {}; el.catBadges = {};
    el.rows = new Map(); el.searchRows = []; el.subs = [];
    for (const btn of wrap.querySelectorAll('.xui-navitem')) {
      const id = btn.getAttribute('data-cat'); el.navItems[id] = btn; el.navBadges[id] = btn.querySelector('.xui-navbadge');
    }
    for (const sec of wrap.querySelectorAll('.xui-cat')) {
      const id = sec.getAttribute('data-cat'); el.cats[id] = sec; el.catBadges[id] = sec.querySelector('.xui-catbadge');
      for (const row of sec.querySelectorAll('.xui-row[data-search], .xui-note[data-search]')) el.searchRows.push({ row, cat: id, hay: String(row.getAttribute('data-search') || '').toLowerCase() });
      for (const sub of sec.querySelectorAll('.xui-sub')) {
        const rows = [];
        for (let n = sub.nextElementSibling; n && !(n.classList && n.classList.contains('xui-sub')); n = n.nextElementSibling) {
          if (n.classList && (n.classList.contains('xui-row') || n.classList.contains('xui-note'))) rows.push(n);
        }
        el.subs.push({ sub, rows });
      }
    }
    const fieldByKey = new Map(); for (const f of FIELDS) fieldByKey.set(rowKey(f), f);
    for (const f of CHIP_FIELDS) fieldByKey.set(rowKey(f), f);
    for (const row of wrap.querySelectorAll('.xui-row')) {
      const kind = row.getAttribute('data-kind');
      const key = kind === 'region' ? row.getAttribute('data-region') : kind === 'diag' ? row.getAttribute('data-diag') : row.getAttribute('data-key');
      if (!kind || !key) continue; const entry = { row, kind, key, item: fieldByKey.get(`${kind}:${key}`) || null };
      if (kind === 'region') { entry.ov = row.querySelector('.xui-ov'); entry.rng = row.querySelector('.xui-ovrange'); entry.out = row.querySelector('.xui-ovout'); }
      else if (kind === 'switch' || kind === 'range' || kind === 'text' || kind === 'css') { entry.input = row.querySelector('.xui-in'); entry.out = row.querySelector('.xui-out'); }
      else if (kind === 'seg') entry.segs = Array.from(row.querySelectorAll('.xui-segbtn'));
      else if (kind === 'chips') entry.chips = Array.from(row.querySelectorAll('.xui-chip'));
      else if (kind === 'diag') entry.box = row.querySelector('.xui-diagval');
      el.rows.set(`${kind}:${key}`, entry); rowByEl.set(row, entry);
    }
    if (el.boundWrap !== wrap) { wrap.addEventListener('click', onWrapClick); wrap.addEventListener('input', onWrapInput); wrap.addEventListener('change', onWrapChange); el.boundWrap = wrap; }
    if (!el.docBound) { document.addEventListener('pointerdown', onDocPointerDown, true); el.docBound = true; }
    if (el.gearDragFor !== el.gear) { setupGearDrag(); el.gearDragFor = el.gear; }
    applyFloatingPosition(); applyGearVisibility();
    setActiveCat(CAT_IDS.includes(settings.lastCat) ? settings.lastCat : 'read'); syncUi(); filterSettings();
    el.mounted = true; if (settings.panelOpen) openSettingsPanel();
  }
  // ===========================================================================
  // ⑧ 路由与启动
  const COL_PRESETS = [600, 750, 900, 1100, 1300];
  function isEditable(node) {
    try {
      if (!node || !node.tagName) return false; const tag = String(node.tagName).toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || !!node.isContentEditable;
    } catch (e) { return false; }
  }
  function cycleColPreset(dir) {
    const cur = settings.colWidth; let next = null;
    if (dir > 0) { for (const p of COL_PRESETS) if (p > cur) { next = p; break; } }
    else { for (let i = COL_PRESETS.length - 1; i >= 0; i--) if (COL_PRESETS[i] < cur) { next = COL_PRESETS[i]; break; } }
    if (next == null) return; settings.colWidth = next; persistApply('colWidth'); toast(`时间线宽度 ${next}px`);
  }
  function onKeyDown(e) {
    if (!e || e.isComposing) return; // 输入法组合中不抢键
    const t = (e.composedPath && e.composedPath()[0]) || e.target;
    if (alignHud) {
      if (e.key === 'Escape') { closeDragAlign(false); e.preventDefault(); e.stopPropagation(); return; }
      if (e.key === 'Enter') { closeDragAlign(true); e.preventDefault(); e.stopPropagation(); return; }
    }
    if (e.key === 'Escape' && el.panel && !el.panel.hidden) {
      if (t === el.search) {
        if (el.search.value) { el.search.value = ''; filterSettings(); } else closeSettingsPanel();
        e.preventDefault(); e.stopPropagation(); return;
      }
      closeSettingsPanel(); e.preventDefault(); e.stopPropagation(); return;
    }
    if (isEditable(t) || !e.altKey || e.ctrlKey || e.metaKey) return; // 输入框内打字不触发快捷键（兼容 Shadow DOM）
    if (e.code === 'Comma' || e.key === ',') { if (el.panel && !el.panel.hidden) closeSettingsPanel(); else openSettingsPanel(); e.preventDefault(); e.stopPropagation(); return; }
    if (e.key === '[' || e.code === 'BracketLeft') { cycleColPreset(-1); e.preventDefault(); e.stopPropagation(); return; }
    if (e.key === ']' || e.code === 'BracketRight') { cycleColPreset(1); e.preventDefault(); e.stopPropagation(); return; }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const next = clampNum(settings.fontScale + (e.key === 'ArrowUp' ? 5 : -5), 85, 150, settings.fontScale);
      if (next !== settings.fontScale) { settings.fontScale = next; persistApply('fontScale'); }
      e.preventDefault(); e.stopPropagation();
    }
  }
  let lastUrl = '';
  const currentUrl = () => attempt(() => { const l = typeof location !== 'undefined' ? location : null; return l ? String(l.pathname || '') + String(l.search || '') + String(l.hash || '') : ''; }, '');
  const isSearchRoute = () => /^\/search(\/|$)/.test((typeof location !== 'undefined' && location.pathname) || '');
  function patchHistory() {
    let target = null;
    try { target = (typeof unsafeWindow !== 'undefined' && unsafeWindow && unsafeWindow.history) || null; } catch (e) { target = null; }
    if (!target) { try { target = window.history; } catch (e) { target = null; } }
    if (!target) return; lastUrl = currentUrl();
    const schedule = isFn(queueMicrotask) ? (cb) => queueMicrotask(cb) : (cb) => setTimeout(cb, 0);
    for (const fn of ['pushState', 'replaceState']) {
      const orig = target[fn]; if (!isFn(orig) || orig.__xuiPatched) continue;
      const patched = function () {
        const r = orig.apply(this, arguments);
        try {
          const rawArg = arguments[2];
          // 异步检查：arguments[2] 与微任务后的 currentUrl() 都参与判定，绝不在 X 调用栈内同步碰 DOM
          schedule(() => { try {
            let argUrl = '';
            if (typeof rawArg === 'string' && rawArg) { try { const u = new URL(rawArg, location.href); argUrl = u.pathname + u.search + u.hash; } catch (e) { argUrl = ''; } }
            const cur = currentUrl(); const next = (cur && cur !== lastUrl) ? cur : argUrl;
            if (next && next !== lastUrl) { lastUrl = next; window.dispatchEvent(new Event('xui:locationchange')); }
          } catch (e) { /* ignore */ } });
        } catch (e) { /* ignore */ }
        return r;
      };
      patched.__xuiPatched = true; try { target[fn] = patched; } catch (e) { /* ignore */ }
    }
  }
  // 显式清理注入物（仅 teardownPaused 或离线测试调用；路由切换不调用）
  function resetInjected() {
    attempt(() => clearMediaGrid()); attempt(() => removeDownloadButtons()); attempt(() => hideFloatDl());
    attempt(() => { if (hlsBox) { hlsBox.remove(); hlsBox = null; } });
  }
  // 路由更新轻量异步：rAF 尾部合并 + 最多 2 次延迟复查（异步分包渲染兜底），零合成 resize、不拆注入物
  let routePending = 0, routeDirty = false, routeRechecks = [];
  function clearRouteRechecks() {
    for (const t of routeRechecks) { try { clearTimeout(t); } catch (e) { /* ignore */ } }
    routeRechecks = [];
  }
  function reconcileRoute() {
    try {
      if (settings.paused) { hideFloatDl(); return; }
      hideFloatDl();
      lastUrl = currentUrl(); const root = document.documentElement;
      if (root) toggleClassCached(root, 'xui-route-search', isSearchRoute());
      wideDirty = true; attempt(() => markWideAncestors());
      measureNavWidth(); apply(); refreshTheme(); setupDomObserver(); scanDynamic(); maybeDefaultFollowing();
      if (el.panel && !el.panel.hidden) updateColDiag();
    } catch (e) { /* ignore */ }
  }
  function onRoute() {
    try {
      clearRouteRechecks();
      routeSettlingUntil = Date.now() + 250;
      if (routePending) { routeDirty = true; return; }
      routePending = raf(() => {
        routePending = 0; reconcileRoute(); clearRouteRechecks();
        for (const delay of [150, 450]) {
          const id = setTimeout(() => { routeRechecks = routeRechecks.filter((x) => x !== id); try { reconcileRoute(); } catch (e) { /* ignore */ } }, delay);
          routeRechecks.push(id);
        }
        if (routeDirty) { routeDirty = false; onRoute(); }
      });
    } catch (e) { /* ignore */ }
  }
  function start() {
    measureNavWidth(); ensureStyle(); apply();
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('click', onDocumentClickCapture, true);
    document.addEventListener('pointerover', onMediaPointerOver, { passive: true, capture: true });
    document.addEventListener('pointerout', onMediaPointerOut, { passive: true });
    document.addEventListener('focusin', onMediaPointerOver, { passive: true });
    document.addEventListener('scroll', (e) => {
      const t = e && e.target;
      if (t && hostEl && (t === hostEl || (hostEl.contains && hostEl.contains(t)))) return;
      if (activeBox) scheduleFloatHide();
    }, { passive: true, capture: true });
    document.addEventListener('fullscreenchange', () => hideFloatDl(), { passive: true });
    let resizeTimer = 0, resizeRaf = 0;
    window.addEventListener('resize', () => {
      if (!resizeRaf) resizeRaf = raf(() => { resizeRaf = 0; attempt(() => { syncViewportVars(document.documentElement); applyFloatingPosition(); positionPanel(); }); });
      try {
        if (resizeTimer) clearTimeout(resizeTimer);
        // 窗口 resize 150ms 去抖后重测导航宽度并收敛列宽（滚动期间不测量）
        resizeTimer = setTimeout(() => { resizeTimer = 0; attempt(() => { wideDirty = true; measureNavWidth(); apply(); }); }, 150);
      } catch (e) { /* ignore */ }
    });
    try {
      if (isFn(GM_registerMenuCommand)) {
        GM_registerMenuCommand('打开设置', () => {
          try { settings.gearHidden = false; save(); } catch (e) { /* ignore */ }
          ensureHost(); applyGearVisibility(); openSettingsPanel();
        });
        GM_registerMenuCommand('显示/隐藏设置按钮', () => { ensureHost(); settings.gearHidden = !settings.gearHidden; save(); applyGearVisibility(); });
        GM_registerMenuCommand('恢复设置按钮位置', () => { resetGearPosition(); });
        GM_registerMenuCommand('暂停 / 恢复脚本', () => { setPaused(!settings.paused); });
      }
    } catch (e) { /* ignore */ }
    window.addEventListener('popstate', onRoute); window.addEventListener('hashchange', onRoute);
    window.addEventListener('xui:locationchange', onRoute); attempt(() => patchHistory());
    attempt(() => window.addEventListener('beforeunload', flushSave)); // 拖动滑块后直接关页面也能落库
    attempt(() => window.addEventListener('pagehide', clearRouteRechecks));
    try {
      if (window.matchMedia) {
        const mql = window.matchMedia('(prefers-color-scheme: dark)'), onSchemeChange = () => refreshTheme();
        if (mql && isFn(mql.addEventListener)) mql.addEventListener('change', onSchemeChange);
        else if (mql && isFn(mql.addListener)) mql.addListener(onSchemeChange);
      }
    } catch (e) { /* ignore */ }
    attempt(() => setupDomObserver());
    if (!document.body) document.addEventListener('DOMContentLoaded', () => tick(), { once: true });
    try {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) { hideFloatDl(); return; }
        try { if (hlsBox && !hlsBox.isConnected) { hlsBox.remove(); hlsBox = null; } } catch (e) { /* ignore */ }
        // 后台期间仅记脏标记，回前台统一补跑一次 tick
        if (hiddenDirty) { hiddenDirty = false; attempt(() => tick()); return; }
        if (!hostEl || !hostEl.isConnected || queueOverflowed) attempt(() => tick());
      });
    } catch (e) { /* ignore */ }
    tick();
  }
  // 调试 / 离线测试接口（只读快照；不影响运行、不采集）
  try {
    window.__xuiEnhancer = Object.freeze({
      version: VERSION,
      DEFAULTS: deepCopy(DEFAULTS),
      sanitize, clampNum, computeColWidth, availableColWidth, measureNavWidth, hasVisibleSidebar, measureSidebarWidth, layoutPadRight, computeLayoutOffsets, openDragAlign, closeDragAlign, apply, refreshTheme,
      isXdsMode, queryPrimaryColumns, querySidebars, queryTweets, closestTweet, isNestedTweet, setSafeHtml,
      applyMediaGrid, safeName, buildName, origImage, extFromUrl,
      pickBestVariant,
      twMediaId, safeTwUrl, parseM3u8, pickMasterVariant, downloadHlsMuxed,
      snapshotPerfMedia, scanPerfResources, ownVideoBoxes, resolveMediaForBox, fiberVideoFallback, mediaHitFromTarget,
      scanDynamic, resetInjected, markWideAncestors, applyColumnWidth, collectColDiag,
      onRoute, getRouteTimerCount: () => (routePending ? 1 : 0) + routeRechecks.length,
      previewApply, persistApply, setPaused, teardownPaused,
      ownMediaBoxes, ownPhotos, ownGridMedia, isGifBox, posterFor, inQuotedOrCard, actionGroup, cleanUrl, tweetLink, tweetQuote, copyText,
      applyVideoFitForArticle, clearVideoFit, unlockPrimaryInner, syncGridHosts,
      detectTheme, mediaNumFromUrl, cycleColPreset, isEditable, COL_PRESETS: COL_PRESETS.slice(),
      getSettings: () => deepCopy(settings),
      diagnose,
      getDiagnostics: () => diagnosticEntries.map(entry => Object.assign({}, entry)),
      clearDiagnostics: () => { diagnosticEntries.length = 0; },
      tweetMeta, extractMedia, isPromoted, textWithEmoji, showHlsInfo,
      extractTweetCardData, wrapCardLines, renderTweetCardCanvas, shareTweetScreenshot,
      tick, scanNow: () => { try { scanDynamic(); } catch (e) { /* ignore */ } },
    });
  } catch (e) { /* ignore */ }
  try { start(); } catch (e) { diagnose('startup', e, true); }
})();
