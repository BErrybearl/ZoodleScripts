#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { makeHarness } = require('../tests/test-harness');

const CATEGORIES = new Set([
  'news',
  'longform_code',
  'image_heavy',
  'institution',
  'jsonld',
  'multi_candidate'
]);
const DEFAULT_FIXTURES = path.join(__dirname, 'fixtures');
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function normalizeText(value) {
  return String(value == null ? '' : value)
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function requireText(value, field, errors) {
  if (typeof value !== 'string' || !value.trim()) {
    errors.push(field + ' 必须是非空字符串');
  }
}

function optionalText(value, field, errors) {
  if (value == null) return null;
  if (typeof value !== 'string' || !value.trim()) {
    errors.push(field + ' 必须是非空字符串或 null');
    return null;
  }
  return value.trim();
}

function stringList(value, field, errors) {
  if (!Array.isArray(value) || !value.length) {
    errors.push(field + ' 必须是非空字符串数组');
    return [];
  }
  const result = [];
  value.forEach((item, index) => {
    if (typeof item !== 'string' || !item.trim()) {
      errors.push(field + '[' + index + '] 必须是非空字符串');
      return;
    }
    result.push(item);
  });
  return result;
}

function validateFixture(raw, file) {
  const errors = [];
  if (!isPlainObject(raw)) {
    throw new Error(file + '：夹具顶层必须是对象');
  }
  requireText(raw.id, 'id', errors);
  if (typeof raw.id === 'string' && !ID_PATTERN.test(raw.id)) {
    errors.push('id 只允许小写字母、数字和单个连字符');
  }
  if (!CATEGORIES.has(raw.category)) {
    errors.push('category 不在约定枚举中');
  }
  requireText(raw.basis, 'basis', errors);
  requireText(raw.html, 'html', errors);
  if (typeof raw.captured_at !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.captured_at)) {
    errors.push('captured_at 必须是 YYYY-MM-DD');
  }
  if (raw.url != null && (typeof raw.url !== 'string' || !raw.url.trim())) {
    errors.push('url 必须是非空字符串或省略');
  }
  if (raw.cfg != null && !isPlainObject(raw.cfg)) {
    errors.push('cfg 必须是对象或省略');
  }
  if (!isPlainObject(raw.expect)) {
    errors.push('expect 必须是对象');
  }

  const expect = isPlainObject(raw.expect) ? raw.expect : {};
  const mustInclude = stringList(expect.must_include, 'expect.must_include', errors);
  const mustExclude = stringList(expect.must_exclude, 'expect.must_exclude', errors);
  const titleContains = optionalText(expect.title_contains, 'expect.title_contains', errors);
  const authorEquals = optionalText(expect.author_equals, 'expect.author_equals', errors);
  const dateContains = optionalText(expect.date_contains, 'expect.date_contains', errors);
  const minImages = expect.min_images == null ? 0 : expect.min_images;
  if (!Number.isInteger(minImages) || minImages < 0) {
    errors.push('expect.min_images 必须是非负整数');
  }

  if (errors.length) {
    throw new Error(file + '：\n- ' + errors.join('\n- '));
  }
  return {
    id: raw.id,
    category: raw.category,
    html: raw.html,
    url: raw.url || 'https://fixture.invalid/' + raw.id,
    cfg: raw.cfg || {},
    expect: {
      mustInclude,
      mustExclude,
      titleContains,
      authorEquals,
      dateContains,
      minImages
    }
  };
}

function readFixture(file) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(file + '：无法读取 JSON（' + error.message + '）');
  }
  return validateFixture(raw, file);
}

function collectFiles(inputs) {
  const requested = inputs.length ? inputs : [DEFAULT_FIXTURES];
  const files = [];
  for (const input of requested) {
    const resolved = path.resolve(input);
    let stat;
    try {
      stat = fs.statSync(resolved);
    } catch (error) {
      throw new Error('夹具路径不存在或不可读：' + resolved);
    }
    if (stat.isDirectory()) {
      const entries = fs.readdirSync(resolved, { withFileTypes: true })
        .filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
        .map(entry => path.join(resolved, entry.name))
        .sort((left, right) => left.localeCompare(right, 'en'));
      files.push(...entries);
      continue;
    }
    if (!stat.isFile()) {
      throw new Error('夹具路径不是普通文件或目录：' + resolved);
    }
    files.push(resolved);
  }

  const unique = [...new Set(files.map(file => path.resolve(file)))];
  if (!unique.length) {
    throw new Error('没有找到任何 .json 夹具，不能把空套件当作通过');
  }
  return unique;
}

function loadFixtures(inputs) {
  const files = collectFiles(inputs);
  const fixtures = [];
  const seen = new Map();
  for (const file of files) {
    const fixture = readFixture(file);
    if (seen.has(fixture.id)) {
      throw new Error('夹具 id 重复：' + fixture.id + '（' + seen.get(fixture.id) + ' 与 ' + file + '）');
    }
    seen.set(fixture.id, file);
    fixtures.push(fixture);
  }
  return fixtures;
}

function countMarkdownImages(markdown) {
  const matches = String(markdown || '').match(/!\[[^\]]*\]\((?:[^()]|\([^)]*\))*\)/g);
  return matches ? matches.length : 0;
}

