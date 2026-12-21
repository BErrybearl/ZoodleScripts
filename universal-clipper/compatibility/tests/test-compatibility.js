'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RUNNER = path.join(__dirname, '..', 'run-offline.js');
const BODY = '这是一段用于验证兼容性实验场的正文内容，必须被完整保留。'.repeat(18);

function fixture(overrides = {}) {
  return {
    id: 'positive-article',
    category: 'news',
    basis: '依据常见文章详情结构人工合成，不复用提取器选择器。',
    captured_at: '2026-12-21',
    url: 'https://fixture.invalid/positive-article',
    html: '<article><h1>兼容性样本标题</h1><meta name="author" content="测试作者"><time datetime="2026-12-21">12月21日</time>' +
      '<p>正文开头，' + BODY + '</p><p>正文结尾明确保留。</p><img src="https://img.example/body.png" alt="正文图">' +
      '<section class="comments"><p>评论污染不应进入正文</p></section>' +
      '<div class="related"><p>推荐污染不应进入正文</p></div></article>',
    cfg: {},
    expect: {
      title_contains: '兼容性样本标题',
      must_include: ['正文结尾明确保留'],
      must_exclude: ['评论污染不应进入正文', '推荐污染不应进入正文'],
      min_images: 1,
      author_equals: '测试作者',
      date_contains: '2026-12-21'
    },
    ...overrides
  };
}

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uclip-compat-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function writeFixture(dir, name, value) {
  fs.writeFileSync(path.join(dir, name), JSON.stringify(value, null, 2), 'utf8');
}

function run(dir, extra = []) {
  return spawnSync(process.execPath, [RUNNER, '--json', '--fixtures', dir, ...extra], {
    encoding: 'utf8',
    timeout: 20000
  });
}

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('PASS ' + name);
  } catch (error) {
    failed += 1;
    console.error('FAIL ' + name);
    console.error(error && error.stack ? error.stack : error);
  }
}

(async () => {
  await test('正确夹具通过并报告 via、警告与图片数', () => withTempDir(dir => {
    writeFixture(dir, 'positive.json', fixture());
    const child = run(dir);
    assert.equal(child.status, 0, child.stderr || child.stdout);
    const report = JSON.parse(child.stdout);
    assert.equal(report.passed, 1);
    assert.equal(report.failed, 0);
    assert.equal(report.cases[0].status, 'pass');
    assert.equal(report.cases[0].via, 'semantic:article');
    assert.deepEqual(report.cases[0].images, { extracted: 1, markdown: 1 });
    assert.ok(Array.isArray(report.cases[0].warnings));
  }));

  await test('缺少预期正文时失败', () => withTempDir(dir => {
    const value = fixture({ id: 'missing-body' });
    value.expect.must_include = ['这段正文并不存在'];
    writeFixture(dir, 'missing-body.json', value);
    const child = run(dir);
    assert.equal(child.status, 1);
    const report = JSON.parse(child.stdout);
    assert.equal(report.failed, 1);
    assert.match(report.cases[0].errors.join('\n'), /必含文本缺失/);
  }));

  await test('评论或推荐噪音混入时失败', () => withTempDir(dir => {
    const value = fixture({ id: 'noise-in-body' });
    value.expect.must_exclude = ['正文结尾明确保留'];
    writeFixture(dir, 'noise.json', value);
    const child = run(dir);
    assert.equal(child.status, 1);
    const report = JSON.parse(child.stdout);
    assert.match(report.cases[0].errors.join('\n'), /禁含文本混入/);
  }));

  await test('正文图片数量不足时失败', () => withTempDir(dir => {
    const value = fixture({ id: 'missing-image' });
    value.expect.min_images = 2;
    writeFixture(dir, 'missing-image.json', value);
    const child = run(dir);
    assert.equal(child.status, 1);
    const report = JSON.parse(child.stdout);
    assert.match(report.cases[0].errors.join('\n'), /图片不足/);
  }));

  await test('标题、作者和日期不符时分别失败', () => withTempDir(dir => {
    const value = fixture({ id: 'wrong-metadata' });
    value.expect.title_contains = '错误标题';
    value.expect.author_equals = '错误作者';
    value.expect.date_contains = '1999-01-01';
    writeFixture(dir, 'wrong-metadata.json', value);
    const child = run(dir);
    assert.equal(child.status, 1);
    const report = JSON.parse(child.stdout);
    const errors = report.cases[0].errors.join('\n');
    assert.match(errors, /标题不包含/);
    assert.match(errors, /作者不匹配/);
    assert.match(errors, /日期不包含/);
  }));

  await test('畸形 JSON 返回非零并给出结构化错误', () => withTempDir(dir => {
    fs.writeFileSync(path.join(dir, 'broken.json'), '{"id": ', 'utf8');
    const child = run(dir);
    assert.equal(child.status, 1);
    const report = JSON.parse(child.stdout);
    assert.equal(report.passed, 0);
    assert.match(report.errors.join('\n'), /无法读取 JSON/);
  }));

  await test('空目录不能被当作通过', () => withTempDir(dir => {
    const child = run(dir);
    assert.equal(child.status, 1);
    const report = JSON.parse(child.stdout);
    assert.match(report.errors.join('\n'), /没有找到任何/);
  }));

  await test('重复 id 会阻止整套输入', () => withTempDir(dir => {
    writeFixture(dir, 'one.json', fixture({ id: 'duplicate-id' }));
    writeFixture(dir, 'two.json', fixture({ id: 'duplicate-id' }));
    const child = run(dir);
    assert.equal(child.status, 1);
    const report = JSON.parse(child.stdout);
    assert.match(report.errors.join('\n'), /id 重复/);
  }));

  console.log('通过 ' + passed + ' / 失败 ' + failed);
  if (failed) process.exitCode = 1;
})();
