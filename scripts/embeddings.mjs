// 本地嵌入：使用 transformers.js 加载多语言句向量模型，全部离线推理。
// 首次运行会从镜像下载模型（约 120MB），缓存在 .cache/transformers/。

import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { assertSupportedNode } from './runtime.mjs';

export const MODEL_ID = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
export const DIMS = 384;
export const CACHE_DIR = resolve(process.cwd(), '.cache', 'transformers');

let extractorPromise = null;

export async function getExtractor() {
  if (extractorPromise) return extractorPromise;
  extractorPromise = (async () => {
    assertSupportedNode();
    const { pipeline, env } = await import('@huggingface/transformers');
    env.cacheDir = CACHE_DIR;
    env.allowLocalModels = true;
    // 国内网络直连 huggingface.co 通常不可用，默认走镜像；可用 HF_ENDPOINT 覆盖。
    env.remoteHost = process.env.HF_ENDPOINT || 'https://hf-mirror.com';
    await mkdir(CACHE_DIR, { recursive: true });
    return pipeline('feature-extraction', MODEL_ID, { dtype: 'q8' });
  })();
  try {
    return await extractorPromise;
  } catch (error) {
    extractorPromise = null;
    throw error;
  }
}

export async function embedTexts(texts, { batchSize = 8, onProgress } = {}) {
  const extractor = await getExtractor();
  const vectors = [];
  for (let start = 0; start < texts.length; start += batchSize) {
    const batch = texts.slice(start, start + batchSize);
    const output = await extractor(batch, { pooling: 'mean', normalize: true });
    const rows = output.tolist();
    rows.forEach((row) => vectors.push(row));
    onProgress?.(Math.min(start + batch.length, texts.length), texts.length);
  }
  return vectors;
}

export function sha1(text) {
  return createHash('sha1').update(text).digest('hex').slice(0, 20);
}

// 词面重合度：中文按二元组、拉丁按整词，用于纠正向量模型对专有名词的弱召回。
export function lexicalOverlap(query, text) {
  const normalize = (value) => String(value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const normalizedQuery = normalize(query);
  const normalizedText = normalize(text);
  if (!normalizedQuery || !normalizedText) return 0;

  const tokens = new Set(normalizedQuery.match(/[a-z0-9]{2,}/g) ?? []);
  const han = normalizedQuery.replace(/[^\p{Script=Han}]/gu, '');
  for (let index = 0; index < han.length - 1; index += 1) tokens.add(han.slice(index, index + 2));
  if (tokens.size === 0) return 0;

  let hit = 0;
  tokens.forEach((token) => {
    if (normalizedText.includes(token)) hit += 1;
  });
  return hit / tokens.size;
}

// 混合得分：向量相似度为主，词面重合度用于专有名词纠偏。
export function hybridScore(query, chunk, cosine) {
  const lexical = lexicalOverlap(query, `${chunk.heading ?? ''} ${chunk.title ?? ''} ${String(chunk.text ?? '').slice(0, 120)}`);
  return { score: 0.75 * cosine + 0.25 * lexical, cosine, lexical };
}

// 归一化向量按 int8 量化，减小索引体积（误差 < 1%）。
export function encodeVector(vector) {
  const buffer = Buffer.alloc(vector.length);
  for (let index = 0; index < vector.length; index += 1) {
    const value = Math.max(-1, Math.min(1, vector[index]));
    buffer[index] = Math.round(value * 127) & 0xff;
  }
  return buffer.toString('base64');
}

export function decodeVector(base64) {
  const buffer = Buffer.from(base64, 'base64');
  const vector = new Float32Array(buffer.length);
  for (let index = 0; index < buffer.length; index += 1) {
    const value = buffer[index] > 127 ? buffer[index] - 256 : buffer[index];
    vector[index] = value / 127;
  }
  return vector;
}

// 段落优先切块，块内约 420 字，块间保留 80 字重叠，避免语义被截断。
export function chunkText(text, { size = 420, overlap = 80 } = {}) {
  const clean = text
    .replace(/\r\n/g, '\n')
    .replace(/\[图片:[^\]]*\]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
  if (!clean) return [];

  const paragraphs = clean.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  const chunks = [];
  let buffer = '';

  const push = () => {
    const body = buffer.trim();
    if (body.length >= 30) chunks.push(body);
    buffer = overlap > 0 && body.length > overlap ? body.slice(-overlap) : '';
  };

  for (const paragraph of paragraphs) {
    if (paragraph.length > size * 1.6) {
      const sentences = paragraph.split(/(?<=[。！？；!?;])/).filter(Boolean);
      for (const sentence of sentences) {
        if (buffer.length + sentence.length > size) push();
        buffer += sentence;
      }
      continue;
    }
    if (buffer.length + paragraph.length > size) push();
    buffer += `${buffer ? '\n' : ''}${paragraph}`;
  }
  const tail = buffer.trim();
  if (tail.length >= 30 && !chunks.includes(tail)) chunks.push(tail);

  return chunks;
}

// 按笔记小节切块：以【…】标题为界，长小节再按句切分。
// 返回 [{ heading, text }]，heading 会拼进向量输入，避免标题信息被切段稀释。
export function chunkSections(text, { size = 420, overlap = 80 } = {}) {
  const clean = text
    .replace(/\r\n/g, '\n')
    .replace(/\[图片:[^\]]*\]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
  if (!clean) return [];

  const pattern = /【([^】\n]{1,40})】/g;
  const marks = [];
  let match;
  while ((match = pattern.exec(clean)) !== null) {
    marks.push({ heading: match[1].trim(), start: match.index, bodyStart: match.index + match[0].length });
  }

  const sections = [];
  if (marks.length === 0) {
    sections.push({ heading: '', body: clean });
  } else {
    const preamble = clean.slice(0, marks[0].start).trim();
    if (preamble.length >= 60) sections.push({ heading: '', body: preamble });
    marks.forEach((mark, position) => {
      const end = position + 1 < marks.length ? marks[position + 1].start : clean.length;
      sections.push({ heading: mark.heading, body: clean.slice(mark.bodyStart, end).trim() });
    });
  }

  const chunks = [];
  for (const section of sections) {
    const parts = section.body.length > size ? chunkText(section.body, { size, overlap }) : [section.body];
    for (const part of parts) {
      const body = part.trim();
      if (body.length < 30) continue;
      chunks.push({ heading: section.heading, text: body });
    }
  }
  return chunks;
}
