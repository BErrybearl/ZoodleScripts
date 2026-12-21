const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const EXIT = Object.freeze({ PASS: 0, FAIL: 1, INPUT: 2, UNKNOWN: 3 });
const DEFAULT_PAGES = path.join(__dirname, 'pages.json');

class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InputError';
  }
}

function normalizeMarkdown(text) {
  return String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function unescapeMarkdownText(text) {
  return String(text).replace(/\\([\\`*_{}[\]()#+\-.!>])/g, '$1');
}

function parseFrontMatter(markdown) {
  const text = normalizeMarkdown(markdown);
  const lines = text.split('\n');
  if (lines[0] !== '---') return { fields: {}, body: text };
  const end = lines.findIndex((line, index) => index > 0 && line === '---');
  if (end < 0) return { fields: {}, body: text };

  const fields = {};
  for (const line of lines.slice(1, end)) {
    const match = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (value.startsWith('"') && value.endsWith('"')) {
      try {
        value = JSON.parse(value);
      } catch {
        value = value.slice(1, -1);
      }
    }
    fields[match[1]] = value;
  }
  return { fields, body: lines.slice(end + 1).join('\n').replace(/^\n/, '') };
}

function extractTitle(fields, body) {
  if (typeof fields.title === 'string' && fields.title.trim()) return fields.title.trim();
  const heading = body.match(/^ {0,3}#\s+(.+?)\s*#*\s*$/m);
  if (heading) return unescapeMarkdownText(heading[1].trim());
  const sourceTitle = body.match(/^>\s+\*\*(.+?)\*\*\s*$/m);
  if (sourceTitle) return unescapeMarkdownText(sourceTitle[1].trim());
  return '';
}

function markdownWithoutCode(markdown) {
  const output = [];
  let fence = null;
  for (const line of normalizeMarkdown(markdown).split('\n')) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (!fence) {
      if (marker) {
        fence = { char: marker[1][0], length: marker[1].length };
        continue;
      }
      output.push(line.replace(/(`+)([^`\n]*?)\1/g, ''));
      continue;
    }
    if (marker && marker[1][0] === fence.char && marker[1].length >= fence.length && !marker[2].trim()) {
      fence = null;
    }
  }
  return output.join('\n');
}

function extractImageRefs(markdown) {
  const text = markdownWithoutCode(markdown);
  const pattern = /!\[[^\]]*\]\(\s*(?:<([^>\n]+)>|([^\s)\n]+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?\s*\)/g;
  const refs = [];
  for (const match of text.matchAll(pattern)) refs.push(match[1] || match[2]);
  return refs;
}

function validateExpected(expected) {
  if (!expected || typeof expected !== 'object' || Array.isArray(expected)) {
    throw new InputError('browser_ready 页面缺少有效的 expected 对象');
  }
  if (typeof expected.title_contains !== 'string' || !expected.title_contains.trim()) {
    throw new InputError('expected.title_contains 必须是非空字符串');
  }
  for (const key of ['must_include', 'must_exclude']) {
    if (!Array.isArray(expected[key]) || expected[key].some(text => typeof text !== 'string' || !text.trim())) {
      throw new InputError(`expected.${key} 必须是字符串数组`);
    }
  }
  if (!expected.must_include.length) throw new InputError('expected.must_include 至少需要一条');
  if (!Number.isInteger(expected.min_images) || expected.min_images < 0) {
    throw new InputError('expected.min_images 必须是非负整数');
  }
}

function normalizeArchivePath(name) {
  const raw = String(name).replace(/\\/g, '/');
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) throw new InputError(`ZIP 包含绝对路径：${raw}`);
  const parts = [];
  for (const part of raw.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') throw new InputError(`ZIP 包含越界路径：${raw}`);
    parts.push(part);
  }
  if (!parts.length) throw new InputError('ZIP 包含空路径');
  return parts.join('/');
}

function resolveImageTarget(markdownEntry, reference) {
  let decoded;
  try {
    decoded = decodeURIComponent(reference);
  } catch {
    decoded = reference;
  }
  decoded = decoded.replace(/\\/g, '/').split(/[?#]/, 1)[0];
  const parts = [];
  const base = path.posix.dirname(markdownEntry);
  if (base !== '.') parts.push(...base.split('/'));
  for (const part of decoded.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) throw new InputError(`Markdown 图片路径越界：${reference}`);
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  if (!parts.length) throw new InputError(`Markdown 图片路径无效：${reference}`);
  return parts.join('/');
}

let crcTable;
function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let index = 0; index < 256; index++) {
      let value = index;
      for (let bit = 0; bit < 8; bit++) value = (value & 1) ? 0xEDB88320 ^ (value >>> 1) : value >>> 1;
      crcTable[index] = value >>> 0;
    }
  }
  let value = 0xFFFFFFFF;
  for (const byte of bytes) value = crcTable[(value ^ byte) & 0xFF] ^ (value >>> 8);
  return (value ^ 0xFFFFFFFF) >>> 0;
}

function findEndOfCentralDirectory(buffer) {
  const minimum = Math.max(0, buffer.length - 65557);
  for (let offset = buffer.length - 22; offset >= minimum; offset--) {
    if (buffer.readUInt32LE(offset) !== 0x06054b50) continue;
    const commentLength = buffer.readUInt16LE(offset + 20);
    if (offset + 22 + commentLength === buffer.length) return offset;
  }
  throw new InputError('ZIP 缺少有效的中央目录结尾');
}

function readZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw new InputError('ZIP 文件过短');
  const endOffset = findEndOfCentralDirectory(buffer);
  const disk = buffer.readUInt16LE(endOffset + 4);
  const centralDisk = buffer.readUInt16LE(endOffset + 6);
  const diskEntries = buffer.readUInt16LE(endOffset + 8);
  const totalEntries = buffer.readUInt16LE(endOffset + 10);
  const centralSize = buffer.readUInt32LE(endOffset + 12);
  const centralOffset = buffer.readUInt32LE(endOffset + 16);
  if (disk !== 0 || centralDisk !== 0 || diskEntries !== totalEntries) throw new InputError('不支持分卷 ZIP');
  if (centralOffset === 0xFFFFFFFF || centralSize === 0xFFFFFFFF || totalEntries === 0xFFFF) {
    throw new InputError('不支持 ZIP64');
  }
  if (centralOffset + centralSize > endOffset) throw new InputError('ZIP 中央目录越界');

  const files = new Map();
  let cursor = centralOffset;
  for (let index = 0; index < totalEntries; index++) {
    if (cursor + 46 > centralOffset + centralSize || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new InputError('ZIP 中央目录条目损坏');
    }
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const expectedCrc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const entryEnd = cursor + 46 + nameLength + extraLength + commentLength;
    if (entryEnd > centralOffset + centralSize) throw new InputError('ZIP 条目越界');
    if (flags & 0x1) throw new InputError('不支持加密 ZIP 条目');
    if (compressedSize === 0xFFFFFFFF || uncompressedSize === 0xFFFFFFFF || localOffset === 0xFFFFFFFF) {
      throw new InputError('不支持 ZIP64 条目');
    }

    const rawName = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    cursor = entryEnd;
    if (rawName.endsWith('/')) continue;
    const name = normalizeArchivePath(rawName);
    if (files.has(name)) throw new InputError(`ZIP 包含重名条目：${name}`);
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new InputError(`ZIP 条目文件头损坏：${name}`);
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) throw new InputError(`ZIP 条目数据越界：${name}`);
    const compressed = buffer.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) data = Buffer.from(compressed);
    else if (method === 8) {
      try {
        data = zlib.inflateRawSync(compressed);
      } catch (error) {
        throw new InputError(`ZIP 条目无法解压：${name}（${error.message}）`);
      }
    } else {
      throw new InputError(`不支持 ZIP 压缩方法 ${method}：${name}`);
    }
    if (data.length !== uncompressedSize) throw new InputError(`ZIP 条目长度不符：${name}`);
    if (crc32(data) !== expectedCrc) throw new InputError(`ZIP 条目 CRC 不符：${name}`);
    files.set(name, data);
  }
  if (cursor !== centralOffset + centralSize) throw new InputError('ZIP 中央目录长度不符');
  return files;
}

function isRemoteReference(reference) {
  return /^(?:https?:|data:|blob:)/i.test(reference);
}

function checkMarkdown(page, markdown, context = {}) {
  validateExpected(page.expected);
  const normalized = normalizeMarkdown(markdown);
  const { fields, body } = parseFrontMatter(normalized);
  const title = extractTitle(fields, body);
  const checks = {
    title: {
      status: unescapeMarkdownText(title).includes(page.expected.title_contains) ? 'pass' : 'fail',
      expected: page.expected.title_contains,
      actual: title
    },
    required: page.expected.must_include.map(text => ({ text, found: body.includes(text) })),
    forbidden: page.expected.must_exclude.map(text => ({ text, found: body.includes(text) })),
    images: {
      count: 0,
      expected_min: page.expected.min_images,
      references: [],
      assets_folder_expected: null,
      assets_folder_found: null
    }
  };
  const errors = [];
  if (checks.title.status !== 'pass') errors.push(`标题未包含预期文本：${page.expected.title_contains}`);
  for (const item of checks.required) if (!item.found) errors.push(`正文缺少必含文本：${item.text}`);
  for (const item of checks.forbidden) if (item.found) errors.push(`正文混入禁含文本：${item.text}`);

  const refs = extractImageRefs(body);
  checks.images.count = refs.length;
  if (refs.length < page.expected.min_images) {
    errors.push(`图片引用不足：要求至少 ${page.expected.min_images}，实际 ${refs.length}`);
  }

  const localRefs = refs.filter(reference => !isRemoteReference(reference));
  if (context.zipFiles instanceof Map && context.markdownEntry) {
    const folder = context.markdownEntry.replace(/\.md$/i, '') + '.assets/';
    const folderFound = [...context.zipFiles.keys()].some(name => name.startsWith(folder));
    checks.images.assets_folder_expected = folder;
    checks.images.assets_folder_found = folderFound;
    if (localRefs.length && !folderFound) errors.push(`ZIP 缺少同名图片目录：${folder}`);
  }

  for (const reference of refs) {
    const item = { reference, status: 'pass' };
    if (isRemoteReference(reference)) {
      checks.images.references.push(item);
      continue;
    }
    if (!(context.zipFiles instanceof Map) || !context.markdownEntry) {
      item.status = 'fail';
      item.reason = '单独 Markdown 未附带本地图片';
      errors.push(`本地图片缺少附件：${reference}`);
      checks.images.references.push(item);
      continue;
    }
    let target;
    try {
      target = resolveImageTarget(context.markdownEntry, reference);
      item.target = target;
      if (!context.zipFiles.has(target)) {
        item.status = 'fail';
        item.reason = 'ZIP 内未找到条目';
        errors.push(`本地图片附件缺失：${reference} → ${target}`);
      }
    } catch (error) {
      item.status = 'fail';
      item.reason = error.message;
      errors.push(`本地图片路径无效：${reference}`);
    }
    checks.images.references.push(item);
  }

  return {
    page_id: page.id,
    status: errors.length ? 'fail' : 'pass',
    checks,
    errors
  };
}

function unknownReport(page, reason, exportPath) {
  return {
    page_id: page.id,
    status: 'unknown',
    export: exportPath || null,
    reason,
    checks: null,
    errors: []
  };
}

function checkExportPage(page, exportPath) {
  if (!page || typeof page.id !== 'string') throw new InputError('页面记录缺少 id');
  if (page.intake_status !== 'browser_ready' || page.expected == null) {
    return unknownReport(page, `页面状态为 ${page.intake_status || '未设置'}，尚未完成浏览器实剪预期`, exportPath);
  }
  validateExpected(page.expected);
  if (!fs.existsSync(exportPath) || !fs.statSync(exportPath).isFile()) {
    throw new InputError(`导出文件不存在：${exportPath}`);
  }
  const extension = path.extname(exportPath).toLowerCase();
  if (extension === '.md') {
    const report = checkMarkdown(page, fs.readFileSync(exportPath, 'utf8'));
    report.export = exportPath;
    return report;
  }
  if (extension !== '.zip') {
    return unknownReport(page, `暂不支持 ${extension || '无扩展名'} 导出格式，只验收 Markdown 或含 Markdown 的 ZIP`, exportPath);
  }

  const zipFiles = readZip(fs.readFileSync(exportPath));
  const markdownEntries = [...zipFiles.keys()].filter(name => /\.md$/i.test(name));
  if (markdownEntries.length === 0) {
    return unknownReport(page, 'ZIP 不含 Markdown，首版只验收 Markdown 正文', exportPath);
  }
  if (markdownEntries.length > 1) throw new InputError(`ZIP 包含多个 Markdown 正文：${markdownEntries.join('、')}`);
  const markdownEntry = markdownEntries[0];
  const report = checkMarkdown(page, zipFiles.get(markdownEntry).toString('utf8'), { zipFiles, markdownEntry });
  report.export = exportPath;
  report.markdown_entry = markdownEntry;
  return report;
}

function formatReport(report) {
  if (report.status === 'unknown') return `UNKNOWN ${report.page_id}：${report.reason}`;
  const lines = [`${report.status.toUpperCase()} ${report.page_id}`];
  if (report.markdown_entry) lines.push(`正文：${report.markdown_entry}`);
  if (report.checks) {
    lines.push(`标题：${report.checks.title.status}`);
    lines.push(`必含文本：${report.checks.required.filter(item => item.found).length}/${report.checks.required.length}`);
    lines.push(`禁含文本：${report.checks.forbidden.filter(item => item.found).length} 项命中（要求 0）`);
    lines.push(`图片引用：${report.checks.images.count}（要求至少 ${report.checks.images.expected_min}）`);
    if (report.checks.images.assets_folder_expected) {
      lines.push(`图片目录：${report.checks.images.assets_folder_found ? '存在' : '缺失'}（${report.checks.images.assets_folder_expected}）`);
    }
  }
  for (const error of report.errors) lines.push(`- ${error}`);
  return lines.join('\n');
}

function loadPages(pagesPath = DEFAULT_PAGES) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(pagesPath, 'utf8'));
  } catch (error) {
    throw new InputError(`无法读取页面清单：${error.message}`);
  }
  if (!parsed || !Array.isArray(parsed.pages)) throw new InputError('页面清单缺少 pages 数组');
  return parsed;
}

function runCli(argv) {
  const json = argv.includes('--json');
  const args = argv.filter(argument => argument !== '--json');
  if (args.length !== 2) {
    console.error('用法：node check-export.js [--json] <page-id> <导出.md 或 .zip>');
    return EXIT.INPUT;
  }
  const [pageId, exportPath] = args;
  try {
    const manifest = loadPages();
    const page = manifest.pages.find(item => item.id === pageId);
    if (!page) throw new InputError(`页面清单中没有 ${pageId}`);
    const report = checkExportPage(page, exportPath);
    console.log(json ? JSON.stringify(report, null, 2) : formatReport(report));
    return EXIT[report.status.toUpperCase()];
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(`输入错误：${error.message}`);
    return EXIT.INPUT;
  }
}

module.exports = {
  EXIT,
  InputError,
  checkExportPage,
  checkMarkdown,
  extractImageRefs,
  formatReport,
  loadPages,
  parseFrontMatter,
  readZip,
  runCli,
  validateExpected
};

if (require.main === module) process.exitCode = runCli(process.argv.slice(2));
