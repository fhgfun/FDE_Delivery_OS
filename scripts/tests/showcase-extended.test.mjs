import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import {
  buildShowcase,
  createShowcaseSnapshot,
  renderShowcase,
} from '../build-showcase.mjs';

const FIXTURE_ROOT = fileURLToPath(new URL('../fixtures/oss-showcase/', import.meta.url));
const SHOWCASE_SCRIPT = fileURLToPath(new URL('../build-showcase.mjs', import.meta.url));
const ENGAGEMENT_PATH = 'data/engagements/demo-aurora/engagement.yaml';
const ENGAGEMENT_DIRECTORY = 'data/engagements/demo-aurora';
const execFileAsync = promisify(execFile);
const ALLOWED_SNAPSHOT_FIELDS = new Set([
  'schema_version',
  'audience',
  'engagement',
  'summary',
  'highlights',
  'artifacts',
  'stages',
  'acceptance',
  'metrics',
  'privacy_notice',
  'demo_notice',
]);
const ALLOWED_ENGAGEMENT_FIELDS = new Set([
  'id',
  'name',
  'client',
  'industry',
  'status',
  'is_demo',
  'summary',
  'started_at',
  'completed_at',
  'demo_notice',
]);
const ALLOWED_ARTIFACT_FIELDS = new Set(['id', 'type', 'title', 'url', 'description']);
const FORBIDDEN_FIELDS = new Set([
  'owner',
  'assessed_by',
  'checked_by',
  'participants',
  'source',
  'source_evidence',
  'raw_evidence',
  'evidence',
  'evidence_items',
  'path',
  'private_path',
  'absolute_path',
  'internal_notes',
  'nested_private',
  'note',
]);
const clone = (value) => structuredClone(value);

async function makeShowcaseRoot(t) {
  const root = await mkdtemp(join(tmpdir(), 'fde-oss-showcase-extended-'));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  await cp(FIXTURE_ROOT, root, { recursive: true, force: true });
  const privatePath = join(root, 'private', 'raw-evidence.txt').replaceAll('\\', '/');
  const engagementPath = join(root, ENGAGEMENT_PATH);
  const source = await readFile(engagementPath, 'utf8');
  await writeFile(engagementPath, source.replaceAll('__PRIVATE_PATH__', privatePath), 'utf8');
  const record = YAML.parse(await readFile(engagementPath, 'utf8'));
  return { root, record, privatePath };
}

async function saveRecord(root, record) {
  await writeFile(join(root, ENGAGEMENT_PATH), YAML.stringify(record), 'utf8');
}

function visitObject(value, visitor, path = '$') {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    visitor(key, child, `${path}.${key}`);
    visitObject(child, visitor, `${path}.${key}`);
  }
}

function assertSafeSnapshot(snapshot, audience, privatePath, root) {
  assert.ok(snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot));
  assert.equal(snapshot.audience, audience);
  assert.equal(typeof snapshot.privacy_notice, 'string');
  assert.match(snapshot.privacy_notice, /隐私/);
  for (const key of Object.keys(snapshot)) {
    assert.ok(ALLOWED_SNAPSHOT_FIELDS.has(key), `扩展快照包含白名单外字段：${key}`);
  }
  for (const key of Object.keys(snapshot.engagement)) {
    assert.ok(ALLOWED_ENGAGEMENT_FIELDS.has(key), `engagement 包含白名单外字段：${key}`);
  }
  for (const artifact of snapshot.artifacts) {
    for (const key of Object.keys(artifact)) {
      assert.ok(ALLOWED_ARTIFACT_FIELDS.has(key), `artifact 包含白名单外字段：${key}`);
    }
  }
  if (snapshot.engagement.is_demo) {
    assert.match(snapshot.demo_notice, /虚构|演示/);
  } else {
    assert.ok(!snapshot.demo_notice, '非 demo 不得保留 demo 声明');
    assert.ok(!snapshot.engagement.demo_notice, '非 demo engagement 不得保留 demo 声明');
  }
  visitObject(snapshot, (key, _value, path) => {
    assert.equal(FORBIDDEN_FIELDS.has(key), false, `快照不得包含敏感字段：${path}`);
    assert.doesNotMatch(key, /private_canary/i);
  });
  const serialized = JSON.stringify(snapshot);
  assert.ok(!serialized.includes('PRIVATE_CANARY'));
  for (const sensitivePath of new Set([privatePath, privatePath.replaceAll('/', '\\'), root, root.replaceAll('\\', '/')])) {
    assert.ok(!serialized.includes(sensitivePath));
  }
}

