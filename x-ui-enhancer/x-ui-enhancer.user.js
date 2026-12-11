// ==UserScript==
// @name         X UI Enhancer · 放大字号 + 时间线 + 去噪 + 媒体下载
// @namespace    zoodle-scripts/x-ui-enhancer
// @version      0.2.1
// @description  放大 X/Twitter 字号、加宽时间线、行高与加粗、媒体自适应；三大去噪（推广/页面杂物/布局精简）；每条推文媒体下载。右下角齿轮设置浮层，5 组设置+搜索过滤，实时生效并持久化，支持导出/导入。
// @author       zoodle-scripts
// @match        https://x.com/*
// @match        https://twitter.com/*
// @run-at       document-start
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addStyle
// @grant        GM_download
// @grant        GM_registerMenuCommand
// @connect      pbs.twimg.com
// @connect      video.twimg.com
// @updateURL    https://raw.githubusercontent.com/BErrybearl/zoodle-scripts/main/x-ui-enhancer/x-ui-enhancer.user.js
// @downloadURL  https://raw.githubusercontent.com/BErrybearl/zoodle-scripts/main/x-ui-enhancer/x-ui-enhancer.user.js
// @noframes
// ==/UserScript==

/*
 * X UI Enhancer v0.2.1
 * 纯前端用户脚本：
 *  - 无外部依赖 / CDN；设置与逻辑均本地。
 *  - 不采集、不上报；除「下载按钮」在用户点击时向 X 的 CDN 请求该媒体文件本身外，无任何其它网络请求。
 *  - 不使用任何主动网络请求或动态代码执行 API。
 *  - 除用户主动开启的「隐藏」开关（仅 display:none）外不删除 DOM 节点。
 *  - 任一功能模块失效只降级该模块（try/catch 包裹），不影响其它功能。
 */
