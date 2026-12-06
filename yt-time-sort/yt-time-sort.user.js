// ==UserScript==
// @name         YouTube 按上传时间排序（含频道内搜索）
// @namespace    local.chief.yt-time-sort
// @version      2.0.0
// @description  在 YouTube / m.youtube 搜索结果与频道内搜索自动按上传日期（新→旧）排序；原生排序参数失效时可用「重排已加载」兜底，附诊断输出。
// @author       Chief
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @run-at       document-start
// @grant        none
// @noframes
// ==/UserScript==
(function () {
  'use strict';
  const VERSION = '2.0.0', LOG = '[YT 时间排序]';
  const K_AUTO = 'ytTimeSort:auto', K_FORCE = 'ytTimeSort:force', K_NAV = 'ytTimeSort:lastNav', PANEL_ID = 'yt-time-sort-panel';
  const ITEM_SEL = 'ytd-video-renderer,ytd-grid-video-renderer,ytd-rich-item-renderer,ytd-playlist-video-renderer,ytm-video-with-context-renderer,ytm-compact-video-renderer,ytm-media-item';
  const LINK_SEL = 'a#thumbnail[href*="/watch"],a[href*="/watch"]';
  const AGE_SEL = '#metadata-line span,span.inline-metadata-item,#metadata span,.ytd-video-meta-block span,yt-formatted-string.ytd-video-meta-block,#info-strings yt-formatted-string,.media-item-metadata,.video-info,.media-item-metadata yt-core-attributed-string,.video-info yt-core-attributed-string';
  const CSS = '#yt-time-sort-panel{position:fixed;right:14px;bottom:calc(14px + env(safe-area-inset-bottom,0px));z-index:2000000000;display:flex;flex-wrap:wrap;align-items:center;gap:6px;max-width:min(92vw,480px);padding:8px 10px;border:1px solid rgba(255,255,255,.18);border-radius:10px;background:rgba(28,28,28,.94);color:#fff;font:12px/1.5 system-ui,"Microsoft YaHei",sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35)}#yt-time-sort-panel button{all:unset;cursor:pointer;padding:4px 8px;border-radius:6px;font-weight:600;background:#3ea6ff;color:#0f0f0f}#yt-time-sort-panel button.alt{background:rgba(255,255,255,.14);color:#fff}#yt-time-sort-panel button:focus-visible,#yt-time-sort-panel input:focus-visible{outline:2px solid #3ea6ff;outline-offset:2px}#yt-time-sort-panel .sw{display:flex;align-items:center;gap:4px;cursor:pointer;opacity:.9}#yt-time-sort-panel .status{flex:1 1 100%;opacity:.75}';
  // Storage：失败降级到内存；prefs 只读一次并缓存。
  const mem = Object.create(null);
  const store = (name) => (k, d, v) => {
    try {
      const a = window[name];
      if (v !== undefined) { a.setItem(k, v); mem[k] = v; return v; }
      const x = a.getItem(k); return x === null ? (k in mem ? mem[k] : d) : x;
    } catch { if (v !== undefined) { mem[k] = v; return v; } return k in mem ? mem[k] : d; }
  };
  const ls = store('localStorage'), ss = store('sessionStorage'), prefs = { auto: ls(K_AUTO, '1') !== '0', force: ls(K_FORCE, '0') === '1' }, setPref = (k, v) => { prefs[k] = v; ls(k === 'auto' ? K_AUTO : K_FORCE, '', v ? '1' : '0'); };
  // URL：Location 没有 searchParams，统一转 URL 实例。
  const U = (u) => (u instanceof URL ? u : new URL(u && u.href ? u.href : String(u)));
  function route(url) {
    const u = U(url || location), p = u.pathname.replace(/\/+$/, ''), kind = p === '/results' ? 'search' : /\/search$/.test(p) ? 'channelSearch' : 'other';
    return { u, kind, q: u.searchParams.get('search_query') || u.searchParams.get('query') || '', sp: u.searchParams.get('sp') || '' }; }
  const isSearchPage = (url) => route(url).kind !== 'other', isChannelSearchPage = (url) => route(url).kind === 'channelSearch';
  // 单条正则 + 单位字典；NFKC 处理全角数字，NBSP 归一为空格，单位统一秒。
  const UNIT = Object.assign(Object.create(null), {
    '秒': 1, s: 1, sec: 1, second: 1, '초': 1, m: 60, min: 60, minute: 60, '分': 60, '分钟': 60, '分鐘': 60, '분': 60,
    h: 3600, hr: 3600, hour: 3600, '小时': 3600, '小時': 3600, '時間': 3600, '시간': 3600, d: 86400, day: 86400, '天': 86400, '日': 86400, '일': 86400,
    w: 604800, week: 604800, '周': 604800, '週': 604800, '周間': 604800, '週間': 604800, '주': 604800, mo: 2592000, month: 2592000, '月': 2592000, '个月': 2592000, '個月': 2592000, 'か月': 2592000, 'ヶ月': 2592000, '개월': 2592000,
    y: 31536000, yr: 31536000, year: 31536000, '年': 31536000, '년': 31536000,
  });
  const NOW_RE = /^(刚刚|剛剛|just now|today|今天|今日|昨日|昨天|yesterday|어제|방금|たった今)$/i;
  const LIVE_RE = /(?:^|\s)(live|streaming|scheduled|premieres?|premiered|upcoming)(?:\s|$)|直播|預定|预定|首播|ライブ|配信予定|실시간|예정/i;
  const ageCache = new Map(), cached = (k, v) => { if (ageCache.size > 500) ageCache.clear(); ageCache.set(k, v); return v; };
  function parseAge(text) {
    if (!text) return null;
    const key = String(text); if (ageCache.has(key)) return ageCache.get(key);
    let s = key.trim(); if (/[\u00a0\u202f\u2009\u3000\uff10-\uff19]/.test(s)) s = s.normalize('NFKC');
    if (!/\d/.test(s)) { if (NOW_RE.test(s)) return cached(key, /昨日|昨天|yesterday|어제/i.test(s) ? 86400 : 60); return cached(key, LIVE_RE.test(s) ? -1 : null); }
    const m = s.match(/(\d+)\s*([^\d\s]+)/);
    if (m && (s.endsWith('ago') || s.endsWith('Ago') || s.endsWith('前') || s.endsWith('전'))) { const u = m[2].replace(/(?:前|전|ago)$/i, '').replace(/s$/i, ''), mult = UNIT[u.toLowerCase()]; if (mult) return cached(key, Math.min(parseInt(m[1], 10), 1e6) * mult); }
    return cached(key, LIVE_RE.test(s) ? -1 : null);
  }
  const orderAges = (list) => list.slice().sort((a, b) => (a.age ?? Infinity) - (b.age ?? Infinity));
  // sp 是 protobuf：field1=排序（2=上传日期），field2+ 为用户筛选；只改 field1，其余透传。
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function b64d(s) { const out = []; let buf = 0, bits = 0;
    for (const ch of String(s || '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')) {
      const v = B64.indexOf(ch); if (v < 0) continue;
      buf = (buf << 6) | v; if ((bits += 6) >= 8) { bits -= 8; out.push((buf >> bits) & 255); }
    }
    return out;
  }
  function b64e(b) { let s = '';
    for (let i = 0; i < b.length; i += 3) {
      const n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0);
      s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < b.length ? B64[n & 63] : '=');
    }
    return s;
  }
  const unescapeSp = (sp) => { let t = String(sp || ''); for (let i = 0; i < 2 && /%[0-9a-f]{2}/i.test(t); i++) { try { t = decodeURIComponent(t); } catch { break; } } return t; };
  function fields(bytes) {
    const out = [];
    for (let i = 0; i < bytes.length;) {
      const st = i, tag = bytes[i++], f = tag >>> 3, w = tag & 7;
      if (w === 0) { while (i < bytes.length && (bytes[i++] & 128)); }
      else if (w === 1) i += 8;
      else if (w === 2) { let len = 0, sh = 0, x; do { x = bytes[i++]; len |= (x & 127) << sh; sh += 7; } while ((x & 128) && i < bytes.length); i += len; }
      else if (w === 5) i += 4; else break;
      out.push({ f, w, st, end: Math.min(i, bytes.length) });
    }
    return out;
  }
  const isUploadSort = (sp) => { const b = b64d(unescapeSp(sp)), x = fields(b).find((v) => v.f === 1); return !!x && x.w === 0 && b[x.st + 1] === 2; };
  function mergeSp(sp, sort = 2) {
    const b = b64d(unescapeSp(sp)), out = []; let found = false;
    for (const x of fields(b)) if (x.f === 1 && x.w === 0) { found = true; out.push(0x08, sort & 127); } else for (let i = x.st; i < x.end; i++) out.push(b[i]);
    if (!found) out.unshift(0x08, sort & 127);
    return b64e(out);
  }
  function buildSortedUrl(url) {
    const r = route(url || location);
    if (r.kind === 'other' || !r.q || isUploadSort(r.sp) || (r.sp && !prefs.force)) return null;
    const next = new URL(r.u.href); next.searchParams.set('sp', mergeSp(r.sp, 2)); return next.href;
  }
  function goSorted(reason) {
    const target = buildSortedUrl(); if (!target) return false;
    let g = null; try { g = JSON.parse(ss(K_NAV, 'null')); } catch { g = null; }
    const now = Date.now(); if (g && now - g.at > 600000) g = null;
    if (g && g.target === target && ((g.attempts | 0) >= 3 || now - g.at < 4000)) return false;
    const attempts = g && g.target === target ? (g.attempts | 0) + 1 : 1;
    ss(K_NAV, '', JSON.stringify({ target, attempts, at: now }));
    console.info(LOG + ' 触发原生排序' + (reason ? '（' + reason + '）' : '') + '：', target); location.replace(target); return true;
  }
  // DOM：一次逗号选择器收集；按父容器分组，逐组极简搬移（已同序 0 变更）。
  function collect(root = document) {
    const items = [];
    for (const el of root.querySelectorAll(ITEM_SEL)) {
      if (!el.querySelector(LINK_SEL)) continue;
      let age = null, text = '';
      for (const n of el.querySelectorAll(AGE_SEL)) { const t = n.textContent.trim(), a = parseAge(t); if (a !== null) { age = a; text = t; break; } }
      items.push({ el, age, text });
    }
    return items;
  }
  function group(items) {
    const groups = new Map();
    for (const it of items) {
      const p = it.el.parentElement; if (!p) continue;
      if (!groups.has(p)) groups.set(p, []); groups.get(p).push(it);
    }
    return groups;
  }
  function reorder(parent, list) {
    const ordered = orderAges(list);
    if (ordered.every((it, i) => it === list[i])) return 0;
    const after = list[list.length - 1].el.nextSibling, frag = document.createDocumentFragment();
    for (const it of ordered) frag.appendChild(it.el);
    parent.insertBefore(frag, after); return list.length;
  }
  function sortAll(root = document) {
    const items = collect(root), dated = items.reduce((n, it) => n + (it.age !== null ? 1 : 0), 0), groups = group(items);
    let count = 0, moved = 0;
    for (const [p, list] of groups) { if (list.length < 2 || (p.closest && p.closest('#secondary'))) continue; count += list.length; moved += reorder(p, list); }
    return { ok: count > 0, total: items.length, dated, count, moved };
  }
  const sortLoaded = () => { const r = sortAll(); console.info(LOG + ' 重排结果', r); return r; };
  function diagnose() {
    const r = route(), items = collect(), dated = items.reduce((n, it) => n + (it.age !== null ? 1 : 0), 0);
    const groups = [...group(items)].filter(([p]) => !(p.closest && p.closest('#secondary'))).sort((a, b) => b[1].length - a[1].length), best = groups[0];
    const report = { version: VERSION, href: r.u.href, kind: r.kind, isChannelSearch: isChannelSearchPage(), query: r.q, sp: r.sp, uploadSort: isUploadSort(r.sp), itemsFound: items.length, itemsWithAge: dated, containers: groups.length, chosenContainer: best ? (best[0].tagName || '') + '#' + (best[0].id || '') : null, chosenCount: best ? best[1].length : 0, sample: items.slice(0, 5).map((it) => ({ age: it.age, text: it.text })) };
    console.info(LOG + ' 诊断', report); return report;
  }
  // 面板：仅搜索页挂载；建前 getElementById 幂等；收起后置空以支持重建。
  let panel = null, statusEl = null;
  const setStatus = (msg) => { if (statusEl) statusEl.textContent = msg; };
  const safe = (fn) => () => { try { fn(); } catch (e) { console.warn(LOG + ' 操作失败', e); setStatus('操作失败：' + ((e && e.message) || e)); } };
  const node = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  function ensurePanel() {
    if (!document.body) return;
    if (!isSearchPage()) { if (panel) { panel.remove(); panel = null; statusEl = null; } return; }
    if (panel && panel.isConnected) return;
    const stale = document.getElementById(PANEL_ID); if (stale) stale.remove();
    if (!document.getElementById('yt-time-sort-style')) { const st = node('style'); st.id = 'yt-time-sort-style'; st.textContent = CSS; (document.head || document.documentElement).appendChild(st); }
    panel = node('div'); panel.id = PANEL_ID;
    const button = (label, title, fn, alt) => { const b = node('button', alt ? 'alt' : '', label); b.title = title; b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); safe(fn)(); }); return b; };
    const toggle = (key, label, title, on, off) => {
      const box = node('input'); box.type = 'checkbox'; box.checked = prefs[key]; box.title = title;
      box.addEventListener('change', safe(() => { setPref(key, box.checked); setStatus(box.checked ? on : off); if (key === 'auto' && box.checked) schedule('开启自动'); }));
      const l = node('label', 'sw'); l.appendChild(box); l.appendChild(document.createTextNode(label)); return l;
    };
    statusEl = node('span', 'status'); statusEl.setAttribute('role', 'status'); statusEl.setAttribute('aria-live', 'polite');
    const native = () => setStatus(goSorted('手动') ? '已跳转，稍候…' : '已是时间排序，或已有其它筛选（可开「强制」）');
    const local = () => { const r = sortAll(); setStatus(r.ok ? (r.moved ? '已重排 ' + r.count + ' 条（' + r.dated + ' 条有时间）' : '已是目标顺序（' + r.count + ' 条无需变更）') : '找不到可排序的容器（' + r.total + ' 张卡，' + r.dated + ' 张有时间）'); };
    const diag = () => { const r = diagnose(); setStatus('诊断已输出：' + r.itemsFound + ' 张卡 / ' + r.itemsWithAge + ' 张有时间'); };
    const hide = () => { panel.remove(); panel = null; statusEl = null; };
    panel.append(button('按时间排', '用 YouTube 原生「上传日期排序」重新加载本页', native), button('重排已加载', '只把当前已加载的结果按时间重排', local), button('诊断', '把页面结构和解析情况打到控制台', diag, true), toggle('auto', '自动', '进入搜索页自动按时间排', '已开自动排序', '已关自动排序'), toggle('force', '强制', '页面已有其它筛选时也覆盖成按上传日期', '已开强制：仅覆盖排序，保留筛选', '已关强制：保留已有筛选'), button('×', '收起面板（下次导航回来）', hide, true), statusEl);
    document.body.appendChild(panel);
  }
  // 导航：统一防抖；history 钩子 + popstate + yt-* + Navigation API，无轮询。
  let timer = 0;
  function schedule(reason) {
    clearTimeout(timer);
    timer = setTimeout(safe(() => { ensurePanel(); if (prefs.auto && isSearchPage() && route().q && goSorted(reason)) setStatus('自动跳转到上传日期排序…'); }), 350);
  }
  for (const m of ['pushState', 'replaceState']) { const orig = history[m]; if (typeof orig === 'function') history[m] = function (...a) { const r = orig.apply(this, a); schedule(m); return r; }; }
  ['popstate', 'yt-navigate-finish', 'yt-page-data-updated'].forEach((t) => window.addEventListener(t, () => schedule(t), true));
  if (window.navigation && window.navigation.addEventListener) window.navigation.addEventListener('navigate', () => schedule('navigate'));
  if (document.body) schedule('initial');
  else { const mo = new MutationObserver(() => { if (document.body) { mo.disconnect(); ensurePanel(); schedule('body-ready'); } }); mo.observe(document.documentElement || document, { childList: true, subtree: true }); }
  window.__ytTimeSort = Object.freeze({ version: VERSION, sortLoaded, diagnose, goSorted, isChannelSearchPage, core: Object.freeze({ parseAge, orderAges, isUploadSort, mergeSp }) });
})();