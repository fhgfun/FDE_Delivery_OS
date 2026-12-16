import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  appendFile,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import YAML from 'yaml';
import { SAMPLE_FIXTURES, writeKnowledgeFixtures } from '../fixtures/oss-knowledge-fixtures.mjs';
const SAMPLE_FILES = ['ai-governance.md', 'enterprise-agent.md', 'fde-delivery.md'];
const INTAKE_FILES = ['alpha-note.md', 'beta-note.html', 'gamma-note.txt'];
const REQUIRED_SAMPLE_FIELDS = [
  'id',
  'title',
  'category',
  'source_url',
  'source_title',
  'source_publisher',
  'content_mode',
  'usage_basis',
  'license',
];

async function loadBuildKnowledge() {
  let module;
  try {
    module = await import('../build-knowledge.mjs');
  } catch (error) {
    assert.fail(`scripts/build-knowledge.mjs 应可导入：${error.message}`);
  }
  assert.equal(
    typeof module.buildKnowledge,
    'function',
    'scripts/build-knowledge.mjs 必须导出 buildKnowledge({ cwd } = {})',
  );
  return module.buildKnowledge;
}

async function makeKnowledgeRoot(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'fde-oss-knowledge-'));
  t.after(async () => {
    await rm(cwd, { recursive: true, force: true });
  });
  await writeKnowledgeFixtures(cwd);
  return cwd;
}

async function invokeBuild(buildKnowledge, cwd) {
  // 在另一个临时目录运行，既验证 cwd 参数，也防止旧实现误写仓库。
  const outside = await mkdtemp(join(tmpdir(), 'fde-oss-knowledge-outside-'));
  const previous = process.cwd();
  try {
    process.chdir(outside);
    return await buildKnowledge({ cwd });
  } finally {
    process.chdir(previous);
    await rm(outside, { recursive: true, force: true });
  }
}

function parseFrontmatter(text, label) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/);
  assert.ok(match, `${label} 必须是带 YAML frontmatter 的 Markdown`);
  return { metadata: YAML.parse(match[1]), body: match[2].trim() };
}

async function readSample(fileName) {
  return parseFrontmatter(SAMPLE_FIXTURES[fileName], fileName);
}

function intakeId(fileName) {
  const normalizedFileName = basename(fileName).normalize('NFKC');
  const digest = createHash('sha256').update(normalizedFileName, 'utf8').digest('hex');
  return `u-${digest.slice(0, 10)}`;
}

function idsOf(index) {
  assert.ok(index && typeof index === 'object', 'buildKnowledge 必须返回 index 对象');
  assert.ok(Array.isArray(index.notes), 'buildKnowledge 返回值必须包含 notes 数组');
  return index.notes.map((note) => note.id).sort();
}

function intakeIdMap(index) {
  assert.ok(index && Array.isArray(index.notes), 'buildKnowledge 必须返回含 notes 数组的 index，才能验证 intake 稳定 ID');
  const entries = index.notes
    .filter((note) => typeof note.source === 'string' && note.source.replaceAll('\\', '/').startsWith('intake/'))
    .map((note) => [basename(note.source.replaceAll('\\', '/')), note.id]);
  return new Map(entries);
}

async function assertOutputFiles(cwd, expectedIds) {
  const diskIndex = YAML.parse(await readFile(join(cwd, 'data', 'knowledge', 'index.yaml'), 'utf8'));
  assert.deepEqual(idsOf(diskIndex), [...expectedIds].sort(), 'data/knowledge/index.yaml 必须包含同一组笔记 ID');

  const publicIndex = JSON.parse(await readFile(join(cwd, 'public', 'data', 'knowledge.json'), 'utf8'));
  assert.deepEqual(idsOf(publicIndex), [...expectedIds].sort(), 'public/data/knowledge.json 必须包含同一组笔记 ID');

  for (const id of expectedIds) {
    const notePath = join(cwd, 'data', 'knowledge', 'notes', `${id}.md`);
    const publicPath = join(cwd, 'public', 'data', 'knowledge', `${id}.json`);
    const [noteMarkdown, publicNote] = await Promise.all([
      readFile(notePath, 'utf8'),
      readFile(publicPath, 'utf8').then(JSON.parse),
    ]);
    assert.ok(noteMarkdown.trim().length > 0, `生成笔记 ${id}.md 不能为空`);
    assert.equal(publicNote.id, id, `public/data/knowledge/${id}.json 的 id 必须匹配文件名`);
    assert.equal(typeof publicNote.text, 'string', `公开笔记 ${id} 必须包含 text 字段`);
    assert.ok(publicNote.text.trim().length > 0, `公开笔记 ${id} 的正文不能为空`);
  }
}

