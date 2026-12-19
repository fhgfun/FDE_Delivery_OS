import { createServer } from 'node:http';
import { readFile, stat, writeFile, mkdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, extname, join, normalize, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { decodeVector, embedTexts, hybridScore, MODEL_ID } from './scripts/embeddings.mjs';
import { fetchKnowledgeSource } from './scripts/knowledge-source.mjs';

const PROJECT_ROOT = process.cwd();
const ROOT = resolve(PROJECT_ROOT, 'public');
const INTAKE_DIR = resolve(PROJECT_ROOT, 'intake');
const ENGAGEMENTS_DIR = resolve(PROJECT_ROOT, 'data', 'engagements');
const VECTOR_FILE = resolve(ROOT, 'data', 'knowledge-vectors.json');
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';
const execFileAsync = promisify(execFile);
const ALLOWED_UPLOAD = new Set(['.html', '.htm', '.md', '.txt']);
let vectorCache = null;
let vectorLoading = null;
const SEARCH_SUBJECT = Object.freeze({
  agent_version: 'fde-delivery-os@1.0.0',
  prompt_version: 'prompt.retrieval.v3',
  tool_version: 'semantic-search@0.3.0',
});

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(JSON.stringify(payload));
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

// 跨站写请求防护：浏览器发起的状态变更请求一定带 Origin，只放行本机页面。
// 用 curl、脚本或测试调用时不带 Origin，仍按原逻辑处理。
function guardWriteRequest(req, res) {
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  let hostname = '';
  try {
    hostname = new URL(origin).hostname;
  } catch {
    hostname = '';
  }
  if (LOOPBACK_HOSTS.has(hostname)) return true;
  sendJson(res, 403, { ok: false, error: '只接受本机页面发起的写请求' });
  return false;
}

async function readBody(req, limit = 20 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('文件超过 20MB 限制');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function loadVectors() {
  if (vectorCache) return vectorCache;
  if (vectorLoading) return vectorLoading;
  vectorLoading = (async () => {
    const payload = JSON.parse(await readFile(VECTOR_FILE, 'utf8'));
    const chunks = (payload.chunks ?? []).map((chunk) => ({
      id: chunk.id,
      note: chunk.note,
      title: chunk.title,
      category: chunk.category,
      heading: chunk.heading ?? '',
      text: chunk.text,
      vector: decodeVector(chunk.v),
    }));
    vectorCache = { meta: payload._meta ?? {}, chunks };
    return vectorCache;
  })();
  try {
    return await vectorLoading;
  } catch (error) {
    vectorLoading = null;
    throw error;
  }
}

function cosine(vector, matrix) {
  let total = 0;
  for (let index = 0; index < vector.length; index += 1) total += vector[index] * matrix[index];
  return total;
}

async function handleSemanticSearch(req, res) {
  const url = new URL(req.url || '/', `http://${req.headers.host}`);
  const query = (url.searchParams.get('q') ?? '').trim();
  const limit = Math.min(Math.max(Number(url.searchParams.get('k') ?? 8), 1), 30);
  if (query.length < 2) {
    sendJson(res, 400, { ok: false, error: '查询词至少 2 个字符' });
    return;
  }

  try {
    const index = await loadVectors();
    const [queryVector] = await embedTexts([query]);
    // 先按笔记聚合，再按笔记最佳片段排序：长笔记不会被切成多段后互相稀释。
    const byNote = new Map();
    for (const chunk of index.chunks) {
      const { score } = hybridScore(query, chunk, cosine(queryVector, chunk.vector));
      const current = byNote.get(chunk.note);
      if (!current) {
        byNote.set(chunk.note, { chunk, score, matched: 1 });
        continue;
      }
      current.matched += 1;
      if (score > current.score) {
        current.chunk = chunk;
        current.score = score;
      }
    }
    const hits = [...byNote.values()]
      .sort((left, right) => right.score - left.score)
      .slice(0, limit)
      .map(({ chunk, score, matched }) => ({
        id: chunk.id,
        note: chunk.note,
        title: chunk.title,
        category: chunk.category,
        heading: chunk.heading ?? '',
        score: Number(score.toFixed(4)),
        text: chunk.text,
        matched_chunks: matched,
      }));
    sendJson(res, 200, {
      ok: true,
      query,
      model: index.meta.model,
      subject: { ...SEARCH_SUBJECT, model: index.meta.model ?? MODEL_ID },
      total: index.chunks.length,
      hits,
    });
  } catch (error) {
    sendJson(res, 503, {
      ok: false,
      error: '语义检索不可用',
      detail: String(error.message).split('\n')[0].slice(0, 200),
    });
  }
}

// 文件或链接入库后统一重建，并让语义检索缓存失效。
async function rebuildSiteData() {
  const { stdout } = await execFileAsync(process.execPath, [join(PROJECT_ROOT, 'scripts', 'build-data.mjs')], {
    cwd: PROJECT_ROOT,
    timeout: 120000,
    maxBuffer: 10 * 1024 * 1024,
  });
  vectorCache = null;
  vectorLoading = null;
  return stdout.trim().split('\n').slice(-4);
}

function safeFileStem(raw, fallback) {
  const cleaned = String(raw ?? '')
    .normalize('NFKC')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 60)
    .trim();
  return cleaned || fallback;
}

async function handleIngest(req, res) {
  const header = req.headers['x-file-name'];
  const rawName = Array.isArray(header) ? header[0] : header;
  if (!rawName) {
    sendJson(res, 400, { ok: false, error: '缺少 x-file-name 请求头' });
    return;
  }

  let decoded = rawName;
  try {
    decoded = decodeURIComponent(rawName);
  } catch {
    // 保持原值
  }

  const safeName = basename(decoded).replace(/[\\/:*?"<>|]/g, '_').trim();
  const extension = extname(safeName).toLowerCase();
  if (!safeName || !ALLOWED_UPLOAD.has(extension)) {
    sendJson(res, 415, { ok: false, error: '仅支持 .html / .htm / .md / .txt' });
    return;
  }

  const body = await readBody(req);
  if (body.length === 0) {
    sendJson(res, 400, { ok: false, error: '文件为空' });
    return;
  }

  await mkdir(INTAKE_DIR, { recursive: true });
  let target = join(INTAKE_DIR, safeName);
  if (existsSync(target)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    target = join(INTAKE_DIR, `${basename(safeName, extension)}-${stamp}${extension}`);
  }
  await writeFile(target, body);
  const relative = `intake/${basename(target)}`;

  try {
    const build = await rebuildSiteData();
    sendJson(res, 200, { ok: true, file: relative, build });
  } catch (error) {
    sendJson(res, 500, {
      ok: false,
      error: '文件已保存，但知识库重建失败',
      detail: String(error.stderr || error.message).slice(-800),
      file: relative,
    });
  }
}

// 链接导入：只在本机服务端抓取，静态部署没有该接口。
async function handleIngestUrl(req, res) {
  let input;
  try {
    input = JSON.parse((await readBody(req, 8 * 1024)).toString('utf8'));
  } catch {
    sendJson(res, 400, { ok: false, error: '请求体不是有效 JSON' });
    return;
  }

  const rawUrl = String(input?.url ?? '').trim();
  if (!rawUrl) {
    sendJson(res, 400, { ok: false, error: '请填写要导入的链接' });
    return;
  }

  let source;
  try {
    source = await fetchKnowledgeSource(rawUrl);
  } catch (error) {
    sendJson(res, 400, { ok: false, error: error.message });
    return;
  }

  const stem = safeFileStem(source.title, `link-${Date.now().toString(36)}`);
  let target = join(INTAKE_DIR, `${stem}${source.extension}`);
  if (existsSync(target)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    target = join(INTAKE_DIR, `${stem}-${stamp}${source.extension}`);
  }
  const fileName = basename(target);
  try {
    await mkdir(INTAKE_DIR, { recursive: true });
    await writeFile(target, Buffer.from(source.content, 'utf8'));
    // 记录原始链接，构建时并入知识索引，便于回到出处核对。
    await writeFile(
      join(INTAKE_DIR, `${fileName}.source.json`),
      `${JSON.stringify(
        {
          url: source.url,
          title: source.title,
          content_type: source.contentType,
          fetched_at: source.fetchedAt,
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
  } catch (error) {
    sendJson(res, 500, {
      ok: false,
      error: '链接已抓取，但写入 intake/ 失败',
      detail: String(error.message).slice(-400),
    });
    return;
  }

  const relative = `intake/${fileName}`;
  try {
    const build = await rebuildSiteData();
    sendJson(res, 200, { ok: true, file: relative, title: source.title, source_url: source.url, build });
  } catch (error) {
    sendJson(res, 500, {
      ok: false,
      error: '链接内容已保存，但知识库重建失败',
      detail: String(error.stderr || error.message).slice(-800),
      file: relative,
      source_url: source.url,
    });
  }
}

async function handleCreateEngagement(req, res) {
  let input;
  try {
    input = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8'));
  } catch {
    sendJson(res, 400, { ok: false, error: '请求体不是有效 JSON' });
    return;
  }

  const name = String(input.name ?? '').trim();
  const client = String(input.client ?? '').trim();
  const owner = String(input.owner ?? '').trim() || 'fde-lead';
  const industry = String(input.industry ?? '').trim() || '未填行业';
  const slug = String(input.slug ?? '').trim() || `project-${Date.now().toString(36)}`;
  if (!name || !client) {
    sendJson(res, 400, { ok: false, error: '项目名称和客户/组织不能为空' });
    return;
  }
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(slug)) {
    sendJson(res, 400, { ok: false, error: '项目标识需为 2–61 位小写字母、数字或连字符' });
    return;
  }

  try {
    await execFileAsync(
      process.execPath,
      [join(PROJECT_ROOT, 'scripts', 'new-engagement.mjs'), slug, name, client, owner, industry],
      { cwd: PROJECT_ROOT, timeout: 30000, maxBuffer: 2 * 1024 * 1024 }
    );
    const { stdout } = await execFileAsync(process.execPath, [join(PROJECT_ROOT, 'scripts', 'build-data.mjs')], {
      cwd: PROJECT_ROOT,
      timeout: 120000,
      maxBuffer: 10 * 1024 * 1024,
    });
    sendJson(res, 201, {
      ok: true,
      id: `eng.${slug}`,
      file: `data/engagements/${slug}/engagement.yaml`,
      build: stdout.trim().split('\n').slice(-4),
    });
  } catch (error) {
    const detail = String(error.stderr || error.message);
    sendJson(res, detail.includes('项目实例已存在') ? 409 : 500, {
      ok: false,
      error: detail.includes('项目实例已存在') ? '项目标识已存在，请换一个' : '项目创建或构建失败',
      detail: detail.slice(-800),
    });
  }
}

// 删除项目：不硬删目录，整体移动到 data/engagements/.trash/ 下，随时可以搬回来。
async function handleDeleteEngagement(req, res, slug) {
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(slug)) {
    sendJson(res, 400, { ok: false, error: '项目标识不合法' });
    return;
  }

  const engagementDir = join(ENGAGEMENTS_DIR, slug);
  if (!existsSync(join(engagementDir, 'engagement.yaml'))) {
    sendJson(res, 404, { ok: false, error: `没有找到项目 data/engagements/${slug}` });
    return;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const trashDir = join(ENGAGEMENTS_DIR, '.trash');
  const moved = [];
  try {
    await mkdir(trashDir, { recursive: true });
    await rename(engagementDir, join(trashDir, `${slug}-${stamp}`));
    moved.push(`data/engagements/.trash/${slug}-${stamp}`);
    const intakeDir = join(INTAKE_DIR, slug);
    if (existsSync(intakeDir)) {
      await rename(intakeDir, join(trashDir, `${slug}-${stamp}-intake`));
      moved.push(`data/engagements/.trash/${slug}-${stamp}-intake`);
    }
  } catch (error) {
    sendJson(res, 500, { ok: false, error: '移动项目目录失败', detail: String(error.message).slice(-400) });
    return;
  }

  try {
    const build = await rebuildSiteData();
    sendJson(res, 200, { ok: true, id: `eng.${slug}`, moved_to: moved, build });
  } catch (error) {
    sendJson(res, 500, {
      ok: false,
      error: '项目已移入 .trash，但重建失败',
      detail: String(error.stderr || error.message).slice(-800),
      moved_to: moved,
    });
  }
}

createServer(async (req, res) => {
  try {
    if (!guardWriteRequest(req, res)) return;
    const url = new URL(req.url || '/', `http://${req.headers.host}`);
    let path = decodeURIComponent(url.pathname);
    if (path === '/') path = '/index.html';

    if (path === '/api/semantic-search') {
      await handleSemanticSearch(req, res);
      return;
    }

    if (path === '/api/engagements') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: '请使用 POST' });
        return;
      }
      await handleCreateEngagement(req, res);
      return;
    }

    if (path.startsWith('/api/engagements/')) {
      if (req.method !== 'DELETE') {
        sendJson(res, 405, { ok: false, error: '请使用 DELETE' });
        return;
      }
      await handleDeleteEngagement(req, res, path.slice('/api/engagements/'.length));
      return;
    }

    if (path === '/api/ingest') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: '请使用 POST' });
        return;
      }
      await handleIngest(req, res);
      return;
    }

    if (path === '/api/ingest-url') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: '请使用 POST' });
        return;
      }
      await handleIngestUrl(req, res);
      return;
    }

    const target = normalize(join(ROOT, path));
    if (!target.startsWith(ROOT)) {
      res.writeHead(403).end('Forbidden');
      return;
    }

    let filePath = target;
    try {
      const info = await stat(filePath);
      if (info.isDirectory()) filePath = join(filePath, 'index.html');
    } catch {
      filePath = join(ROOT, 'index.html');
    }

    const content = await readFile(filePath);
    const type = extname(filePath).toLowerCase();
    const headers = {
      'Content-Type': MIME[type] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    };
    if (type === '.html' || type === '.js' || type === '.css' || type === '.json') {
      headers['Cache-Control'] = 'no-store, no-cache, must-revalidate';
      headers.Pragma = 'no-cache';
      headers.Expires = '0';
    }
    res.writeHead(200, headers);
    res.end(content);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Server error');
  }
}).listen(PORT, HOST, () => {
  console.log(`FDE Delivery OS running at http://${HOST}:${PORT}`);
  // 预热嵌入模型，避免首次检索承担 2 秒以上的模型加载时间
  embedTexts(['预热']).catch((error) => {
    const detail = String(error?.message ?? error).split('\n')[0].slice(0, 200);
    console.warn(`[warning] 嵌入模型预热失败：${detail}`);
  });
});