(function () {
  'use strict';

  const VERSION = '0.2.1';
  var STORE_KEY = 'xui-settings-v2';

  // ---------------------------------------------------------------------------
  // 默认设置（v0.1.0 的阅读/宽度项原样保留；新增去噪/下载/高级）
  // ---------------------------------------------------------------------------
  var DEFAULTS = {
    // ① 阅读
    fontScale: 115,      // 全局字号倍率 %，100–160
    lineHeight: 1.5,     // 正文行高 1.3–1.8
    bold: false,         // 正文略加粗
    overrides: {         // 分区块单独倍率；null = 跟随全局
      timeline: null,
      sidebar: null,
      notifications: null,
      modal: null
    },
    // ② 宽度
    colWidth: 900,       // 时间线主列宽（视觉 px），600–1200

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

    // ④ 下载
    downloadButtons: true,       // 默认显示下载按钮
    filenamePrefix: '',          // 文件名前缀（可选）

    // ⑤ 高级
    customCss: '',               // 自定义 CSS 兜底
    gearPos: null                // 设置按钮位置（归一化 {x,y}，null=默认右下角）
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
      return clampNum(v, 100, 160, null);
    }
    return {
      fontScale: clampNum(src.fontScale, 100, 160, DEFAULTS.fontScale),
      lineHeight: clampNum(src.lineHeight, 1.3, 1.8, DEFAULTS.lineHeight),
      bold: boolOf(src.bold, DEFAULTS.bold),
      overrides: {
        timeline: ovOne('timeline'),
        sidebar: ovOne('sidebar'),
        notifications: ovOne('notifications'),
        modal: ovOne('modal')
      },
      colWidth: clampNum(src.colWidth, 600, 1200, DEFAULTS.colWidth),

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
      filenamePrefix: typeof src.filenamePrefix === 'string' ? src.filenamePrefix : DEFAULTS.filenamePrefix,

      customCss: typeof src.customCss === 'string' ? src.customCss : DEFAULTS.customCss,
      gearPos: sanitizePos(src.gearPos)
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
    '  flex: 0 1 auto !important;',
    '}',
    '[data-testid="primaryColumn"] > div{ max-width: none !important; width: 100% !important; }',
    /* 解除外层容器对主列的 max-width 钳制：JS 给主列祖先链打 .xui-wide-host */
    '.xui-wide-host{ max-width: none !important; }',
    'main[role="main"]{ max-width: none !important; }',

    /* ===== 行高 / 加粗 ===== */
    '[data-testid="tweetText"]{ line-height: var(--xui-lh, 1.5) !important; }',
    'html.xui-bold [data-testid="tweetText"]{ font-weight: 500 !important; }',

    /* ===== 媒体自适应 ===== */
    '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"]{ max-width: 100% !important; }',
    '[data-testid="tweetPhoto"] img, [data-testid="tweetPhoto"] video,',
    '[data-testid="videoPlayer"] video, [data-testid="videoComponent"] video{',
    '  max-width: 100% !important; height: auto !important; object-fit: contain !important;',
    '}',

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

  // 给时间线主列的祖先链打 .xui-wide-host，解除父级/外层 section 的 max-width 钳制，
  // 让主列宽度真正生效（CSS `.xui-wide-host{max-width:none}`）。向上最多 8 层，止于 main[role=main]。
  function markWideAncestors() {
    try {
      var pc = document.querySelector('[data-testid="primaryColumn"]');
      if (!pc) return;
      var node = pc.parentElement, depth = 0;
      while (node && node !== document.body && node !== document.documentElement && depth < 8) {
        if (node.classList) node.classList.add('xui-wide-host');
        if (node.matches && node.matches('main[role="main"]')) break;
        node = node.parentElement; depth++;
      }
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

    var totalZoomForMain = gs * mainLocal;
    st.setProperty('--xui-col', String(computeColWidth(settings.colWidth, gs, mainLocal)));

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
      var smalls = article.querySelectorAll('span');
      for (var j = 0; j < smalls.length; j++) {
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
      var info = boxUrl(box);
      if (!info) { toast('无法解析该媒体地址（可能是流式视频）'); return; }
      var meta = tweetMeta(article);
      var boxes = mediaBoxes(article);
      var idx = boxes.indexOf(box) + 1;
      if (idx <= 0) idx = 1;
      triggerDownload(info.url, buildName(meta, idx, extFromUrl(info.url, info.kind)));
    } catch (e) { toast('下载失败：' + e); }
  }

  function downloadAll(article) {
    try {
      var media = extractMedia(article);
      if (!media.length) { toast('本条推文没有可下载媒体'); return; }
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
        if (!art) return;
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
        var btn = makeDlButton(function () { downloadAll(art); }, '全部下载', '下载本条推文全部媒体', 'xui-dl-all');
        if (group) group.appendChild(btn); else return;
      });
    } catch (e) { /* ignore */ }
  }

  function removeDownloadButtons() {
    try {
      document.querySelectorAll('.xui-dl-btn, .xui-dl-all').forEach(function (b) { b.remove(); });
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
    try { maybeDefaultFollowing(); } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------------------
  // 设置浮层 UI（独立 Shadow DOM）
  // ---------------------------------------------------------------------------
  var UI_CSS = [
    ':host{all:initial;}',
    '.xui-root{',
    '  --bg:#ffffff; --fg:#0f1419; --muted:#536471; --line:#e1e8ed; --field:#f7f9f9; --accent:#1d9bf0;',
    '  position:relative; font-family:-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,"Microsoft YaHei",sans-serif;',
    '  font-size:13px; line-height:1.5; color:var(--fg);',
    '}',
    '.xui-root[data-theme="dark"]{ --bg:#15202b; --fg:#e7e9ea; --muted:#8b98a5; --line:#38444d; --field:#1e2732; }',
    '.xui-gear{ width:52px; height:52px; min-width:52px; border-radius:50%; border:2px solid rgba(255,255,255,.92);',
    '  cursor:grab; touch-action:none; user-select:none; background:linear-gradient(180deg,#1d9bf0,#1a7fd0); color:#fff;',
    '  font-size:25px; line-height:1; display:flex; align-items:center; justify-content:center;',
    '  box-shadow:0 4px 16px rgba(29,155,240,.55), 0 1px 4px rgba(0,0,0,.35); }',
    '.xui-gear:hover{ filter:brightness(1.08); box-shadow:0 6px 20px rgba(29,155,240,.7); }',
    '.xui-gear[data-dragging="true"]{ cursor:grabbing; filter:brightness(1.12); }',
    '.xui-panel{ position:absolute; right:0; bottom:62px; width:328px; max-height:76vh; overflow:auto;',
    '  background:var(--bg); color:var(--fg); border:1px solid var(--line); border-radius:14px;',
    '  box-shadow:0 10px 34px rgba(0,0,0,.28); }',
    '.xui-panel[hidden]{ display:none; }',
    '.xui-phead{ display:flex; align-items:center; justify-content:space-between; padding:12px 14px;',
    '  border-bottom:1px solid var(--line); background:var(--bg); font-weight:700; font-size:14px; }',
    '.xui-phead small{ color:var(--muted); font-weight:400; }',
    '.xui-close{ border:none; background:transparent; color:var(--muted); font-size:18px; cursor:pointer; padding:2px 6px; border-radius:6px; }',
    '.xui-close:hover{ background:var(--field); color:var(--fg); }',
    '.xui-searchwrap{ position:sticky; top:0; z-index:2; padding:8px 14px; background:var(--bg); border-bottom:1px solid var(--line); }',
    '.xui-search{ width:100%; box-sizing:border-box; padding:7px 10px; border-radius:9px; border:1px solid var(--line);',
    '  background:var(--field); color:var(--fg); font-size:13px; outline:none; }',
    '.xui-body{ padding:4px 14px 12px; }',
    '.xui-group{ padding:12px 0; border-bottom:1px solid var(--line); }',
    '.xui-group:last-child{ border-bottom:none; }',
    '.xui-gtitle{ font-weight:700; font-size:12px; color:var(--muted); margin:2px 0 8px; }',
    '.xui-sub{ color:var(--muted); font-size:12px; margin:10px 0 6px; }',
    '.xui-item{ margin:8px 0; }',
    '.xui-row{ display:flex; align-items:center; gap:8px; }',
    '.xui-row label{ flex:0 0 84px; color:var(--fg); }',
    '.xui-row input[type="range"]{ flex:1 1 auto; min-width:0; accent-color:var(--accent); }',
    '.xui-row output{ flex:0 0 54px; text-align:right; color:var(--muted); font-variant-numeric:tabular-nums; }',
    '.xui-row button{ padding:6px 12px; border-radius:8px; border:1px solid var(--line); background:var(--field); color:var(--fg); cursor:pointer; font-size:12px; }',
    '.xui-row button:hover{ border-color:var(--accent); }',
    '.xui-region .xui-toggle{ flex:0 0 110px; margin:0; }',
    '.xui-toggle{ display:flex; align-items:center; gap:6px; padding:4px 0; color:var(--fg); cursor:pointer; }',
    '.xui-toggle input{ accent-color:var(--accent); }',
    '.xui-hint{ color:var(--muted); font-size:11px; margin-top:6px; }',
    '.xui-dl-prefix{ flex:1 1 auto; min-width:0; box-sizing:border-box; padding:7px 10px; border-radius:8px; border:1px solid var(--line); background:var(--field); color:var(--fg); font-size:13px; }',
    '.xui-custom-css{ width:100%; box-sizing:border-box; border:1px solid var(--line); border-radius:8px; background:var(--field);',
    '  color:var(--fg); font-family:ui-monospace,Consolas,monospace; font-size:12px; padding:8px; resize:vertical; }',
    '.xui-toast{ position:absolute; right:0; bottom:62px; transform:translateY(8px); background:var(--fg); color:var(--bg);',
    '  padding:8px 12px; border-radius:8px; font-size:12px; max-width:280px; box-shadow:0 6px 20px rgba(0,0,0,.3);',
    '  opacity:0; transition:opacity .2s, transform .2s; pointer-events:none; z-index:10; }',
    '.xui-toast.show{ opacity:1; transform:translateY(0); }'
  ].join('\n');

  function regionRow(key, label, search) {
    return '<div class="xui-item xui-row xui-region" data-region="' + key + '" data-search="' + label + ' ' + search + '">' +
      '<label class="xui-toggle"><input type="checkbox" class="xui-ov" data-region="' + key + '"> ' + label + '</label>' +
      '<input type="range" class="xui-ovrange" data-region="' + key + '" min="100" max="160" step="1" disabled>' +
      '<output class="xui-ovout" data-region="' + key + '">—</output>' +
      '</div>';
  }
  function itemSlider(cls, label, min, max, step, outCls, search) {
    return '<div class="xui-item xui-row" data-search="' + label + ' ' + (search || '') + '"><label>' + label + '</label>' +
      '<input type="range" class="' + cls + '" min="' + min + '" max="' + max + '" step="' + step + '">' +
      '<output class="' + outCls + '"></output></div>';
  }
  function itemToggle(cls, label, search) {
    return '<label class="xui-item xui-toggle" data-search="' + label + ' ' + (search || '') + '"><input type="checkbox" class="' + cls + '"> ' + label + '</label>';
  }

  var hostEl = null, shadow = null, wrap = null;
  var el = {};

  function buildUi() {
    var container = document.createElement('div');
    container.className = 'xui-root';
    container.setAttribute('data-theme', 'light');
    container.innerHTML =
      '<style>' + UI_CSS + '</style>' +
      '<button class="xui-gear" type="button" title="X 界面设置（可拖动）" aria-label="X 界面设置">\u2699</button>' +
      '<section class="xui-panel" hidden>' +
        '<header class="xui-phead"><span>X 界面优化 <small>v' + VERSION + '</small></span>' +
          '<button class="xui-close" type="button" title="关闭">\u00d7</button></header>' +
        '<div class="xui-searchwrap"><input type="search" class="xui-search" placeholder="搜索设置项…"></div>' +
        '<div class="xui-body">' +

          '<div class="xui-group" data-g="read">' +
            '<div class="xui-gtitle">① 阅读</div>' +
            itemSlider('xui-font', '全局字号', 100, 160, 1, 'xui-font-out', '字号 font size 倍率') +
            '<div class="xui-hint">整页字号倍率（100%–160%）。快捷键 Alt+\u2191 / Alt+\u2193 即时增减。</div>' +
            '<div class="xui-sub">分区块单独倍率（不勾选＝跟随全局）</div>' +
            regionRow('timeline', '时间线主列', 'timeline 主列') +
            regionRow('sidebar', '侧栏', 'sidebar 侧边栏') +
            regionRow('notifications', '通知页', 'notifications 通知') +
            regionRow('modal', '弹窗/详情', 'modal 弹窗 详情 dialog') +
            itemSlider('xui-lh', '行高', 1.3, 1.8, 0.05, 'xui-lh-out', '行高 line-height') +
            itemToggle('xui-toggle-bold', '正文略加粗', 'bold 加粗 字重') +
          '</div>' +

          '<div class="xui-group" data-g="width">' +
            '<div class="xui-gtitle">② 宽度</div>' +
            itemSlider('xui-col', '时间线宽度', 600, 1200, 10, 'xui-col-out', '宽度 width 列宽 column') +
          '</div>' +

          '<div class="xui-group" data-g="denoise">' +
            '<div class="xui-gtitle">③ 去噪（默认全关）</div>' +
            '<div class="xui-sub">推广 / 广告</div>' +
            itemToggle('xui-hide-promoted', '隐藏推广帖（Ad / Promoted / 推广）', '推广 广告 promoted ad 推广帖') +
            itemToggle('xui-block-adlinks', '阻止广告外链跳转、改为内嵌播放', '广告 外链 ad link 跳转 内嵌') +
            itemToggle('xui-hide-advideo', '隐藏带外链的广告视频帖（更激进）', '广告视频 ad video 隐藏') +
            '<div class="xui-sub">页面杂物</div>' +
            itemToggle('xui-hide-trends', '隐藏右侧趋势栏', '趋势 trends 右侧栏 侧栏') +
            itemToggle('xui-hide-who', '隐藏「Who to follow / 为你推荐」模块', '推荐 who to follow 为你推荐 you might like') +
            itemToggle('xui-hide-views', '隐藏浏览量等虚荣数字', '浏览量 查看数 views 虚荣') +
            itemToggle('xui-hide-grok', '隐藏 Grok / Calls / Money 入口', 'grok calls money 新入口') +
            itemToggle('xui-hide-search', '隐藏搜索栏（谨慎）', '搜索 search bar 搜索栏') +
            '<div class="xui-sub">布局精简</div>' +
            itemToggle('xui-hide-topbar', '隐藏吸顶顶栏', '顶栏 topbar 吸顶 header') +
            itemToggle('xui-no-border', '去时间线边框', '边框 border 线条') +
            itemToggle('xui-inline-video', '视频内嵌播放（实验）', '视频 video 内嵌 inline 实验') +
            itemToggle('xui-default-following', '默认停在 Following（实验）', 'following 正在关注 默认 实验') +
            itemToggle('xui-restore-titles', '还原外链标题（实验）', '外链 标题 link title 实验') +
          '</div>' +

          '<div class="xui-group" data-g="download">' +
            '<div class="xui-gtitle">④ 下载</div>' +
            itemToggle('xui-dl-buttons', '显示媒体下载按钮', '下载 download 按钮') +
            '<div class="xui-item xui-row" data-search="文件名前缀 prefix filename 前缀">' +
              '<label>文件名前缀</label>' +
              '<input type="text" class="xui-dl-prefix" placeholder="可留空">' +
            '</div>' +
            '<div class="xui-hint">命名：前缀_用户名_推文ID_序号.扩展名；图片下载原图(name=orig)，视频取可下载的 mp4。</div>' +
          '</div>' +

          '<div class="xui-group" data-g="advanced">' +
            '<div class="xui-gtitle">⑤ 高级</div>' +
            '<div class="xui-item" data-search="自定义 css custom 样式 兜底">' +
              '<div class="xui-sub" style="margin-top:0;">自定义 CSS（兜底，追加在脚本样式之后）</div>' +
              '<textarea class="xui-custom-css" rows="4" placeholder="例如：.r-1habvwh { color: red; }"></textarea>' +
            '</div>' +
            '<div class="xui-item xui-row" data-search="重置 导出 导入 恢复按钮位置 reset export import position">' +
              '<button class="xui-reset" type="button">重置</button>' +
              '<button class="xui-export" type="button">导出</button>' +
              '<button class="xui-import" type="button">导入</button>' +
              '<button class="xui-reset-pos" type="button">恢复按钮位置</button>' +
              '<input type="file" class="xui-file" accept="application/json,.json" hidden>' +
            '</div>' +
          '</div>' +

        '</div>' +
      '</section>';
    return container;
  }

  // 勾选框 -> 设置键 映射
  var TOGGLES = {
    'xui-toggle-bold': 'bold',
    'xui-hide-trends': 'hideTrends',
    'xui-hide-topbar': 'hideTopBar',
    'xui-hide-views': 'hideViewCount',
    'xui-hide-promoted': 'hidePromoted',
    'xui-block-adlinks': 'blockAdVideoLinks',
    'xui-hide-advideo': 'hideAdVideoPosts',
    'xui-hide-who': 'hideWhoToFollow',
    'xui-hide-grok': 'hideGrokCallsMoney',
    'xui-hide-search': 'hideSearchBar',
    'xui-no-border': 'noTimelineBorder',
    'xui-inline-video': 'inlineVideo',
    'xui-default-following': 'defaultFollowing',
    'xui-restore-titles': 'restoreExternalTitles',
    'xui-dl-buttons': 'downloadButtons'
  };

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

  // ---- 设置按钮：可拖动悬浮（记住位置 / 窗口变小保持可见 / 可恢复默认） ----
  var GEAR_SIZE = 52, GEAR_MARGIN = 12;
  var suppressGearClick = false;
  function gearBounds() {
    var right = Math.max(0, window.innerWidth - GEAR_SIZE - GEAR_MARGIN);
    var bottom = Math.max(0, window.innerHeight - GEAR_SIZE - GEAR_MARGIN);
    return { left: Math.min(GEAR_MARGIN, right), top: Math.min(GEAR_MARGIN, bottom), right: right, bottom: bottom };
  }
  function applyFloatingPosition() {
    if (!hostEl) return;
    var pos = settings.gearPos;
    if (!pos || !isFinite(pos.x) || !isFinite(pos.y)) {
      hostEl.style.left = ''; hostEl.style.top = ''; hostEl.style.right = '20px'; hostEl.style.bottom = '20px';
      return;
    }
    var b = gearBounds(), clamp = function (n) { return Math.max(0, Math.min(1, n)); };
    hostEl.style.left = (b.left + clamp(pos.x) * (b.right - b.left)) + 'px';
    hostEl.style.top = (b.top + clamp(pos.y) * (b.bottom - b.top)) + 'px';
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
  // 面板相对齿轮展开；齿轮移动后保证面板尽量留在可视区
  function positionPanel() {
    try {
      if (!el.panel || !hostEl) return;
      var r = hostEl.getBoundingClientRect();
      var pw = 328;
      var openRight = (r.left - pw) < 8;
      el.panel.style.left = openRight ? '0' : 'auto';
      el.panel.style.right = openRight ? 'auto' : '0';
      var openBelow = r.top < 300;
      el.panel.style.top = openBelow ? (GEAR_SIZE + 8) + 'px' : 'auto';
      el.panel.style.bottom = openBelow ? 'auto' : '62px';
    } catch (e) { /* ignore */ }
  }
  function openSettingsPanel() {
    try {
      ensureHost();
      if (el.panel) { el.panel.hidden = false; refreshTheme(); positionPanel(); }
    } catch (e) { /* ignore */ }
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
      if (moved) { suppressGearClick = true; saveGearPosFromDom(); }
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

  function mountUi() {
    el.gear = wrap.querySelector('.xui-gear');
    el.panel = wrap.querySelector('.xui-panel');
    el.close = wrap.querySelector('.xui-close');
    el.search = wrap.querySelector('.xui-search');
    el.font = wrap.querySelector('.xui-font');
    el.fontOut = wrap.querySelector('.xui-font-out');
    el.col = wrap.querySelector('.xui-col');
    el.colOut = wrap.querySelector('.xui-col-out');
    el.lh = wrap.querySelector('.xui-lh');
    el.lhOut = wrap.querySelector('.xui-lh-out');
    el.dlPrefix = wrap.querySelector('.xui-dl-prefix');
    el.customCss = wrap.querySelector('.xui-custom-css');
    el.reset = wrap.querySelector('.xui-reset');
    el.exportBtn = wrap.querySelector('.xui-export');
    el.importBtn = wrap.querySelector('.xui-import');
    el.file = wrap.querySelector('.xui-file');
    el.resetPos = wrap.querySelector('.xui-reset-pos');

    el.toggles = {};
    for (var cls in TOGGLES) {
      if (!Object.prototype.hasOwnProperty.call(TOGGLES, cls)) continue;
      (function (c, key) {
        var node = wrap.querySelector('.' + c);
        el.toggles[c] = node;
        if (node) node.addEventListener('change', function () {
          settings[key] = !!node.checked;
          persistApply();
        });
      })(cls, TOGGLES[cls]);
    }

    el.ov = {}; el.ovRange = {}; el.ovOut = {};
    ['timeline', 'sidebar', 'notifications', 'modal'].forEach(function (k) {
      el.ov[k] = wrap.querySelector('.xui-ov[data-region="' + k + '"]');
      el.ovRange[k] = wrap.querySelector('.xui-ovrange[data-region="' + k + '"]');
      el.ovOut[k] = wrap.querySelector('.xui-ovout[data-region="' + k + '"]');
      el.ov[k].addEventListener('change', function () {
        if (el.ov[k].checked) settings.overrides[k] = clampNum(settings.overrides[k] != null ? settings.overrides[k] : settings.fontScale, 100, 160, settings.fontScale);
        else settings.overrides[k] = null;
        persistApply();
      });
      el.ovRange[k].addEventListener('input', function () {
        settings.overrides[k] = clampNum(el.ovRange[k].value, 100, 160, settings.fontScale);
        persistApply();
      });
    });

    el.gear.addEventListener('click', function (e) {
      if (suppressGearClick) { suppressGearClick = false; e.preventDefault(); e.stopPropagation(); return; }
      el.panel.hidden = !el.panel.hidden;
      if (!el.panel.hidden) { refreshTheme(); positionPanel(); }
    });
    el.close.addEventListener('click', function () { el.panel.hidden = true; });
    if (el.resetPos) el.resetPos.addEventListener('click', function () { resetGearPosition(); });
    setupGearDrag();
    applyFloatingPosition();

    el.font.addEventListener('input', function () { settings.fontScale = clampNum(el.font.value, 100, 160, DEFAULTS.fontScale); persistApply(); });
    el.col.addEventListener('input', function () { settings.colWidth = clampNum(el.col.value, 600, 1200, DEFAULTS.colWidth); persistApply(); });
    el.lh.addEventListener('input', function () { settings.lineHeight = clampNum(el.lh.value, 1.3, 1.8, DEFAULTS.lineHeight); persistApply(); });

    el.dlPrefix.addEventListener('input', function () { settings.filenamePrefix = el.dlPrefix.value; save(); });
    var cssTimer = null;
    el.customCss.addEventListener('input', function () {
      settings.customCss = el.customCss.value;
      if (cssTimer) clearTimeout(cssTimer);
      cssTimer = setTimeout(function () { save(); ensureStyle(); }, 300);
    });

    el.search.addEventListener('input', filterSettings);
    el.reset.addEventListener('click', function () { settings = cloneDefaults(); save(); apply(); syncUi(); ensureStyle(); scanDynamic(); });
    el.exportBtn.addEventListener('click', exportJson);
    el.importBtn.addEventListener('click', function () { el.file.click(); });
    el.file.addEventListener('change', importJson);

    syncUi();
  }

  function persistApply() { save(); apply(); syncUi(); scanDynamic(); }

  function filterSettings() {
    var q = (el.search.value || '').trim().toLowerCase();
    var items = wrap.querySelectorAll('.xui-item');
    Array.prototype.forEach.call(items, function (it) {
      var hay = ((it.getAttribute('data-search') || '') + ' ' + (it.textContent || '')).toLowerCase();
      it.style.display = (!q || hay.indexOf(q) >= 0) ? '' : 'none';
    });
    wrap.querySelectorAll('.xui-group').forEach(function (g) {
      var its = g.querySelectorAll('.xui-item');
      if (!its.length) { g.style.display = ''; return; }
      var any = false;
      Array.prototype.forEach.call(its, function (it) { if (it.style.display !== 'none') any = true; });
      g.style.display = any ? '' : 'none';
    });
  }

  function syncUi() {
    if (!wrap) return;
    el.font.value = settings.fontScale; el.fontOut.textContent = settings.fontScale + '%';
    el.col.value = settings.colWidth; el.colOut.textContent = settings.colWidth + 'px';
    el.lh.value = settings.lineHeight; el.lhOut.textContent = Number(settings.lineHeight).toFixed(2);
    el.dlPrefix.value = settings.filenamePrefix || '';
    if (document.activeElement !== el.customCss) el.customCss.value = settings.customCss || '';
    for (var cls in TOGGLES) {
      if (!Object.prototype.hasOwnProperty.call(TOGGLES, cls)) continue;
      var node = el.toggles[cls];
      if (node) node.checked = !!settings[TOGGLES[cls]];
    }
    ['timeline', 'sidebar', 'notifications', 'modal'].forEach(function (k) {
      var v = settings.overrides[k];
      el.ov[k].checked = v != null;
      if (v != null) { el.ovRange[k].disabled = false; el.ovRange[k].value = v; el.ovOut[k].textContent = v + '%'; }
      else { el.ovRange[k].disabled = true; el.ovRange[k].value = settings.fontScale; el.ovOut[k].textContent = '—'; }
    });
  }

  function exportJson() {
    try {
      var blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = 'x-ui-enhancer-settings.json';
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 0);
    } catch (e) { toast('导出失败：' + e); }
  }

  function importJson() {
    var f = el.file.files && el.file.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () {
      try { settings = sanitize(JSON.parse(String(reader.result))); save(); apply(); syncUi(); ensureStyle(); scanDynamic(); }
      catch (e) { toast('导入失败：JSON 解析错误'); }
      el.file.value = '';
    };
    reader.readAsText(f);
  }

  // ---------------------------------------------------------------------------
  // 快捷键 Alt+↑ / Alt+↓
  // ---------------------------------------------------------------------------
  function onKeyDown(e) {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      var next = settings.fontScale + (e.key === 'ArrowUp' ? 5 : -5);
      var clamped = clampNum(next, 100, 160, settings.fontScale);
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

  function onRoute() {
    didDefaultFollowing = false;
    apply();
    refreshTheme();
    setTimeout(scanDynamic, 300);
  }

  function start() {
    ensureStyle();
    apply();

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('click', onDocumentClickCapture, true);
    window.addEventListener('resize', function () { try { applyFloatingPosition(); } catch (e) { /* ignore */ } });

    try {
      if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand('打开设置', function () { openSettingsPanel(); });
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
      safeName: safeName,
      buildName: buildName,
      origImage: origImage,
      extFromUrl: extFromUrl
    });
  } catch (e) { /* ignore */ }

  try { start(); } catch (e) { /* ignore */ }
})();
