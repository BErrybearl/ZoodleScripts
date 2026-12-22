/**
 * 边界 / 安全回归 + 性能微基准
 *
 * 两部分：
 *   1. 边界与安全：SSRF、导出 HTML 净化、HTML→Markdown 边界、
 *      Markdown/YAML 注入、元数据与日期、快捷键容错。
 *   2. 性能：大 DOM 的启发式提取、大正文 html2md、重复图片去重与 ZIP 打包。
 *
 * 使用共享 test-harness（jsdom 离线运行），不联网、不写仓库外状态。
 * 任一项失败或测试项数量不符时以退出码 1 结束。
 */
'use strict';

const assert = require('node:assert/strict');
const { crc32 } = require('node:zlib');
const { performance } = require('node:perf_hooks');
const { makeHarness } = require('./test-harness');

const EXPECTED_TESTS = 30;

// 足够长的正文，保证语义选择器（article）能稳定命中
const TEXT = '边界与安全测试正文讨论提取范围、图片本地化和导出净化，确保内容长度足够。'.repeat(8);
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');

let pass = 0;
let fail = 0;
let total = 0;

function statusText(h) {
  const el = h.w.document.querySelector('#uclip-status');
  return el ? el.textContent : '';
}

async function test(name, fn) {
  total++;
  try {
    await fn();
    pass++;
    console.log('PASS  ' + name);
  } catch (e) {
    fail++;
    const detail = String((e && e.message) || e).split('\n').join('\n      ');
    console.log('FAIL  ' + name + '\n      ' + detail);
  }
}

function imageBytes(length) {
  const bytes = new Uint8Array(length);
  let seed = 0x12345678;
  for (let i = 0; i < bytes.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    bytes[i] = (seed >>> 24) & 0xff;
  }
  bytes.set(PNG.subarray(0, 8), 0);
  return bytes;
}

function imageOK(details) {
  assert.equal(details.responseType, 'blob');
  details.onload({
    status: 200,
    response: new Blob([PNG], { type: 'image/png' }),
    responseHeaders: 'content-type: image/png'
  });
}

async function capture(html, opts, fn) {
  const h = makeHarness(html, opts || {});
  try {
    await h.api.clip(opts && opts.mode);
    const result = h.api.getLastClip();
    assert.ok(result, '剪藏未产出结果：' + (statusText(h) || '无状态提示'));
    return await fn(h, result);
  } finally {
    h.close();
  }
}

async function exportedHtml(h) {
  await h.export();
  const file = h.downloads.find(item => item.name.endsWith('.html'));
  assert.ok(file, '导出结果应包含 HTML，实际：' + h.downloads.map(item => item.name).join('、'));
  return await file.blob.text();
}

/** 从一段 Markdown 中取出 [label](...) 的目标地址，兼容 <...>、反斜杠转义和括号配对 */
function linkDestination(md, label) {
  const needle = '[' + label + '](';
  const start = md.indexOf(needle);
  assert.ok(start >= 0, '未找到链接：' + label + '，实际：' + JSON.stringify(md));
  let depth = 0;
  let raw = '';
  for (let i = start + needle.length; i < md.length; i++) {
    const ch = md[i];
    if (ch === '\\' && i + 1 < md.length) { raw += ch + md[++i]; continue; }
    if (ch === '(') { depth++; raw += ch; continue; }
    if (ch === ')') {
      if (depth === 0) break;
      depth--;
      raw += ch;
      continue;
    }
    raw += ch;
  }
  let target = raw.trim();
  if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1);
  return target.replace(/\\([()])/g, '$1').replace(/%28/gi, '(').replace(/%29/gi, ')');
}

async function readZip(blob) {
  const data = Buffer.from(await blob.arrayBuffer());
  const files = new Map();
  let offset = 0;
  while (data.readUInt32LE(offset) === 0x04034b50) {
    const length = data.readUInt32LE(offset + 18);
    const nameLength = data.readUInt16LE(offset + 26);
    const extraLength = data.readUInt16LE(offset + 28);
    const name = data.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
    const start = offset + 30 + nameLength + extraLength;
    const entry = data.subarray(start, start + length);
    assert.equal(crc32(entry), data.readUInt32LE(offset + 14), 'ZIP CRC 不匹配：' + name);
    files.set(name, entry);
    offset = start + length;
  }
  assert.equal(data.readUInt32LE(offset), 0x02014b50, '缺少 ZIP 中央目录');
  assert.equal(data.readUInt32LE(data.length - 22), 0x06054b50, '缺少 ZIP 结束记录');
  assert.equal(data.readUInt16LE(data.length - 12), files.size, 'ZIP 条目数不一致');
  return files;
}

