#!/usr/bin/env node
// LINT-08/09/10 正向对照与负向用例；任一预期规则未触发即退出 1。

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import YAML from 'yaml';
import { lintEngagement } from '../lint.mjs';
import { datasetHash } from '../evals.mjs';

const pack = YAML.parse(await readFile('data/method-pack.yaml', 'utf8'));
const evalGateEvidence = {
  'gate.scenario-dev.eval-baseline': ['ev.dataset', 'ev.run'],
  'gate.field-validation.eval-pass': ['ev.run', 'ev.shadow'],
  'gate.launch.regression': ['ev.run'],
};

function makeEngagement(passedGates, isDemo = true) {
  return {
    schema_version: 'fde.engagement/v1',
    engagement: {
      id: 'eng.fixture-evals',
      name: '评测规则 fixture',
      client: '虚构测试',
      industry: '测试',
      owner: 'tester',
      status: 'active',
      is_demo: isDemo,
      started_at: '2026-12-01',
      method_pack: { id: 'fde-delivery-os', version: '0.3.0' },
      current_stage: 'stage.launch',
    },
    release_version: 'fixture-agent@1.0.0',
    use_case_intake: {
      verdict: 'advance',
      solution_route: 'agent',
      assessed_at: '2026-12-01',
      assessed_by: 'tester',
      checkpoints: {
        agent_shaped: { pass: true, reason: '需要动态检索与判断' },
        ready_to_build: { pass: true, reason: '测试材料齐全' },
      },
      gaps: [],
    },
    acceptance: {
      criteria_version: '1.0',
      agreed_at: '2026-12-01',
      locked_at: '2026-12-02',
      participants: ['tester'],
      targets: [{
        metric: 'metric.answer_accuracy',
        unit: 'ratio',
        baseline: null,
        target: 0.9,
        direction: 'at-least',
        eval_metric: 'answer_accuracy',
      }],
      critical_errors: ['错误引用'],
      critical_error_map: [{ error: '错误引用', clusters: ['fixture'] }],
      signoff_evidence: ['ev.acceptance'],
    },
    stages: pack.stages.map((stage) => ({
      id: stage.id,
      status: ['stage.scenario-dev', 'stage.field-validation', 'stage.launch'].includes(stage.id) ? 'in-progress' : 'not-started',
      gates: stage.gates.map((gate) => passedGates.has(gate.id)
        ? {
            gate_id: gate.id,
            status: 'passed',
            checked_at: '2026-12-03',
            checked_by: 'tester',
            evidence: evalGateEvidence[gate.id] ?? [],
          }
        : { gate_id: gate.id, status: 'pending', evidence: [] }),
    })),
    artifacts: [
      {
        type: 'artifact.acceptance_criteria',
        path: 'acceptance.md',
        owner: 'tester',
        updated_at: '2026-12-01',
        source_evidence: ['ev.acceptance'],
      },
      {
        type: 'artifact.eval_dataset',
        path: 'evals/cases.yaml',
        owner: 'tester',
        updated_at: '2026-12-02',
        source_evidence: ['ev.dataset'],
      },
      {
        type: 'artifact.eval_report',
        path: 'evals/runs/run.fixture.yaml',
        owner: 'tester',
        updated_at: '2026-12-03',
        source_evidence: ['ev.run'],
      },
    ],
    metric_values: [],
    claims: [],
  };
}

function makeEvidence() {
  return {
    schema_version: 'fde.evidence-index/v1',
    evidence: [
      {
        id: 'ev.acceptance',
        type: 'evidence.acceptance_signoff',
        title: '验收签认',
        owner: 'tester',
        captured_at: '2026-12-01',
        fields: { agreed_at: '2026-12-01', participants: ['tester'], criteria_version: '1.0', scope: 'fixture' },
      },
      {
        id: 'ev.dataset',
        type: 'evidence.eval_dataset',
        title: '冻结题库',
        owner: 'tester',
        captured_at: '2026-12-02',
        fields: { dataset_id: 'eval.fixture', version: '1.0', hash: 'sha256:fixture', frozen_at: '2026-12-02', owner: 'tester' },
      },
      {
        id: 'ev.run',
        type: 'evidence.eval_run',
        title: '评测运行',
        owner: 'tester',
        captured_at: '2026-12-03',
        fields: {
          run_id: 'run.fixture',
          dataset_version: '1.0',
          subject_version: 'fixture-agent@1.0.0',
          executed_at: '2026-12-03T00:00:00Z',
          metrics: { answer_accuracy: 0.93 },
          failures: ['none'],
        },
      },
      {
        id: 'ev.shadow',
        type: 'evidence.shadow_run',
        title: '影子运行',
        owner: 'tester',
        captured_at: '2026-12-03',
        fields: { period: '2026-12-02/2026-12-03', cases: 1, human_pass: 1, agent_pass: 1, agreement: 1, takeovers: 0, owner: 'tester' },
      },
    ],
  };
}

