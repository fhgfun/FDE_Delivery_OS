// 经验闭环契约测试（公开版）：
//   1. 只有 approved 且人工审核通过的经验卡可被推荐；
//   2. 公开版只允许引用 is_demo=true 的虚构项目；
//   3. 推荐只输出卡片与证据 id，不泄露客户、负责人或结论原文；
//   4. 推荐不修改项目文件，也不能让关卡自动通过；
//   5. 采纳/驳回必须留痕，历史不可覆盖。

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

import {
  loadEngagementContext,
  loadExperienceSet,
  loadStageIds,
  recommendExperiences,
  recordDecision,
  validateCards,
} from '../experience.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const STAGES = ['stage.diagnosis', 'stage.scenario-dev', 'stage.field-validation'];

const ENGAGEMENTS = [
  {
    id: 'eng.demo-source',
    slug: 'demo-source',
    is_demo: true,
    client: '虚构客户集团',
    owner: 'demo.owner',
    claims: ['虚构客户首年节省人工 86 万元'],
    evidence: ['ev.demo-run-1', 'ev.demo-run-2'],
  },
  { id: 'eng.real-target', slug: 'real-target', is_demo: false, client: '真实客户', owner: 'real.owner', claims: [], evidence: [] },
];

function card(overrides = {}) {
  return {
    id: 'exp.demo-freeze-eval',
    demo: true,
    title: '先冻结回归集再调优',
    status: 'approved',
    scope: {
      industries: [],
      method_stages: ['stage.scenario-dev'],
      problem_tags: ['eval-discipline'],
    },
    problem: '调优时顺手改题会让分数不可比。',
    practice: '固定题目与判定口径，每次运行追加独立记录。',
    expected_result: '虚构演示中两次运行都保留，逐题差异可见。',
    limits: ['合成示例，不代表真实结果', '小样本只能发现明显回退'],
    source: {
      engagement: 'eng.demo-source',
      method_pack_version: '0.3.0',
      evidence: ['ev.demo-run-1', 'ev.demo-run-2'],
    },
    review: { verdict: 'approve', reviewed_by: 'demo.reviewer', reviewed_at: '2026-12-14', note: '合成示例' },
    validity: { review_by: '2027-06-30', expires_at: '2028-06-30', bound_versions: { method_pack: '0.3.0' } },
    ...overrides,
  };
}

function set(cards) {
  return { schema_version: 'fde.experiences/v1', cards };
}

function validate(doc) {
  return validateCards(doc, { stageIds: STAGES, engagements: ENGAGEMENTS });
}

const errorRules = (result) =>
  result.findings.filter((item) => item.severity === 'error').map((item) => item.rule_id);

test('只有 approved 经验卡会被推荐', () => {
  const cards = [
    card(),
    card({ id: 'exp.demo-draft', status: 'draft', review: { verdict: 'unreviewed', reviewed_by: null, reviewed_at: null } }),
    card({ id: 'exp.demo-rejected', status: 'rejected', review: { verdict: 'reject', reviewed_by: 'demo.reviewer', reviewed_at: '2026-12-14' } }),
    card({ id: 'exp.demo-deprecated', status: 'deprecated' }),
  ];
  const result = recommendExperiences(cards, {
    engagementId: 'eng.real-target',
    stageId: 'stage.scenario-dev',
    tags: ['eval-discipline'],
    industries: [],
  });
  assert.deepEqual(result.map((item) => item.id), ['exp.demo-freeze-eval']);
});

test('来源项目自身不推荐自己的经验', () => {
  const result = recommendExperiences([card()], {
    engagementId: 'eng.demo-source',
    stageId: 'stage.scenario-dev',
    tags: ['eval-discipline'],
    industries: [],
  });
  assert.deepEqual(result, []);
});

