#!/usr/bin/env node
// 执行一次评测，生成版本化运行记录：
//   npm run eval -- --engagement <slug> --purpose baseline
// 目前支持 grading.type = recall_at_k（检索类），其余类型需要人工评测后手工登记 run。

import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import process from 'node:process';
import YAML from 'yaml';
import { loadEvals, percentile } from './evals.mjs';

function parseArgs(argv) {
  const args = { engagement: null, purpose: 'baseline', server: 'http://localhost:4173' };
  for (let index = 2; index < argv.length; index += 1) {
    const key = argv[index];
    if (key.startsWith('--')) args[key.slice(2)] = argv[index + 1] ?? true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  if (typeof args.engagement !== 'string' || !args.engagement.trim()) {
    console.error('必须显式指定 --engagement <slug>，不提供默认项目。');
    process.exit(2);
  }
  args.engagement = args.engagement.trim();
  const baseDir = resolve(process.cwd(), 'data', 'engagements', args.engagement);
  const evals = await loadEvals(baseDir);
  if (!evals) {
    console.error(`未找到评测集：data/engagements/${args.engagement}/evals/cases.yaml`);
    process.exit(2);
  }
  if (evals.is_demo === true) {
    console.error('拒绝生成真实运行：虚构记录不可转真实证据。');
    process.exit(2);
  }
  if (evals.dataset?.grading?.type !== 'recall_at_k') {
    console.error('当前 runner 只支持 grading.type = recall_at_k');
    process.exit(2);
  }
  if (evals.cases.length === 0) {
    console.error('评测集没有题目');
    process.exit(2);
  }

  const k = Number(evals.dataset.grading.k ?? 5);
  const startedAt = new Date().toISOString();
  const results = [];
  let actualSubject = null;

  for (const item of evals.cases) {
    const url = `${args.server}/api/semantic-search?q=${encodeURIComponent(item.input)}&k=${k}`;
    const started = performance.now();
    const response = await fetch(url);
    const latency = Math.round(performance.now() - started);
    if (!response.ok) throw new Error(`检索接口返回 ${response.status}，请先启动本地服务`);
    const payload = await response.json();
    if (payload.ok !== true || !payload.subject) {
      throw new Error('检索服务未返回实际版本指纹 subject，请使用已升级的本仓库服务，不能用 mock 接口生成正式运行');
    }
    const subject = {};
    for (const key of ['agent_version', 'model', 'prompt_version', 'tool_version']) {
      const actual = payload.subject[key];
      if (typeof actual !== 'string' || !actual.trim()) throw new Error(`检索服务版本指纹缺少 ${key}`);
      if (actual !== evals.subject?.[key]) {
        throw new Error(`被测服务 ${key}=${actual} 与评测集声明 ${evals.subject?.[key] ?? '未填'} 不一致`);
      }
      subject[key] = actual;
    }
    if (actualSubject && JSON.stringify(actualSubject) !== JSON.stringify(subject)) {
      throw new Error('同一次评测中被测服务版本指纹发生变化');
    }
    actualSubject ??= subject;
    const hits = Array.isArray(payload.hits) ? payload.hits : [];
    const rank = hits.findIndex((hit) => hit.note === item.expected);
    results.push({
      case_id: item.id,
      input: item.input,
      expected: item.expected,
      severity: item.severity ?? 'P1',
      cluster: item.cluster ?? 'unclassified',
      rank: rank === -1 ? null : rank + 1,
      latency_ms: latency,
      top: hits[0]?.note ?? null,
      score: hits[0]?.score ?? null,
    });
  }

  const passed = results.filter((item) => item.rank !== null).length;
  const latencies = results.map((item) => item.latency_ms);
  const stamp = startedAt.replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
  const runId = `run.${stamp}`;

  const record = {
    schema_version: 'fde.eval-run/v1',
    run: {
      id: runId,
      purpose: args.purpose,
      dataset: { id: evals.dataset.id, version: String(evals.dataset.version), hash: evals.hash },
      grading: { type: evals.dataset.grading.type, k },
      subject: actualSubject,
      started_at: startedAt,
      operator: evals.dataset.owner ?? 'unknown',
      environment: args.server,
    },
    metrics: {
      cases: results.length,
      passed,
      recall_at_k: Number((passed / results.length).toFixed(3)),
      latency_p50_ms: percentile(latencies, 0.5),
      latency_p95_ms: percentile(latencies, 0.95),
      latency_max_ms: Math.max(...latencies),
    },
    failures: results
      .filter((item) => item.rank === null)
      .map((item) => ({
        case_id: item.case_id,
        severity: item.severity,
        expected: item.expected,
        cluster: item.cluster ?? 'unclassified',
      })),
    results,
  };

  const outDir = join(baseDir, 'evals', 'runs');
  await mkdir(outDir, { recursive: true });
  const outPath = join(outDir, `${runId}.yaml`);
  await writeFile(outPath, YAML.stringify(record, { lineWidth: 0 }), { encoding: 'utf8', flag: 'wx' });

  console.log(`评测完成：${passed}/${results.length} 命中，Recall@${k} = ${record.metrics.recall_at_k}`);
  console.log(`延迟 P50 ${record.metrics.latency_p50_ms}ms · P95 ${record.metrics.latency_p95_ms}ms`);
  console.log(`运行记录：data/engagements/${args.engagement}/evals/runs/${runId}.yaml`);
  console.log('下一步：npm run lint && npm run build:data');
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(2);
});
