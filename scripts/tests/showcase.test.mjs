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

const FIXTURE_ROOT = fileURLToPath(new URL('../fixtures/oss-showcase/', import.meta.url));
const ENGAGEMENT_PATH = 'data/engagements/demo-aurora/engagement.yaml';
const ALLOWED_SNAPSHOT_FIELDS = new Set([
  'schema_version',
  'audience',
  'engagement',
  'summary',
  'highlights',
  'artifacts',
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
  'participants',
  'source_evidence',
  'raw_evidence',
  'evidence',
  'evidence_items',
  'private_path',
  'absolute_path',
  'internal_notes',
  'nested_private',
]);

const clone = (value) => structuredClone(value);
const escapeAttribute = (value) => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('"', '&quot;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;');

async function loadShowcase() {
  let module;
  try {
    module = await import('../build-showcase.mjs');
  } catch (error) {
    assert.fail(`scripts/build-showcase.mjs 应可导入：${error.message}`);
  }
  for (const name of ['createShowcaseSnapshot', 'renderShowcase', 'buildShowcase']) {
    assert.equal(typeof module[name], 'function', `scripts/build-showcase.mjs 必须导出 ${name}`);
  }
  return module;
}

async function makeShowcaseRoot(t) {
  const root = await mkdtemp(join(tmpdir(), 'fde-oss-showcase-'));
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

function visitObject(value, visitor, path = '$') {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    visitor(key, child, `${path}.${key}`);
    visitObject(child, visitor, `${path}.${key}`);
  }
}

function assertSafeSnapshot(snapshot, audience, privatePath, root) {
  assert.ok(snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot), '快照必须是对象');
  assert.equal(snapshot.audience, audience, '快照必须保留经校验的 audience');
  assert.equal(typeof snapshot.privacy_notice, 'string', '快照必须包含 privacy_notice');
  assert.match(snapshot.privacy_notice, /隐私/, '隐私说明必须清楚标识隐私用途');
  assert.equal(typeof snapshot.demo_notice, 'string', '快照必须包含 demo_notice');
  assert.match(snapshot.demo_notice, /虚构|演示/, 'demo 声明必须说明内容为虚构演示');

  for (const key of Object.keys(snapshot)) {
    assert.ok(ALLOWED_SNAPSHOT_FIELDS.has(key), `快照包含白名单之外的顶层字段：${key}`);
  }
  assert.ok(snapshot.engagement && typeof snapshot.engagement === 'object', '快照必须包含公开 engagement 摘要');
  for (const key of Object.keys(snapshot.engagement)) {
    assert.ok(ALLOWED_ENGAGEMENT_FIELDS.has(key), `engagement 快照包含白名单之外字段：${key}`);
  }
  assert.ok(Array.isArray(snapshot.artifacts), '快照必须包含 artifacts 数组');
  for (const artifact of snapshot.artifacts) {
    for (const key of Object.keys(artifact)) {
      assert.ok(ALLOWED_ARTIFACT_FIELDS.has(key), `artifact 快照包含白名单之外字段：${key}`);
    }
  }

  visitObject(snapshot, (key, _value, path) => {
    assert.equal(FORBIDDEN_FIELDS.has(key), false, `快照不得保留敏感或原始证据字段：${path}`);
    assert.doesNotMatch(key, /private_canary/i, `快照不得保留任意 private_canary 字段：${path}`);
  });

  const serialized = JSON.stringify(snapshot);
  assert.ok(!serialized.includes('PRIVATE_CANARY'), '快照值不得泄露任何私有 canary');
  for (const sensitivePath of new Set([
    privatePath,
    privatePath.replaceAll('/', '\\'),
    root,
    root.replaceAll('\\', '/'),
  ])) {
    assert.ok(!serialized.includes(sensitivePath), '快照不得泄露输入根目录或私有绝对路径');
  }
}

function assertStaticHtml(html) {
  assert.equal(typeof html, 'string', 'renderShowcase 必须返回 HTML 字符串');
  assert.match(html, /^\s*<!doctype html>/i, '展示页必须是完整 HTML 文档');
  assert.doesNotMatch(html, /<\s*(?:script|iframe)\b/i, '静态展示页不得包含 script 或 iframe');
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, '静态展示页不得包含内联事件处理器');
  assert.doesNotMatch(html, /\bfetch\s*\(|XMLHttpRequest\b|axios\s*\./i, '静态展示页不得发起接口请求');
  assert.ok(!html.toLowerCase().includes('/api'), '静态展示页不得请求或引用 /api');
}

