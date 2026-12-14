// ==UserScript==
// @name         X UI Enhancer · 放大字号 + 时间线 + 去噪 + 媒体下载
// @namespace    zoodle-scripts/x-ui-enhancer
// @version      0.2.7
// @description  放大 X/Twitter 字号、加宽时间线、行高与加粗、媒体自适应；三大去噪（推广/页面杂物/布局精简）；多图九宫格与媒体下载（流式视频拦截 GraphQL 取 mp4 直链）。右下角胶囊按钮就地展开分类式设置浮层（可拖动/可隐藏/记忆位置），实时生效并持久化，支持导出/导入。
// @author       zoodle-scripts
// @match        https://x.com/*
// @match        https://twitter.com/*
// @run-at       document-start
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addStyle
// @grant        GM_download
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      pbs.twimg.com
// @connect      video.twimg.com
// @updateURL    https://raw.githubusercontent.com/BErrybearl/zoodle-scripts/main/x-ui-enhancer/x-ui-enhancer.user.js
// @downloadURL  https://raw.githubusercontent.com/BErrybearl/zoodle-scripts/main/x-ui-enhancer/x-ui-enhancer.user.js
// @noframes
// ==/UserScript==

/*
 * X UI Enhancer v0.2.7
 * 纯前端用户脚本：
 *  - 无外部依赖 / CDN；设置与逻辑均本地。
 *  - 不采集、不上报。仅当用户点击「下载」时经 GM_download 向 X 的 CDN 请求该媒体文件本身。
 *  - 视频直链：被动包装页面已有的网络请求（fetch / XMLHttpRequest），只读取 X 返回的 GraphQL 响应
 *    里 video_info.variants，缓存 mp4 / m3u8 直链供下载使用；不改动原请求、也不改变其返回，失败静默。
 *  - 不使用动态代码执行类 API（如 eval、动态构造函数），不主动发起网络请求（除上述下载）。
 *  - 除用户主动开启的「隐藏」开关（仅 display:none）外不删除用户可见的 DOM 节点。
 *  - 任一功能模块失效只降级该模块（try/catch 包裹），不影响其它功能。
 */