/* ================================================================== *
 *  一、SSRF 防护：拦截 GM_xmlhttpRequest 观察是否发起请求
 * ================================================================== */

function ssrfPage(url) {
  return '<article><h1>私网图片拦截</h1><p>' + TEXT + '</p><p><img src="' + url + '"></p></article>';
}

async function expectBlocked(name, url) {
  await test(name, async () => {
    const h = makeHarness(ssrfPage(url), { cfg: { imageMode: 'local', autoScroll: false } });
    try {
      await h.api.clip();
      const result = h.api.getLastClip();
      assert.ok(result, '剪藏未完成：' + statusText(h));
      assert.equal(h.requests.length, 0,
        '不应为私网地址发起 GM_xmlhttpRequest，实际：' + h.requests.map(item => item.url).join('、'));
      assert.equal(result.imageSummary.localized, 0, '私网图片不应本地化');
      assert.equal(result.assets.length, 0, '私网图片不应生成附件');
    } finally {
      h.close();
    }
  });
}

/* ================================================================== *
 *  二、HTML→Markdown 边界（纯函数，直接调用导出 API）
 * ================================================================== */

function withHtml2md(html) {
  const h = makeHarness('');
  try {
    return h.api.html2md(html);
  } finally {
    h.close();
  }
}

/* ================================================================== *
 *  三、性能构造器
 * ================================================================== */

function buildPerfPage() {
  const sentence = '性能基准段落讨论正文提取与边界处理，包含嵌套结构、链接和足够长度的文本。';
  const blocks = [];
  for (let i = 0; i < 150; i++) {
    // 每块 4 层 div，共 600 个嵌套 div，并带段落与链接
    blocks.push('<div class="blk"><div class="nest"><div class="nest"><div class="nest">' +
      '<p>第' + i + '段：' + sentence +
      '<a href="https://example.com/p/' + i + '">链接' + i + '</a></p>' +
      '</div></div></div></div>');
  }
  const noise = [];
  for (let i = 0; i < 200; i++) {
    noise.push('<div class="comment"><p>噪音评论第' + i + '条：不应进入正文。</p></div>');
  }
  return '<div id="content">' + blocks.join('') + '</div>' +
    '<div id="noise">' + noise.join('') + '</div>';
}

function buildLargeHtml() {
  const sentence = '大正文转换基准：普通文本、行内代码、链接、列表与表格混合，用于测量 HTML 到 Markdown 的耗时。';
  const parts = ['<article>'];
  for (let i = 0; i < 900; i++) {
    parts.push('<div class="p"><p>' + sentence + '第' + i + '段 ' +
      '<code>snake_case_' + i + '</code> <a href="https://example.com/p/' + i + '">链接' + i + '</a></p>');
    if (i % 50 === 0) {
      parts.push('<pre><code class="language-js">const v' + i + ' = ' + i + ';\nconsole.log(v' + i + ');</code></pre>');
    }
    if (i % 70 === 0) {
      parts.push('<table><tr><th>列A</th><th>列B</th></tr>' +
        '<tr><td>甲' + i + '</td><td>乙' + i + '</td></tr></table>');
    }
    if (i % 90 === 0) parts.push('<ul><li>要点一</li><li>要点二</li></ul>');
    parts.push('</div>');
  }
  parts.push('</article>');
  return parts.join('');
}

function buildImagePage() {
  const images = [];
  for (let i = 0; i < 10; i++) {
    images.push('<p><img src="https://img.example/dup-' + i + '.png" alt="重复图' + i + '"></p>');
  }
  return '<article><h1>图片去重基准</h1><p>' + TEXT + '</p>' + images.join('') + '</article>';
}

/* ================================================================== *
 *  运行
 * ================================================================== */

