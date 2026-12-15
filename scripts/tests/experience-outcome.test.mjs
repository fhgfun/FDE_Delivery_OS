// 采纳后效果回填契约测试：
//   1. 只有已审核且已采纳的经验才能回填；
//   2. verdict 受控、理由必填、时间与回填人必填；
//   3. 回填只追加，不覆盖历史；
//   4. 判定有效应带证据；超期未回填给出提示；
//   5. 回填不改经验卡、方法包或关卡状态。

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import YAML from 'yaml';

import { loadOutcomes, recordOutcome, validateOutcomes, OUTCOME_DUE_DAYS } from '../experience-outcome.mjs';

const ENGAGEMENTS = [
  { id: 'eng.target', evidence: ['ev.run-1', 'ev.run-2'] },
];

function card(overrides = {}) {
  return {
    id: 'exp.sample',
    status: 'approved',
    review: { verdict: 'approve', reviewed_by: 'owner', reviewed_at: '2026-12-01' },
    ...overrides,
  };
}

const DECISIONS = [
  { card_id: 'exp.sample', engagement: 'eng.target', decision: 'adopt', reason: '同类问题', at: '2026-12-01T00:00:00Z', by: 'owner' },
];

function outcome(overrides = {}) {
  return {
    card_id: 'exp.sample',
    engagement: 'eng.target',
    verdict: 'effective',
    reason: '复测后同类问题未再出现',
    evidence: ['ev.run-1'],
    recorded_at: '2026-12-10T00:00:00Z',
    by: 'owner',
    ...overrides,
  };
}

const errorRules = (result) => result.findings.filter((item) => item.severity === 'error').map((item) => item.rule_id);
const warnRules = (result) => result.findings.filter((item) => item.severity === 'warning').map((item) => item.rule_id);

test('未采纳的经验不能回填效果', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fde-outcome-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'outcomes.yaml');

  await assert.rejects(
    recordOutcome(path, outcome(), { cards: [card()], decisions: [] }),
    /采纳/,
  );
});

test('未审核的经验不能回填效果', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fde-outcome-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'outcomes.yaml');

  await assert.rejects(
    recordOutcome(path, outcome(), { cards: [card({ status: 'draft', review: { verdict: 'unreviewed' } })], decisions: DECISIONS }),
    /审核/,
  );
});

test('verdict 与理由受校验', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fde-outcome-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'outcomes.yaml');

  await assert.rejects(
    recordOutcome(path, outcome({ verdict: 'great' }), { cards: [card()], decisions: DECISIONS }),
    /verdict/,
  );
  await assert.rejects(
    recordOutcome(path, outcome({ reason: '   ' }), { cards: [card()], decisions: DECISIONS }),
    /理由/,
  );
});

test('判定无效必须写明失效条件，维度受控', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fde-outcome-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'outcomes.yaml');

  await assert.rejects(
    recordOutcome(path, outcome({ verdict: 'ineffective' }), { cards: [card()], decisions: DECISIONS }),
    /失效条件/,
  );
  await assert.rejects(
    recordOutcome(
      path,
      outcome({ verdict: 'ineffective', failure_conditions: [{ dimension: 'vibes', detail: '感觉不行' }] }),
      { cards: [card()], decisions: DECISIONS },
    ),
    /未知失效维度/,
  );
  await assert.rejects(
    recordOutcome(
      path,
      outcome({ verdict: 'ineffective', failure_conditions: [{ dimension: 'model_change', detail: '  ' }] }),
      { cards: [card()], decisions: DECISIONS },
    ),
    /失效条件/,
  );

  await recordOutcome(
    path,
    outcome({ verdict: 'ineffective', failure_conditions: [{ dimension: 'corpus_scale', detail: '语料规模翻十倍' }] }),
    { cards: [card()], decisions: DECISIONS },
  );
  const doc = YAML.parse(await readFile(path, 'utf8'));
  assert.deepEqual(doc.outcomes[0].failure_conditions, [{ dimension: 'corpus_scale', detail: '语料规模翻十倍' }]);
});

test('无效记录缺失效条件或维度非法时校验报错', () => {
  const missing = validateOutcomes(
    { schema_version: 'fde.experience-outcomes/v1', outcomes: [outcome({ verdict: 'ineffective' })] },
    { cards: [card()], decisions: DECISIONS, engagements: ENGAGEMENTS },
  );
  assert.ok(errorRules(missing).includes('EXP-27'));

  const badDimension = validateOutcomes(
    {
      schema_version: 'fde.experience-outcomes/v1',
      outcomes: [outcome({ verdict: 'ineffective', failure_conditions: [{ dimension: 'nope', detail: '原因' }] })],
    },
    { cards: [card()], decisions: DECISIONS, engagements: ENGAGEMENTS },
  );
  assert.ok(errorRules(badDimension).includes('EXP-28'));

  const noDetail = validateOutcomes(
    {
      schema_version: 'fde.experience-outcomes/v1',
      outcomes: [outcome({ verdict: 'ineffective', failure_conditions: [{ dimension: 'other', detail: '' }] })],
    },
    { cards: [card()], decisions: DECISIONS, engagements: ENGAGEMENTS },
  );
  assert.ok(errorRules(noDetail).includes('EXP-29'));
});