test('阶段或标签不匹配时不推荐，匹配时给出可解释原因', () => {
  const cards = [card()];
  assert.deepEqual(
    recommendExperiences(cards, { engagementId: 'eng.real-target', stageId: 'stage.diagnosis', tags: ['eval-discipline'], industries: [] }),
    [],
  );
  assert.deepEqual(
    recommendExperiences(cards, { engagementId: 'eng.real-target', stageId: 'stage.scenario-dev', tags: ['billing'], industries: [] }),
    [],
  );
  const matched = recommendExperiences(cards, {
    engagementId: 'eng.real-target',
    stageId: 'stage.scenario-dev',
    tags: ['eval-discipline'],
    industries: [],
  });
  assert.equal(matched.length, 1);
  assert.ok(matched[0].why.join(' ').includes('stage.scenario-dev'));
  assert.ok(matched[0].why.join(' ').includes('eval-discipline'));
  assert.equal(matched[0].gate_effect, 'none');
  assert.deepEqual(matched[0].source.evidence, ['ev.demo-run-1', 'ev.demo-run-2']);
});

test('来源项目或证据不存在时报错', () => {
  assert.ok(
    errorRules(validate(set([card({ source: { engagement: 'eng.ghost', method_pack_version: '0.3.0', evidence: ['ev.demo-run-1'] } })]))).includes('EXP-04'),
  );
  assert.ok(
    errorRules(validate(set([card({ source: { engagement: 'eng.demo-source', method_pack_version: '0.3.0', evidence: ['ev.missing'] } })]))).includes('EXP-05'),
  );
  assert.ok(
    errorRules(validate(set([card({ source: { engagement: 'eng.demo-source', method_pack_version: '0.3.0', evidence: [] } })]))).includes('EXP-05'),
  );
});

test('公开版要求示例卡声明 demo 且来源项目必须虚构', () => {
  assert.ok(errorRules(validate(set([card({ demo: undefined })]))).includes('EXP-25'));

  const realSource = card({
    source: { engagement: 'eng.real-target', method_pack_version: '0.3.0', evidence: [] },
  });
  const rules = errorRules(validate(set([realSource])));
  assert.ok(rules.includes('EXP-26'), '引用非虚构项目必须报错');
});

test('经验卡不得携带绝对路径、私有标记或超长正文', () => {
  // 动态拼接，避免公开仓库出现真实绝对路径字面量。
  const windowsPath = ['C', ':', String.fromCharCode(92), 'Users', String.fromCharCode(92), 'someone', String.fromCharCode(92), 'project'].join('');
  assert.ok(errorRules(validate(set([card({ problem: `材料在 ${windowsPath} 下` })]))).includes('EXP-09'));
  assert.ok(errorRules(validate(set([card({ practice: 'private_canary 内容' })]))).includes('EXP-09'));
  assert.ok(errorRules(validate(set([card({ practice: '长'.repeat(500) })]))).includes('EXP-08'));
});

test('approved 必须有审核信息，且不得携带关卡字段', () => {
  assert.ok(
    errorRules(validate(set([card({ review: { verdict: 'approve', reviewed_by: null, reviewed_at: null } })]))).includes('EXP-06'),
  );
  assert.ok(
    errorRules(validate(set([card({ review: { verdict: 'reject', reviewed_by: 'demo.reviewer', reviewed_at: '2026-12-14' } })]))).includes('EXP-06'),
  );
  assert.ok(errorRules(validate(set([card({ stages: [{ id: 'stage.pain', status: 'passed' }] })]))).includes('EXP-10'));
  assert.ok(errorRules(validate(set([card({ auto_pass_gates: true })]))).includes('EXP-10'));

  const draftOk = validate(set([card({ status: 'draft', review: { verdict: 'unreviewed', reviewed_by: null, reviewed_at: null } })]));
  assert.deepEqual(errorRules(draftOk), []);
});

test('推荐输出不泄露客户、负责人或结论原文', () => {
  const output = JSON.stringify(
    recommendExperiences([card()], {
      engagementId: 'eng.real-target',
      stageId: 'stage.scenario-dev',
      tags: ['eval-discipline'],
      industries: [],
    }),
  );
  assert.ok(!output.includes('虚构客户集团'));
  assert.ok(!output.includes('demo.owner'));
  assert.ok(!output.includes('86 万元'));
});

