// ==UserScript==
// @name         YouTube 按上传时间排序（含频道内搜索）
// @namespace    https://github.com/BErrybearl/zoodle-scripts/yt-time-sort
// @version      2.1.0
// @description  在 YouTube / m.youtube 搜索结果与频道内搜索自动按上传日期（新→旧）排序；原生排序参数失效时可用「重排已加载」兜底，附诊断输出。
// @author       BErrybearl
// @license      LicenseRef-MITNC-1.0
// @homepageURL  https://github.com/BErrybearl/zoodle-scripts/tree/main/yt-time-sort
// @supportURL   https://github.com/BErrybearl/zoodle-scripts/issues
// @updateURL    https://raw.githubusercontent.com/BErrybearl/zoodle-scripts/main/yt-time-sort/yt-time-sort.user.js
// @downloadURL  https://raw.githubusercontent.com/BErrybearl/zoodle-scripts/main/yt-time-sort/yt-time-sort.user.js
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @run-at       document-start
// @grant        none
// @noframes
// ==/UserScript==
(function () {
  'use strict';
  const VERSION = '2.1.0', LOG = '[YT 时间排序]';
  const K_AUTO = 'ytTimeSort:auto', K_FORCE = 'ytTimeSort:force', K_NAV = 'ytTimeSort:lastNav', K_HIDE = 'ytTimeSort:hiddenUrl';
  const PANEL_ID = 'yt-time-sort-panel', STYLE_ID = 'yt-time-sort-style';
  const ITEM_SEL = 'ytd-video-renderer,ytd-grid-video-renderer,ytd-rich-item-renderer,ytd-playlist-video-renderer,ytm-video-with-context-renderer,ytm-compact-video-renderer,ytm-media-item';
  const LINK_SEL = 'a[href*="/watch"]';
  // 侧栏、货架、评论区、播放页续播列表都与搜索结果无关，收集与重排一律跳过。
  const SKIP_SEL = '#secondary,ytd-watch-next-secondary-results-renderer,ytm-single-column-watch-next-results-renderer,ytd-reel-shelf-renderer,ytd-rich-section-renderer,ytd-horizontal-card-list-renderer,ytd-shelf-renderer,ytd-comments,ytd-engagement-panel-section-list-renderer';
  const AGE_SEL = '#metadata-line span,span.inline-metadata-item,#metadata span,.ytd-video-meta-block span,yt-formatted-string.ytd-video-meta-block,#info-strings yt-formatted-string,.media-item-metadata,.video-info,.media-item-metadata yt-core-attributed-string,.video-info yt-core-attributed-string';
  const CSS = '#yt-time-sort-panel{position:fixed;right:14px;bottom:calc(14px + env(safe-area-inset-bottom,0px));z-index:2000000000;display:flex;flex-wrap:wrap;align-items:center;gap:6px;max-width:min(92vw,480px);padding:8px 10px;border:1px solid rgba(255,255,255,.18);border-radius:10px;background:rgba(28,28,28,.94);color:#fff;font:12px/1.5 system-ui,"Microsoft YaHei",sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35)}#yt-time-sort-panel button{all:unset;cursor:pointer;padding:4px 8px;border-radius:6px;font-weight:600;background:#3ea6ff;color:#0f0f0f}#yt-time-sort-panel button.alt{background:rgba(255,255,255,.14);color:#fff}#yt-time-sort-panel button:focus-visible,#yt-time-sort-panel input:focus-visible{outline:2px solid #3ea6ff;outline-offset:2px}#yt-time-sort-panel .sw{display:flex;align-items:center;gap:4px;cursor:pointer;opacity:.9}#yt-time-sort-panel .status{flex:1 1 100%;opacity:.75}';
  // 存储：读写失败降级到内存；偏好在启动时读一次后缓存。
  const mem = Object.create(null);
  const store = (name) => (k, d, v) => {
    try {
      const a = window[name];
      if (v !== undefined) { a.setItem(k, v); mem[k] = v; return v; }
      const x = a.getItem(k); return x === null ? (k in mem ? mem[k] : d) : x;
    } catch { if (v !== undefined) { mem[k] = v; return v; } return k in mem ? mem[k] : d; }
  };
  const ls = store('localStorage'), ss = store('sessionStorage');
  const prefs = { auto: ls(K_AUTO, '1') !== '0', force: ls(K_FORCE, '0') === '1' }, setPref = (k, v) => { prefs[k] = v; ls(k === 'auto' ? K_AUTO : K_FORCE, '', v ? '1' : '0'); };
  // URL：Location 没有 searchParams，统一转成 URL 实例。
  const U = (u) => (u instanceof URL ? u : new URL(u && u.href ? u.href : String(u)));
  function route(url) {
    const u = U(url || location), p = u.pathname.replace(/\/+$/, ''), q = u.searchParams;
    return { u, kind: p === '/results' ? 'search' : /\/search$/.test(p) ? 'channelSearch' : 'other', q: q.get('search_query') || q.get('query') || '', sp: q.get('sp') || '' };
  }
  const isSearchPage = (url) => route(url).kind !== 'other', isChannelSearchPage = (url) => route(url).kind === 'channelSearch';
  // 单位字典：统一换算成秒；复数与繁简日韩德法西写法由 unitMult 归一后查表。
  const AGE_UNIT = {
    '秒': 1, '초': 1, s: 1, sec: 1, second: 1, sekunde: 1, seconde: 1, segundo: 1, '分': 60, '分钟': 60, '分鐘': 60, '분': 60, m: 60, min: 60, minute: 60, minuto: 60, h: 3600, hr: 3600, hour: 3600, '小时': 3600, '小時': 3600, '時間': 3600, '시간': 3600, stunde: 3600, heure: 3600, hora: 3600,
    d: 86400, day: 86400, '天': 86400, '日': 86400, '일': 86400, tag: 86400, jour: 86400, 'día': 86400, dia: 86400, w: 604800, week: 604800, '周': 604800, '週': 604800, '週間': 604800, '周間': 604800, '주': 604800, woche: 604800, semaine: 604800, semana: 604800,
    mo: 2592000, month: 2592000, '月': 2592000, '个月': 2592000, '個月': 2592000, 'か月': 2592000, 'ヶ月': 2592000, '개월': 2592000, monat: 2592000, mois: 2592000, mes: 2592000, y: 31536000, yr: 31536000, year: 31536000, '年': 31536000, '년': 31536000, jahr: 31536000, an: 31536000, 'año': 31536000, ano: 31536000,
  };
  const unitMult = (word) => {
    const w = String(word || '').toLowerCase().replace(/(?:前|전|ago)$/, '').trim();
    const hit = [w, w.replace(/s$/, ''), w.replace(/en$/, ''), w.replace(/n$/, ''), w.replace(/es$/, '')].find((k) => k && AGE_UNIT[k]);
    return hit ? AGE_UNIT[hit] : 0;
  };
  // 只有带「ago / 前 / 전」后缀或「vor / hace / il y a」前缀的片段才算日期，观看数之类不参与比较。
  const AGE_MARK_RE = /(?:ago|前|전)$|^(?:vor|hace|il y a)\s/i;
  const NOW_RE = /^(?:刚刚|剛剛|just now|today|今天|今日|昨日|昨天|yesterday|어제|방금|たった今)$/i;
  const LIVE_RE = /(?:^|\s)(?:live|streaming|scheduled|premieres?|premiered|upcoming)(?:\s|$)|直播|預定|预定|首播|ライブ|配信予定|실시간|예정/i;
  const ageCache = new Map();
  const cacheAge = (k, v) => { if (k.length <= 64) { if (ageCache.size > 500) ageCache.clear(); ageCache.set(k, v); } return v; };
  // 单个片段（已按分隔符切开）：先认「数字 + 单位」，再认刚刚/今天，最后认直播类文案。
  function parseSegment(s) {
    if (AGE_MARK_RE.test(s)) for (const m of s.matchAll(/(\d+)\s*([^\d\s]+)/g)) { const mult = unitMult(m[2]); if (mult) return Math.min(parseInt(m[1], 10), 1e6) * mult; }
    if (NOW_RE.test(s)) return /昨日|昨天|yesterday|어제/i.test(s) ? 86400 : 60;
    return LIVE_RE.test(s) ? -1 : null;
  }
  function parseAge(text) {
    if (!text) return null;
    const key = String(text); if (ageCache.has(key)) return ageCache.get(key);
    let s = key.trim(); if (/[\u00a0\u202f\u2009\u3000\uff10-\uff19]/.test(s)) s = s.normalize('NFKC').trim();
    // m.youtube 用 · • | 把观看数与日期拼在一行，逐段解析，前面的 10K views 不会干扰日期。
    for (const part of s.split(/[·•|]/)) { const v = parseSegment(part.trim()); if (v !== null) return cacheAge(key, v); }
    return cacheAge(key, null);
  }
  const orderAges = (list) => list.slice().sort((a, b) => (a.age ?? Infinity) - (b.age ?? Infinity));
  // sp 是 protobuf（base64url）：f1 = 排序（2 = 上传日期），f2+ 是用户筛选，只改 f1、其余透传。
  // 解析任一处异常即放弃：坏数据宁可不动 URL，也不能写坏筛选或陷入死循环。
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', B64_INV = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64.length; i++) B64_INV[B64.charCodeAt(i)] = i;
  // URLSearchParams 会把 base64 的 + 变成空格，这里还原；非法字符或多余长度直接判无效。
  function b64d(str) {
    const s = String(str == null ? '' : str).replace(/-/g, '+').replace(/_/g, '/').replace(/ /g, '+').replace(/=+$/, ''), out = new Uint8Array((s.length * 3) >> 2);
    if (s.length % 4 === 1) return null;
    let buf = 0, bits = 0, n = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i), v = c < 128 ? B64_INV[c] : -1;
      if (v < 0) return null;
      buf = ((buf << 6) | v) & 0xffffff; if ((bits += 6) >= 8) { bits -= 8; out[n++] = (buf >> bits) & 255; }
    }
    return out.subarray(0, n);
  }
  function b64e(b) {
    let s = '';
    for (let i = 0; i < b.length; i += 3) { const n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0); s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < b.length ? B64[n & 63] : '='); }
    return s;
  }
  // 变长整数用乘法累加，绝不用 32 位移位：高位一旦变负数会让长度失真、循环失控。
  function readVarint(b, i, max) {
    let v = 0;
    for (let n = 0; n < max; n++) {
      if (i >= b.length) return null;
      const byte = b[i++]; v += (byte & 127) * 2 ** (7 * n); if (!(byte & 128)) return { v, i };
    }
    return null; // 超过 max 字节仍未结束：截断或脏数据
  }
  // 列出所有字段；tag 支持多字节，越界、非法 wire type、长度越界一律返回 null。
  function fields(b) {
    const out = [];
    for (let i = 0; i < b.length;) {
      const st = i, key = readVarint(b, i, 5); if (!key) return null; i = key.i;
      const f = Math.floor(key.v / 8), w = key.v % 8; if (f < 1 || (w !== 0 && w !== 1 && w !== 2 && w !== 5)) return null;
      let v = 0; if (w === 0) { const r = readVarint(b, i, 10); if (!r) return null; v = r.v; i = r.i; }
      else if (w === 1) { if (i + 8 > b.length) return null; i += 8; }
      else if (w === 5) { if (i + 4 > b.length) return null; i += 4; }
      else { const len = readVarint(b, i, 5); if (!len || len.v > b.length - len.i) return null; i = len.i + len.v; }
      out.push({ f, w, v, st, end: i });
    }
    return out;
  }
  // 先按原值解析（不做 trim，保留末尾被 URLSearchParams 变成空格的 +）；失败且含 %xx 时最多补解两次并复验 protobuf。
  function decodeSp(sp) {
    let cur = String(sp == null ? '' : sp);
    for (let step = 0; step <= 2; step++) {
      const b = b64d(cur), list = b ? fields(b) : null;
      if (list) return { b, list };
      if (step === 2 || !/%[0-9a-f]{2}/i.test(cur)) return null;
      let next = null; try { next = decodeURIComponent(cur); } catch { return null; }
      if (next === cur) return null;
      cur = next;
    }
    return null;
  }
  const parseSp = (sp) => { const d = decodeSp(sp); return d ? d.list : null; };
  const isUploadSort = (sp) => { const list = parseSp(sp); return !!list && list.some((x) => x.f === 1 && x.w === 0 && x.v === 2); };
  function mergeSp(sp, sort = 2) {
    const d = decodeSp(sp);
    if (!d) return null; // 脏 sp：宁可不动用户筛选，也不写出坏 URL
    const out = []; let found = false;
    for (const x of d.list) {
      if (x.f !== 1 || x.w !== 0) { for (let i = x.st; i < x.end; i++) out.push(d.b[i]); continue; }
      if (!found) { found = true; out.push(0x08, sort & 127); }
    }
    if (!found) out.unshift(0x08, sort & 127);
    return b64e(Uint8Array.from(out));
  }
  function buildSortedUrl(url) {
    const r = route(url || location), sp = isUploadSort(r.sp) || (r.sp && !prefs.force) ? null : mergeSp(r.sp, 2);
    if (r.kind === 'other' || !r.q || sp === null) return null;
    const next = new URL(r.u.href); next.searchParams.set('sp', sp);
    return next.href;
  }
  // 自动与手动分开限流：自动 4s 冷却 + 10 分钟 3 次防跳转循环；手动只防 1s 双击并清零自动计数。
  function goSorted(reason, manual) {
    const target = buildSortedUrl();
    if (!target) return false;
    const now = Date.now();
    let rec = null; try { rec = JSON.parse(ss(K_NAV, 'null')); } catch { rec = null; }
    if (!rec || typeof rec !== 'object' || now - (Number(rec.at) || 0) > 600000) rec = null;
    const same = !!rec && rec.target === target, cool = same ? now - Number(rec.at) : Infinity;
    if (manual ? cool < 1000 : cool < 4000 || (!!rec && (rec.attempts | 0) >= 3)) return false;
    ss(K_NAV, '', JSON.stringify(manual ? { target, attempts: 0, at: now } : { target, attempts: same ? (rec.attempts | 0) + 1 : 1, at: now }));
    console.info(LOG + ' 触发原生排序' + (reason ? '（' + reason + '）' : '') + '：', target);
    location.replace(target);
    return true;
  }
  // DOM：一次逗号选择器收集；剔除嵌套卡片（保外层）与侧栏/货架/评论区。
  function collect(root = document) {
    const items = [];
    for (const el of root.querySelectorAll(ITEM_SEL)) {
      if ((el.parentElement && el.parentElement.closest(ITEM_SEL)) || el.closest(SKIP_SEL) || !el.querySelector(LINK_SEL)) continue;
      let age = null, text = '';
      for (const n of el.querySelectorAll(AGE_SEL)) { const t = (n.textContent || '').trim(), a = parseAge(t); if (a !== null) { age = a; text = t; break; } }
      items.push({ el, age, text });
    }
    return items;
  }
  function groupBy(items) {
    const groups = new Map();
    for (const it of items) { const p = it.el.parentElement; if (!p) continue; const g = groups.get(p); if (g) g.push(it); else groups.set(p, [it]); }
    return groups;
  }
  // 同容器内重排：注释节点先占住每张卡的原位，再按时序回填，广告/Shorts/续页原地不动。
  function reorder(parent, list) {
    const same = list.filter((it) => it.el.parentElement === parent), ordered = orderAges(same);
    if (same.length < 2 || ordered.every((it, i) => it === same[i])) return 0;
    const slots = same.map((it) => { const s = document.createComment(''); parent.insertBefore(s, it.el); return s; });
    ordered.forEach((it, i) => parent.insertBefore(it.el, slots[i]));
    const before = new Map(same.map((it, i) => [it.el, i])); for (const s of slots) s.remove();
    return ordered.reduce((n, it, i) => n + (before.get(it.el) === i ? 0 : 1), 0);
  }
  function sortAll(root = document) {
    const items = collect(root), dated = items.reduce((n, it) => n + (it.age === null ? 0 : 1), 0);
    let count = 0, moved = 0;
    for (const [p, list] of groupBy(items)) { if (list.length < 2) continue; count += list.length; moved += reorder(p, list); }
    return { ok: count > 0, total: items.length, dated, count, moved };
  }
  const sortLoaded = () => { const r = sortAll(); console.info(LOG + ' 重排结果', r); return r; };
  function diagnose() {
    const r = route(), items = collect(), dated = items.reduce((n, it) => n + (it.age === null ? 0 : 1), 0);
    const all = [...groupBy(items)], best = all.filter(([, list]) => list.length > 1).sort((a, b) => b[1].length - a[1].length)[0];
    const report = { version: VERSION, href: r.u.href, kind: r.kind, isChannelSearch: isChannelSearchPage(), query: r.q, sp: r.sp, uploadSort: isUploadSort(r.sp), itemsFound: items.length, itemsWithAge: dated, containers: all.length, chosenContainer: best ? (best[0].tagName || '') + '#' + (best[0].id || '') : null, chosenCount: best ? best[1].length : 0, sample: items.slice(0, 5).map((it) => ({ age: it.age, text: it.text })) };
    console.info(LOG + ' 诊断', report); return report;
  }
  // 面板：仅搜索页挂载；状态文本先判 isConnected，避免向已移除节点写入。
  let panel = null, statusEl = null, panelCtl = null;
  const setStatus = (msg) => { if (statusEl && statusEl.isConnected) statusEl.textContent = msg; };
  const node = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const guard = (fn) => { try { fn(); } catch (e) { console.warn(LOG + ' 操作失败', e); setStatus('操作失败：' + ((e && e.message) || e)); } };
  const TOGGLE_TXT = { auto: ['已开自动排序', '已关自动排序'], force: ['已开强制：仅覆盖排序，保留筛选', '已关强制：保留已有筛选'] };
  // 统一拆面板：AbortController 一次摘掉全部监听，节点与引用一并清空。
  const teardownPanel = () => { if (panelCtl) { panelCtl.abort(); panelCtl = null; } if (panel) { panel.remove(); panel = null; } statusEl = null; };
  function ensurePanel() {
    if (!isSearchPage()) { teardownPanel(); return; }
    if ((panel && panel.isConnected) || !document.body || ss(K_HIDE, '') === route().u.href) return; // 已挂载 / 无 body / 本页已收起
    teardownPanel();
    const stale = document.getElementById(PANEL_ID); if (stale) stale.remove();
    if (!document.getElementById(STYLE_ID)) { const st = node('style'); st.id = STYLE_ID; st.textContent = CSS; (document.head || document.documentElement).appendChild(st); }
    const acts = {
      native: () => setStatus(goSorted('手动', true) ? '已跳转，稍候…' : '已是时间排序，或已有其它筛选（可开「强制」）'),
      local: () => { const r = sortAll(); setStatus(r.ok ? (r.moved ? '已重排 ' + r.count + ' 条（' + r.dated + ' 条有时间）' : '已是目标顺序（' + r.count + ' 条无需变更）') : '找不到可排序的容器（' + r.total + ' 张卡，' + r.dated + ' 张有时间）'); },
      diag: () => { const r = diagnose(); setStatus('诊断已输出：' + r.itemsFound + ' 张卡 / ' + r.itemsWithAge + ' 张有时间'); },
      hide: () => { ss(K_HIDE, '', route().u.href); teardownPanel(); },
    };
    const btn = (label, title, act, alt) => { const b = node('button', alt ? 'alt' : '', label); b.title = title; b.dataset.act = act; return b; };
    const sw = (key, label, title) => { const i = node('input'); i.type = 'checkbox'; i.checked = prefs[key]; i.title = title; i.dataset.pref = key; const l = node('label', 'sw'); l.append(i, document.createTextNode(label)); return l; };
    statusEl = node('span', 'status'); statusEl.setAttribute('role', 'status'); statusEl.setAttribute('aria-live', 'polite');
    panel = node('div'); panel.id = PANEL_ID;
    panel.append(btn('按时间排', '用 YouTube 原生「上传日期排序」重新加载本页', 'native'), btn('重排已加载', '只把当前已加载的结果按时间重排', 'local'), btn('诊断', '把页面结构和解析情况打到控制台', 'diag', true), sw('auto', '自动', '进入搜索页自动按时间排'), sw('force', '强制', '页面已有其它筛选时也覆盖成按上传日期'), btn('×', '收起面板（换页后自动恢复）', 'hide', true), statusEl);
    // 事件委托：一个 click + 一个 change 覆盖全部控件，随 AbortController 一起销毁。
    panelCtl = new AbortController();
    const on = (type, fn) => panel.addEventListener(type, fn, { signal: panelCtl.signal });
    on('click', (e) => {
      const b = e.target instanceof Element ? e.target.closest('button') : null, fn = b && acts[b.dataset.act];
      if (fn) { e.preventDefault(); e.stopPropagation(); guard(fn); }
    });
    on('change', (e) => {
      const k = e.target && e.target.dataset && e.target.dataset.pref; if (!k) return;
      guard(() => { setPref(k, e.target.checked); setStatus(TOGGLE_TXT[k][e.target.checked ? 0 : 1]); if (k === 'auto' && e.target.checked) schedule('开启自动'); });
    });
    document.body.appendChild(panel);
  }
  // 导航：history 钩子（幂等标记防叠加）+ popstate + yt-* 事件 + Navigation API，无轮询。
  let timer = 0, firstAt = 0;
  const run = (reason) => guard(() => { ensurePanel(); if (prefs.auto && isSearchPage() && route().q && goSorted(reason)) setStatus('自动跳转到上传日期排序…'); });
  // 防抖 350ms；事件持续触发时最多推迟到首次调用后 1s，避免永远等不到执行。
  function schedule(reason) {
    const now = Date.now(); if (!firstAt) firstAt = now;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = 0; firstAt = 0; run(reason); }, Math.max(0, Math.min(350, firstAt + 1000 - now)));
  }
  if (!history.__ytSortHook) {
    history.__ytSortHook = true;
    for (const m of ['pushState', 'replaceState']) { const orig = history[m]; if (typeof orig !== 'function') continue; history[m] = function (...a) { const r = orig.apply(this, a); schedule(m); return r; }; }
  }
  for (const t of ['popstate', 'yt-navigate-finish', 'yt-page-data-updated']) window.addEventListener(t, () => schedule(t), true);
  const navProto = window.Navigation && window.Navigation.prototype;
  if (window.navigation && window.navigation.addEventListener) { const evt = navProto && 'onnavigatesuccess' in navProto ? 'navigatesuccess' : 'navigate'; window.navigation.addEventListener(evt, () => schedule(evt)); }
  // 首屏：document-start 时 URL 已就绪，直接同步尝试跳转，不等 body、不等防抖。
  let jumped = false; guard(() => { jumped = prefs.auto && isSearchPage() && !!route().q && goSorted('initial'); });
  if (document.body) ensurePanel(); else document.addEventListener('DOMContentLoaded', ensurePanel, { once: true });
  if (!jumped) schedule('initial');
  window.__ytTimeSort = Object.freeze({ version: VERSION, sortLoaded, diagnose, goSorted, isChannelSearchPage, core: Object.freeze({ parseAge, orderAges, isUploadSort, mergeSp, parseSp, buildSortedUrl, collect, reorder, sortAll }) });
})();
