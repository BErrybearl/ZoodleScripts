'use strict';
/**
 * yt-time-sort 2.1.0 公开契约离线测试（jsdom，零外部依赖，不联网）。
 *
 * 覆盖：
 *   1) 脚本装载 / document-start / storage 降级 / 公开 API 形状
 *   2) parseAge：中繁英日韩德法西、全角、直播、无效文案、orderAges
 *   3) sp protobuf：isUploadSort / parseSp / mergeSp / buildSortedUrl（含畸形输入安全返回）
 *   4) DOM：collect / reorder / sortAll（嵌套去重、广告与货架占位、容器排除、变动计数）
 *   5) 面板：搜索结果页挂载、非搜索页不挂载、收起后同 URL 不重建
 *   6) 性能微基准：1000 次 parseAge、200 张卡 sortAll，打印 [PERF] 实测耗时
 *
 * 契约约定（2.1.0）：
 *   window.__ytTimeSort = { version, sortLoaded, diagnose, goSorted, isChannelSearchPage,
 *     core: { parseAge, orderAges, isUploadSort, mergeSp, parseSp, buildSortedUrl, collect, reorder, sortAll } }
 *   - parseAge 返回秒数、-1（直播/首播/待播）或 null（无法识别）
 *   - parseSp 返回字段数组 [{ f, w, st, end }]（或 { fields: [...] }），畸形输入返回 null
 *   - mergeSp 只把 field1（排序）写成 2，其余字段字节透传；畸形输入返回 null
 *   - collect 跳过被已匹配祖先包含的嵌套卡片；reorder 只把视频填回原来的视频槽位，
 *     广告/货架等非视频节点保持原索引；moved 为位置真正变化的条目数
 *   - sortAll 排除 #secondary 与移动端 ytm-*-watch-next 容器
 *
 * 对照实现自检：可用 YT_TIME_SORT_SCRIPT=<path> 指向临时实现跑本套件，默认走真实脚本。
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { JSDOM, VirtualConsole } = require('jsdom');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SCRIPT_PATH = path.resolve(
  process.env.YT_TIME_SORT_SCRIPT || path.join(__dirname, '..', 'yt-time-sort.user.js'),
);
const CODE = fs.readFileSync(SCRIPT_PATH, 'utf8');

const SEARCH_URL = 'https://www.youtube.com/results?search_query=test';
const WATCH_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
// 负长度 varint 的 sp（12 80 80 80 80 08）：field2 声称长度 2^31，必须安全拒绝
const MALFORMED_SP = 'EoCAgIAI';

// ---------- 自计数断言 ----------
let passed = 0;
const failures = [];

const show = (v) => {
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(show).join(', ') + ']';
  if (v && typeof v === 'object') {
    try { return JSON.stringify(v); } catch { return String(v); }
  }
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 畸形 protobuf 探针：负长度 varint 在实现有 bug 时会进入近 20 亿次循环，
 * 放在带超时的子进程里跑，避免整套测试被拖到 OOM（只报告「超时/崩溃」）。
 */
function malformedSpProbe() {
  const childCode = [
    "const fs = require('node:fs');",
    "const { JSDOM, VirtualConsole } = require('jsdom');",
    'const vc = new VirtualConsole(); vc.on(\'jsdomError\', () => {});',
    "const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>',",
    "  { url: 'https://www.youtube.com/watch?v=probe', runScripts: 'dangerously', virtualConsole: vc });",
    'dom.window.eval(fs.readFileSync(process.argv[1], \'utf8\'));',
    'const core = (dom.window.__ytTimeSort || {}).core || {};',
    'const out = {};',
    'const bad = process.argv[2];',
    'for (const [k, args] of Object.entries({ parseSp: [bad], mergeSp: [bad], isUploadSort: [bad] })) {',
    '  try { out[k] = String(typeof core[k] === \'function\' ? core[k].apply(null, args) : \'<missing>\'); }',
    '  catch (e) { out[k] = \'THROW:\' + ((e && e.message) || e); }',
    '}',
    'console.log(\'PROBE:\' + JSON.stringify(out));',
    'dom.window.close();',
  ].join('\n');
  const res = spawnSync(process.execPath, ['--max-old-space-size=256', '-e', childCode, SCRIPT_PATH, MALFORMED_SP], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 8000,
  });
  const timedOut = !!(res.error && res.error.code === 'ETIMEDOUT') || res.signal === 'SIGTERM';
  const line = String(res.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('PROBE:')).pop();
  let report = null;
  if (!timedOut && res.status === 0 && line) {
    try { report = JSON.parse(line.slice('PROBE:'.length)); } catch { report = null; }
  }
  return { timedOut, status: res.status, signal: res.signal, stderr: String(res.stderr || ''), report };
}