test('推荐不得修改项目文件，也不得让关卡自动通过', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fde-exp-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const engagementPath = join(root, 'engagement.yaml');
  await writeFile(
    engagementPath,
    YAML.stringify({
      engagement: { id: 'eng.real-target' },
      stages: [{ id: 'stage.scenario-dev', status: 'in-progress', gates: [{ gate_id: 'gate.scenario-dev.e2e', status: 'pending', evidence: [] }] }],
    }),
    'utf8',
  );
  const before = createHash('sha256').update(await readFile(engagementPath)).digest('hex');

  recommendExperiences([card()], {
    engagementId: 'eng.real-target',
    stageId: 'stage.scenario-dev',
    tags: ['eval-discipline'],
    industries: [],
  });

  const after = createHash('sha256').update(await readFile(engagementPath)).digest('hex');
  assert.equal(after, before, '推荐过程不得写入 engagement 文件');
  const record = YAML.parse(await readFile(engagementPath, 'utf8'));
  assert.equal(record.stages[0].gates[0].status, 'pending');
});

test('采纳与驳回必须留痕，历史追加不可覆盖', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fde-exp-decisions-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const ledgerPath = join(root, 'decisions.yaml');
  await writeFile(ledgerPath, YAML.stringify({ schema_version: 'fde.experience-decisions/v1', decisions: [] }), 'utf8');

  await assert.rejects(
    recordDecision(ledgerPath, { card_id: 'exp.demo-freeze-eval', engagement: 'eng.real-target', decision: 'adopt', reason: '  ' }, { cards: [card()] }),
    /理由/,
  );
  await assert.rejects(
    recordDecision(
      ledgerPath,
      { card_id: 'exp.demo-draft', engagement: 'eng.real-target', decision: 'adopt', reason: '尝试' },
      { cards: [card({ id: 'exp.demo-draft', status: 'draft', review: { verdict: 'unreviewed' } })] },
    ),
    /审核/,
  );

  await recordDecision(ledgerPath, { card_id: 'exp.demo-freeze-eval', engagement: 'eng.real-target', decision: 'adopt', reason: '同类评测问题' }, { cards: [card()] });
  await recordDecision(ledgerPath, { card_id: 'exp.demo-freeze-eval', engagement: 'eng.real-target', decision: 'reject', reason: '复测后判定不适用' }, { cards: [card()] });

  const ledger = YAML.parse(await readFile(ledgerPath, 'utf8'));
  assert.equal(ledger.decisions.length, 2, '决策必须追加，不能覆盖历史');
  assert.equal(ledger.decisions[0].decision, 'adopt');
  assert.equal(ledger.decisions[1].decision, 'reject');
  for (const entry of ledger.decisions) {
    assert.ok(entry.at, '决策必须记录时间');
    assert.ok(entry.by, '决策必须记录决策人');
  }
});

test('仓库内示例卡通过校验，未审核卡不会出现在任何推荐里', async () => {
  const experienceSet = await loadExperienceSet(ROOT);
  const engagements = await loadEngagementContext(ROOT);
  const stageIds = await loadStageIds(ROOT);

  const result = validateCards(experienceSet, { stageIds, engagements });
  assert.deepEqual(
    result.findings.filter((item) => item.severity === 'error'),
    [],
    `示例卡不应有校验错误：${JSON.stringify(result.findings)}`,
  );
  assert.ok(experienceSet.cards.length > 0, '仓库应包含示例经验卡');
  for (const item of experienceSet.cards) {
    assert.equal(item.demo, true, `示例卡必须声明 demo：${item.id}`);
  }
  for (const item of engagements) {
    if (item.is_demo) continue;
    for (const entry of experienceSet.cards) {
      assert.notEqual(entry.source?.engagement, item.id, '示例卡不得引用非虚构项目');
    }
  }

  const approvedIds = new Set(
    experienceSet.cards.filter((item) => item.status === 'approved').map((item) => item.id),
  );
  const tags = [...new Set(experienceSet.cards.flatMap((item) => item.scope?.problem_tags ?? []))];
  const matched = stageIds.flatMap((stageId) =>
    recommendExperiences(experienceSet.cards, {
      engagementId: 'eng.synthetic-check',
      stageId,
      tags,
      industries: [],
    }),
  );
  for (const item of matched) {
    assert.ok(approvedIds.has(item.id), `未审核经验被推荐：${item.id}`);
    assert.equal(item.gate_effect, 'none');
  }
  assert.ok(!JSON.stringify(matched).includes('Fang Honggang'), '推荐结果不得包含个人姓名');
});