test('回填只追加，历史保留不同结论', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fde-outcome-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'outcomes.yaml');

  await recordOutcome(path, outcome(), { cards: [card()], decisions: DECISIONS });
  await recordOutcome(
    path,
    outcome({
      verdict: 'ineffective',
      reason: '三个月后同类问题再次出现',
      evidence: ['ev.run-2'],
      failure_conditions: [{ dimension: 'model_change', detail: '嵌入模型换代后失效' }],
      recorded_at: '2026-12-20T00:00:00Z',
    }),
    { cards: [card()], decisions: DECISIONS },
  );

  const doc = YAML.parse(await readFile(path, 'utf8'));
  assert.equal(doc.outcomes.length, 2, '回填必须追加，不能覆盖历史');
  assert.deepEqual(doc.outcomes.map((item) => item.verdict), ['effective', 'ineffective']);
  for (const item of doc.outcomes) {
    assert.ok(item.recorded_at, '必须记录时间');
    assert.ok(item.by, '必须记录回填人');
  }
});

test('无采纳记录的回填被判定为错误', () => {
  const result = validateOutcomes(
    { schema_version: 'fde.experience-outcomes/v1', outcomes: [outcome()] },
    { cards: [card()], decisions: [], engagements: ENGAGEMENTS },
  );
  assert.ok(errorRules(result).includes('EXP-14'));
});

test('判定有效但无证据只提示，不算错误', () => {
  const result = validateOutcomes(
    { schema_version: 'fde.experience-outcomes/v1', outcomes: [outcome({ evidence: [] })] },
    { cards: [card()], decisions: DECISIONS, engagements: ENGAGEMENTS },
  );
  assert.ok(warnRules(result).includes('EXP-17'));
  assert.equal(result.ok, true, '缺证据应为提示，不应阻断');
});

test('引用不存在的证据是错误', () => {
  const result = validateOutcomes(
    { schema_version: 'fde.experience-outcomes/v1', outcomes: [outcome({ evidence: ['ev.ghost'] })] },
    { cards: [card()], decisions: DECISIONS, engagements: ENGAGEMENTS },
  );
  assert.ok(errorRules(result).includes('EXP-17'));
});

test('未审核经验的回填被判定为错误', () => {
  const result = validateOutcomes(
    { schema_version: 'fde.experience-outcomes/v1', outcomes: [outcome()] },
    {
      cards: [card({ status: 'draft', review: { verdict: 'unreviewed' } })],
      decisions: DECISIONS,
      engagements: ENGAGEMENTS,
    },
  );
  assert.ok(errorRules(result).includes('EXP-13'));
});

test('采纳超期仍未回填给出提示', () => {
  const old = new Date(Date.now() - (OUTCOME_DUE_DAYS + 5) * 86_400_000).toISOString();
  const result = validateOutcomes(
    { schema_version: 'fde.experience-outcomes/v1', outcomes: [] },
    {
      cards: [card()],
      decisions: [{ card_id: 'exp.sample', engagement: 'eng.target', decision: 'adopt', reason: '同类问题', at: old, by: 'owner' }],
      engagements: ENGAGEMENTS,
    },
  );
  assert.ok(warnRules(result).includes('EXP-19'));
  assert.equal(result.ok, true, '超期未回填应为提示');
});

test('已回填的采纳不再提示超期，读取空文件返回空集合', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fde-outcome-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const empty = await loadOutcomes(root);
  assert.deepEqual(empty.outcomes, []);

  const old = new Date(Date.now() - (OUTCOME_DUE_DAYS + 5) * 86_400_000).toISOString();
  const result = validateOutcomes(
    { schema_version: 'fde.experience-outcomes/v1', outcomes: [outcome({ recorded_at: new Date().toISOString() })] },
    {
      cards: [card()],
      decisions: [{ card_id: 'exp.sample', engagement: 'eng.target', decision: 'adopt', reason: '同类问题', at: old, by: 'owner' }],
      engagements: ENGAGEMENTS,
    },
  );
  assert.ok(!warnRules(result).includes('EXP-19'));
});

test('回填不修改经验卡文件', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fde-outcome-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cardsPath = join(root, 'cards.yaml');
  const original = YAML.stringify({ schema_version: 'fde.experiences/v1', cards: [card()] });
  await writeFile(cardsPath, original, 'utf8');

  await recordOutcome(join(root, 'outcomes.yaml'), outcome(), { cards: [card()], decisions: DECISIONS });

  assert.equal(await readFile(cardsPath, 'utf8'), original, '回填不得写入经验卡文件');
});
