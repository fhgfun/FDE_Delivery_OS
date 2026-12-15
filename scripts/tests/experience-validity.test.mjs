// 经验有效期与失效检查契约测试：
//   1. approved 卡必须声明 review_by 与 expires_at；
//   2. expires_at 已过即失效：校验报错，且不再被推荐；
//   3. review_by 已过但未失效：只提示，仍可推荐且带 review_due；
//   4. 绑定方法包版本与当前不一致：提示且不推荐；
//   5. 仓库内真实卡片都声明了有效期，且当前仍有效。

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

import {
  hasVersionDrift,
  isCardExpired,
  isReviewDue,
  loadEngagementContext,
  loadMethodPackVersion,
  loadStageIds,
  recommendExperiences,
  validateCards,
} from '../experience.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const NOW = '2026-12-15T00:00:00Z';
const STAGES = ['stage.scenario-dev'];
const ENGAGEMENTS = [{ id: 'eng.source', is_demo: true, evidence: ['ev.run-1'] }];

function card(overrides = {}) {
  return {
    id: 'exp.validity-sample',
    title: '先冻结回归集再调优',
    demo: true,
    status: 'approved',
    scope: { industries: [], method_stages: ['stage.scenario-dev'], problem_tags: ['eval-discipline'] },
    problem: '调优时改题会让分数不可比。',
    practice: '先冻结题目与判定口径。',
    expected_result: '两次运行都保留，逐题差异可见。',
    limits: ['小样本只能发现明显回退'],
    source: { engagement: 'eng.source', method_pack_version: '0.3.0', evidence: ['ev.run-1'] },
    review: { verdict: 'approve', reviewed_by: 'owner', reviewed_at: '2026-12-15', note: 'ok' },
    validity: { review_by: '2027-06-30', expires_at: '2027-12-31', bound_versions: { method_pack: '0.3.0' } },
    ...overrides,
  };
}

const validate = (cards, extra = {}) =>
  validateCards(
    { schema_version: 'fde.experiences/v1', cards },
    { stageIds: STAGES, engagements: ENGAGEMENTS, now: NOW, methodPackVersion: '0.3.0', ...extra },
  );

const errorRules = (result) => result.findings.filter((item) => item.severity === 'error').map((item) => item.rule_id);
const warnRules = (result) => result.findings.filter((item) => item.severity === 'warning').map((item) => item.rule_id);

test('approved 卡缺少有效期声明时报错', () => {
  const result = validate([card({ validity: undefined })]);
  assert.ok(errorRules(result).includes('EXP-20'));
});

test('有效期日期非法或复核晚于失效时报错', () => {
  assert.ok(errorRules(validate([card({ validity: { review_by: 'not-a-date', expires_at: '2027-12-31' } })])).includes('EXP-20'));
  assert.ok(errorRules(validate([card({ validity: { review_by: '2028-01-01', expires_at: '2027-12-31' } })])).includes('EXP-20'));
});

test('已过期的经验报错，且不再被推荐', () => {
  const expired = card({ validity: { review_by: '2026-01-31', expires_at: '2026-06-30' } });
  assert.ok(errorRules(validate([expired])).includes('EXP-21'));

  const matched = recommendExperiences([expired], {
    engagementId: 'eng.other',
    stageId: 'stage.scenario-dev',
    tags: ['eval-discipline'],
    industries: [],
    now: NOW,
    methodPackVersion: '0.3.0',
  });
  assert.deepEqual(matched, [], '过期经验不得进入推荐');
});

test('到复核期限但未失效时只提示，仍可推荐并标记 review_due', () => {
  const due = card({ validity: { review_by: '2026-10-31', expires_at: '2027-12-31', bound_versions: { method_pack: '0.3.0' } } });
  const result = validate([due]);
  assert.ok(warnRules(result).includes('EXP-22'));
  assert.equal(result.ok, true, '到期复核应为提示而不是错误');

  const matched = recommendExperiences([due], {
    engagementId: 'eng.other',
    stageId: 'stage.scenario-dev',
    tags: ['eval-discipline'],
    industries: [],
    now: NOW,
    methodPackVersion: '0.3.0',
  });
  assert.equal(matched.length, 1);
  assert.equal(matched[0].validity.review_due, true);
  assert.ok(matched[0].why.join(' ').includes('复核'));
});

test('绑定方法包版本漂移时提示且不推荐', () => {
  const drift = card({ validity: { review_by: '2027-06-30', expires_at: '2027-12-31', bound_versions: { method_pack: '0.2.0' } } });
  const result = validate([drift]);
  assert.ok(warnRules(result).includes('EXP-23'));

  const matched = recommendExperiences([drift], {
    engagementId: 'eng.other',
    stageId: 'stage.scenario-dev',
    tags: ['eval-discipline'],
    industries: [],
    now: NOW,
    methodPackVersion: '0.3.0',
  });
  assert.deepEqual(matched, [], '版本漂移的经验需复核，不应直接推荐');
});

test('版本一致且未到期时正常推荐并带有效期信息', () => {
  const matched = recommendExperiences([card()], {
    engagementId: 'eng.other',
    stageId: 'stage.scenario-dev',
    tags: ['eval-discipline'],
    industries: [],
    now: NOW,
    methodPackVersion: '0.3.0',
  });
  assert.equal(matched.length, 1);
  assert.equal(matched[0].validity.review_due, false);
  assert.equal(matched[0].validity.expires_at, '2027-12-31');
  assert.equal(matched[0].validity.bound_versions.method_pack, '0.3.0');
});

test('辅助判断函数在边界上行为一致', () => {
  assert.equal(isCardExpired(card(), new Date(NOW)), false);
  assert.equal(isCardExpired(card({ validity: { expires_at: '2026-12-14' } }), new Date(NOW)), true);
  assert.equal(isCardExpired(card({ validity: undefined }), new Date(NOW)), false, '未声明视为不按日期失效');

  assert.equal(isReviewDue(card({ validity: { review_by: '2026-12-15' } }), new Date(NOW)), false, '当天不算逾期');
  assert.equal(isReviewDue(card({ validity: { review_by: '2026-12-14' } }), new Date(NOW)), true);

  assert.equal(hasVersionDrift(card(), '0.3.0'), false);
  assert.equal(hasVersionDrift(card(), '0.4.0'), true);
  assert.equal(hasVersionDrift(card({ validity: undefined }), '0.4.0'), false, '未声明绑定版本不做漂移判断');
});

test('仓库内真实卡片都声明有效期，且当前有效', async () => {
  const doc = YAML.parse(await readFile(join(ROOT, 'data', 'experiences', 'cards.yaml'), 'utf8'));
  const stageIds = await loadStageIds(ROOT);
  const engagements = await loadEngagementContext(ROOT);
  const methodPackVersion = await loadMethodPackVersion(ROOT);

  assert.ok(methodPackVersion, '应能读到当前方法包版本');

  for (const item of doc.cards) {
    if (item.status !== 'approved') continue;
    assert.ok(item.validity, `approved 卡必须声明有效期：${item.id}`);
    assert.ok(item.validity.review_by, `缺少 review_by：${item.id}`);
    assert.ok(item.validity.expires_at, `缺少 expires_at：${item.id}`);
  }

  const result = validateCards(doc, {
    stageIds,
    engagements,
    now: NOW,
    methodPackVersion,
  });
  assert.deepEqual(errorRules(result), [], `真实经验库不应有校验错误：${JSON.stringify(result.findings)}`);
  assert.ok(!warnRules(result).includes('EXP-21'), '真实经验库不应有已过期卡片');
});