// ---------- jsdom 装载 ----------
/** 让 storage 抛异常，验证脚本降级到内存缓存而非崩溃。 */
function denyStorage(win) {
  for (const name of ['localStorage', 'sessionStorage']) {
    Object.defineProperty(win, name, { configurable: true, get() { throw new Error('storage blocked'); } });
  }
}

/**
 * 起一个 jsdom 窗口并执行用户脚本。
 * @param {object} opts
 * @param {string} [opts.url]       页面地址
 * @param {string} [opts.body]      body 内的 HTML
 * @param {object} [opts.seed]      写入 localStorage 的初始键值（在脚本执行前）
 * @param {boolean} [opts.denyStore] 让 storage API 抛异常
 * @param {boolean} [opts.atDocumentStart] 在 beforeParse（真正的 document-start）里执行脚本
 * @param {(win:any, state:any)=>void} [opts.probe] atDocumentStart 时脚本执行后的探针
 */
function boot(opts = {}) {
  const { url = SEARCH_URL, body = '', seed = null, denyStore = false, atDocumentStart = false, probe = null } = opts;
  const virtualConsole = new VirtualConsole();
  // jsdom 未实现页面跳转（location.replace），脚本触发时只记录不抛错，这里静默
  virtualConsole.on('jsdomError', () => {});
  const state = {};
  const dom = new JSDOM('<!doctype html><html><head></head><body>' + body + '</body></html>', {
    url,
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(win) {
      if (denyStore) denyStorage(win);
      if (seed) for (const [k, v] of Object.entries(seed)) win.localStorage.setItem(k, v);
      if (atDocumentStart) {
        win.eval(CODE);
        if (probe) probe(win, state);
      }
    },
  });
  if (!atDocumentStart) dom.window.eval(CODE);
  return dom;
}

const apiOf = (dom) => dom.window.__ytTimeSort;
const coreOf = (dom) => (apiOf(dom) && apiOf(dom).core) || {};
// 缺函数时降级为占位函数，保证逐项报告差异而不是中途崩溃（真实实现应全部存在）
const asFn = (f, fallback) => (typeof f === 'function' ? f : () => fallback);
const callCore = (dom, name, args, fallback) => {
  const f = coreOf(dom)[name];
  return typeof f === 'function' ? f.apply(null, args || []) : fallback;
};
const callApi = (dom, name, fallback) => {
  const f = apiOf(dom) && apiOf(dom)[name];
  return typeof f === 'function' ? f() : fallback;
};

// ---------- DOM 片段工具 ----------
const link = (id) => '<a id="thumbnail" href="/watch?v=' + id + '"></a>';
const meta = (age) => (age == null ? '' : '<div id="metadata-line"><span>' + age + '</span></div>');
const card = (id, age, tag = 'ytd-video-renderer') =>
  '<' + tag + ' data-id="' + id + '">' + link(id) + meta(age) + '</' + tag + '>';
const richCard = (outerId, innerId, age) =>
  '<ytd-rich-item-renderer data-id="' + outerId + '"><ytd-video-renderer data-id="' + innerId + '">' +
  link(innerId) + meta(age) + '</ytd-video-renderer></ytd-rich-item-renderer>';
const ids = (root) => [...root.children].map((el) => el.getAttribute('data-id'));
const idList = (root) => ids(root).join(',');

// parseSp 返回值形状容错：数组或 { fields: [] }
const spFields = (res) => {
  if (Array.isArray(res)) return res;
  if (res && Array.isArray(res.fields)) return res.fields;
  return null;
};
const fieldNums = (res) => {
  const f = spFields(res);
  return f ? f.map((x) => x && x.f).join(',') : null;
};

