#!/usr/bin/env node

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SAMPLE_DIR = join(ROOT, 'data', 'knowledge', 'samples');
const VECTOR_PATH = join(ROOT, 'public', 'data', 'knowledge-vectors.json');
const PUBLIC_NOTE_DIR = join(ROOT, 'public', 'data', 'knowledge');
const EVIDENCE_PATH = join(ROOT, 'dist', 'test-evidence', 'retrieval.json');
const EXPECTED_IDS = ['k01', 'k02', 'k03'];
const REQUIRED_QUERY_FIELDS = ['recommended_query', 'expected_section', 'source_url'];
const READY_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_MS = 120_000;

function parseFrontmatter(raw, fileName) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  assert.ok(match, `${fileName} 必须包含 YAML frontmatter`);
  const metadata = YAML.parse(match[1]);
  assert.ok(metadata && typeof metadata === 'object' && !Array.isArray(metadata), `${fileName} frontmatter 必须是对象`);
  return metadata;
}

async function loadSamples() {
  const entries = await readdir(SAMPLE_DIR, { withFileTypes: true });
  const fileNames = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
    .map((entry) => entry.name)
    .sort();

  const samples = [];
  for (const fileName of fileNames) {
    const raw = await readFile(join(SAMPLE_DIR, fileName), 'utf8');
    const metadata = parseFrontmatter(raw, fileName);
    assert.equal(typeof metadata.id, 'string', `${fileName} 缺少字符串 id`);
    for (const field of REQUIRED_QUERY_FIELDS) {
      assert.equal(
        typeof metadata[field],
        'string',
        `${fileName} 缺少字符串字段 ${field}`,
      );
      assert.ok(metadata[field].trim(), `${fileName} 的 ${field} 不能为空`);
    }
    samples.push({
      id: metadata.id.trim(),
      recommended_query: metadata.recommended_query.trim(),
      expected_section: metadata.expected_section.trim(),
      source_url: metadata.source_url.trim(),
    });
  }

  assert.deepEqual(
    samples.map((sample) => sample.id).sort(),
    EXPECTED_IDS,
    'data/knowledge/samples/*.md 必须恰好包含 k01、k02、k03，且不得重复',
  );
  return samples.sort((left, right) => left.id.localeCompare(right.id));
}

async function loadAndValidateVectors(samples) {
  const raw = await readFile(VECTOR_PATH);
  const vectorSha256 = createHash('sha256').update(raw).digest('hex');
  let index;
  try {
    index = JSON.parse(raw.toString('utf8'));
  } catch (error) {
    throw new Error(`public/data/knowledge-vectors.json 不是有效 JSON：${error.message}`);
  }

  assert.ok(index && typeof index === 'object', '向量索引必须是对象');
  assert.equal(typeof index._meta?.model, 'string', '向量索引缺少 _meta.model');
  assert.ok(index._meta.model.trim(), '向量索引 _meta.model 不能为空');
  assert.ok(Number.isInteger(index._meta?.dims) && index._meta.dims > 0, '向量索引缺少有效 _meta.dims');
  assert.ok(Array.isArray(index.chunks) && index.chunks.length > 0, '向量索引 chunks 不能为空');

  for (const [position, chunk] of index.chunks.entries()) {
    const label = chunk?.id || `chunks[${position}]`;
    assert.equal(typeof chunk?.note, 'string', `${label} 缺少 note`);
    assert.equal(typeof chunk?.v, 'string', `${label} 缺少向量 v`);
    assert.ok(chunk.v.length > 0, `${label} 的向量 v 不能为空`);
    assert.equal(
      Buffer.from(chunk.v, 'base64').byteLength,
      index._meta.dims,
      `${label} 的向量维度与 _meta.dims 不一致`,
    );
  }

  for (const sample of samples) {
    const noteChunks = index.chunks.filter((chunk) => chunk.note === sample.id);
    assert.ok(noteChunks.length > 0, `向量索引缺少 ${sample.id} 的向量块`);
    assert.ok(
      noteChunks.some((chunk) => chunk.heading === sample.expected_section),
      `向量索引缺少 ${sample.id} 的目标小节：${sample.expected_section}`,
    );
  }

  return { index, vectorSha256 };
}

async function verifyPublicProvenance(sample) {
  const notePath = join(PUBLIC_NOTE_DIR, `${sample.id}.json`);
  const note = JSON.parse(await readFile(notePath, 'utf8'));
  assert.equal(note.id, sample.id, `public/data/knowledge/${sample.id}.json 的 id 不匹配`);
  assert.equal(
    note.source_url,
    sample.source_url,
    `public/data/knowledge/${sample.id}.json 的 source_url 与样例 frontmatter 不一致`,
  );
  assert.equal(typeof note.text, 'string', `public/data/knowledge/${sample.id}.json 缺少正文`);
  assert.ok(
    note.text.includes(`【${sample.expected_section}】`),
    `public/data/knowledge/${sample.id}.json 无法核对目标小节：${sample.expected_section}`,
  );
}

async function findFreeLoopbackPort() {
  const probe = createNetServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const address = probe.address();
  assert.ok(address && typeof address === 'object', '无法分配空闲回环端口');
  const { port } = address;
  await new Promise((resolve, reject) => {
    probe.close((error) => (error ? reject(error) : resolve()));
  });
  return port;
}

