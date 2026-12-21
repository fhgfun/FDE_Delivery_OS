// 文件夹采集器（P0）的契约测试：只搬运受支持的文本材料，幂等、可覆盖、不写盘于 dry-run。
// 每个用例都在独立临时工作目录里跑 CLI，不触碰仓库内的 intake/ 与 .cache/。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const SCRIPT = fileURLToPath(new URL('../collector-folder.mjs', import.meta.url));

async function makeWorkspace() {
  const work = await mkdtemp(join(tmpdir(), 'fde-collector-'));
  const source = join(work, 'source');
  await mkdir(join(source, 'sub'), { recursive: true });
  await writeFile(join(source, '纪要.md'), '# 纪要\n第一次访谈。\n', 'utf8');
  await writeFile(join(source, 'sub', 'notes.txt'), '现场记录\n', 'utf8');
  await writeFile(join(source, 'poster.png'), 'binary', 'utf8');
  await writeFile(join(source, '.hidden.md'), '跳过我', 'utf8');
  return { work, source };
}

async function runCollect(work, source, extra = []) {
  const { stdout } = await exec(process.execPath, [SCRIPT, '--root', source, ...extra], { cwd: work });
  return stdout;
}

async function listIntake(work) {
  return (await readdir(join(work, 'intake'))).sort();
}

test('只同步受支持的文本文件，并写下来源旁车', async () => {
  const { work, source } = await makeWorkspace();
  const stdout = await runCollect(work, source);

  const files = await listIntake(work);
  const bodies = files.filter((name) => !name.endsWith('.source.json'));
  const sidecars = files.filter((name) => name.endsWith('.source.json'));

  assert.equal(bodies.length, 2, `应同步 2 个文本文件，实际 ${bodies.join(', ')}`);
  assert.equal(sidecars.length, 2);
  assert.ok(bodies.some((name) => name.includes('纪要')));
  assert.ok(bodies.some((name) => name.includes('notes')));
  assert.ok(!files.some((name) => name.includes('poster')), '图片不应被同步');
  assert.ok(!files.some((name) => name.includes('.hidden')), '隐藏文件不应被同步');
  assert.match(stdout, /扫描完成/);

  const sidecarName = sidecars.find((name) => name.includes('纪要'));
  const meta = JSON.parse(await readFile(join(work, 'intake', sidecarName), 'utf8'));
  assert.equal(meta.source_kind, 'folder');
  assert.equal(meta.relative_path, '纪要.md');
  assert.match(meta.sha256, /^[0-9a-f]{64}$/);
  assert.ok(Number.isInteger(meta.bytes) && meta.bytes > 0);
});

test('重复扫描是幂等的，不会越同步越多', async () => {
  const { work, source } = await makeWorkspace();
  await runCollect(work, source);
  const first = await listIntake(work);

  const stdout = await runCollect(work, source);
  const second = await listIntake(work);

  assert.deepEqual(second, first);
  assert.match(stdout, /未变 2/);
});

test('内容变化时原地覆盖同一目标文件', async () => {
  const { work, source } = await makeWorkspace();
  await runCollect(work, source);
  const before = await listIntake(work);
  const target = before.find((name) => name.includes('纪要') && !name.endsWith('.source.json'));

  await writeFile(join(source, '纪要.md'), '# 纪要\n第二次访谈补充。\n', 'utf8');
  const stdout = await runCollect(work, source);

  assert.deepEqual(await listIntake(work), before, '不应产生新文件');
  assert.match(stdout, /更新 1/);
  assert.match(await readFile(join(work, 'intake', target), 'utf8'), /第二次访谈补充/);
});

test('--dry-run 只打印计划，不写盘', async () => {
  const { work, source } = await makeWorkspace();
  const stdout = await runCollect(work, source, ['--dry-run']);

  assert.match(stdout, /将新增/);
  await assert.rejects(() => listIntake(work), /ENOENT/);
});

test('根目录不存在时以非零码退出', async () => {
  const work = await mkdtemp(join(tmpdir(), 'fde-collector-'));
  await assert.rejects(
    () => runCollect(work, join(work, 'missing')),
    (error) => error.code === 1 && /根目录不存在/.test(error.stderr)
  );
});