async function main() {
  // ======================================================================
  // 1. 装载、document-start、storage 降级、公开 API 形状
  // ======================================================================
  const dom = boot({ body: '<div id="contents">' + card('V1', '2 days ago') + '</div>' });
  const api = apiOf(dom);
  ok(!!api && typeof api === 'object', 'window.__ytTimeSort 已公开');
  eq(api && api.version, '2.1.0', 'version 为 2.1.0');

  for (const name of ['sortLoaded', 'diagnose', 'goSorted', 'isChannelSearchPage']) {
    eq(typeof (api && api[name]), 'function', '顶层函数 ' + name);
  }
  const core = coreOf(dom);
  for (const name of ['parseAge', 'orderAges', 'isUploadSort', 'mergeSp', 'parseSp', 'buildSortedUrl', 'collect', 'reorder', 'sortAll']) {
    eq(typeof core[name], 'function', 'core.' + name);
  }

  // document-start：文档尚无 body 时脚本已完成初始化，API 立即可用（靠 MutationObserver 等 body）
  let startState = null;
  const startDom = boot({
    url: SEARCH_URL,
    atDocumentStart: true,
    probe(win) {
      startState = { body: win.document.body, api: typeof win.__ytTimeSort, core: !!(win.__ytTimeSort && win.__ytTimeSort.core) };
    },
  });
  ok(!!startState && startState.body === null, 'document-start 执行时还没有 body', startState && 'body=' + startState.body);
  ok(!!startState && startState.api === 'object' && startState.core, 'document-start 时 API 已就绪', show(startState));
  await sleep(450);
  ok(!!startDom.window.document.getElementById('yt-time-sort-panel'), 'body 就绪后自动挂载面板（MutationObserver 路径）');
  startDom.window.close();

  // storage 抛异常：降级到内存，核心逻辑照常
  const denyDom = boot({ body: '<div id="contents">' + card('V1', '2 days ago') + '</div>', denyStore: true });
  ok(!!apiOf(denyDom), 'storage 被拒时脚本仍完成初始化');
  eq(callCore(denyDom, 'mergeSp', [''], null), 'CAI=', 'storage 被拒时 core.mergeSp 仍可用');
  denyDom.window.close();

  // 顶层对象应为只读快照，避免页面脚本改写
  ok(Object.isFrozen(api) || Object.isFrozen(api.core), '公开 API 为冻结对象');

  // ======================================================================
  // 2. parseAge / orderAges
  // ======================================================================
  const parseAge = asFn(core.parseAge, undefined);
  const orderAges = asFn(core.orderAges, []);

  const AGE_CASES = [
    // 英文 + 前缀/后缀混排（播放量、Streamed、Premiered）
    ['3 days ago', 259200],
    ['Streamed 3 days ago', 259200],
    ['Premiered 5 hours ago', 18000],
    ['2 hours ago', 7200],
    ['45 seconds ago', 45],
    ['15 minutes ago', 900],
    ['2 weeks ago', 1209600],
    ['1 month ago', 2592000],
    ['1 year ago', 31536000],
    // m.youtube.com 混合文案：播放量在时间两侧
    ['10K views · 2 hours ago', 7200],
    ['2 hours ago · 10K views', 7200],
    // 简体中文
    ['3天前', 259200],
    ['2小时前', 7200],
    ['5分钟前', 300],
    ['1周前', 604800],
    ['2个月前', 5184000],
    ['1年前', 31536000],
    // 繁体中文
    ['3 週前', 1814400],
    ['1 個月前', 2592000],
    ['2 小時前', 7200],
    ['5 分鐘前', 300],
    ['3 天前', 259200],
    // 日文
    ['2 時間前', 7200],
    ['3 日前', 259200],
    ['1 週間前', 604800],
    ['2 か月前', 5184000],
    // 韩文
    ['3일 전', 259200],
    ['2시간 전', 7200],
    ['1년 전', 31536000],
    ['5분 전', 300],
    // 德文 / 法文 / 西班牙文
    ['vor 3 Tagen', 259200],
    ['vor 2 Stunden', 7200],
    ['il y a 3 jours', 259200],
    ['il y a 2 heures', 7200],
    ['hace 3 días', 259200],
    ['hace 2 horas', 7200],
    // 全角数字 / 全角字母 / NBSP / 特殊空格
    ['２小时前', 7200],
    ['３ｄａｙｓ ａｇｏ', 259200],
    ['2\u00a0hours\u00a0ago', 7200],
    ['2\u202fhours\u202fago', 7200],
  ];
  for (const [text, want] of AGE_CASES) eq(parseAge(text), want, 'parseAge(' + show(text) + ')');

  const NOW_CASES = [
    ['刚刚', 60],
    ['剛剛', 60],
    ['just now', 60],
    ['today', 60],
    ['今天', 60],
    ['yesterday', 86400],
    ['昨天', 86400],
    ['昨日', 86400],
    ['어제', 86400],
  ];
  for (const [text, want] of NOW_CASES) eq(parseAge(text), want, 'parseAge(' + show(text) + ')');

  const LIVE_CASES = ['LIVE', '直播', '正在直播', '首播', 'Scheduled', 'Upcoming', '配信予定'];
  for (const text of LIVE_CASES) eq(parseAge(text), -1, 'parseAge(' + show(text) + ') 视为直播/待播');

  const NULL_CASES = ['', null, undefined, 'hello world', '订阅', '12', '1.2K views', '观看 10K 次', '12 views'];
  for (const text of NULL_CASES) eq(parseAge(text), null, 'parseAge(' + show(text) + ') 无法识别');

  // orderAges：null / 直播排后，不修改入参
  const unsorted = [{ id: 'a', age: 5 }, { id: 'b', age: null }, { id: 'c', age: -1 }, { id: 'd', age: 2 }];
  const sorted = orderAges(unsorted);
  eq(sorted.map((x) => x.id).join(','), 'c,d,a,b', 'orderAges 新→旧，null 垫底');
  eq(unsorted.map((x) => x.id).join(','), 'a,b,c,d', 'orderAges 不修改入参');
  eq(orderAges([]).length, 0, 'orderAges 空数组');

  // ======================================================================
  // 3. sp protobuf：isUploadSort / parseSp / mergeSp / buildSortedUrl
  // ======================================================================
  const isUploadSort = asFn(core.isUploadSort, false);
  const mergeSp = asFn(core.mergeSp, null);
  const parseSp = asFn(core.parseSp, null);
  const buildSortedUrl = asFn(core.buildSortedUrl, null);

  // 空 sp → 只写入 field1=2
  eq(mergeSp(''), 'CAI=', 'mergeSp("") → CAI=');
  eq(mergeSp('', 2), 'CAI=', 'mergeSp("", 2) → CAI=');
  eq(isUploadSort(''), false, 'isUploadSort("") → false');
  eq(isUploadSort('CAI='), true, 'isUploadSort(CAI=) → true');
  eq(isUploadSort('CAM='), false, 'isUploadSort(CAM=) → false');

  // 只改 field1，已有 field1 值被替换（不重复）
  eq(mergeSp('CAM='), 'CAI=', 'mergeSp 覆盖既有 field1（CAM= → CAI=）');
  eq(mergeSp('CAMSAgcB'), 'CAISAgcB', 'mergeSp 改 field1 并保留 field2 筛选');
  eq(mergeSp('EgIHAQ=='), 'CAISAgcB', 'mergeSp 补 field1 并保留 field2 筛选');
  eq(isUploadSort('CAMSAgcB'), false, 'isUploadSort 对 field1=3 返回 false');
  eq(isUploadSort('CAISAgcB'), true, 'isUploadSort 对 field1=2 + field2 返回 true');

  // 多字节 field tag（field 17：0x88 0x01）原样透传
  eq(mergeSp('iAEC'), 'CAKIAQI=', 'mergeSp 透传多字节 tag（field 17）');
  eq(fieldNums(parseSp('iAEC')), '17', 'parseSp 正确解析多字节 tag（field 17）');
  eq(isUploadSort('iAEC'), false, 'isUploadSort 不受多字节 tag 影响');

  // P0 畸形：负长度 varint（EoCAgIAI = 12 80 80 80 80 08）必须安全返回 null，不崩溃也不死循环。
  // 旧实现会因此进入近 20 亿次循环，所以这一组放到带超时的子进程里跑，失败时只报告不拖垮整套测试。
  const probe = malformedSpProbe();
  ok(!probe.timedOut, '负长度 varint 不引发死循环（8s 内结束）', probe.signal ? 'signal=' + probe.signal : '');
  ok(!!probe.report, '畸形 sp 探针子进程正常退出', 'status=' + probe.status + (probe.stderr ? ' stderr=' + probe.stderr.slice(0, 160) : ''));
  if (probe.report) {
    eq(probe.report.parseSp, 'null', 'parseSp 对负长度 varint 返回 null');
    eq(probe.report.mergeSp, 'null', 'mergeSp 对负长度 varint 返回 null');
    eq(probe.report.isUploadSort, 'false', 'isUploadSort 对畸形 sp 返回 false');
  } else {
    // 子进程没跑通也补齐同样的断言名，保证计数与报告一致
    ok(false, 'parseSp 对负长度 varint 返回 null（子进程未给出结果）');
    ok(false, 'mergeSp 对负长度 varint 返回 null（子进程未给出结果）');
    ok(false, 'isUploadSort 对畸形 sp 返回 false（子进程未给出结果）');
  }

  // 畸形 base64：非法字符 / 4n+1 长度 → 拒绝（null），而不是跳过后错位解码
  eq(parseSp('CA!I'), null, 'parseSp 拒绝含非法字符的 base64（CA!I）');
  eq(parseSp('C'), null, 'parseSp 拒绝 4n+1 长度 base64（C）');
  eq(parseSp('CAIAB'), null, 'parseSp 拒绝 4n+1 长度 base64（CAIAB）');
  eq(mergeSp('CA!I'), null, 'mergeSp 拒绝含非法字符的 base64（CA!I）');
  eq(isUploadSort('CA!I'), false, 'isUploadSort 对畸形 base64 返回 false');

  // 合法 sp 正常解析出字段
  eq(fieldNums(parseSp('CAISAgcB')), '1,2', 'parseSp 解析 field1+field2');
  const emptyFields = spFields(parseSp(''));
  ok(parseSp('') === null || (emptyFields && emptyFields.length === 0), 'parseSp("") 为空字段（[] 或 null）');

  // '+' 在 query 里会变成空格，读取时必须还原
  const fromQuery = new URL(SEARCH_URL + '&sp=CAISAgA+').searchParams.get('sp');
  eq(fromQuery, 'CAISAgA ', 'URLSearchParams 把 + 还原成空格（前置条件）');
  eq(isUploadSort(fromQuery), true, 'isUploadSort 兼容空格化的 +');
  eq(mergeSp(fromQuery), 'CAISAgA+', 'mergeSp 把空格还原成 +');
  eq(isUploadSort('CAISAgA+'), true, 'isUploadSort 处理原始 +');

  // 双层 URL 编码
  eq(isUploadSort(encodeURIComponent(encodeURIComponent('CAI='))), true, 'isUploadSort 兼容双层 URL 编码');
  eq(mergeSp('CAI%253D'), 'CAI=', 'mergeSp 兼容双层 URL 编码');
  eq(mergeSp(encodeURIComponent('CAI=')), 'CAI=', 'mergeSp 兼容单层 URL 编码');

  // 通道内搜索判定
  const isChannelSearchPage = asFn(api && api.isChannelSearchPage, false);
  eq(isChannelSearchPage('https://www.youtube.com/@someone/search?query=js'), true, '频道内搜索页识别（/@user/search）');
  eq(isChannelSearchPage(SEARCH_URL), false, '全局搜索结果页不算频道内搜索');
  eq(isChannelSearchPage(WATCH_URL), false, '观看页不算搜索页');

  // buildSortedUrl：默认（未开强制）只在没有 sp 时补 sp
  const built = buildSortedUrl(SEARCH_URL);
  ok(typeof built === 'string' && built !== '', 'buildSortedUrl 对无 sp 搜索页返回目标地址', show(built));
  if (typeof built === 'string') {
    const bu = new URL(built);
    eq(bu.searchParams.get('sp'), 'CAI=', 'buildSortedUrl 写入 sp=CAI=');
    eq(bu.searchParams.get('search_query'), 'test', 'buildSortedUrl 保留 search_query');
  }
  eq(buildSortedUrl('https://www.youtube.com/results?search_query=test&sp=CAI%3D'), null, '已是时间排序 → 不跳转');
  eq(buildSortedUrl('https://www.youtube.com/results?search_query=test&sp=EgIHAQ%3D%3D'), null, '已有其它筛选且未开强制 → 不覆盖');
  eq(buildSortedUrl(WATCH_URL), null, '非搜索页 → 不跳转');
  eq(buildSortedUrl('https://www.youtube.com/results?sp=CAI%3D'), null, '无关键词 → 不跳转');
  const mobileBuilt = buildSortedUrl('https://m.youtube.com/results?search_query=test');
  ok(typeof mobileBuilt === 'string' && mobileBuilt.includes('m.youtube.com'), 'm.youtube.com 搜索页也能生成目标地址', show(mobileBuilt));

  // 开启「强制」：覆盖已有筛选的排序字段，但保留筛选本身
  const forceDom = boot({ seed: { 'ytTimeSort:force': '1' } });
  const forced = callCore(forceDom, 'buildSortedUrl', ['https://www.youtube.com/results?search_query=test&sp=EgIHAQ%3D%3D'], null);
  ok(typeof forced === 'string' && forced !== '', '强制模式下覆盖已有 sp', show(forced));
  if (typeof forced === 'string') {
    const fu = new URL(forced);
    eq(fu.searchParams.get('sp'), 'CAISAgcB', '强制模式保留 field2 筛选、只改排序字段');
  }
  forceDom.window.close();

  // ======================================================================
  // 4. DOM：collect / reorder / sortAll
  // ======================================================================
  // 4.1 嵌套卡片不重复计数
  const nestedDom = boot({
    url: WATCH_URL,
    body: '<div id="contents">' + richCard('R1', 'V1', '2 days ago') + '</div>',
  });
  const nestedItems = callCore(nestedDom, 'collect', [], []);
  eq(Array.isArray(nestedItems) ? nestedItems.length : -1, 1, 'collect 对嵌套卡片只计一次');
  ok(!!nestedItems[0] && nestedItems[0].el.getAttribute('data-id') === 'R1', 'collect 保留外层容器节点', nestedItems[0] && nestedItems[0].el.getAttribute('data-id'));
  eq(nestedItems[0] && nestedItems[0].age, 172800, 'collect 解析卡片时间');
  const nestedResult = callCore(nestedDom, 'sortAll', [], {});
  eq(nestedResult.total, 1, 'sortAll 嵌套卡片不重复计数（total）');
  eq(nestedResult.count, 0, 'sortAll 单卡组不重排（count=0）');
  eq(nestedResult.ok, false, 'sortAll 无可排序容器时 ok=false');
  nestedDom.window.close();

  // 4.2 无 watch 链接的卡片不算结果
  const noLinkDom = boot({
    url: WATCH_URL,
    body: '<div id="contents"><ytd-video-renderer data-id="X"><div id="metadata-line"><span>2 days ago</span></div></ytd-video-renderer>' + card('V1', '1 day ago') + '</div>',
  });
  const noLinkItems = callCore(noLinkDom, 'collect', [], []);
  eq(noLinkItems.length, 1, 'collect 忽略没有 watch 链接的卡片');
  eq(noLinkItems[0] && noLinkItems[0].el.getAttribute('data-id'), 'V1', 'collect 只收有效卡片');
  noLinkDom.window.close();

  // 4.3 非连续兄弟节点：广告/货架保持原索引，视频填回视频槽位
  const slotBody =
    '<div id="contents">' +
    card('V1', '3 days ago') +
    card('V2', '1 day ago') +
    '<ytd-ad-slot-renderer data-id="AD"></ytd-ad-slot-renderer>' +
    card('V3', '5 days ago') +
    card('V4', '2 days ago') +
    '<ytd-shelf-renderer data-id="SHELF"></ytd-shelf-renderer>' +
    '</div>';
  const slotDom = boot({ url: WATCH_URL, body: slotBody });
  const slotWin = slotDom.window;
  const slotContents = slotWin.document.getElementById('contents');
  eq(idList(slotContents), 'V1,V2,AD,V3,V4,SHELF', '重排前顺序（前置条件）');
  const slotResult = callCore(slotDom, 'sortAll', [], {});
  eq(idList(slotContents), 'V2,V4,AD,V1,V3,SHELF', '重排后视频按新→旧填入原视频槽位');
  eq(ids(slotContents)[2], 'AD', '广告保持原索引 2');
  eq(ids(slotContents)[5], 'SHELF', '货架保持原索引 5');
  eq(slotResult.ok, true, 'sortAll 在有可排序容器时 ok=true');
  eq(slotResult.total, 4, 'sortAll total 为视频卡片数');
  eq(slotResult.dated, 4, 'sortAll dated 为有时间文案的卡片数');
  eq(slotResult.count, 4, 'sortAll count 为实际参与重排的卡片数');
  eq(slotResult.moved, 4, 'sortAll moved 为位置真正变化的条目数（4 条全部换位）');
  // 再次执行应无变动
  const again = callCore(slotDom, 'sortAll', [], {});
  eq(again.moved, 0, '已同序时 moved=0');
  eq(idList(slotContents), 'V2,V4,AD,V1,V3,SHELF', '已同序时不搬动节点');
  slotDom.window.close();

  // 4.4 部分变动计数：只有 2 条换位
  const partialDom = boot({
    url: WATCH_URL,
    body: '<div id="contents">' + card('P1', '1 day ago') + '<ytd-ad-slot-renderer data-id="AD"></ytd-ad-slot-renderer>' + card('P2', '3 days ago') + card('P3', '2 days ago') + '</div>',
  });
  const partialContents = partialDom.window.document.getElementById('contents');
  const partialResult = callCore(partialDom, 'sortAll', [], {});
  eq(idList(partialContents), 'P1,AD,P3,P2', '部分乱序时正确重排');
  eq(partialResult.moved, 2, 'partial moved=2（P2/P3 换位，P1 未动）');
  eq(partialResult.count, 3, 'partial count=3');
  partialDom.window.close();

  // 4.5 无法解析时间的卡片（age=null）排在最后
  const liveDom = boot({
    url: WATCH_URL,
    body: '<div id="contents">' + card('N1', null) + card('N2', '2 days ago') + card('N3', '10 hours ago') + '</div>',
  });
  const liveContents = liveDom.window.document.getElementById('contents');
  callCore(liveDom, 'sortAll', [], {});
  eq(idList(liveContents), 'N3,N2,N1', '无时间文案的卡片排到最后');
  eq(callCore(liveDom, 'collect', [], []).filter((it) => it.age !== null).length, 2, '无时间文案的卡片 age 为 null');
  liveDom.window.close();

  // 4.6 #secondary（右侧推荐）被排除
  const secDom = boot({
    url: WATCH_URL,
    body:
      '<div id="primary"><div id="contents">' + card('A1', '5 days ago') + card('A2', '1 day ago') + '</div></div>' +
      '<div id="secondary"><div id="secondary-contents">' + card('B1', '5 days ago') + card('B2', '1 day ago') + '</div></div>',
  });
  const secWin = secDom.window;
  const secResult = callCore(secDom, 'sortAll', [], {});
  eq(idList(secWin.document.getElementById('contents')), 'A2,A1', '#primary 内正常重排');
  eq(idList(secWin.document.getElementById('secondary-contents')), 'B1,B2', '#secondary 内不重排');
  eq(secResult.count, 2, '#secondary 不计入 count');
  eq(secResult.total, 2, 'collect 已直接排除 #secondary 侧栏卡片（total=2）');
  secDom.window.close();

  // 4.7 移动端右侧推荐容器被排除
  const ytmDom = boot({
    url: 'https://m.youtube.com/watch?v=abc',
    body:
      '<div id="contents">' + card('M1', '5 days ago') + card('M2', '1 day ago') + '</div>' +
      '<ytm-single-column-watch-next-results-renderer id="next"><div id="next-contents">' + card('N1', '5 days ago') + card('N2', '1 day ago') + '</div></ytm-single-column-watch-next-results-renderer>',
  });
  const ytmWin = ytmDom.window;
  const ytmResult = callCore(ytmDom, 'sortAll', [], {});
  eq(idList(ytmWin.document.getElementById('contents')), 'M2,M1', '移动端主列表正常重排');
  eq(idList(ytmWin.document.getElementById('next-contents')), 'N1,N2', 'ytm 右侧推荐容器不重排');
  eq(ytmResult.count, 2, 'ytm 右侧推荐不计入 count');
  ytmDom.window.close();

  // 4.8 diagnose 输出结构
  const diagDom = boot({
    url: SEARCH_URL,
    body: '<div id="contents">' + card('D1', '3 days ago') + card('D2', '1 day ago') + '</div>',
  });
  const diag = callApi(diagDom, 'diagnose', {});
  eq(diag && diag.version, '2.1.0', 'diagnose 报告 version');
  eq(diag && diag.itemsFound, 2, 'diagnose 报告卡片数');
  eq(diag && diag.itemsWithAge, 2, 'diagnose 报告有时间卡片数');
  eq(diag && diag.containers, 1, 'diagnose 报告容器数');
  ok(Array.isArray(diag && diag.sample), 'diagnose 提供 sample 样本');
  const loaded = callApi(diagDom, 'sortLoaded', {});
  eq(loaded && loaded.ok, true, 'sortLoaded 返回重排结果');
  eq(idList(diagDom.window.document.getElementById('contents')), 'D2,D1', 'sortLoaded 实际重排了页面');
  diagDom.window.close();

  // ======================================================================
  // 5. 面板：挂载条件与收起行为
  // ======================================================================
  const panelDom = boot({
    url: SEARCH_URL,
    body: '<div id="contents">' + card('V1', '3 days ago') + card('V2', '1 day ago') + '</div>',
  });
  const pWin = panelDom.window;
  await sleep(450);
  const panel = pWin.document.getElementById('yt-time-sort-panel');
  ok(!!panel, '搜索结果页自动挂载面板');
  ok(!!pWin.document.getElementById('yt-time-sort-style'), '面板样式只注入一次（id 标记）');
  const buttons = panel ? [...panel.querySelectorAll('button')].map((b) => b.textContent) : [];
  eq(buttons.join('|'), '按时间排|重排已加载|诊断|×', '面板按钮齐全');
  eq(panel ? panel.querySelectorAll('input[type="checkbox"]').length : -1, 2, '面板含「自动」「强制」两个开关');
  ok(!!panel && !!panel.querySelector('.status'), '面板含状态提示区');

  // 「重排已加载」按钮真的重排页面
  const contents = pWin.document.getElementById('contents');
  const localBtn = [...panel.querySelectorAll('button')].find((b) => b.textContent === '重排已加载');
  if (localBtn) localBtn.click();
  eq(idList(contents), 'V2,V1', '点击「重排已加载」后页面按时间重排');
  ok(/已重排/.test((panel.querySelector('.status') || {}).textContent || ''), '状态区提示重排结果', (panel.querySelector('.status') || {}).textContent);

  // 「诊断」按钮输出诊断摘要
  const diagBtn = [...panel.querySelectorAll('button')].find((b) => b.textContent === '诊断');
  if (diagBtn) diagBtn.click();
  ok(/诊断已输出/.test((panel.querySelector('.status') || {}).textContent || ''), '点击「诊断」后状态区提示已输出');

  // 「×」收起后面板移除
  const hideBtn = [...panel.querySelectorAll('button')].find((b) => b.textContent === '×');
  if (hideBtn) hideBtn.click();
  eq(pWin.document.getElementById('yt-time-sort-panel'), null, '点击「×」后面板被移除');

  // 同一 URL 再次触发导航：不自动重建
  pWin.dispatchEvent(new pWin.Event('yt-navigate-finish'));
  await sleep(450);
  eq(pWin.document.getElementById('yt-time-sort-panel'), null, '收起后同 URL 导航不重建面板');

  // 换到另一个搜索 URL：面板重新出现
  pWin.history.pushState({}, '', '/results?search_query=other');
  await sleep(450);
  ok(!!pWin.document.getElementById('yt-time-sort-panel'), '换到新搜索 URL 后面板重新挂载');
  panelDom.window.close();

  // 非搜索页不挂载
  const watchDom = boot({ url: WATCH_URL, body: '<div id="contents">' + card('V1', '2 days ago') + '</div>' });
  await sleep(450);
  eq(watchDom.window.document.getElementById('yt-time-sort-panel'), null, '非搜索页不挂载面板');
  watchDom.window.close();

  // 从搜索页跳到观看页：面板应被移除
  const leaveDom = boot({ url: SEARCH_URL, body: '<div id="contents">' + card('V1', '2 days ago') + '</div>' });
  await sleep(450);
  ok(!!leaveDom.window.document.getElementById('yt-time-sort-panel'), '离开前搜索页面板存在（前置条件）');
  leaveDom.window.history.pushState({}, '', '/watch?v=abc');
  await sleep(450);
  eq(leaveDom.window.document.getElementById('yt-time-sort-panel'), null, '导航到非搜索页后面板移除');
  leaveDom.window.close();

  // ======================================================================
  // 6. 性能微基准（只打印实测值，不做硬性阈值以免机器差异误判）
  // ======================================================================
  const perfDom = boot({ url: WATCH_URL, body: '' });
  const perfParse = asFn(coreOf(perfDom).parseAge, null);
  const parseInputs = [];
  for (let i = 0; i < 1000; i += 1) parseInputs.push((i % 60) + ' days ago');
  let t0 = process.hrtime.bigint();
  let parseHits = 0;
  for (const text of parseInputs) if (perfParse(text) !== null) parseHits += 1;
  let parseMs = Number(process.hrtime.bigint() - t0) / 1e6;
  eq(parseHits, 1000, '1000 次 parseAge 全部解析成功');
  process.stdout.write('[PERF] parseAge ×1000: ' + parseMs.toFixed(2) + ' ms（含 JS 循环开销，缓存命中）\n');

  // 1000 个互不相同的文案，绕开内部缓存，测真实解析开销
  const uniqueInputs = [];
  for (let i = 1; i <= 1000; i += 1) uniqueInputs.push('Streamed ' + i + ' hours ago');
  t0 = process.hrtime.bigint();
  let uniqueHits = 0;
  for (const text of uniqueInputs) if (perfParse(text) === 3600 * Number(text.split(' ')[1])) uniqueHits += 1;
  parseMs = Number(process.hrtime.bigint() - t0) / 1e6;
  eq(uniqueHits, 1000, '1000 条不重复文案解析结果正确');
  process.stdout.write('[PERF] parseAge ×1000（无缓存）: ' + parseMs.toFixed(2) + ' ms\n');

  // 200 张卡（150 视频 + 50 广告混排）重排
  const perfCards = [];
  for (let i = 0; i < 200; i += 1) {
    if (i % 4 === 3) perfCards.push('<ytd-ad-slot-renderer data-id="AD' + i + '"></ytd-ad-slot-renderer>');
    else perfCards.push(card('V' + i, ((i * 7) % 180) + ' days ago'));
  }
  const perfDom2 = boot({ url: WATCH_URL, body: '<div id="contents">' + perfCards.join('') + '</div>' });
  const perfContents = perfDom2.window.document.getElementById('contents');
  t0 = process.hrtime.bigint();
  const perfResult = callCore(perfDom2, 'sortAll', [], {});
  const sortMs = Number(process.hrtime.bigint() - t0) / 1e6;
  ok(perfResult && perfResult.ok === true, '200 张卡 sortAll 返回 ok=true');
  eq(perfResult && perfResult.total, 150, '200 张卡中识别出 150 张视频卡');
  eq(perfResult && perfResult.count, 150, 'count 与视频卡数一致');
  eq(perfContents.children.length, 200, '重排后节点数量不变（广告仍在）');
  const perfIds = ids(perfContents);
  ok(perfIds.filter((x) => x.indexOf('AD') === 0).length === 50, '50 个广告节点全部保留');
  process.stdout.write('[PERF] sortAll ×150 视频卡（200 节点混排）: ' + sortMs.toFixed(2) + ' ms\n');
  perfDom2.window.close();
  perfDom.window.close();

  // ======================================================================
  // 汇总
  // ======================================================================
  dom.window.close();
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

main().catch((e) => {
  process.stdout.write('测试框架异常：' + ((e && e.stack) || e) + '\n');
  process.exit(1);
});
