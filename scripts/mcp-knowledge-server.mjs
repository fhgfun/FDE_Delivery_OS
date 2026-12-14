#!/usr/bin/env node
// FDE 知识工作台 MCP 服务（stdio，JSON-RPC 2.0）。
// 暴露能力：
//   search_knowledge   向量语义检索知识库原文片段（带出处与相似度）
//   get_note           读取某篇笔记全文（分段返回）
//   list_notes         列出知识库笔记与主题
//   search_methods     在方法包中检索阶段 / 关卡 / 方法 / 指标
//   get_gate           读取某个关卡的通过条件、证据要求与校验规则
//   list_engagements   列出项目实例与校验结果
//   get_eval_run       读取最新或指定评测运行
//   list_failed_cases  列出运行中的失败题目与聚类
//   get_acceptance_status 核对验收目标与最新评测指标
//
// 注册示例（Trae 设置 → MCP → 添加，或写入 .trae/mcp.json）：
// {
//   "mcpServers": {
//     "fde-knowledge": {
//       "command": "node",
//       "args": ["scripts/mcp-knowledge-server.mjs"]
//     }
//   }
// }

import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join, resolve } from 'node:path';
import process from 'node:process';
import YAML from 'yaml';
import { decodeVector, embedTexts, hybridScore } from './embeddings.mjs';

const ROOT = resolve(process.cwd());
const VECTOR_FILE = join(ROOT, 'public/data/knowledge-vectors.json');
const KNOWLEDGE_INDEX = join(ROOT, 'data/knowledge/index.yaml');
const NOTES_DIR = join(ROOT, 'data/knowledge/notes');
const PACK_FILE = join(ROOT, 'public/data/method-pack.json');
const ENGAGEMENT_FILE = join(ROOT, 'public/data/engagements.json');
const PROTOCOL_VERSION = '2024-11-05';

const cache = { vectors: null, knowledge: null, pack: null, notes: new Map() };

const text = (value) => ({ type: 'text', text: value });

async function loadJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

async function fileVersion(filePath) {
  const info = await stat(filePath);
  return `${info.mtimeMs}:${info.size}`;
}

async function getVectors() {
  if (!existsSync(VECTOR_FILE)) throw new Error('缺少向量索引，请先运行 npm run embed');
  const version = await fileVersion(VECTOR_FILE);
  if (cache.vectors?.version === version) return cache.vectors.data;
  const payload = await loadJson(VECTOR_FILE);
  const data = {
    meta: payload._meta ?? {},
    chunks: (payload.chunks ?? []).map((chunk) => ({ ...chunk, vector: decodeVector(chunk.v) })),
  };
  cache.vectors = { version, data };
  return data;
}

async function getKnowledge() {
  if (!existsSync(KNOWLEDGE_INDEX)) throw new Error('缺少知识库索引，请先运行 npm run knowledge');
  const version = await fileVersion(KNOWLEDGE_INDEX);
  if (cache.knowledge?.version === version) return cache.knowledge.data;
  const data = YAML.parse(await readFile(KNOWLEDGE_INDEX, 'utf8'));
  cache.knowledge = { version, data };
  return data;
}

async function getPack() {
  if (!existsSync(PACK_FILE)) throw new Error('缺少方法包数据，请先运行 npm run build:data');
  const version = await fileVersion(PACK_FILE);
  if (cache.pack?.version === version) return cache.pack.data;
  const data = await loadJson(PACK_FILE);
  cache.pack = { version, data };
  return data;
}

async function getEngagements() {
  if (!existsSync(ENGAGEMENT_FILE)) throw new Error('缺少项目实例数据，请先运行 npm run build:data');
  return loadJson(ENGAGEMENT_FILE);
}