function makeEvals({ purpose = 'regression', answerAccuracy = 0.93, rank = 1, severity = 'P1', withBaseline = false } = {}) {
  const dataset = {
    id: 'eval.fixture',
    version: '1.0',
    frozen_at: '2026-12-02',
    owner: 'tester',
    grading: { type: 'recall_at_k', k: 5 },
  };
  const cases = [{ id: 'case.001', input: '测试问题', expected: 'k01', severity, cluster: 'fixture' }];
  const hash = datasetHash(dataset, cases);
  dataset.hash = hash;
  const passed = Number.isInteger(rank) && rank >= 1 && rank <= 5 ? 1 : 0;
  const subject = {
    agent_version: 'fixture-agent@1.0.0',
    model: 'fixture-model',
    prompt_version: 'fixture.prompt.v1',
    tool_version: 'fixture-tool@1.0.0',
  };
  const latest = {
    file: 'evals/runs/run.fixture.yaml',
    schema_version: 'fde.eval-run/v1',
    run: {
      id: 'run.fixture',
      purpose,
      dataset: { id: dataset.id, version: dataset.version, hash },
      grading: { type: 'recall_at_k', k: 5 },
      subject,
      started_at: '2026-12-03T00:00:00Z',
    },
    metrics: {
      cases: 1,
      passed,
      recall_at_k: passed,
      answer_accuracy: answerAccuracy,
      latency_p50_ms: 10,
      latency_p95_ms: 10,
      latency_max_ms: 10,
    },
    failures: passed ? [] : [{ case_id: 'case.001', severity, expected: 'k01', cluster: 'fixture' }],
    results: [{ case_id: 'case.001', expected: 'k01', severity, cluster: 'fixture', rank, latency_ms: 10 }],
  };
  const runs = [latest];
  if (withBaseline) {
    const baseline = structuredClone(latest);
    baseline.file = 'evals/runs/run.before.yaml';
    baseline.run.id = 'run.before';
    baseline.run.purpose = 'baseline';
    baseline.run.started_at = '2026-12-02T00:00:00Z';
    runs.unshift(baseline);
  }
  return {
    path: 'evals/cases.yaml',
    schema_version: 'fde.evals/v1',
    dataset,
    cases,
    subject,
    hash,
    runs,
  };
}

const allEvalGates = new Set(Object.keys(evalGateEvidence));
const sameVersionChanged = makeEvals({ withBaseline: true });
sameVersionChanged.runs[0].run.dataset.hash = 'sha256:old-version-content';
const hiddenP0 = makeEvals({ purpose: 'field-validation', rank: null, severity: 'P0' });
hiddenP0.runs[0].failures = [];
const invalidMetrics = makeEvals({ purpose: 'baseline', rank: 999 });
invalidMetrics.runs[0].results[0].latency_ms = 5000;
const regressed = makeEvals({ withBaseline: true, rank: null });
regressed.runs[0].results[0].rank = 1;
regressed.runs[0].metrics.passed = 1;
regressed.runs[0].metrics.recall_at_k = 1;
regressed.runs[0].failures = [];
const evolved = makeEvals({ withBaseline: true });
evolved.runs[0].run.dataset.version = '0.9';
evolved.runs[0].run.dataset.hash = 'sha256:retired-dataset';
evolved.runs[0].results[0].case_id = 'case.retired';
const evolvedGrading = structuredClone(evolved);
evolvedGrading.runs[0].run.grading = { type: 'exact' };
delete evolvedGrading.runs[0].metrics.recall_at_k;
const changedK = makeEvals({ purpose: 'field-validation' });
changedK.dataset.grading.k = 6;
changedK.hash = datasetHash(changedK.dataset, changedK.cases);
changedK.dataset.hash = changedK.hash;
changedK.runs[0].run.dataset.hash = changedK.hash;
changedK.runs[0].run.grading.k = 6;
changedK.runs[0].results[0].rank = 6;

