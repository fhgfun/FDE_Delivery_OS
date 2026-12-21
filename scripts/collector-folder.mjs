#!/usr/bin/env node
// 文件夹采集器（P0）：扫描用户指定目录，把文本类材料增量同步到 intake/。
//
// 设计边界（与产品原则一致）：
// - 只「搬运 + 记录出处」，不写证据索引、不改关卡状态、不代替人做判定。
// - 目标文件名由「根目录 + 相对路径」决定，内容变化时原地覆盖，便于同步最新版。
// - 旁车 <文件名>.source.json 记录来源，build-knowledge 只读其中的 title / fetched_at。
//
// 用法：
//   node scripts/collector-folder.mjs --root ./materials/my-project [--slug my-project] [--once|--watch]
//   npm run collect:folder -- --root ./materials/my-project --slug my-project
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import { watch } from 'node:fs';

const INTAKE_DIR = resolve(process.cwd(), 'intake');
const STATE_FILE = resolve(process.cwd(), '.cache', 'collector-folder.json');
const ALLOWED = new Set(['.html', '.htm', '.md', '.txt']);
const SKIP_DIRS = new Set(['.git', 'node_modules', '.cache', 'dist', 'public', '__pycache__', '.venv', 'venv']);
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;

function parseArgs(argv) {
  const options = {
    root: '',
    slug: '',
    watch: false,
    dryRun: false,
    maxBytes: DEFAULT_MAX_BYTES,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--root') options.root = argv[index + 1] ?? '';
    else if (arg === '--slug') options.slug = argv[index + 1] ?? '';
    else if (arg === '--watch') options.watch = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--max-bytes') options.maxBytes = Number(argv[index + 1]) || DEFAULT_MAX_BYTES;
    else if (arg === '--help' || arg === '-h') options.help = true;
  }
  return options;
}

function usage() {
  console.log(`用法：node scripts/collector-folder.mjs --root <目录> [选项]

  --root <目录>      必填，要同步的根目录
  --slug <项目>      可选，写入 intake/ 的文件名前缀，便于按项目区分
  --once             扫描一次后退出（默认）
  --watch            驻留监听，目录有变化时增量同步（Ctrl+C 退出）
  --dry-run          只打印将要同步的文件，不写盘、不改状态
  --max-bytes <n>    单文件大小上限，默认 5MB
`);
}

function safeStem(name) {
  const normalized = String(name).normalize('NFKC').trim();
  const cleaned = normalized
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return cleaned || 'note';
}

function shortHash(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 8);
}

async function loadState() {
  if (!existsSync(STATE_FILE)) return {};
  try {
    return JSON.parse(await readFile(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

async function saveState(state) {
  await mkdir(resolve(STATE_FILE, '..'), { recursive: true });
  await writeFile(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

// 递归收集候选文件；跳过隐藏目录、依赖目录与符号链接（避免越界读取）。
async function walk(dir, rootReal, found) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    console.warn(`跳过无法读取的目录：${dir}（${error.code ?? error.message}）`);
    return;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
      await walk(full, rootReal, found);
      continue;
    }
    if (!entry.isFile()) continue;
    if (entry.name.startsWith('.')) continue;
    if (!ALLOWED.has(extname(entry.name).toLowerCase())) continue;
    let fileReal;
    try {
      fileReal = await realpath(full);
    } catch {
      continue;
    }
    if (fileReal !== rootReal && !fileReal.startsWith(rootReal + sep)) continue;
    found.push({ full: fileReal, rel: relative(rootReal, fileReal).split(sep).join('/') });
  }
}

function buildTarget(rel, slug) {
  const ext = extname(rel).toLowerCase();
  const stem = safeStem(basename(rel, ext));
  const pathKey = shortHash(rel);
  const prefix = slug ? `${safeStem(slug)}--` : '';
  return `${prefix}${stem}-${pathKey}${ext}`;
}

async function collectOnce(options, state) {
  const rootReal = await realpath(resolve(options.root));
  const found = [];
  await walk(rootReal, rootReal, found);
  found.sort((a, b) => a.rel.localeCompare(b.rel));

  const summary = { total: found.length, copied: 0, updated: 0, unchanged: 0, skipped: 0 };
  const stamp = new Date().toISOString();

  for (const item of found) {
    const info = await stat(item.full);
    if (info.size > options.maxBytes) {
      console.warn(`跳过（超过上限 ${options.maxBytes} 字节）：${item.rel}`);
      summary.skipped += 1;
      continue;
    }
    const raw = await readFile(item.full);
    const digest = createHash('sha256').update(raw).digest('hex');
    const target = buildTarget(item.rel, options.slug);
    const key = `${rootReal}::${item.rel}`;
    const previous = state[key];
    if (previous && previous.sha256 === digest && existsSync(join(INTAKE_DIR, previous.target))) {
      summary.unchanged += 1;
      continue;
    }

    const isUpdate = Boolean(previous);
    if (options.dryRun) {
      console.log(`${isUpdate ? '将更新' : '将新增'}  ${item.rel}  →  intake/${target}`);
      summary[isUpdate ? 'updated' : 'copied'] += 1;
      continue;
    }

    await mkdir(INTAKE_DIR, { recursive: true });
    await writeFile(join(INTAKE_DIR, target), raw);
    await writeFile(
      join(INTAKE_DIR, `${target}.source.json`),
      `${JSON.stringify(
        {
          source_kind: 'folder',
          relative_path: item.rel,
          slug: options.slug || null,
          title: basename(item.rel, extname(item.rel)),
          fetched_at: stamp,
          sha256: digest,
          bytes: info.size,
          note: '由 scripts/collector-folder.mjs 从本地目录同步；原始文件仍在原目录，本文件是副本。',
        },
        null,
        2
      )}\n`,
      'utf8'
    );
    state[key] = { target, sha256: digest, at: stamp };
    summary[isUpdate ? 'updated' : 'copied'] += 1;
    console.log(`${isUpdate ? '已更新' : '已新增'}  ${item.rel}  →  intake/${target}`);
  }

  if (!options.dryRun) await saveState(state);
  console.log(
    `扫描完成：候选 ${summary.total} 个，新增 ${summary.copied}，更新 ${summary.updated}，未变 ${summary.unchanged}，跳过 ${summary.skipped}`
  );
  if (summary.copied + summary.updated > 0 && !options.dryRun) {
    console.log('下一步：运行 npm run build:data 重建知识库与驾驶舱数据（npm start 会自动执行）。');
  }
  return summary;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help || !options.root) {
    usage();
    process.exit(options.help ? 0 : 1);
  }
  if (!existsSync(options.root)) {
    console.error(`根目录不存在：${options.root}`);
    process.exit(1);
  }

  const state = await loadState();
  await collectOnce(options, state);

  if (options.watch && !options.dryRun) {
    let timer = null;
    let running = false;
    console.log(`监听中：${resolve(options.root)}（Ctrl+C 退出）`);
    watch(resolve(options.root), { recursive: true }, (event, filename) => {
      if (!filename) return;
      if (!ALLOWED.has(extname(filename).toLowerCase())) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(async () => {
        if (running) return;
        running = true;
        try {
          await collectOnce(options, state);
        } catch (error) {
          console.error(`同步失败：${error.message}`);
        } finally {
          running = false;
        }
      }, 800);
    });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