async function searchKnowledge({ query, limit = 6 }) {
  const index = await getVectors();
  const [queryVector] = await embedTexts([String(query)]);
  // 按笔记聚合后排序：同一篇笔记只占一个名次，避免长笔记被切段稀释。
  const byNote = new Map();
  for (const chunk of index.chunks) {
    let cosine = 0;
    for (let i = 0; i < queryVector.length; i += 1) cosine += queryVector[i] * chunk.vector[i];
    const { score } = hybridScore(String(query), chunk, cosine);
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
    .slice(0, Math.min(Math.max(Number(limit) || 6, 1), 20));

  const lines = hits.map(({ chunk, score, matched }, order) => {
    return [
      `${order + 1}. [${chunk.id}] ${chunk.title}（相似度 ${score.toFixed(3)} · 该篇共 ${matched} 段）`,
      `   出处：${chunk.note} · 分类 ${chunk.category}${chunk.heading ? ` · 小节 ${chunk.heading}` : ''}`,
      `   原文：${chunk.text.replace(/\n/g, ' ').slice(0, 400)}`,
    ].join('\n');
  });
  return [
    `语义检索「${query}」· 命中 ${hits.length} 段 / 索引 ${index.chunks.length} 段 · 模型 ${index.meta.model}`,
    '',
    ...lines,
  ].join('\n');
}

async function getNote({ id, offset = 0, length = 4000 }) {
  const key = String(id);
  if (!/^k\d{2}$/.test(key)) throw new Error('笔记 id 形如 k01');
  const note = (await getKnowledge()).notes?.find((item) => item.id === key);
  if (!note) throw new Error(`没有找到笔记 ${key}`);
  const filePath = join(NOTES_DIR, `${key}.md`);
  if (!existsSync(filePath)) throw new Error(`缺少笔记文件 ${key}.md`);
  const version = await fileVersion(filePath);
  const cached = cache.notes.get(key);
  if (cached?.version !== version) cache.notes.set(key, { version, body: await readFile(filePath, 'utf8') });
  const { body } = cache.notes.get(key);
  const start = Math.max(Number(offset) || 0, 0);
  const size = Math.min(Math.max(Number(length) || 4000, 200), 20000);
  const slice = body.slice(start, start + size);
  const hasMore = start + size < body.length;
  return [
    `# ${note.title}（${key}）`,
    `来源：${note.source} · 共 ${body.length} 字 · 本次返回 ${start}-${start + slice.length}`,
    hasMore ? `继续阅读请传 offset=${start + slice.length}` : '（已到文末）',
    '',
    slice,
  ].join('\n');
}

async function listNotes() {
  const knowledge = await getKnowledge();
  const notes = knowledge.notes ?? [];
  return [
    `知识库共 ${notes.length} 篇 · ${knowledge._meta?.total_chars ?? 0} 字`,
    '',
    ...notes.map((note) => {
      const topics = (note.topics ?? []).slice(0, 5).join('、');
      return `${note.id} · ${note.title} · ${note.chars} 字${topics ? ` · 主题：${topics}` : ''}`;
    }),
  ].join('\n');
}

async function searchMethods({ query, limit = 8 }) {
  const pack = await getPack();
  const keyword = String(query ?? '').trim().toLowerCase();
  const results = [];
  const match = (value) => !keyword || String(value ?? '').toLowerCase().includes(keyword);

  for (const stage of pack.stages ?? []) {
    for (const gate of stage.gates ?? []) {
      const haystack = [
        stage.id,
        stage.name,
        stage.short,
        stage.objective,
        ...(stage.activities ?? []),
        ...(stage.flow ?? []),
        gate.id,
        gate.label,
        gate.rule,
      ].join(' ');
      if (match(haystack)) {
        results.push(`关卡 ${gate.id} · ${gate.label}｜阶段 ${stage.name}（${stage.short}）`);
      }
    }
  }
  for (const method of pack.methods ?? []) {
    const haystack = [method.id, method.name, method.intent, method.category, ...(method.steps ?? [])].join(' ');
    if (match(haystack)) results.push(`方法 ${method.id} · ${method.name}｜${method.intent ?? ''}`);
  }
  for (const metric of pack.metrics ?? []) {
    const haystack = [metric.id, metric.name, metric.definition, metric.unit].join(' ');
    if (match(haystack)) results.push(`指标 ${metric.id} · ${metric.name}｜${metric.definition ?? ''}`);
  }

  const limited = results.slice(0, Math.min(Math.max(Number(limit) || 8, 1), 40));
  return [
    `方法包 v${pack._meta?.pack_version ?? '?'} · 检索「${query ?? '全部'}」命中 ${results.length} 条`,
    `结构：${pack._meta?.counts?.stages ?? 0} 阶段 / ${pack._meta?.counts?.gates ?? 0} 关卡 / ${pack._meta?.counts?.methods ?? 0} 方法 / ${pack._meta?.counts?.metrics ?? 0} 指标`,
    '',
    ...limited,
  ].join('\n');
}

async function getGate({ stage_id, gate_id }) {
  const pack = await getPack();
  const stageKey = String(stage_id);
  const gateKey = String(gate_id);
  const stage = (pack.stages ?? []).find((item) => item.id === stageKey || item.id === `stage.${stageKey}`);
  if (!stage) throw new Error(`没有找到阶段 ${stage_id}`);
  const gate = (stage.gates ?? []).find((item) => item.id === gateKey || item.id === `gate.${gateKey}`);
  if (!gate) throw new Error(`阶段 ${stage.id} 下没有关卡 ${gate_id}`);
  const methods = (stage.methods ?? []).map((methodId) => {
    const method = (pack.methods ?? []).find((item) => item.id === methodId);
    return method ? `- ${method.id} · ${method.name}｜${method.intent ?? ''}` : `- ${methodId}`;
  });
  const waiver = gate.waiver ?? {};
  return [
    `阶段 ${stage.id} · ${stage.name}（${stage.short}）`,
    `目标：${stage.objective ?? '（未填写）'}`,
    `活动：${(stage.activities ?? []).join('、') || '（未填写）'}`,
    '',
    `关卡 ${gate.id} · ${gate.label}`,
    `通过条件：${gate.rule ?? '（未填写）'}`,
    `必需证据：${(gate.required_evidence ?? []).join('、') || '（未填写）'}`,
    `是否卡点：${gate.blocking ? '是' : '否'}｜豁免：${waiver.allowed ? `可豁免（审批：${waiver.approver ?? '未指定'}）` : '不可豁免'}`,
    `验收角色：${gate.checked_by ?? '（未指定）'}`,
    '',
    '关联方法：',
    ...(methods.length > 0 ? methods : ['- （无）']),
  ].join('\n');
}

async function listEngagements() {
  const payload = await getEngagements();
  const items = payload.engagements ?? [];
  if (items.length === 0) return '还没有项目实例。用 npm run intake:new 创建。';
  return [
    `项目实例 ${items.length} 个`,
    '',
    ...items.map((item) => {
      const validation = item.validation ?? { errors: 0, warnings: 0 };
      const counts = [
        `${item.stages?.length ?? 0} 阶段`,
        `${item.claims?.length ?? 0} 结论`,
        `${item.evidence?.length ?? 0} 证据`,
        `${item.metric_values?.length ?? 0} 指标值`,
      ].join(' · ');
      const intake = item.use_case_intake;
      const admission = intake ? `准入 ${intake.verdict}（${intake.solution_route}）` : '准入 未评定';
      const acceptance = item.acceptance
        ? `验收 v${item.acceptance.criteria_version ?? '?'} ${item.acceptance.locked_at ? `已锁定 ${item.acceptance.locked_at}` : '未锁定'}`
        : '验收 未签认';
      const runs = item.evals?.runs ?? [];
      const latest = runs[runs.length - 1];
      const evaluation = latest
        ? `评测 ${latest.run?.id}（Recall ${latest.metrics?.recall_at_k ?? '—'}，失败 ${latest.failures?.length ?? 0}）`
        : '评测 未运行';
      return `${isDemoRecord(item) ? '【虚构演示】' : ''}${item.engagement?.name ?? item.file}｜${counts}｜${admission}｜${acceptance}｜${evaluation}｜校验 ${validation.errors} error / ${validation.warnings} warning`;
    }),
  ].join('\n');
}

async function findEngagement(id = 'demo-xinglan-retail') {
  const key = String(id);
  const items = (await getEngagements()).engagements ?? [];
  const record = items.find((item) => item.engagement?.id === key || item.file?.split(/[\\/]/).includes(key));
  if (!record) throw new Error(`没有找到项目 ${key}；可用项目：${items.map((item) => item.engagement?.id).join('、')}`);
  return record;
}

function selectEvalRun(record, runId) {
  const runs = record.evals?.runs ?? [];
  if (runs.length === 0) throw new Error(`项目 ${record.engagement?.id} 没有评测运行记录`);
  if (!runId) return runs[runs.length - 1];
  const run = runs.find((item) => item.run?.id === String(runId));
  if (!run) throw new Error(`没有找到运行 ${runId}`);
  return run;
}

function isDemoRecord(record) {
  const latest = record.evals?.runs?.[record.evals.runs.length - 1];
  return record.engagement?.is_demo === true || record.evals?.is_demo === true || latest?.is_demo === true || latest?.run?.subject?.is_demo === true;
}

function demoPrefix(record) {
  return isDemoRecord(record) ? '【虚构演示数据，不可作为真实质量证据】\n' : '';
}

async function getEvalRun({ engagement = 'demo-xinglan-retail', run_id }) {
  const record = await findEngagement(engagement);
  const run = selectEvalRun(record, run_id);
  const subject = run.run?.subject ?? {};
  return `${demoPrefix(record)}${[
    `运行 ${run.run?.id ?? '—'} · 用途 ${run.run?.purpose ?? '—'} · 开始 ${run.run?.started_at ?? '—'}`,
    `项目：${record.engagement?.name ?? engagement}`,
    `原始记录：${run.file}`,
    `数据集：${run.run?.dataset?.id ?? '—'} v${run.run?.dataset?.version ?? '—'} · ${run.run?.dataset?.hash ?? '—'}`,
    `Agent：${subject.agent_version ?? '—'} · 模型：${subject.model ?? '—'}`,
    `Prompt：${subject.prompt_version ?? '—'} · 工具：${subject.tool_version ?? '—'}`,
    `指标：${JSON.stringify(run.metrics ?? {})}`,
    '',
    `失败 ${run.failures?.length ?? 0} 题：`,
    ...(run.failures?.length
      ? run.failures.map((item) => `- ${item.case_id} · ${item.severity} · ${item.cluster ?? 'unclassified'} · 期望 ${item.expected ?? '—'}`)
      : ['- 无']),
    '',
    '逐题结果：',
    ...(run.results ?? []).map((item) => `- ${item.case_id} · 期望 ${item.expected ?? '—'} · 排名 ${item.rank ?? '未命中'} · ${item.latency_ms ?? '—'}ms`),
  ].join('\n')}`;
}

async function listFailedCases({ engagement = 'demo-xinglan-retail', run_id, severity }) {
  const record = await findEngagement(engagement);
  const run = selectEvalRun(record, run_id);
  const cases = new Map((record.evals?.cases ?? []).map((item) => [item.id, item]));
  const results = new Map((run.results ?? []).map((item) => [item.case_id, item]));
  const failures = (run.failures ?? []).filter((item) => !severity || item.severity === String(severity));
  return `${demoPrefix(record)}${[
    `运行 ${run.run?.id} · 失败 ${failures.length} 题${severity ? ` · 仅 ${severity}` : ''}`,
    ...(failures.length
      ? failures.map((failure) => {
          const source = cases.get(failure.case_id);
          const result = results.get(failure.case_id);
          return [
            `- ${failure.case_id} · ${failure.severity} · ${failure.cluster ?? 'unclassified'}`,
            `  问题：${source?.input ?? result?.input ?? '—'}`,
            `  期望：${failure.expected ?? source?.expected ?? '—'} · 实际 Top1：${result?.top ?? '—'} · 排名：${result?.rank ?? '未命中'}`,
          ].join('\n');
        })
      : ['无匹配失败题目。']),
  ].join('\n')}`;
}

async function getAcceptanceStatus({ engagement = 'demo-xinglan-retail' }) {
  const record = await findEngagement(engagement);
  const acceptance = record.acceptance;
  if (!acceptance) throw new Error(`项目 ${record.engagement?.id} 尚未签认验收契约`);
  const latest = selectEvalRun(record);
  const gateStatuses = new Map();
  (record.stages ?? []).forEach((stage) => (stage.gates ?? []).forEach((gate) => gateStatuses.set(gate.gate_id, gate.status)));
  const lines = (acceptance.targets ?? []).map((target) => {
    const snapshot = [...(record.metric_values ?? [])].reverse().find((item) => item.metric === target.metric);
    const value = target.eval_metric ? latest.metrics?.[target.eval_metric] : snapshot?.value;
    const source = target.eval_metric ? `运行指标 ${target.eval_metric}` : `指标快照（未绑定评测）`;
    if (typeof value !== 'number') return `- ${target.metric} · 无数值 · 目标 ${target.direction} ${target.target} · ${source}`;
    const passed = target.direction === 'at-most' ? value <= target.target : value >= target.target;
    return `- ${target.metric} · 当前 ${value} ${target.unit ?? ''} · 目标 ${target.direction === 'at-most' ? '≤' : '≥'} ${target.target} · ${passed ? '达标' : '未达标'} · ${source}`;
  });
  const p0 = new Set([
    ...(latest.results ?? []).filter((item) => item.rank === null && item.severity === 'P0').map((item) => item.case_id),
    ...(latest.failures ?? []).filter((item) => item.severity === 'P0').map((item) => item.case_id),
  ]).size;
  return `${demoPrefix(record)}${[
    `验收契约 v${acceptance.criteria_version ?? '—'} · ${acceptance.locked_at ? `已锁定 ${acceptance.locked_at}` : '已签认未锁定'}`,
    `最新运行：${latest.run?.id} · P0 失败 ${p0}`,
    ...lines,
    `评测基线关卡：${gateStatuses.get('gate.scenario-dev.eval-baseline') ?? '未配置'}`,
    `现场评测关卡：${gateStatuses.get('gate.field-validation.eval-pass') ?? '未配置'}`,
    `上线回归关卡：${gateStatuses.get('gate.launch.regression') ?? '未配置'}`,
    '注意：指标达标不等于关卡已通过；关卡仍需所需证据、影子运行和当前版本回归。',
  ].join('\n')}`;
}

const TOOLS = [
  {
    name: 'search_knowledge',
    description: '在个人读书笔记知识库中做向量语义检索，返回最相关的原文片段、出处与相似度。用于查背景知识、方法论依据。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '自然语言问题或关键词，例如“数字化转型的组织阻力”' },
        limit: { type: 'number', description: '返回片段数，默认 6，最多 20' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_note',
    description: '读取某篇笔记的全文，支持分段（offset/length），用于在检索命中后深入阅读。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '笔记 id，例如 k03' },
        offset: { type: 'number', description: '起始字符位置，默认 0' },
        length: { type: 'number', description: '返回字符数，默认 4000，最大 20000' },
      },
      required: ['id'],
    },
  },
  {
    name: 'list_notes',
    description: '列出知识库全部笔记的 id、标题、字数与主题词。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'search_methods',
    description: '在 FDE 方法包中检索阶段、关卡、方法、指标。用于确认“这个阶段该做什么、需要什么证据”。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '关键词，留空则列出全部' },
        limit: { type: 'number', description: '返回条数，默认 8，最多 40' },
      },
    },
  },
  {
    name: 'get_gate',
    description: '读取某个关卡的通过条件、证据要求与关联方法。',
    inputSchema: {
      type: 'object',
      properties: {
        stage_id: { type: 'string', description: '阶段 id，例如 S1' },
        gate_id: { type: 'string', description: '关卡 id，例如 G1.1' },
      },
      required: ['stage_id', 'gate_id'],
    },
  },
  {
    name: 'list_engagements',
    description: '列出项目实例及其校验结果（错误/警示数量）与最新评测摘要。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_eval_run',
    description: '读取项目最新或指定评测运行，包含数据集 hash、Agent/模型/Prompt/工具版本、指标与逐题结果。',
    inputSchema: {
      type: 'object',
      properties: {
        engagement: { type: 'string', description: '项目 slug 或 engagement id，默认 demo-xinglan-retail' },
        run_id: { type: 'string', description: '可选运行 id；缺省读取最新运行' },
      },
    },
  },
  {
    name: 'list_failed_cases',
    description: '列出一次评测运行的失败题目、严重级别、失败聚类、期望结果与实际排名。',
    inputSchema: {
      type: 'object',
      properties: {
        engagement: { type: 'string', description: '项目 slug 或 engagement id，默认 demo-xinglan-retail' },
        run_id: { type: 'string', description: '可选运行 id；缺省读取最新运行' },
        severity: { type: 'string', enum: ['P0', 'P1', 'P2'], description: '可选严重级别过滤' },
      },
    },
  },
  {
    name: 'get_acceptance_status',
    description: '核对验收契约目标与最新运行指标，返回达标状态、P0 失败和三个评测关卡状态。',
    inputSchema: {
      type: 'object',
      properties: {
        engagement: { type: 'string', description: '项目 slug 或 engagement id，默认 demo-xinglan-retail' },
      },
    },
  },
];