function assertStaticHtml(html) {
  assert.match(html, /^\s*<!doctype html>/i);
  assert.doesNotMatch(html, /<\s*(?:script|iframe)\b/i);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(html, /\bfetch\s*\(|XMLHttpRequest\b|axios\s*\./i);
  assert.ok(!html.toLowerCase().includes('/api'));
}

async function listOutputFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filePath = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listOutputFiles(filePath));
    else if (entry.isFile()) files.push(filePath);
  }
  return files;
}

test('非 demo 不渲染虚构演示标头或声明，demo 声明保持不变', async (t) => {
  const { record, privatePath, root } = await makeShowcaseRoot(t);
  record.engagement.is_demo = false;
  const snapshot = createShowcaseSnapshot(clone(record), 'client');
  assertSafeSnapshot(snapshot, 'client', privatePath, root);
  const html = renderShowcase(snapshot);
  assertStaticHtml(html);
  assert.ok(!html.includes('虚构演示'));
  assert.ok(!html.includes('aria-label="演示声明"'));
  assert.ok(!html.includes('class="notice demo"'));

  const demoRecord = clone(record);
  demoRecord.engagement.is_demo = true;
  const demoSnapshot = createShowcaseSnapshot(demoRecord, 'client');
  assert.match(demoSnapshot.demo_notice, /虚构演示/);
  assert.match(renderShowcase(demoSnapshot), /虚构演示/);
});

test('阶段、验收和指标使用独立白名单，public 必须显式开启', async (t) => {
  const { record, privatePath, root } = await makeShowcaseRoot(t);
  record.stages = [{
    id: 'stage.validation',
    status: 'passed',
    checked_by: 'PRIVATE_CANARY_CHECKER',
    participants: ['PRIVATE_CANARY_PARTICIPANT'],
    evidence: ['PRIVATE_CANARY_EVIDENCE'],
    note: 'PRIVATE_CANARY_STAGE_NOTE',
    source: 'PRIVATE_CANARY_STAGE_SOURCE',
  }];
  record.acceptance = {
    criteria_version: '1.0',
    locked_at: '2026-02-01',
    participants: ['PRIVATE_CANARY_ACCEPTANCE_PARTICIPANT'],
    source: 'PRIVATE_CANARY_ACCEPTANCE_SOURCE',
    targets: [{
      metric: 'metric.answer_accuracy',
      unit: 'ratio',
      baseline: null,
      target: 0.9,
      direction: 'at-least',
      eval_metric: 'answer_accuracy',
      eval_k: 25,
      note: 'PRIVATE_CANARY_TARGET_NOTE',
      source: 'PRIVATE_CANARY_TARGET_SOURCE',
    }],
  };
  record.metric_values = [{
    metric: 'metric.answer_accuracy',
    value: 0.93,
    unit: 'ratio',
    captured_at: '2026-02-02',
    owner: 'PRIVATE_CANARY_METRIC_OWNER',
    source_evidence: ['PRIVATE_CANARY_METRIC_EVIDENCE'],
    note: 'PRIVATE_CANARY_METRIC_NOTE',
  }];

  const expectedStages = [{ id: 'stage.validation', status: 'passed' }];
  const expectedAcceptance = {
    criteria_version: '1.0',
    locked_at: '2026-02-01',
    targets: [{
      metric: 'metric.answer_accuracy',
      unit: 'ratio',
      baseline: null,
      target: 0.9,
      direction: 'at-least',
      eval_metric: 'answer_accuracy',
      eval_k: 25,
    }],
  };
  const expectedMetrics = [{
    metric: 'metric.answer_accuracy',
    value: 0.93,
    unit: 'ratio',
    captured_at: '2026-02-02',
  }];

  const client = createShowcaseSnapshot(clone(record), 'client');
  assertSafeSnapshot(client, 'client', privatePath, root);
  assert.deepEqual(client.stages, expectedStages);
  assert.deepEqual(client.acceptance, expectedAcceptance);
  assert.deepEqual(client.metrics, expectedMetrics);

  const publicDefault = createShowcaseSnapshot(clone(record), 'public');
  assertSafeSnapshot(publicDefault, 'public', privatePath, root);
  for (const key of ['stages', 'acceptance', 'metrics']) {
    assert.equal(Object.hasOwn(publicDefault, key), false, `public 默认不得包含 ${key}`);
  }

  record.showcase = {
    public: {
      include_stages: true,
      include_acceptance: true,
      include_metrics: true,
    },
  };
  const publicEnabled = createShowcaseSnapshot(clone(record), 'public');
  assertSafeSnapshot(publicEnabled, 'public', privatePath, root);
  assert.deepEqual(publicEnabled.stages, expectedStages);
  assert.deepEqual(publicEnabled.acceptance, expectedAcceptance);
  assert.deepEqual(publicEnabled.metrics, expectedMetrics);
  const html = renderShowcase(publicEnabled);
  assertStaticHtml(html);
  assert.ok(html.includes('stage.validation'));
  assert.ok(html.includes('metric.answer_accuracy'));
  assert.ok(html.includes('0.93'));
  assert.ok(!html.includes('PRIVATE_CANARY'));
});

