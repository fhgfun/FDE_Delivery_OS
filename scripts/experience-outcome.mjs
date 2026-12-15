// 经验采纳后效果回填（本地私有版）
//   data/experiences/outcomes.yaml  记录“采纳后到底有没有用”
//
// 设计意图：采纳不等于有效。经验库要能自我修正，就必须在项目推进后回填效果，
// 并允许把“无效”如实记下来，而不是只在库里堆积看起来正确的建议。
//
// 硬约束：
//   1. 只有已审核通过、且在该项目中确实采纳过的经验才能回填效果；
//   2. verdict 只能是 effective / ineffective / inconclusive，理由必填；
//   3. 回填只追加，不覆盖历史，便于看到同一经验在不同项目上的分歧结果；
//   4. 回填不修改经验卡、方法包或关卡状态。

import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import YAML from 'yaml';

import { FAILURE_DIMENSIONS } from './experience.mjs';

export const OUTCOME_SCHEMA = 'fde.experience-outcomes/v1';
export const OUTCOME_VERDICTS = new Set(['effective', 'ineffective', 'inconclusive']);

/** 已采纳超过多少天仍无回填即提示 */
export const OUTCOME_DUE_DAYS = 30;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim().length > 0;
const textArray = (value) => (Array.isArray(value) ? value.filter(isText) : []);
const finding = (rule_id, path, message, severity = 'error') => ({ rule_id, path, message, severity });

const pairKey = (cardId, engagement) => `${cardId}@@${engagement}`;

/** 读取回填记录；文件不存在时返回空集合。 */
export async function loadOutcomes(root = process.cwd()) {
  const path = resolve(root, 'data', 'experiences', 'outcomes.yaml');
  if (!existsSync(path)) return { schema_version: OUTCOME_SCHEMA, outcomes: [] };
  const doc = YAML.parse(await readFile(path, 'utf8')) ?? {};
  return {
    schema_version: doc.schema_version ?? OUTCOME_SCHEMA,
    outcomes: Array.isArray(doc.outcomes) ? doc.outcomes : [],
  };
}

/**
 * 校验回填记录。
 * context: { cards, decisions, engagements, now }
 */
