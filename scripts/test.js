// 汇总测试运行器：依次运行全部离线测试，最后统一汇总。
// 特点：某个测试文件失败不中断后续文件；同时静态校验用户脚本元数据。
// 用法：node scripts/test.js（或 npm test），任一失败则退出码 1。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');

// 测试文件清单：标注必需或可选（可选文件不存在时跳过并记为 skipped）。
const SUITES = [
  { file: 'universal-clipper/tests/test-core.js', required: true },
  { file: 'universal-clipper/tests/test-snowman.js', required: true },
  { file: 'universal-clipper/tests/test-xueqiu-api.js', required: true },
  { file: 'universal-clipper/tests/test-workflow.js', required: true },
  { file: 'universal-clipper/tests/test-ui.js', required: true },
  { file: 'universal-clipper/tests/test-entry.js', required: true },
  { file: 'universal-clipper/compatibility/tests/test-compatibility.js', required: true },
  { file: 'universal-clipper/compatibility/tests/test-export-checker.js', required: true },
  { file: 'universal-clipper/compatibility/run-offline.js', required: true },
  { file: 'universal-clipper/tests/test-edge-perf.js', required: false },
  { file: 'yt-time-sort/tests/test-yt-time-sort.js', required: false },
  { file: 'x-ui-enhancer/tests/test-x-ui-enhancer.js', required: true },
];

const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

// ---------------------------------------------------------------- 静态校验
// 找出仓库内所有用户脚本（跳过依赖与 Git 目录）。
function findUserScripts() {
  const found = [];
  const skip = new Set(['node_modules', '.git']);
  (function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (skip.has(entry.name)) continue;
        walk(path.join(dir, entry.name));
      } else if (entry.isFile() && entry.name.endsWith('.user.js')) {
        found.push(path.relative(ROOT, path.join(dir, entry.name)).split(path.sep).join('/'));
      }
    }
  })(ROOT);
  return found.sort();
}

// 读取 // @key value 形式的一条元数据。
function readMeta(text, key) {
  const re = new RegExp('^//\\s*@' + key + '\\s+(\\S+)\\s*$', 'm');
  const m = text.match(re);
  return m ? m[1] : null;
}

// 脚本内声明的版本号：const VERSION = 'x' 或 version: 'x'。
function readCodeVersions(text) {
  const versions = [];
  for (const m of text.matchAll(/const\s+VERSION\s*=\s*['"]([^'"]+)['"]/g)) versions.push(m[1]);
  for (const m of text.matchAll(/\bversion\s*:\s*['"](\d+\.\d+\.\d+)['"]/g)) versions.push(m[1]);
  return versions;
}

function checkMetadata() {
  const rows = [];
  for (const rel of findUserScripts()) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const metaVersion = readMeta(text, 'version');
    const codeVersions = readCodeVersions(text);
    const updateURL = readMeta(text, 'updateURL');
    const downloadURL = readMeta(text, 'downloadURL');
    const problems = [];
    const notes = [];

    if (!metaVersion) {
      problems.push('缺少 @version');
    } else if (codeVersions.length === 0) {
      notes.push('脚本内未声明版本号，跳过版本比对');
    } else {
      const mismatch = codeVersions.filter((v) => v !== metaVersion);
      if (mismatch.length) {
        problems.push(`@version ${metaVersion} 与脚本内版本号 ${[...new Set(mismatch)].join(' / ')} 不一致`);
      }
    }

    if (updateURL && downloadURL) {
      if (updateURL !== downloadURL) problems.push('@updateURL 与 @downloadURL 不一致');
    } else if (updateURL || downloadURL) {
      problems.push('@updateURL 与 @downloadURL 必须成对声明');
    } else {
      notes.push('未声明更新地址');
    }

    rows.push({ file: rel, version: metaVersion || '—', ok: problems.length === 0, problems, notes });
  }
  return rows;
}

// ---------------------------------------------------------------- 运行测试
function parseCounts(stdout) {
  // 兼容 “通过 N / 失败 M” 与 “PASS n / FAIL m” 两种自带计数。
  const zh = stdout.match(/通过\s*(\d+)\s*\/\s*失败\s*(\d+)/);
  if (zh) return { pass: Number(zh[1]), fail: Number(zh[2]) };
  return { pass: null, fail: null };
}

function runSuite(entry) {
  if (!exists(entry.file)) {
    return { ...entry, status: entry.required ? 'missing' : 'skipped', code: entry.required ? 1 : 0, pass: null, fail: null, output: '' };
  }
  const r = spawnSync(process.execPath, [path.join(ROOT, entry.file)], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  const stdout = r.stdout || '';
  const stderr = r.stderr || '';
  const code = typeof r.status === 'number' ? r.status : 1;
  const counts = parseCounts(stdout);
  return { ...entry, status: code === 0 ? 'ok' : 'failed', code, pass: counts.pass, fail: counts.fail, output: stdout + stderr };
}

function pad(text, width) {
  // 中文字符占两列，按显示宽度补齐。
  const value = String(text == null ? '—' : text);
  let widthUsed = 0;
  for (const ch of value) widthUsed += /[\u4e00-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1;
  return value + ' '.repeat(Math.max(0, width - widthUsed));
}

function main() {
  const results = [];
  for (const entry of SUITES) {
    process.stdout.write(`运行 ${entry.file} ... `);
    const result = runSuite(entry);
    results.push(result);
    if (result.status === 'ok' || result.status === 'skipped') process.stdout.write('完成\n');
    else process.stdout.write('失败\n');
  }

  // 失败的测试文件完整输出，便于定位。
  for (const r of results) {
    if (r.status === 'failed' || r.status === 'missing') {
      console.log(`\n----- ${r.file}（退出码 ${r.code}） -----`);
      console.log(r.output.trim() || '（无输出）');
    }
  }

  console.log('\n== 测试汇总 ==');
  console.log(pad('测试文件', 46) + pad('通过', 8) + pad('失败', 8) + '结果');
  for (const r of results) {
    const label = r.status === 'ok' ? 'ok' : r.status === 'skipped' ? '跳过（可选文件不存在）' : r.status === 'missing' ? '缺失' : 'FAIL';
    console.log(pad(r.file, 46) + pad(r.pass, 8) + pad(r.fail, 8) + label);
  }

  const metaRows = checkMetadata();
  console.log('\n== 用户脚本静态校验 ==');
  console.log(pad('脚本', 46) + pad('@version', 12) + '结果');
  for (const m of metaRows) {
    const label = m.ok ? 'ok' : 'FAIL：' + m.problems.join('；');
    console.log(pad(m.file, 46) + pad(m.version, 12) + label);
    if (m.ok && m.notes.length) console.log(pad('', 46) + pad('', 12) + '备注：' + m.notes.join('；'));
  }

  const totalPass = results.reduce((n, r) => n + (r.pass || 0), 0);
  const totalFail = results.reduce((n, r) => n + (r.fail || 0), 0);
  const badSuites = results.filter((r) => r.status === 'failed' || r.status === 'missing').length;
  const badMeta = metaRows.filter((m) => !m.ok).length;
  const skipped = results.filter((r) => r.status === 'skipped').length;

  console.log(`\n合计：通过 ${totalPass} 项，失败 ${totalFail} 项；测试文件失败 ${badSuites} 个，跳过 ${skipped} 个；元数据问题 ${badMeta} 个。`);
  const ok = badSuites === 0 && badMeta === 0 && totalFail === 0;
  console.log(ok ? 'TEST OK' : 'TEST FAILED');
  process.exit(ok ? 0 : 1);
}

main();