test('showcase 受众覆盖摘要和亮点，items 默认仅 client 且 public 需显式选择', async (t) => {
  const { record, privatePath, root } = await makeShowcaseRoot(t);
  record.showcase = {
    client: {
      summary: '客户受众的合成摘要',
      highlights: [{ text: '客户受众亮点', note: 'PRIVATE_CANARY_HIGHLIGHT_NOTE' }],
    },
    public: {
      summary: '公众受众的合成摘要',
      highlights: ['公众受众亮点'],
    },
    items: [
      {
        id: 'client-local',
        type: 'report',
        title: '默认客户报告',
        description: '只选择本地报告，不暴露源路径。',
        path: 'deliverables/client.md',
      },
      {
        id: 'public-link',
        type: 'link',
        title: '公开参考',
        description: '明确允许公众查看。',
        url: 'https://example.com/public-reference',
        audiences: ['public'],
      },
      {
        id: 'shared-link',
        type: 'link',
        title: '双受众参考',
        description: '明确允许客户和公众查看。',
        url: 'https://example.com/shared-reference',
        audiences: ['client', 'public'],
      },
    ],
  };

  const client = createShowcaseSnapshot(clone(record), 'client');
  const publicSnapshot = createShowcaseSnapshot(clone(record), 'public');
  assertSafeSnapshot(client, 'client', privatePath, root);
  assertSafeSnapshot(publicSnapshot, 'public', privatePath, root);
  assert.equal(client.summary, '客户受众的合成摘要');
  assert.equal(publicSnapshot.summary, '公众受众的合成摘要');
  assert.deepEqual(client.highlights, [{ text: '客户受众亮点' }]);
  assert.deepEqual(publicSnapshot.highlights, [{ text: '公众受众亮点' }]);
  assert.deepEqual(client.artifacts.map((item) => item.id), ['client-local', 'shared-link']);
  assert.deepEqual(publicSnapshot.artifacts.map((item) => item.id), ['public-link', 'shared-link']);
  assert.equal(client.artifacts[0].url, 'assets/client-local.md');
  for (const snapshot of [client, publicSnapshot]) {
    const serialized = JSON.stringify(snapshot);
    assert.ok(!serialized.includes('deliverables/client.md'));
    assert.ok(!serialized.includes('audiences'));
    assert.ok(!serialized.includes('demo-report'), '存在 showcase 时不得回退并暴露 root artifacts');
  }
});