export function validateOutcomes(doc, context = {}) {
  const cards = new Map((Array.isArray(context.cards) ? context.cards : []).map((item) => [item?.id, item]));
  const decisions = Array.isArray(context.decisions) ? context.decisions : [];
  const engagements = new Set(
    (Array.isArray(context.engagements) ? context.engagements : []).flatMap((item) => [item?.id, item?.slug].filter(Boolean)),
  );
  const evidenceByEngagement = new Map();
  for (const item of Array.isArray(context.engagements) ? context.engagements : []) {
    for (const key of [item?.id, item?.slug]) {
      if (key) evidenceByEngagement.set(key, textArray(item?.evidence));
    }
  }
  const now = context.now ? new Date(context.now) : new Date();
  const findings = [];

  if (!isObject(doc)) {
    return { ok: false, findings: [finding('EXP-12', 'outcomes.yaml', '回填文件必须是对象')] };
  }
  if (doc.schema_version !== OUTCOME_SCHEMA) {
    findings.push(finding('EXP-12', 'schema_version', `schema_version 必须是 ${OUTCOME_SCHEMA}`));
  }
  if (!Array.isArray(doc.outcomes)) {
    findings.push(finding('EXP-12', 'outcomes', 'outcomes 必须是数组'));
  }

  const outcomes = Array.isArray(doc.outcomes) ? doc.outcomes : [];
  const seenPairs = new Set();

  outcomes.forEach((item, index) => {
    const path = `outcomes[${index}]`;
    if (!isObject(item)) {
      findings.push(finding('EXP-12', path, '回填记录必须是对象'));
      return;
    }
    const card = cards.get(item.card_id);
    if (!card) {
      findings.push(finding('EXP-12', `${path}.card_id`, `经验卡不存在：${item.card_id}`));
    } else if (card.status !== 'approved' || card?.review?.verdict !== 'approve') {
      findings.push(finding('EXP-13', `${path}.card_id`, `经验卡未通过审核，不能回填效果：${item.card_id}`));
    }
    if (!isText(item.engagement)) {
      findings.push(finding('EXP-12', `${path}.engagement`, '必须记录目标项目'));
    } else if (engagements.size > 0 && !engagements.has(item.engagement)) {
      findings.push(finding('EXP-12', `${path}.engagement`, `目标项目不存在：${item.engagement}`));
    }

    const adopted = decisions.some(
      (entry) => entry?.card_id === item.card_id && entry?.engagement === item.engagement && entry?.decision === 'adopt',
    );
    if (!adopted) {
      findings.push(finding('EXP-14', `${path}`, '该经验在此项目中没有采纳记录，不能回填效果'));
    }

    if (!OUTCOME_VERDICTS.has(item.verdict)) {
      findings.push(finding('EXP-15', `${path}.verdict`, 'verdict 必须是 effective/ineffective/inconclusive'));
    }
    if (!isText(item.reason)) {
      findings.push(finding('EXP-16', `${path}.reason`, '必须写明判断理由'));
    }

    // 跨项目失效条件：判定无效必须归因到受控维度，否则只是无法复用的主观结论。
    const conditions = Array.isArray(item.failure_conditions) ? item.failure_conditions : [];
    if (item.verdict === 'ineffective' && conditions.length === 0) {
      findings.push(finding('EXP-27', `${path}.failure_conditions`, '判定无效必须写明失效条件（维度 + 说明）'));
    }
    conditions.forEach((condition, conditionIndex) => {
      const conditionPath = `${path}.failure_conditions[${conditionIndex}]`;
      if (!isObject(condition)) {
        findings.push(finding('EXP-27', conditionPath, '失效条件必须是对象'));
        return;
      }
      if (!FAILURE_DIMENSIONS.has(condition.dimension)) {
        findings.push(
          finding('EXP-28', `${conditionPath}.dimension`, `失效维度必须是：${[...FAILURE_DIMENSIONS].join(' / ')}`),
        );
      }
      if (!isText(condition.detail)) {
        findings.push(finding('EXP-29', `${conditionPath}.detail`, '失效条件必须写明具体说明'));
      }
    });
    if (!isText(item.recorded_at) || Number.isNaN(Date.parse(item.recorded_at))) {
      findings.push(finding('EXP-16', `${path}.recorded_at`, '必须记录可解析的回填时间'));
    }
    if (!isText(item.by)) {
      findings.push(finding('EXP-16', `${path}.by`, '必须记录回填人'));
    }

    const refs = textArray(item.evidence);
    if (item.verdict === 'effective' && refs.length === 0) {
      findings.push(finding('EXP-17', `${path}.evidence`, '判定有效建议至少引用一条证据', 'warning'));
    }
    const known = evidenceByEngagement.get(item.engagement);
    if (refs.length > 0 && known && known.length > 0) {
      for (const evidenceId of refs) {
        if (!known.includes(evidenceId)) {
          findings.push(finding('EXP-17', `${path}.evidence`, `引用的证据不存在：${evidenceId}`));
        }
      }
    }

    const key = pairKey(item.card_id, item.engagement);
    if (seenPairs.has(key) && item.verdict === 'effective') {
      findings.push(finding('EXP-18', `${path}`, '同一经验在同一项目重复判定有效，请合并或追加不同结论说明', 'warning'));
    }
    seenPairs.add(key);
  });

  // 多次判定无效且从未有效：提示复核或降级，避免经验库长期保留无效建议。
  const byCard = new Map();
  for (const item of outcomes) {
    if (!isObject(item)) continue;
    const stats = byCard.get(item.card_id) ?? { effective: 0, ineffective: 0 };
    if (item.verdict === 'effective') stats.effective += 1;
    if (item.verdict === 'ineffective') stats.ineffective += 1;
    byCard.set(item.card_id, stats);
  }
  for (const [cardId, stats] of byCard) {
    if (stats.ineffective >= 2 && stats.effective === 0) {
      findings.push(
        finding(
          'EXP-24',
          `cards[${cardId}]`,
          `经验 ${cardId} 已 ${stats.ineffective} 次判定无效且从未有效，建议复核或置为 deprecated`,
          'warning',
        ),
      );
    }
  }

  // 已采纳但超期未回填：提示而不是阻断，避免把流程卡死在收尾阶段。
  const outcomePairs = new Set(outcomes.map((item) => pairKey(item?.card_id, item?.engagement)));
  decisions.forEach((entry, index) => {
    if (entry?.decision !== 'adopt') return;
    const key = pairKey(entry.card_id, entry.engagement);
    if (outcomePairs.has(key)) return;
    const adoptedAt = Date.parse(entry.at ?? '');
    if (Number.isNaN(adoptedAt)) return;
    const days = Math.floor((now.getTime() - adoptedAt) / 86_400_000);
    if (days >= OUTCOME_DUE_DAYS) {
      findings.push(
        finding(
          'EXP-19',
          `decisions[${index}]`,
          `经验 ${entry.card_id} 在 ${entry.engagement} 采纳 ${days} 天仍未回填效果`,
          'warning',
        ),
      );
    }
  });

  return { ok: findings.every((item) => item.severity !== 'error'), findings };
}