const scenarios = [
  {
    name: '正向对照：当前版本回归与验收均达标',
    passedGates: allEvalGates,
    evals: makeEvals({ withBaseline: true }),
    expect: null,
  },
  {
    name: '正向对照：合法升版后保留已淘汰题目的历史运行',
    passedGates: new Set(),
    evals: evolved,
    expect: null,
  },
  {
    name: '正向对照：合法升版同时改变历史评分类型',
    passedGates: new Set(),
    evals: evolvedGrading,
    expect: null,
  },
  {
    name: 'LINT-08：冻结题库被静默修改',
    passedGates: new Set(['gate.scenario-dev.eval-baseline']),
    evals: { ...makeEvals({ purpose: 'baseline' }), dataset: { ...makeEvals({ purpose: 'baseline' }).dataset, hash: 'sha256:tampered' } },
    expect: 'LINT-08',
  },
  {
    name: 'LINT-08：同一版本改题并重算 hash',
    passedGates: allEvalGates,
    evals: sameVersionChanged,
    expect: 'LINT-08',
  },
  {
    name: 'LINT-08：从 failures 隐藏 P0 未命中',
    passedGates: new Set(['gate.field-validation.eval-pass']),
    evals: hiddenP0,
    expect: 'LINT-08',
  },
  {
    name: 'LINT-08：非法排名与延迟指标虚报',
    passedGates: new Set(['gate.scenario-dev.eval-baseline']),
    evals: invalidMetrics,
    expect: 'LINT-08',
  },
  {
    name: 'LINT-08：真实项目混入 mock 评测',
    passedGates: new Set(['gate.scenario-dev.eval-baseline']),
    evals: { ...makeEvals({ purpose: 'baseline' }), is_demo: true },
    isDemo: false,
    expect: 'LINT-08',
  },
  {
    name: 'LINT-09：P0 失败且验收指标未达标',
    passedGates: new Set(['gate.field-validation.eval-pass']),
    evals: makeEvals({ purpose: 'field-validation', answerAccuracy: 0.5, rank: null, severity: 'P0' }),
    expect: 'LINT-09',
  },
  {
    name: 'LINT-09：Recall@5 契约被 Recall@6 替代',
    passedGates: new Set(['gate.field-validation.eval-pass']),
    evals: changedK,
    recallTarget: true,
    expect: 'LINT-09',
  },
  {
    name: 'LINT-10：上线关卡通过但没有回归运行',
    passedGates: new Set(['gate.launch.regression']),
    evals: makeEvals({ purpose: 'baseline' }),
    expect: 'LINT-10',
  },
  {
    name: 'LINT-10：发布运行出现命中到未命中回退',
    passedGates: new Set(['gate.launch.regression']),
    evals: regressed,
    expect: 'LINT-10',
  },
];

for (const scenario of scenarios) {
  const engagement = makeEngagement(scenario.passedGates, scenario.isDemo ?? true);
  if (scenario.recallTarget) {
    engagement.acceptance.targets = [{
      metric: 'metric.knowledge_coverage_rate',
      unit: 'ratio',
      baseline: null,
      target: 0.85,
      direction: 'at-least',
      eval_metric: 'recall_at_k',
      eval_k: 5,
    }];
  }
  const findings = lintEngagement(engagement, makeEvidence(), pack, { evals: scenario.evals });
  const errorRules = new Set(findings.filter((finding) => finding.severity === 'error').map((finding) => finding.rule_id));
  if (scenario.expect) {
    assert(errorRules.has(scenario.expect), `${scenario.name}：未触发 ${scenario.expect}`);
    console.log(`ok ${scenario.name} -> ${scenario.expect}`);
  } else {
    for (const rule of ['LINT-08', 'LINT-09', 'LINT-10']) {
      assert(!errorRules.has(rule), `${scenario.name}：不应触发 ${rule}`);
    }
    console.log(`ok ${scenario.name}`);
  }
}
