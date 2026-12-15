// ==UserScript==
// @name         X UI Enhancer · 放大字号 + 时间线 + 去噪 + 媒体下载
// @namespace    zoodle-scripts/x-ui-enhancer
// @version      0.3.1
// @description  放大 X/Twitter 字号、加宽时间线、行高与加粗、媒体自适应；三大去噪（推广/页面杂物/布局精简）；多图九宫格与媒体下载（流式视频拦截 GraphQL 取 mp4 直链）。右下角胶囊按钮就地展开分类式设置浮层（可拖动/可隐藏/记忆位置），实时生效并持久化，支持导出/导入。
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
 * X UI Enhancer v0.3.1
 * 纯前端用户脚本：
 *  - 无外部依赖 / CDN；设置与逻辑均本地。
 *  - 不采集、不上报。仅当用户点击「下载」时经 GM_download 向 X 的 CDN 请求该媒体文件本身；
 *    仅当用户点击「截图」时经 GM_xmlhttpRequest 向 X CDN 拉取该推文头像/媒体图，仅用于本地 Canvas 合成。
 *  - 视频直链：被动包装页面已有的网络请求（fetch / XMLHttpRequest），只读取 X 返回的 GraphQL 响应
 *    里 video_info.variants，缓存 mp4 / m3u8 直链供下载使用；不改动原请求、也不改变其返回，失败静默。
 *  - 不使用动态代码执行类 API（如 eval、动态构造函数），不主动发起网络请求（除上述下载与截图）。
 *  - 除用户主动开启的「隐藏」开关（仅 display:none）外不删除用户可见的 DOM 节点。
 *  - 任一功能模块失效只降级该模块（try/catch 包裹），不影响其它功能。
 */
