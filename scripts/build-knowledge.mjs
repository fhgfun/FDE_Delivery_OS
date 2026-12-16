#!/usr/bin/env node
// 从 data/knowledge/samples/*.md 与 intake/*.{html,htm,md,txt} 构建知识库：
//   data/knowledge/index.yaml         主题索引与摘要
//   data/knowledge/notes/<id>.md      带来源头的清洗全文
//   public/data/knowledge.json        网站索引
//   public/data/knowledge/<id>.json   网站详情
//
// samples/ 和 intake/ 只读；重建只清理生成的 notes/ 与 public/data/knowledge/。

import { readFile, readdir, mkdir, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import YAML from 'yaml';

const INTAKE_DIR = 'intake';
const SAMPLE_DIR = 'data/knowledge/samples';
const DATA_DIR = 'data/knowledge';
const PUBLIC_DIR = 'public/data/knowledge';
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
const GENERATED_HEADER_MARKER = '<!-- fde-knowledge:generated-header -->';
const GENERATED_BODY_MARKER = '<!-- fde-knowledge:body -->';

function decodeEntities(text) {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/gi, '&');
}

function htmlToText(html) {
  let text = html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<head[\s\S]*?<\/head>/gi, '');

  text = text.replace(/<img[^>]*src="([^"]+)"[^>]*>/gi, (_, src) => {
    const name = decodeEntities(src.split('/').pop().split('?')[0]);
    return `\n[图片: ${name}]\n`;
  });
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/(div|p|li|tr|h[1-6])>/gi, '\n');
  text = text.replace(/<[^>]+>/g, '');
  text = decodeEntities(text);
  text = text.replace(/[ \t\u00a0]+/g, ' ');
  text = text.replace(/ *\n */g, '\n');
  text = text.replace(/\n{3,}/g, '\n\n');
  return text.trim();
}

function extractTopics(text) {
  const topics = [];
  const seen = new Set();
  const regex = /【([^】\n]{1,40})】/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const topic = match[1].trim();
    if (!topic || seen.has(topic)) continue;
    seen.add(topic);
    topics.push(topic);
    if (topics.length >= 40) break;
  }
  return topics;
}

function makeExcerpt(text) {
  return text
    .split('\n')
    .filter((line) => line && !line.startsWith('[图片:'))
    .slice(0, 3)
    .join(' ')
    .slice(0, 320);
}

function normalizeText(text) {
  return text.replace(/\r\n?/g, '\n').trim();
}

function parseSample(raw, source) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/);
  if (!match) throw new Error(`Invalid sample ${source}: expected YAML frontmatter and a Markdown body`);

  let metadata;
  try {
    metadata = YAML.parse(match[1]);
  } catch (error) {
    throw new Error(`Invalid YAML frontmatter in sample ${source}: ${error.message}`);
  }
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error(`Invalid sample ${source}: YAML frontmatter must be an object`);
  }

  for (const field of REQUIRED_SAMPLE_FIELDS) {
    if (typeof metadata[field] !== 'string' || !metadata[field].trim()) {
      throw new Error(`Sample ${source} is missing required field "${field}"`);
    }
  }
  if (metadata.id === '.' || metadata.id === '..' || /[/\\\0]/.test(metadata.id)) {
    throw new Error(`Sample ${source} has an unsafe id "${metadata.id}"`);
  }

  let sourceUrl;
  try {
    sourceUrl = new URL(metadata.source_url);
  } catch {
    throw new Error(`Sample ${source} has an invalid source_url; an HTTPS URL is required`);
  }
  if (sourceUrl.protocol !== 'https:') {
    throw new Error(`Sample ${source} source_url must use HTTPS: ${metadata.source_url}`);
  }
  if (metadata.content_mode !== 'original_summary') {
    throw new Error(`Sample ${source} content_mode must be exactly "original_summary"`);
  }

  const text = normalizeText(match[2]);
  if (!text) throw new Error(`Sample ${source} must contain a non-empty original summary body`);
  return { metadata, text };
}

async function listInputFiles(directory, pattern) {
  if (!existsSync(directory)) return [];
  const entries = await readdir(directory, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && pattern.test(entry.name.normalize('NFKC')))
    .map((entry) => entry.name)
    .sort();
}

function intakeId(fileName) {
  const normalizedFileName = basename(fileName).normalize('NFKC');
  const digest = createHash('sha256').update(normalizedFileName, 'utf8').digest('hex');
  return `u-${digest.slice(0, 10)}`;
}