const HANDLERS = {
  search_knowledge: searchKnowledge,
  get_note: getNote,
  list_notes: listNotes,
  search_methods: searchMethods,
  get_gate: getGate,
  list_engagements: listEngagements,
  get_eval_run: getEvalRun,
  list_failed_cases: listFailedCases,
  get_acceptance_status: getAcceptanceStatus,
};

async function callTool(name, args = {}) {
  const handler = HANDLERS[name];
  if (!handler) throw new Error(`未知工具：${name}`);
  const result = await handler(args);
  return { content: [text(result)] };
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function handleRequest(request) {
  const { id, method, params } = request;

  if (method === 'initialize') {
    return { jsonrpc: '2.0', id, result: { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: 'fde-knowledge', version: '1.1.0' } } };
  }
  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  }
  if (method === 'tools/call') {
    try {
      const result = await callTool(params?.name, params?.arguments ?? {});
      return { jsonrpc: '2.0', id, result };
    } catch (error) {
      return { jsonrpc: '2.0', id, result: { content: [text(`调用失败：${error.message}`)], isError: true } };
    }
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method?.startsWith('notifications/')) return null;

  return { jsonrpc: '2.0', id, error: { code: -32601, message: `未实现的方法：${method}` } };
}

const reader = createInterface({ input: process.stdin, terminal: false });
reader.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let request;
  try {
    request = JSON.parse(trimmed);
  } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON 解析失败' } });
    return;
  }
  const response = await handleRequest(request);
  if (response) send(response);
});

process.on('uncaughtException', (error) => {
  process.stderr.write(`mcp-knowledge-server 异常：${error.message}\n`);
});

if (process.argv.includes('--eval-selftest')) {
  for (const output of [
    await getEvalRun({ engagement: 'demo-xinglan-retail' }),
    await listFailedCases({ engagement: 'demo-xinglan-retail' }),
    await getAcceptanceStatus({ engagement: 'demo-xinglan-retail' }),
  ]) {
    process.stdout.write(`${output}\n\n`);
  }
  process.exit(0);
}

// 允许 --selftest 直接跑一次检索，便于本地排错。
if (process.argv.includes('--selftest')) {
  const output = await searchKnowledge({ query: '数字化转型的组织阻力', limit: 3 });
  process.stdout.write(`${output}\n`);
  process.exit(0);
}