(function () {
  'use strict';

  const VERSION = '0.3.1';
  var STORE_KEY = 'xui-settings-v2';

  // 面板分类 id 白名单（与下面 CATS 的 id 保持一致）。
  // sanitize() 在 CATS 之前执行（模块初始化即读存储），所以这里用独立常量校验 lastCat。
  var CAT_IDS = ['read', 'width', 'denoise', 'media', 'advanced'];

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

    // ④ 下载与媒体
    downloadButtons: true,       // 默认显示下载按钮
    videoDownload: true,         // 流式视频直链下载（拦截 GraphQL 响应取 mp4/m3u8 直链）
    filenamePrefix: '',          // 文件名前缀（可选）
    mediaGrid: true,             // 多图九宫格布局（默认开）
    mediaScheme: 'grid',         // grid=九宫格 cover / feature=大图优先 / compact=紧凑 cover（更紧缝隙与横向比例）
    copyButtons: false,          // 操作栏「复制纯净链接 / Markdown 引用」按钮（默认关）
    screenshotButton: true,      // 操作栏「推文截图一键分享」按钮（默认开：单击复制 PNG，Shift+单击保存）

    // ⑤ 高级
    customCss: '',               // 自定义 CSS 兜底
    gearPos: null,               // 设置按钮位置（归一化 {x,y}，null=默认右下角）
    panelOpen: false,            // 设置浮层是否展开（记忆展开状态）
    gearHidden: false,           // 是否隐藏右下角胶囊按钮
    paused: false,               // 一键暂停（保留设置，移除全部注入效果）
    lastCat: 'read'              // 上次停留的面板分类（恢复时用）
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

  // 列宽换算（v0.2.9）：不再缩放整页/容器，视觉 px 即 CSS px，直接把目标宽度
  // 经 availableColWidth 收敛后的有效值返回即可。保留三参数签名兼容旧调用。
  function computeColWidth(colWidth, gs, mainLocal) {
    var n = typeof colWidth === 'number' ? colWidth : parseFloat(colWidth);
    if (!isFinite(n) || n <= 0) return colWidth;
    return n;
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

      downloadButtons: boolOf(src.downloadButtons, DEFAULTS.downloadButtons),
      videoDownload: boolOf(src.videoDownload, DEFAULTS.videoDownload),
      filenamePrefix: typeof src.filenamePrefix === 'string' ? src.filenamePrefix : DEFAULTS.filenamePrefix,
      mediaGrid: boolOf(src.mediaGrid, DEFAULTS.mediaGrid),
      mediaScheme: (src.mediaScheme === 'grid' || src.mediaScheme === 'feature' || src.mediaScheme === 'compact') ? src.mediaScheme : DEFAULTS.mediaScheme,
      copyButtons: boolOf(src.copyButtons, DEFAULTS.copyButtons),
      screenshotButton: boolOf(src.screenshotButton, DEFAULTS.screenshotButton),

      customCss: typeof src.customCss === 'string' ? src.customCss : DEFAULTS.customCss,
      gearPos: sanitizePos(src.gearPos),
      panelOpen: boolOf(src.panelOpen, DEFAULTS.panelOpen),
      gearHidden: boolOf(src.gearHidden, DEFAULTS.gearHidden),
      paused: boolOf(src.paused, DEFAULTS.paused),
      lastCat: CAT_IDS.indexOf(src.lastCat) >= 0 ? src.lastCat : DEFAULTS.lastCat
    };
  }

  function cloneDefaults() { return sanitize(JSON.parse(JSON.stringify(DEFAULTS))); }

  var settings = sanitize(gmGet(STORE_KEY, null));

  function save() { gmSet(STORE_KEY, settings); }

  // ---------------------------------------------------------------------------
  // 注入样式：所有改动通过单个 <style> + CSS 自定义属性驱动
  // ---------------------------------------------------------------------------
  var CSS_BASE = [
    /* ===== 时间线主列宽度（v0.2.9：删除整页/容器 zoom，视觉 px 即 CSS px） ===== */
    '[data-testid="primaryColumn"]{',
    '  width: min(calc(var(--xui-col, 900) * 1px), 100%) !important;',
    '  max-width: min(calc(var(--xui-col, 900) * 1px), 100%) !important;',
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

    /* ===== 推文操作栏随列宽等比拉开（解除 X 原生 425px 限制） ===== */
    'article[data-testid="tweet"] [role="group"]:has([data-testid="reply"]) { max-width: none !important; width: 100% !important; }',
    '[data-testid="primaryColumn"] [data-testid="TopBarContainer"]{ max-width: none !important; width: 100% !important; }',
    '[data-testid="primaryColumn"] [data-testid="card.wrapper"]{ max-width: none !important; }',

    /* ===== 行高 / 加粗 ===== */
    '[data-testid="tweetText"]{ line-height: var(--xui-lh, 1.5) !important; }',
    'html.xui-bold [data-testid="tweetText"]{ font-weight: 500 !important; }',

    /* ===== v0.2.9：字号缩放只施加到内容叶级，绝不缩放 html/body/#react-root/#layers/main/
       primaryColumn/sidebarColumn/cellInnerDiv/article 等容器（虚拟列表坐标恒为 1:1，弹层零偏移）。 ===== */
    '[data-testid="primaryColumn"] [data-testid="tweetText"]:not([data-testid="tweetText"] *):not([dir="auto"] [dir="auto"]),',
    '[data-testid="primaryColumn"] [data-testid="User-Name"]:not([data-testid="User-Name"] *):not([dir="auto"] [dir="auto"]),',
    '[data-testid="primaryColumn"] [data-testid="UserDescription"]:not([data-testid="tweetText"] *):not([dir="auto"] [dir="auto"]),',
    '[data-testid="primaryColumn"] [data-testid="UserName"]:not([dir="auto"] [dir="auto"]),',
    '[data-testid="primaryColumn"] [role="tab"]:not([dir="auto"] [dir="auto"]),',
    '[data-testid="primaryColumn"] [data-testid="tweetTextarea_0"]:not([dir="auto"] [dir="auto"]),',
    '[data-testid="primaryColumn"] [data-testid="card.wrapper"] [dir="auto"]:not([data-testid="User-Name"] *):not([data-testid="tweetText"] *):not([data-testid="socialContext"] *):not([dir="auto"] [dir="auto"]),',
    '[data-testid="primaryColumn"] [data-testid="notification"] [dir="auto"]:not([data-testid="User-Name"] *):not([data-testid="tweetText"] *):not([data-testid="socialContext"] *):not([dir="auto"] [dir="auto"]),',
    '[data-testid="primaryColumn"] article [data-testid="socialContext"]:not([data-testid="socialContext"] *):not([dir="auto"] [dir="auto"]){',
    '  zoom: var(--xui-fs-main, 1) !important; }',
    'header[role="banner"] nav [dir="auto"]:not([dir="auto"] [dir="auto"]),',
    'header[role="banner"] nav a[aria-label] div[dir]:not([dir] [dir]){ zoom: var(--xui-gs, 1) !important; }',
    '[data-testid="sidebarColumn"] [dir="auto"]:not([dir="auto"] [dir="auto"]){ zoom: var(--xui-fs-sidebar, 1) !important; }',
    '[role="dialog"] [data-testid="tweetText"]:not([data-testid="primaryColumn"] *):not([data-testid="tweetText"] *):not([dir="auto"] [dir="auto"]),',
    '[role="dialog"] [data-testid="User-Name"]:not([data-testid="primaryColumn"] *):not([data-testid="User-Name"] *):not([dir="auto"] [dir="auto"]){ zoom: var(--xui-fs-modal, 1) !important; }',

    /* ===== 媒体自适应 =====
       v0.3.0：绝不覆盖 X 原生媒体容器的 position（tweetPhoto 用 absolute; inset:0），
       否则单图会塌陷为 0 高；零特异性 :where() 只作缺省提示。
       下载按钮定位兜底由 JS 首次注入时按需加 .xui-dl-anchor。 ===== */
    ':where([data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"]){ position: relative; }',
    '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"]{ max-width: 100% !important; }',
    '.xui-dl-anchor{ position: relative !important; }',
    '[data-testid="tweetPhoto"] img{ max-width: 100% !important; }',
    '[data-testid="tweetPhoto"]:not(:fullscreen) video, [data-testid="videoPlayer"]:not(:fullscreen) video, [data-testid="videoComponent"]:not(:fullscreen) video{',
    '  max-width: 100% !important; max-height: 75vh !important; }',
    ':fullscreen video, :-webkit-full-screen video, :fullscreen [data-testid="videoPlayer"] video, :fullscreen [data-testid="videoComponent"] video{',
    '  max-height: none !important; max-width: none !important; }',
    ':fullscreen .xui-dl-btn, :-webkit-full-screen .xui-dl-btn{ display: none !important; }',

    /* ===== 多图九宫格（JS 给共同容器打 .xui-mg / data-n / data-scheme） ===== */
    '.xui-mg{ display:grid !important; gap:2px !important; width:100% !important; max-height:min(560px, 68vh) !important; border-radius:16px !important;',
    '  overflow:hidden !important; background:transparent !important; grid-template-areas:none !important; grid-auto-flow:row !important; }',
    '.xui-mg > *{ position:relative !important; min-width:0 !important; min-height:0 !important; margin:0 !important;',
    '  height:100% !important; align-self:stretch !important; grid-area:auto !important; }',
    '.xui-mg > .xui-mg-other{ display:none !important; }',
    '.xui-mg [data-testid="tweetPhoto"]{ width:100% !important; height:100% !important; margin:0 !important; }',
    '.xui-mg [data-testid="tweetPhoto"] img, .xui-mg [data-testid="tweetPhoto"] video{ width:100% !important; height:100% !important;',
    '  max-height:none !important; object-fit:cover !important; }',
    /* 按张数分列：2/3/4 两列，5 张以上三列；1 张保持 X 原生大图不介入 */
    '.xui-mg[data-cols="2"]{ grid-template-columns:repeat(2,minmax(0,1fr)) !important; }',
    '.xui-mg[data-rows="2"]{ grid-template-rows:repeat(2,minmax(0,1fr)) !important; }',
    '.xui-mg[data-cols="3"]{ grid-template-columns:repeat(3,minmax(0,1fr)) !important;',
    '  grid-auto-rows:minmax(0,1fr) !important; }',
    '.xui-mg[data-n="3"]{ aspect-ratio:16/10; }',
    '.xui-mg[data-n="3"] > *:first-child{ grid-row:span 2 !important; }',
    '.xui-mg[data-n="4"]{ aspect-ratio:16/10; }',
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
    /* v0.2.8：展开后不再被固定的 aspect-ratio / 行高压成扁条 */
    '.xui-mg[data-expanded="1"]{ aspect-ratio:auto !important; grid-auto-rows:auto !important; max-height:none !important; }',
    '.xui-mg[data-expanded="1"] > *{ height:auto !important; }',
    '.xui-mg[data-expanded="1"] [data-testid="tweetPhoto"]{ aspect-ratio:1/1; height:auto !important; }',
    '.xui-mg[data-expanded="1"] [data-testid="tweetPhoto"] > div{ height: 100% !important; }',
    '.xui-mg [data-testid="tweetPhoto"] div[style*="background-image"]{ background-size: cover !important; background-position: center !important; }',
    '.xui-mg .xui-mg-more{ position:absolute !important; inset:0 !important; display:flex !important; align-items:center;',
    '  justify-content:center !important; border:none !important; background:rgba(0,0,0,.55) !important; color:#fff !important;',
    '  font-size:26px !important; font-weight:700 !important; cursor:pointer !important; z-index:3 !important; }',

    /* ===== 去噪：组2 页面杂物 ===== */
    'html.xui-hide-trends [data-testid="sidebarColumn"]{ display: none !important; }',
    'html.xui-hide-trends div:has(> [data-testid="sidebarColumn"]){ display: none !important; }',
    /* 右侧栏隐藏后主列自动居中 */
    'html.xui-hide-trends main[role="main"]{ justify-content: center !important; }',
    'html.xui-hide-trends [data-testid="primaryColumn"]{ margin-left: auto !important; margin-right: auto !important; }',
    'html.xui-hide-trends .xui-wide-host{ flex-grow: 1; }',
    'html.xui-hide-who [data-testid="sidebarColumn"] [aria-label*="Who to follow"],',
    'html.xui-hide-who [data-testid="sidebarColumn"] [aria-label*="推荐"],',
    'html.xui-hide-who [data-testid="sidebarColumn"] [aria-label*="You might like"]{ display: none !important; }',
    'html.xui-hide-views article [data-testid="analytics"], html.xui-hide-views article a[href$="/analytics"]{ display: none !important; }',
    'html.xui-hide-grok a[href="/i/grok"], html.xui-hide-grok a[href^="/i/grok"], html.xui-hide-grok [data-testid="grok"],',
    'html.xui-hide-grok a[href="/i/calls"], html.xui-hide-grok a[href*="/i/money"]{ display: none !important; }',
    'html.xui-hide-search [role="search"]:not([role="dialog"] *), html.xui-hide-search form[role="search"]:not([role="dialog"] *),',
    'html.xui-hide-search [data-testid="SearchBox"]:not([role="dialog"] *){ display: none !important; }',

    /* ===== 去噪：组3 布局精简 ===== */
    /* v0.2.8：只取消吸顶（保留导航与返回键），不再整块隐藏 */
    'html.xui-hide-topbar [data-testid="TopBarContainer"]{ position: static !important; }',
    'html.xui-no-border [data-testid="primaryColumn"] article,',
    'html.xui-no-border [data-testid="primaryColumn"] [data-testid="cellInnerDiv"],',
    'html.xui-no-border [data-testid="primaryColumn"] div[style*="border-bottom"]{ border-bottom-color: transparent !important; }',

    /* ===== 去噪：组1 推广（由 JS 打标 data-xui-promoted / data-xui-has-video） ===== */
    'html.xui-hide-promoted article[data-xui-promoted="1"]{ display: none !important; }',
    'html.xui-hide-advideo article[data-xui-promoted="1"][data-xui-has-video="1"]{ display: none !important; }',

    /* ===== 媒体下载按钮（随列宽适度比例化；亮暗图通吃） ===== */
    '.xui-dl-btn{ position:absolute; right:8px; top:8px;',
    '  width:clamp(32px, calc(var(--xui-col, 900) * 0.036px), 44px);',
    '  height:clamp(32px, calc(var(--xui-col, 900) * 0.036px), 44px);',
    '  font-size:clamp(15px, calc(var(--xui-col, 900) * 0.017px), 20px);',
    '  border-radius:999px; border:none; cursor:pointer;',
    '  background:rgba(15,20,25,.64); backdrop-filter:blur(8px); color:#fff; line-height:1; display:flex;',
    '  align-items:center; justify-content:center;',
    '  box-shadow:inset 0 0 0 1px rgba(255,255,255,.18), 0 1px 3px rgba(0,0,0,.35);',
    '  opacity:0; pointer-events:none; transition:opacity .15s, background .15s; z-index:6; }',
    '.xui-dl-btn svg{ width:1em; height:1em; display:block; }',
    '[data-testid="tweetPhoto"]:hover .xui-dl-btn, [data-testid="videoPlayer"]:hover .xui-dl-btn,',
    '[data-testid="videoComponent"]:hover .xui-dl-btn, .xui-dl-btn:focus,',
    'article:focus-within .xui-dl-btn{ opacity:1; pointer-events:auto; }',
    /* 触屏没有悬停：常驻可见但略淡，不做隐形热区 */
    '@media (hover: none){ .xui-dl-btn{ opacity:.88; pointer-events:auto; } }',
    '.xui-dl-btn[data-state="busy"]{ background:rgba(15,20,25,.86); }',
    '.xui-dl-btn[data-state="done"]{ background:#00ba7c; }',
    '.xui-dl-btn[data-state="fail"]{ background:#f4212e; }',
    /* 操作栏紧凑托盘 + 统一按钮尺寸与对齐（不破坏 X 操作栏 space-between 节奏，图标与原生 18.75px 一致） */
    '.xui-act-tray{ display:inline-flex !important; align-items:center !important; align-self:center !important; gap:2px !important; flex-shrink:0 !important; line-height:1 !important; margin-left:2px !important; }',
    '.xui-dl-all{ display:inline-flex; align-items:center; justify-content:center; align-self: center !important; vertical-align: middle; gap:4px; height:34px; padding:0 8px;',
    '  margin:0; border:none; border-radius:999px; background:transparent; color:rgb(83, 100, 113) !important;',
    '  font:inherit; font-size:13px; line-height:1; opacity:.9; flex-shrink:0; cursor:pointer; transition:color .12s, background .12s; }',
    '.xui-dl-all svg{ width:18.75px; height:18.75px; display:block; flex-shrink:0; }',
    '.xui-dl-all:hover{ opacity:1; color:#1d9bf0 !important; background:rgba(29,155,240,.12); }',
    /* 操作栏「复制链接 / Markdown 引用」 */
    '.xui-copy-btn{ display:inline-flex; align-items:center; justify-content:center; align-self: center !important; vertical-align: middle;',
    '  width:34px; height:34px; padding:0; margin:0; border:none; border-radius:999px;',
    '  background:transparent; color:rgb(83, 100, 113) !important; font:inherit; line-height:1; opacity:.9;',
    '  flex-shrink:0; cursor:pointer; transition:color .12s, background .12s; }',
    '.xui-copy-btn svg{ width:18.75px; height:18.75px; display:block; }',
    '.xui-copy-btn:hover{ opacity:1; color:#1d9bf0 !important; background:rgba(29,155,240,.12); }',
    /* 操作栏「推文截图一键分享」+ 三态反馈 */
    '.xui-shot-btn{ display:inline-flex; align-items:center; justify-content:center; align-self: center !important; vertical-align: middle;',
    '  width:34px; height:34px; padding:0; margin:0; border:none; border-radius:999px;',
    '  background:transparent; color:rgb(83, 100, 113) !important; font:inherit; line-height:1; opacity:.9;',
    '  flex-shrink:0; cursor:pointer; transition:color .12s, background .12s, opacity .12s; }',
    '.xui-shot-btn svg{ width:18.75px; height:18.75px; display:block; }',
    '.xui-shot-btn:hover{ opacity:1; color:#1d9bf0 !important; background:rgba(29,155,240,.12); }',
    '.xui-shot-btn[data-state="busy"]{ opacity:1; color:#1d9bf0 !important; }',
    '.xui-shot-btn[data-state="done"]{ opacity:1; color:#00ba7c !important; }',
    '.xui-shot-btn[data-state="fail"]{ opacity:1; color:#f4212e !important; }'
  ].join('\n');

  function fullCss() {
    return CSS_BASE + (settings.customCss ? '\n/* ==== 用户自定义 CSS ==== */\n' + settings.customCss : '');
  }

  var styleEl = null;
  var lastCss = null;
  function ensureStyle() {
    if (settings.paused) return; // 暂停时不重建样式，避免把注入效果又写回去
    if (!styleEl || !styleEl.isConnected) {
      styleEl = document.getElementById('xui-style');
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'xui-style';
        (document.head || document.documentElement).appendChild(styleEl);
        // 新建 <style> 时重置缓存值：否则 lastCss 仍等于旧字符串，样式会永远为空
        lastCss = null;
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

  var lastVars = {};
  var lastClass = {};

  function setVarCached(st, name, value) {
    if (!st) return false;
    var v = String(value);
    if (lastVars[name] === v) return false;
    lastVars[name] = v;
    st.setProperty(name, v);
    return true;
  }

  function toggleClassCached(root, name, on) {
    if (!root) return false;
    on = !!on;
    if (lastClass[name] === on) return false;
    lastClass[name] = on;
    root.classList.toggle(name, on);
    return true;
  }

  // 给主列（可能多个：路由过渡时详情与时间线并存）的祖先链打 .xui-wide-host，
  // 解除父级/外层包裹的 max-width 与固定 width 钳制，让主列宽度真正生效。
  // 只放开 primaryColumn 到 main 之间的层级（不含 main）；main 自身保留 max-width:100%
  // 作为横向上限。向上最多 8 层。
  // v0.3.0：去掉 WeakSet 提前跳过（React 可能重建祖先导致列宽失效），8 层 classList 检查极轻；
  // 循环终止条件增加 #react-root / #layers。
  function markWideAncestors() {
    try {
      var pcs = document.querySelectorAll('[data-testid="primaryColumn"]');
      Array.prototype.forEach.call(pcs, function (pc) {
        var node = pc.parentElement, depth = 0;
        while (node && node !== document.body && node !== document.documentElement && depth < 8) {
          if (node.id === 'react-root' || node.id === 'layers') break;
          if (node.matches && node.matches('main[role="main"]')) break;
          if (node.classList) node.classList.add('xui-wide-host');
          node = node.parentElement; depth++;
        }
      });
    } catch (e) { /* ignore */ }
  }

  // 可用宽度：只保留左侧导航，不再扣右侧栏（右侧栏可以被推挤/收缩）。
  // v0.2.9：导航宽度由 measureNavWidth() 测量并缓存，仅在初始化、窗口 resize（150ms 去抖）
  // 与路由变化时更新；availableColWidth() 滚动期间只读缓存，绝不触发 getBoundingClientRect()。
  var navWidthCache = 0;
  var navWidthMeasured = false;
  function measureNavWidth() {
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
      navWidthCache = navW || 0;
      if (navW > 0) navWidthMeasured = true;
      return navWidthCache;
    } catch (e) {
      navWidthCache = 0;
      return 0;
    }
  }

  function viewportW() {
    try { return document.documentElement.clientWidth || window.innerWidth || 0; }
    catch (e) { return window.innerWidth || 0; }
  }
  function viewportH() {
    try { return document.documentElement.clientHeight || window.innerHeight || 0; }
    catch (e) { return window.innerHeight || 0; }
  }

  function availableColWidth(want) {
    try {
      if (!navWidthMeasured) measureNavWidth();
      var navW = navWidthCache;
      var vw = viewportW();
      var avail = vw - (navW || 0) - 24;
      // header 若整行铺满（navW≈视口宽），退回只留 32px 边距的上限。
      if (!isFinite(avail) || avail < 520) avail = vw - 32;
      if (!isFinite(avail) || avail < 480) avail = 480;
      return Math.max(480, Math.min(want, Math.floor(avail)));
    } catch (e) { return want; }
  }

  // 当前应写入主列的视觉 px（v0.2.9 不再除以字号倍率，视觉 px 即 CSS px）。
  function currentColPx() {
    return computeColWidth(availableColWidth(settings.colWidth));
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

  // v0.2.9：列宽完全交给纯 CSS !important（--xui-col），不再写主列/祖先内联 style，
  // 也不再建立 MutationObserver 写回循环（与 React 打架、制造高频回流/自激循环）。
  // 保留导出符号供设置与测试调用：只同步 --xui-col 并标记主列祖先。
  function applyColumnWidth(px) {
    try {
      var root = document.documentElement;
      if (!root) return null;
      if (!isFinite(px)) px = currentColPx();
      if (!isFinite(px) || px <= 0) return null;
      setVarCached(root.style, '--xui-col', String(px));
      markWideAncestors();
      return Math.round(px * 100) / 100 + 'px';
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
        // main[role="main"] 自身只保留 max-width:100% 视口上限，不作为固定限制来源。
        var isMain = !!(node.matches && node.matches('main[role="main"]'));
        if (!isMain && isFinite(mw) && mw > 0 && (!isFinite(actual) || mw <= actual + 1)) {
          if (!best || mw < best.limitPx) {
            best = { label: label, prop: 'max-width', limitPx: mw, raw: cs.maxWidth,
                     width: isFinite(w) ? w : null };
          }
        }
        // 固定 width 限制：main[role="main"] 自身只保留 max-width:100% 上限，不按 width 判为限制；
        // v0.2.9：.xui-wide-host 的 width 已被 CSS 改成 auto，其 computed width 只是渲染结果，
        // 不是固定宽度限制来源，跳过以免掩盖真正的限制祖先。
        var isWideHost = !!(node.classList && node.classList.contains('xui-wide-host'));
        if (!isMain && !isWideHost && isFinite(w) && w > 0) {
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

  // v0.2.9：删除 colObserver / scheduleColSync / 祖先内联写回循环。
  // 列宽由纯 CSS !important 驱动，React 重写普通 inline style 也压不过 !important。

  function apply() {
    if (settings.paused) return; // 暂停时保留现有页面，不重写任何注入效果
    ensureStyle();
    var root = document.documentElement;
    if (!root) return;
    var st = root.style;
    var gs = settings.fontScale / 100;

    // 安全内容叶级缩放倍率：
    // - --xui-gs 全局倍率（左侧导航、UI 等）
    // - --xui-fs-main 主列文本倍率（通知页看 notifications 覆盖，否则 timeline；未覆盖跟随全局）
    // - --xui-fs-sidebar 右侧栏文本倍率
    // - --xui-fs-modal 弹窗文本倍率（未开启覆盖时为 1，开启时按覆盖值）
    var mainOv = routeIsNotifications() ? settings.overrides.notifications : settings.overrides.timeline;
    var fsMain = mainOv == null ? gs : (mainOv / 100);
    var fsSidebar = settings.overrides.sidebar == null ? gs : (settings.overrides.sidebar / 100);
    var fsModal = settings.overrides.modal == null ? 1 : (settings.overrides.modal / 100);

    setVarCached(st, '--xui-gs', gs);
    setVarCached(st, '--xui-fs-main', fsMain);
    setVarCached(st, '--xui-fs-sidebar', fsSidebar);
    setVarCached(st, '--xui-fs-modal', fsModal);
    setVarCached(st, '--xui-lh', settings.lineHeight);
    // 设置浮层的字号跟随全局倍率（面板在 Shadow DOM 内）
    setVarCached(st, '--xui-ui-gs', Math.max(0.85, Math.min(1.5, gs)));

    var colPx = currentColPx();
    setVarCached(st, '--xui-col', String(colPx));

    // 清理旧版分区块 zoom 状态类（v0.2.9 已不再使用）
    toggleClassCached(root, 'xui-ov-main', false);
    toggleClassCached(root, 'xui-ov-sidebar', false);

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
      'xui-no-border': settings.noTimelineBorder
    };
    for (var k in cls) { if (Object.prototype.hasOwnProperty.call(cls, k)) toggleClassCached(root, k, !!cls[k]); }

    try { markWideAncestors(); } catch (e) { /* ignore */ }
    try { applyColumnWidth(colPx); } catch (e) { /* ignore */ }
    try { updateColDiag(); } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------------------
  // 拖动滑块流畅化：previewApply() 用 rAF 合并重活
  // 只更新 CSS 变量 / 主列宽 / 对应 <output>，不跑 scanDynamic / filterSettings；
  // 保存 300ms 去抖（beforeunload 兜底），列宽诊断 120ms 节流。
  // range 的 input 走 previewApply()，change 走完整 persistApply()。
  // ---------------------------------------------------------------------------
  var previewRaf = 0;
  var previewSaveTimer = 0;
  var diagTimer = 0;
  var lastDiagAt = 0;

  function scheduleSave() {
    try {
      if (previewSaveTimer) clearTimeout(previewSaveTimer);
      previewSaveTimer = setTimeout(function () { previewSaveTimer = 0; save(); }, 300);
    } catch (e) { /* ignore */ }
  }

  function flushSave() {
    try {
      if (previewSaveTimer) { clearTimeout(previewSaveTimer); previewSaveTimer = 0; }
      save();
    } catch (e) { /* ignore */ }
  }

  // 诊断读数节流：拖动时最多每 120ms 量一次（量 一次会强制重排）。
  function throttleColDiag() {
    try {
      var now = Date.now();
      var waitMs = 120 - (now - lastDiagAt);
      if (waitMs <= 0) { lastDiagAt = now; updateColDiag(); return; }
      if (diagTimer) return;
      diagTimer = setTimeout(function () { diagTimer = 0; lastDiagAt = Date.now(); updateColDiag(); }, waitMs);
    } catch (e) { /* ignore */ }
  }

  // 只刷新可见行的数值文本（拖动时用，不动控件状态）
  function syncOutputs() {
    try {
      if (!wrap) return;
      FIELDS.forEach(function (f) {
        if (f.kind !== 'range' && f.kind !== 'region') return;
        var row = rowFor(f);
        if (!row || row.hidden) return;
        if (f.kind === 'range') {
          var o = row.querySelector('.xui-out');
          if (o) o.textContent = fmtVal(f, settings[f.key]);
        } else {
          var out = row.querySelector('.xui-ovout');
          var v = settings.overrides[f.key];
          if (out) out.textContent = v != null ? Math.round(v) + '%' :
            (f.key === 'modal' ? '保持原样 100%' : '跟随全局 ' + Math.round(settings.fontScale) + '%');
        }
      });
    } catch (e) { /* ignore */ }
  }

  // 应用预览：只动变量与主列宽，不扫描 DOM、不过滤面板
  function applyPreviewVars() {
    var root = document.documentElement;
    if (!root) return;
    ensureStyle();
    var st = root.style;
    var gs = settings.fontScale / 100;
    var mainOv = routeIsNotifications() ? settings.overrides.notifications : settings.overrides.timeline;
    var fsMain = mainOv == null ? gs : (mainOv / 100);
    var fsSidebar = settings.overrides.sidebar == null ? gs : (settings.overrides.sidebar / 100);
    var fsModal = settings.overrides.modal == null ? 1 : (settings.overrides.modal / 100);
    var uiGs = Math.max(0.85, Math.min(1.5, gs));

    setVarCached(st, '--xui-gs', gs);
    setVarCached(st, '--xui-fs-main', fsMain);
    setVarCached(st, '--xui-fs-sidebar', fsSidebar);
    setVarCached(st, '--xui-fs-modal', fsModal);
    setVarCached(st, '--xui-lh', settings.lineHeight);
    setVarCached(st, '--xui-ui-gs', uiGs);
    var colPx = currentColPx();
    setVarCached(st, '--xui-col', String(colPx));
    try { applyColumnWidth(colPx); } catch (e) { /* ignore */ }
    try { if (wrap) wrap.style.setProperty('--xui-ui-gs', String(uiGs)); } catch (e) { /* ignore */ }
  }

  function previewApply() {
    try {
      if (previewRaf) return;
      var raf = (typeof window.requestAnimationFrame === 'function')
        ? function (fn) { return window.requestAnimationFrame(fn); }
        : function (fn) { return setTimeout(fn, 16); };
      previewRaf = raf(function () {
        previewRaf = 0;
        try {
          scheduleSave(); // 暂停时也要落库
          if (settings.paused) { syncOutputs(); return; }
          applyPreviewVars();
          syncOutputs();
          throttleColDiag();
        } catch (e) { /* ignore */ }
      });
    } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------------------
  // 一键暂停：移除全部注入效果（html 上的 xui-* 类、--xui-* 变量、主列与祖先内联样式、
  // 下载按钮、九宫格、注入样式本身），不改用户已保存的其它设置；恢复时重跑 apply()。
  // ---------------------------------------------------------------------------
  function teardownPaused() {
    try {
      var root = document.documentElement;
      if (root) {
        Array.prototype.slice.call(root.classList).forEach(function (c) {
          if (String(c).indexOf('xui-') === 0) root.classList.remove(c);
        });
        var props = [];
        for (var i = 0; i < root.style.length; i++) {
          var p = root.style.item(i);
          if (p && p.indexOf('--xui-') === 0) props.push(p);
        }
        props.forEach(function (prop) { root.style.removeProperty(prop); });
      }
    } catch (e) { /* ignore */ }
    try {
      Array.prototype.forEach.call(document.querySelectorAll('.xui-wide-host'), function (n) {
        n.classList.remove('xui-wide-host');
      });
    } catch (e) { /* ignore */ }
    try { resetInjected(); } catch (e) { /* ignore */ }
    try { lastVars = {}; lastClass = {}; } catch (e) { /* ignore */ }
    try { if (styleEl) styleEl.textContent = ''; lastCss = null; } catch (e) { /* ignore */ }
  }

  function setPaused(v) {
    settings.paused = !!v;
    save();
    if (settings.paused) {
      try { teardownPaused(); } catch (e) { /* ignore */ }
      toast('脚本已暂停（设置与位置保留）');
    } else {
      lastCss = null;
      try { apply(); } catch (e) { /* ignore */ }
      try { scanDynamic(); } catch (e) { /* ignore */ }
      toast('脚本已恢复');
    }
    try { syncUi(); } catch (e) { /* ignore */ }
    try { filterSettings(); } catch (e) { /* ignore */ }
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
          // 真实用户的昵称/句柄可能就叫 Ad / 广告：在链接（@handle、昵称链接）内的文字不算推广标志
          try {
            if (spans[i].closest && spans[i].closest('a[href], [data-testid="tweetText"]')) continue;
          } catch (e) { /* ignore */ }
          var t = (spans[i].textContent || '').trim();
          if (t && t.length <= 12 && PROMO_LABELS.test(t)) return true;
        }
      }
      // 媒体下方 "Ad from …" / "Promoted by …" / 裸 Ad / Promoted / Sponsored / 推广 文案
      // v0.2.7：只匹配叶子 span（无子元素）；v0.3.0：排除正文 tweetText 内文字，防误伤引用
      var smalls = article.querySelectorAll('span');
      for (var j = 0; j < smalls.length; j++) {
        if (smalls[j].childElementCount) continue;
        try { if (smalls[j].closest && smalls[j].closest('[data-testid="tweetText"]')) continue; } catch (e) { /* ignore */ }
        var s = (smalls[j].textContent || '').trim();
        if (s.length && s.length <= 48 &&
            /(^Ad from |^Promoted by |^Sponsored by |^(ad|promoted|sponsored)$|^推广[:：]?$|^广告[:：]?$)/i.test(s)) return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  function hasVideo(article) {
    try { return !!(article.querySelector('[data-testid="videoPlayer"], [data-testid="videoComponent"], video')); }
    catch (e) { return false; }
  }

  var MEDIA_SEL = '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"]';

  // 推文本体的媒体框（排除引用推文与外链卡片内的媒体，并去除媒体框嵌套导致的重复：
  // 如 videoComponent 包裹 videoPlayer 时只保留外层，避免单视频双下载按钮与误触发全部下载）
  function ownMediaIn(node, selector) {
    try {
      if (!node || !node.querySelectorAll) return [];
      return Array.prototype.slice.call(node.querySelectorAll(selector)).filter(function (b) {
        try {
          if (b.closest('[data-testid="card.wrapper"], div[role="link"]')) return false;
          var outer = b.parentElement && b.parentElement.closest ? b.parentElement.closest(MEDIA_SEL) : null;
          if (outer && node.contains && node.contains(outer)) return false;
          return true;
        } catch (e) { return true; }
      });
    } catch (e) { return []; }
  }

  function ownMediaBoxes(article) { return ownMediaIn(article, MEDIA_SEL); }
  function ownPhotos(article) { return ownMediaIn(article, '[data-testid="tweetPhoto"]'); }

  function mediaBoxes(article) { return ownMediaBoxes(article); }

  function origImage(u) {
    if (!u) return u;
    var url = String(u);
    // 只处理 twimg 图床的图片地址，避免污染 data: / blob: / 其它镜像站 URL
    if (!/^https:\/\/(pbs|video)\.twimg\.com\//i.test(url)) return url;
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
      // 只取推文本体（排除引用推文与外链卡片）的媒体
      ownPhotos(article).forEach(function (box) {
        var img = box.querySelector('img');
        if (img && img.src) push('image', origImage(img.src));
      });
      // 遍历全部去重视频 box（ownMediaIn 已去除嵌套），逐框取直链或回落 GraphQL 缓存
      var videoBoxes = [];
      ownMediaBoxes(article).forEach(function (box) {
        if (videoBoxes.indexOf(box) >= 0) return;
        var v = box.querySelector('video');
        if (!v) return;
        videoBoxes.push(box);
        var u = videoSrc(v);
        if (u) push('video', u);
      });
      if (settings.videoDownload && videoBoxes.length) {
        var meta = tweetMeta(article);
        videoBoxes.forEach(function (box) {
          var v = box.querySelector('video');
          if (v && videoSrc(v)) return; // 已有直连地址
          var cv = resolveVideoFromCache(meta.id, posterFor(box));
          if (cv && cv.kind === 'mp4') push('video', cv.url);
        });
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  // 视频封面的缩略图地址（用于在推文多段视频中匹配对应 media）
  function posterFor(box) {
    try {
      var img = box && box.querySelector ? box.querySelector('img') : null;
      return (img && origImage(img.src || img.getAttribute('src'))) || '';
    } catch (e) { return ''; }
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
      // 优先取用户名行里的推文链接（引用推文的链接不会出现在这里）
      var link = article.querySelector('[data-testid="User-Name"] a[href*="/status/"]');
      if (!link) {
        // 回落到非引用卡片内的推文链接
        var links = article.querySelectorAll('a[href*="/status/"]');
        for (var i = 0; i < links.length; i++) {
          try { if (links[i].closest('[data-testid="card.wrapper"], div[role="link"]')) continue; } catch (e) { /* ignore */ }
          link = links[i]; break;
        }
      }
      if (link) { var m = (link.getAttribute('href') || '').match(/\/status\/(\d+)/); if (m) id = m[1]; }
      var un = article.querySelector('[data-testid="User-Name"] a[href^="/"]');
      if (un) {
        var uh = un.getAttribute('href') || '';
        // 句柄链接通常是 /handle；若命中的是推文链接（/handle/status/…）也取出首段
        var um = uh.match(/^\/([A-Za-z0-9_]+)(?:\/status\/|\/?$)/);
        user = um ? um[1] : uh.replace(/\//g, '').split('?')[0];
      }
      if (!id) {
        var pm = String((typeof location !== 'undefined' && location.pathname) || '').match(/\/status\/(\d+)/);
        if (pm) id = pm[1];
      }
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

  function addVideoVariants(id, mediaKey, best, mediaId) {
    if (!best) return;
    try {
      best.mediaId = mediaId || '';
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
        addVideoVariants(id, node.media_key || node.mediaKey, pickBestVariant(node.video_info.variants),
          mediaNumFromUrl(node.media_url_https) || (/^\d+$/.test(String(node.id_str || '')) ? String(node.id_str) : ''));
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
      // v0.3.0：解析前预筛，绝大多数 GraphQL 响应不含 video_info，省掉 JSON.parse
      if (t.indexOf('video_info') < 0) return;
      ingestGraphqlObject(JSON.parse(t));
    } catch (e) { /* ignore */ }
  }

  // 按推文 ID 从缓存取直链。
  // v0.2.8：已知 id 但缓存没命中时直接返回 null（绝不拿全局 pool 兜底，否则会下错别条推文的视频）；
  // 仅当调用方完全不知道 id 时，才允许「全局唯一视频直链」兜底。
  // 推文有多段视频且传了 poster 时，优先按 poster 里的媒体数字 ID 匹配对应 variant。
  function mediaNumFromUrl(u) {
    var m = String(u || '').match(/(?:ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb|amplify_video)\/(\d+)/);
    return m ? m[1] : '';
  }

  function resolveVideoFromCache(id, poster) {
    if (!settings.videoDownload) return null;
    try {
      if (id && videoCache.byTweet[id] && videoCache.byTweet[id].length) {
        var list = videoCache.byTweet[id];
        var want = mediaNumFromUrl(poster);
        var use = list;
        if (want) {
          var matched = list.filter(function (v) { return v && v.mediaId === want; });
          if (matched.length) use = matched;
        }
        var mp4 = null, hls = null;
        for (var i = 0; i < use.length; i++) {
          var v = use[i];
          if (v.kind === 'mp4') { if (!mp4 || v.bitrate > mp4.bitrate) mp4 = v; }
          else if (v.kind === 'hls' && !hls) hls = v;
        }
        if (mp4 || hls) return mp4 || hls;
        return null;
      }
      // 已知 id 但缓存未命中：不兜底
      if (id) return null;
      // 未传 id（例如 DOM 里拿不到推文链接）：仅当全局只有唯一一个直链时兜底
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
            // 没开视频直链下载时完全透传，不 clone、不读 body
            if (!settings.videoDownload) return of.apply(this, arguments);
            var url = '';
            try {
              var a0 = arguments[0];
              if (typeof a0 === 'string') url = a0;
              else if (a0) url = a0.url || a0.href || '';
            } catch (e) { /* ignore */ }
            var p = of.apply(this, arguments);
            try {
              if (isGraphqlUrl(url) && p && typeof p.then === 'function') {
                // v0.3.0：返回链式 Promise（仍解析为原 resp），避开隔离世界微任务竞态漏采
                return p.then(function (resp) {
                  try {
                    if (!resp || resp.status !== 200) return resp;
                    if (typeof resp.clone !== 'function') return resp;
                    var ct = '';
                    try { ct = String(resp.headers && resp.headers.get ? (resp.headers.get('content-type') || '') : ''); } catch (e) { /* ignore */ }
                    if (ct && ct.indexOf('json') < 0) return resp;
                    resp.clone().text().then(function (txt) { ingestGraphql(txt); }).catch(function () {});
                  } catch (e) { /* ignore */ }
                  return resp;
                });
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
              if (settings.videoDownload) {
                var self = this;
                self.addEventListener('load', function () {
                  try {
                    if (self.status !== 200) return;
                    var url = self.responseURL || self.__xuiUrl || '';
                    if (!isGraphqlUrl(url)) return;
                    if (self.responseType === '' || self.responseType === 'text') ingestGraphql(self.responseText);
                    else if (self.responseType === 'json' && self.response) ingestGraphqlObject(self.response);
                  } catch (e) { /* ignore */ }
                }, { once: true });
              }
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

  function triggerDownload(url, name, onState) {
    var report = typeof onState === 'function' ? onState : function () {};
    try {
      if (typeof GM_download === 'function') {
        var failed = false;
        report('busy');
        GM_download({
          url: url, name: name, saveAs: false,
          onload: function () { report('done'); },
          onerror: function () { if (!failed) { failed = true; report('fail'); anchorDownload(url, name); } },
          ontimeout: function () { if (!failed) { failed = true; report('fail'); anchorDownload(url, name); } }
        });
        return;
      }
    } catch (e) { /* fall through */ }
    anchorDownload(url, name);
  }

  // 按钮三态反馈：busy / done / fail，done 与 fail 1.2s 后自动复原
  function setBtnState(btn, state) {
    try {
      if (!btn) return;
      if (btn.__xuiStateTimer) { clearTimeout(btn.__xuiStateTimer); btn.__xuiStateTimer = 0; }
      if (!state) { btn.removeAttribute('data-state'); return; }
      btn.setAttribute('data-state', state);
      var ms = state === 'busy' ? 8000 : 1200;
      btn.__xuiStateTimer = setTimeout(function () {
        btn.removeAttribute('data-state');
        btn.__xuiStateTimer = 0;
      }, ms);
    } catch (e) { /* ignore */ }
  }

  function downloadOne(box, article, btn) {
    try {
      var meta = tweetMeta(article);
      var boxes = mediaBoxes(article);
      var idx = boxes.indexOf(box) + 1;
      if (idx <= 0) idx = 1;
      var info = boxUrl(box);
      if (!info) {
        // DOM 上是 blob:/MSE 取不到源：改从 GraphQL 响应缓存取直链
        var cv = resolveVideoFromCache(meta.id, posterFor(box));
        if (cv && cv.kind === 'mp4') { triggerDownload(cv.url, buildName(meta, idx, 'mp4'), function (s) { setBtnState(btn, s); }); return; }
        if (cv && cv.kind === 'hls') { showHlsInfo(cv.url); return; }
        setBtnState(btn, 'fail');
        toast('无法解析该媒体地址（可能是流式视频）：请稍候重试，或先点开推文详情让脚本读取直链');
        return;
      }
      triggerDownload(info.url, buildName(meta, idx, extFromUrl(info.url, info.kind)), function (s) { setBtnState(btn, s); });
    } catch (e) { setBtnState(btn, 'fail'); toast('下载失败：' + e); }
  }

  // v0.3.0：批量下载锁改为按 article 的 WeakSet，不同推文可并行下载
  var dlBusyArts = (typeof WeakSet === 'function') ? new WeakSet() : null;
  function isDlBusy(article) {
    try {
      if (!article) return false;
      return dlBusyArts ? dlBusyArts.has(article) : !!article.__xuiDlBusy;
    } catch (e) { return false; }
  }
  function setDlBusy(article, on) {
    try {
      if (!article) return;
      if (dlBusyArts) { if (on) dlBusyArts.add(article); else dlBusyArts.delete(article); }
      else article.__xuiDlBusy = !!on;
    } catch (e) { /* ignore */ }
  }
  function downloadAll(article) {
    if (isDlBusy(article)) { toast('下载进行中，请稍候'); return; }
    try {
      var media = extractMedia(article);
      if (!media.length) {
        // 纯 HLS 视频（无直连 mp4，DOM 取不到源）：直接给 m3u8 复制框，而不是笼统提示无媒体
        var meta0 = tweetMeta(article);
        if (hasVideo(article)) {
          var cv0 = resolveVideoFromCache(meta0.id);
          if (cv0 && cv0.kind === 'hls') { showHlsInfo(cv0.url); return; }
        }
        toast('本条推文没有可下载媒体'); return;
      }
      var meta = tweetMeta(article);
      var hasVideoItem = false;
      media.forEach(function (m) { if (m.kind === 'video') hasVideoItem = true; });
      setDlBusy(article, true);
      setTimeout(function () { setDlBusy(article, false); }, Math.max(800, media.length * 400 + 600));
      media.forEach(function (m, i) {
        setTimeout(function () {
          triggerDownload(m.url, buildName(meta, i + 1, extFromUrl(m.url, m.kind)));
        }, i * 400);
      });
      // 图片 + HLS 混合：图片下完后若视频仍只能取到 m3u8，自动给复制框
      if (!hasVideoItem && settings.videoDownload && hasVideo(article)) {
        var cv = resolveVideoFromCache(meta.id);
        if (cv && cv.kind === 'hls') {
          setTimeout(function () { showHlsInfo(cv.url); }, media.length * 400 + 300);
        }
      }
    } catch (e) { setDlBusy(article, false); toast('批量下载失败：' + e); }
  }

  var DL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14"/></svg>';
  var COPY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  var SHOT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/>' +
    '<circle cx="12" cy="13" r="3.5"/></svg>';

  function makeDlButton(onClick, html, title, cls) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.innerHTML = html;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', function (ev) {
      ev.preventDefault(); ev.stopPropagation(); onClick(ev, b);
    }, true);
    return b;
  }

  // 推文操作栏：优先取「回复」按钮所在的 group（引用卡片的 group 不在这里）
  function actionGroup(art) {
    try {
      var reply = art.querySelector('[data-testid="reply"]');
      var g = reply && reply.closest ? reply.closest('[role="group"]') : null;
      if (g) return g;
      var groups = art.querySelectorAll('[role="group"]');
      for (var i = groups.length - 1; i >= 0; i--) {
        try { if (groups[i].closest('[data-testid="card.wrapper"], div[role="link"]')) continue; } catch (e) { /* ignore */ }
        return groups[i];
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  // 纯净链接：去掉 X 的追踪参数 s / t
  function cleanUrl(raw) {
    try {
      var u = new URL(String(raw), (typeof location !== 'undefined' && location.origin) || 'https://x.com');
      u.searchParams.delete('s');
      u.searchParams.delete('t');
      return u.toString();
    } catch (e) { return String(raw || ''); }
  }

  function tweetLink(art) {
    try {
      var a = art.querySelector('[data-testid="User-Name"] a[href*="/status/"]');
      if (!a) a = art.querySelector('a[href*="/status/"]');
      if (a) {
        var href = a.getAttribute('href') || '';
        if (/\/status\/\d+/.test(href)) return cleanUrl(href);
      }
    } catch (e) { /* ignore */ }
    try { return cleanUrl(location.origin + '/' + tweetMeta(art).user + '/status/' + tweetMeta(art).id); }
    catch (e) { return String((typeof location !== 'undefined' && location.href) || ''); }
  }

  function tweetQuote(art, url) {
    var body = '';
    try {
      var t = art.querySelector('[data-testid="tweetText"]');
      body = (t && t.textContent ? t.textContent : '').trim();
    } catch (e) { /* ignore */ }
    var lines = body ? body.split(/\n+/) : [];
    var quoted = lines.map(function (l) { return '> ' + l; }).join('\n');
    var meta = tweetMeta(art);
    return (quoted ? quoted + '\n' : '') + '> — @' + meta.user + ' (' + url + ')';
  }

  // ---------------------------------------------------------------------------
  // 推文截图卡片渲染与一键分享（零外部依赖 Canvas 2D）
  // ---------------------------------------------------------------------------
  var CARD_THEMES = {
    light: {
      outer: '#f0f3f5', card: '#ffffff', text: '#0f1419',
      sub: '#536471', border: '#eff3f4', accent: '#1d9bf0',
      shadow: 'rgba(15,20,25,0.10)', quoteBg: 'rgba(15,20,25,0.02)'
    },
    dim: {
      outer: '#0f171e', card: '#15202b', text: '#e7e9ea',
      sub: '#8b98a5', border: '#38444d', accent: '#1d9bf0',
      shadow: 'rgba(0,0,0,0.45)', quoteBg: 'rgba(255,255,255,0.02)'
    },
    lights: {
      outer: '#0a0a0a', card: '#000000', text: '#e7e9ea',
      sub: '#71767b', border: '#2f3336', accent: '#1d9bf0',
      shadow: 'rgba(0,0,0,0.55)', quoteBg: 'rgba(255,255,255,0.02)'
    }
  };

  function cardClamp(v, min, max) {
    var n = typeof v === 'number' && isFinite(v) ? v : min;
    return n < min ? min : (n > max ? max : n);
  }

  function cardStr(v) { return v == null ? '' : String(v); }

  function cardQuery(root, sel) {
    try { return root && root.querySelector ? root.querySelector(sel) : null; } catch (e) { return null; }
  }

  function cardQueryAll(root, sel) {
    try {
      if (!root || !root.querySelectorAll) return [];
      return Array.prototype.slice.call(root.querySelectorAll(sel));
    } catch (e) { return []; }
  }

  // 判断节点是否位于引用推文 / 外链卡片容器内部
  function insideQuoteOrCard(node) {
    try {
      if (!node || !node.closest) return false;
      if (node.closest('div[role="link"]')) return true;
      return !!node.closest('[data-testid="card.wrapper"]');
    } catch (e) { return false; }
  }

  // 深度优先取首个非空文本节点（用于取昵称）
  function firstTextNode(root) {
    try {
      if (!root) return '';
      var walker = document.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */, null, false);
      var node = walker.nextNode();
      while (node) {
        var t = cardStr(node.nodeValue).replace(/\s+/g, ' ').trim();
        if (t) return t;
        node = walker.nextNode();
      }
    } catch (e) { /* ignore */ }
    return '';
  }

  // 去掉 URL 的查询串与哈希
  function pureUrl(url) {
    var u = cardStr(url);
    if (!u) return '';
    try { return u.split('#')[0].split('?')[0]; } catch (e) { return u.split('?')[0]; }
  }

  // 从链接或当前地址中解析 { user, id }
  function parseTweetMeta(url) {
    var u = cardStr(url);
    try {
      var m = u.match(/\/([A-Za-z0-9_]{1,20})\/status\/(\d+)/);
      if (m) return { user: m[1], id: m[2] };
      if (typeof location !== 'undefined' && location.pathname) {
        var m2 = cardStr(location.pathname).match(/\/([A-Za-z0-9_]{1,20})\/status\/(\d+)/);
        if (m2) return { user: m2[1], id: m2[2] };
      }
    } catch (e) { /* ignore */ }
    return { user: '', id: '' };
  }

  function readStat(article, selector) {
    try {
      var el = cardQuery(article, selector);
      if (!el) return '';
      var t = cardStr(el.innerText || el.textContent).trim();
      if (t) return t;
      var label = cardStr(el.getAttribute('aria-label')).trim();
      if (label) {
        var m = label.match(/([\d.,]+[KkMm万亿]?)/);
        if (m) return m[1];
      }
    } catch (e) { /* ignore */ }
    return '';
  }

  // 提取带表情的正文：保留 <img alt="😀"> 的表情字符，跳过 socialContext（推广/上下文文案）
  function textWithEmoji(root) {
    if (!root) return '';
    try {
      var parts = [];
      function walk(node) {
        if (!node) return;
        if (node.nodeType === 3) { parts.push(node.nodeValue || ''); return; }
        if (node.nodeType !== 1) return;
        try {
          if (node.getAttribute && node.getAttribute('data-testid') === 'socialContext') return;
          if (node.tagName === 'IMG') {
            var alt = node.getAttribute('alt');
            if (alt) parts.push(alt);
            return;
          }
          if (node.tagName === 'BR') { parts.push('\n'); return; }
          if (node.tagName === 'SCRIPT' || node.tagName === 'STYLE') return;
        } catch (e) { /* ignore */ }
        for (var c = node.firstChild; c; c = c.nextSibling) walk(c);
      }
      walk(root);
      return parts.join('').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
    } catch (e) {
      return cardStr(root.innerText || root.textContent).replace(/\r\n?/g, '\n').trim();
    }
  }

  function extractTweetCardData(article) {
    var data = {
      displayName: '', handle: '', timeText: '', url: '', avatarUrl: '',
      text: '', images: [], hasVideo: false, quote: null,
      stats: { reply: '', retweet: '', like: '', views: '' },
      theme: 'light', meta: { user: '', id: '' }
    };
    try {
      if (!article) return data;

      // 昵称 / handle
      var userNameEl = cardQuery(article, '[data-testid="User-Name"]');
      if (userNameEl) {
        data.displayName = firstTextNode(userNameEl);
        var hm = cardStr(userNameEl.textContent).match(/@[A-Za-z0-9_]{1,20}/);
        if (hm) data.handle = hm[0];
      }
      if (!data.handle) {
        var hEl = cardQueryAll(article, 'a[href^="/"] span, a[role="link"] span').filter(function (el) {
          return /^@[A-Za-z0-9_]{1,20}$/.test(cardStr(el.textContent).trim());
        })[0];
        if (hEl) data.handle = cardStr(hEl.textContent).trim();
      }

      // 时间与推文链接
      var timeEl = cardQuery(article, 'time');
      if (timeEl) {
        data.timeText = cardStr(timeEl.textContent).trim() || cardStr(timeEl.getAttribute('datetime')).trim();
        var tLink = null;
        try { tLink = timeEl.closest ? timeEl.closest('a') : null; } catch (e) { tLink = null; }
        if (tLink) {
          var href = cardStr(tLink.getAttribute('href'));
          if (href) data.url = pureUrl(href.charAt(0) === '/' ? 'https://x.com' + href : href);
        }
      }
      if (!data.url) {
        var linkEl = cardQuery(article, 'a[href*="/status/"]');
        if (linkEl) {
          var href2 = cardStr(linkEl.getAttribute('href'));
          if (href2) data.url = pureUrl(href2.charAt(0) === '/' ? 'https://x.com' + href2 : href2);
        }
      }
      var pm = parseTweetMeta(data.url);
      var tm = tweetMeta(article);
      data.meta = { user: pm.user || tm.user, id: pm.id || tm.id };

      // 头像
      var avatarImg = cardQuery(article, '[data-testid="Tweet-User-Avatar"] img') ||
        cardQuery(article, 'img[src*="profile_images"]');
      if (avatarImg) {
        var avSrc = cardStr(avatarImg.getAttribute('src') || avatarImg.src);
        data.avatarUrl = avSrc.replace(/_normal(?=\.|\?|$)/i, '_400x400');
      }

      // 主推文正文（排除引用推文内的正文）
      var textCandidates = cardQueryAll(article, '[data-testid="tweetText"]');
      var mainTextEl = null;
      for (var i = 0; i < textCandidates.length; i++) {
        if (!insideQuoteOrCard(textCandidates[i])) { mainTextEl = textCandidates[i]; break; }
      }
      if (!mainTextEl && textCandidates.length) mainTextEl = textCandidates[0];
      if (mainTextEl) {
        data.text = textWithEmoji(mainTextEl);
      }

      // 媒体：仅本条推文自己的图片（复用 ownPhotos 排除引用与外链卡片）
      var photoBoxes = ownPhotos(article);
      var seen = {};
      for (var j = 0; j < photoBoxes.length && data.images.length < 4; j++) {
        var pImg = cardQuery(photoBoxes[j], 'img');
        if (!pImg) continue;
        var src = cardStr(pImg.getAttribute('src')) || cardStr(pImg.currentSrc) || cardStr(pImg.src);
        if (!src) continue;
        src = origImage(src);
        if (seen[src]) continue;
        seen[src] = 1;
        data.images.push(src);
      }

      // 无图片但有视频：取封面图并标记 hasVideo
      if (!data.images.length) {
        var videos = cardQueryAll(article, 'video').filter(function (v) { return !insideQuoteOrCard(v); });
        if (videos.length) {
          var v = videos[0];
          var poster = cardStr(v.getAttribute('poster'));
          data.hasVideo = true;
          if (!poster) {
            var vImg = cardQuery(v.parentNode || article,
              'img[src*="amplify_video_thumb"], img[src*="ext_tw_video_thumb"], img[src*="video_thumb"]');
            if (vImg) poster = cardStr(vImg.getAttribute('src') || vImg.src);
          }
          if (poster) data.images = [origImage(poster)];
        }
      }

      // 引用推文
      var linkBoxes = cardQueryAll(article, 'div[role="link"]');
      for (var k = 0; k < linkBoxes.length; k++) {
        var box = linkBoxes[k];
        var qTextEl = cardQuery(box, '[data-testid="tweetText"]');
        if (!qTextEl || qTextEl === mainTextEl) continue;
        var qNameEl = cardQuery(box, '[data-testid="User-Name"]');
        var author = qNameEl ? firstTextNode(qNameEl) : '';
        if (!author) {
          var qHandle = cardQueryAll(box, 'span').map(function (s) { return cardStr(s.textContent).trim(); })
            .filter(function (t) { return /^@[A-Za-z0-9_]{1,20}$/.test(t); })[0];
          if (qHandle) author = qHandle;
        }
        var qText = textWithEmoji(qTextEl);
        if (qText) {
          data.quote = { author: author || '引用推文', text: qText };
          break;
        }
      }

      // 互动统计
      data.stats.reply = readStat(article, '[data-testid="reply"]');
      data.stats.retweet = readStat(article, '[data-testid="retweet"]');
      data.stats.like = readStat(article, '[data-testid="like"]');
      data.stats.views = readStat(article, 'a[href$="/analytics"]');
      if (!data.stats.views) {
        data.stats.views = readStat(article, '[data-testid="analytics"], [aria-label*="查看"], [aria-label*="View"]');
      }

      // 主题（复用 detectTheme）
      data.theme = detectTheme();
    } catch (e) { /* 任何异常均返回已收集到的部分数据 */ }
    return data;
  }

  /* ==========================================================================
   * wrapCardLines(ctx, text, maxWidth, maxLines?)
   * 中英文混排 + \n + 长单词/URL 折行的 Canvas 文本换行
   * ======================================================================== */
  var CJK_RE = /[\u1100-\u11ff\u2e80-\u303f\u3040-\u30ff\u3100-\u312f\u31a0-\u31bf\u3200-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]/;

  function wrapCardLines(ctx, text, maxWidth, maxLines) {
    var limit = (typeof maxLines === 'number' && maxLines > 0) ? maxLines : 40;

    function measure(s) {
      try {
        var w = ctx.measureText(s).width;
        return typeof w === 'number' && isFinite(w) ? w : s.length * 8;
      } catch (e) { return s.length * 8; }
    }

    // 将单段文本切成可断行 token：CJK 逐字、拉丁按词、空白合并
    function tokenize(para) {
      var tokens = [];
      var buf = '';
      var i = 0;
      var n = para.length;
      while (i < n) {
        var ch = para.charAt(i);
        if (/\s/.test(ch)) {
          if (buf) { tokens.push(buf); buf = ''; }
          var sp = '';
          while (i < n && /\s/.test(para.charAt(i))) { sp += ' '; i++; }
          tokens.push(sp);
          continue;
        }
        if (CJK_RE.test(ch)) {
          if (buf) { tokens.push(buf); buf = ''; }
          tokens.push(ch);
          i++;
          continue;
        }
        buf += ch;
        i++;
      }
      if (buf) tokens.push(buf);
      return tokens;
    }

    // 超长 token 按字符硬切
    function splitLong(token, firstLine) {
      var pieces = [];
      var cur = firstLine || '';
      for (var i = 0; i < token.length; i++) {
        var test = cur + token.charAt(i);
        if (cur && measure(test) > maxWidth) {
          pieces.push(cur);
          cur = token.charAt(i);
        } else {
          cur = test;
        }
      }
      if (cur) pieces.push(cur);
      return pieces;
    }

    var lines = [];
    try {
      if (!ctx || typeof ctx.measureText !== 'function') return [''];
      var src = cardStr(text).replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
      var paras = src.split('\n');
      var mw = (typeof maxWidth === 'number' && maxWidth > 0) ? maxWidth : 560;

      for (var p = 0; p < paras.length; p++) {
        var para = paras[p];
        if (!para) { lines.push(''); continue; }
        var tokens = tokenize(para);
        var line = '';

        for (var t = 0; t < tokens.length; t++) {
          var tok = tokens[t];
          var isSpace = /^\s+$/.test(tok);

          if (isSpace) {
            if (!line) continue; // 行首空格丢弃
            if (measure(line + ' ') <= mw) line += ' ';
            else { lines.push(line); line = ''; }
            continue;
          }

          if (measure(line + tok) <= mw) {
            line += tok;
            continue;
          }

          if (line) { lines.push(line); line = ''; }

          if (measure(tok) <= mw) {
            line = tok;
          } else {
            var pieces = splitLong(tok, '');
            for (var q = 0; q < pieces.length; q++) {
              if (q < pieces.length - 1) lines.push(pieces[q]);
              else line = pieces[q];
            }
          }
        }
        lines.push(line);
      }
    } catch (e) {
      if (!lines.length) lines = [cardStr(text)];
    }

    if (!lines.length) lines = [''];

    // 超出行数上限：截断并在末尾加省略号
    try {
      if (lines.length > limit) {
        lines = lines.slice(0, limit);
        var last = lines[limit - 1] || '';
        while (last.length > 0 && ctx && typeof ctx.measureText === 'function' && ctx.measureText(last + '…').width > maxWidth) {
          last = last.slice(0, -1);
        }
        lines[limit - 1] = last + '…';
      }
    } catch (e2) { /* ignore */ }

    return lines;
  }

  /* ==========================================================================
   * fetchImageAsBitmap(url)：仅在点击截图时拉取头像/媒体 blob，避开画布污染；失败回退
   * ======================================================================== */
  function fetchImageAsBitmap(url) {
    var src = cardStr(url);
    if (!src) return Promise.resolve(null);

    function loadFromBlob(blob) {
      return new Promise(function (resolve) {
        var objUrl = '';
        try { objUrl = URL.createObjectURL(blob); } catch (e) { resolve(null); return; }
        var img = new Image();
        var done = false;
        function finish(result) {
          if (done) return;
          done = true;
          try { URL.revokeObjectURL(objUrl); } catch (e2) { /* ignore */ }
          resolve(result);
        }
        img.onload = function () { finish(img); };
        img.onerror = function () { finish(null); };
        try {
          img.decoding = 'async';
          img.src = objUrl;
        } catch (e3) { finish(null); }
      });
    }

    if (typeof GM_xmlhttpRequest === 'function') {
      return new Promise(function (resolve) {
        var settled = false;
        function finish(result) {
          if (settled) return;
          settled = true;
          resolve(result);
        }
        try {
          GM_xmlhttpRequest({
            method: 'GET',
            url: src,
            responseType: 'blob',
            timeout: 8000,
            onload: function (res) {
              try {
                if (res && res.status >= 200 && res.status < 300 && res.response) {
                  loadFromBlob(res.response).then(finish, function () { finish(null); });
                } else {
                  finish(null);
                }
              } catch (e) { finish(null); }
            },
            onerror: function () { finish(null); },
            ontimeout: function () { finish(null); },
            onabort: function () { finish(null); }
          });
        } catch (e) { finish(null); }
      });
    }

    return new Promise(function (resolve) {
      try {
        var img = new Image();
        var done = false;
        var timer = 0;
        function finish(result) {
          if (done) return;
          done = true;
          if (timer) { try { clearTimeout(timer); timer = 0; } catch (e) { /* ignore */ } }
          resolve(result);
        }
        timer = setTimeout(function () { finish(null); }, 8000);
        try { img.crossOrigin = 'anonymous'; } catch (e) { /* ignore */ }
        img.onload = function () { finish(img); };
        img.onerror = function () { finish(null); };
        img.src = src;
      } catch (e2) { resolve(null); }
    });
  }

  /* ==========================================================================
   * renderTweetCardCanvas(data, loadedMedia)：纯 Canvas 2D 绘制，2x Retina
   * ======================================================================== */
  function renderTweetCardCanvas(data, loadedMedia) {
    var canvas = null;
    try {
      data = data || {};
      loadedMedia = loadedMedia || {};

      var themeName = CARD_THEMES[data.theme] ? data.theme : 'light';
      var T = CARD_THEMES[themeName];

      var SCALE = 2;
      var OUTER_PAD = 24;
      var CARD_W = 640;
      var CARD_X = OUTER_PAD;
      var CANVAS_W = CARD_W + OUTER_PAD * 2; /* 688 */
      var PAD = 24;
      var CONTENT_X = CARD_X + PAD;
      var CONTENT_W = CARD_W - PAD * 2; /* 592 */

      var FONT_STACK = '-apple-system,"Segoe UI","Helvetica Neue",Arial,"PingFang SC","Microsoft YaHei",sans-serif';
      var F_NAME = '700 16px ' + FONT_STACK;
      var F_HANDLE = '400 15px ' + FONT_STACK;
      var F_TIME = '400 14px ' + FONT_STACK;
      var F_BODY = '400 17px ' + FONT_STACK;
      var F_Q_AUTHOR = '700 14px ' + FONT_STACK;
      var F_Q_TEXT = '400 15px ' + FONT_STACK;
      var F_STAT = '400 13px ' + FONT_STACK;
      var F_WM = '400 12px ' + FONT_STACK;
      var F_AVATAR = '700 20px ' + FONT_STACK;

      canvas = document.createElement('canvas');
      var mctx = canvas.getContext('2d');
      if (!mctx) return canvas;

      // 文案测量（第一遍：用默认画布测量）
      var textLines = [];
      if (data.text) {
        mctx.font = F_BODY;
        textLines = wrapCardLines(mctx, data.text, CONTENT_W, 40);
      }
      var bodyLineH = 26;

      var quoteLines = [];
      if (data.quote && data.quote.text) {
        mctx.font = F_Q_TEXT;
        quoteLines = wrapCardLines(mctx, data.quote.text, CONTENT_W - 28, 4);
      }
      var quoteLineH = 22;

      // 媒体网格布局
      var mediaImgs = [];
      if (loadedMedia.images && loadedMedia.images.length) {
        for (var mi = 0; mi < loadedMedia.images.length; mi++) {
          var im = loadedMedia.images[mi];
          if (im && (im.naturalWidth || im.width)) mediaImgs.push(im);
        }
      }
      var hasVideo = !!(loadedMedia.hasVideo || data.hasVideo);
      var mediaCells = [];
      var mediaH = 0;
      var GAP = 6;
      if (mediaImgs.length) {
        var colW = Math.floor((CONTENT_W - GAP) / 2); /* 293 */
        if (mediaImgs.length === 1) {
          var iw = mediaImgs[0].naturalWidth || mediaImgs[0].width || 1;
          var ih = mediaImgs[0].naturalHeight || mediaImgs[0].height || 1;
          var h1 = cardClamp(Math.round(CONTENT_W * (ih / iw)), 140, 420);
          mediaCells.push({ img: mediaImgs[0], x: CONTENT_X, y: 0, w: CONTENT_W, h: h1 });
          mediaH = h1;
        } else if (mediaImgs.length === 2) {
          var h2 = 200;
          mediaCells.push({ img: mediaImgs[0], x: CONTENT_X, y: 0, w: colW, h: h2 });
          mediaCells.push({ img: mediaImgs[1], x: CONTENT_X + colW + GAP, y: 0, w: colW, h: h2 });
          mediaH = h2;
        } else if (mediaImgs.length === 3) {
          var h3 = 398;
          var smallH = Math.floor((h3 - GAP) / 2); /* 196 */
          mediaCells.push({ img: mediaImgs[0], x: CONTENT_X, y: 0, w: colW, h: h3 });
          mediaCells.push({ img: mediaImgs[1], x: CONTENT_X + colW + GAP, y: 0, w: colW, h: smallH });
          mediaCells.push({ img: mediaImgs[2], x: CONTENT_X + colW + GAP, y: smallH + GAP, w: colW, h: smallH });
          mediaH = h3;
        } else {
          var smallH4 = 196;
          mediaCells.push({ img: mediaImgs[0], x: CONTENT_X, y: 0, w: colW, h: smallH4 });
          mediaCells.push({ img: mediaImgs[1], x: CONTENT_X + colW + GAP, y: 0, w: colW, h: smallH4 });
          mediaCells.push({ img: mediaImgs[2], x: CONTENT_X, y: smallH4 + GAP, w: colW, h: smallH4 });
          mediaCells.push({ img: mediaImgs[3], x: CONTENT_X + colW + GAP, y: smallH4 + GAP, w: colW, h: smallH4 });
          mediaH = smallH4 * 2 + GAP; /* 398 */
        }
      }

      // 纵向布局计算
      var AVATAR = 48;
      var headerTop = OUTER_PAD + 20;
      var headerBottom = headerTop + AVATAR;
      var cursorY = headerBottom;

      var textTop = cursorY + (textLines.length ? 12 : 0);
      var textH = textLines.length * bodyLineH;
      if (textLines.length) cursorY = textTop + textH;

      var mediaTop = cursorY;
      if (mediaCells.length) {
        mediaTop = cursorY + 14;
        cursorY = mediaTop + mediaH;
      }

      var quoteTop = cursorY;
      var quoteH = 0;
      if (quoteLines.length) {
        quoteTop = cursorY + 14;
        quoteH = 14 + 18 + 6 + quoteLines.length * quoteLineH + 12;
        cursorY = quoteTop + quoteH;
      }

      var footerTop = cursorY + 16;
      var footerH = 44;
      var cardBottom = footerTop + footerH;
      var cardH = cardBottom - OUTER_PAD;
      var canvasH = cardH + OUTER_PAD * 2;

      // 设置实际画布尺寸并绘制
      canvas.width = Math.round(CANVAS_W * SCALE);
      canvas.height = Math.round(canvasH * SCALE);
      var ctx = canvas.getContext('2d');
      if (!ctx) return canvas;
      ctx.scale(SCALE, SCALE);
      ctx.textBaseline = 'alphabetic';

      ctx.fillStyle = T.outer;
      ctx.fillRect(0, 0, CANVAS_W, canvasH);

      try {
        ctx.save();
        ctx.shadowColor = T.shadow;
        ctx.shadowBlur = 16;
        ctx.shadowOffsetY = 3;
        ctx.fillStyle = T.card;
        roundRectPath(ctx, CARD_X, OUTER_PAD, CARD_W, cardH, 16);
        ctx.fill();
        ctx.restore();
      } catch (eShadow) {
        ctx.fillStyle = T.card;
        roundRectPath(ctx, CARD_X, OUTER_PAD, CARD_W, cardH, 16);
        ctx.fill();
      }

      // 顶部：头像 + 昵称 + handle + 时间
      var avX = CONTENT_X;
      var avY = headerTop;
      var avatar = loadedMedia.avatar;
      if (avatar && (avatar.naturalWidth || avatar.width)) {
        drawCover(ctx, avatar, avX, avY, AVATAR, AVATAR, AVATAR / 2);
      } else {
        ctx.save();
        ctx.beginPath();
        ctx.arc(avX + AVATAR / 2, avY + AVATAR / 2, AVATAR / 2, 0, Math.PI * 2);
        ctx.closePath();
        ctx.fillStyle = T.accent;
        ctx.fill();
        var initial = firstCardChar(data.displayName || data.handle || 'X');
        ctx.fillStyle = '#ffffff';
        ctx.font = F_AVATAR;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(initial, avX + AVATAR / 2, avY + AVATAR / 2 + 1);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.restore();
      }

      var nameX = CONTENT_X + AVATAR + 12;
      var rightEdge = CONTENT_X + CONTENT_W;

      var timeText = cardStr(data.timeText);
      var timeW = 0;
      if (timeText) {
        ctx.font = F_TIME;
        timeW = ctx.measureText(timeText).width;
        ctx.fillStyle = T.sub;
        ctx.textAlign = 'right';
        fitCardText(ctx, timeText, 150);
        ctx.fillText(timeText, rightEdge, headerTop + 20);
        ctx.textAlign = 'left';
      }

      var nameMaxW = (rightEdge - nameX) - (timeW ? Math.min(timeW, 150) + 12 : 0);
      var displayName = cardStr(data.displayName) || cardStr(data.handle) || 'X';
      ctx.font = F_NAME;
      ctx.fillStyle = T.text;
      ctx.fillText(fitCardText(ctx, displayName, Math.max(60, nameMaxW)), nameX, headerTop + 20);

      var handleText = cardStr(data.handle);
      if (handleText) {
        ctx.font = F_HANDLE;
        ctx.fillStyle = T.sub;
        ctx.fillText(fitCardText(ctx, handleText, CONTENT_W - AVATAR - 12), nameX, headerTop + 42);
      }

      // 正文
      if (textLines.length) {
        ctx.font = F_BODY;
        ctx.fillStyle = T.text;
        ctx.textAlign = 'left';
        for (var li = 0; li < textLines.length; li++) {
          ctx.fillText(textLines[li], CONTENT_X, textTop + 20 + li * bodyLineH);
        }
      }

      // 媒体区
      for (var ci = 0; ci < mediaCells.length; ci++) {
        var cell = mediaCells[ci];
        drawCover(ctx, cell.img, cell.x, mediaTop + cell.y, cell.w, cell.h, 12);
      }
      if (hasVideo && mediaCells.length) {
        var firstCell = mediaCells[0];
        var cx = firstCell.x + firstCell.w / 2;
        var cy = mediaTop + firstCell.y + firstCell.h / 2;
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, 28, 0, Math.PI * 2);
        ctx.closePath();
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(cx - 9, cy - 13);
        ctx.lineTo(cx + 14, cy);
        ctx.lineTo(cx - 9, cy + 13);
        ctx.closePath();
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.restore();
      }

      // 引用推文子卡片
      if (quoteLines.length) {
        ctx.save();
        ctx.fillStyle = T.quoteBg;
        roundRectPath(ctx, CONTENT_X, quoteTop, CONTENT_W, quoteH, 12);
        ctx.fill();
        ctx.strokeStyle = T.border;
        ctx.lineWidth = 1;
        roundRectPath(ctx, CONTENT_X + 0.5, quoteTop + 0.5, CONTENT_W - 1, quoteH - 1, 12);
        ctx.stroke();

        var qPad = 14;
        var qAuthor = cardStr(data.quote && data.quote.author) || '引用推文';
        ctx.font = F_Q_AUTHOR;
        ctx.fillStyle = T.text;
        ctx.fillText(fitCardText(ctx, qAuthor, CONTENT_W - qPad * 2), CONTENT_X + qPad, quoteTop + qPad + 12);

        ctx.font = F_Q_TEXT;
        ctx.fillStyle = T.sub;
        var qTextTop = quoteTop + qPad + 18 + 6;
        for (var qi = 0; qi < quoteLines.length; qi++) {
          ctx.fillText(quoteLines[qi], CONTENT_X + qPad, qTextTop + 14 + qi * quoteLineH);
        }
        ctx.restore();
      }

      // 底部分隔线 + 互动统计 + 水印
      ctx.save();
      ctx.strokeStyle = T.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(CONTENT_X, footerTop + 0.5);
      ctx.lineTo(CONTENT_X + CONTENT_W, footerTop + 0.5);
      ctx.stroke();
      ctx.restore();

      var statItems = [];
      if (data.stats) {
        if (data.stats.reply) statItems.push({ icon: 'reply', text: cardStr(data.stats.reply) });
        if (data.stats.retweet) statItems.push({ icon: 'retweet', text: cardStr(data.stats.retweet) });
        if (data.stats.like) statItems.push({ icon: 'like', text: cardStr(data.stats.like) });
        if (data.stats.views) statItems.push({ icon: 'views', text: cardStr(data.stats.views) });
      }

      var statY = footerTop + 15;
      var statX = CONTENT_X;
      ctx.font = F_STAT;
      ctx.fillStyle = T.sub;
      for (var si = 0; si < statItems.length; si++) {
        var item = statItems[si];
        drawStatIcon(ctx, item.icon, statX, statY, T.sub);
        var tw = ctx.measureText(item.text).width;
        if (statX + 20 + tw > CONTENT_X + CONTENT_W - 120) break;
        ctx.fillText(item.text, statX + 20, statY + 13);
        statX += 20 + tw + 20;
      }

      var wmText = 'x.com/' + (handleText ? handleText.replace(/^@/, '') : ((data.meta && data.meta.user) || 'x'));
      ctx.font = F_WM;
      ctx.textAlign = 'right';
      ctx.fillStyle = T.sub;
      ctx.globalAlpha = 0.75;
      ctx.fillText(wmText, CONTENT_X + CONTENT_W, footerTop + 28);
      ctx.globalAlpha = 1;
      ctx.textAlign = 'left';
    } catch (e) {
      /* 绘制异常时仍返回已创建的画布 */
    }
    return canvas;
  }

  function firstCardChar(s) {
    var t = cardStr(s).trim();
    if (!t) return 'X';
    try {
      var arr = Array.from ? Array.from(t) : null;
      if (arr && arr.length) return arr[0].toUpperCase();
    } catch (e) { /* ignore */ }
    return t.charAt(0).toUpperCase();
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    var rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.arcTo(x + w, y, x + w, y + rr, rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    ctx.lineTo(x + rr, y + h);
    ctx.arcTo(x, y + h, x, y + h - rr, rr);
    ctx.lineTo(x, y + rr);
    ctx.arcTo(x, y, x + rr, y, rr);
    ctx.closePath();
  }

  // cover 裁切绘制（不拉伸）
  function drawCover(ctx, img, x, y, w, h, radius) {
    try {
      var iw = img.naturalWidth || img.width || 0;
      var ih = img.naturalHeight || img.height || 0;
      if (!iw || !ih) return;
      ctx.save();
      roundRectPath(ctx, x, y, w, h, radius || 0);
      ctx.clip();
      var k = Math.max(w / iw, h / ih);
      var dw = iw * k;
      var dh = ih * k;
      ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
      ctx.restore();
    } catch (e) { /* 单张图片失败忽略 */ }
  }

  // 文本超宽截断加省略号
  function fitCardText(ctx, text, maxWidth) {
    try {
      var s = cardStr(text);
      if (!s) return '';
      if (ctx.measureText(s).width <= maxWidth) return s;
      var out = s;
      while (out.length > 0 && ctx.measureText(out + '…').width > maxWidth) {
        out = out.slice(0, -1);
      }
      return out + '…';
    } catch (e) { return cardStr(text); }
  }

  // 互动统计小图标（16x16 线框）
  function drawStatIcon(ctx, type, x, y, color) {
    try {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (type === 'reply') {
        ctx.beginPath();
        roundRectPath(ctx, x + 1, y + 2, 14, 11, 3.5);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x + 4.5, y + 13);
        ctx.lineTo(x + 4.5, y + 15.5);
        ctx.lineTo(x + 8, y + 13);
        ctx.stroke();
      } else if (type === 'retweet') {
        ctx.beginPath();
        ctx.moveTo(x + 3.5, y + 6.5);
        ctx.lineTo(x + 3.5, y + 4.5);
        ctx.lineTo(x + 10.5, y + 4.5);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x + 8.6, y + 2.2);
        ctx.lineTo(x + 10.9, y + 4.5);
        ctx.lineTo(x + 8.6, y + 6.8);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x + 12.5, y + 9.5);
        ctx.lineTo(x + 12.5, y + 11.5);
        ctx.lineTo(x + 5.5, y + 11.5);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x + 7.4, y + 9.2);
        ctx.lineTo(x + 5.1, y + 11.5);
        ctx.lineTo(x + 7.4, y + 13.8);
        ctx.stroke();
      } else if (type === 'like') {
        ctx.beginPath();
        ctx.moveTo(x + 8, y + 13);
        ctx.bezierCurveTo(x + 1, y + 8.5, x + 1.5, y + 2, x + 5.5, y + 2);
        ctx.bezierCurveTo(x + 7, y + 2, x + 8, y + 3, x + 8, y + 4);
        ctx.bezierCurveTo(x + 8, y + 3, x + 9, y + 2, x + 10.5, y + 2);
        ctx.bezierCurveTo(x + 14.5, y + 2, x + 15, y + 8.5, x + 8, y + 13);
        ctx.closePath();
        ctx.stroke();
      } else if (type === 'views') {
        ctx.beginPath();
        ctx.moveTo(x + 3.5, y + 13);
        ctx.lineTo(x + 3.5, y + 9);
        ctx.moveTo(x + 8, y + 13);
        ctx.lineTo(x + 8, y + 4);
        ctx.moveTo(x + 12.5, y + 13);
        ctx.lineTo(x + 12.5, y + 7);
        ctx.stroke();
      }
      ctx.restore();
    } catch (e) { /* ignore */ }
  }

  /* ==========================================================================
   * shareTweetScreenshot(article, opts)：拉取头像与媒体 → 渲染 → PNG → 剪贴板/下载
   * opts = { downloadOnly: false, btn: null }
   * ======================================================================== */
  function downloadCardBlob(blob, filename) {
    try {
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = filename || 'tweet-card.png';
      a.style.display = 'none';
      try { (document.body || document.documentElement).appendChild(a); } catch (e) { /* ignore */ }
      try { a.click(); } catch (e2) { /* ignore */ }
      try { if (a.parentNode) a.parentNode.removeChild(a); } catch (e3) { /* ignore */ }
      setTimeout(function () {
        try { URL.revokeObjectURL(url); } catch (e4) { /* ignore */ }
      }, 4000);
    } catch (e) { /* ignore */ }
  }

  function shareTweetScreenshot(article, opts) {
    opts = opts || {};
    var downloadOnly = !!opts.downloadOnly;
    var btn = opts.btn || null;

    function setState(state) {
      try {
        if (!btn || !btn.setAttribute) return;
        if (btn.__xuiStateTimer) { clearTimeout(btn.__xuiStateTimer); btn.__xuiStateTimer = 0; }
        if (!state) { btn.removeAttribute('data-state'); return; }
        btn.setAttribute('data-state', state);
        if (state !== 'busy') {
          btn.__xuiStateTimer = setTimeout(function () {
            try { btn.removeAttribute('data-state'); } catch (e) { /* ignore */ }
            btn.__xuiStateTimer = 0;
          }, 1400);
        }
      } catch (e) { /* ignore */ }
    }

    setState('busy');

    return Promise.resolve().then(function () {
      var data = extractTweetCardData(article);

      var urls = [data.avatarUrl || ''];
      var imgs = data.images || [];
      for (var i = 0; i < imgs.length; i++) urls.push(imgs[i]);

      var tasks = urls.map(function (u) {
        return u ? fetchImageAsBitmap(u) : Promise.resolve(null);
      });

      return Promise.all(tasks).then(function (results) {
        var loaded = {
          avatar: results[0] || null,
          images: results.slice(1),
          hasVideo: !!data.hasVideo
        };
        var canvas = renderTweetCardCanvas(data, loaded);

        return new Promise(function (resolve, reject) {
          try {
            if (canvas && typeof canvas.toBlob === 'function') {
              canvas.toBlob(function (blob) {
                if (blob) resolve(blob);
                else reject(new Error('toBlob returned empty'));
              }, 'image/png');
            } else {
              reject(new Error('toBlob unavailable'));
            }
          } catch (e) { reject(e); }
        }).then(function (blob) {
          return { data: data, blob: blob };
        });
      });
    }).then(function (res) {
      var data = res.data;
      var blob = res.blob;
      var fileName = buildName(data.meta, 'card', 'png');

      function fallbackDownload(msg) {
        downloadCardBlob(blob, fileName);
        toast(msg || '已保存推文截图 PNG');
        setState('done');
      }

      var canClipboard = !downloadOnly
        && typeof ClipboardItem !== 'undefined'
        && typeof navigator !== 'undefined'
        && navigator.clipboard
        && typeof navigator.clipboard.write === 'function';

      if (canClipboard) {
        var clipPromise;
        try {
          var item = new ClipboardItem({ 'image/png': blob });
          clipPromise = navigator.clipboard.write([item]);
        } catch (e) {
          clipPromise = Promise.reject(e);
        }
        return Promise.resolve(clipPromise).then(function () {
          toast('已复制推文截图到剪贴板，可直接粘贴分享');
          setState('done');
          return true;
        }, function () {
          fallbackDownload('剪贴板写入被拒绝，已改为保存 PNG');
          return false;
        });
      }

      fallbackDownload();
      return false;
    }, function () {
      setState('fail');
      toast('推文截图生成失败');
      return false;
    }).catch(function () {
      setState('fail');
      toast('推文截图生成失败');
      return false;
    });
  }

  // 操作栏紧凑托盘：把注入的操作栏按钮收进同一 flex 容器，避免被 X 的 space-between 撕开空隙
  function ensureActionTray(group) {
    try {
      if (!group) return null;
      var tray = group.querySelector(':scope > .xui-act-tray');
      if (!tray) {
        tray = document.createElement('span');
        tray.className = 'xui-act-tray';
        group.appendChild(tray);
      }
      return tray;
    } catch (e) { return group; }
  }

  function cleanupEmptyTray(group) {
    try {
      if (!group) return;
      var tray = group.querySelector(':scope > .xui-act-tray');
      if (tray && !tray.childElementCount) tray.remove();
    } catch (e) { /* ignore */ }
  }

  function addCopyButton(art, group) {
    try {
      if (!group || group.querySelector('.xui-copy-btn')) return;
      var host = ensureActionTray(group);
      var btn = makeDlButton(function (ev) {
        var url = tweetLink(art);
        if (ev && ev.shiftKey) copyText(tweetQuote(art, url), '已复制 Markdown 引用');
        else copyText(url, '已复制链接');
      }, COPY_ICON, '复制链接（Shift+单击复制 Markdown 引用）', 'xui-copy-btn');
      host.appendChild(btn);
    } catch (e) { /* ignore */ }
  }

  function addShotButton(art, group) {
    try {
      if (!group || group.querySelector('.xui-shot-btn')) return;
      var host = ensureActionTray(group);
      var btn = makeDlButton(function (ev, b) {
        shareTweetScreenshot(art, { downloadOnly: !!(ev && ev.shiftKey), btn: b });
      }, SHOT_ICON, '一键复制推文截图（Shift+单击保存 PNG）', 'xui-shot-btn');
      host.appendChild(btn);
    } catch (e) { /* ignore */ }
  }

  // 操作栏按钮（复制链接 / 推文截图 / 全部下载）同步；不依赖 downloadButtons 开关
  function syncActionButtonForArticle(art) {
    try {
      if (!art || !art.isConnected) return;
      var group = actionGroup(art);
      if (!group) return;
      if (settings.copyButtons) addCopyButton(art, group);
      else Array.prototype.forEach.call(art.querySelectorAll('.xui-copy-btn'), function (b) { b.remove(); });
      if (settings.screenshotButton) addShotButton(art, group);
      else Array.prototype.forEach.call(art.querySelectorAll('.xui-shot-btn'), function (b) { b.remove(); });
      if (!settings.downloadButtons) {
        Array.prototype.forEach.call(art.querySelectorAll('.xui-dl-all'), function (b) { b.remove(); });
        cleanupEmptyTray(group);
        return;
      }
      if (!art.querySelector('.xui-dl-all')) {
        var boxes = mediaBoxes(art);
        if (boxes.length >= 2 && !group.querySelector('[data-testid="tweetPhoto"]')) {
          var host = ensureActionTray(group);
          var btn = makeDlButton(function () { downloadAll(art); }, DL_ICON + '<span>全部</span>',
            '下载本条推文全部媒体', 'xui-dl-all');
          host.appendChild(btn);
        }
      }
      cleanupEmptyTray(group);
    } catch (e) { /* ignore */ }
  }

  function syncActionButtons() {
    try {
      var arts = document.querySelectorAll('article[data-testid="tweet"]');
      Array.prototype.forEach.call(arts, syncActionButtonForArticle);
    } catch (e) { /* ignore */ }
  }

  // 单媒体下载按钮：首次注入前只判一次 computed position，为 static 时加 .xui-dl-anchor；
  // 不随滚动执行，也不写内联 style.position（避免覆盖 X 原生 absolute/fixed）。
  function addDownloadButtonToBox(box) {
    try {
      if (!box || !box.isConnected) return;
      // 引用推文与外链卡片内的媒体不注入
      try { if (box.closest('[data-testid="card.wrapper"], div[role="link"]')) return; } catch (e) { /* ignore */ }
      var art = box.closest && box.closest('article');
      if (!art || !box.isConnected) return;
      if (box.querySelector(':scope > .xui-dl-btn')) return;
      if (!box.__xuiAnchorChecked) {
        box.__xuiAnchorChecked = true;
        try {
          if (window.getComputedStyle(box).position === 'static') box.classList.add('xui-dl-anchor');
        } catch (e) { /* ignore */ }
      }
      var btn = makeDlButton(function (ev, b) { downloadOne(box, art, b); }, DL_ICON, '下载此媒体', 'xui-dl-btn');
      box.appendChild(btn);
    } catch (e) { /* ignore */ }
  }

  function addDownloadButtons(root) {
    try {
      var media;
      if (root && root.querySelectorAll) {
        media = ownMediaIn(root, MEDIA_SEL);
        if (root.matches && root.matches(MEDIA_SEL)) media.unshift(root);
      } else {
        // v0.3.0：用 ownMediaIn 过滤媒体框嵌套（videoComponent > videoPlayer）与引用卡片
        media = ownMediaIn(document, MEDIA_SEL);
      }
      Array.prototype.forEach.call(media, addDownloadButtonToBox);
    } catch (e) { /* ignore */ }
    try { syncActionButtons(); } catch (e) { /* ignore */ }
  }

  function removeMediaButtons() {
    try {
      document.querySelectorAll('.xui-dl-btn, .xui-dl-all').forEach(function (b) { b.remove(); });
    } catch (e) { /* ignore */ }
  }

  function removeDownloadButtons() {
    try {
      document.querySelectorAll('.xui-dl-btn, .xui-dl-all, .xui-copy-btn, .xui-shot-btn, .xui-act-tray').forEach(function (b) { b.remove(); });
    } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------------------
  // 多图九宫格：按张数重排（1 张不介入；2 / 3 / 4 / 5–9；>9 折叠 +N）
  // 只给图片共同容器打标，不改 X 的点击行为（点图仍走原生大图）。
  // ---------------------------------------------------------------------------
  // 从首张图片向上找「至少含 2 张图」的最小包裹层；避免把引用推文里的图片一起算进来。
  function mediaGroupFor(art) {
    var first = ownPhotos(art)[0];
    if (!first) return null;
    var node = first.parentElement, depth = 0;
    while (node && node !== art && depth < 12) {
      var inside = ownMediaIn(node, '[data-testid="tweetPhoto"]');
      if (inside.length >= 2) return { container: node, boxes: inside };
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
      container.removeAttribute('data-xui-mg-sig');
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

  // 单个推文的九宫格重排（v0.2.9：容器打 data-xui-mg-sig = "n:scheme"，
  // 签名未变直接跳过，不重复写属性/类，避免每次扫描都触发样式重算与自激循环）。
  // 宽列多图缩略图自动升清：X 按 600px 原生列宽只给多图下发 360x360/small 缩略图，
  // 宽列下放大发糊，自动升级为 medium（最高 1200px，兼顾清晰度与加载速度）。
  function upgradePhotoQuality(box) {
    try {
      if (!box || !box.querySelectorAll) return;
      var LOW_RE = /([?&]name=)(?:240x240|360x360|small)(?=&|$)/i;
      var imgs = box.querySelectorAll('img[src*="pbs.twimg.com/media/"]');
      Array.prototype.forEach.call(imgs, function (img) {
        var s = img.getAttribute('src') || '';
        if (LOW_RE.test(s)) img.setAttribute('src', s.replace(LOW_RE, '$1medium'));
      });
      var bgs = box.querySelectorAll('div[style*="pbs.twimg.com/media/"]');
      Array.prototype.forEach.call(bgs, function (d) {
        var bg = d.style && d.style.backgroundImage;
        if (bg && LOW_RE.test(bg)) d.style.backgroundImage = bg.replace(LOW_RE, '$1medium');
      });
    } catch (e) { /* ignore */ }
  }

  function applyMediaGridForArticle(art, scheme) {
    try {
      if (!art || !art.isConnected) return;
      var group = mediaGroupFor(art);
      // v0.3.0：单图/无分组时也主动清理旧的 .xui-mg 残留（React 复用 DOM 节点）
      if (!group) {
        Array.prototype.forEach.call(art.querySelectorAll('.xui-mg'), clearGridOn);
        return;
      }
      var container = group.container;
      var boxes = group.boxes;
      // 早退路径一律先清掉旧宫格标记，避免上一轮残留
      if (!container || container === art || container.tagName === 'ARTICLE') { clearGridOn(container); return; }
      if (!container.isConnected || !container.childElementCount) { clearGridOn(container); return; }
      // 视频 + 图片混排一律不进九宫格（包括 videoComponent / 原生 video）
      if (container.querySelector('[data-testid="videoPlayer"], [data-testid="videoComponent"], video')) {
        clearGridOn(container); return;
      }
      var cells = gridCells(container, boxes).filter(Boolean);
      var uniqCells = [];
      cells.forEach(function (c) { if (uniqCells.indexOf(c) < 0) uniqCells.push(c); });
      // 结构不符合「每张图各占一个格子」时降级，保持 X 原生布局
      if (uniqCells.length !== boxes.length) { clearGridOn(container); return; }
      cells = uniqCells;
      if (!cells.length) { clearGridOn(container); return; }

      var n = boxes.length;
      // 少量图不重排：1 张、2 张一律保持 X 原生布局（2 张套宫格会因 contain/黑底
      // 出现四周大片黑边）。3 张及以上才进入宫格。
      if (n < 3) { clearGridOn(container); return; }
      boxes.forEach(upgradePhotoQuality);

      var sig = n + ':' + scheme;
      if (container.classList.contains('xui-mg') && container.getAttribute('data-xui-mg-sig') === sig) {
        // v0.3.0：签名早退前校验折叠格数量与 +N 按钮存在性，避免 React 重建/重排后标记残缺
        var extrasHas = container.querySelectorAll('.xui-mg-extra').length;
        var extrasOk = n > 9 ? extrasHas === (n - 9) : extrasHas === 0;
        var expandedNow = container.getAttribute('data-expanded') === '1';
        var moreOk = n > 9 ? (expandedNow || !!container.querySelector('.xui-mg-more')) : !container.querySelector('.xui-mg-more');
        if (extrasOk && moreOk) return;
      }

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
      container.setAttribute('data-xui-mg-sig', sig);

      // 容器里除图片以外的直接子元素（分隔线、多余角标等）不参与网格；
      // 但有文本 / 可交互 / 有语义标签的直接子元素（ALT 角标、敏感内容提示等）要保留，不能误藏
      Array.prototype.forEach.call(container.children, function (ch) {
        var hasPhoto = !!ch.querySelector && (ch.matches('[data-testid="tweetPhoto"]') || !!ch.querySelector('[data-testid="tweetPhoto"]'));
        if (hasPhoto) { ch.classList.remove('xui-mg-other'); return; }
        var protect = false;
        try {
          if ((ch.textContent || '').trim()) protect = true;
          else if (ch.matches && ch.matches('[aria-label], [title], [role], button, a')) protect = true;
          else if (ch.querySelector && ch.querySelector('[aria-label], [title], [role], button, a')) protect = true;
          // 绝不隐藏任何媒体元素（图片 / 视频 / 带 data-testid 的媒体包装）
          else if (ch.querySelector && ch.querySelector('img, video, [data-testid]')) protect = true;
        } catch (e) { /* ignore */ }
        if (protect) ch.classList.remove('xui-mg-other');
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
    } catch (e) { /* ignore */ }
  }

  function applyMediaGrid() {
    try {
      if (!settings.mediaGrid) { clearMediaGrid(); return; }
      var scheme = settings.mediaScheme || 'grid';
      var arts = document.querySelectorAll('article[data-testid="tweet"]');
      Array.prototype.forEach.call(arts, function (art) { applyMediaGridForArticle(art, scheme); });
    } catch (e) { /* ignore */ }
  }

  // 阻止广告外链跳转 + 尝试内嵌播放；同时实现「视频内嵌播放」实验项
  function onDocumentClickCapture(e) {
    if (settings.paused) return;
    try {
      // 视频内嵌播放：拦截视频区域通往推文详情的链接，改为原地播放/暂停
      if (settings.inlineVideo) {
        var vlink = e.target && e.target.closest
          ? e.target.closest('[data-testid="videoPlayer"] a[href*="/status/"], [data-testid="videoComponent"] a[href*="/status/"]')
          : null;
        if (vlink) {
          var vhost = vlink.closest('[data-testid="videoPlayer"], [data-testid="videoComponent"]');
          var vv = vhost && vhost.querySelector('video');
          if (vv) {
            e.preventDefault(); e.stopPropagation();
            try {
              if (vv.paused) { var pp = vv.play(); if (pp && pp.catch) pp.catch(function () {}); }
              else vv.pause();
            } catch (err) { /* ignore */ }
            return;
          }
        }
      }
    } catch (err) { /* ignore */ }
    if (!settings.blockAdVideoLinks) return;
    try {
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a) return;
      var art = a.closest('article');
      if (!art || art.getAttribute('data-xui-promoted') !== '1') return;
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
    // 首页（/ 或 /home）都算：X 现在常用 /home
    if (!/^\/(home)?\/?$/.test(location.pathname || '')) return;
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
    if (settings.paused) return; // 暂停时不再注入任何东西
    try {
      if (settings.hidePromoted || settings.hideAdVideoPosts || settings.blockAdVideoLinks) {
        var arts = document.querySelectorAll('article[data-testid="tweet"]');
        Array.prototype.forEach.call(arts, function (art) {
          var promo = isPromoted(art);
          if (promo) art.setAttribute('data-xui-promoted', '1'); else art.removeAttribute('data-xui-promoted');
          if (promo && hasVideo(art)) art.setAttribute('data-xui-has-video', '1'); else art.removeAttribute('data-xui-has-video');
        });
      }
    } catch (e) { /* ignore */ }
    try {
      if (settings.downloadButtons) {
        addDownloadButtons();
      } else {
        removeMediaButtons();
        if (settings.screenshotButton || settings.copyButtons) syncActionButtons();
        else removeDownloadButtons();
      }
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
    /* 面板几何单位：1px * UI 倍率（0.85–1.5），所有控件尺寸都乘 --u 等比缩放 */
    '  --u: calc(1px * var(--xui-ui-gs, 1));',
    '  font-family:-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,"Microsoft YaHei",sans-serif;',
    '  font-size:13px; line-height:1.5; color:var(--fg);',
    '}',
    '.xui-root *{ box-sizing:border-box; }',
    /* 三态主题：light / dim（X 的暗蓝）/ lights（X 的纯黑）。dark 别名保留旧契约。 */
    '.xui-root[data-theme="dark"], .xui-root[data-theme="dim"]{ --bg:#15202b; --fg:#e7e9ea; --muted:#8b98a5; --line:#38444d; --field:#1e2732; }',
    '.xui-root[data-theme="lights"]{ --bg:#000000; --fg:#e7e9ea; --muted:#8b98a5; --line:#2f3336; --field:#16181c; }',

    /* ===== 胶囊按钮（可拖动 / 可隐藏；尺寸全部走 --u 等比） ===== */
    '.xui-capsule{ position:relative; z-index:3; display:flex; align-items:center;',
    '  gap:calc(6 * var(--u)); height:calc(38 * var(--u)); padding:0 calc(13 * var(--u));',
    '  border:none; border-radius:999px; cursor:grab; touch-action:none; user-select:none;',
    '  background:#1d9bf0; color:#fff; font-size:calc(13.5 * var(--u)); font-weight:700;',
    '  box-shadow:0 2px 10px rgba(0,0,0,.28), inset 0 0 0 1px rgba(255,255,255,.12);',
    '  transition:filter .12s, transform .12s; }',
    '.xui-capsule:hover{ filter:brightness(1.07); }',
    '.xui-capsule[data-dragging="true"]{ cursor:grabbing; filter:brightness(1.12); transform:scale(.97); }',
    '.xui-capsule[hidden]{ display:none; }',
    '.xui-capicon{ display:flex; align-items:center; justify-content:center; line-height:1; }',
    '.xui-capicon svg{ width:1.15em; height:1.15em; display:block; }',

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
    '.xui-close{ flex:0 0 auto; display:flex; align-items:center; justify-content:center;',
    '  width:calc(30 * var(--u)); height:calc(30 * var(--u)); border:none; border-radius:999px;',
    '  background:transparent; color:var(--muted); font-size:1.2em;',
    '  line-height:1; cursor:pointer; padding:0; }',
    '.xui-close:hover{ background:var(--field); color:var(--fg); }',

    /* ===== 顶部横向分类标签 ===== */
    '.xui-nav{ flex:0 0 auto; display:flex; gap:4px; padding:8px 10px; overflow-x:auto; overflow-y:hidden;',
    '  border-bottom:1px solid var(--line); background:var(--field); }',
    '.xui-navitem{ position:relative; display:flex; align-items:center; gap:5px; flex:0 0 auto; padding:6px 10px 8px;',
    '  border-radius:8px; border:1px solid transparent; background:transparent; color:var(--muted);',
    '  font-size:.9em; white-space:nowrap; cursor:pointer; }',
    '.xui-navitem:hover{ background:rgba(29,155,240,.10); }',
    /* 选中态用 X 原生风格底部 2px 强调条 */
    '.xui-navitem[data-active="true"]{ background:transparent; color:var(--fg); border-color:transparent;',
    '  font-weight:700; border-radius:0; }',
    '.xui-navitem[data-active="true"]::after{ content:""; position:absolute; left:8px; right:8px; bottom:0;',
    '  height:2px; border-radius:2px; background:var(--accent); }',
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
    '  font:calc(11 * var(--u))/1.5 ui-monospace,SFMono-Regular,Consolas,monospace; color:var(--muted); word-break:break-word; }',
    '.xui-ctl{ flex:0 0 auto; display:flex; align-items:center; gap:8px; }',

    /* ===== 控件（尺寸随 --u 等比） ===== */
    '.xui-switch{ position:relative; display:inline-flex; width:calc(40 * var(--u)); height:calc(22 * var(--u));',
    '  flex:0 0 auto; }',
    '.xui-switch input{ position:absolute; inset:0; width:100%; height:100%; margin:0; opacity:0; cursor:pointer; }',
    '.xui-switch .xui-track{ position:absolute; inset:0; border-radius:999px; background:var(--line);',
    '  transition:background .15s; pointer-events:none; }',
    '.xui-switch .xui-track::after{ content:""; position:absolute; top:calc(2 * var(--u)); left:calc(2 * var(--u));',
    '  width:calc(18 * var(--u)); height:calc(18 * var(--u)); border-radius:50%; background:#fff;',
    '  box-shadow:0 1px 3px rgba(0,0,0,.35); transition:transform .15s; }',
    '.xui-switch input:checked + .xui-track{ background:var(--accent); }',
    '.xui-switch input:checked + .xui-track::after{ transform:translateX(calc(18 * var(--u))); }',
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
    /* 预设档位 chips（宽度 / 字号快捷档） */
    '.xui-chips{ display:flex; flex-wrap:wrap; gap:6px; margin-top:2px; }',
    '.xui-chip{ border:1px solid var(--line); background:var(--field); color:var(--muted);',
    '  border-radius:999px; padding:5px 11px; font-size:.82em; cursor:pointer; white-space:nowrap;',
    '  transition:color .12s, border-color .12s, background .12s; }',
    '.xui-chip:hover{ color:var(--fg); border-color:var(--accent); }',
    '.xui-chip[data-active="true"]{ background:rgba(29,155,240,.12); border-color:var(--accent);',
    '  color:var(--accent); font-weight:600; }',
    /* 搜索空状态 */
    '.xui-empty{ margin:8px 0 12px; padding:18px 14px; border:1px dashed var(--line); border-radius:12px;',
    '  color:var(--muted); font-size:.88em; text-align:center; display:flex; flex-direction:column;',
    '  align-items:center; gap:10px; }',
    '.xui-empty[hidden]{ display:none; }',

    /* ===== 单行复原（仅改动行出现） ===== */
    '.xui-revert{ border:none; background:transparent; color:var(--muted); font-size:1.1em; line-height:1;',
    '  cursor:pointer; padding:2px 4px; border-radius:6px; opacity:0; transition:opacity .12s; }',
    '.xui-row:hover .xui-revert, .xui-revert:focus-visible{ opacity:1; }',
    '.xui-revert:hover{ background:var(--field); color:var(--accent); }',
    '.xui-row:not(.xui-changed) .xui-revert{ display:none; }',
    '@media (hover: none){ .xui-row.xui-changed .xui-revert{ opacity:1; } }',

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
    '.xui-keys{ color:var(--muted); font-size:.72em; white-space:nowrap; }',

    /* ===== 轻提示 ===== */
    '.xui-toast{ position:fixed; left:50%; bottom:28px; transform:translate(-50%,8px); background:var(--fg);',
    '  color:var(--bg); padding:9px 14px; border-radius:9px; font-size:calc(12.5 * var(--u));',
    '  box-shadow:0 8px 24px rgba(0,0,0,.35);',
    '  opacity:0; transition:opacity .2s, transform .2s; pointer-events:none; z-index:4; }',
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
        { kind: 'chips', key: 'fontScale', label: '快捷字号档位', desc: '', options: [{ v: 100, label: '100%' }, { v: 115, label: '115%' }, { v: 130, label: '130%' }], search: '字号 快捷 预设 档位 preset chip 100 115 130' },
        { kind: 'sub', label: '分区块单独倍率' },
        { kind: 'region', key: 'timeline', label: '时间线主列', desc: '未开启时跟随全局字号', search: 'timeline 时间线 主列' },
        { kind: 'region', key: 'sidebar', label: '侧栏', desc: '未开启时跟随全局字号', search: 'sidebar 侧栏 侧边栏' },
        { kind: 'region', key: 'notifications', label: '通知页', desc: '未开启时跟随全局字号', search: 'notifications 通知' },
        { kind: 'region', key: 'modal', label: '弹窗 / 详情', desc: '默认保持原样 100%；开启后按下方倍率', search: 'modal 弹窗 详情 dialog' },
        { kind: 'range', key: 'lineHeight', label: '正文行高', desc: '只作用于推文正文', min: 1.3, max: 1.8, step: 0.05, fmt: 'lh', search: '行高 line height 间距' },
        { kind: 'switch', key: 'bold', label: '正文略加粗', desc: '推文正文使用更粗字重', search: '加粗 bold 字重 粗体' }
      ]
    },
    {
      id: 'width', icon: '↔', label: '宽度与布局',
      desc: '时间线宽度与页面布局精简。列宽为视觉 px，窗口过窄时自动收敛。',
      items: [
        { kind: 'range', key: 'colWidth', label: '时间线宽度', desc: '主列视觉宽度（600–1400px），窗口窄时自动收敛；快捷键 Alt+[ / Alt+]', min: 600, max: 1400, step: 10, fmt: 'px', search: '宽度 列宽 width column 时间线' },
        { kind: 'chips', key: 'colWidth', label: '快捷档位', desc: '', options: [{ v: 600, label: '原版 600' }, { v: 750, label: '舒适 750' }, { v: 900, label: '宽屏 900' }, { v: 1100, label: '广角 1100' }, { v: 1300, label: '超宽 1300' }], search: '宽度 快捷 预设 档位 preset chip 600 750 900 1100 1300' },
        { kind: 'diag', key: 'colWidth', label: '列宽诊断', desc: '主列实际宽度与限制来源（拖动滑块时实时刷新）', search: '诊断 diag 列宽 宽度 限制 祖先 排查' },
        { kind: 'switch', key: 'hideTopBar', label: '取消顶栏吸顶', desc: '只取消吸顶（保留导航与返回键），不隐藏顶栏', search: '顶栏 topbar 吸顶 header 头部' },
        { kind: 'switch', key: 'noTimelineBorder', label: '去时间线边框', search: '边框 border 分隔线 线条' }
      ]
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
        { kind: 'switch', key: 'copyButtons', label: '操作栏复制按钮', desc: '在推文操作栏加一个图标按钮：单击复制纯净链接（去 ?s=&t=），Shift+单击复制 Markdown 引用', search: '复制 copy 链接 分享 markdown 引用 clipboard 按钮' },
        { kind: 'switch', key: 'screenshotButton', label: '推文截图一键分享', desc: '操作栏加截图按钮：单击复制高清 PNG 到剪贴板，Shift+单击直接保存 PNG', search: '截图 分享 screenshot card png 卡片 图片' },
        { kind: 'seg', key: 'mediaScheme', label: '多图方案', desc: '方案 1 九宫格铺满；方案 2 首图大图；方案 3 紧凑封面（1px 小缝隙 + 16:9 横向比例，均 cover 无黑边）', search: '方案 布局 scheme contain cover 裁切 大图 缩略图', options: [{ v: 'grid', label: '九宫格' }, { v: 'feature', label: '大图优先' }, { v: 'compact', label: '紧凑封面' }] },
        { kind: 'text', key: 'filenamePrefix', label: '文件名前缀', placeholder: '可留空（默认无前缀）', desc: '命名：前缀_用户名_推文ID_序号.扩展名', search: '前缀 prefix 文件名 filename 命名' },
        { kind: 'note', label: '说明', text: '超过 9 张先铺满 9 格，点第 9 格「+N」展开；点图仍走 X 原生大图。流式视频（blob:/MSE）改从 GraphQL 直链下载，仅有 m3u8 时给直链+复制。无法识别的结构保持原样（自动降级）。', search: '媒体 布局 media layout 图片 视频 说明' }
      ]
    },
    {
      id: 'advanced', icon: '⋯', label: '高级',
      desc: '自定义样式与批量操作。批量操作会二次确认。',
      items: [
        { kind: 'switch', key: 'paused', label: '暂停脚本', desc: '临时移除全部注入效果（样式 / 列宽 / 九宫格 / 下载按钮），保留已保存的设置；也可用脚本菜单「暂停 / 恢复脚本」', search: '暂停 pause 恢复 resume 关闭 停用 disabled' },
        { kind: 'switch', key: 'inlineVideo', label: '视频内嵌播放', desc: '实验项，失败自动降级', search: '视频 video 内嵌 inline 实验' },
        { kind: 'switch', key: 'defaultFollowing', label: '默认停在 Following', desc: '实验项，失败自动降级', search: 'following 正在关注 默认 实验' },
        { kind: 'css', key: 'customCss', label: '自定义 CSS', desc: '追加在脚本样式之后，留空即禁用', placeholder: '例如：.r-1habvwh { color: red; }', search: '自定义 css custom 样式 兜底' },
        { kind: 'button', action: 'resetAll', label: '恢复全部默认', desc: '重置所有分类，并恢复按钮位置', danger: true, search: '重置 恢复 全部 reset 默认' },
        { kind: 'button', action: 'resetGear', label: '恢复按钮位置', desc: '把胶囊按钮移回默认右下角', search: '按钮 位置 胶囊 gear position 复位' },
        { kind: 'button', action: 'hideGear', label: '隐藏胶囊按钮', desc: '隐藏后可从脚本菜单「显示/隐藏设置按钮」恢复', search: '隐藏 按钮 hide capsule 收起' }
      ]
    }
  ];

  // 可绑定设置项的扁平表（不含子节 / 说明 / 按钮）
  var FIELDS = [];
  var CHIP_FIELDS = [];
  CATS.forEach(function (cat) {
    cat.items.forEach(function (it) {
      // 快捷档位 chips 不是独立设置项（与滑块同键），单独维护，不计入「改 N 项」
      if (it.kind === 'chips') { CHIP_FIELDS.push({ kind: 'chips', key: it.key, cat: cat.id }); return; }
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

  // 快捷档位 chips：点一下就设到预设值（宽度 / 字号）
  function rowChips(it) {
    var btns = (it.options || []).map(function (o) {
      return '<button type="button" class="xui-chip" data-val="' + esc(o.v) + '">' + esc(o.label) + '</button>';
    }).join('');
    return '<div class="xui-row xui-row-block" data-kind="chips"' + rowAttrs(it) + '>' +
      '<div class="xui-blockhead">' + labelHtml(it) + '</div>' +
      '<div class="xui-chips">' + btns + '</div></div>';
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
      if (it.kind === 'chips') return rowChips(it);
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

  // 胶囊齿轮图标（内联 SVG，不再用 ⚙ 字符：各平台字形差异大且不受字号倍率控制）
  var GEAR_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
    '<path fill="currentColor" d="M9.405 1.05c-.413-1.4-2.397-1.4-2.81 0l-.1.34a1.464 1.464 0 0 1-2.105.872l-.31-.17c-1.283-.698-2.686.705-1.987 1.987l.169.311c.446.82.023 1.841-.872 2.105l-.34.1c-1.4.413-1.4 2.397 0 2.81l.34.1a1.464 1.464 0 0 1 .872 2.105l-.17.31c-.698 1.283.705 2.686 1.987 1.987l.311-.169a1.464 1.464 0 0 1 2.105.872l.1.34c.413 1.4 2.397 1.4 2.81 0l.1-.34a1.464 1.464 0 0 1 2.105-.872l.31.17c1.283.698 2.686-.705 1.987-1.987l-.169-.311a1.464 1.464 0 0 1 .872-2.105l.34-.1c1.4-.413 1.4-2.397 0-2.81l-.34-.1a1.464 1.464 0 0 1-.872-2.105l.17-.31c.698-1.283-.705-2.686-1.987-1.987l-.311.169a1.464 1.464 0 0 1-2.105-.872l-.1-.34zM8 10.93a2.929 2.929 0 1 1 0-5.86 2.929 2.929 0 0 1 0 5.858z"/></svg>';

  function buildUi() {
    var container = document.createElement('div');
    container.className = 'xui-root';
    container.setAttribute('data-theme', 'light');
    container.innerHTML =
      '<style>' + UI_CSS + '</style>' +
      '<button class="xui-capsule" type="button" title="X 界面设置（可拖动）" aria-label="X 界面设置">' +
        '<span class="xui-capicon">' + GEAR_ICON + '</span><span>设置</span></button>' +
      '<section class="xui-panel" role="dialog" aria-label="X 界面设置" hidden>' +
        '<header class="xui-phead">' +
          '<div class="xui-title">X 界面优化<small>v' + VERSION + '</small></div>' +
          '<div class="xui-searchwrap"><input type="search" class="xui-search" placeholder="搜索设置项"></div>' +
          '<button class="xui-close" type="button" title="关闭" aria-label="关闭">\u00d7</button>' +
        '</header>' +
        '<nav class="xui-nav">' + navHtml() + '</nav>' +
        '<div class="xui-content">' +
          '<div class="xui-empty" hidden>没有匹配的设置项' +
            '<button class="xui-btn xui-empty-clear" type="button">清除搜索</button></div>' +
          CATS.map(catHtml).join('') + '</div>' +
        '<footer class="xui-pfoot">' +
          '<button class="xui-btn xui-reset-cat" type="button">恢复默认（当前分类）</button>' +
          '<div class="xui-footright">' +
            '<span class="xui-keys">Alt+, 面板 · Alt+[ ] 列宽 · Alt+↑↓ 字号</span>' +
            '<span class="xui-saved">已自动保存 · 即时生效</span>' +
            '<button class="xui-btn xui-export" type="button">导出设置</button>' +
            '<button class="xui-btn xui-import" type="button">导入设置</button>' +
            '<input type="file" class="xui-file" accept="application/json,.json" hidden>' +
          '</div>' +
        '</footer>' +
      '</section>';
    return container;
  }

  // 三态主题：light / dim（#15202b）/ lights（#000）。
  // 依次采样主列 → #react-root → body → html 的首个不透明背景色。
  function parseOpaqueBg(raw) {
    var m = String(raw || '').match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    var p = m[1].split(',').map(function (x) { return parseFloat(x); });
    if (p.length < 3 || !isFinite(p[0]) || !isFinite(p[1]) || !isFinite(p[2])) return null;
    var a = p.length >= 4 ? p[3] : 1;
    if (!(a > 0.05)) return null;
    return { lum: 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2] };
  }

  function detectTheme() {
    var probes = ['[data-testid="primaryColumn"]', '#react-root', 'body', 'html'];
    var c = null;
    for (var i = 0; i < probes.length && !c; i++) {
      try {
        var node = document.querySelector(probes[i]);
        if (!node) continue;
        c = parseOpaqueBg(window.getComputedStyle(node).backgroundColor);
      } catch (e) { /* ignore */ }
    }
    if (!c) {
      var darkPref = false;
      try { darkPref = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); } catch (e) { darkPref = false; }
      return darkPref ? 'dim' : 'light';
    }
    if (c.lum < 12) return 'lights';
    if (c.lum < 128) return 'dim';
    return 'light';
  }

  // v0.2.9：主题缓存去重（仅在初始化、路由切换、matchMedia 变化、面板打开时运行；
  // data-theme 值相同时不重复 setAttribute，避免无谓的样式重算）。
  var lastTheme = null;
  function refreshTheme() {
    try {
      if (!wrap) return;
      var t = detectTheme();
      if (lastTheme === t && wrap.getAttribute('data-theme') === t) return;
      lastTheme = t;
      if (wrap.getAttribute('data-theme') !== t) wrap.setAttribute('data-theme', t);
    } catch (e) { /* ignore */ }
  }

  function toast(msg) {
    try {
      if (!wrap) return;
      var t = document.createElement('div');
      t.className = 'xui-toast';
      t.setAttribute('role', 'status');
      t.textContent = msg;
      wrap.appendChild(t);
      requestAnimationFrame(function () { t.classList.add('show'); });
      setTimeout(function () { t.classList.remove('show'); setTimeout(function () { t.remove(); }, 250); }, 2400);
    } catch (e) { /* ignore */ }
  }

  // HLS（m3u8）直链提示：给出可复制的直链 + 外部工具建议（无法经 GM_download 直接下 HLS）
  var hlsBox = null;
  function copyText(txt, okMsg) {
    var msg = okMsg || '已复制';
    var onOk = function () { toast(msg); };
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(txt).then(onOk).catch(function () { fallbackCopy(txt, msg); });
        return;
      }
    } catch (e) { /* ignore */ }
    fallbackCopy(txt, msg);
  }
  function fallbackCopy(txt, okMsg) {
    var msg = okMsg || '已复制';
    try {
      var i = document.createElement('textarea');
      i.value = txt; i.style.cssText = 'position:fixed;opacity:0;left:-9999px;';
      document.body.appendChild(i); i.select();
      document.execCommand('copy'); i.remove();
      toast(msg);
    } catch (e) { toast('复制失败，请手动选择文本'); }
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
          '<button class="xui-btn xui-hlscmd" type="button">复制 ffmpeg 命令</button>' +
          '<button class="xui-btn xui-hlsclose" type="button">关闭</button></div>';
        wrap.appendChild(hlsBox);
        hlsBox.querySelector('.xui-hlscopy').addEventListener('click', function () {
          try { copyText(hlsBox.querySelector('.xui-hlsurl').value, '已复制 m3u8 直链'); } catch (e) { /* ignore */ }
        });
        hlsBox.querySelector('.xui-hlscmd').addEventListener('click', function () {
          try {
            var u = hlsBox.querySelector('.xui-hlsurl').value;
            copyText('ffmpeg -i "' + u + '" -c copy output.mp4', '已复制 ffmpeg 命令');
          } catch (e) { /* ignore */ }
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
  var GEAR_MARGIN = 16;
  var suppressGearClick = false;
  var suppressGearTimer = 0;
  function gearSize() {
    var r = hostEl ? hostEl.getBoundingClientRect() : null;
    // 回退默认值也随字号倍率（胶囊尺寸 = 96 × 0.85–1.5，高 38）
    var u = Math.max(0.85, Math.min(1.5, settings.fontScale / 100));
    return { w: (r && r.width) || Math.round(96 * u), h: (r && r.height) || Math.round(38 * u) };
  }
  function gearBounds() {
    var s = gearSize();
    var vw = viewportW(), vh = viewportH();
    var right = Math.max(0, vw - s.w - GEAR_MARGIN);
    var bottom = Math.max(0, vh - s.h - GEAR_MARGIN);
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
    var move = function (left, top, bounds) {
      var b = bounds || gearBounds();
      left = Math.max(b.left, Math.min(b.right, left));
      top = Math.max(b.top, Math.min(b.bottom, top));
      hostEl.style.left = left + 'px'; hostEl.style.top = top + 'px';
      hostEl.style.right = 'auto'; hostEl.style.bottom = 'auto';
    };
    el.gear.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || e.isPrimary === false) return;
      var r = hostEl.getBoundingClientRect();
      // v0.3.0：pointerdown 缓存 gearBounds()，拖动过程不再反复量布局
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: r.left, top: r.top, moved: false, bounds: gearBounds() };
      suppressGearClick = false;
      try { el.gear.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    el.gear.addEventListener('pointermove', function (e) {
      if (!drag || drag.id !== e.pointerId) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved) { if (Math.sqrt(dx * dx + dy * dy) < 6) return; drag.moved = true; el.gear.setAttribute('data-dragging', 'true'); }
      move(drag.left + dx, drag.top + dy, drag.bounds);
      e.preventDefault();
    });
    var finish = function () {
      if (!drag) return;
      var moved = drag.moved; drag = null;
      el.gear.removeAttribute('data-dragging');
      if (moved) {
        suppressGearClick = true;
        // 300ms 超时自动复位，避免拖拽后下一次点击被黄掉
        if (suppressGearTimer) { try { clearTimeout(suppressGearTimer); } catch (e) { /* ignore */ } }
        suppressGearTimer = setTimeout(function () { suppressGearClick = false; suppressGearTimer = 0; }, 300);
        saveGearPosFromDom();
        positionPanel();
      }
    };
    el.gear.addEventListener('pointerup', function (e) { if (drag && e.pointerId === drag.id) finish(); });
    el.gear.addEventListener('pointercancel', function () { drag = null; el.gear.removeAttribute('data-dragging'); suppressGearClick = false; });
    el.gear.addEventListener('lostpointercapture', function (e) { if (drag && e.pointerId === drag.id) finish(); });
  }

  function ensureHost() {
    if (hostEl && hostEl.isConnected && el.panel) return;
    if (!document.body) return;
    hostEl = document.getElementById('xui-host');
    if (hostEl && !shadow) { try { shadow = hostEl.shadowRoot; } catch (e) { shadow = null; } }
    if (!hostEl) {
      hostEl = document.createElement('div');
      hostEl.id = 'xui-host';
      hostEl.style.cssText = 'all:initial;position:fixed;right:20px;bottom:20px;z-index:2147483647;';
      shadow = hostEl.attachShadow({ mode: 'open' });
      wrap = buildUi();
      shadow.appendChild(wrap);
      document.body.appendChild(hostEl);
      lastTheme = null;
      mountUi();
    } else if (!el.panel) {
      // 已存在宿主但面板未挂载（例如热重载/其它副本先前注入的 #xui-host）：补挂 UI
      if (!wrap && shadow) wrap = shadow.querySelector('.xui-root');
      if (wrap) mountUi();
    }
    refreshTheme();
  }

  function rectsOverlap(a, b) {
    return !!(a && b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom);
  }

  // 面板固定在视口内、贴着胶囊展开；若与胶囊重叠则尝试移到左侧或上方；胶囊隐藏时落到右下角。
  function positionPanel() {
    try {
      if (!el.panel || el.panel.hidden) return;
      var vw = viewportW(), vh = viewportH(), m = 8, gap = 10;
      var pw = el.panel.offsetWidth || 520;
      var ph = el.panel.offsetHeight || Math.min(vh * 0.8, 760);
      var r = (el.gear && !el.gear.hidden) ? hostEl.getBoundingClientRect() : null;
      var clampL = function (v) { return Math.max(m, Math.min(v, vw - pw - m)); };
      var clampT = function (v) { return Math.max(m, Math.min(v, vh - ph - m)); };
      var cands = [];
      if (r && r.width) {
        cands.push({ left: clampL(r.right - pw), top: clampT(r.top - ph - gap) }); // 胶囊上方
        cands.push({ left: clampL(r.left - pw - gap), top: clampT(r.top - ph - gap) }); // 左侧
        cands.push({ left: clampL(r.right - pw), top: clampT(r.bottom + gap) }); // 下方
      } else {
        cands.push({ left: clampL(vw - pw - 16), top: clampT(vh - ph - 16) });
      }
      var pick = cands[0];
      for (var i = 0; i < cands.length; i++) {
        var c = cands[i];
        var box = { left: c.left, top: c.top, right: c.left + pw, bottom: c.top + ph };
        if (!r || !r.width || !rectsOverlap(box, r)) { pick = c; break; }
      }
      el.panel.style.left = Math.round(pick.left) + 'px';
      el.panel.style.top = Math.round(pick.top) + 'px';
    } catch (e) { /* ignore */ }
  }

  function isFocused(node) {
    try {
      if (shadow && shadow.activeElement === node) return true;
      return wrap && wrap.activeElement === node;
    } catch (e) { return false; }
  }

  function rowFor(f) {
    if (f.kind === 'region') return wrap.querySelector('.xui-row[data-kind="region"][data-region="' + f.key + '"]');
    if (f.kind === 'chips') return wrap.querySelector('.xui-row[data-kind="chips"][data-key="' + f.key + '"]');
    if (f.kind) return wrap.querySelector('.xui-row[data-kind="' + f.kind + '"][data-key="' + f.key + '"]');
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
        if (f.key === 'paused') { setPaused(!!cb.checked); return; }
        settings[f.key] = !!cb.checked;
        persistApply();
      });
    } else if (f.kind === 'range') {
      var rng = row.querySelector('input[type="range"]');
      // 拖动（input）只做轻量预览；松手（change）才跑完整重应用
      rng.addEventListener('input', function () {
        settings[f.key] = uiNum(rng.value, f.min, f.max, DEFAULTS[f.key], f.step);
        previewApply();
      });
      rng.addEventListener('change', function () {
        settings[f.key] = uiNum(rng.value, f.min, f.max, DEFAULTS[f.key], f.step);
        persistApply();
      });
    } else if (f.kind === 'chips') {
      Array.prototype.forEach.call(row.querySelectorAll('.xui-chip'), function (btn) {
        btn.addEventListener('click', function () {
          var v = parseFloat(btn.getAttribute('data-val'));
          if (!isFinite(v)) return;
          settings[f.key] = uiNum(v, f.min == null ? 0 : f.min, f.max == null ? 1e9 : f.max, DEFAULTS[f.key], f.step);
          persistApply();
        });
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
    var base = key === 'modal' ? 100 : settings.fontScale;
    ov.addEventListener('change', function () {
      if (ov.checked) {
        settings.overrides[key] = uiNum(settings.overrides[key] != null ? settings.overrides[key] : base, 85, 150, base, 5);
      } else {
        settings.overrides[key] = null;
      }
      persistApply();
    });
    rng.addEventListener('input', function () {
      settings.overrides[key] = uiNum(rng.value, 85, 150, base, 5);
      previewApply();
    });
    rng.addEventListener('change', function () {
      settings.overrides[key] = uiNum(rng.value, 85, 150, base, 5);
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
    if (settings.lastCat !== id) { settings.lastCat = id; save(); }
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
        rng.value = v != null ? v : (f.key === 'modal' ? 100 : settings.fontScale);
        out.textContent = v != null ? Math.round(v) + '%' :
          (f.key === 'modal' ? '保持原样 100%' : '跟随全局 ' + Math.round(settings.fontScale) + '%');
      } else if (f.kind === 'seg') {
        var sel = '.xui-segbtn';
        Array.prototype.forEach.call(row.querySelectorAll(sel), function (btn) {
          btn.setAttribute('data-active', String(settings[f.key]) === btn.getAttribute('data-val') ? 'true' : 'false');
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
    // 快捷档位 chips 的选中态（不参与「改 N 项」计数）
    CHIP_FIELDS.forEach(function (f) {
      var row = rowFor(f);
      if (!row) return;
      Array.prototype.forEach.call(row.querySelectorAll('.xui-chip'), function (btn) {
        btn.setAttribute('data-active', String(settings[f.key]) === btn.getAttribute('data-val') ? 'true' : 'false');
      });
    });
    updateBadges(currentBadgeMode());
  }

  function filterSettings() {
    if (!el.cats || !wrap) return;
    var q = String((el.search && el.search.value) || '').trim().toLowerCase();
    var tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    var searching = tokens.length > 0;
    var totalHits = 0;
    CATS.forEach(function (cat) {
      var sec = el.cats[cat.id];
      if (!sec) return;
      var hits = 0;
      var rows = sec.querySelectorAll('.xui-row[data-search], .xui-note[data-search]');
      Array.prototype.forEach.call(rows, function (row) {
        var hay = String(row.getAttribute('data-search') || '').toLowerCase();
        var hit = !searching || tokens.every(function (tk) { return hay.indexOf(tk) >= 0; });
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
      totalHits += hits;
      if (searching) sec.hidden = hits === 0;
      else sec.hidden = cat.id !== el.activeCat;
    });
    // 搜索无匹配：显示空状态 +「清除搜索」
    if (el.empty) el.empty.hidden = !(searching && totalHits === 0);
    updateBadges(searching ? 'search' : 'changed');
  }

  function persistApply() {
    save();
    if (settings.paused) { try { teardownPaused(); } catch (e) { /* ignore */ } }
    else apply();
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
    // 保留当前面板展开态（否则一重置就被关掉，用户还得重点一次）
    settings.panelOpen = !!(el.panel && !el.panel.hidden);
    save();
    toast('已恢复全部默认设置');
  }

  // 去噪一键预设：清爽模式 / 极简模式
  function applyPreset(name) {
    if (name === 'presetClean') {
      settings.hidePromoted = true;
      settings.blockAdVideoLinks = false;
      settings.hideAdVideoPosts = false;
      settings.hideTrends = true;
      settings.hideWhoToFollow = true;
      settings.hideViewCount = true;
      settings.hideGrokCallsMoney = true;
      settings.hideSearchBar = false;
      settings.hideTopBar = false;
      settings.noTimelineBorder = false;
      toast('已应用「清爽模式」');
    } else if (name === 'presetMinimal') {
      settings.hidePromoted = true;
      settings.blockAdVideoLinks = true;
      settings.hideAdVideoPosts = true;
      settings.hideTrends = true;
      settings.hideWhoToFollow = true;
      settings.hideViewCount = true;
      settings.hideGrokCallsMoney = true;
      settings.hideSearchBar = true;
      settings.hideTopBar = true;
      settings.noTimelineBorder = true;
      toast('已应用「极简模式」');
    } else return;
    save(); apply(); syncUi(); filterSettings(); scanDynamic();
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
        save();
        if (settings.paused) {
          try { teardownPaused(); } catch (e) { /* ignore */ }
        } else {
          apply(); ensureStyle(); scanDynamic();
        }
        syncUi(); filterSettings();
        applyFloatingPosition(); applyGearVisibility(); positionPanel();
        toast('已导入设置');
      } catch (e) { toast('导入失败：JSON 解析错误'); }
      el.file.value = '';
    };
    reader.readAsText(f);
  }

  function mountUi() {
    if (el.mounted) return; // 防重复绑监听（ensureHost 补挂时可能重复调用）
    el.gear = wrap.querySelector('.xui-capsule');
    el.panel = wrap.querySelector('.xui-panel');
    el.close = wrap.querySelector('.xui-close');
    el.search = wrap.querySelector('.xui-search');
    el.empty = wrap.querySelector('.xui-empty');
    el.emptyClear = wrap.querySelector('.xui-empty-clear');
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
    CHIP_FIELDS.forEach(wireField);
    REGIONS.forEach(function (r) { wireRegion(r.key); });

    Array.prototype.forEach.call(wrap.querySelectorAll('[data-action]'), function (btn) {
      btn.addEventListener('click', function () {
        var a = btn.getAttribute('data-action');
        if (a === 'resetAll') resetAll();
        else if (a === 'presetClean' || a === 'presetMinimal') applyPreset(a);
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
    if (el.emptyClear) el.emptyClear.addEventListener('click', function () {
      el.search.value = '';
      filterSettings();
      try { el.search.focus(); } catch (e) { /* ignore */ }
    });
    el.footReset.addEventListener('click', function () { resetCategory(el.activeCat); });
    el.exportBtn.addEventListener('click', exportJson);
    el.importBtn.addEventListener('click', function () { el.file.click(); });
    el.file.addEventListener('change', importJson);

    setupGearDrag();
    applyFloatingPosition();
    applyGearVisibility();
    setActiveCat(CAT_IDS.indexOf(settings.lastCat) >= 0 ? settings.lastCat : 'read');
    syncUi();
    filterSettings();
    el.mounted = true;
    if (settings.panelOpen) openSettingsPanel();
  }

  // ---------------------------------------------------------------------------
  // 快捷键：Alt+, 开关面板 / Alt+[ Alt+] 切换列宽档位 / Alt+↑ Alt+↓ 改字号
  // ---------------------------------------------------------------------------
  var COL_PRESETS = [600, 750, 900, 1100, 1300];

  function isEditable(node) {
    try {
      if (!node || !node.tagName) return false;
      var tag = String(node.tagName).toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
      if (node.isContentEditable) return true;
    } catch (e) { /* ignore */ }
    return false;
  }

  function cycleColPreset(dir) {
    var cur = settings.colWidth;
    var next = null;
    if (dir > 0) {
      for (var i = 0; i < COL_PRESETS.length; i++) {
        if (COL_PRESETS[i] > cur) { next = COL_PRESETS[i]; break; }
      }
    } else {
      for (var j = COL_PRESETS.length - 1; j >= 0; j--) {
        if (COL_PRESETS[j] < cur) { next = COL_PRESETS[j]; break; }
      }
    }
    if (next == null) return;
    settings.colWidth = next;
    persistApply();
    toast('时间线宽度 ' + next + 'px');
  }

  function onKeyDown(e) {
    if (!e) return;
    if (e.isComposing) return; // 中文/日文输入法组合中不抢键
    var t = (e.composedPath && e.composedPath()[0]) || e.target;
    if (e.key === 'Escape' && el.panel && !el.panel.hidden) {
      if (t === el.search) {
        if (el.search.value) { el.search.value = ''; filterSettings(); }
        e.preventDefault(); e.stopPropagation();
        return;
      }
      closeSettingsPanel();
      return;
    }
    if (isEditable(t)) return; // 在输入框/文本域里打字不触发快捷键（兼容 Shadow DOM）
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.code === 'Comma' || e.key === ',') {
      if (el.panel && !el.panel.hidden) closeSettingsPanel(); else openSettingsPanel();
      e.preventDefault(); e.stopPropagation();
      return;
    }
    if (e.key === '[' || e.code === 'BracketLeft') {
      cycleColPreset(-1);
      e.preventDefault(); e.stopPropagation();
      return;
    }
    if (e.key === ']' || e.code === 'BracketRight') {
      cycleColPreset(1);
      e.preventDefault(); e.stopPropagation();
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      var next = settings.fontScale + (e.key === 'ArrowUp' ? 5 : -5);
      var clamped = clampNum(next, 85, 150, settings.fontScale);
      if (clamped !== settings.fontScale) { settings.fontScale = clamped; persistApply(); }
      e.preventDefault(); e.stopPropagation();
    }
  }

  // ---------------------------------------------------------------------------
  // SPA 兼容 + 增量 DOM 监听（v0.2.9：删除 250ms 全页重扫、定时器与路由期 DOM 清理）
  // ---------------------------------------------------------------------------
  var scanning = false;
  var domObserver = null;
  var domObservedTargets = [];
  var pendingAdded = [];
  var pendingAddedRaf = 0;
  var processingIncremental = false;
  var queueOverflowed = false;

  function tick() {
    if (document.hidden) return; // 后台标签页不做任何工作
    if (scanning) return;
    scanning = true;
    try {
      measureNavWidth();
      ensureStyle();
      ensureHost();
      apply();
      scanDynamic();
      setupDomObserver();
    } finally { scanning = false; }
  }

  // 判断是否脚本自身注入的节点（MutationObserver 增量队列直接跳过，避免自激循环）。
  function isOwnInjectedNode(node) {
    try {
      if (!node || node.nodeType !== 1) return false;
      if (node.id === 'xui-host' || node.id === 'xui-style') return true;
      if (node.matches && node.matches('.xui-act-tray, .xui-dl-btn, .xui-copy-btn, .xui-shot-btn, .xui-dl-all, .xui-mg-more, .xui-mg-extra, .xui-mg-other')) return true;
      if (node.closest && node.closest('#xui-host')) return true;
    } catch (e) { /* ignore */ }
    return false;
  }

  function scheduleIncrementalFlush() {
    if (pendingAddedRaf) return;
    var raf = (typeof window.requestAnimationFrame === 'function')
      ? function (fn) { return window.requestAnimationFrame(fn); }
      : function (fn) { return setTimeout(fn, 16); };
    pendingAddedRaf = raf(flushAddedNodes);
  }

  // 增量处理新增节点：只合并批量处理新增的 article 与媒体节点，不再全页 querySelectorAll。
  function flushAddedNodes() {
    pendingAddedRaf = 0;
    if (processingIncremental) return;
    if (settings.paused) { pendingAdded = []; queueOverflowed = false; return; }
    var overflow = queueOverflowed;
    queueOverflowed = false;
    if (overflow) {
      // v0.3.0：队列溢出截断后直接跑一次全量补扫，避免漏掉中间节点
      pendingAdded = [];
      processingIncremental = true;
      try {
        try { markWideAncestors(); } catch (e) { /* ignore */ }
        try { scanDynamic(); } catch (e) { /* ignore */ }
      } finally { processingIncremental = false; }
      return;
    }
    var nodes = pendingAdded;
    pendingAdded = [];
    if (!nodes.length) return;
    processingIncremental = true;
    try {
      var arts = [], boxes = [], sawPrimary = false, sawBanner = false, sawTablist = false;
      function addUnique(arr, item) { if (item && arr.indexOf(item) < 0) arr.push(item); }
      nodes.forEach(function (n) {
        try {
          if (!n || n.nodeType !== 1 || !n.isConnected) return;
          if (isOwnInjectedNode(n)) return;
          if (!sawPrimary && ((n.matches && n.matches('[data-testid="primaryColumn"]')) ||
              (n.querySelector && n.querySelector('[data-testid="primaryColumn"]')))) {
            sawPrimary = true;
          }
          if (!sawBanner && ((n.matches && n.matches('header[role="banner"]')) ||
              (n.querySelector && n.querySelector('header[role="banner"]')))) {
            sawBanner = true;
          }
          if (!sawTablist && ((n.matches && n.matches('[role="tablist"]')) ||
              (n.querySelector && n.querySelector('[role="tablist"]')))) {
            sawTablist = true;
          }
          // v0.3.0：新增节点位于既有 article 内部（React 重渲染操作栏/媒体）时也归入 arts
          try {
            var parentArt = n.closest && n.closest('article[data-testid="tweet"]');
            if (parentArt) addUnique(arts, parentArt);
          } catch (e) { /* ignore */ }
          if (n.matches && n.matches('article[data-testid="tweet"]')) addUnique(arts, n);
          if (n.matches && n.matches(MEDIA_SEL)) addUnique(boxes, n);
          if (n.querySelectorAll) {
            Array.prototype.forEach.call(n.querySelectorAll('article[data-testid="tweet"]'), function (a) { addUnique(arts, a); });
            Array.prototype.forEach.call(n.querySelectorAll(MEDIA_SEL), function (b) { addUnique(boxes, b); });
          }
        } catch (e) { /* ignore */ }
      });
      if (sawPrimary) { try { markWideAncestors(); } catch (e) { /* ignore */ } }
      if (sawBanner) { try { measureNavWidth(); apply(); } catch (e) { /* ignore */ } }
      if (sawTablist) { try { maybeDefaultFollowing(); } catch (e) { /* ignore */ } }
      boxes.forEach(function (b) {
        try {
          var a = b.closest && b.closest('article');
          if (a) addUnique(arts, a);
        } catch (e) { /* ignore */ }
      });
      if (!arts.length && !boxes.length) return;

      // 推广打标（仅新增推文 / 变动推文）
      if (settings.hidePromoted || settings.hideAdVideoPosts || settings.blockAdVideoLinks) {
        arts.forEach(function (art) {
          try {
            var promo = isPromoted(art);
            if (promo) art.setAttribute('data-xui-promoted', '1'); else art.removeAttribute('data-xui-promoted');
            if (promo && hasVideo(art)) art.setAttribute('data-xui-has-video', '1'); else art.removeAttribute('data-xui-has-video');
          } catch (e) { /* ignore */ }
        });
      }
      // 媒体下载按钮：只处理新增媒体 / 新增推文内的媒体
      if (settings.downloadButtons) {
        boxes.forEach(addDownloadButtonToBox);
        arts.forEach(function (art) {
          try {
            Array.prototype.forEach.call(art.querySelectorAll(MEDIA_SEL), addDownloadButtonToBox);
          } catch (e) { /* ignore */ }
        });
      }
      // 操作栏按钮（复制 / 截图 / 全部下载）
      arts.forEach(syncActionButtonForArticle);
      // 多图九宫格（幂等签名缓存）
      if (settings.mediaGrid) {
        var scheme = settings.mediaScheme || 'grid';
        arts.forEach(function (art) { applyMediaGridForArticle(art, scheme); });
      }
    } finally { processingIncremental = false; }
  }

  // 增量 DOM 观察：同时观察 #react-root 与 #layers（main 被替换也不会失效），
  // childList + subtree；回调只把新增节点入队，rAF 批量处理。
  function handleDomMutations(mutations) {
    if (processingIncremental || settings.paused) return;
    var addedAny = false;
    for (var i = 0; i < mutations.length; i++) {
      var m = mutations[i];
      if (!m.addedNodes || !m.addedNodes.length) continue;
      for (var j = 0; j < m.addedNodes.length; j++) {
        var nd = m.addedNodes[j];
        if (!nd || nd.nodeType !== 1) continue;
        if (isOwnInjectedNode(nd)) continue;
        pendingAdded.push(nd);
        addedAny = true;
      }
    }
    if (pendingAdded.length > 200) {
      pendingAdded = pendingAdded.slice(-200);
      queueOverflowed = true;
    }
    if (addedAny) scheduleIncrementalFlush();
  }

  function setupDomObserver() {
    try {
      if (typeof MutationObserver === 'undefined') return;
      var desired = [];
      var rr = document.getElementById('react-root');
      var ly = document.getElementById('layers');
      var main = document.querySelector('main[role="main"]');
      if (rr) desired.push(rr); else if (main) desired.push(main);
      if (ly) desired.push(ly); else { try { if (document.body) desired.push(document.body); } catch (e) { /* ignore */ } }
      if (!desired.length) return;
      var same = domObserver && desired.length === domObservedTargets.length &&
        desired.every(function (t, i) { return t === domObservedTargets[i]; });
      if (same) return;
      if (!domObserver) {
        domObserver = new MutationObserver(handleDomMutations);
      } else {
        // disconnect 前先 takeRecords，避免丢掉挂起期间的变更
        try { var recs = domObserver.takeRecords(); if (recs && recs.length) handleDomMutations(recs); } catch (e) { /* ignore */ }
        try { domObserver.disconnect(); } catch (e) { /* ignore */ }
      }
      domObservedTargets = desired;
      desired.forEach(function (target) {
        try { domObserver.observe(target, { childList: true, subtree: true }); } catch (e) { /* ignore */ }
      });
    } catch (e) { /* ignore */ }
  }

  // 记录上次 pathname：同一路径的 replaceState（X 频繁做）不再触发路由处理
  var lastPathname = '';
  function currentPathname() {
    try { return String((typeof location !== 'undefined' && location.pathname) || ''); } catch (e) { return ''; }
  }

  // v0.2.9：history 包装异步化——pushState/replaceState 内用 queueMicrotask
  // （回退 setTimeout 0）检查 pathname 变化后再派发，绝不在 X 自己的调用栈里同步碰 DOM。
  function patchHistory() {
    var target = null;
    try { target = (typeof unsafeWindow !== 'undefined' && unsafeWindow && unsafeWindow.history) || null; } catch (e) { target = null; }
    if (!target) { try { target = window.history; } catch (e) { target = null; } }
    if (!target) return;
    lastPathname = currentPathname();
    ['pushState', 'replaceState'].forEach(function (fn) {
      var orig = target[fn];
      if (typeof orig !== 'function' || orig.__xuiPatched) return;
      var patched = function () {
        var r = orig.apply(this, arguments);
        try {
          var schedule = (typeof queueMicrotask === 'function')
            ? function (cb) { queueMicrotask(cb); }
            : function (cb) { setTimeout(cb, 0); };
          schedule(function () {
            try {
              var p = currentPathname();
              if (p !== lastPathname) {
                lastPathname = p;
                window.dispatchEvent(new Event('xui:locationchange'));
              }
            } catch (e) { /* ignore */ }
          });
        } catch (e) { /* ignore */ }
        return r;
      };
      patched.__xuiPatched = true;
      try { target[fn] = patched; } catch (e) { /* ignore */ }
    });
  }

  // 显式清理注入物（仅 teardownPaused 或离线测试调用；路由切换不再调用，避免返回时间流拆 DOM 白屏）。
  function resetInjected() {
    try { clearMediaGrid(); } catch (e) { /* ignore */ }
    try { removeDownloadButtons(); } catch (e) { /* ignore */ }
    // 顺带关掉上一页残留的 HLS 直链框
    try { if (hlsBox) { hlsBox.remove(); hlsBox = null; } } catch (e) { /* ignore */ }
  }

  // v0.3.0：路由更新轻量异步——rAF 尾部合并（routePending + routeDirty，不丢弃新路径），
  // 零合成 resize、不拆注入物、不重置 didDefaultFollowing；rAF 内补扫动态内容。
  var routePending = 0;
  var routeDirty = false;
  function onRoute() {
    try {
      var raf = (typeof window.requestAnimationFrame === 'function')
        ? function (fn) { return window.requestAnimationFrame(fn); }
        : function (fn) { return setTimeout(fn, 0); };
      if (routePending) { routeDirty = true; return; }
      routePending = raf(function () {
        routePending = 0;
        try {
          if (hlsBox) { hlsBox.remove(); hlsBox = null; }
          lastPathname = currentPathname();
          measureNavWidth();
          apply();
          refreshTheme();
          setupDomObserver();
          scanDynamic();
          maybeDefaultFollowing();
          if (el.panel && !el.panel.hidden) updateColDiag();
        } catch (e) { /* ignore */ }
        if (routeDirty) { routeDirty = false; onRoute(); }
      });
    } catch (e) { /* ignore */ }
  }

  function start() {
    measureNavWidth();
    ensureStyle();
    apply();
    try { installNetHooks(); } catch (e) { /* ignore */ }

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('click', onDocumentClickCapture, true);
    var resizeTimer = 0;
    window.addEventListener('resize', function () {
      try { applyFloatingPosition(); positionPanel(); } catch (e) { /* ignore */ }
      // 窗口 resize 150ms 去抖后重测导航宽度并收敛列宽（滚动期间不测量）
      try {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(function () {
          resizeTimer = 0;
          try { measureNavWidth(); apply(); } catch (e) { /* ignore */ }
        }, 150);
      } catch (e) { /* ignore */ }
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
        GM_registerMenuCommand('暂停 / 恢复脚本', function () { setPaused(!settings.paused); });
      }
    } catch (e) { /* ignore */ }

    window.addEventListener('popstate', onRoute);
    window.addEventListener('hashchange', onRoute);
    window.addEventListener('xui:locationchange', onRoute);
    try { patchHistory(); } catch (e) { /* ignore */ }

    // 保存兜底：拖动滑块后直接关页面也能落库
    try { window.addEventListener('beforeunload', flushSave); } catch (e) { /* ignore */ }

    // 系统配色变化时刷新面板三态主题
    try {
      if (window.matchMedia) {
        var mql = window.matchMedia('(prefers-color-scheme: dark)');
        var onSchemeChange = function () { refreshTheme(); };
        if (mql && typeof mql.addEventListener === 'function') mql.addEventListener('change', onSchemeChange);
        else if (mql && typeof mql.addListener === 'function') mql.addListener(onSchemeChange);
      }
    } catch (e) { /* ignore */ }

    try { setupDomObserver(); } catch (e) { /* ignore */ }
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', function () { tick(); }, { once: true });
    }

    // 后台标签页不做工作；回到前台不跑全量 scanDynamic（增量观察器已负责新节点）
    try {
      document.addEventListener('visibilitychange', function () {
        if (!document.hidden) {
          try { if (hlsBox && !hlsBox.isConnected) hlsBox = null; } catch (e) { /* ignore */ }
          // 后台冷启动回来时宿主不在或队列曾溢出，补跑一次 tick
          if (!hostEl || !hostEl.isConnected || queueOverflowed) { try { tick(); } catch (e) { /* ignore */ } }
        }
      });
    } catch (e) { /* ignore */ }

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
      measureNavWidth: measureNavWidth,
      apply: apply,
      refreshTheme: refreshTheme,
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
      getRouteTimerCount: function () { return routePending ? 1 : 0; },
      // v0.2.8 暂停/预览/媒体过滤/复制/主题（供离线测试验证）
      previewApply: previewApply,
      persistApply: persistApply,
      setPaused: setPaused,
      teardownPaused: teardownPaused,
      ownMediaBoxes: ownMediaBoxes,
      ownPhotos: ownPhotos,
      actionGroup: actionGroup,
      cleanUrl: cleanUrl,
      tweetLink: tweetLink,
      tweetQuote: tweetQuote,
      copyText: copyText,
      detectTheme: detectTheme,
      mediaNumFromUrl: mediaNumFromUrl,
      cycleColPreset: cycleColPreset,
      isEditable: isEditable,
      COL_PRESETS: COL_PRESETS.slice(),
      getSettings: function () { return JSON.parse(JSON.stringify(settings)); },
      tweetMeta: tweetMeta,
      extractMedia: extractMedia,
      isPromoted: isPromoted,
      textWithEmoji: textWithEmoji,
      showHlsInfo: showHlsInfo,
      // v0.2.8 推文截图卡片渲染与一键分享（供离线/无头测试只读调用）
      extractTweetCardData: extractTweetCardData,
      wrapCardLines: wrapCardLines,
      renderTweetCardCanvas: renderTweetCardCanvas,
      shareTweetScreenshot: shareTweetScreenshot,
      tick: tick,
      scanNow: function () { try { scanDynamic(); } catch (e) { /* ignore */ } }
    });
  } catch (e) { /* ignore */ }

  try { start(); } catch (e) { /* ignore */ }
})();