// 链接导入会在 intake/ 旁写 <文件名>.source.json，只读取合法字段，坏文件按无来源处理。
async function readIntakeProvenance(intakeDir, fileName) {
  const metaPath = join(intakeDir, `${fileName}.source.json`);
  if (!existsSync(metaPath)) return null;
  try {
    const meta = JSON.parse(await readFile(metaPath, 'utf8'));
    const provenance = {};
    if (typeof meta?.url === 'string' && /^https?:\/\//i.test(meta.url)) provenance.source_url = meta.url;
    if (typeof meta?.title === 'string' && meta.title.trim()) provenance.source_title = meta.title.trim().slice(0, 200);
    if (typeof meta?.fetched_at === 'string' && !Number.isNaN(Date.parse(meta.fetched_at))) {
      provenance.source_fetched_at = meta.fetched_at;
    }
    return Object.keys(provenance).length > 0 ? provenance : null;
  } catch {
    return null;
  }
}

function claimId(claimed, id, source) {
  const previousSource = claimed.get(id);
  if (previousSource) {
    throw new Error(`Duplicate knowledge note ID "${id}" (重复 ID): ${previousSource} and ${source}`);
  }
  claimed.set(id, source);
}

function renderGeneratedMarkdown(note, text) {
  const lines = [
    GENERATED_HEADER_MARKER,
    `# ${note.title}`,
    '',
    `> 来源：${note.source}`,
    `> 分类：${note.category}`,
  ];
  if (note.source_title) lines.push(`> 来源标题：${note.source_title}`);
  if (note.source_publisher) lines.push(`> 来源机构：${note.source_publisher}`);
  if (note.source_url) lines.push(`> 来源链接：${note.source_url}`);
  if (note.source_published_at) lines.push(`> 来源发布日期：${note.source_published_at}`);
  lines.push('', GENERATED_BODY_MARKER, '', text, '');
  return lines.join('\n');
}

async function buildKnowledge({ cwd } = {}) {
  const root = resolve(cwd ?? process.cwd());
  const sampleDir = join(root, SAMPLE_DIR);
  const intakeDir = join(root, INTAKE_DIR);
  const [sampleFiles, intakeFiles] = await Promise.all([
    listInputFiles(sampleDir, /\.md$/i),
    listInputFiles(intakeDir, /\.(html?|md|txt)$/i),
  ]);

  const entries = [];
  const claimedIds = new Map();

  for (const fileName of sampleFiles) {
    const source = `${SAMPLE_DIR}/${fileName}`;
    const raw = await readFile(join(sampleDir, fileName), 'utf8');
    const { metadata, text } = parseSample(raw, source);
    claimId(claimedIds, metadata.id, source);
    entries.push({
      text,
      note: {
        ...metadata,
        source,
        chars: text.length,
        images: 0,
        topics: extractTopics(text),
        excerpt: makeExcerpt(text),
      },
    });
  }

  for (const fileName of intakeFiles) {
    const source = `${INTAKE_DIR}/${fileName}`;
    const id = intakeId(fileName);
    claimId(claimedIds, id, source);
    const raw = await readFile(join(intakeDir, fileName), 'utf8');
    const normalizedFileName = fileName.normalize('NFKC');
    const isHtml = /\.html?$/i.test(normalizedFileName);
    const text = isHtml ? htmlToText(raw) : normalizeText(raw);
    if (!text) continue;

    const category = normalizedFileName.replace(/\.(html?|md|txt)$/i, '').trim();
    const provenance = await readIntakeProvenance(intakeDir, fileName);
    entries.push({
      text,
      note: {
        id,
        title: provenance?.source_title ?? category,
        category,
        source,
        ...(provenance ?? {}),
        chars: text.length,
        images: isHtml ? (raw.match(/<img\b/gi) ?? []).length : 0,
        topics: extractTopics(text),
        excerpt: makeExcerpt(text),
      },
    });
  }

  entries.sort((left, right) => left.note.id.localeCompare(right.note.id));
  const notes = entries.map((entry) => entry.note);
  const index = {
    schema_version: 'fde.knowledge/v1',
    _meta: {
      generated_at: new Date().toISOString(),
      source: `${SAMPLE_DIR}/*.md + ${INTAKE_DIR}/*.{html,htm,md,txt}`,
      count: notes.length,
      total_chars: notes.reduce((total, note) => total + note.chars, 0),
    },
    notes,
  };

  // samples/、intake/ 与向量缓存均为输入或独立产物，绝不能随知识库重建删除。
  const dataDir = join(root, DATA_DIR);
  const notesDir = join(dataDir, 'notes');
  const publicDir = join(root, PUBLIC_DIR);
  await rm(notesDir, { recursive: true, force: true });
  await mkdir(notesDir, { recursive: true });
  await rm(publicDir, { recursive: true, force: true });
  await mkdir(publicDir, { recursive: true });
  await mkdir(join(root, 'public/data'), { recursive: true });

  await writeFile(join(dataDir, 'index.yaml'), YAML.stringify(index, { lineWidth: 0 }), 'utf8');
  for (const { note, text } of entries) {
    const detail = { ...note, text };
    await Promise.all([
      writeFile(join(notesDir, `${note.id}.md`), renderGeneratedMarkdown(note, text), 'utf8'),
      writeFile(join(publicDir, `${note.id}.json`), `${JSON.stringify(detail, null, 2)}\n`, 'utf8'),
    ]);
  }
  await writeFile(join(root, 'public/data/knowledge.json'), `${JSON.stringify(index, null, 2)}\n`, 'utf8');

  console.log(`知识库：${notes.length} 篇 · ${index._meta.total_chars} 字`);
  return index;
}

export { buildKnowledge, GENERATED_BODY_MARKER, GENERATED_HEADER_MARKER };

const entryPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (entryPath === fileURLToPath(import.meta.url)) {
  buildKnowledge().catch((error) => {
    console.error(error);
    process.exit(2);
  });
}