(async () => {
  console.log('=== 边界与安全回归 ===');

  // ---------- SSRF：私网 / 特殊地址 ----------
  await expectBlocked('SSRF：CGNAT 100.100.100.200 被拦截', 'http://100.100.100.200/a.png');
  await expectBlocked('SSRF：IPv6 未指定地址 [::] 被拦截', 'http://[::]/a.png');
  await expectBlocked('SSRF：IPv4 映射 IPv6 [::ffff:127.0.0.1] 被拦截', 'http://[::ffff:127.0.0.1]/a.png');
  await expectBlocked('SSRF：6to4 [2002:7f00:1::] 被拦截', 'http://[2002:7f00:1::]/a.png');
  await expectBlocked('SSRF：通配 DNS 127-0-0-1.sslip.io 被拦截', 'http://127-0-0-1.sslip.io/a.png');

  await test('SSRF：重定向 finalUrl 指向 192.168.1.1 时不本地化', async () => {
    const h = makeHarness(ssrfPage('https://img.example/redir.png'), {
      cfg: { imageMode: 'local', autoScroll: false },
      gmRequest: details => details.onload({
        status: 200,
        response: new Blob([PNG], { type: 'image/png' }),
        responseHeaders: 'content-type: image/png',
        finalUrl: 'http://192.168.1.1/x.png'
      })
    });
    try {
      await h.api.clip();
      const result = h.api.getLastClip();
      assert.ok(result, '剪藏未完成：' + statusText(h));
      assert.ok(h.requests.length >= 1, '公网入口应发出请求，才能校验重定向目标');
      assert.equal(h.requests[0].url, 'https://img.example/redir.png');
      assert.equal(result.imageSummary.localized, 0, '重定向到私网后不应采用响应');
      assert.equal(result.assets.length, 0, '重定向到私网后不应生成附件');
    } finally {
      h.close();
    }
  });

  await test('SSRF：手动 302 指向私网时不向私网发请求', async () => {
    const h = makeHarness(ssrfPage('https://img.example/redir.png'), {
      cfg: { imageMode: 'local', autoScroll: false },
      gmRequest: details => {
        assert.equal(details.redirect, 'manual', 'GM 请求应要求手动处理重定向');
        details.onload({ status: 302, responseHeaders: 'Location: http://192.168.1.1/x.png' });
      }
    });
    try {
      await h.api.clip();
      const result = h.api.getLastClip();
      assert.ok(result, '剪藏未完成：' + statusText(h));
      assert.ok(h.requests.length >= 1 && h.requests.every(item => item.url === 'https://img.example/redir.png'),
        '只能重试公网入口，内网重定向不应成为请求目标');
      assert.equal(result.imageSummary.localized, 0, '内网重定向不应本地化');
      assert.equal(result.assets.length, 0, '内网重定向不应生成附件');
    } finally {
      h.close();
    }
  });

  await test('SSRF：公网 302 逐跳校验后正常本地化', async () => {
    const h = makeHarness(ssrfPage('https://img.example/redir.png'), {
      cfg: { imageMode: 'local', autoScroll: false },
      gmRequest: details => {
        assert.equal(details.redirect, 'manual', 'GM 请求应要求手动处理重定向');
        if (details.url === 'https://img.example/redir.png') {
          details.onload({ status: 302, responseHeaders: 'Location: https://cdn.example/final.png' });
        } else if (details.url === 'https://cdn.example/final.png') {
          details.onload({
            status: 200,
            response: new Blob([PNG], { type: 'image/png' }),
            responseHeaders: 'content-type: image/png',
            finalUrl: details.url
          });
        } else {
          details.onerror();
        }
      }
    });
    try {
      await h.api.clip();
      const result = h.api.getLastClip();
      assert.ok(result, '剪藏未完成：' + statusText(h));
      assert.deepEqual(h.requests.map(item => item.url), [
        'https://img.example/redir.png',
        'https://cdn.example/final.png'
      ]);
      assert.equal(result.imageSummary.localized, 1, '逐跳校验后的公网图片应本地化');
      assert.equal(result.assets.length, 1, '应生成一个图片附件');
    } finally {
      h.close();
    }
  });

  await test('SSRF：管理器自行跟随到公网也拒绝未检查链条', async () => {
    const h = makeHarness(ssrfPage('https://img.example/redir.png'), {
      cfg: { imageMode: 'local', autoScroll: false },
      gmRequest: details => details.onload({
        status: 200,
        response: new Blob([PNG], { type: 'image/png' }),
        responseHeaders: 'content-type: image/png',
        finalUrl: 'https://cdn.example/final.png'
      })
    });
    try {
      await h.api.clip();
      const result = h.api.getLastClip();
      assert.ok(result, '剪藏未完成：' + statusText(h));
      assert.equal(result.imageSummary.localized, 0, '未逐跳检查的自动跳转不应本地化');
      assert.equal(result.assets.length, 0, '未逐跳检查的自动跳转不应生成附件');
    } finally {
      h.close();
    }
  });

  await test('SSRF：公网 HTTPS 图片正常放行', async () => {
    const h = makeHarness(ssrfPage('https://img.example/ok.png'), {
      cfg: { imageMode: 'local', autoScroll: false },
      gmRequest: imageOK
    });
    try {
      await h.api.clip();
      const result = h.api.getLastClip();
      assert.ok(result, '剪藏未完成：' + statusText(h));
      assert.equal(h.requests.length, 1, '公网图片应发起一次请求');
      assert.equal(h.requests[0].url, 'https://img.example/ok.png');
      assert.equal(result.imageSummary.localized, 1);
      assert.equal(result.assets.length, 1);
    } finally {
      h.close();
    }
  });

  // ---------- 导出 HTML 净化 ----------
  await test('XSS：href 中的 java&#x09;script: 在导出 HTML 中被清除', () => capture(
    '<article><h1>链接净化</h1><p>' + TEXT + '</p>' +
    '<p><a href="java&#x09;script:alert(1)">点我</a></p></article>',
    { cfg: { outputFormat: 'both' } },
    async (h) => {
      const html = await exportedHtml(h);
      assert.match(html, /点我/, '链接文字应保留');
      assert.doesNotMatch(html, /java\s*script\s*:/i, '可执行协议应被清除');
      assert.doesNotMatch(html, /href\s*=\s*["']\s*javascript:/i, '不应留下 javascript: 属性');
    }));

  await test('XSS：SRCDOC 大小写变体在导出 HTML 中被清除', () => capture(
    '<article><h1>属性净化</h1><p>' + TEXT + '</p>' +
    '<div SRCDOC="<script>alert(1)</script>">继续阅读这里</div></article>',
    { cfg: { outputFormat: 'both' } },
    async (h) => {
      const html = await exportedHtml(h);
      assert.match(html, /继续阅读这里/);
      assert.doesNotMatch(html, /srcdoc/i, 'SRCDOC 属性应被清除');
      assert.doesNotMatch(html, /alert\s*\(/i, 'SRCDOC 内的脚本不应保留');
    }));

  await test('XSS：内联 display:none 隐藏节点在导出 HTML 中被清除', () => capture(
    '<article><h1>隐藏节点</h1><p>' + TEXT + '</p>' +
    '<div style="padding:0;display:none"><p>隐藏垃圾节点不应进入导出内容</p></div>' +
    '<p>正常段落仍然保留</p></article>',
    { cfg: { outputFormat: 'both' } },
    async (h) => {
      const html = await exportedHtml(h);
      assert.match(html, /正常段落仍然保留/);
      assert.doesNotMatch(html, /隐藏垃圾节点/, 'display:none 的内容应被清除');
    }));

  // ---------- HTML→Markdown 边界 ----------
  await test('HTML→MD：pre 内含三反引号时围栏升级为 4 个', () => {
    const md = withHtml2md('<pre><code>const tpl = ```;\nconsole.log(tpl);</code></pre>');
    const runs = [...md.matchAll(/`{3,}/g)].map(match => match[0].length);
    assert.ok(runs.length >= 2, '应输出代码围栏，实际：' + JSON.stringify(md));
    assert.ok(Math.max(...runs) >= 4, '围栏应升级到 4 个反引号，实际：' + JSON.stringify(md));
    assert.ok(md.includes('const tpl = ```;'), '代码内容应原样保留');
  });

  await test('HTML→MD：pre 内 <br> 保留换行', () => {
    const md = withHtml2md('<pre><code>line1<br>line2<br>line3</code></pre>');
    assert.match(md, /line1\nline2\nline3/, 'pre 里的 <br> 应转为换行，实际：' + JSON.stringify(md));
  });

  await test('HTML→MD：行内 code 的 snake_case 不加反斜杠', () => {
    const md = withHtml2md('<p>变量 <code>snake_case</code> 保留。</p>');
    assert.ok(md.includes('`snake_case`'), '行内代码应保持原样，实际：' + JSON.stringify(md));
    assert.ok(!md.includes('snake\\_case'), '下划线不应被转义');
  });

  await test('HTML→MD：行内 code 的 Array<T> 不加反斜杠', () => {
    const md = withHtml2md('<p>泛型 <code>Array&lt;T&gt;</code> 保留。</p>');
    assert.ok(md.includes('`Array<T>`'), '尖括号应保持原样，实际：' + JSON.stringify(md));
    assert.ok(!md.includes('Array\\<T\\>'), '尖括号不应被转义');
  });

  await test('HTML→MD：行内 code 含双反引号时围栏升级', () => {
    const md = withHtml2md('<p>代码 <code>``x``</code> 结束。</p>');
    assert.ok(md.includes('``x``'), '代码内容应保留，实际：' + JSON.stringify(md));
    assert.match(md, /`{3,}\s*``x``\s*`{3,}/, '应使用至少 3 个反引号包裹，实际：' + JSON.stringify(md));
  });

  await test('HTML→MD：链接 href 含括号 (bar) 不破坏语法', () => {
    const md = withHtml2md('<p><a href="https://example.com/foo(bar)">链接</a></p>');
    assert.equal(linkDestination(md, '链接'), 'https://example.com/foo(bar)',
      '括号地址应可还原，实际：' + JSON.stringify(md));
  });

  await test('HTML→MD：表格单元格含 <br> 不撕裂表格', () => {
    const md = withHtml2md('<table><thead><tr><th>字段</th><th>说明</th></tr></thead>' +
      '<tbody><tr><td>第一行<br>第二行</td><td>值</td></tr></tbody></table>');
    const rows = md.split('\n').filter(line => line.trim().startsWith('|'));
    const row = rows.find(line => line.includes('第一行'));
    assert.ok(row, '应输出包含单元格内容的表格行，实际：' + JSON.stringify(md));
    assert.ok(row.includes('第二行'), '<br> 两侧内容应留在同一行');
    assert.equal(row.split('|').length, 4, '两列表格应保持 3 个分隔竖线');
    assert.equal(rows.filter(line => line.includes('第一行') || line.includes('第二行')).length, 1,
      '单元格内容不应拆成多行');
  });

  // ---------- Markdown / YAML 注入 ----------
  await test('Markdown：标题含换行不破坏引用块', () => capture(
    '<article><h1>第一行\n第二行</h1><p>' + TEXT + '</p></article>',
    {},
    (h, result) => {
      const lines = result.md.split('\n');
      // 只看正文前的来源引用块，避开 frontmatter 里的 title 行
      const start = lines.findIndex(line => line.startsWith('> **'));
      assert.ok(start >= 0, '应有来源引用块');
      assert.ok(lines[start].includes('第一行'), '引用块标题应包含第一行');
      const second = lines.findIndex((line, index) => index >= start && line.includes('第二行'));
      assert.ok(second >= start, '标题第二行应保留');
      assert.ok(lines[second].startsWith('>'), '换行后的标题仍在引用块内，实际：' + JSON.stringify(lines[second]));
    }));

  await test('Markdown：标题含 $$ 与 $& 时不破坏图片替换路径', () => capture(
    '<article><h1>价格$$与$&的说明</h1><p>' + TEXT + '</p>' +
    '<p><img src="https://img.example/dollar.png"></p></article>',
    { cfg: { imageMode: 'local', outputFormat: 'both' }, gmRequest: imageOK },
    (h, result) => {
      assert.ok(result.md.includes('价格$$与$&的说明'), '标题中的 $ 序列应保留');
      assert.equal(result.assets.length, 1, '图片应本地化');
      const asset = result.assets[0];
      const expected = encodeURI(asset.path).replace(/\(/g, '%28').replace(/\)/g, '%29');
      assert.ok(result.md.includes('![](' + expected + ')'),
        '图片目标应是附件路径，实际：' + JSON.stringify(result.md));
      assert.ok(!result.md.includes('（图片 #01 未保存）'), '不应因 $ 展开导致图片替换失败');
    }));

  await test('Markdown：alt 含 (https://...) 时只替换目标地址', () => capture(
    '<article><h1>图片 alt</h1><p>' + TEXT + '</p>' +
    '<p><img src="https://img.example/a.png" alt="图 (https://img.example/a.png)"></p></article>',
    { cfg: { imageMode: 'local' }, gmRequest: imageOK },
    (h, result) => {
      assert.equal(result.assets.length, 1);
      const expected = encodeURI(result.assets[0].path).replace(/\(/g, '%28').replace(/\)/g, '%29');
      assert.ok(result.md.includes('图 (https://img.example/a.png)'), 'alt 文本应原样保留');
      const line = result.md.split('\n').find(item => item.startsWith('!['));
      assert.ok(line, '应输出图片语法');
      assert.ok(line.includes(')](' + expected + ')'),
        '应只替换图片目标，实际：' + JSON.stringify(line));
    }));

  await test('YAML：yamlStr 清理 U+2028 / U+2029', () => capture(
    '<article><h1>分隔符第一段\u2028第二段\u2029结束</h1><p>' + TEXT + '</p></article>',
    {},
    (h, result) => {
      const titleLine = result.md.split('\n').find(line => line.startsWith('title: '));
      assert.ok(titleLine, 'frontmatter 应包含 title');
      assert.doesNotMatch(titleLine, /[\u2028\u2029]/, 'YAML 标题行不应含原始行分隔符');
      assert.ok(titleLine.includes('分隔符第一段') && titleLine.includes('结束'),
        '标题内容应保留，实际：' + JSON.stringify(titleLine));
    }));

  // ---------- 元数据与日期 ----------
  await test('日期：中文日期 2024年1月2日 解析为文件名 2024-01-02', () => capture(
    '<article><h1>中文日期文章</h1><p>' + TEXT + '</p>' +
    '<time datetime="2024年1月2日">2024年1月2日</time></article>',
    {},
    async (h) => {
      await h.export();
      assert.equal(h.downloads.length, 1, '默认应导出一个 Markdown 文件');
      assert.match(h.downloads[0].name, /^2024-01-02-/, '文件名应以解析后的日期开头，实际：' + h.downloads[0].name);
      assert.ok(h.downloads[0].name.endsWith('.md'));
    }));

  await test('元数据：微信公众号 siteName 保留公众号名而非域名', () => capture(
    '<div id="js_content" class="rich_media_content">' +
    '<h1 id="activity-name">公众号文章标题</h1><p>' + TEXT + '</p></div>' +
    '<span id="js_name">算法笔记公众号</span>' +
    '<div class="rich_media_meta_nickname">算法笔记公众号</div>' +
    '<div class="profile_nickname">算法笔记公众号</div>',
    { url: 'https://mp.weixin.qq.com/s/edge-perf' },
    (h, result) => {
      assert.equal(result.meta.siteName, '算法笔记公众号', 'siteName 应取公众号名');
      assert.notEqual(result.meta.siteName, 'mp.weixin.qq.com', 'siteName 不应退回域名');
      assert.match(result.md, /^site: "算法笔记公众号"$/m, 'frontmatter 应写入公众号名');
    }));

  await test('快捷键：KeyboardEvent 缺 key 不抛异常也不误触发', async () => {
    const h = makeHarness('<article><p>' + TEXT + '</p></article>');
    try {
      const errors = [];
      h.w.addEventListener('error', event => errors.push(event.error || event.message));
      const event = new h.w.KeyboardEvent('keydown', { altKey: true, shiftKey: true, cancelable: true });
      Object.defineProperty(event, 'key', { value: undefined, configurable: true });
      let thrown = null;
      try {
        h.w.document.dispatchEvent(event);
      } catch (e) {
        thrown = e;
      }
      assert.equal(thrown, null, '缺少 key 时不应抛出异常');
      await new Promise(resolve => setTimeout(resolve, 10));
      assert.equal(errors.length, 0, '监听器不应报错：' + errors.join('；'));
      assert.equal(event.defaultPrevented, false, '缺 key 不应误触发剪藏');
      assert.equal(h.api.getLastClip(), null, '缺 key 不应产生结果');
    } finally {
      h.close();
    }
  });

  /* ================================================================ *
   *  性能微基准
   * ================================================================ */
  console.log('\n=== 性能微基准 ===');

  await test('性能：大 DOM 启发式提取 < 250ms', async () => {
    const html = buildPerfPage();
    const h = makeHarness(html, { cfg: { autoScroll: false, imageMode: 'link', dedupe: false } });
    try {
      const begin = performance.now();
      const found = await h.api.extractContent(null, 'auto');
      const elapsed = performance.now() - begin;
      assert.ok(found && found.el, '启发式应定位到正文');
      assert.ok(/第\d+段/.test(found.el.textContent), '正文应包含段落文本');
      assert.ok(found.el.textContent.length > 1000, '正文长度异常：' + found.el.textContent.length);
      assert.ok(!found.el.textContent.includes('噪音评论'), '噪音评论不应进入正文');
      console.log('[PERF] extractContent 大 DOM（600 嵌套 div + 200 噪音节点）: ' +
        elapsed.toFixed(1) + 'ms（阈值 250ms，via=' + found.via + '）');
      assert.ok(elapsed < 250, '启发式提取耗时 ' + elapsed.toFixed(1) + 'ms，应 < 250ms');
    } finally {
      h.close();
    }
  });

  await test('性能：大正文 html2md 转换', async () => {
    const html = buildLargeHtml();
    const h = makeHarness('', { cfg: { autoScroll: false } });
    try {
      assert.ok(html.length > 100000, '基准正文应足够大，实际 ' + html.length + ' 字节');
      const begin = performance.now();
      const md = h.api.html2md(html);
      const elapsed = performance.now() - begin;
      assert.ok(md.length > 20000, '转换结果长度异常：' + md.length);
      assert.ok(md.includes('大正文转换基准'), '转换结果应包含正文');
      console.log('[PERF] html2md 大正文（' + Math.round(html.length / 1024) + 'KB，900 段）: ' +
        elapsed.toFixed(1) + 'ms，输出 ' + Math.round(md.length / 1024) + 'KB');
      assert.ok(elapsed < 5000, 'html2md 耗时 ' + elapsed.toFixed(1) + 'ms，超过 5000ms 上限');
    } finally {
      h.close();
    }
  });

  await test('性能：10 张 256KB 重复图片去重与 ZIP 打包', async () => {
    const bytes = imageBytes(256 * 1024);
    const h = makeHarness(buildImagePage(), {
      cfg: { imageMode: 'local', outputFormat: 'md', maxImageKB: 1200, autoScroll: false },
      gmRequest: details => details.onload({
        status: 200,
        response: new Blob([bytes], { type: 'image/png' }),
        responseHeaders: 'content-type: image/png'
      })
    });
    try {
      const beginClip = performance.now();
      await h.api.clip();
      const imageMs = performance.now() - beginClip;
      const result = h.api.getLastClip();
      assert.ok(result, '图片基准剪藏未完成：' + statusText(h));
      assert.equal(result.imageSummary.total, 10, '应识别 10 张图片');
      assert.equal(result.imageSummary.localized, 10, '10 张图片都应成功本地化');
      assert.equal(result.assets.length, 1, '相同二进制应去重为 1 个附件，实际 ' + result.assets.length);

      const beginZip = performance.now();
      await h.export();
      const zipMs = performance.now() - beginZip;
      assert.equal(h.downloads.length, 1, '应触发一次 ZIP 下载');
      assert.ok(h.downloads[0].name.endsWith('.zip'), '附件模式应导出 ZIP');
      const blob = h.downloads[0].blob;
      assert.ok(blob && blob.size > 256 * 1024, 'ZIP 应包含图片二进制');
      const files = await readZip(blob);
      assert.equal(files.size, 2, 'ZIP 应只有正文与 1 张去重后的图片');
      assert.ok(files.has(result.assets[0].path), 'ZIP 应包含去重后的附件路径');
      assert.deepEqual(Buffer.from(files.get(result.assets[0].path)), Buffer.from(bytes), '附件二进制应与原图一致');

      console.log('[PERF] 图片本地化去重（10×256KB → 1 个附件）: ' + imageMs.toFixed(1) + 'ms');
      console.log('[PERF] ZIP 打包（2 条目，' + Math.round(blob.size / 1024) + 'KB）: ' + zipMs.toFixed(1) + 'ms');
      assert.ok(imageMs < 15000, '图片去重耗时 ' + imageMs.toFixed(1) + 'ms，超过 15000ms 上限');
      assert.ok(zipMs < 15000, 'ZIP 打包耗时 ' + zipMs.toFixed(1) + 'ms，超过 15000ms 上限');
    } finally {
      h.close();
    }
  });

  /* ================================================================ *
   *  汇总
   * ================================================================ */
  if (total !== EXPECTED_TESTS) {
    fail++;
    console.log('FAIL  测试项数量不符：实际 ' + total + '，预期 ' + EXPECTED_TESTS);
  }
  console.log('\n========== 通过 ' + pass + ' / 失败 ' + fail +
    '（共执行 ' + total + ' 项，预期 ' + EXPECTED_TESTS + ' 项） ==========');
  process.exit(fail ? 1 : 0);
})().catch(error => {
  console.error('测试入口异常：', error);
  process.exit(1);
});
