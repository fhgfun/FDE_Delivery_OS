#!/usr/bin/env node
// 对比同一冻结题库上的两次运行，只展示变化，不改写运行记录。
// npm run eval:compare -- --engagement demo-xinglan-retail
// npm run eval:compare -- --engagement demo-xinglan-retail --before run.a --after run.b

import { basename } from 'node:path';
import process from 'node:process';
import { loadEvals } from './evals.mjs';

function parseArgs(argv) {
  const args = { engagement: 'demo-xinglan-retail', before: null, after: null };
  for (let index = 2; index < argv.length; index += 1) {
    const key = argv[index];
    if (key.startsWith('--')) {
      args[key.slice(2)] = argv[index + 1] ?? true;
      index += 1;
    }
  }
  return args;
}

const args = parseArgs(process.argv);
const evals = await loadEvals(`data/engagements/${args.engagement}`);
if (!evals) throw new Error(`项目 ${args.engagement} 没有 evals/cases.yaml`);
if (evals.is_demo) {
  console.log('【虚构演示数据】以下对比仅用于功能演示，不可作为真实质量证据；虚构记录不可转真实证据。');
}
const runs = evals.runs ?? [];
const findRun = (id) => runs.find((entry) => entry.run?.id === id || entry.file === id || basename(entry.file) === id);
const after = args.after ? findRun(args.after) : runs[runs.length - 1];
const afterIndex = after ? runs.indexOf(after) : -1;
const before = args.before
  ? findRun(args.before)
  : runs.slice(0, Math.max(afterIndex, 0)).reverse().find((entry) => entry.run?.dataset?.hash === after?.run?.dataset?.hash);
if (!before || !after) throw new Error('需要两次运行；用 --before 与 --after 指定 run id');
if (before.run?.id === after.run?.id) throw new Error('before 与 after 不能是同一运行');
if (before.run?.dataset?.hash !== after.run?.dataset?.hash) {
  throw new Error('两次运行的数据集 hash 不同，不能直接判定修复或回退');
}

const beforeResults = new Map((before.results ?? []).map((item) => [item.case_id, item]));
const afterResults = new Map((after.results ?? []).map((item) => [item.case_id, item]));
const k = Number(after.run?.grading?.k ?? evals.dataset?.grading?.k);
const isHit = (rank) => Number.isInteger(rank) && rank >= 1 && rank <= k;
const rankText = (item) => (!isHit(item?.rank) ? '未命中' : `第 ${item.rank} 名`);
const rows = evals.cases.map((testCase) => {
  const oldResult = beforeResults.get(testCase.id);
  const newResult = afterResults.get(testCase.id);
  const oldPassed = isHit(oldResult?.rank);
  const newPassed = isHit(newResult?.rank);
  const change = !oldPassed && newPassed ? '修复' : oldPassed && !newPassed ? '回退' : oldPassed !== newPassed ? '变化' : oldPassed ? '保持命中' : '保持未命中';
  return { testCase, oldResult, newResult, change };
});
const fixed = rows.filter((row) => row.change === '修复').length;
const regressed = rows.filter((row) => row.change === '回退').length;
const delta = (key) => {
  const oldValue = before.metrics?.[key];
  const newValue = after.metrics?.[key];
  if (typeof oldValue !== 'number' || typeof newValue !== 'number') return '—';
  const value = Number((newValue - oldValue).toFixed(3));
  return `${value > 0 ? '+' : ''}${value}`;
};

console.log(`对比 ${before.run.id} -> ${after.run.id}`);
console.log(`数据集 ${after.run.dataset.id} v${after.run.dataset.version} · ${after.run.dataset.hash}`);
console.log(`Recall@${k} ${before.metrics?.recall_at_k ?? '—'} -> ${after.metrics?.recall_at_k ?? '—'}（${delta('recall_at_k')}）`);
console.log(`P95 ${before.metrics?.latency_p95_ms ?? '—'}ms -> ${after.metrics?.latency_p95_ms ?? '—'}ms（${delta('latency_p95_ms')}ms）`);
console.log(`修复 ${fixed} · 回退 ${regressed}`);
rows.forEach(({ testCase, oldResult, newResult, change }) => {
  console.log(`${change} ${testCase.id} · ${rankText(oldResult)} -> ${rankText(newResult)} · ${testCase.input}`);
});