function startServer(port) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const service = { child, spawnError: null, stdout: '', stderr: '' };
  child.once('error', (error) => {
    service.spawnError = error;
  });
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    service.stdout = (service.stdout + chunk).slice(-8000);
  });
  child.stderr.on('data', (chunk) => {
    service.stderr = (service.stderr + chunk).slice(-8000);
  });
  return service;
}

function hasExited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

function serviceLogTail(service) {
  return `${service.stderr}\n${service.stdout}`.trim().slice(-4000);
}

async function waitUntilReady(service, baseUrl) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let lastError = '尚未开始监听';
  while (Date.now() < deadline) {
    if (service.spawnError) throw new Error(`启动 server.js 失败：${service.spawnError.message}`);
    if (hasExited(service.child)) {
      const logs = serviceLogTail(service);
      throw new Error(`server.js 在就绪前退出${logs ? `：\n${logs}` : ''}`);
    }
    try {
      const response = await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(1500) });
      await response.arrayBuffer();
      if (response.ok) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error.message;
    }
    await delay(200);
  }
  const logs = serviceLogTail(service);
  throw new Error(`等待 server.js 就绪超时：${lastError}${logs ? `\n${logs}` : ''}`);
}

async function waitForExit(child, timeoutMs) {
  if (hasExited(child)) return true;
  return new Promise((resolve) => {
    const onExit = () => {
      cleanup();
      resolve(true);
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve(false);
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      child.off('exit', onExit);
    };
    child.once('exit', onExit);
  });
}

async function stopServer(service) {
  if (!service) return;
  const { child } = service;
  if (!child.pid || hasExited(child)) return;

  child.kill();
  if (await waitForExit(child, 5000)) return;

  child.kill('SIGKILL');
  if (!(await waitForExit(child, 5000))) {
    throw new Error('server.js 子进程未能在终止信号后退出');
  }
}

async function requestRetrieval(sample, baseUrl, index) {
  const url = new URL('/api/semantic-search', baseUrl);
  url.searchParams.set('q', sample.recommended_query);
  url.searchParams.set('k', '3');

  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    throw new Error(`${sample.id} 真实检索请求失败：${error.message}`);
  }
  const body = await response.text();
  let payload;
  try {
    payload = JSON.parse(body);
  } catch (error) {
    throw new Error(`${sample.id} 检索响应不是有效 JSON：${error.message}`);
  }

  assert.ok(response.ok, `${sample.id} 检索返回 HTTP ${response.status}：${payload?.error ?? '未知错误'}`);
  assert.equal(payload?.ok, true, `${sample.id} 检索 payload.ok 必须为 true`);
  assert.equal(payload.query, sample.recommended_query, `${sample.id} 服务返回的查询不一致`);
  assert.equal(
    payload.subject?.model,
    index._meta.model,
    `${sample.id} subject.model 与向量索引 _meta.model 不一致`,
  );
  assert.equal(payload.model, index._meta.model, `${sample.id} payload.model 与向量索引不一致`);
  assert.equal(payload.total, index.chunks.length, `${sample.id} 服务向量块数量与磁盘索引不一致`);
  assert.ok(Array.isArray(payload.hits) && payload.hits.length > 0, `${sample.id} 没有检索命中`);

  const first = payload.hits[0];
  assert.equal(first.note, sample.id, `${sample.id} 首位命中的 note 不符合预期`);
  assert.equal(first.heading, sample.expected_section, `${sample.id} 首位命中的 heading 不符合预期`);

  return {
    id: sample.id,
    query: sample.recommended_query,
    expected: {
      id: sample.id,
      heading: sample.expected_section,
    },
    actual: {
      id: first.note,
      heading: first.heading,
    },
    source: {
      url: sample.source_url,
      public_note: `public/data/knowledge/${sample.id}.json`,
      verified: true,
    },
    hits: payload.hits,
    subject: payload.subject,
  };
}

async function runAcceptance() {
  const samples = await loadSamples();
  const { index, vectorSha256 } = await loadAndValidateVectors(samples);
  for (const sample of samples) await verifyPublicProvenance(sample);

  const port = await findFreeLoopbackPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const service = startServer(port);
  try {
    await waitUntilReady(service, baseUrl);
    const cases = [];
    for (const sample of samples) {
      try {
        cases.push(await requestRetrieval(sample, baseUrl, index));
      } catch (error) {
        const logs = serviceLogTail(service);
        throw new Error(`${error.message}${logs ? `\n服务日志：\n${logs}` : ''}`);
      }
    }
    return {
      schema_version: 'fde.real-retrieval-evidence/v1',
      generated_at: new Date().toISOString(),
      model: index._meta.model,
      vector_file: 'public/data/knowledge-vectors.json',
      vector_sha256: vectorSha256,
      cases,
    };
  } finally {
    await stopServer(service);
  }
}

try {
  const evidence = await runAcceptance();
  await mkdir(join(ROOT, 'dist', 'test-evidence'), { recursive: true });
  await writeFile(EVIDENCE_PATH, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  console.log(`真实检索验收通过：${evidence.cases.length} 个查询`);
  console.log('证据已写入 dist/test-evidence/retrieval.json');
} catch (error) {
  console.error(`真实检索验收失败：${error?.message ?? error}`);
  process.exitCode = 1;
}