async function runFixture(fixture) {
  let harness = null;
  try {
    harness = makeHarness(fixture.html, {
      url: fixture.url,
      cfg: fixture.cfg
    });
    await harness.api.clip();
    const result = harness.api.getLastClip();
    if (!result) {
      const status = harness.w.document.querySelector('#uclip-status');
      const detail = status && status.textContent.trim();
      return {
        id: fixture.id,
        status: 'fail',
        errors: ['未生成剪藏结果' + (detail ? '：' + detail : '')],
        via: '',
        warnings: [],
        images: { extracted: 0, markdown: 0 }
      };
    }

    const errors = [];
    const markdown = normalizeText(result.md);
    const meta = isPlainObject(result.meta) ? result.meta : {};
    const extractedImages = Number(result.imageSummary && result.imageSummary.total) || 0;
    const markdownImages = countMarkdownImages(result.md);

    for (const phrase of fixture.expect.mustInclude) {
      if (!markdown.includes(normalizeText(phrase))) {
        errors.push('必含文本缺失：' + phrase);
      }
    }
    for (const phrase of fixture.expect.mustExclude) {
      if (markdown.includes(normalizeText(phrase))) {
        errors.push('禁含文本混入：' + phrase);
      }
    }
    if (fixture.expect.titleContains != null && !normalizeText(meta.title).includes(normalizeText(fixture.expect.titleContains))) {
      errors.push('标题不包含：' + fixture.expect.titleContains + '（实际：' + normalizeText(meta.title) + '）');
    }
    if (fixture.expect.authorEquals != null && normalizeText(meta.author) !== normalizeText(fixture.expect.authorEquals)) {
      errors.push('作者不匹配：期望 ' + fixture.expect.authorEquals + '，实际 ' + normalizeText(meta.author));
    }
    if (fixture.expect.dateContains != null && !normalizeText(meta.datePublished).includes(normalizeText(fixture.expect.dateContains))) {
      errors.push('日期不包含：' + fixture.expect.dateContains + '（实际：' + normalizeText(meta.datePublished) + '）');
    }
    if (extractedImages < fixture.expect.minImages) {
      errors.push('提取到的图片不足：至少 ' + fixture.expect.minImages + '，实际 ' + extractedImages);
    }
    if (markdownImages < fixture.expect.minImages) {
      errors.push('Markdown 图片引用不足：至少 ' + fixture.expect.minImages + '，实际 ' + markdownImages);
    }

    return {
      id: fixture.id,
      status: errors.length ? 'fail' : 'pass',
      errors,
      via: typeof result.via === 'string' ? result.via : '',
      warnings: Array.isArray(result.warnings) ? result.warnings.map(String) : [],
      images: { extracted: extractedImages, markdown: markdownImages }
    };
  } catch (error) {
    return {
      id: fixture.id,
      status: 'fail',
      errors: ['运行夹具异常：' + (error && error.message ? error.message : String(error))],
      via: '',
      warnings: [],
      images: { extracted: 0, markdown: 0 }
    };
  } finally {
    if (harness) harness.close();
  }
}

async function runFixtures(fixtures) {
  const cases = [];
  for (const fixture of fixtures) {
    cases.push(await runFixture(fixture));
  }
  const passed = cases.filter(item => item.status === 'pass').length;
  return {
    passed,
    failed: cases.length - passed,
    cases
  };
}

function parseArgs(argv) {
  const options = { json: false, help: false, inputs: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') {
      options.json = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--fixtures') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('--fixtures 后面必须跟目录或文件路径');
      }
      options.inputs.push(value);
      index += 1;
    } else if (arg.startsWith('-')) {
      throw new Error('未知参数：' + arg);
    } else {
      options.inputs.push(arg);
    }
  }
  return options;
}

function helpText() {
  return [
    '用法：node universal-clipper/compatibility/run-offline.js [--json] [--fixtures <路径>] [夹具文件或目录 ...]',
    '',
    '不传路径时读取 compatibility/fixtures/*.json。存在失败、空套件或畸形输入时退出码非零。'
  ].join('\n');
}

function printText(report) {
  for (const item of report.cases) {
    const details = [];
    if (item.via) details.push('via=' + item.via);
    details.push('images=' + item.images.extracted + '/' + item.images.markdown);
    console.log(item.status.toUpperCase() + ' ' + item.id + ' (' + details.join('; ') + ')');
    for (const warning of item.warnings) console.log('  警告：' + warning);
    for (const error of item.errors) console.log('  - ' + error);
  }
  if (report.errors && report.errors.length) {
    for (const error of report.errors) console.error('错误：' + error);
  }
  console.log('通过 ' + report.passed + ' / 失败 ' + report.failed);
}

async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error('错误：' + error.message);
    return 2;
  }
  if (options.help) {
    console.log(helpText());
    return 0;
  }

  let report;
  try {
    const fixtures = loadFixtures(options.inputs);
    report = await runFixtures(fixtures);
  } catch (error) {
    report = { passed: 0, failed: 0, cases: [], errors: [error.message] };
  }

  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printText(report);
  }
  return report.failed || (report.errors && report.errors.length) ? 1 : 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(code => {
    process.exitCode = code;
  });
}

module.exports = {
  loadFixtures,
  normalizeText,
  runFixture,
  runFixtures
};
