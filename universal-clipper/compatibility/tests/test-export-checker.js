const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const checker = require('../check-export.js');
const { buildZip } = require('./support/zip-fixture.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`ok ${passed} - ${name}`);
  } catch (error) {
    console.error(`not ok ${passed + 1} - ${name}`);
    throw error;
  }
}

function makePage(overrides = {}) {
  return {
    id: 'page-one',
    intake_status: 'browser_ready',
    expected: {
      title_contains: '测试标题',
      must_include: ['正文第一段', '正文第二段'],
      must_exclude: ['推荐阅读', '相关评论'],
      min_images: 1,
      notes: '合成验收样例'
    },
    ...overrides
  };
}

function makeMarkdown(image = '2026-测试标题.assets/img01.png') {
  return [
    '---',
    'title: "测试标题 示例"',
    'url: "https://example.invalid/article"',
    '---',
    '',
    '> **测试标题 示例**',
    '',
    '正文第一段。',
    '',
    '正文第二段。',
    '',
    `![示意图](${image})`,
    ''
  ].join('\n');
}

function zipWithPage(method = 'store', extraEntries = []) {
  return buildZip([
    { name: '2026-测试标题.md', data: makeMarkdown() },
    { name: '2026-测试标题.assets/img01.png', data: Buffer.from([0x89, 0x50, 0x4E, 0x47]) },
    ...extraEntries
  ], method);
}

test('完整 Markdown 与同名图片附件通过', () => {
  const files = new Map([
    ['2026-测试标题.assets/img01.png', Buffer.from('png')]
  ]);
  const report = checker.checkMarkdown(makePage(), makeMarkdown(), {
    zipFiles: files,
    markdownEntry: '2026-测试标题.md'
  });
  assert.equal(report.status, 'pass');
  assert.equal(report.checks.images.count, 1);
  assert.equal(report.checks.images.assets_folder_found, true);
});

test('标题可回退到正文开头的来源块', () => {
  const markdown = [
    '> **测试标题 无 frontmatter**',
    '',
    '正文第一段。',
    '',
    '正文第二段。',
    '',
    '![图](https://example.invalid/image.png)'
  ].join('\n');
  const report = checker.checkMarkdown(makePage(), markdown);
  assert.equal(report.status, 'pass');
});

test('缺必含正文会失败', () => {
  const markdown = makeMarkdown().replace('正文第二段。', '另一段。');
  const report = checker.checkMarkdown(makePage(), markdown, {
    zipFiles: new Map([['2026-测试标题.assets/img01.png', Buffer.from('png')]]),
    markdownEntry: '2026-测试标题.md'
  });
  assert.equal(report.status, 'fail');
  assert.match(report.errors.join(' '), /正文第二段/);
});

test('混入推荐或评论会失败', () => {
  const markdown = makeMarkdown() + '\n推荐阅读\n';
  const report = checker.checkMarkdown(makePage(), markdown, {
    zipFiles: new Map([['2026-测试标题.assets/img01.png', Buffer.from('png')]]),
    markdownEntry: '2026-测试标题.md'
  });
  assert.equal(report.status, 'fail');
  assert.match(report.errors.join(' '), /推荐阅读/);
});

test('ZIP 缺少 Markdown 引用的图片附件会失败', () => {
  const report = checker.checkMarkdown(makePage(), makeMarkdown(), {
    zipFiles: new Map([['2026-测试标题.assets/other.png', Buffer.from('png')]]),
    markdownEntry: '2026-测试标题.md'
  });
  assert.equal(report.status, 'fail');
  assert.match(report.errors.join(' '), /附件缺失/);
});

test('百分号编码的中文图片路径可还原并核对附件', () => {
  const encoded = encodeURI('2026-测试标题.assets/img01.png');
  const report = checker.checkMarkdown(makePage(), makeMarkdown(encoded), {
    zipFiles: new Map([['2026-测试标题.assets/img01.png', Buffer.from('png')]]),
    markdownEntry: '2026-测试标题.md'
  });
  assert.equal(report.status, 'pass');
});

test('代码围栏内的 Markdown 图片不算真实图片或附件', () => {
  const markdown = [
    '---',
    'title: "测试标题"',
    '---',
    '正文第一段。',
    '正文第二段。',
    '```markdown',
    '![代码示例](missing.png)',
    '```'
  ].join('\n');
  const report = checker.checkMarkdown(makePage(), markdown);
  assert.equal(report.status, 'fail');
  assert.equal(report.checks.images.count, 0);
});

test('单独 Markdown 中的本地图片因无附件而失败', () => {
  const report = checker.checkMarkdown(makePage(), makeMarkdown('./missing.png'));
  assert.equal(report.status, 'fail');
  assert.match(report.errors.join(' '), /本地图片缺少附件/);
});

test('未完成浏览器实剪的页面返回 unknown', () => {
  const page = makePage({ intake_status: 'url_checked', expected: null });
  const report = checker.checkExportPage(page, 'unused.zip');
  assert.equal(report.status, 'unknown');
});

test('browser_ready 缺少预期字段是输入错误', () => {
  const page = makePage({ expected: { title_contains: '标题' } });
  assert.throws(() => checker.validateExpected(page.expected), checker.InputError);
});

for (const method of ['store', 'deflate']) {
  test(`ZIP 解析支持 ${method} 且端到端通过`, () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'uclip-export-'));
    try {
      const archive = path.join(directory, 'export.zip');
      fs.writeFileSync(archive, zipWithPage(method));
      const report = checker.checkExportPage(makePage(), archive);
      assert.equal(report.status, 'pass');
      assert.equal(report.markdown_entry, '2026-测试标题.md');
      assert.equal(report.checks.images.assets_folder_found, true);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
}

test('损坏 ZIP 触发输入错误而不是假通过', () => {
  const archive = zipWithPage('store');
  const marker = Buffer.from('正文第一段');
  const index = archive.indexOf(marker);
  assert.ok(index > 0);
  archive[index] ^= 0xFF;
  assert.throws(() => checker.readZip(archive), error => {
    assert.ok(error instanceof checker.InputError);
    assert.match(error.message, /CRC/);
    return true;
  });
});

test('ZIP 中没有 Markdown 返回 unknown', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'uclip-export-'));
  try {
    const archive = path.join(directory, 'export.zip');
    fs.writeFileSync(archive, buildZip([{ name: 'page.html', data: '<article>正文</article>' }]));
    const report = checker.checkExportPage(makePage(), archive);
    assert.equal(report.status, 'unknown');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('不支持的文件扩展名返回 unknown', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'uclip-export-'));
  try {
    const output = path.join(directory, 'page.html');
    fs.writeFileSync(output, '<article>正文</article>');
    const report = checker.checkExportPage(makePage(), output);
    assert.equal(report.status, 'unknown');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('CLI 对未就绪页面返回 unknown 退出码', () => {
  const result = spawnSync(process.execPath, [
    path.join(__dirname, '..', 'check-export.js'),
    'news-bbc-ai-consciousness',
    'not-needed.zip'
  ], { encoding: 'utf8' });
  assert.equal(result.status, checker.EXIT.UNKNOWN);
  assert.match(result.stdout, /^UNKNOWN news-bbc-ai-consciousness/);
});

test('CLI 参数数量错误返回输入错误退出码', () => {
  const result = spawnSync(process.execPath, [
    path.join(__dirname, '..', 'check-export.js'),
    'only-page'
  ], { encoding: 'utf8' });
  assert.equal(result.status, checker.EXIT.INPUT);
  assert.match(result.stderr, /用法/);
});

console.log(`通过 ${passed} / 失败 0`);