/** 追加一条采纳后效果回填。 */
export async function recordOutcome(filePath, entry = {}, context = {}) {
  const cards = Array.isArray(context.cards) ? context.cards : [];
  const decisions = Array.isArray(context.decisions) ? context.decisions : [];

  const card = cards.find((item) => item?.id === entry.card_id);
  if (!card) throw new Error(`找不到经验卡：${entry.card_id}`);
  if (card.status !== 'approved' || card?.review?.verdict !== 'approve') {
    throw new Error(`经验卡未通过审核，不能回填效果：${entry.card_id}`);
  }
  if (!isText(entry.engagement)) throw new Error('必须记录目标项目');
  const adopted = decisions.some(
    (item) => item?.card_id === entry.card_id && item?.engagement === entry.engagement && item?.decision === 'adopt',
  );
  if (!adopted) throw new Error(`该经验在 ${entry.engagement} 没有采纳记录，不能回填效果`);
  if (!OUTCOME_VERDICTS.has(entry.verdict)) throw new Error('verdict 必须是 effective/ineffective/inconclusive');
  if (!isText(entry.reason)) throw new Error('必须写明判断理由');

  const conditions = (Array.isArray(entry.failure_conditions) ? entry.failure_conditions : [])
    .map((item) => ({
      dimension: isText(item?.dimension) ? item.dimension.trim() : 'other',
      detail: isText(item?.detail) ? item.detail.trim() : '',
    }))
    .filter((item) => isText(item.detail));
  if (entry.verdict === 'ineffective' && conditions.length === 0) {
    throw new Error('判定无效必须写明失效条件（--failure 维度|说明）');
  }
  for (const item of conditions) {
    if (!FAILURE_DIMENSIONS.has(item.dimension)) throw new Error(`未知失效维度：${item.dimension}`);
  }

  const existing = existsSync(filePath)
    ? YAML.parse(await readFile(filePath, 'utf8')) ?? {}
    : { schema_version: OUTCOME_SCHEMA, outcomes: [] };
  const outcomes = Array.isArray(existing.outcomes) ? existing.outcomes : [];
  outcomes.push({
    card_id: entry.card_id,
    engagement: entry.engagement,
    verdict: entry.verdict,
    reason: entry.reason.trim(),
    failure_conditions: conditions,
    evidence: textArray(entry.evidence),
    recorded_at: entry.recorded_at || new Date().toISOString(),
    by: entry.by || process.env.FDE_OWNER || 'local-owner',
  });
  await writeFile(filePath, YAML.stringify({ schema_version: OUTCOME_SCHEMA, outcomes }, { lineWidth: 0 }), 'utf8');
  return outcomes[outcomes.length - 1];
}