(function () {
  'use strict';

  const VERSION = '0.2.7';
  var STORE_KEY = 'xui-settings-v2';

  // ---------------------------------------------------------------------------
  // 默认设置（v0.1.0 的阅读/宽度项原样保留；新增去噪/下载/高级）
  // ---------------------------------------------------------------------------
  var DEFAULTS = {
    // ① 阅读
    fontScale: 115,      // 全局字号倍率 %，85–150
    lineHeight: 1.5,     // 正文行高 1.3–1.8
    bold: false,         // 正文略加粗
    overrides: {         // 分区块单独倍率；null = 跟随全局
      timeline: null,
      sidebar: null,
      notifications: null,
      modal: null
    },
    // ② 宽度
    colWidth: 900,       // 时间线主列宽（视觉 px），600–1400

    // ③ 去噪（全部默认关闭）
    hidePromoted: false,          // 组1：隐藏推广帖
    blockAdVideoLinks: false,     // 组1：阻止广告外链跳转、改内嵌播放
    hideAdVideoPosts: false,      // 组1：隐藏带外链的广告视频帖（更激进）
    hideTrends: false,            // 组2：隐藏右侧趋势栏
    hideWhoToFollow: false,       // 组2：隐藏 Who to follow / 为你推荐
    hideViewCount: false,         // 组2：隐藏浏览量等虚荣数字
    hideGrokCallsMoney: false,    // 组2：隐藏 Grok / Calls / Money 入口
    hideSearchBar: false,         // 组2：隐藏搜索栏（谨慎）
    hideTopBar: false,            // 组3：隐藏吸顶顶栏
    noTimelineBorder: false,      // 组3：去时间线边框
    inlineVideo: false,           // 组3：视频内嵌播放（实验）
    defaultFollowing: false,      // 组3：默认停在 Following（实验）
    restoreExternalTitles: false, // 组3：还原外链标题（实验）

    // ④ 下载与媒体
    downloadButtons: true,       // 默认显示下载按钮
    videoDownload: true,         // 流式视频直链下载（拦截 GraphQL 响应取 mp4/m3u8 直链）
    filenamePrefix: '',          // 文件名前缀（可选）
    mediaGrid: true,             // 多图九宫格布局（默认开）
    mediaScheme: 'grid',         // grid=九宫格 cover / feature=大图优先 / compact=紧凑 cover（更紧缝隙与横向比例）

    // ⑤ 高级
    customCss: '',               // 自定义 CSS 兜底
    gearPos: null,               // 设置按钮位置（归一化 {x,y}，null=默认右下角）
    panelOpen: false,            // 设置浮层是否展开（记忆展开状态）
    gearHidden: false            // 是否隐藏右下角胶囊按钮
  };

  // ---------------------------------------------------------------------------
  // 存储（GM_setValue/GM_getValue，带 localStorage 兜底）
  // ---------------------------------------------------------------------------
  function gmGet(key, def) {
    try {
      if (typeof GM_getValue === 'function') return GM_getValue(key, def);
    } catch (e) { /* ignore */ }
    try {
      var raw = localStorage.getItem(key);
      if (raw != null) return JSON.parse(raw);
    } catch (e) { /* ignore */ }
    return def;
  }

  function gmSet(key, val) {
    try {
      if (typeof GM_setValue === 'function') { GM_setValue(key, val); return; }
    } catch (e) { /* ignore */ }
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* ignore */ }
  }

  function clampNum(v, min, max, fallback) {
    var n = typeof v === 'number' ? v : parseFloat(v);
    if (!isFinite(n)) return fallback;
    if (n < min) n = min;
    if (n > max) n = max;
    return n;
  }

  // 列宽换算：把「视觉宽度」反算成 CSS px（抵消全局 zoom 与主列局部 zoom）。
  // 供 apply() 与离线测试共用。
  function computeColWidth(colWidth, gs, mainLocal) {
    var total = (gs || 1) * (mainLocal || 1);
    if (!total) return colWidth;
    return colWidth / total;
  }

  function boolOf(v, def) {
    if (typeof v === 'boolean') return v;
    if (v === 'true' || v === 1 || v === '1') return true;
    if (v === 'false' || v === 0 || v === '0') return false;
    return def;
  }

  // 设置按钮位置：归一化到 [0,1] 的 {x,y}，非法值回落 null（默认右下角）。
  function sanitizePos(p) {
    if (!p || typeof p !== 'object') return null;
    var x = typeof p.x === 'number' ? p.x : parseFloat(p.x);
    var y = typeof p.y === 'number' ? p.y : parseFloat(p.y);
    if (!isFinite(x) || !isFinite(y)) return null;
    return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
  }

  function sanitize(input) {
    var src = (input && typeof input === 'object') ? input : {};
    var ov = (src.overrides && typeof src.overrides === 'object') ? src.overrides : {};
    function ovOne(k) {
      var v = ov[k];
      if (v == null || v === '') return null;
      return clampNum(v, 85, 150, null);
    }
    return {
      fontScale: clampNum(src.fontScale, 85, 150, DEFAULTS.fontScale),
      lineHeight: clampNum(src.lineHeight, 1.3, 1.8, DEFAULTS.lineHeight),
      bold: boolOf(src.bold, DEFAULTS.bold),
      overrides: {
        timeline: ovOne('timeline'),
        sidebar: ovOne('sidebar'),
        notifications: ovOne('notifications'),
        modal: ovOne('modal')
      },
      colWidth: clampNum(src.colWidth, 600, 1400, DEFAULTS.colWidth),

      hidePromoted: boolOf(src.hidePromoted, DEFAULTS.hidePromoted),
      blockAdVideoLinks: boolOf(src.blockAdVideoLinks, DEFAULTS.blockAdVideoLinks),
      hideAdVideoPosts: boolOf(src.hideAdVideoPosts, DEFAULTS.hideAdVideoPosts),
      hideTrends: boolOf(src.hideTrends, DEFAULTS.hideTrends),
      hideWhoToFollow: boolOf(src.hideWhoToFollow, DEFAULTS.hideWhoToFollow),
      hideViewCount: boolOf(src.hideViewCount, DEFAULTS.hideViewCount),
      hideGrokCallsMoney: boolOf(src.hideGrokCallsMoney, DEFAULTS.hideGrokCallsMoney),
      hideSearchBar: boolOf(src.hideSearchBar, DEFAULTS.hideSearchBar),
      hideTopBar: boolOf(src.hideTopBar, DEFAULTS.hideTopBar),
      noTimelineBorder: boolOf(src.noTimelineBorder, DEFAULTS.noTimelineBorder),
      inlineVideo: boolOf(src.inlineVideo, DEFAULTS.inlineVideo),
      defaultFollowing: boolOf(src.defaultFollowing, DEFAULTS.defaultFollowing),
      restoreExternalTitles: boolOf(src.restoreExternalTitles, DEFAULTS.restoreExternalTitles),

      downloadButtons: boolOf(src.downloadButtons, DEFAULTS.downloadButtons),
      videoDownload: boolOf(src.videoDownload, DEFAULTS.videoDownload),
      filenamePrefix: typeof src.filenamePrefix === 'string' ? src.filenamePrefix : DEFAULTS.filenamePrefix,
      mediaGrid: boolOf(src.mediaGrid, DEFAULTS.mediaGrid),
      mediaScheme: (src.mediaScheme === 'grid' || src.mediaScheme === 'feature' || src.mediaScheme === 'compact') ? src.mediaScheme : DEFAULTS.mediaScheme,

      customCss: typeof src.customCss === 'string' ? src.customCss : DEFAULTS.customCss,
      gearPos: sanitizePos(src.gearPos),
      panelOpen: boolOf(src.panelOpen, DEFAULTS.panelOpen),
      gearHidden: boolOf(src.gearHidden, DEFAULTS.gearHidden)
    };
  }

  function cloneDefaults() { return sanitize(JSON.parse(JSON.stringify(DEFAULTS))); }

  var settings = sanitize(gmGet(STORE_KEY, null));

  function save() { gmSet(STORE_KEY, settings); }

  // ---------------------------------------------------------------------------
  // 注入样式：所有改动通过单个 <style> + CSS 自定义属性驱动
  // ---------------------------------------------------------------------------
  var CSS_BASE = [
    /* ===== 全局字体缩放（保留整页 zoom：用户确认字号放大有效，是唯一可靠的整页文字缩放方式） ===== */
    '#react-root{',
    '  zoom: var(--xui-gs, 1) !important;',
    '  width: calc(100% / var(--xui-gs, 1)) !important;',
    '  min-height: calc(100vh / var(--xui-gs, 1)) !important;',
    '}',

    /* ===== 时间线主列宽度（真正撑开；--xui-col 已是按 zoom 反算后的 CSS px） ===== */
    '[data-testid="primaryColumn"]{',
    '  width: calc(var(--xui-col, 900) * 1px) !important;',
    '  max-width: calc(var(--xui-col, 900) * 1px) !important;',
    '  min-width: 0 !important;',
    '  flex: 0 0 auto !important;',
    '}',
    '[data-testid="primaryColumn"] > div{ max-width: none !important; width: 100% !important; min-width: 0 !important; }',
    /* 主列内部直系包裹层也解除 max-width（只针对直系结构 div，不碰图片/按钮） */
    '[data-testid="primaryColumn"] > div > div{ max-width: none !important; }',
    /* 解除主列到 main 之间各层包裹的 max-width 与固定像素 width 钳制（真实 X 常用 width:990px）；
       main 本身仍以 100% 为上限，避免列宽拉大后整页横向溢出（滚动条/内容被挤出视口）。 */
    '.xui-wide-host{ max-width: none !important; min-width: 0 !important; width: auto !important; }',
    'main[role="main"]{ max-width: 100% !important; min-width: 0 !important; }',

    /* ===== 弹窗/灯箱不参与整页缩放：避免放大后 overlay 超出视口、评论区被裁切 ===== */
    '#react-root [role="dialog"]{ zoom: var(--xui-inv, 1) !important; }',

    /* ===== 行高 / 加粗 ===== */
    '[data-testid="tweetText"]{ line-height: var(--xui-lh, 1.5) !important; }',
    'html.xui-bold [data-testid="tweetText"]{ font-weight: 500 !important; }',

    /* ===== 媒体自适应 ===== */
    '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"]{ max-width: 100% !important; }',
    '[data-testid="tweetPhoto"] img, [data-testid="tweetPhoto"] video,',
    '[data-testid="videoPlayer"] video, [data-testid="videoComponent"] video{',
    '  max-width: 100% !important; height: auto !important; object-fit: contain !important;',
    '}',

    /* ===== 多图九宫格（JS 给共同容器打 .xui-mg / data-n / data-scheme） ===== */
    '.xui-mg{ display:grid !important; gap:2px !important; width:100% !important; border-radius:16px !important;',
    '  overflow:hidden !important; background:transparent !important; grid-template-areas:none !important; grid-auto-flow:row !important; }',
    '.xui-mg > *{ position:relative !important; min-width:0 !important; min-height:0 !important; margin:0 !important;',
    '  height:100% !important; grid-area:auto !important; }',
    '.xui-mg > .xui-mg-other{ display:none !important; }',
    '.xui-mg [data-testid="tweetPhoto"]{ width:100% !important; height:100% !important; margin:0 !important; }',
    '.xui-mg [data-testid="tweetPhoto"] img{ width:100% !important; height:100% !important; }',
    /* 按张数分列：2/3/4 两列，5 张以上三列；1 张保持 X 原生大图不介入 */
    '.xui-mg[data-cols="2"]{ grid-template-columns:repeat(2,minmax(0,1fr)) !important; }',
    '.xui-mg[data-rows="2"]{ grid-template-rows:repeat(2,minmax(0,1fr)) !important; }',
    '.xui-mg[data-cols="3"]{ grid-template-columns:repeat(3,minmax(0,1fr)) !important;',
    '  grid-auto-rows:minmax(0,1fr) !important; }',
    '.xui-mg[data-n="3"]{ aspect-ratio:16/10; }',
    '.xui-mg[data-n="3"] > *:first-child{ grid-row:span 2 !important; }',
    '.xui-mg[data-n="4"]{ aspect-ratio:1/1; }',
    '.xui-mg[data-cols="3"]{ aspect-ratio:4/3; }',

    /* 方案 1（默认）：九宫格 cover 铺满，避免 contain 的 letterbox 黑边 */
    '.xui-mg[data-scheme="grid"] [data-testid="tweetPhoto"] img{ object-fit:cover !important; }',
    /* 方案 3：紧凑封面（更小缝隙 + 16:9 横向比例，与标准九宫格区分；仍 cover 透明底） */
    '.xui-mg[data-scheme="compact"]{ gap:1px !important; border-radius:12px !important; aspect-ratio:16/9 !important; }',
    '.xui-mg[data-scheme="compact"] [data-testid="tweetPhoto"] img{ object-fit:cover !important; }',
    /* 方案 2：首图大图 + 其余缩略条 */
    '.xui-mg[data-scheme="feature"]{ grid-template-columns:repeat(4,minmax(0,1fr)) !important; grid-auto-rows:minmax(0,1fr) !important; aspect-ratio:16/10; }',
    '.xui-mg[data-scheme="feature"] > *:first-child{ grid-column:1 / -1 !important; grid-row:span 2 !important; }',
    '.xui-mg[data-scheme="feature"] [data-testid="tweetPhoto"] img{ object-fit:cover !important; }',
    /* 超过 9 张：先铺 9 格，第 9 格盖 +N，点击展开 */
    '.xui-mg .xui-mg-extra{ display:none !important; }',
    '.xui-mg[data-expanded="1"] .xui-mg-extra{ display:block !important; }',
    '.xui-mg .xui-mg-more{ position:absolute !important; inset:0 !important; display:flex !important; align-items:center;',
    '  justify-content:center !important; border:none !important; background:rgba(0,0,0,.55) !important; color:#fff !important;',
    '  font-size:26px !important; font-weight:700 !important; cursor:pointer !important; z-index:3 !important; }',

    /* ===== 分区块单独倍率（相对全局的局部 zoom，默认不启用） ===== */
    'html.xui-ov-main [data-testid="primaryColumn"]{ zoom: var(--xui-reg-main, 1) !important; }',
    'html.xui-ov-sidebar [data-testid="sidebarColumn"]{ zoom: var(--xui-reg-sidebar, 1) !important; }',
    'html.xui-ov-modal [role="dialog"]{ zoom: var(--xui-reg-modal, 1) !important; }',

    /* ===== 去噪：组2 页面杂物 ===== */
    'html.xui-hide-trends [data-testid="sidebarColumn"]{ display: none !important; }',
    'html.xui-hide-who [data-testid="sidebarColumn"] [aria-label*="Who to follow"],',
    'html.xui-hide-who [data-testid="sidebarColumn"] [aria-label*="推荐"],',
    'html.xui-hide-who [data-testid="sidebarColumn"] [aria-label*="You might like"]{ display: none !important; }',
    'html.xui-hide-views [data-testid="analytics"], html.xui-hide-views a[href$="/analytics"]{ display: none !important; }',
    'html.xui-hide-grok a[href="/i/grok"], html.xui-hide-grok a[href="/i/calls"],',
    'html.xui-hide-grok a[href*="/i/money"], html.xui-hide-grok a[href*="/grok"]{ display: none !important; }',
    'html.xui-hide-search [role="search"], html.xui-hide-search form[role="search"],',
    'html.xui-hide-search [data-testid="SearchBox"]{ display: none !important; }',

    /* ===== 去噪：组3 布局精简 ===== */
    'html.xui-hide-topbar [data-testid="TopBarContainer"]{ display: none !important; }',
    'html.xui-no-border [data-testid="primaryColumn"] article,',
    'html.xui-no-border [data-testid="primaryColumn"] [data-testid="cellInnerDiv"],',
    'html.xui-no-border [data-testid="primaryColumn"] div[style*="border-bottom"]{ border-bottom-color: transparent !important; border-color: transparent !important; }',
    'html.xui-restore-titles [data-testid="card.wrapper"] a::after{ content: " (" attr(href) ")"; font-size: 11px; opacity: .55; }',

    /* ===== 去噪：组1 推广（由 JS 打标 .xui-promoted / .xui-has-video） ===== */
    'html.xui-hide-promoted article.xui-promoted{ display: none !important; }',
    'html.xui-hide-advideo article.xui-promoted.xui-has-video{ display: none !important; }',

    /* ===== 媒体下载按钮 ===== */
    '.xui-dl-btn{ position:absolute; right:8px; top:8px; width:32px; height:32px; border-radius:9px; border:none;',
    '  cursor:pointer; background:rgba(0,0,0,.55); color:#fff; font-size:17px; line-height:1; display:flex;',
    '  align-items:center; justify-content:center; opacity:0; transition:opacity .15s; z-index:6; }',
    '[data-testid="tweetPhoto"]:hover .xui-dl-btn, [data-testid="videoPlayer"]:hover .xui-dl-btn,',
    '[data-testid="videoComponent"]:hover .xui-dl-btn, .xui-dl-btn:focus{ opacity:1; }',
    '.xui-dl-all{ margin-left:10px; padding:0 10px; height:26px; border-radius:13px; border:1px solid currentColor;',
    '  background:transparent; color:inherit; cursor:pointer; font-size:12px; opacity:.8; }',
    '.xui-dl-all:hover{ opacity:1; }'
  ].join('\n');

  function fullCss() {
    return CSS_BASE + (settings.customCss ? '\n/* ==== 用户自定义 CSS ==== */\n' + settings.customCss : '');
  }

  var styleEl = null;
  var lastCss = null;
  function ensureStyle() {
    if (!styleEl || !styleEl.isConnected) {
      styleEl = document.getElementById('xui-style');
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'xui-style';
        (document.head || document.documentElement).appendChild(styleEl);
      }
    }
    var css = fullCss();
    if (lastCss !== css) { styleEl.textContent = css; lastCss = css; }
  }

  // ---------------------------------------------------------------------------
  // 应用设置（CSS 变量 + html 类）
  // ---------------------------------------------------------------------------
  function routeIsNotifications() {
    return /^\/notifications/.test(location.pathname || '');
  }

  // 给主列（可能多个：路由过渡时详情与时间线并存）的祖先链打 .xui-wide-host，
  // 解除父级/外层包裹的 max-width 与固定 width 钳制，让主列宽度真正生效。
  // 只放开 primaryColumn 到 main 之间的层级（不含 main）；main 自身保留 max-width:100%
  // 作为横向上限。向上最多 8 层。
  // 注意：这里只“加”不“删”（与 v0.2.3 一致）。绝不按计算样式 break、也不清理所谓残留——
  // 那些做法会在 X 复杂/重建中的 DOM 里丢掉当前需要的祖先类，导致列宽被 clamp、滑块失效。
  function markWideAncestors() {
    try {
      var pcs = document.querySelectorAll('[data-testid="primaryColumn"]');
      Array.prototype.forEach.call(pcs, function (pc) {
        var node = pc.parentElement, depth = 0;
        while (node && node !== document.body && node !== document.documentElement && depth < 8) {
          if (node.matches && node.matches('main[role="main"]')) break;
          if (node.classList) node.classList.add('xui-wide-host');
          node = node.parentElement; depth++;
        }
      });
    } catch (e) { /* ignore */ }
  }

  // 可用宽度：只保留左侧导航，不再扣右侧栏（右侧栏可以被推挤/收缩）。
  // 旧算法把 nav+sidebar+56 全扣掉，真机上 600–1400 很容易全被夹到同一个
  // 上限，滑块看起来完全没反应——这正是 v0.2.5 在真机失效的原因之一。
  // v0.2.7：真实 X 的 header[role="banner"] 用 flex-grow:1 居中内容，大屏上它自身宽度
  // 包含大量居中留白，直接拿 header 宽度当导航宽会误扣。改为优先量 nav（或 header > div > div）
  // 的实际视觉宽，并对 navW 封顶（不超过 300 * 字号倍率）。
  function availableColWidth(want) {
    try {
      var gs = settings.fontScale / 100;
      var navW = 0;
      var hdr = document.querySelector('header[role="banner"]');
      if (hdr) {
        var inner = hdr.querySelector('nav') || hdr.querySelector('div > div');
        if (inner) navW = inner.getBoundingClientRect().width || 0;
        if (!(navW > 0)) navW = hdr.getBoundingClientRect().width || 0;
        var cap = Math.round(300 * gs);
        if (navW > cap) navW = cap;
      }
      var vw = window.innerWidth || document.documentElement.clientWidth || 0;
      var avail = vw - (navW || 0) - 24;
      // header 若整行铺满（navW≈视口宽），退回只留 32px 边距的上限。
      if (!isFinite(avail) || avail < 520) avail = vw - 32;
      if (!isFinite(avail) || avail < 480) avail = 480;
      return Math.max(480, Math.min(want, Math.floor(avail)));
    } catch (e) { return want; }
  }

  // 当前应写入主列的 CSS px（已按全局 zoom / 主列局部 zoom 反算）。
  function currentColPx() {
    var gs = settings.fontScale / 100;
    var mainOv = routeIsNotifications() ? settings.overrides.notifications : settings.overrides.timeline;
    var mainLocal = mainOv == null ? 1 : (mainOv / 100) / gs;
    return computeColWidth(availableColWidth(settings.colWidth), gs, mainLocal);
  }

  // 判断祖先是不是包含 sidebarColumn 的横向 flex 行容器（主列 + 侧栏的并排层）。
  function isFlexRowWithSidebar(node) {
    try {
      var cs = window.getComputedStyle(node);
      var disp = cs.display || '';
      var dir = cs.flexDirection || 'row';
      if (!/flex/.test(disp) || /column/.test(dir)) return false;
      return !!(node.querySelector && node.querySelector('[data-testid="sidebarColumn"]'));
    } catch (e) { return false; }
  }

  // 祖先是否存在固定宽度约束：真实 X 的包裹层常用固定 width:990px 而非 max-width，
  // 固定宽比主列目标小、或是包着 sidebarColumn 的横向 flex 行时，需要解除为 width:auto。
  function fixedWidthAncestor(node, wantPx) {
    try {
      var cs = window.getComputedStyle(node);
      var w = lengthPx(cs && cs.width ? cs.width : '', node);
      if (isFinite(w) && w > 0 && isFinite(wantPx) && w < wantPx - 1) return true;
      if (node.style && /px$/i.test(node.style.width || '')) {
        var iw = parseFloat(node.style.width);
        if (isFinite(iw) && iw > 0 && (!isFinite(wantPx) || iw < wantPx - 1)) return true;
      }
      return isFlexRowWithSidebar(node);
    } catch (e) { return false; }
  }

  // 双保险：CSS !important 之外，再在 primaryColumn 上写内联 !important，
  // 并给祖先链写内联 max-width:none / width:auto（解除固定像素宽钳制）。
  // v0.2.7：遍历所有 primaryColumn（多主列并存时全部生效），并禁止主列被 flex 压缩。
  function applyColumnWidth(px) {
    try {
      var pcs = document.querySelectorAll('[data-testid="primaryColumn"]');
      if (!pcs || !pcs.length) return null;
      if (!isFinite(px)) px = currentColPx();
      if (!isFinite(px) || px <= 0) return null;
      var value = Math.round(px * 100) / 100 + 'px';
      Array.prototype.forEach.call(pcs, function (pc) {
        if (pc.style.width !== value) pc.style.setProperty('width', value, 'important');
        if (pc.style.maxWidth !== value) pc.style.setProperty('max-width', value, 'important');
        if (pc.style.minWidth !== '0px') pc.style.setProperty('min-width', '0px', 'important');
        if (pc.style.flex !== '0 0 auto') pc.style.setProperty('flex', '0 0 auto', 'important');
        var node = pc.parentElement, depth = 0;
        while (node && node !== document.body && node !== document.documentElement && depth < 8) {
          if (node.matches && node.matches('main[role="main"]')) break;
          if (node.classList) node.classList.add('xui-wide-host');
          if (node.style) {
            if (node.style.maxWidth !== 'none') node.style.setProperty('max-width', 'none', 'important');
            if (node.style.minWidth !== '0px') node.style.setProperty('min-width', '0', 'important');
            if (fixedWidthAncestor(node, px) && node.style.width !== 'auto') {
              node.style.setProperty('width', 'auto', 'important');
            }
          }
          node = node.parentElement; depth++;
        }
      });
      return value;
    } catch (e) { return null; }
  }

  // 把 computed 长度换算成 px：px 直接取值；% 按父级宽度换算；其余忽略。
  function lengthPx(raw, node) {
    if (!raw || raw === 'none') return NaN;
    var m = parseFloat(raw);
    if (!isFinite(m) || m <= 0) return NaN;
    if (/px$/i.test(raw)) return m;
    if (/%$/.test(raw)) {
      try {
        var base = node.parentElement ? node.parentElement.getBoundingClientRect().width : 0;
        if (base > 0) return m / 100 * base;
      } catch (e) { /* ignore */ }
    }
    return NaN;
  }

  // 诊断：找出当前真正限制主列宽度的祖先（computed max-width 最小的那层，或固定 width 夹住主列的那层）。
  // 返回 { label, prop:'max-width'|'width', limitPx, raw, width }，同时记录限制属性名与像素值。
  function colLimiter(pc, actual, want) {
    try {
      var node = pc.parentElement, depth = 0, best = null;
      while (node && node !== document.body && node !== document.documentElement && depth < 10) {
        var cs = window.getComputedStyle(node);
        var mw = lengthPx(cs.maxWidth, node);
        var w = lengthPx(cs.width, node);
        var cls = (node.className && typeof node.className === 'string')
          ? '.' + node.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
        var label = node.tagName.toLowerCase() + cls;
        if (isFinite(mw) && mw > 0 && (!isFinite(actual) || mw <= actual + 1)) {
          if (!best || mw < best.limitPx) {
            best = { label: label, prop: 'max-width', limitPx: mw, raw: cs.maxWidth,
                     width: isFinite(w) ? w : null };
          }
        }
        // 固定 width 限制：main[role="main"] 自身只保留 max-width:100% 上限，不按 width 判为限制。
        var isMain = !!(node.matches && node.matches('main[role="main"]'));
        if (!isMain && isFinite(w) && w > 0) {
          var clampsActual = isFinite(actual) && actual > 0 && w <= actual + 1;
          var flexClamp = isFlexRowWithSidebar(node) && isFinite(want) && want > 0 && w < want - 1;
          if (clampsActual || flexClamp) {
            if (!best || w < best.limitPx) {
              best = { label: label, prop: 'width', limitPx: w, raw: cs.width, width: w };
            }
          }
        }
        node = node.parentElement; depth++;
      }
      return best;
    } catch (e) { return null; }
  }

  function collectColDiag() {
    try {
      var pcs = document.querySelectorAll('[data-testid="primaryColumn"]');
      var pc = null, i;
      // 多主列并存时优先取可见的那个（宽度 > 0），都为 0 则回落第一个
      for (i = 0; i < pcs.length; i++) {
        var rr = pcs[i].getBoundingClientRect();
        if (rr && rr.width > 0) { pc = pcs[i]; break; }
      }
      if (!pc && pcs.length) pc = pcs[0];
      var out = { actual: null, desired: settings.colWidth, cssVar: null,
                  inlineWidth: '', limiter: null, available: null };
      out.available = availableColWidth(1e9);
      if (pc) {
        var r = pc.getBoundingClientRect();
        out.actual = r && isFinite(r.width) ? Math.round(r.width * 10) / 10 : null;
        out.inlineWidth = pc.style && pc.style.width ? pc.style.width : '';
        out.limiter = colLimiter(pc, out.actual, currentColPx());
      }
      var n = parseFloat(document.documentElement.style.getPropertyValue('--xui-col'));
      out.cssVar = isFinite(n) ? Math.round(n * 10) / 10 : null;
      return out;
    } catch (e) {
      return { actual: null, desired: settings.colWidth, cssVar: null, inlineWidth: '',
               limiter: null, available: null };
    }
  }

  function updateColDiag() {
    try {
      // 面板关闭或诊断行不可见时不做 DOM 测量：避免每 1.5s tick 触发强制重排（Forced Reflow）。
      // 公开接口 collectColDiag() 不受此限制，随时可用。
      if (!el.panel || el.panel.hidden) return;
      var host = document.getElementById('xui-host');
      var row = host && host.shadowRoot && host.shadowRoot.querySelector('[data-diag="colWidth"]');
      if (!row) return;
      var sec = row.closest ? row.closest('.xui-cat') : null;
      if (row.hidden || (sec && sec.hidden)) return;
      var box = row.querySelector('.xui-diagval');
      if (!box) return;
      var d = collectColDiag();
      var bits = ['实际 ' + (d.actual == null ? '—' : d.actual + 'px'),
                  '目标 ' + d.desired + 'px'];
      if (isFinite(d.available) && d.desired > d.available + 1) {
        bits.push('窗口上限 ' + Math.round(d.available) + 'px');
      }
      if (d.limiter) {
        bits.push('限制 ' + d.limiter.label + '（' + d.limiter.prop + ' ' +
          Math.round(d.limiter.limitPx) + 'px' +
          (d.limiter.prop === 'max-width' && isFinite(d.limiter.width)
            ? ' / width ' + Math.round(d.limiter.width) + 'px' : '') + '）');
      } else {
        bits.push('限制 未发现');
      }
      box.textContent = bits.join(' · ');
      box.title = 'CSS 变量 --xui-col=' + (d.cssVar == null ? '—' : d.cssVar + 'px') +
        '；内联 width=' + (d.inlineWidth || '—');
    } catch (e) { /* ignore */ }
  }

  // 监听主列及其祖先的 style/class：React 重写后把宽度再压一遍。
  var colObserver = null;
  var colSyncTimer = 0;
  var colWatching = '';

  function scheduleColSync() {
    try {
      if (colSyncTimer) return;
      colSyncTimer = setTimeout(function () {
        colSyncTimer = 0;
        var want = currentColPx();
        // 同步 CSS 变量：窗口 resize 后 --xui-col 曾与内联宽度不同步
        var root = document.documentElement;
        if (root) root.style.setProperty('--xui-col', String(want));
        // React 可能只重写了祖先的 style/class 而没动 pc.style：直接幂等重压（多主列全部覆盖）
        applyColumnWidth(want);
        updateColDiag();
      }, 60);
    } catch (e) { /* ignore */ }
  }

  function setupColObserver() {
    try {
      if (typeof MutationObserver === 'undefined') return;
      var pcs = document.querySelectorAll('[data-testid="primaryColumn"]');
      if (!pcs || !pcs.length) return;
      var chain = [], seen = [];
      // 多个主列并存时合并各自主列的祖先链，全部监听
      Array.prototype.forEach.call(pcs, function (pc) {
        var node = pc, depth = 0;
        while (node && node !== document.documentElement && depth < 10) {
          if (seen.indexOf(node) < 0) { seen.push(node); chain.push(node); }
          if (node.matches && node.matches('main[role="main"]')) break;
          node = node.parentElement; depth++;
        }
      });
      if (!chain.length) return;
      var key = chain.map(function (n) {
        return n.tagName + '#' + (n.id || '') + '.' + (typeof n.className === 'string' ? n.className : '');
      }).join('|');
      if (colObserver && key === colWatching) return;
      colWatching = key;
      if (!colObserver) colObserver = new MutationObserver(scheduleColSync);
      else colObserver.disconnect();
      chain.forEach(function (n) {
        try { colObserver.observe(n, { attributes: true, attributeFilter: ['style', 'class'] }); } catch (e) { /* ignore */ }
      });
    } catch (e) { /* ignore */ }
  }

  function apply() {
    ensureStyle();
    var root = document.documentElement;
    if (!root) return;
    var st = root.style;
    var gs = settings.fontScale / 100;

    st.setProperty('--xui-gs', String(gs));
    st.setProperty('--xui-lh', String(settings.lineHeight));

    var mainOv = routeIsNotifications() ? settings.overrides.notifications : settings.overrides.timeline;
    var mainLocal = mainOv == null ? 1 : (mainOv / 100) / gs;
    if (Math.abs(mainLocal - 1) > 1e-6) {
      root.classList.add('xui-ov-main');
      st.setProperty('--xui-reg-main', String(mainLocal));
    } else {
      root.classList.remove('xui-ov-main');
    }

    if (settings.overrides.sidebar != null) {
      root.classList.add('xui-ov-sidebar');
      st.setProperty('--xui-reg-sidebar', String((settings.overrides.sidebar / 100) / gs));
    } else { root.classList.remove('xui-ov-sidebar'); }

    if (settings.overrides.modal != null) {
      root.classList.add('xui-ov-modal');
      st.setProperty('--xui-reg-modal', String((settings.overrides.modal / 100) / gs));
    } else { root.classList.remove('xui-ov-modal'); }

    // 设置浮层的字号跟随全局倍率（面板在 Shadow DOM 内，不受 #react-root zoom 影响）
    st.setProperty('--xui-ui-gs', String(Math.max(0.85, Math.min(1.5, gs))));
    // 弹窗/灯箱反向缩放系数（CSS calc 不支持除以变量，这里先算好）
    st.setProperty('--xui-inv', String(1 / (gs || 1)));
    var colPx = currentColPx();
    st.setProperty('--xui-col', String(colPx));

    var cls = {
      'xui-bold': settings.bold,
      'xui-hide-trends': settings.hideTrends,
      'xui-hide-topbar': settings.hideTopBar,
      'xui-hide-views': settings.hideViewCount,
      'xui-hide-promoted': settings.hidePromoted,
      'xui-hide-advideo': settings.hideAdVideoPosts,
      'xui-hide-who': settings.hideWhoToFollow,
      'xui-hide-grok': settings.hideGrokCallsMoney,
      'xui-hide-search': settings.hideSearchBar,
      'xui-no-border': settings.noTimelineBorder,
      'xui-restore-titles': settings.restoreExternalTitles,
      'xui-inline-video': settings.inlineVideo
    };
    for (var k in cls) { if (Object.prototype.hasOwnProperty.call(cls, k)) root.classList.toggle(k, !!cls[k]); }

    try { markWideAncestors(); } catch (e) { /* ignore */ }
    try { applyColumnWidth(colPx); } catch (e) { /* ignore */ }
    try { setupColObserver(); } catch (e) { /* ignore */ }
    try { updateColDiag(); } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------------------
  // 推广帖识别 + 媒体下载 + 实验项（全部 try/catch 包裹，单项失效不影响其它）
  // ---------------------------------------------------------------------------
  var PROMO_LABELS = /^(ad|promoted|sponsored|推广|广告|贊助|贊助內容)$/i;

  function isPromoted(article) {
    try {
      var nameRow = article.querySelector('[data-testid="User-Name"]');
      if (nameRow) {
        var spans = nameRow.querySelectorAll('span, div');
        for (var i = 0; i < spans.length; i++) {
          var t = (spans[i].textContent || '').trim();
          if (t && t.length <= 12 && PROMO_LABELS.test(t)) return true;
        }
      }
      // 媒体下方 "Ad from …" / "Promoted by …" / 推广 文案（限制在短文本元素内，避免误伤正文引用）
      // v0.2.7：只匹配叶子 span（无子元素），减少父级 span 误判与重复文本扫描
      var smalls = article.querySelectorAll('span');
      for (var j = 0; j < smalls.length; j++) {
        if (smalls[j].childElementCount) continue;
        var s = (smalls[j].textContent || '').trim();
        if (s.length && s.length <= 48 && /(^Ad from |Promoted by |^推广[:：]?$|^广告[:：]?$)/i.test(s)) return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  function hasVideo(article) {
    try { return !!(article.querySelector('[data-testid="videoPlayer"], [data-testid="videoComponent"], video')); }
    catch (e) { return false; }
  }

  function mediaBoxes(article) {
    try {
      return Array.prototype.slice.call(article.querySelectorAll(
        '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"]'
      ));
    } catch (e) { return []; }
  }

  function origImage(u) {
    if (!u) return u;
    var url = u;
    if (/[?&]name=[^&]*/.test(url)) url = url.replace(/([?&])name=[^&]*/, '$1name=orig');
    else url += (url.indexOf('?') >= 0 ? '&' : '?') + 'name=orig';
    return url;
  }

  function extFromUrl(u, kind) {
    var m = String(u || '').match(/[?&]format=(\w+)/);
    if (m) return m[1].toLowerCase();
    var m2 = String(u || '').match(/\.(jpg|jpeg|png|webp|gif)(?:[?#]|$)/i);
    if (m2) return m2[1].toLowerCase();
    return kind === 'video' ? 'mp4' : 'jpg';
  }

  function videoSrc(v) {
    try {
      var u = v.currentSrc || v.src || '';
      if (u && u.indexOf('blob:') !== 0) return u;
      var s = v.querySelector('source[src]');
      if (s && s.src && s.src.indexOf('blob:') !== 0) return s.src;
    } catch (e) { /* ignore */ }
    return null;
  }

  function extractMedia(article) {
    var out = [];
    var seen = {};
    function push(kind, url) {
      if (!url || seen[url]) return;
      seen[url] = 1;
      out.push({ kind: kind, url: url });
    }
    try {
      article.querySelectorAll('[data-testid="tweetPhoto"] img').forEach(function (img) {
        if (img.src) push('image', origImage(img.src));
      });
      article.querySelectorAll('[data-testid="videoPlayer"] video, [data-testid="videoComponent"] video, [data-testid="tweetPhoto"] video')
        .forEach(function (v) { var u = videoSrc(v); if (u) push('video', u); });
    } catch (e) { /* ignore */ }
    try {
      var hasVideo = false;
      for (var i = 0; i < out.length; i++) { if (out[i].kind === 'video') { hasVideo = true; break; } }
      if (!hasVideo && settings.videoDownload && article.querySelector('[data-testid="videoPlayer"], [data-testid="videoComponent"], video')) {
        var cv = resolveVideoFromCache(tweetMeta(article).id);
        if (cv && cv.kind === 'mp4') { seen[cv.url] = 1; out.push({ kind: 'video', url: cv.url }); }
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  function boxUrl(box) {
    try {
      if (box.matches && box.matches('[data-testid="tweetPhoto"]')) {
        var img = box.querySelector('img');
        if (img && img.src) return { kind: 'image', url: origImage(img.src) };
      }
      var v = box.querySelector('video');
      if (v) { var u = videoSrc(v); if (u) return { kind: 'video', url: u }; }
    } catch (e) { /* ignore */ }
    return null;
  }

  function tweetMeta(article) {
    var id = '', user = '';
    try {
      var link = article.querySelector('a[href*="/status/"]');
      if (link) { var m = (link.getAttribute('href') || '').match(/\/status\/(\d+)/); if (m) id = m[1]; }
      var un = article.querySelector('[data-testid="User-Name"] a[href^="/"]');
      if (un) { user = (un.getAttribute('href') || '').replace(/\//g, '').split('?')[0]; }
    } catch (e) { /* ignore */ }
    return { user: user || 'author', id: id || 'tweet' };
  }

  // ---------------------------------------------------------------------------
  // 视频直链缓存：被动读取 X 的 GraphQL 响应，解析 media.video_info.variants，
  // 按推文 ID 归集最高码率 mp4；仅有 m3u8 时记下 HLS 直链。全部 try/catch、失败静默。
  // 不发起请求、不修改原响应（fetch 用 clone() 读取，XHR 只旁听 load）。
  // ---------------------------------------------------------------------------
  var videoCache = { byTweet: {}, byKey: {}, pool: [], tweetOrder: [], keyOrder: [] };
  var VIDEO_TWEET_LIMIT = 300;   // byTweet 最多保留 300 条推文 ID（FIFO）
  var VIDEO_KEY_LIMIT = 400;     // byKey 最多保留 400 个 media_key（FIFO）

  function resetVideoCache() { videoCache = { byTweet: {}, byKey: {}, pool: [], tweetOrder: [], keyOrder: [] }; }

  // 从 variants 里挑最优：优先最高码率 mp4，无 mp4 则退 m3u8。
  function pickBestVariant(variants) {
    try {
      if (!Array.isArray(variants) || !variants.length) return null;
      var mp4 = null, hls = null;
      for (var i = 0; i < variants.length; i++) {
        var v = variants[i];
        if (!v || !v.url) continue;
        var url = String(v.url);
        var ct = String(v.content_type || '').toLowerCase();
        var isM3u8 = /mpegurl|m3u8/i.test(ct) || /\.m3u8($|\?)/i.test(url);
        var isMp4 = /mp4/i.test(ct) || /\.mp4($|\?)/i.test(url);
        if (isMp4 && !isM3u8) {
          var br = typeof v.bitrate === 'number' ? v.bitrate : (parseInt(v.bitrate, 10) || 0);
          if (!mp4 || br > mp4.bitrate) mp4 = { kind: 'mp4', url: url, bitrate: br };
        } else if (isM3u8 && !hls) {
          hls = { kind: 'hls', url: url, bitrate: 0 };
        }
      }
      return mp4 || hls;
    } catch (e) { return null; }
  }

  function addVideoVariants(id, mediaKey, best) {
    if (!best) return;
    try {
      if (id) {
        var list = videoCache.byTweet[id];
        if (!list) {
          list = videoCache.byTweet[id] = [];
          videoCache.tweetOrder.push(id);
          while (videoCache.tweetOrder.length > VIDEO_TWEET_LIMIT) {
            delete videoCache.byTweet[videoCache.tweetOrder.shift()];
          }
        }
        var dup = false;
        for (var i = 0; i < list.length; i++) { if (list[i].url === best.url) { dup = true; break; } }
        if (!dup) list.push(best);
      }
      if (mediaKey) {
        if (!videoCache.byKey[mediaKey]) {
          videoCache.keyOrder.push(mediaKey);
          while (videoCache.keyOrder.length > VIDEO_KEY_LIMIT) {
            delete videoCache.byKey[videoCache.keyOrder.shift()];
          }
        }
        videoCache.byKey[mediaKey] = best;
      }
      var pdup = false;
      for (var j = 0; j < videoCache.pool.length; j++) { if (videoCache.pool[j].url === best.url) { pdup = true; break; } }
      if (!pdup) {
        videoCache.pool.push(best);
        if (videoCache.pool.length > 200) videoCache.pool.shift();
      }
    } catch (e) { /* ignore */ }
  }

  // 递归遍历 GraphQL JSON：把当前所处的推文 ID 作为上下文向下传递，
  // 遇到含 video_info.variants 的媒体对象时归集到该推文（也记 media_key）。
  function walkGraphql(node, ctxId) {
    try {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (var i = 0; i < node.length; i++) walkGraphql(node[i], ctxId);
        return;
      }
      var id = ctxId;
      if (typeof node.rest_id === 'string' && /^\d+$/.test(node.rest_id)) id = node.rest_id;
      if (node.legacy && typeof node.legacy.id_str === 'string' && /^\d+$/.test(node.legacy.id_str)) id = node.legacy.id_str;
      if (node.video_info && Array.isArray(node.video_info.variants)) {
        addVideoVariants(id, node.media_key || node.mediaKey, pickBestVariant(node.video_info.variants));
      }
      for (var k in node) {
        if (!Object.prototype.hasOwnProperty.call(node, k)) continue;
        if (k === 'video_info') continue;
        walkGraphql(node[k], id);
      }
    } catch (e) { /* ignore */ }
  }

  function ingestGraphqlObject(obj) {
    if (!settings.videoDownload) return;
    try { walkGraphql(obj, null); } catch (e) { /* ignore */ }
  }

  function ingestGraphql(text) {
    if (!settings.videoDownload) return;
    try {
      if (typeof text !== 'string' || !text) return;
      var t = text.charAt(0) === '\ufeff' ? text.slice(1) : text;
      if (t.charAt(0) !== '{' && t.charAt(0) !== '[') return;
      ingestGraphqlObject(JSON.parse(t));
    } catch (e) { /* ignore */ }
  }

  // 按推文 ID 从缓存取直链；查不到时，若全局只有唯一一个视频直链则兜底采用。
  function resolveVideoFromCache(id) {
    if (!settings.videoDownload) return null;
    try {
      if (id && videoCache.byTweet[id] && videoCache.byTweet[id].length) {
        var list = videoCache.byTweet[id];
        var mp4 = null, hls = null;
        for (var i = 0; i < list.length; i++) {
          var v = list[i];
          if (v.kind === 'mp4') { if (!mp4 || v.bitrate > mp4.bitrate) mp4 = v; }
          else if (v.kind === 'hls' && !hls) hls = v;
        }
        if (mp4 || hls) return mp4 || hls;
      }
      var uniq = {};
      for (var j = 0; j < videoCache.pool.length; j++) uniq[videoCache.pool[j].url] = videoCache.pool[j];
      var urls = Object.keys(uniq);
      if (urls.length === 1) return uniq[urls[0]];
    } catch (e) { /* ignore */ }
    return null;
  }

  function isGraphqlUrl(u) {
    try { return typeof u === 'string' && u.indexOf('/graphql/') >= 0; } catch (e) { return false; }
  }

  // 一次性安装网络旁听钩子（幂等）：包装 fetch 与 XMLHttpRequest，只读 GraphQL 响应、不改原请求/返回。
  function installNetHooks() {
    try {
      var pw = window;
      try { if (typeof unsafeWindow !== 'undefined' && unsafeWindow) pw = unsafeWindow; } catch (e) { /* ignore */ }

      // fetch：返回原 Promise 不变；用 clone() 旁路读取，不消费原 body。
      try {
        var of = pw.fetch;
        if (typeof of === 'function' && !of.__xuiHooked) {
          var nf = function () {
            var url = '';
            try { url = (typeof arguments[0] === 'string') ? arguments[0] : ((arguments[0] && arguments[0].url) || ''); } catch (e) {}
            var p = of.apply(this, arguments);
            try {
              if (isGraphqlUrl(url)) {
                Promise.resolve(p).then(function (resp) {
                  try {
                    if (resp && typeof resp.clone === 'function') {
                      resp.clone().text().then(function (txt) { ingestGraphql(txt); }).catch(function () {});
                    }
                  } catch (e) { /* ignore */ }
                }).catch(function () {});
              }
            } catch (e) { /* ignore */ }
            return p;
          };
          nf.__xuiHooked = true;
          pw.fetch = nf;
        }
      } catch (e) { /* ignore */ }

      // XMLHttpRequest：包装 open 记 URL、send 时旁听 load；完全不改 send 的返回与控制流。
      try {
        var X = pw.XMLHttpRequest;
        if (X && X.prototype && !X.prototype.__xuiHooked) {
          var proto = X.prototype;
          var oOpen = proto.open, oSend = proto.send;
          proto.open = function (method, url) {
            try { this.__xuiUrl = url; } catch (e) { /* ignore */ }
            return oOpen.apply(this, arguments);
          };
          proto.send = function () {
            try {
              var self = this;
              self.addEventListener('load', function () {
                try {
                  var url = self.responseURL || self.__xuiUrl || '';
                  if (!isGraphqlUrl(url)) return;
                  if (self.responseType === '' || self.responseType === 'text') ingestGraphql(self.responseText);
                  else if (self.responseType === 'json' && self.response) ingestGraphqlObject(self.response);
                } catch (e) { /* ignore */ }
              });
            } catch (e) { /* ignore */ }
            return oSend.apply(this, arguments);
          };
          proto.__xuiHooked = true;
        }
      } catch (e) { /* ignore */ }
    } catch (e) { /* ignore */ }
  }

  function safeName(s) { return String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, ''); }

  function buildName(meta, idx, ext, prefix) {
    var raw = (prefix == null) ? settings.filenamePrefix : prefix;
    var pre = raw ? safeName(raw) + '_' : '';
    return pre + safeName(meta.user) + '_' + safeName(meta.id) + '_' + idx + '.' + ext;
  }

  function anchorDownload(url, name) {
    try {
      var a = document.createElement('a');
      a.href = url; a.download = name; a.rel = 'noopener'; a.target = '_blank';
      document.body.appendChild(a); a.click();
      setTimeout(function () { a.remove(); }, 1000);
    } catch (e) { /* ignore */ }
  }

  function triggerDownload(url, name) {
    try {
      if (typeof GM_download === 'function') {
        var failed = false;
        GM_download({
          url: url, name: name, saveAs: false,
          onerror: function () { if (!failed) { failed = true; anchorDownload(url, name); } },
          ontimeout: function () { if (!failed) { failed = true; anchorDownload(url, name); } }
        });
        return;
      }
    } catch (e) { /* fall through */ }
    anchorDownload(url, name);
  }

  function downloadOne(box, article) {
    try {
      var meta = tweetMeta(article);
      var boxes = mediaBoxes(article);
      var idx = boxes.indexOf(box) + 1;
      if (idx <= 0) idx = 1;
      var info = boxUrl(box);
      if (!info) {
        // DOM 上是 blob:/MSE 取不到源：改从 GraphQL 响应缓存取直链
        var cv = resolveVideoFromCache(meta.id);
        if (cv && cv.kind === 'mp4') { triggerDownload(cv.url, buildName(meta, idx, 'mp4')); return; }
        if (cv && cv.kind === 'hls') { showHlsInfo(cv.url); return; }
        toast('无法解析该媒体地址（可能是流式视频）：请稍候重试，或先点开推文详情让脚本读取直链');
        return;
      }
      triggerDownload(info.url, buildName(meta, idx, extFromUrl(info.url, info.kind)));
    } catch (e) { toast('下载失败：' + e); }
  }

  function downloadAll(article) {
    try {
      var media = extractMedia(article);
      if (!media.length) {
        // 纯 HLS 视频（无直连 mp4，DOM 取不到源）：直接给 m3u8 复制框，而不是笼统提示无媒体
        var meta0 = tweetMeta(article);
        if (hasVideo(article)) {
          var cv = resolveVideoFromCache(meta0.id);
          if (cv && cv.kind === 'hls') { showHlsInfo(cv.url); return; }
        }
        toast('本条推文没有可下载媒体'); return;
      }
      var meta = tweetMeta(article);
      media.forEach(function (m, i) {
        setTimeout(function () {
          triggerDownload(m.url, buildName(meta, i + 1, extFromUrl(m.url, m.kind)));
        }, i * 400);
      });
    } catch (e) { toast('批量下载失败：' + e); }
  }

  function makeDlButton(onClick, text, title, cls) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = text;
    b.title = title;
    b.addEventListener('click', function (ev) {
      ev.preventDefault(); ev.stopPropagation(); onClick(ev);
    }, true);
    return b;
  }

  function addDownloadButtons() {
    try {
      var media = document.querySelectorAll('[data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"]');
      Array.prototype.forEach.call(media, function (box) {
        var art = box.closest && box.closest('article');
        if (!art || !box.isConnected) return;
        if (box.querySelector(':scope > .xui-dl-btn')) return;
        try { if (getComputedStyle(box).position === 'static') box.style.position = 'relative'; } catch (e) { box.style.position = 'relative'; }
        var btn = makeDlButton(function () { downloadOne(box, art); }, '\u2913', '下载此媒体', 'xui-dl-btn');
        box.appendChild(btn);
      });

      var arts = document.querySelectorAll('article[data-testid="tweet"]');
      Array.prototype.forEach.call(arts, function (art) {
        if (art.querySelector('.xui-dl-all')) return;
        var boxes = mediaBoxes(art);
        if (boxes.length < 2) return; // 单媒体无需「全部」
        var group = art.querySelector('[role="group"]');
        if (!group || (group.querySelector && group.querySelector('[data-testid="tweetPhoto"]'))) return;
        var btn = makeDlButton(function () { downloadAll(art); }, '全部下载', '下载本条推文全部媒体', 'xui-dl-all');
        group.appendChild(btn);
      });
    } catch (e) { /* ignore */ }
  }

  function removeDownloadButtons() {
    try {
      document.querySelectorAll('.xui-dl-btn, .xui-dl-all').forEach(function (b) { b.remove(); });
    } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------------------
  // 多图九宫格：按张数重排（1 张不介入；2 / 3 / 4 / 5–9；>9 折叠 +N）
  // 只给图片共同容器打标，不改 X 的点击行为（点图仍走原生大图）。
  // ---------------------------------------------------------------------------
  // 从首张图片向上找「至少含 2 张图」的最小包裹层；避免把引用推文里的图片一起算进来。
  function mediaGroupFor(art) {
    var first = art.querySelector('[data-testid="tweetPhoto"]');
    if (!first) return null;
    var node = first.parentElement, depth = 0;
    while (node && node !== art && depth < 12) {
      var inside = node.querySelectorAll ? node.querySelectorAll('[data-testid="tweetPhoto"]') : [];
      if (inside.length >= 2) return { container: node, boxes: Array.prototype.slice.call(inside) };
      node = node.parentElement; depth++;
    }
    return null;
  }

  function gridCells(container, boxes) {
    var cells = [];
    boxes.forEach(function (b) {
      var n = b;
      while (n && n.parentElement && n.parentElement !== container) n = n.parentElement;
      cells.push(n && n.parentElement === container ? n : null);
    });
    return cells;
  }

  // 清除单个容器上的宫格标记（1–2 张降级回 X 原生布局时用）。
  function clearGridOn(container) {
    try {
      if (!container) return;
      container.classList.remove('xui-mg');
      container.removeAttribute('data-n');
      container.removeAttribute('data-cols');
      container.removeAttribute('data-rows');
      container.removeAttribute('data-scheme');
      container.removeAttribute('data-expanded');
      Array.prototype.forEach.call(container.querySelectorAll('.xui-mg-extra, .xui-mg-other'), function (c) {
        c.classList.remove('xui-mg-extra');
        c.classList.remove('xui-mg-other');
      });
      Array.prototype.forEach.call(container.querySelectorAll('.xui-mg-more'), function (b) { b.remove(); });
    } catch (e) { /* ignore */ }
  }

  function clearMediaGrid() {
    try {
      Array.prototype.forEach.call(document.querySelectorAll('.xui-mg'), clearGridOn);
      Array.prototype.forEach.call(document.querySelectorAll('.xui-mg-extra, .xui-mg-other'), function (c) {
        c.classList.remove('xui-mg-extra');
        c.classList.remove('xui-mg-other');
      });
      Array.prototype.forEach.call(document.querySelectorAll('.xui-mg-more'), function (b) { b.remove(); });
    } catch (e) { /* ignore */ }
  }

  function applyMediaGrid() {
    try {
      if (!settings.mediaGrid) { clearMediaGrid(); return; }
      var scheme = settings.mediaScheme || 'grid';
      var arts = document.querySelectorAll('article[data-testid="tweet"]');
      Array.prototype.forEach.call(arts, function (art) {
        var group = mediaGroupFor(art);
        if (!group) return;
        var container = group.container;
        var boxes = group.boxes;
        if (!container || container === art || container.tagName === 'ARTICLE') return;
        if (!container.isConnected || !container.childElementCount) return;
        if (container.querySelector('[data-testid="videoPlayer"]')) return;
        var cells = gridCells(container, boxes).filter(Boolean);
        var uniqCells = [];
        cells.forEach(function (c) { if (uniqCells.indexOf(c) < 0) uniqCells.push(c); });
        // 结构不符合「每张图各占一个格子」时降级，保持 X 原生布局
        if (uniqCells.length !== boxes.length) return;
        cells = uniqCells;
        if (!cells.length) return;

        var n = boxes.length;
        // 少量图不重排：1 张、2 张一律保持 X 原生布局（2 张套宫格会因 contain/黑底
        // 出现四周大片黑边）。3 张及以上才进入宫格。
        if (n < 3) { clearGridOn(container); return; }
        if (container.getAttribute('data-n') !== String(n)) {
          container.removeAttribute('data-expanded');
          Array.prototype.forEach.call(container.querySelectorAll('.xui-mg-more'), function (b) { b.remove(); });
        }
        container.classList.add('xui-mg');
        container.setAttribute('data-n', String(n));
        container.setAttribute('data-cols', n >= 5 ? '3' : '2');
        if (n === 3 || n === 4) container.setAttribute('data-rows', '2');
        else container.removeAttribute('data-rows');
        container.setAttribute('data-scheme', scheme);

        // 容器里除图片以外的直接子元素（分隔线、多余角标等）不参与网格
        Array.prototype.forEach.call(container.children, function (ch) {
          var hasPhoto = !!ch.querySelector && (ch.matches('[data-testid="tweetPhoto"]') || !!ch.querySelector('[data-testid="tweetPhoto"]'));
          if (hasPhoto) ch.classList.remove('xui-mg-other');
          else ch.classList.add('xui-mg-other');
        });

        var ninth = cells[8];
        cells.forEach(function (cell, i) {
          if (n > 9 && i >= 9) cell.classList.add('xui-mg-extra');
          else cell.classList.remove('xui-mg-extra');
        });
        if (n > 9) {
          if (container.getAttribute('data-expanded') === '1') {
            Array.prototype.forEach.call(container.querySelectorAll('.xui-mg-more'), function (b) { b.remove(); });
          } else if (ninth && !ninth.querySelector('.xui-mg-more')) {
            var more = document.createElement('button');
            more.type = 'button';
            more.className = 'xui-mg-more';
            more.textContent = '+' + (n - 9);
            more.title = '展开全部 ' + n + ' 张';
            more.addEventListener('click', function (ev) {
              ev.preventDefault(); ev.stopPropagation();
              container.setAttribute('data-expanded', '1');
              more.remove();
            }, true);
            ninth.appendChild(more);
          }
        } else {
          Array.prototype.forEach.call(container.querySelectorAll('.xui-mg-more'), function (b) { b.remove(); });
          container.removeAttribute('data-expanded');
        }
      });
    } catch (e) { /* ignore */ }
  }

  // 阻止广告外链跳转 + 尝试内嵌播放
  function onDocumentClickCapture(e) {
    if (!settings.blockAdVideoLinks) return;
    try {
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a) return;
      var art = a.closest('article');
      if (!art || !art.classList.contains('xui-promoted')) return;
      var href = a.href || '';
      if (/^https?:\/\//i.test(href) && !/^https?:\/\/(www\.)?(x|twitter)\.com\//i.test(href)) {
        e.preventDefault(); e.stopPropagation();
        var v = art.querySelector('video');
        if (v) { try { v.play(); } catch (err) { /* ignore */ } }
        toast('已阻止广告外链，尝试内嵌播放');
      }
    } catch (err) { /* ignore */ }
  }

  // 默认停在 Following（实验）
  var didDefaultFollowing = false;
  function maybeDefaultFollowing() {
    if (!settings.defaultFollowing || didDefaultFollowing) return;
    if ((location.pathname || '') !== '/') return;
    try {
      var tabs = document.querySelectorAll('[role="tablist"] [role="tab"]');
      for (var i = 0; i < tabs.length; i++) {
        var txt = (tabs[i].textContent || '').trim();
        if (/^(Following|正在关注)$/i.test(txt)) {
          if (tabs[i].getAttribute('aria-selected') !== 'true') tabs[i].click();
          didDefaultFollowing = true;
          break;
        }
      }
    } catch (e) { /* ignore */ }
  }

  // 统一动态扫描（打标推广 + 注入/移除下载按钮 + 实验项）
  function scanDynamic() {
    if (isSettling()) return; // 路由切换后先让 React 渲染稳定，避免注入物与重渲染打架
    try {
      if (settings.hidePromoted || settings.hideAdVideoPosts || settings.blockAdVideoLinks) {
        var arts = document.querySelectorAll('article[data-testid="tweet"]');
        Array.prototype.forEach.call(arts, function (art) {
          var promo = isPromoted(art);
          if (promo) art.classList.add('xui-promoted'); else art.classList.remove('xui-promoted');
          if (promo && hasVideo(art)) art.classList.add('xui-has-video'); else art.classList.remove('xui-has-video');
        });
      }
    } catch (e) { /* ignore */ }
    try {
      if (settings.downloadButtons) addDownloadButtons(); else removeDownloadButtons();
    } catch (e) { /* ignore */ }
    try { applyMediaGrid(); } catch (e) { /* ignore */ }
    try { maybeDefaultFollowing(); } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------------------
  // 设置浮层 UI（独立 Shadow DOM；右下角胶囊 + 就地展开面板 + 顶部标签页）
  // ---------------------------------------------------------------------------
  var UI_CSS = [
    ':host{all:initial;}',
    '.xui-root{',
    '  --bg:#ffffff; --fg:#0f1419; --muted:#536471; --line:#e1e8ed; --field:#f7f9f9;',
    '  --accent:#1d9bf0; --danger:#f4212e;',
    '  font-family:-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,"Microsoft YaHei",sans-serif;',
    '  font-size:13px; line-height:1.5; color:var(--fg);',
    '}',
    '.xui-root *{ box-sizing:border-box; }',
    '.xui-root[data-theme="dark"]{ --bg:#15202b; --fg:#e7e9ea; --muted:#8b98a5; --line:#38444d; --field:#1e2732; }',

    /* ===== 胶囊按钮（可拖动 / 可隐藏） ===== */
    '.xui-capsule{ display:flex; align-items:center; gap:6px; height:40px; padding:0 14px; border-radius:999px;',
    '  border:2px solid rgba(255,255,255,.92); cursor:grab; touch-action:none; user-select:none;',
    '  background:linear-gradient(180deg,#1d9bf0,#1a7fd0); color:#fff; font-size:14px; font-weight:700;',
    '  box-shadow:0 4px 16px rgba(29,155,240,.55), 0 1px 4px rgba(0,0,0,.35); }',
    '.xui-capsule:hover{ filter:brightness(1.08); box-shadow:0 6px 20px rgba(29,155,240,.7); }',
    '.xui-capsule[data-dragging="true"]{ cursor:grabbing; filter:brightness(1.12); }',
    '.xui-capsule[hidden]{ display:none; }',
    '.xui-capicon{ font-size:18px; line-height:1; }',

    /* ===== 就地展开的浮层面板（不遮全屏，字体跟随全局倍率） ===== */
    '.xui-panel{ position:fixed; display:flex; flex-direction:column; width:clamp(480px,56vw,560px);',
    '  height:min(80vh,760px); background:var(--bg); color:var(--fg); border:1px solid var(--line);',
    '  border-radius:14px; box-shadow:0 18px 50px rgba(0,0,0,.42); overflow:hidden; z-index:2;',
    '  font-size:calc(13px * var(--xui-ui-gs, 1)); }',
    '.xui-panel[hidden]{ display:none; }',

    /* ===== 顶栏 ===== */
    '.xui-phead{ flex:0 0 auto; display:flex; align-items:center; gap:8px; padding:10px 12px;',
    '  border-bottom:1px solid var(--line); background:var(--bg); }',
    '.xui-title{ font-size:1.08em; font-weight:700; white-space:nowrap; }',
    '.xui-title small{ margin-left:4px; color:var(--muted); font-weight:400; font-size:.7em; }',
    '.xui-searchwrap{ flex:1 1 auto; min-width:70px; display:flex; justify-content:flex-end; }',
    '.xui-search{ width:100%; max-width:200px; padding:6px 10px; border-radius:9px; border:1px solid var(--line);',
    '  background:var(--field); color:var(--fg); font-size:.9em; outline:none; }',
    '.xui-search:focus{ border-color:var(--accent); }',
    '.xui-close{ flex:0 0 auto; border:none; background:transparent; color:var(--muted); font-size:1.45em;',
    '  line-height:1; cursor:pointer; padding:0 4px; border-radius:6px; }',
    '.xui-close:hover{ background:var(--field); color:var(--fg); }',

    /* ===== 顶部横向分类标签 ===== */
    '.xui-nav{ flex:0 0 auto; display:flex; gap:4px; padding:8px 10px; overflow-x:auto; overflow-y:hidden;',
    '  border-bottom:1px solid var(--line); background:var(--field); }',
    '.xui-navitem{ display:flex; align-items:center; gap:5px; flex:0 0 auto; padding:6px 10px;',
    '  border-radius:999px; border:1px solid transparent; background:transparent; color:var(--muted);',
    '  font-size:.9em; white-space:nowrap; cursor:pointer; }',
    '.xui-navitem:hover{ background:rgba(29,155,240,.10); }',
    '.xui-navitem[data-active="true"]{ background:var(--bg); color:var(--fg); border-color:var(--line); font-weight:700; }',
    '.xui-navicon{ opacity:.85; }',
    '.xui-navbadge{ color:var(--accent); font-size:.72em; font-weight:600; }',

    /* ===== 内容区 ===== */
    '.xui-content{ flex:1 1 auto; min-height:0; overflow-y:auto; overscroll-behavior:contain; padding:14px 16px 28px; }',
    '.xui-cat[hidden]{ display:none; }',
    '.xui-cathead{ display:flex; align-items:baseline; gap:8px; margin:0 0 4px; font-size:1.1em; font-weight:700; }',
    '.xui-catbadge{ color:var(--accent); font-size:.72em; font-weight:600; }',
    '.xui-catdesc{ margin:0 0 12px; color:var(--muted); font-size:.85em; }',
    '.xui-sub{ margin:16px 0 4px; color:var(--muted); font-size:.78em; font-weight:700; letter-spacing:.04em; }',
    '.xui-sub[hidden]{ display:none; }',

    /* ===== 设置行 ===== */
    '.xui-row{ position:relative; display:flex; align-items:center; gap:14px; padding:10px 0 10px 12px;',
    '  border-bottom:1px solid var(--line); }',
    '.xui-row:last-child{ border-bottom:none; }',
    '.xui-row[hidden]{ display:none; }',
    '.xui-row::before{ content:""; position:absolute; left:0; top:8px; bottom:8px; width:2px;',
    '  border-radius:2px; background:transparent; }',
    '.xui-row.xui-changed::before{ background:var(--accent); }',
    '.xui-row.xui-hit, .xui-note.xui-hit{ background:rgba(29,155,240,.08); border-radius:8px; }',
    '.xui-row-block{ display:block; }',
    '.xui-blockhead{ display:flex; align-items:flex-start; gap:12px; }',
    '.xui-label{ flex:1 1 auto; min-width:0; }',
    '.xui-ltext{ font-size:1em; }',
    '.xui-ldesc{ margin-top:2px; color:var(--muted); font-size:.82em; }',
    '.xui-diagval{ margin-top:6px; padding:8px 10px; border:1px solid var(--line); border-radius:8px;',
    '  font:11px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace; color:var(--muted); word-break:break-word; }',
    '.xui-ctl{ flex:0 0 auto; display:flex; align-items:center; gap:8px; }',

    /* ===== 控件 ===== */
    '.xui-switch{ position:relative; display:inline-flex; width:40px; height:22px; flex:0 0 auto; }',
    '.xui-switch input{ position:absolute; inset:0; width:100%; height:100%; margin:0; opacity:0; cursor:pointer; }',
    '.xui-switch .xui-track{ position:absolute; inset:0; border-radius:999px; background:var(--line);',
    '  transition:background .15s; pointer-events:none; }',
    '.xui-switch .xui-track::after{ content:""; position:absolute; top:2px; left:2px; width:18px; height:18px;',
    '  border-radius:50%; background:#fff; box-shadow:0 1px 3px rgba(0,0,0,.35); transition:transform .15s; }',
    '.xui-switch input:checked + .xui-track{ background:var(--accent); }',
    '.xui-switch input:checked + .xui-track::after{ transform:translateX(18px); }',
    '.xui-switch input:focus-visible + .xui-track{ outline:2px solid var(--accent); outline-offset:2px; }',
    '.xui-switch input:disabled + .xui-track{ opacity:.5; }',
    '.xui-range{ flex:0 0 140px; min-width:96px; accent-color:var(--accent); }',
    '.xui-range:disabled{ opacity:.45; }',
    '.xui-out{ flex:0 0 58px; text-align:right; color:var(--muted); font-size:.86em; font-variant-numeric:tabular-nums; }',
    '.xui-row.xui-region .xui-range{ flex-basis:120px; }',
    '.xui-row.xui-region .xui-out{ flex-basis:96px; }',
    '.xui-text{ width:200px; max-width:100%; padding:6px 10px; border-radius:8px; border:1px solid var(--line);',
    '  background:var(--field); color:var(--fg); font-size:.92em; outline:none; }',
    '.xui-text:focus{ border-color:var(--accent); }',
    '.xui-css{ width:100%; height:160px; margin-top:8px; padding:10px; border-radius:8px;',
    '  border:1px solid var(--line); background:var(--field); color:var(--fg); font-size:.86em;',
    '  font-family:ui-monospace,Consolas,"Courier New",monospace; line-height:1.5; resize:vertical; outline:none; }',
    '.xui-css:focus{ border-color:var(--accent); }',
    '.xui-seg{ display:inline-flex; border:1px solid var(--line); border-radius:9px; overflow:hidden; background:var(--field); }',
    '.xui-segbtn{ border:none; background:transparent; color:var(--muted); font-size:.85em; padding:6px 10px;',
    '  cursor:pointer; white-space:nowrap; }',
    '.xui-segbtn + .xui-segbtn{ border-left:1px solid var(--line); }',
    '.xui-segbtn:hover{ color:var(--fg); }',
    '.xui-segbtn[data-active="true"]{ background:var(--accent); color:#fff; font-weight:600; }',

    /* ===== 单行复原（仅改动行出现） ===== */
    '.xui-revert{ border:none; background:transparent; color:var(--muted); font-size:1.1em; line-height:1;',
    '  cursor:pointer; padding:2px 4px; border-radius:6px; opacity:0; transition:opacity .12s; }',
    '.xui-row:hover .xui-revert, .xui-revert:focus-visible{ opacity:1; }',
    '.xui-revert:hover{ background:var(--field); color:var(--accent); }',
    '.xui-row:not(.xui-changed) .xui-revert{ display:none; }',

    /* ===== 按钮 / 说明 / 底栏 ===== */
    '.xui-btn{ border:1px solid var(--line); background:var(--field); color:var(--fg); border-radius:9px;',
    '  padding:6px 12px; font-size:.88em; cursor:pointer; }',
    '.xui-btn:hover{ border-color:var(--accent); }',
    '.xui-btn.xui-danger{ color:var(--danger); border-color:rgba(244,33,46,.45); }',
    '.xui-btn.xui-danger:hover{ background:rgba(244,33,46,.08); }',
    '.xui-actions{ display:flex; flex-wrap:wrap; gap:8px; margin-top:10px; }',
    '.xui-note{ margin:12px 0 0; padding:10px 12px; border:1px dashed var(--line); border-radius:10px;',
    '  color:var(--muted); font-size:.84em; }',
    '.xui-note[hidden]{ display:none; }',
    '.xui-pfoot{ flex:0 0 auto; display:flex; align-items:center; gap:8px; padding:10px 12px;',
    '  border-top:1px solid var(--line); background:var(--bg); flex-wrap:wrap; }',
    '.xui-footright{ margin-left:auto; display:flex; align-items:center; gap:8px; flex-wrap:wrap; }',
    '.xui-saved{ color:var(--muted); font-size:.76em; white-space:nowrap; }',

    /* ===== 轻提示 ===== */
    '.xui-toast{ position:fixed; left:50%; bottom:28px; transform:translate(-50%,8px); background:var(--fg);',
    '  color:var(--bg); padding:9px 14px; border-radius:9px; font-size:12px; box-shadow:0 8px 24px rgba(0,0,0,.35);',
    '  opacity:0; transition:opacity .2s, transform .2s; pointer-events:none; z-index:3; }',
    '.xui-toast.show{ opacity:1; transform:translate(-50%,0); }',

    /* ===== HLS 直链提示（仅 m3u8，无直连 mp4 时给出复制） ===== */
    '.xui-hlsinfo{ position:fixed; left:50%; bottom:24px; transform:translateX(-50%); width:min(560px,calc(100vw - 24px));',
    '  background:var(--bg); color:var(--fg); border:1px solid var(--line); border-radius:12px;',
    '  box-shadow:0 14px 40px rgba(0,0,0,.42); padding:14px 16px; z-index:5; font-size:calc(13px * var(--xui-ui-gs,1)); }',
    '.xui-hlstitle{ font-weight:700; margin-bottom:6px; }',
    '.xui-hlsdesc{ color:var(--muted); font-size:.85em; margin-bottom:8px; line-height:1.45; }',
    '.xui-hlsrow{ display:flex; gap:8px; align-items:center; }',
    '.xui-hlsurl{ flex:1 1 auto; min-width:0; padding:6px 10px; border-radius:8px; border:1px solid var(--line);',
    '  background:var(--field); color:var(--fg); font-size:.85em; outline:none; }',

    /* ===== 窄屏降级（只改布局，不删项） ===== */
    '@media (max-width:560px){',
    '  .xui-panel{ width:calc(100vw - 12px); height:calc(100vh - 80px); border-radius:12px; }',
    '  .xui-content{ padding:12px 14px 24px; }',
    '  .xui-row{ flex-direction:column; align-items:stretch; gap:8px; padding-left:10px; }',
    '  .xui-ctl{ width:100%; }',
    '  .xui-range{ flex:1 1 auto; }',
    '  .xui-row.xui-region .xui-range{ flex:1 1 auto; }',
    '  .xui-text{ width:100%; }',
    '  .xui-footright{ width:100%; justify-content:flex-end; }',
    '}'
  ].join('\n');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function uiNum(v, min, max, def, step) {
    var n = typeof v === 'number' ? v : parseFloat(v);
    if (!isFinite(n)) return def;
    n = Math.max(min, Math.min(max, n));
    if (step) n = Math.round(n / step) * step;
    return Math.round(n * 10000) / 10000;
  }

  // ---- 面板数据模型：5 个分类，全部设置项 ----
  var REGIONS = [
    { key: 'timeline', label: '时间线主列', search: 'timeline 时间线 主列' },
    { key: 'sidebar', label: '侧栏', search: 'sidebar 侧栏 侧边栏' },
    { key: 'notifications', label: '通知页', search: 'notifications 通知' },
    { key: 'modal', label: '弹窗 / 详情', search: 'modal 弹窗 详情 dialog' }
  ];

  var CATS = [
    {
      id: 'read', icon: 'Aa', label: '阅读',
      desc: '整页字号、分区块倍率、行高与字重。拖动滑块即时生效。',
      items: [
        { kind: 'range', key: 'fontScale', label: '全局字号', desc: '85%–150% 等比缩放整页文字；快捷键 Alt+↑ / Alt+↓', min: 85, max: 150, step: 5, fmt: 'percent', search: '字号 字体 大小 font size scale 缩放 倍率' },
        { kind: 'sub', label: '分区块单独倍率' },
        { kind: 'region', key: 'timeline', label: '时间线主列', desc: '未开启时跟随全局字号', search: 'timeline 时间线 主列' },
        { kind: 'region', key: 'sidebar', label: '侧栏', desc: '未开启时跟随全局字号', search: 'sidebar 侧栏 侧边栏' },
        { kind: 'region', key: 'notifications', label: '通知页', desc: '未开启时跟随全局字号', search: 'notifications 通知' },
        { kind: 'region', key: 'modal', label: '弹窗 / 详情', desc: '未开启时跟随全局字号', search: 'modal 弹窗 详情 dialog' },
        { kind: 'range', key: 'lineHeight', label: '正文行高', desc: '只作用于推文正文', min: 1.3, max: 1.8, step: 0.05, fmt: 'lh', search: '行高 line height 间距' },
        { kind: 'switch', key: 'bold', label: '正文略加粗', desc: '推文正文使用更粗字重', search: '加粗 bold 字重 粗体' }
      ]
    },
    {
      id: 'width', icon: '↔', label: '宽度与布局',
      desc: '时间线宽度与页面布局精简。列宽按字号倍率补偿，窗口过窄时自动收敛。',
      items: [
        { kind: 'range', key: 'colWidth', label: '时间线宽度', desc: '主列视觉宽度（600–1400px），窗口窄时自动收敛', min: 600, max: 1400, step: 10, fmt: 'px', search: '宽度 列宽 width column 时间线' },
        { kind: 'diag', key: 'colWidth', label: '列宽诊断', desc: '主列实际宽度与限制来源（拖动滑块时实时刷新）', search: '诊断 diag 列宽 宽度 限制 祖先 排查' },
        { kind: 'switch', key: 'hideTopBar', label: '隐藏吸顶顶栏', search: '顶栏 topbar 吸顶 header 头部' },
        { kind: 'switch', key: 'noTimelineBorder', label: '去时间线边框', search: '边框 border 分隔线 线条' },
        { kind: 'switch', key: 'inlineVideo', label: '视频内嵌播放', desc: '实验项，失败自动降级', search: '视频 video 内嵌 inline 实验' },
        { kind: 'switch', key: 'defaultFollowing', label: '默认停在 Following', desc: '实验项，失败自动降级', search: 'following 正在关注 默认 实验' },
        { kind: 'switch', key: 'restoreExternalTitles', label: '还原外链标题', desc: '实验项：无网络请求，只展示链接原文', search: '外链 标题 link title 实验' }
      ]
    },
    {
      id: 'denoise', icon: '⊘', label: '去噪',
      desc: '全部默认关闭；每个开关独立生效，失效只影响自身。',
      items: [
        { kind: 'sub', label: '推广 / 广告' },
        { kind: 'switch', key: 'hidePromoted', label: '隐藏推广帖', desc: '识别 Ad / Promoted / 推广 标签', search: '推广 广告 promoted ad 推广帖' },
        { kind: 'switch', key: 'blockAdVideoLinks', label: '阻止广告外链跳转', desc: '改为内嵌播放，不打开广告链接', search: '广告 外链 ad link 跳转 内嵌' },
        { kind: 'switch', key: 'hideAdVideoPosts', label: '隐藏带外链的广告视频帖', desc: '更激进，可能少见到部分视频', search: '广告视频 ad video 隐藏' },
        { kind: 'sub', label: '页面杂物' },
        { kind: 'switch', key: 'hideTrends', label: '隐藏右侧趋势栏', desc: '隐藏整个右侧栏（趋势 / 推荐 / 侧栏搜索），隐藏后主列可用宽度更大', search: '趋势 trends 右侧栏 侧栏' },
        { kind: 'switch', key: 'hideWhoToFollow', label: '隐藏「Who to follow / 为你推荐」', search: '推荐 who to follow 为你推荐 you might like' },
        { kind: 'switch', key: 'hideViewCount', label: '隐藏浏览量等虚荣数字', search: '浏览量 查看数 views 虚荣 数字' },
        { kind: 'switch', key: 'hideGrokCallsMoney', label: '隐藏 Grok / Calls / Money 入口', search: 'grok calls money 新入口' },
        { kind: 'switch', key: 'hideSearchBar', label: '隐藏搜索栏', desc: '谨慎：会同时隐藏页面顶部搜索', search: '搜索 search bar 搜索栏' }
      ]
    },
    {
      id: 'media', icon: '▦', label: '媒体与下载',
      desc: '多图按张数重排，右上角下载按钮可单独关闭。',
      items: [
        { kind: 'switch', key: 'downloadButtons', label: '显示媒体下载按钮', desc: '悬停图片 / 视频时出现，不干扰原点击与全屏', search: '下载 download 按钮 媒体' },
        { kind: 'switch', key: 'videoDownload', label: '流式视频直链下载', desc: '拦截 GraphQL 响应取 mp4 直链；仅 m3u8 时给直链+复制', search: '视频 video 流式 blob mse 直链 mp4 m3u8 下载' },
        { kind: 'switch', key: 'mediaGrid', label: '多图九宫格', desc: '仅 3 张及以上重排；1–2 张保持 X 原生。3 左大右两小 / 4 四宫格 / 5–9 九宫格', search: '九宫格 网格 grid 多图 布局 相册 media' },
        { kind: 'seg', key: 'mediaScheme', label: '多图方案', desc: '方案 1 九宫格铺满；方案 2 首图大图；方案 3 紧凑封面（1px 小缝隙 + 16:9 横向比例，均 cover 无黑边）', search: '方案 布局 scheme contain cover 裁切 大图 缩略图', options: [{ v: 'grid', label: '九宫格' }, { v: 'feature', label: '大图优先' }, { v: 'compact', label: '紧凑封面' }] },
        { kind: 'text', key: 'filenamePrefix', label: '文件名前缀', placeholder: '可留空（默认无前缀）', desc: '命名：前缀_用户名_推文ID_序号.扩展名', search: '前缀 prefix 文件名 filename 命名' },
        { kind: 'note', label: '说明', text: '超过 9 张先铺满 9 格，点第 9 格「+N」展开；点图仍走 X 原生大图。流式视频（blob:/MSE）改从 GraphQL 直链下载，仅有 m3u8 时给直链+复制。无法识别的结构保持原样（自动降级）。', search: '媒体 布局 media layout 图片 视频 说明' }
      ]
    },
    {
      id: 'advanced', icon: '⋯', label: '高级',
      desc: '自定义样式与批量操作。批量操作会二次确认。',
      items: [
        { kind: 'css', key: 'customCss', label: '自定义 CSS', desc: '追加在脚本样式之后，留空即禁用', placeholder: '例如：.r-1habvwh { color: red; }', search: '自定义 css custom 样式 兜底' },
        { kind: 'button', action: 'resetAll', label: '恢复全部默认', desc: '重置所有分类，并恢复按钮位置', danger: true, search: '重置 恢复 全部 reset 默认' },
        { kind: 'button', action: 'resetGear', label: '恢复按钮位置', desc: '把胶囊按钮移回默认右下角', search: '按钮 位置 胶囊 gear position 复位' },
        { kind: 'button', action: 'hideGear', label: '隐藏胶囊按钮', desc: '隐藏后可从脚本菜单「显示/隐藏设置按钮」恢复', search: '隐藏 按钮 hide capsule 收起' }
      ]
    }
  ];

  // 可绑定设置项的扁平表（不含子节 / 说明 / 按钮）
  var FIELDS = [];
  CATS.forEach(function (cat) {
    cat.items.forEach(function (it) {
      if (it.kind === 'switch' || it.kind === 'range' || it.kind === 'text' || it.kind === 'css' || it.kind === 'region' || it.kind === 'seg') {
        FIELDS.push({ kind: it.kind, key: it.key, cat: cat.id, min: it.min, max: it.max, step: it.step, fmt: it.fmt });
      }
    });
  });

  function rowAttrs(it) {
    var hay = it.label + ' ' + (it.search || '') + (it.desc ? ' ' + it.desc : '');
    var attrs = ' data-search="' + esc(hay) + '"';
    if (it.kind === 'region') attrs += ' data-region="' + it.key + '"';
    else if (it.kind === 'diag') attrs += ' data-diag="' + it.key + '"';
    else if (it.key) attrs += ' data-key="' + it.key + '"';
    return attrs;
  }

  function labelHtml(it) {
    return '<div class="xui-label"><div class="xui-ltext">' + esc(it.label) + '</div>' +
      (it.desc ? '<div class="xui-ldesc">' + esc(it.desc) + '</div>' : '') + '</div>';
  }

  function revertBtn(extra) {
    return '<button class="xui-revert" type="button" title="恢复此项默认" aria-label="恢复此项默认"' +
      (extra || '') + '>\u21ba</button>';
  }

  function rowSwitch(it) {
    return '<div class="xui-row" data-kind="switch"' + rowAttrs(it) + '>' + labelHtml(it) +
      '<div class="xui-ctl"><label class="xui-switch"><input type="checkbox" class="xui-in">' +
      '<span class="xui-track"></span></label>' + revertBtn('') + '</div></div>';
  }

  function rowRange(it) {
    return '<div class="xui-row" data-kind="range"' + rowAttrs(it) + '>' + labelHtml(it) +
      '<div class="xui-ctl"><input type="range" class="xui-range xui-in" min="' + it.min + '" max="' + it.max +
      '" step="' + it.step + '"><output class="xui-out"></output>' + revertBtn('') + '</div></div>';
  }

  function rowRegion(it) {
    return '<div class="xui-row xui-region" data-kind="region"' + rowAttrs(it) + '>' + labelHtml(it) +
      '<div class="xui-ctl">' +
      '<label class="xui-switch"><input type="checkbox" class="xui-ov" data-region="' + it.key + '">' +
      '<span class="xui-track"></span></label>' +
      '<input type="range" class="xui-range xui-ovrange" data-region="' + it.key + '" min="85" max="150" step="5" disabled>' +
      '<output class="xui-out xui-ovout" data-region="' + it.key + '"></output>' +
      revertBtn(' data-region="' + it.key + '"') +
      '</div></div>';
  }

  function rowText(it) {
    return '<div class="xui-row" data-kind="text"' + rowAttrs(it) + '>' + labelHtml(it) +
      '<div class="xui-ctl"><input type="text" class="xui-text xui-in" placeholder="' + esc(it.placeholder || '') + '">' +
      revertBtn('') + '</div></div>';
  }

  function rowCss(it) {
    return '<div class="xui-row xui-row-block" data-kind="css"' + rowAttrs(it) + '>' +
      '<div class="xui-blockhead">' + labelHtml(it) + revertBtn('') + '</div>' +
      '<textarea class="xui-css xui-in" placeholder="' + esc(it.placeholder || '') + '" spellcheck="false"></textarea></div>';
  }

  function rowSeg(it) {
    var btns = (it.options || []).map(function (o) {
      return '<button type="button" class="xui-segbtn" data-val="' + esc(o.v) + '">' + esc(o.label) + '</button>';
    }).join('');
    return '<div class="xui-row" data-kind="seg"' + rowAttrs(it) + '>' + labelHtml(it) +
      '<div class="xui-ctl"><div class="xui-seg">' + btns + '</div>' + revertBtn('') + '</div></div>';
  }

  function rowButton(it) {
    return '<div class="xui-row xui-row-block" data-kind="button"' + rowAttrs(it) + '>' +
      '<div class="xui-blockhead">' + labelHtml(it) + '</div>' +
      '<div class="xui-actions"><button class="xui-btn' + (it.danger ? ' xui-danger' : '') +
      '" type="button" data-action="' + it.action + '">' + esc(it.label) + '</button></div></div>';
  }

  function rowDiag(it) {
    return '<div class="xui-row xui-row-block" data-kind="diag"' + rowAttrs(it) + '>' +
      '<div class="xui-blockhead">' + labelHtml(it) + '</div>' +
      '<div class="xui-diagval">正在读取…</div></div>';
  }

  function rowNote(it) {
    return '<div class="xui-note" data-kind="note"' + rowAttrs(it) + '><strong>' + esc(it.label) + '</strong>　' +
      esc(it.text) + '</div>';
  }

  function catHtml(cat) {
    var body = cat.items.map(function (it) {
      if (it.kind === 'sub') return '<div class="xui-sub">' + esc(it.label) + '</div>';
      if (it.kind === 'switch') return rowSwitch(it);
      if (it.kind === 'range') return rowRange(it);
      if (it.kind === 'region') return rowRegion(it);
      if (it.kind === 'text') return rowText(it);
      if (it.kind === 'css') return rowCss(it);
      if (it.kind === 'seg') return rowSeg(it);
      if (it.kind === 'button') return rowButton(it);
      if (it.kind === 'diag') return rowDiag(it);
      if (it.kind === 'note') return rowNote(it);
      return '';
    }).join('');
    return '<section class="xui-cat" data-cat="' + cat.id + '" hidden>' +
      '<h3 class="xui-cathead">' + esc(cat.label) + '<span class="xui-catbadge" data-catbadge="' + cat.id + '"></span></h3>' +
      (cat.desc ? '<p class="xui-catdesc">' + esc(cat.desc) + '</p>' : '') + body + '</section>';
  }

  function navHtml() {
    return CATS.map(function (c) {
      return '<button class="xui-navitem" type="button" data-cat="' + c.id + '">' +
        '<span class="xui-navicon">' + esc(c.icon) + '</span>' +
        '<span class="xui-navlabel">' + esc(c.label) + '</span>' +
        '<span class="xui-navbadge" data-navbadge="' + c.id + '"></span></button>';
    }).join('');
  }

  var hostEl = null, shadow = null, wrap = null;
  var el = { activeCat: 'read' };

  function buildUi() {
    var container = document.createElement('div');
    container.className = 'xui-root';
    container.setAttribute('data-theme', 'light');
    container.innerHTML =
      '<style>' + UI_CSS + '</style>' +
      '<button class="xui-capsule" type="button" title="X 界面设置（可拖动）" aria-label="X 界面设置">' +
        '<span class="xui-capicon">\u2699</span><span>设置</span></button>' +
      '<section class="xui-panel" role="dialog" aria-label="X 界面设置" hidden>' +
        '<header class="xui-phead">' +
          '<div class="xui-title">X 界面优化<small>v' + VERSION + '</small></div>' +
          '<div class="xui-searchwrap"><input type="search" class="xui-search" placeholder="搜索设置项"></div>' +
          '<button class="xui-close" type="button" title="关闭" aria-label="关闭">\u00d7</button>' +
        '</header>' +
        '<nav class="xui-nav">' + navHtml() + '</nav>' +
        '<div class="xui-content">' + CATS.map(catHtml).join('') + '</div>' +
        '<footer class="xui-pfoot">' +
          '<button class="xui-btn xui-reset-cat" type="button">恢复默认（当前分类）</button>' +
          '<div class="xui-footright">' +
            '<span class="xui-saved">已自动保存 · 即时生效</span>' +
            '<button class="xui-btn xui-export" type="button">导出设置</button>' +
            '<button class="xui-btn xui-import" type="button">导入设置</button>' +
            '<input type="file" class="xui-file" accept="application/json,.json" hidden>' +
          '</div>' +
        '</footer>' +
      '</section>';
    return container;
  }

  function detectTheme() {
    var dark = null;
    try {
      var bg = getComputedStyle(document.body).backgroundColor || '';
      var m = bg.match(/rgba?\(([^)]+)\)/);
      if (m) {
        var p = m[1].split(',').map(function (x) { return parseFloat(x); });
        var a = p.length >= 4 ? p[3] : 1;
        if (a > 0.05) {
          var lum = 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
          dark = lum < 128;
        }
      }
    } catch (e) { /* ignore */ }
    if (dark === null) {
      try { dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) { dark = false; }
    }
    return dark ? 'dark' : 'light';
  }

  function refreshTheme() { if (wrap) wrap.setAttribute('data-theme', detectTheme()); }

  function toast(msg) {
    try {
      if (!wrap) return;
      var t = document.createElement('div');
      t.className = 'xui-toast';
      t.textContent = msg;
      wrap.appendChild(t);
      requestAnimationFrame(function () { t.classList.add('show'); });
      setTimeout(function () { t.classList.remove('show'); setTimeout(function () { t.remove(); }, 250); }, 2400);
    } catch (e) { /* ignore */ }
  }

  // HLS（m3u8）直链提示：给出可复制的直链 + 外部工具建议（无法经 GM_download 直接下 HLS）
  var hlsBox = null;
  function copyText(txt) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(txt).then(function () { toast('已复制 m3u8 直链'); }).catch(function () { fallbackCopy(txt); });
        return;
      }
    } catch (e) { /* ignore */ }
    fallbackCopy(txt);
  }
  function fallbackCopy(txt) {
    try {
      var i = document.createElement('textarea');
      i.value = txt; i.style.cssText = 'position:fixed;opacity:0;left:-9999px;';
      document.body.appendChild(i); i.select();
      document.execCommand('copy'); i.remove();
      toast('已复制 m3u8 直链');
    } catch (e) { toast('复制失败，请手动选择链接'); }
  }
  function showHlsInfo(url) {
    try {
      ensureHost();
      if (!wrap) { toast('该视频为 HLS 流式，m3u8 直链：' + url); return; }
      if (!hlsBox || !hlsBox.isConnected) {
        hlsBox = document.createElement('div');
        hlsBox.className = 'xui-hlsinfo';
        hlsBox.innerHTML =
          '<div class="xui-hlstitle">该视频是流式（HLS），没有直连 mp4</div>' +
          '<div class="xui-hlsdesc">可用 ffmpeg / Gopeed / N_m3u8DL-RE 等外部工具下载下面的 m3u8；或复制到播放器。</div>' +
          '<div class="xui-hlsrow"><input class="xui-hlsurl" type="text" readonly spellcheck="false">' +
          '<button class="xui-btn xui-hlscopy" type="button">复制</button>' +
          '<button class="xui-btn xui-hlsclose" type="button">关闭</button></div>';
        wrap.appendChild(hlsBox);
        hlsBox.querySelector('.xui-hlscopy').addEventListener('click', function () {
          try { copyText(hlsBox.querySelector('.xui-hlsurl').value); } catch (e) { /* ignore */ }
        });
        hlsBox.querySelector('.xui-hlsclose').addEventListener('click', function () {
          try { hlsBox.remove(); } catch (e) { /* ignore */ } hlsBox = null;
        });
      }
      var inp = hlsBox.querySelector('.xui-hlsurl');
      if (inp) { inp.value = url; try { inp.focus(); inp.select(); } catch (e) { /* ignore */ } }
      toast('该视频为 HLS，已给出 m3u8 直链');
    } catch (e) { try { toast('该视频为流式 HLS，m3u8 直链：' + url); } catch (e2) { /* ignore */ } }
  }

  // ---- 胶囊按钮：可拖动悬浮（记住位置 / 窗口变小保持可见 / 可恢复默认） ----
  var GEAR_MARGIN = 12;
  var suppressGearClick = false;
  function gearSize() {
    var r = hostEl ? hostEl.getBoundingClientRect() : null;
    return { w: (r && r.width) || 96, h: (r && r.height) || 40 };
  }
  function gearBounds() {
    var s = gearSize();
    var right = Math.max(0, window.innerWidth - s.w - GEAR_MARGIN);
    var bottom = Math.max(0, window.innerHeight - s.h - GEAR_MARGIN);
    return { left: Math.min(GEAR_MARGIN, right), top: Math.min(GEAR_MARGIN, bottom), right: right, bottom: bottom };
  }
  function applyFloatingPosition() {
    if (!hostEl) return;
    var pos = settings.gearPos;
    if (!pos || !isFinite(pos.x) || !isFinite(pos.y)) {
      hostEl.style.left = ''; hostEl.style.top = ''; hostEl.style.right = '20px'; hostEl.style.bottom = '20px';
      return;
    }
    var b = gearBounds(), clampPos = function (n) { return Math.max(0, Math.min(1, n)); };
    hostEl.style.left = (b.left + clampPos(pos.x) * (b.right - b.left)) + 'px';
    hostEl.style.top = (b.top + clampPos(pos.y) * (b.bottom - b.top)) + 'px';
    hostEl.style.right = 'auto'; hostEl.style.bottom = 'auto';
  }
  function saveGearPosFromDom() {
    try {
      var b = gearBounds();
      var left = parseFloat(hostEl.style.left), top = parseFloat(hostEl.style.top);
      if (!isFinite(left) || !isFinite(top)) return;
      settings.gearPos = { x: (left - b.left) / Math.max(1, b.right - b.left), y: (top - b.top) / Math.max(1, b.bottom - b.top) };
      save();
    } catch (e) { /* ignore */ }
  }
  function resetGearPosition() {
    settings.gearPos = null; save(); applyFloatingPosition();
  }
  function applyGearVisibility() {
    try { if (el.gear) el.gear.hidden = !!settings.gearHidden; } catch (e) { /* ignore */ }
  }
  function setupGearDrag() {
    if (!el.gear) return;
    var drag = null;
    var move = function (left, top) {
      var b = gearBounds();
      left = Math.max(b.left, Math.min(b.right, left));
      top = Math.max(b.top, Math.min(b.bottom, top));
      hostEl.style.left = left + 'px'; hostEl.style.top = top + 'px';
      hostEl.style.right = 'auto'; hostEl.style.bottom = 'auto';
    };
    el.gear.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || e.isPrimary === false) return;
      var r = hostEl.getBoundingClientRect();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: r.left, top: r.top, moved: false };
      suppressGearClick = false;
      try { el.gear.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    el.gear.addEventListener('pointermove', function (e) {
      if (!drag || drag.id !== e.pointerId) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved) { if (Math.sqrt(dx * dx + dy * dy) < 6) return; drag.moved = true; el.gear.setAttribute('data-dragging', 'true'); }
      move(drag.left + dx, drag.top + dy);
      e.preventDefault();
    });
    var finish = function () {
      if (!drag) return;
      var moved = drag.moved; drag = null;
      el.gear.removeAttribute('data-dragging');
      if (moved) { suppressGearClick = true; saveGearPosFromDom(); positionPanel(); }
    };
    el.gear.addEventListener('pointerup', function (e) { if (drag && e.pointerId === drag.id) finish(); });
    el.gear.addEventListener('pointercancel', function () { drag = null; el.gear.removeAttribute('data-dragging'); suppressGearClick = false; });
    el.gear.addEventListener('lostpointercapture', function (e) { if (drag && e.pointerId === drag.id) finish(); });
  }

  function ensureHost() {
    if (hostEl && hostEl.isConnected) return;
    if (!document.body) return;
    hostEl = document.getElementById('xui-host');
    if (hostEl && !shadow) shadow = hostEl.shadowRoot;
    if (!hostEl) {
      hostEl = document.createElement('div');
      hostEl.id = 'xui-host';
      hostEl.style.cssText = 'all:initial;position:fixed;right:20px;bottom:20px;z-index:2147483647;';
      shadow = hostEl.attachShadow({ mode: 'open' });
      wrap = buildUi();
      shadow.appendChild(wrap);
      document.body.appendChild(hostEl);
      mountUi();
    }
    refreshTheme();
  }

  // 面板固定在视口内、贴着胶囊展开；胶囊隐藏时落到右下角。
  function positionPanel() {
    try {
      if (!el.panel || el.panel.hidden) return;
      var vw = window.innerWidth, vh = window.innerHeight, m = 8, gap = 10;
      var pw = el.panel.offsetWidth || 520;
      var ph = el.panel.offsetHeight || Math.min(vh * 0.8, 760);
      var r = (el.gear && !el.gear.hidden) ? hostEl.getBoundingClientRect() : null;
      var left, top;
      if (r && r.width) {
        left = r.right - pw;
        top = r.top - ph - gap;
        if (top < m) top = r.bottom + gap;
      } else {
        left = vw - pw - 16;
        top = vh - ph - 16;
      }
      left = Math.max(m, Math.min(left, vw - pw - m));
      top = Math.max(m, Math.min(top, vh - ph - m));
      el.panel.style.left = Math.round(left) + 'px';
      el.panel.style.top = Math.round(top) + 'px';
    } catch (e) { /* ignore */ }
  }

  function isFocused(node) {
    try {
      if (shadow && shadow.activeElement === node) return true;
      return wrap && wrap.activeElement === node;
    } catch (e) { return false; }
  }

  function rowFor(f) {
    if (f.kind === 'region') return wrap.querySelector('.xui-row[data-region="' + f.key + '"]');
    return wrap.querySelector('.xui-row[data-key="' + f.key + '"]');
  }

  function fmtVal(f, v) {
    if (f.fmt === 'percent') return Math.round(v) + '%';
    if (f.fmt === 'px') return Math.round(v) + 'px';
    if (f.fmt === 'lh') return Number(v).toFixed(2);
    return String(v);
  }

  function isChanged(f) {
    if (f.kind === 'region') return settings.overrides[f.key] != null;
    return settings[f.key] !== DEFAULTS[f.key];
  }

  function revertField(f) {
    if (f.kind === 'region') settings.overrides[f.key] = null;
    else settings[f.key] = JSON.parse(JSON.stringify(DEFAULTS[f.key]));
    persistApply();
  }

  function wireField(f) {
    if (f.kind === 'region') return;
    var row = rowFor(f);
    if (!row) return;
    var revert = row.querySelector('.xui-revert');
    if (revert) revert.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation(); revertField(f);
    });

    if (f.kind === 'switch') {
      var cb = row.querySelector('input[type="checkbox"]');
      cb.addEventListener('change', function () {
        settings[f.key] = !!cb.checked;
        persistApply();
      });
    } else if (f.kind === 'range') {
      var rng = row.querySelector('input[type="range"]');
      rng.addEventListener('input', function () {
        settings[f.key] = uiNum(rng.value, f.min, f.max, DEFAULTS[f.key], f.step);
        persistApply();
      });
    } else if (f.kind === 'text') {
      var txt = row.querySelector('input[type="text"]');
      txt.addEventListener('input', function () {
        settings[f.key] = txt.value;
        save(); syncUi();
      });
    } else if (f.kind === 'css') {
      var ta = row.querySelector('textarea');
      var timer = null;
      ta.addEventListener('input', function () {
        settings[f.key] = ta.value;
        if (timer) clearTimeout(timer);
        timer = setTimeout(function () { save(); ensureStyle(); syncUi(); }, 300);
      });
    } else if (f.kind === 'seg') {
      Array.prototype.forEach.call(row.querySelectorAll('.xui-segbtn'), function (btn) {
        btn.addEventListener('click', function () {
          settings[f.key] = btn.getAttribute('data-val');
          persistApply();
        });
      });
    }
  }

  function wireRegion(key) {
    var row = wrap.querySelector('.xui-row[data-region="' + key + '"]');
    if (!row) return;
    var ov = row.querySelector('.xui-ov');
    var rng = row.querySelector('.xui-ovrange');
    var revert = row.querySelector('.xui-revert');
    ov.addEventListener('change', function () {
      if (ov.checked) {
        settings.overrides[key] = uiNum(settings.overrides[key] != null ? settings.overrides[key] : settings.fontScale, 85, 150, settings.fontScale, 5);
      } else {
        settings.overrides[key] = null;
      }
      persistApply();
    });
    rng.addEventListener('input', function () {
      settings.overrides[key] = uiNum(rng.value, 85, 150, settings.fontScale, 5);
      persistApply();
    });
    if (revert) revert.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      settings.overrides[key] = null;
      persistApply();
    });
  }

  function setActiveCat(id) {
    if (!el.cats || !el.cats[id]) return;
    el.activeCat = id;
    CATS.forEach(function (c) {
      if (el.cats[c.id]) el.cats[c.id].hidden = (c.id !== id);
      if (el.navItems[c.id]) el.navItems[c.id].setAttribute('data-active', c.id === id ? 'true' : 'false');
    });
    updateResetLabel();
  }

  function updateResetLabel() {
    if (!el.footReset) return;
    var cat = null;
    CATS.forEach(function (c) { if (c.id === el.activeCat) cat = c; });
    if (!cat) return;
    var n = 0;
    FIELDS.forEach(function (f) { if (f.cat === cat.id) n++; });
    el.footReset.textContent = '恢复默认（' + cat.label + ' · ' + n + ' 项）';
  }

  function changedCount(catId) {
    var n = 0;
    FIELDS.forEach(function (f) { if (f.cat === catId && isChanged(f)) n++; });
    return n;
  }

  function currentBadgeMode() {
    return String((el.search && el.search.value) || '').trim() ? 'search' : 'changed';
  }

  function updateBadges(mode) {
    if (!el.cats) return;
    CATS.forEach(function (cat) {
      var sec = el.cats[cat.id];
      var nav = el.navItems[cat.id];
      var text = '';
      if (mode === 'search') {
        var hits = parseInt((sec && sec.getAttribute('data-hits')) || '0', 10);
        text = hits > 0 ? '含匹配' : '';
      } else {
        var n = changedCount(cat.id);
        text = n > 0 ? '改' + n : '';
      }
      var nb = nav && nav.querySelector('.xui-navbadge');
      if (nb) nb.textContent = text;
      var cb = sec && sec.querySelector('.xui-catbadge');
      if (cb) cb.textContent = text;
    });
  }

  function syncUi() {
    if (!wrap) return;
    try { wrap.style.setProperty('--xui-ui-gs', String(Math.max(0.85, Math.min(1.5, settings.fontScale / 100)))); } catch (e) { /* ignore */ }
    FIELDS.forEach(function (f) {
      var row = rowFor(f);
      if (!row) return;
      row.classList.toggle('xui-changed', isChanged(f));
      if (f.kind === 'region') {
        var ov = row.querySelector('.xui-ov');
        var rng = row.querySelector('.xui-ovrange');
        var out = row.querySelector('.xui-ovout');
        var v = settings.overrides[f.key];
        ov.checked = v != null;
        rng.disabled = v == null;
        rng.value = v != null ? v : settings.fontScale;
        out.textContent = v != null ? Math.round(v) + '%' : '跟随全局 ' + Math.round(settings.fontScale) + '%';
      } else if (f.kind === 'seg') {
        Array.prototype.forEach.call(row.querySelectorAll('.xui-segbtn'), function (btn) {
          btn.setAttribute('data-active', settings[f.key] === btn.getAttribute('data-val') ? 'true' : 'false');
        });
      } else {
        var input = row.querySelector('.xui-in');
        if (!input) return;
        if (f.kind === 'switch') input.checked = !!settings[f.key];
        else if (f.kind === 'range') {
          input.value = settings[f.key];
          var o = row.querySelector('.xui-out');
          if (o) o.textContent = fmtVal(f, settings[f.key]);
        } else if (!isFocused(input)) {
          input.value = settings[f.key] || '';
        }
      }
    });
    updateBadges(currentBadgeMode());
  }

  function filterSettings() {
    if (!el.cats || !wrap) return;
    var q = String((el.search && el.search.value) || '').trim().toLowerCase();
    var searching = !!q;
    CATS.forEach(function (cat) {
      var sec = el.cats[cat.id];
      if (!sec) return;
      var hits = 0;
      var rows = sec.querySelectorAll('.xui-row[data-search], .xui-note[data-search]');
      Array.prototype.forEach.call(rows, function (row) {
        var hay = String(row.getAttribute('data-search') || '').toLowerCase();
        var hit = !searching || hay.indexOf(q) >= 0;
        row.hidden = !hit;
        row.classList.toggle('xui-hit', searching && hit);
        if (hit) hits++;
      });
      Array.prototype.forEach.call(sec.querySelectorAll('.xui-sub'), function (sub) {
        var any = false, n = sub.nextElementSibling;
        while (n && !(n.classList && n.classList.contains('xui-sub'))) {
          if (!n.hidden && n.classList && (n.classList.contains('xui-row') || n.classList.contains('xui-note'))) any = true;
          n = n.nextElementSibling;
        }
        sub.hidden = searching ? !any : false;
      });
      sec.setAttribute('data-hits', String(hits));
      if (searching) sec.hidden = hits === 0;
      else sec.hidden = cat.id !== el.activeCat;
    });
    updateBadges(searching ? 'search' : 'changed');
  }

  function persistApply() {
    save();
    apply();
    syncUi();
    filterSettings();
    scanDynamic();
  }

  function resetCategory(catId) {
    var cat = null;
    CATS.forEach(function (c) { if (c.id === catId) cat = c; });
    if (!cat) return;
    var keys = [];
    FIELDS.forEach(function (f) { if (f.cat === catId) keys.push(f); });
    if (!keys.length) return;
    var msg = '恢复「' + cat.label + '」分类的 ' + keys.length + ' 项设置为默认？\n（只影响该分类，其它分类保持不变）';
    if (!window.confirm(msg)) return;
    keys.forEach(function (f) {
      if (f.kind === 'region') settings.overrides[f.key] = null;
      else settings[f.key] = JSON.parse(JSON.stringify(DEFAULTS[f.key]));
    });
    save(); apply(); ensureStyle(); syncUi(); filterSettings(); scanDynamic();
    toast('已恢复「' + cat.label + '」默认（' + keys.length + ' 项）');
  }

  function resetAll() {
    if (!window.confirm('恢复全部设置为默认？这会重置所有分类，并恢复按钮位置。')) return;
    settings = cloneDefaults();
    save(); apply(); ensureStyle(); syncUi(); filterSettings(); scanDynamic();
    applyFloatingPosition(); applyGearVisibility();
    toast('已恢复全部默认设置');
  }

  function openSettingsPanel() {
    try {
      ensureHost();
      if (!el.panel) return;
      el.panel.hidden = false;
      el.search.value = '';
      refreshTheme();
      syncUi();
      setActiveCat(el.activeCat);
      filterSettings();
      try { updateColDiag(); } catch (e) { /* ignore */ }
      positionPanel();
      if (settings.panelOpen !== true) { settings.panelOpen = true; save(); }
      try { requestAnimationFrame(positionPanel); } catch (e) { /* ignore */ }
    } catch (e) { /* ignore */ }
  }

  function closeSettingsPanel() {
    try { if (el.panel) el.panel.hidden = true; } catch (e) { /* ignore */ }
    if (settings.panelOpen) { settings.panelOpen = false; save(); }
  }

  function onDocPointerDown(e) {
    try {
      if (!el.panel || el.panel.hidden) return;
      var path = e.composedPath ? e.composedPath() : [];
      if (path.indexOf(hostEl) >= 0) return;
      closeSettingsPanel();
    } catch (err) { /* ignore */ }
  }

  function exportJson() {
    try {
      var blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = 'x-ui-enhancer-settings.json';
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 0);
      toast('已导出设置 JSON');
    } catch (e) { toast('导出失败：' + e); }
  }

  function importJson() {
    var f = el.file.files && el.file.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var parsed = JSON.parse(String(reader.result));
        if (!window.confirm('导入将覆盖当前全部设置，继续？')) { el.file.value = ''; return; }
        settings = sanitize(parsed);
        save(); apply(); ensureStyle(); syncUi(); filterSettings(); scanDynamic();
        applyFloatingPosition(); applyGearVisibility(); positionPanel();
        toast('已导入设置');
      } catch (e) { toast('导入失败：JSON 解析错误'); }
      el.file.value = '';
    };
    reader.readAsText(f);
  }

  function mountUi() {
    el.gear = wrap.querySelector('.xui-capsule');
    el.panel = wrap.querySelector('.xui-panel');
    el.close = wrap.querySelector('.xui-close');
    el.search = wrap.querySelector('.xui-search');
    el.footReset = wrap.querySelector('.xui-reset-cat');
    el.exportBtn = wrap.querySelector('.xui-export');
    el.importBtn = wrap.querySelector('.xui-import');
    el.file = wrap.querySelector('.xui-file');
    el.navItems = {};
    el.cats = {};

    Array.prototype.forEach.call(wrap.querySelectorAll('.xui-navitem'), function (btn) {
      var id = btn.getAttribute('data-cat');
      el.navItems[id] = btn;
      btn.addEventListener('click', function () {
        el.search.value = '';
        setActiveCat(id);
        filterSettings();
      });
    });
    Array.prototype.forEach.call(wrap.querySelectorAll('.xui-cat'), function (sec) {
      el.cats[sec.getAttribute('data-cat')] = sec;
    });

    FIELDS.forEach(wireField);
    REGIONS.forEach(function (r) { wireRegion(r.key); });

    Array.prototype.forEach.call(wrap.querySelectorAll('[data-action]'), function (btn) {
      btn.addEventListener('click', function () {
        var a = btn.getAttribute('data-action');
        if (a === 'resetAll') resetAll();
        else if (a === 'resetGear') { resetGearPosition(); toast('胶囊按钮已恢复默认位置'); }
        else if (a === 'hideGear') {
          settings.gearHidden = true; save(); applyGearVisibility();
          toast('胶囊按钮已隐藏；可从脚本菜单「显示/隐藏设置按钮」恢复');
        }
      });
    });

    el.gear.addEventListener('click', function (e) {
      if (suppressGearClick) { suppressGearClick = false; e.preventDefault(); e.stopPropagation(); return; }
      if (el.panel.hidden) openSettingsPanel(); else closeSettingsPanel();
    });
    el.close.addEventListener('click', closeSettingsPanel);
    if (!el.docBound) { document.addEventListener('pointerdown', onDocPointerDown, true); el.docBound = true; }

    el.search.addEventListener('input', filterSettings);
    el.footReset.addEventListener('click', function () { resetCategory(el.activeCat); });
    el.exportBtn.addEventListener('click', exportJson);
    el.importBtn.addEventListener('click', function () { el.file.click(); });
    el.file.addEventListener('change', importJson);

    setupGearDrag();
    applyFloatingPosition();
    applyGearVisibility();
    setActiveCat('read');
    syncUi();
    filterSettings();
    if (settings.panelOpen) openSettingsPanel();
  }

  // ---------------------------------------------------------------------------
  // 快捷键 Alt+↑ / Alt+↓
  // ---------------------------------------------------------------------------
  function onKeyDown(e) {
    if (e.key === 'Escape' && el.panel && !el.panel.hidden) { closeSettingsPanel(); return; }
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      var next = settings.fontScale + (e.key === 'ArrowUp' ? 5 : -5);
      var clamped = clampNum(next, 85, 150, settings.fontScale);
      if (clamped !== settings.fontScale) { settings.fontScale = clamped; persistApply(); }
      e.preventDefault(); e.stopPropagation();
    }
  }

  // ---------------------------------------------------------------------------
  // SPA 兼容 + DOM 监听
  // ---------------------------------------------------------------------------
  var debounceTimer = null;
  function scheduleTick() {
    if (debounceTimer) return;
    debounceTimer = setTimeout(function () { debounceTimer = null; tick(); }, 150);
  }

  function tick() {
    ensureStyle();
    ensureHost();
    apply();
    refreshTheme();
    scanDynamic();
  }

  function patchHistory() {
    ['pushState', 'replaceState'].forEach(function (fn) {
      var orig = history[fn];
      if (typeof orig !== 'function' || orig.__xuiPatched) return;
      var patched = function () {
        var r = orig.apply(this, arguments);
        try { window.dispatchEvent(new Event('xui:locationchange')); } catch (e) { /* ignore */ }
        return r;
      };
      patched.__xuiPatched = true;
      history[fn] = patched;
    });
  }

  // 路由「安静期」：路由变化后短暂停掉 DOM 注入，等 React 渲染完再幂等重应用。
  // 注意：resetInjected 只清理会与 React 冲突的媒体注入（九宫格类、下载按钮），
  // 绝不碰 .xui-wide-host 与 #react-root 的变量/样式——否则路由后列宽/字号会被清回默认。
  var settleUntil = 0;
  var routeTimers = [];
  function isSettling() { return Date.now() < settleUntil; }
  function resetInjected() {
    try { clearMediaGrid(); } catch (e) { /* ignore */ }
    try { removeDownloadButtons(); } catch (e) { /* ignore */ }
  }
  function nudgeResize() {
    try { window.dispatchEvent(new Event('resize')); } catch (e) { /* ignore */ }
    try { requestAnimationFrame(function () { try { window.dispatchEvent(new Event('resize')); } catch (e) { /* ignore */ } }); } catch (e) { /* ignore */ }
  }

  function onRoute() {
    // 路由往返（列表→详情→返回）：先清掉上一页注入物，给 React 一段「安静期」渲染稳定，
    // 之后再幂等重新应用，避免下载按钮 / 九宫格 / wide-host 类在 React 重挂载时打架导致时间线空白。
    didDefaultFollowing = false;
    settleUntil = Date.now() + 600;
    // 快速连点路由：先清掉上一次路由排的定时器，避免旧回调提前把新一次路由的 settleUntil 清零
    routeTimers.forEach(function (id) { clearTimeout(id); });
    routeTimers = [];
    try { resetInjected(); } catch (e) { /* ignore */ }
    try { apply(); refreshTheme(); } catch (e) { /* ignore */ }
    [120, 350, 700, 1200].forEach(function (ms) {
      var id = setTimeout(function () {
        if (ms >= 700) settleUntil = 0;
        try { apply(); } catch (e) { /* ignore */ }
        if (ms >= 700) {
          try { refreshTheme(); scanDynamic(); nudgeResize(); } catch (e) { /* ignore */ }
        }
      }, ms);
      routeTimers.push(id);
    });
  }

  function start() {
    ensureStyle();
    apply();
    try { installNetHooks(); } catch (e) { /* ignore */ }

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('click', onDocumentClickCapture, true);
    window.addEventListener('resize', function () {
      try { applyFloatingPosition(); positionPanel(); } catch (e) { /* ignore */ }
      // 列宽按窗口可用宽度收敛：窗口变了要重算，否则内联宽度可能顶出视口。
      try { scheduleColSync(); } catch (e) { /* ignore */ }
    });

    try {
      if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand('打开设置', function () {
          try { settings.gearHidden = false; save(); } catch (e) { /* ignore */ }
          ensureHost(); applyGearVisibility(); openSettingsPanel();
        });
        GM_registerMenuCommand('显示/隐藏设置按钮', function () {
          ensureHost();
          settings.gearHidden = !settings.gearHidden; save(); applyGearVisibility();
        });
        GM_registerMenuCommand('恢复设置按钮位置', function () { resetGearPosition(); });
      }
    } catch (e) { /* ignore */ }

    window.addEventListener('popstate', onRoute);
    window.addEventListener('hashchange', onRoute);
    window.addEventListener('xui:locationchange', onRoute);
    patchHistory();

    try {
      var mo = new MutationObserver(scheduleTick);
      mo.observe(document.documentElement, { childList: true });
      if (document.body) mo.observe(document.body, { childList: true });
      else document.addEventListener('DOMContentLoaded', function () {
        if (document.body) mo.observe(document.body, { childList: true });
        tick();
      }, { once: true });
    } catch (e) { /* ignore */ }

    setInterval(tick, 1500);
    tick();
  }

  // 调试 / 离线测试接口（只读快照；不影响运行、不采集）
  try {
    window.__xuiEnhancer = Object.freeze({
      version: VERSION,
      DEFAULTS: JSON.parse(JSON.stringify(DEFAULTS)),
      sanitize: sanitize,
      clampNum: clampNum,
      computeColWidth: computeColWidth,
      availableColWidth: availableColWidth,
      applyMediaGrid: applyMediaGrid,
      safeName: safeName,
      buildName: buildName,
      origImage: origImage,
      extFromUrl: extFromUrl,
      // v0.2.4 视频直链 + 路由往返重应用（供离线测试）
      ingestGraphql: ingestGraphql,
      pickBestVariant: pickBestVariant,
      resolveVideoFromCache: resolveVideoFromCache,
      resetVideoCache: resetVideoCache,
      getVideoCache: function () { return videoCache; },
      scanDynamic: scanDynamic,
      resetInjected: resetInjected,
      markWideAncestors: markWideAncestors,
      // v0.2.6 列宽双保险 + 诊断读数（供离线/无头测试）
      applyColumnWidth: applyColumnWidth,
      collectColDiag: collectColDiag,
      // v0.2.7 路由定时器与列宽诊断（供离线测试验证）
      onRoute: onRoute,
      getRouteTimerCount: function () { return routeTimers.length; }
    });
  } catch (e) { /* ignore */ }

  try { start(); } catch (e) { /* ignore */ }
})();