function findTag(html, tagName, url) {
  const tags = html.match(new RegExp(`<${tagName}\\b[^>]*>`, 'gi')) ?? [];
  return tags.find((tag) => tag.includes(escapeAttribute(url)));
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

test('createShowcaseSnapshot 仅接受 client/public，并递归剔除敏感字段', async (t) => {
  const { createShowcaseSnapshot } = await loadShowcase();
  const { record, privatePath, root } = await makeShowcaseRoot(t);

  for (const audience of ['client', 'public']) {
    const snapshot = createShowcaseSnapshot(clone(record), audience);
    assertSafeSnapshot(snapshot, audience, privatePath, root);
  }

  for (const audience of ['internal', 'admin', 'CLIENT', '', null]) {
    assert.throws(
      () => createShowcaseSnapshot(clone(record), audience),
      /audience|client|public/i,
      `必须拒绝非法 audience：${String(audience)}`,
    );
  }
});

test('buildShowcase 将 client/public 物理分离，输出隐私与 demo 声明且不复制私有内容', async (t) => {
  const { buildShowcase } = await loadShowcase();
  const { root, privatePath } = await makeShowcaseRoot(t);
  const outputDir = join(root, 'dist', 'showcase');

  await buildShowcase({ engagement: ENGAGEMENT_PATH, audience: 'client', outputDir, root });
  const clientDirectory = join(outputDir, 'client');
  const publicDirectory = join(outputDir, 'public');
  const clientIndexPath = join(clientDirectory, 'index.html');
  const clientBeforePublicBuild = await readFile(clientIndexPath, 'utf8');

  await buildShowcase({ engagement: ENGAGEMENT_PATH, audience: 'public', outputDir, root });
  const publicIndexPath = join(publicDirectory, 'index.html');
  const [clientAfterPublicBuild, publicHtml, clientRealPath, publicRealPath, clientStat, publicStat] = await Promise.all([
    readFile(clientIndexPath, 'utf8'),
    readFile(publicIndexPath, 'utf8'),
    realpath(clientDirectory),
    realpath(publicDirectory),
    lstat(clientDirectory),
    lstat(publicDirectory),
  ]);

  assert.notEqual(clientRealPath, publicRealPath, 'client 与 public 必须写入不同的真实目录');
  assert.equal(clientStat.isSymbolicLink(), false, 'client 输出目录不得是指向其他受众目录的符号链接');
  assert.equal(publicStat.isSymbolicLink(), false, 'public 输出目录不得是指向其他受众目录的符号链接');
  assert.equal(clientAfterPublicBuild, clientBeforePublicBuild, '构建 public 不得覆盖或改写 client 输出');

  for (const html of [clientAfterPublicBuild, publicHtml]) {
    assertStaticHtml(html);
    assert.match(html, /隐私/, '每个受众页面都必须包含隐私说明');
    assert.match(html, /虚构|演示/, '每个受众页面都必须包含 demo 声明');
  }

  const outputFiles = await listOutputFiles(outputDir);
  assert.ok(outputFiles.length >= 2, 'client/public 输出目录必须包含独立文件');
  for (const filePath of outputFiles) {
    const content = await readFile(filePath);
    const text = content.toString('utf8');
    assert.ok(!text.includes('PRIVATE_CANARY'), `输出文件不得包含私有 canary：${relative(outputDir, filePath)}`);
    assert.ok(!text.includes(privatePath), `输出文件不得包含私有路径：${relative(outputDir, filePath)}`);
    assert.ok(!text.includes(privatePath.replaceAll('/', '\\')), `输出文件不得包含 Windows 私有路径：${relative(outputDir, filePath)}`);
  }

  await assert.rejects(
    async () => buildShowcase({ engagement: ENGAGEMENT_PATH, audience: 'internal', outputDir, root }),
    /audience|client|public/i,
    'buildShowcase 必须拒绝 client/public 之外的 audience',
  );
});

test('renderShowcase 转义 HTML 文本，不能把字段内容解释为标签或事件', async (t) => {
  const { createShowcaseSnapshot, renderShowcase } = await loadShowcase();
  const { record } = await makeShowcaseRoot(t);
  const snapshot = createShowcaseSnapshot(clone(record), 'public');
  snapshot.engagement.name = '<script>alert("canary")</script> & "演示"';
  snapshot.artifacts[0].title = '<img src=x onerror="alert(1)">';

  const html = renderShowcase(snapshot);
  assertStaticHtml(html);
  assert.ok(html.includes('&lt;script&gt;'), '< 必须被转义为 &lt;');
  assert.ok(html.includes('&lt;/script&gt;'), '结束标签也必须被转义');
  assert.ok(html.includes('&quot;演示&quot;'), '文本中的双引号必须被安全转义');
  assert.ok(html.includes('&amp;'), '文本中的 & 必须被转义');
  assert.ok(html.includes('&lt;img'), 'artifact 标题不得被解释为 img 标签');
  assert.ok(!html.includes('<script>alert'), '原始脚本标签不得出现在 HTML 中');
  assert.ok(!html.includes('<img src=x onerror'), '原始事件属性不得出现在 HTML 中');
});

test('renderShowcase 拒绝 javascript、data 与 file URL', async (t) => {
  const { createShowcaseSnapshot, renderShowcase } = await loadShowcase();
  const { record } = await makeShowcaseRoot(t);
  const cases = [
    {
      label: 'javascript',
      protocol: 'javascript',
      url: '  JaVaScRiPt:alert("PRIVATE_CANARY_JAVASCRIPT")',
    },
    {
      label: 'data',
      protocol: 'data:',
      url: 'data:text/html,PRIVATE_CANARY_DATA',
    },
    {
      label: 'file',
      protocol: 'file:',
      url: ['file:///', 'C:', '/private/PRIVATE_CANARY_FILE'].join(''),
    },
  ];

  for (const item of cases) {
    await t.test(item.label, () => {
      const snapshot = createShowcaseSnapshot(clone(record), 'public');
      snapshot.artifacts = [{ id: `unsafe-${item.label}`, type: 'link', title: '不安全链接', url: item.url }];
      let html;
      try {
        html = renderShowcase(snapshot);
      } catch (error) {
        assert.match(String(error?.message ?? error), /url|protocol|scheme|链接|协议|unsafe/i, '拒绝危险 URL 时应给出清晰错误');
        return;
      }
      assertStaticHtml(html);
      assert.ok(!html.toLowerCase().includes(item.protocol), `${item.label} URL 协议不得进入渲染结果`);
      assert.ok(!html.includes('PRIVATE_CANARY'), `${item.label} URL 内容不得以文本或属性形式泄露`);
    });
  }
});

test('renderShowcase 支持报告、图片、PDF、视频与 HTTPS 外链', async (t) => {
  const { createShowcaseSnapshot, renderShowcase } = await loadShowcase();
  const { record } = await makeShowcaseRoot(t);
  const snapshot = createShowcaseSnapshot(clone(record), 'client');
  const html = renderShowcase(snapshot);
  assertStaticHtml(html);

  const byType = new Map(snapshot.artifacts.map((artifact) => [artifact.type, artifact]));
  for (const type of ['report', 'image', 'pdf', 'video', 'link']) {
    const artifact = byType.get(type);
    assert.ok(artifact, `合成快照必须包含 ${type} artifact`);
    assert.match(artifact.url, /^https:\/\//i, `${type} fixture 必须使用安全 HTTPS URL`);
    assert.ok(html.includes(escapeAttribute(artifact.url)), `渲染结果必须保留安全 ${type} URL`);
  }

  for (const type of ['report', 'pdf', 'link']) {
    const anchor = findTag(html, 'a', byType.get(type).url);
    assert.ok(anchor, `${type} 必须使用可点击的 <a> 展示`);
    assert.match(anchor, /target\s*=\s*["']_blank["']/i, `${type} 外链应在新窗口打开`);
    assert.match(anchor, /rel\s*=\s*["'][^"']*noopener[^"']*["']/i, `${type} 外链必须包含 noopener`);
    assert.match(anchor, /rel\s*=\s*["'][^"']*noreferrer[^"']*["']/i, `${type} 外链必须包含 noreferrer`);
  }

  const image = findTag(html, 'img', byType.get('image').url);
  assert.ok(image, '图片必须使用 <img> 展示');
  assert.match(image, /alt\s*=\s*["'][^"']+["']/i, '图片必须提供非空 alt 文本');

  const videoArtifact = byType.get('video');
  const video = findTag(html, 'video', videoArtifact.url);
  const source = findTag(html, 'source', videoArtifact.url);
  assert.ok(video || source, '视频必须使用 <video src> 或 <video><source src> 展示');
  assert.match(html, /<video\b[^>]*\bcontrols(?:\s|=|>)/i, '视频必须提供原生 controls');
});