test('buildKnowledge 导出符合约定的函数', async () => {
  await loadBuildKnowledge();
});

test('同时构建三篇样例与 HTML/Markdown/TXT intake，并输出 index、notes 和 public JSON', async (t) => {
  const buildKnowledge = await loadBuildKnowledge();
  const cwd = await makeKnowledgeRoot(t);
  const samples = await Promise.all(SAMPLE_FILES.map(readSample));
  const sampleIds = samples.map((sample) => sample.metadata.id);
  const expectedIds = [...sampleIds, ...INTAKE_FILES.map(intakeId)];

  const index = await invokeBuild(buildKnowledge, cwd);
  assert.deepEqual(idsOf(index), [...expectedIds].sort(), '构建结果必须同时包含固定样例 ID 与哈希 intake ID');

  for (const sample of samples) {
    const note = index.notes.find((item) => item.id === sample.metadata.id);
    assert.ok(note, `索引中缺少样例 ${sample.metadata.id}`);
    for (const field of REQUIRED_SAMPLE_FIELDS) {
      assert.deepEqual(note[field], sample.metadata[field], `样例 ${note.id} 必须保留 frontmatter 字段 ${field}`);
    }
    const generated = await readFile(join(cwd, 'data', 'knowledge', 'notes', `${note.id}.md`), 'utf8');
    assert.ok(generated.includes(sample.body), `生成笔记 ${note.id} 必须保留原创中文摘要正文`);
  }

  await assertOutputFiles(cwd, expectedIds);

  const htmlNote = JSON.parse(
    await readFile(join(cwd, 'public', 'data', 'knowledge', `${intakeId('beta-note.html')}.json`), 'utf8'),
  );
  assert.match(htmlNote.text, /合成验收记录需要保留可追溯的核查步骤/, 'HTML intake 必须抽取正文文本');
  assert.doesNotMatch(htmlNote.text, /<\/?(?:html|body|h1|p|script)\b/i, '公开 HTML intake 笔记不得保留原始 HTML 标签');
});

test('intake ID 只取决于 NFKC 规范化文件名，不受字数、目录顺序或新增笔记影响', async (t) => {
  const buildKnowledge = await loadBuildKnowledge();
  const baselineRoot = await makeKnowledgeRoot(t);
  const baseline = await invokeBuild(buildKnowledge, baselineRoot);
  const baselineMap = intakeIdMap(baseline);
  assert.equal(baselineMap.size, INTAKE_FILES.length, '每条 intake 索引必须保留 intake/<文件名> source');
  for (const fileName of INTAKE_FILES) {
    assert.equal(baselineMap.get(fileName), intakeId(fileName), `${fileName} 的 ID 必须符合文件名 SHA-256 前 10 位`);
  }

  const variantRoot = await makeKnowledgeRoot(t);
  const intakeDirectory = join(variantRoot, 'intake');
  const originalFiles = await readdir(intakeDirectory);
  const contents = await Promise.all(
    originalFiles.map(async (name) => [name, await readFile(join(intakeDirectory, name), 'utf8')]),
  );
  await rm(intakeDirectory, { recursive: true, force: true });
  await mkdir(intakeDirectory, { recursive: true });
  for (const [name, content] of contents.reverse()) {
    await writeFile(join(intakeDirectory, name), content, 'utf8');
  }
  await appendFile(join(intakeDirectory, 'alpha-note.md'), `\n\n${'补充一段完全虚构的中文内容。'.repeat(30)}`, 'utf8');
  await writeFile(join(intakeDirectory, '000-new.txt'), '新增的合成笔记，不应改变任何既有笔记 ID。\n', 'utf8');

  const variant = await invokeBuild(buildKnowledge, variantRoot);
  const variantMap = intakeIdMap(variant);
  for (const fileName of INTAKE_FILES) {
    assert.equal(
      variantMap.get(fileName),
      baselineMap.get(fileName),
      `${fileName} 在正文变长、文件顺序变化并新增笔记后，ID 必须保持稳定`,
    );
  }
  assert.equal(variantMap.get('000-new.txt'), intakeId('000-new.txt'), '新增笔记必须使用自己的稳定哈希 ID');
});

test('intake 文件名先做 NFKC 规范化，再计算 SHA-256 前 10 位', async (t) => {
  const buildKnowledge = await loadBuildKnowledge();
  const cwd = await makeKnowledgeRoot(t);
  const fullWidthName = 'ｎｏｔｅ．ｍｄ';
  await writeFile(join(cwd, 'intake', fullWidthName), '用于验证 Unicode 文件名规范化的合成笔记。\n', 'utf8');

  const index = await invokeBuild(buildKnowledge, cwd);
  const map = intakeIdMap(index);
  assert.equal(map.get(fullWidthName), intakeId('note.md'), '全角文件名与其 NFKC 规范形式必须得到同一个哈希输入');
});