test('buildShowcase 仅复制 showcase 明确选择的本地成果到各受众独立 assets', async (t) => {
  const { root, record, privatePath } = await makeShowcaseRoot(t);
  const deliverables = join(root, ENGAGEMENT_DIRECTORY, 'deliverables');
  await mkdir(deliverables, { recursive: true });
  const reportText = '# 完全虚构的合成报告\n\n仅用于安全复制测试。\n';
  await Promise.all([
    writeFile(join(deliverables, 'report.md'), reportText, 'utf8'),
    writeFile(join(deliverables, 'diagram.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47])),
    writeFile(join(deliverables, 'summary.pdf'), '%PDF-1.4\nsynthetic\n', 'utf8'),
    writeFile(join(deliverables, 'walkthrough.mp4'), Buffer.from([0x00, 0x00, 0x00, 0x18])),
  ]);
  record.showcase = {
    items: [
      {
        id: 'showcase-report',
        type: 'report',
        title: '合成报告',
        description: '双受众共享报告。',
        path: 'deliverables/report.md',
        audiences: ['client', 'public'],
      },
      {
        id: 'client-image',
        type: 'image',
        title: '客户架构图',
        description: '默认仅客户可见。',
        path: 'deliverables/diagram.png',
      },
      {
        id: 'client-pdf',
        type: 'pdf',
        title: '客户 PDF',
        description: '客户 PDF 成果。',
        path: 'deliverables/summary.pdf',
        audiences: ['client'],
      },
      {
        id: 'public-video',
        type: 'video',
        title: '公开视频',
        description: '明确公开的视频。',
        path: 'deliverables/walkthrough.mp4',
        audiences: ['public'],
      },
      {
        id: 'public-link',
        type: 'link',
        title: '公开来源',
        description: '安全 HTTPS 来源。',
        url: 'https://example.com/source',
        audiences: ['public'],
      },
    ],
  };
  await saveRecord(root, record);
  const outputDir = join(root, 'dist', 'showcase');
  await buildShowcase({ engagement: ENGAGEMENT_PATH, audience: 'client', outputDir, root });
  await buildShowcase({ engagement: ENGAGEMENT_PATH, audience: 'public', outputDir, root });

  const snapshots = {};
  for (const audience of ['client', 'public']) {
    const audienceDirectory = join(outputDir, audience);
    const snapshot = JSON.parse(await readFile(join(audienceDirectory, 'snapshot.json'), 'utf8'));
    snapshots[audience] = snapshot;
    assertSafeSnapshot(snapshot, audience, privatePath, root);
    const html = await readFile(join(audienceDirectory, 'index.html'), 'utf8');
    assertStaticHtml(html);
    for (const artifact of snapshot.artifacts) {
      assert.ok(/^https:\/\//.test(artifact.url) || artifact.url.startsWith('assets/'));
    }
    assert.ok(!JSON.stringify(snapshot).includes('deliverables/'));
    assert.ok(!html.includes('deliverables/'));
    const reportAsset = join(audienceDirectory, 'assets', 'showcase-report.md');
    assert.equal(await readFile(reportAsset, 'utf8'), reportText);
    const assetStat = await lstat(reportAsset);
    assert.equal(assetStat.isFile(), true);
    assert.equal(assetStat.isSymbolicLink(), false);
  }

  assert.deepEqual(snapshots.client.artifacts.map((item) => item.id), ['showcase-report', 'client-image', 'client-pdf']);
  assert.deepEqual(snapshots.public.artifacts.map((item) => item.id), ['showcase-report', 'public-video', 'public-link']);
  assert.notEqual(
    await realpath(join(outputDir, 'client', 'assets', 'showcase-report.md')),
    await realpath(join(outputDir, 'public', 'assets', 'showcase-report.md')),
  );
  await assert.rejects(readFile(join(outputDir, 'public', 'assets', 'client-image.png')), { code: 'ENOENT' });
  await assert.rejects(readFile(join(outputDir, 'client', 'assets', 'public-video.mp4')), { code: 'ENOENT' });
  for (const filePath of await listOutputFiles(outputDir)) {
    assert.ok(!readFileSyncText(await readFile(filePath)).includes('PRIVATE_CANARY'), relative(outputDir, filePath));
  }
});

function readFileSyncText(content) {
  return content.toString('utf8');
}

test('buildShowcase 拒绝目录外路径、不允许的扩展名和非普通文件', async (t) => {
  const { root, record } = await makeShowcaseRoot(t);
  const deliverables = join(root, ENGAGEMENT_DIRECTORY, 'deliverables');
  await mkdir(deliverables, { recursive: true });
  await writeFile(join(root, 'outside.md'), 'PRIVATE_CANARY_OUTSIDE', 'utf8');
  await writeFile(join(deliverables, 'notes.txt'), 'PRIVATE_CANARY_TEXT', 'utf8');
  await mkdir(join(deliverables, 'directory.md'));

  const cases = [
    ['目录外路径', '../../../outside.md'],
    ['不允许的扩展名', 'deliverables/notes.txt'],
    ['非普通文件', 'deliverables/directory.md'],
  ];
  for (const [label, path] of cases) {
    await t.test(label, async () => {
      const candidate = clone(record);
      candidate.showcase = {
        items: [{ id: 'unsafe-local', type: 'report', title: '不应构建', description: '', path }],
      };
      await saveRecord(root, candidate);
      await assert.rejects(
        buildShowcase({
          engagement: ENGAGEMENT_PATH,
          audience: 'client',
          outputDir: join(root, 'dist', label),
          root,
        }),
        /路径|文件|扩展|类型|engagement|path|file|directory|symbolic|普通|符号/i,
      );
    });
  }
});

test('CLI 支持 slug，默认构建双受众且 --audience 可只构建一个', async (t) => {
  const { root } = await makeShowcaseRoot(t);
  await execFileAsync(process.execPath, [
    SHOWCASE_SCRIPT,
    '--engagement',
    'demo-aurora',
    '--output',
    'dist/showcase',
  ], { cwd: root });

  for (const audience of ['client', 'public']) {
    const snapshot = JSON.parse(await readFile(join(root, 'dist', 'showcase', audience, 'snapshot.json'), 'utf8'));
    assert.equal(snapshot.audience, audience);
  }

  await execFileAsync(process.execPath, [
    SHOWCASE_SCRIPT,
    '--engagement',
    'demo-aurora',
    '--output',
    'dist/public-only',
    '--audience',
    'public',
  ], { cwd: root });
  const publicSnapshot = JSON.parse(await readFile(join(root, 'dist', 'public-only', 'public', 'snapshot.json'), 'utf8'));
  assert.equal(publicSnapshot.audience, 'public');
  await assert.rejects(lstat(join(root, 'dist', 'public-only', 'client')), { code: 'ENOENT' });
});
