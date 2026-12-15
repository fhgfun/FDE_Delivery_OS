// 回填结果影响推荐排序的契约测试：
//   1. 有历史回填的经验按平滑有效比例排序，样本量作为次级依据；
//   2. 同一项目已判定无效的经验始终排最后，并给出原因；
//   3. 无回填时保持稳定顺序，不虚构证据；
//   4. inconclusive 不计入分母；
//   5. 多次无效且从未有效时提示复核。

import test from 'node:test';
import assert from 'node:assert/strict';

import { recommendExperiences, summarizeOutcomes } from '../experience.mjs';
import { validateOutcomes } from '../experience-outcome.mjs';

const NOW = '2026-12-15T00:00:00Z';

function card(id) {
  return {
    id,
    title: `标题 ${id}`,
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

function outcome(cardId, verdict, engagement = 'eng.other') {
  return {
    card_id: cardId,
    engagement,
    verdict,
    reason: '测试理由',
    failure_conditions:
      verdict === 'ineffective' ? [{ dimension: 'model_change', detail: '模型换代后失效' }] : [],
    recorded_at: '2026-12-10T00:00:00Z',
    by: 'owner',
  };
}

const recommend = (cards, outcomes) =>
  recommendExperiences(cards, {
    engagementId: 'eng.target',
    stageId: 'stage.scenario-dev',
    tags: ['eval-discipline'],
    industries: [],
    now: NOW,
    methodPackVersion: '0.3.0',
    outcomes,
  });

const ids = (matched) => matched.map((item) => item.id);

test('无回填时保持稳定顺序，排序分中性', () => {
  const matched = recommend([card('exp.c'), card('exp.a'), card('exp.b')], []);
  assert.deepEqual(ids(matched), ['exp.a', 'exp.b', 'exp.c']);
  for (const item of matched) {
    assert.equal(item.outcome.decided, 0);
    assert.equal(item.outcome.score, 0.5);
    assert.equal(item.outcome.confidence, 'low');
  }
});

test('有效次数多的经验排在前面', () => {
  const cards = [card('exp.a'), card('exp.b'), card('exp.c')];
  const outcomes = [
    outcome('exp.a', 'effective'),
    outcome('exp.b', 'effective'),
    outcome('exp.b', 'effective'),
  ];
  const matched = recommend(cards, outcomes);
  assert.deepEqual(ids(matched).slice(0, 2), ['exp.b', 'exp.a'], '两次有效应高于一次有效');
  assert.equal(matched[0].outcome.score, 0.75);
  assert.equal(matched[1].outcome.score, 0.667);
});

test('无效记录会把经验排到未验证经验之后', () => {
  const matched = recommend([card('exp.a'), card('exp.b')], [outcome('exp.a', 'ineffective')]);
  assert.deepEqual(ids(matched), ['exp.b', 'exp.a']);
  assert.equal(matched[1].outcome.score, 0.333);
});

test('本项目已判定无效的经验始终排最后并说明原因', () => {
  const cards = [card('exp.a'), card('exp.b')];
  const outcomes = [
    // exp.b 在其他项目有效，但在本项目无效 → 仍应排最后
    outcome('exp.b', 'effective', 'eng.elsewhere'),
    outcome('exp.b', 'ineffective', 'eng.target'),
  ];
  const matched = recommend(cards, outcomes);
  assert.deepEqual(ids(matched), ['exp.a', 'exp.b']);
  assert.equal(matched[1].outcome.previously_ineffective_here, true);
  assert.ok(matched[1].why.join(' ').includes('本项目曾判定无效'));
});

test('无法判定不计入分母，但会单独计数并出现在原因里', () => {
  const matched = recommend(
    [card('exp.a')],
    [outcome('exp.a', 'inconclusive'), outcome('exp.a', 'inconclusive')],
  );
  assert.equal(matched[0].outcome.decided, 0);
  assert.equal(matched[0].outcome.inconclusive, 2);
  assert.equal(matched[0].outcome.score, 0.5);
  assert.ok(matched[0].why.join(' ').includes('2 次无法判定'));
});

test('证据强度随结论数量提升，样本少时保持 low', () => {
  assert.equal(summarizeOutcomes('exp.a', []).confidence, 'low');
  assert.equal(summarizeOutcomes('exp.a', [outcome('exp.a', 'effective')]).confidence, 'low');
  assert.equal(
    summarizeOutcomes('exp.a', [outcome('exp.a', 'effective'), outcome('exp.a', 'ineffective')]).confidence,
    'medium',
  );
  assert.equal(
    summarizeOutcomes('exp.a', [
      outcome('exp.a', 'effective'),
      outcome('exp.a', 'effective'),
      outcome('exp.a', 'ineffective'),
      outcome('exp.a', 'effective'),
    ]).confidence,
    'high',
  );
});

test('汇总只看本卡片的记录，不混入其他经验', () => {
  const summary = summarizeOutcomes('exp.a', [
    outcome('exp.a', 'effective'),
    outcome('exp.b', 'ineffective'),
    outcome('exp.b', 'ineffective'),
  ]);
  assert.equal(summary.effective, 1);
  assert.equal(summary.ineffective, 0);
});

test('多次无效且从未有效时提示复核', () => {
  const cards = [card('exp.a')];
  const decisions = [
    { card_id: 'exp.a', engagement: 'eng.one', decision: 'adopt', reason: '试用', at: '2026-12-01T00:00:00Z', by: 'owner' },
    { card_id: 'exp.a', engagement: 'eng.two', decision: 'adopt', reason: '试用', at: '2026-12-01T00:00:00Z', by: 'owner' },
  ];
  const result = validateOutcomes(
    {
      schema_version: 'fde.experience-outcomes/v1',
      outcomes: [outcome('exp.a', 'ineffective', 'eng.one'), outcome('exp.a', 'ineffective', 'eng.two')],
    },
    { cards, decisions, engagements: [{ id: 'eng.one', evidence: [] }, { id: 'eng.two', evidence: [] }] },
  );
  const warnings = result.findings.filter((item) => item.severity === 'warning').map((item) => item.rule_id);
  assert.ok(warnings.includes('EXP-24'));
});

test('仅一次无效不触发复核提示', () => {
  const cards = [card('exp.a')];
  const decisions = [
    { card_id: 'exp.a', engagement: 'eng.one', decision: 'adopt', reason: '试用', at: '2026-12-01T00:00:00Z', by: 'owner' },
  ];
  const result = validateOutcomes(
    { schema_version: 'fde.experience-outcomes/v1', outcomes: [outcome('exp.a', 'ineffective', 'eng.one')] },
    { cards, decisions, engagements: [{ id: 'eng.one', evidence: [] }] },
  );
  const warnings = result.findings.filter((item) => item.severity === 'warning').map((item) => item.rule_id);
  assert.ok(!warnings.includes('EXP-24'));
});