test('样例重复 ID 必须使构建失败并给出清晰错误', async (t) => {
  const buildKnowledge = await loadBuildKnowledge();
  const cwd = await makeKnowledgeRoot(t);
  const duplicateId = (await readSample('ai-governance.md')).metadata.id;
  await copyFile(
    join(cwd, 'data', 'knowledge', 'samples', 'ai-governance.md'),
    join(cwd, 'data', 'knowledge', 'samples', 'duplicate-ai-governance.md'),
  );

  await assert.rejects(
    () => invokeBuild(buildKnowledge, cwd),
    (error) => {
      assert.match(String(error?.message ?? error), /duplicate|重复|sample-ai-governance/i, '重复 ID 错误必须指出冲突');
      assert.match(String(error?.message ?? error), new RegExp(duplicateId, 'i'), '重复 ID 错误必须包含冲突 ID');
      return true;
    },
  );
});

test('规范化后发生碰撞的 intake ID 必须使构建失败', async (t) => {
  const buildKnowledge = await loadBuildKnowledge();
  const cwd = await makeKnowledgeRoot(t);
  await writeFile(join(cwd, 'intake', 'note.md'), '第一个合成文件名。\n', 'utf8');
  await writeFile(join(cwd, 'intake', 'ｎｏｔｅ．ｍｄ'), '规范化后同名的第二个合成文件名。\n', 'utf8');

  await assert.rejects(
    () => invokeBuild(buildKnowledge, cwd),
    (error) => {
      assert.match(String(error?.message ?? error), /duplicate|重复|u-[a-f0-9]{10}/i);
      return true;
    },
  );
});

test('intake 来源链接 sidecar 会写入索引与详情，坏文件按无来源处理', async (t) => {
  const buildKnowledge = await loadBuildKnowledge();
  const cwd = await makeKnowledgeRoot(t);
  const fileName = 'linked-note.md';
  await writeFile(join(cwd, 'intake', fileName), '# 链接笔记\n\n通过链接导入的合成正文。\n', 'utf8');
  await writeFile(
    join(cwd, 'intake', `${fileName}.source.json`),
    JSON.stringify({
      url: 'https://example.com/article',
      title: '网页标题',
      fetched_at: '2026-12-16T00:00:00.000Z',
    }),
    'utf8',
  );
  await writeFile(join(cwd, 'intake', 'broken.source.json'), '{ not json', 'utf8');
  await writeFile(join(cwd, 'intake', 'broken.md'), '没有 sidecar 的合成笔记。\n', 'utf8');

  const index = await invokeBuild(buildKnowledge, cwd);
  const note = index.notes.find((item) => item.id === intakeId(fileName));
  assert.ok(note, '链接导入的 intake 笔记必须进入索引');
  assert.equal(note.title, '网页标题');
  assert.equal(note.source_url, 'https://example.com/article');
  assert.equal(note.source_fetched_at, '2026-12-16T00:00:00.000Z');

  const detail = JSON.parse(
    await readFile(join(cwd, 'public', 'data', 'knowledge', `${note.id}.json`), 'utf8'),
  );
  assert.equal(detail.source_url, 'https://example.com/article');

  const broken = index.notes.find((item) => item.id === intakeId('broken.md'));
  assert.ok(broken, '坏 sidecar 不应影响笔记进入索引');
  assert.equal(broken.source_url, undefined);
});

test('样例缺少任一必需来源或权利字段都必须失败', async (t) => {
  const buildKnowledge = await loadBuildKnowledge();
  for (const field of REQUIRED_SAMPLE_FIELDS) {
    await t.test(`缺少 ${field}`, async (subtest) => {
      const cwd = await makeKnowledgeRoot(subtest);
      const samplePath = join(cwd, 'data', 'knowledge', 'samples', 'ai-governance.md');
      const sample = parseFrontmatter(await readFile(samplePath, 'utf8'), 'ai-governance.md');
      delete sample.metadata[field];
      await writeFile(
        samplePath,
        `---\n${YAML.stringify(sample.metadata)}---\n${sample.body}\n`,
        'utf8',
      );

      await assert.rejects(
        () => invokeBuild(buildKnowledge, cwd),
        (error) => {
          assert.match(String(error?.message ?? error), new RegExp(field, 'i'), `校验错误必须指出缺失字段 ${field}`);
          return true;
        },
      );
    });
  }
});
