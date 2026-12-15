// 跨项目失效条件契约测试：
//   1. 无效结论必须归因到受控维度，跨项目按维度 + 说明聚合；
//   2. 目标项目声明的情境标签命中已知失效维度时，经验降到最后并说明原因；
//   3. 未命中或不传标签时不影响原有排序；
//   4. 只做显式匹配，不根据行业、阶段等信息自动推断失效。

import test from 'node:test';
import assert from 'node:assert/strict';

import { recommendExperiences, summarizeOutcomes } from '../experience.mjs';

const NOW = '2026-12-15T00:00:00Z';

function card(id) {
  return {
    id,
    title: `标题 ${id}`,
    demo: true,
    status: 'approved',
    scope: { industries: [], method_stages: ['stage.scenario-dev'], problem_tags: ['eval-discipline'] },
    problem: '问题描述',
    practice: '做法描述',
    expected_result: '预期结果',
    limits: ['边界一'],
    source: { engagement: 'eng.source', method_pack_version: '0.3.0', evidence: ['ev.run-1'] },
    review: { verdict: 'approve', reviewed_by: 'owner', reviewed_at: '2026-12-15' },
    validity: { review_by: '2027-06-30', expires_at: '2027-12-31', bound_versions: { method_pack: '0.3.0' } },
  };
}

function outcome(cardId, verdict, engagement, conditions = []) {
  return {
    card_id: cardId,
    engagement,
    verdict,
    reason: '测试理由',
    failure_conditions: conditions,
    recorded_at: '2026-12-10T00:00:00Z',
    by: 'owner',
  };
}

const MODEL = [{ dimension: 'model_change', detail: '嵌入模型换代' }];

test('同一失效维度在多个项目出现时合并计数', () => {
  const summary = summarizeOutcomes('exp.a', [
    outcome('exp.a', 'ineffective', 'eng.one', MODEL),
    outcome('exp.a', 'ineffective', 'eng.two', MODEL),
    outcome('exp.a', 'effective', 'eng.three'),
  ]);
  assert.equal(summary.ineffective, 2);
  assert.equal(summary.failure_conditions.length, 1);
  assert.equal(summary.failure_conditions[0].dimension, 'model_change');
  assert.equal(summary.failure_conditions[0].count, 2);
  assert.deepEqual(summary.failure_conditions[0].engagements.sort(), ['eng.one', 'eng.two']);
  assert.deepEqual(summary.dimensions, ['model_change']);
});

test('不同说明各自列出，维度去重', () => {
  const summary = summarizeOutcomes('exp.a', [
    outcome('exp.a', 'ineffective', 'eng.one', [{ dimension: 'corpus_scale', detail: '语料扩大十倍' }]),
    outcome('exp.a', 'ineffective', 'eng.two', [{ dimension: 'corpus_scale', detail: '单篇超长' }]),
  ]);
  assert.equal(summary.failure_conditions.length, 2);
  assert.deepEqual(summary.dimensions, ['corpus_scale']);
});

test('有效结论不产生失效条件', () => {
  const summary = summarizeOutcomes('exp.a', [
    outcome('exp.a', 'effective', 'eng.one'),
    outcome('exp.a', 'inconclusive', 'eng.two', MODEL),
  ]);
  assert.deepEqual(summary.failure_conditions, []);
  assert.deepEqual(summary.dimensions, []);
});

test('情境标签命中失效维度时降到最后并说明原因', () => {
  const cards = [card('exp.a'), card('exp.b')];
  const outcomes = [
    // exp.b 两次有效，通常应排第一
    outcome('exp.b', 'effective', 'eng.one'),
    outcome('exp.b', 'effective', 'eng.two'),
    outcome('exp.b', 'ineffective', 'eng.three', MODEL),
  ];

  const withoutTraits = recommendExperiences(cards, {
    engagementId: 'eng.target',
    stageId: 'stage.scenario-dev',
    tags: ['eval-discipline'],
    industries: [],
    now: NOW,
    methodPackVersion: '0.3.0',
    outcomes,
  });
  assert.deepEqual(withoutTraits.map((item) => item.id), ['exp.b', 'exp.a'], '未声明情境时应按回填分排序');

  const withTraits = recommendExperiences(cards, {
    engagementId: 'eng.target',
    stageId: 'stage.scenario-dev',
    tags: ['eval-discipline'],
    industries: [],
    now: NOW,
    methodPackVersion: '0.3.0',
    outcomes,
    traits: ['model_change'],
  });
  assert.deepEqual(withTraits.map((item) => item.id), ['exp.a', 'exp.b'], '命中失效条件应降到最后');
  assert.equal(withTraits[1].condition_match, true);
  assert.equal(withTraits[0].condition_match, false);
  assert.ok(withTraits[1].why.join(' ').includes('已知失效条件命中'));
  assert.ok(withTraits[1].why.join(' ').includes('model_change'));
});

test('标签未命中时不影响排序', () => {
  const cards = [card('exp.a'), card('exp.b')];
  const outcomes = [
    outcome('exp.b', 'effective', 'eng.one'),
    outcome('exp.b', 'effective', 'eng.two'),
    outcome('exp.b', 'ineffective', 'eng.three', MODEL),
  ];
  const matched = recommendExperiences(cards, {
    engagementId: 'eng.target',
    stageId: 'stage.scenario-dev',
    tags: ['eval-discipline'],
    industries: [],
    now: NOW,
    methodPackVersion: '0.3.0',
    outcomes,
    traits: ['latency_budget'],
  });
  assert.deepEqual(matched.map((item) => item.id), ['exp.b', 'exp.a']);
  assert.equal(matched[0].condition_match, false);
});

test('推荐输出携带已知失效条件，便于人工判断', () => {
  const matched = recommendExperiences([card('exp.a')], {
    engagementId: 'eng.target',
    stageId: 'stage.scenario-dev',
    tags: ['eval-discipline'],
    industries: [],
    now: NOW,
    methodPackVersion: '0.3.0',
    outcomes: [outcome('exp.a', 'ineffective', 'eng.one', MODEL)],
    traits: [],
  });
  assert.equal(matched[0].outcome.failure_conditions.length, 1);
  assert.equal(matched[0].outcome.failure_conditions[0].detail, '嵌入模型换代');
  assert.equal(matched[0].condition_match, false, '未声明情境时不应自动推断为命中');
});
