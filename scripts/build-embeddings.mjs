#!/usr/bin/env node
// 构建向量索引：把知识库全文切块、向量化，输出网站与服务端共用的索引。
//   data/knowledge/embedding-cache.json   增量缓存（文本哈希 -> 向量），不入库
//   public/data/knowledge-vectors.json     语义检索索引
//
// 依赖脚本：scripts/build-knowledge.mjs 先生成 notes/*.md。

import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import YAML from 'yaml';
import { DIMS, MODEL_ID, chunkSections, embedTexts, encodeVector, sha1 } from './embeddings.mjs';
import { GENERATED_BODY_MARKER } from './build-knowledge.mjs';

const KNOWLEDGE_DIR = 'data/knowledge';
const CACHE_FILE = 'data/knowledge/embedding-cache.json';
const OUT_FILE = 'public/data/knowledge-vectors.json';
const CACHE_VERSION = 3;

async function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export async function buildEmbeddings({ quiet = false } = {}) {
  const indexPath = resolve(process.cwd(), KNOWLEDGE_DIR, 'index.yaml');
  if (!existsSync(indexPath)) {
    if (!quiet) console.log('向量索引：缺少 knowledge/index.yaml，跳过');
    return { ok: false, reason: 'missing-index' };
  }

  const index = YAML.parse(await readFile(indexPath, 'utf8'));
  const notesDir = resolve(process.cwd(), KNOWLEDGE_DIR, 'notes');
  const noteFiles = (await readdir(notesDir)).filter((name) => name.endsWith('.md'));
  const titleById = new Map((index.notes ?? []).map((note) => [note.id, note]));

  const chunks = [];
  for (const fileName of noteFiles.sort()) {
    const id = fileName.replace(/\.md$/, '');
    const markdown = await readFile(join(notesDir, fileName), 'utf8');
    const bodyStart = markdown.indexOf(GENERATED_BODY_MARKER);
    const body = bodyStart >= 0
      ? markdown.slice(bodyStart + GENERATED_BODY_MARKER.length).replace(/^(?:\r?\n)+/, '')
      : markdown.replace(/^# .*\n\n(> .*\n)+/, '');
    const note = titleById.get(id);
    const noteTitle = note?.title ?? id;
    chunkSections(body).forEach((piece, order) => {
      // 向量输入拼上笔记标题与小节标题；展示文本保留【标题】便于人读。
      const embed = `${noteTitle}｜${piece.heading || '正文'}\n${piece.text}`;
      chunks.push({
        id: `${id}-${String(order + 1).padStart(3, '0')}`,
        note: id,
        title: noteTitle,
        category: note?.category ?? '',
        heading: piece.heading,
        text: piece.heading ? `【${piece.heading}】${piece.text}` : piece.text,
        embed,
        hash: sha1(embed),
      });
    });
  }

  if (chunks.length === 0) {
    if (!quiet) console.log('向量索引：知识库为空，跳过');
    return { ok: false, reason: 'empty' };
  }

  const cachePath = resolve(process.cwd(), CACHE_FILE);
  const cache = await readJsonSafe(cachePath, {});
  const vectors = cache.model === MODEL_ID && cache.cache_version === CACHE_VERSION ? { ...(cache.vectors ?? {}) } : {};

  const textByHash = new Map(chunks.map((chunk) => [chunk.hash, chunk.embed]));
  const missing = [...new Set(chunks.map((chunk) => chunk.hash))].filter((hash) => !vectors[hash]);
  if (missing.length > 0) {
    if (!quiet) console.log(`向量索引：需要嵌入 ${missing.length}/${chunks.length} 个新块…`);
    let lastReport = 0;
    const embedded = await embedTexts(missing.map((hash) => textByHash.get(hash)), {
      onProgress: (done, total) => {
        if (quiet) return;
        if (done - lastReport >= 80 || done === total) {
          lastReport = done;
          process.stdout.write(`  嵌入 ${done}/${total}\n`);
        }
      },
    });
    missing.forEach((hash, position) => {
      vectors[hash] = encodeVector(embedded[position]);
    });
  }

  const used = {};
  chunks.forEach((chunk) => {
    used[chunk.hash] = vectors[chunk.hash];
  });

  await mkdir(resolve(process.cwd(), 'data/knowledge'), { recursive: true });
  await mkdir(resolve(process.cwd(), 'public/data'), { recursive: true });
  await writeFile(cachePath, `${JSON.stringify({ model: MODEL_ID, cache_version: CACHE_VERSION, dims: DIMS, vectors: used })}\n`, 'utf8');

  const payload = {
    schema_version: 'fde.knowledge-vectors/v1',
    _meta: {
      generated_at: new Date().toISOString(),
      model: MODEL_ID,
      dims: DIMS,
      quant: 'int8',
      count: chunks.length,
      notes: new Set(chunks.map((chunk) => chunk.note)).size,
    },
    chunks: chunks.map((chunk) => ({
      id: chunk.id,
      note: chunk.note,
      title: chunk.title,
      category: chunk.category,
      heading: chunk.heading,
      text: chunk.text,
      v: used[chunk.hash],
    })),
  };

  await writeFile(resolve(process.cwd(), OUT_FILE), `${JSON.stringify(payload)}\n`, 'utf8');
  if (!quiet) console.log(`向量索引：${chunks.length} 块 · ${payload._meta.notes} 篇 · ${OUT_FILE}`);
  return { ok: true, count: chunks.length };
}

const entryPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (entryPath === fileURLToPath(import.meta.url)) {
  buildEmbeddings().catch((error) => {
    console.error(`向量索引构建失败：${error.message}`);
    process.exit(2);
  });
}
