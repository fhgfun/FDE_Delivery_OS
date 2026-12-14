// 评测数据契约（方法包 0.3.0）：
//   data/engagements/<slug>/evals/cases.yaml        冻结的评测集
//   data/engagements/<slug>/evals/runs/<run>.yaml   每次运行的版本指纹与结果
// 数据集 hash 只由题目与判定口径决定，改题必须升 version，否则 lint 报错。

import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import YAML from 'yaml';

export const percentile = (values, ratio) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(ratio * sorted.length) - 1)];
};

export function datasetHash(dataset, cases) {
  const canonical = YAML.stringify({
    grading: dataset?.grading ?? null,
    cases: (cases ?? []).map((item) => ({
      id: item.id,
      input: item.input,
      expected: item.expected ?? null,
      severity: item.severity ?? null,
    })),
  });
  return `sha256:${createHash('sha256').update(canonical).digest('hex')}`;
}

export async function loadEvals(baseDir) {
  const casesPath = join(baseDir, 'evals', 'cases.yaml');
  if (!existsSync(casesPath)) return null;

  const doc = YAML.parse(await readFile(casesPath, 'utf8')) ?? {};
  const dataset = doc.dataset ?? {};
  const cases = Array.isArray(doc.cases) ? doc.cases : [];
  const subject = doc.subject ?? {};
  const runs = [];

  const runsDir = join(baseDir, 'evals', 'runs');
  if (existsSync(runsDir)) {
    const names = (await readdir(runsDir)).filter((name) => name.endsWith('.yaml')).sort();
    for (const name of names) {
      const parsed = YAML.parse(await readFile(join(runsDir, name), 'utf8')) ?? {};
      runs.push({ file: `evals/runs/${name}`, ...parsed });
    }
  }

  runs.sort((left, right) => String(left.run?.started_at ?? '').localeCompare(String(right.run?.started_at ?? '')));

  return {
    path: 'evals/cases.yaml',
    schema_version: doc.schema_version,
    is_demo: doc.is_demo === true || dataset.is_demo === true || subject.is_demo === true,
    demo_notice: doc.demo_notice ?? null,
    dataset,
    cases,
    subject,
    runs,
    hash: datasetHash(dataset, cases),
  };
}

export function latestRun(evals) {
  return evals?.runs?.length ? evals.runs[evals.runs.length - 1] : null;
}
