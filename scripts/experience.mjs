// 个人经验闭环最小契约（本地私有版）
//   data/experiences/cards.yaml      经验卡：来源、适用条件、失效条件、限制
//   data/experiences/decisions.yaml  项目内的采纳/驳回留痕（只追加）
//
// 硬约束：
//   1. 只有 status=approved 且 review.verdict=approve 的卡片可被推荐；
//   2. 推荐只输出卡片与证据 id，不复制源项目的客户、负责人、结论原文；
//   3. 经验永远不能修改方法包规则，也不能让关卡自动通过；
//   4. 卡片正文有长度上限，避免把原始材料整段搬进可流转的经验库。

import { existsSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import process from 'node:process';
import YAML from 'yaml';

export const EXPERIENCE_SCHEMA = 'fde.experiences/v1';
export const DECISION_SCHEMA = 'fde.experience-decisions/v1';
export const CARD_STATUSES = new Set(['draft', 'approved', 'rejected', 'deprecated']);
export const REVIEW_VERDICTS = new Set(['unreviewed', 'approve', 'reject']);
export const DECISIONS = new Set(['adopt', 'reject']);

/**
 * 失效维度：跨项目复用失败时，必须归因到受控维度，而不是只写一句“效果不好”。
 * 这样同一经验在多个项目失效时，能看出失效是否集中在一个原因上。
 */
export const FAILURE_DIMENSIONS = new Set([
  'model_change',
  'corpus_scale',
  'latency_budget',
  'data_quality',
  'team_capacity',
  'regulatory',
  'tooling_change',
  'other',
]);

const MAX_TEXT = 400;
const MAX_LIMIT_ITEMS = 8;
const MAX_LIMIT_TEXT = 200;
const ID_PATTERN = /^exp\.[a-z0-9][a-z0-9-]*$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const FORBIDDEN_FIELDS = ['stages', 'gates', 'auto_pass_gates', 'acceptance', 'metric_values', 'claims'];
const FORBIDDEN_TEXT = [
  { label: 'Windows 绝对路径', pattern: /[A-Za-z]:[\\/]/ },
  { label: '个人 POSIX 主目录路径', pattern: /(?:^|[\s"'`(=])\/(?:Users|home|root)\// },
  { label: 'UNC 绝对路径', pattern: /\\\\[A-Za-z0-9._$ -]+\\/ },
  { label: '私有占位标记', pattern: /private_canary/i },
];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim().length > 0;
const textArray = (value) => (Array.isArray(value) ? value.filter(isText) : []);
const intersects = (left, right) => textArray(left).some((item) => textArray(right).includes(item));

const finding = (rule_id, path, message, severity = 'error') => ({ rule_id, path, message, severity });

/** 读取经验卡与决策记录；目录不存在时返回空集合。 */
export async function loadExperienceSet(root = process.cwd()) {
  const dir = resolve(root, 'data', 'experiences');
  const cardsPath = join(dir, 'cards.yaml');
  const decisionsPath = join(dir, 'decisions.yaml');
  const cardsDoc = existsSync(cardsPath) ? YAML.parse(await readFile(cardsPath, 'utf8')) ?? {} : {};
  const decisionsDoc = existsSync(decisionsPath) ? YAML.parse(await readFile(decisionsPath, 'utf8')) ?? {} : {};
  return {
    path: 'data/experiences/cards.yaml',
    decisionsPath: 'data/experiences/decisions.yaml',
    schema_version: cardsDoc.schema_version ?? EXPERIENCE_SCHEMA,
    cards: Array.isArray(cardsDoc.cards) ? cardsDoc.cards : [],
    decisions: Array.isArray(decisionsDoc.decisions) ? decisionsDoc.decisions : [],
  };
}

/** 读取全部项目实例与证据 id，供经验卡校验引用是否真实存在。 */
export async function loadEngagementContext(root = process.cwd()) {
  const dir = resolve(root, 'data', 'engagements');
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const engagements = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const engagementPath = join(dir, entry.name, 'engagement.yaml');
    if (!existsSync(engagementPath)) continue;
    const record = YAML.parse(await readFile(engagementPath, 'utf8')) ?? {};
    const evidencePath = join(dir, entry.name, 'evidence', 'index.yaml');
    const evidenceDoc = existsSync(evidencePath) ? YAML.parse(await readFile(evidencePath, 'utf8')) ?? {} : {};
    engagements.push({
      id: record?.engagement?.id ?? `eng.${entry.name}`,
      slug: entry.name,
      industry: record?.engagement?.industry ?? null,
      is_demo: record?.engagement?.is_demo === true,
      current_stage: record?.engagement?.current_stage ?? null,
      method_pack_version: record?.engagement?.method_pack?.version ?? null,
      client: record?.engagement?.client ?? null,
      owner: record?.engagement?.owner ?? null,
      claims: Array.isArray(record?.claims) ? record.claims.map((item) => item?.statement).filter(isText) : [],
      evidence: (Array.isArray(evidenceDoc?.evidence) ? evidenceDoc.evidence : [])
        .map((item) => item?.id)
        .filter(isText),
    });
  }
  return engagements;
}

export async function loadStageIds(root = process.cwd()) {
  const packPath = resolve(root, 'data', 'method-pack.yaml');
  if (!existsSync(packPath)) return [];
  const pack = YAML.parse(await readFile(packPath, 'utf8')) ?? {};
  return (Array.isArray(pack.stages) ? pack.stages : []).map((stage) => stage?.id).filter(isText);
}

function checkText(findings, path, label, value, max = MAX_TEXT) {
  if (!isText(value)) {
    findings.push(finding('EXP-02', `${path}.${label}`, `${label} 不能为空`));
    return;
  }
  if (value.length > max) {
    findings.push(finding('EXP-08', `${path}.${label}`, `${label} 超过 ${max} 字，禁止把原始材料整段搬入经验库`));
  }
  for (const rule of FORBIDDEN_TEXT) {
    if (rule.pattern.test(value)) {
      findings.push(finding('EXP-09', `${path}.${label}`, `${label} 含${rule.label}`, 'error'));
    }
  }
}

/** 校验经验卡集合；返回 { ok, findings }。 */
export function validateCards(doc, context = {}) {
  const stageIds = new Set(textArray(context.stageIds));
  const engagements = new Map(
    (Array.isArray(context.engagements) ? context.engagements : []).map((item) => [item.id, item]),
  );
  const now = context.now ? new Date(context.now) : new Date();
  const currentPackVersion = isText(context.methodPackVersion) ? context.methodPackVersion : null;
  const findings = [];

  if (!isObject(doc)) {
    return { ok: false, findings: [finding('EXP-01', 'cards.yaml', '经验文件必须是对象')] };
  }
  if (doc.schema_version !== EXPERIENCE_SCHEMA) {
    findings.push(finding('EXP-01', 'schema_version', `schema_version 必须是 ${EXPERIENCE_SCHEMA}`));
  }

  const cards = Array.isArray(doc.cards) ? doc.cards : [];
  if (!Array.isArray(doc.cards)) {
    findings.push(finding('EXP-02', 'cards', 'cards 必须是数组'));
  }

  const seen = new Set();
  cards.forEach((card, index) => {
    const path = `cards[${index}]`;
    if (!isObject(card)) {
      findings.push(finding('EXP-02', path, '经验卡必须是对象'));
      return;
    }
    if (!isText(card.id) || !ID_PATTERN.test(card.id)) {
      findings.push(finding('EXP-02', `${path}.id`, 'id 必须形如 exp.kebab-case'));
    } else if (seen.has(card.id)) {
      findings.push(finding('EXP-03', `${path}.id`, `经验卡 id 重复：${card.id}`));
    } else {
      seen.add(card.id);
    }
    if (!CARD_STATUSES.has(card.status)) {
      findings.push(finding('EXP-02', `${path}.status`, 'status 必须是 draft/approved/rejected/deprecated'));
    }
    // 公开版专属：示例卡必须显式声明 demo，避免被误当真实经验。
    if (card.demo !== true) {
      findings.push(finding('EXP-25', `${path}.demo`, '公开版示例卡必须显式声明 demo: true'));
    }

    for (const field of FORBIDDEN_FIELDS) {
      if (field in card) {
        findings.push(finding('EXP-10', `${path}.${field}`, `经验卡不得包含 ${field}：经验不能改关卡或方法规则`));
      }
    }

    checkText(findings, path, 'title', card.title, 120);
    checkText(findings, path, 'problem', card.problem);
    checkText(findings, path, 'practice', card.practice);
    checkText(findings, path, 'expected_result', card.expected_result || '');

    const limits = Array.isArray(card.limits) ? card.limits : [];
    if (limits.length === 0) {
      findings.push(finding('EXP-02', `${path}.limits`, '必须写明不能宣称或失效的边界'));
    }
    if (limits.length > MAX_LIMIT_ITEMS) {
      findings.push(finding('EXP-08', `${path}.limits`, `limits 最多 ${MAX_LIMIT_ITEMS} 条`));
    }
    limits.forEach((item, limitIndex) => checkText(findings, path, `limits[${limitIndex}]`, item, MAX_LIMIT_TEXT));

    const scope = isObject(card.scope) ? card.scope : null;
    if (!scope) {
      findings.push(finding('EXP-02', `${path}.scope`, 'scope 不能为空'));
    } else {
      if (!Array.isArray(scope.method_stages)) {
        findings.push(finding('EXP-02', `${path}.scope.method_stages`, 'method_stages 必须是数组'));
      } else {
        for (const stageId of textArray(scope.method_stages)) {
          if (stageIds.size > 0 && !stageIds.has(stageId)) {
            findings.push(finding('EXP-07', `${path}.scope.method_stages`, `未知阶段：${stageId}`));
          }
        }
      }
      for (const field of ['problem_tags', 'industries']) {
        if (!Array.isArray(scope[field])) {
          findings.push(finding('EXP-02', `${path}.scope.${field}`, `${field} 必须是数组`));
        }
      }
    }

    const source = isObject(card.source) ? card.source : null;
    if (!source) {
      findings.push(finding('EXP-02', `${path}.source`, 'source 不能为空'));
    } else {
      const engagement = engagements.get(source.engagement);
      if (!engagement) {
        findings.push(finding('EXP-04', `${path}.source.engagement`, `来源项目不存在：${source.engagement}`));
      } else if (!engagement.is_demo) {
        // 公开版专属：只允许引用 is_demo=true 的虚构项目，防止真实客户项目进入公开仓库。
        findings.push(
          finding('EXP-26', `${path}.source.engagement`, `公开版只允许引用虚构项目：${source.engagement} 未标记 is_demo`),
        );
      }
      const refs = textArray(source.evidence);
      if (refs.length === 0) {
        findings.push(finding('EXP-05', `${path}.source.evidence`, '必须至少引用一条来源证据'));
      } else if (engagement) {
        for (const evidenceId of refs) {
          if (!engagement.evidence.includes(evidenceId)) {
            findings.push(finding('EXP-05', `${path}.source.evidence`, `来源证据不存在：${evidenceId}`));
          }
        }
      }
      if (!SEMVER.test(String(source.method_pack_version ?? ''))) {
        findings.push(finding('EXP-02', `${path}.source.method_pack_version`, 'method_pack_version 必须是语义化版本'));
      }
    }

    const review = isObject(card.review) ? card.review : {};
    if (!REVIEW_VERDICTS.has(review.verdict) && review.verdict !== undefined) {
      findings.push(finding('EXP-02', `${path}.review.verdict`, 'review.verdict 必须是 unreviewed/approve/reject'));
    }
    if (card.status === 'approved') {
      if (review.verdict !== 'approve' || !isText(review.reviewed_by) || !isText(review.reviewed_at)) {
        findings.push(finding('EXP-06', `${path}.review`, 'approved 经验必须有审核人、审核日期和 approve 结论'));
      }
    }
    if (review.verdict === 'approve' && card.status !== 'approved') {
      findings.push(finding('EXP-06', `${path}.status`, 'review.verdict=approve 时 status 必须为 approved'));
    }

    // 有效期与失效检查：经验不是永久真理，必须写明复核期限与失效日期。
    const validity = isObject(card.validity) ? card.validity : null;
    if (card.status === 'approved' && !validity) {
      findings.push(finding('EXP-20', `${path}.validity`, 'approved 经验必须声明 review_by 与 expires_at'));
    }
    if (validity) {
      const expiresAt = Date.parse(validity.expires_at ?? '');
      const reviewBy = Date.parse(validity.review_by ?? '');
      if (Number.isNaN(expiresAt)) {
        findings.push(finding('EXP-20', `${path}.validity.expires_at`, 'expires_at 必须是可解析日期'));
      }
      if (Number.isNaN(reviewBy)) {
        findings.push(finding('EXP-20', `${path}.validity.review_by`, 'review_by 必须是可解析日期'));
      }
      if (!Number.isNaN(expiresAt) && !Number.isNaN(reviewBy) && reviewBy > expiresAt) {
        findings.push(finding('EXP-20', `${path}.validity.review_by`, 'review_by 不能晚于 expires_at'));
      }
      if (!Number.isNaN(expiresAt) && expiresAt < now.getTime()) {
        findings.push(
          finding('EXP-21', `${path}.validity.expires_at`, `经验已于 ${validity.expires_at} 过期：请更新有效期或置为 deprecated`),
        );
      } else if (!Number.isNaN(reviewBy) && reviewBy < now.getTime()) {
        findings.push(finding('EXP-22', `${path}.validity.review_by`, `已到复核期限 ${validity.review_by}，需重新确认`, 'warning'));
      }
      const bound = isObject(validity.bound_versions) ? validity.bound_versions : null;
      if (bound) {
        if (isText(bound.method_pack) && !SEMVER.test(bound.method_pack)) {
          findings.push(finding('EXP-20', `${path}.validity.bound_versions.method_pack`, 'method_pack 必须是语义化版本'));
        }
        if (isText(currentPackVersion) && isText(bound.method_pack) && bound.method_pack !== currentPackVersion) {
          findings.push(
            finding(
              'EXP-23',
              `${path}.validity.bound_versions.method_pack`,
              `绑定方法包 ${bound.method_pack} 与当前 ${currentPackVersion} 不一致，需复核后再使用`,
              'warning',
            ),
          );
        }
      }
    }

    if (isObject(card.value_claim)) {
      const claim = card.value_claim;
      if (!isText(claim.basis)) {
        findings.push(finding('EXP-11', `${path}.value_claim.basis`, '价值主张必须写明测算依据'));
      }
      if (!['hypothesis', 'measured'].includes(claim.status)) {
        findings.push(finding('EXP-11', `${path}.value_claim.status`, 'value_claim.status 必须是 hypothesis 或 measured'));
      }
      if (claim.status === 'measured' && textArray(claim.evidence).length === 0) {
        findings.push(finding('EXP-11', `${path}.value_claim.evidence`, '已测量的价值主张必须引用证据'));
      }
      for (const field of ['amount', 'unit']) {
        if (field in claim) checkText(findings, path, `value_claim.${field}`, String(claim[field]), 80);
      }
    }
  });

  return { ok: findings.every((item) => item.severity !== 'error'), findings };
}

/**
 * 汇总某张经验的历史回填结果。
 *
 * 排序分采用拉普拉斯平滑 (effective + 1) / (decided + 2)：
 *   0 次结论 → 0.50（中性）、1 次有效 → 0.67、1 次无效 → 0.33。
 * 这样未验证经验不会被当成已验证，单次有效也不会被当成铁证。
 * inconclusive 不计入分母，但单独计数，便于看出证据薄弱。
 */
export function summarizeOutcomes(cardId, outcomes = [], engagementId = null) {
  const items = (Array.isArray(outcomes) ? outcomes : []).filter((item) => item?.card_id === cardId);
  const effective = items.filter((item) => item.verdict === 'effective').length;
  const ineffective = items.filter((item) => item.verdict === 'ineffective').length;
  const inconclusive = items.filter((item) => item.verdict === 'inconclusive').length;
  const decided = effective + ineffective;
  const score = (effective + 1) / (decided + 2);
  const previouslyIneffectiveHere =
    Boolean(engagementId) && items.some((item) => item.verdict === 'ineffective' && item.engagement === engagementId);
  const confidence = decided >= 4 ? 'high' : decided >= 2 ? 'medium' : 'low';

  // 跨项目失效条件：把各项目的失效原因按维度 + 说明聚合，便于看出是否是同一原因反复出现。
  const conditionMap = new Map();
  for (const item of items) {
    if (item.verdict !== 'ineffective') continue;
    for (const condition of Array.isArray(item.failure_conditions) ? item.failure_conditions : []) {
      const dimension = isText(condition?.dimension) ? condition.dimension : 'other';
      const detail = isText(condition?.detail) ? condition.detail : '';
      const key = `${dimension}@@${detail}`;
      const entry = conditionMap.get(key) ?? { dimension, detail, count: 0, engagements: [] };
      entry.count += 1;
      if (isText(item.engagement) && !entry.engagements.includes(item.engagement)) {
        entry.engagements.push(item.engagement);
      }
      conditionMap.set(key, entry);
    }
  }
  const failureConditions = [...conditionMap.values()].sort((a, b) => b.count - a.count);

  return {
    effective,
    ineffective,
    inconclusive,
    decided,
    score: Number(score.toFixed(3)),
    confidence,
    previously_ineffective_here: previouslyIneffectiveHere,
    failure_conditions: failureConditions,
    dimensions: [...new Set(failureConditions.map((item) => item.dimension))],
  };
}

/** 判断经验是否已过期。 */
export function isCardExpired(card, now = new Date()) {
  const expiresAt = Date.parse(card?.validity?.expires_at ?? '');
  if (Number.isNaN(expiresAt)) return false;
  return expiresAt < new Date(now).getTime();
}

/** 判断经验的绑定方法包版本是否与当前环境不一致。 */
export function hasVersionDrift(card, currentPackVersion) {
  const bound = card?.validity?.bound_versions;
  if (!isObject(bound) || !isText(currentPackVersion) || !isText(bound.method_pack)) return false;
  return bound.method_pack !== currentPackVersion;
}

/** 判断经验是否已到复核期限（仍有效，但需要重新确认）。 */
export function isReviewDue(card, now = new Date()) {
  const reviewBy = Date.parse(card?.validity?.review_by ?? '');
  if (Number.isNaN(reviewBy)) return false;
  return reviewBy < new Date(now).getTime();
}

/** 读取当前方法包版本，用于版本漂移检查。 */
export async function loadMethodPackVersion(root = process.cwd()) {
  const packPath = resolve(root, 'data', 'method-pack.yaml');
  if (!existsSync(packPath)) return null;
  const pack = YAML.parse(await readFile(packPath, 'utf8')) ?? {};
  const version = pack?.pack?.version ?? pack?.version;
  return isText(version) ? String(version) : null;
}

/**
 * 为指定项目筛选经验：
 *   - 只取 approved、未过期且绑定版本与当前一致的经验；
 *   - 来源项目自身不参与推荐；
 *   - 已到复核期限但仍有效的经验会带 review_due 标记；
 *   - 阶段、问题标签、行业按卡片 scope 匹配，未声明视为不限。
 */
export function recommendExperiences(cards, ctx = {}) {
  const engagementId = ctx.engagementId ?? null;
  const stageId = ctx.stageId ?? null;
  const tags = textArray(ctx.tags);
  const industries = textArray(ctx.industries);
  const now = ctx.now ? new Date(ctx.now) : new Date();
  const currentPackVersion = isText(ctx.methodPackVersion) ? ctx.methodPackVersion : null;

  return (Array.isArray(cards) ? cards : [])
    .filter((card) => isObject(card) && card.status === 'approved')
    .filter((card) => card?.review?.verdict === 'approve')
    .filter((card) => card?.source?.engagement !== engagementId)
    .filter((card) => !isCardExpired(card, now))
    .filter((card) => !hasVersionDrift(card, currentPackVersion))
    .reduce((matched, card) => {
      const scope = isObject(card.scope) ? card.scope : {};
      const scopeStages = textArray(scope.method_stages);
      const scopeTags = textArray(scope.problem_tags);
      const scopeIndustries = textArray(scope.industries);

      if (scopeStages.length > 0 && !(stageId && scopeStages.includes(stageId))) return matched;
      if (scopeTags.length > 0 && !intersects(scopeTags, tags)) return matched;
      if (scopeIndustries.length > 0 && !intersects(scopeIndustries, industries)) return matched;

      const why = [];
      if (scopeStages.length > 0) why.push(`阶段匹配：${stageId}`);
      else why.push('阶段不限');
      if (scopeTags.length > 0) why.push(`问题标签匹配：${scopeTags.filter((tag) => tags.includes(tag)).join('、')}`);
      if (scopeIndustries.length > 0) why.push(`行业匹配：${scopeIndustries.filter((item) => industries.includes(item)).join('、')}`);

      const reviewDue = isReviewDue(card, now);
      if (reviewDue) why.push('已到复核期限，建议重新确认后再使用');

      const outcome = summarizeOutcomes(card.id, ctx.outcomes, engagementId);
      if (outcome.decided > 0) {
        why.push(`历史回填 ${outcome.effective} 有效 / ${outcome.ineffective} 无效（证据强度：${outcome.confidence}）`);
      }
      if (outcome.inconclusive > 0) why.push(`另有 ${outcome.inconclusive} 次无法判定`);
      if (outcome.previously_ineffective_here) why.push('本项目曾判定无效，已降到最后');

      // 目标项目声明的情境标签命中已知失效维度时提示并降权；不做自动推断。
      const traits = textArray(ctx.traits);
      const matchedConditions = outcome.failure_conditions.filter((item) => traits.includes(item.dimension));
      const conditionMatch = matchedConditions.length > 0;
      if (conditionMatch) {
        why.push(
          `已知失效条件命中：${matchedConditions
            .map((item) => `${item.dimension}（${item.count} 次）`)
            .join('、')}，已降到最后`,
        );
      }

      const validity = isObject(card.validity) ? card.validity : {};
      matched.push({
        id: card.id,
        title: card.title,
        why,
        problem: card.problem,
        practice: card.practice,
        expected_result: card.expected_result ?? null,
        limits: textArray(card.limits),
        source: {
          engagement: card.source.engagement,
          evidence: textArray(card.source.evidence),
          method_pack_version: card.source.method_pack_version,
        },
        validity: {
          review_by: validity.review_by ?? null,
          expires_at: validity.expires_at ?? null,
          review_due: reviewDue,
          bound_versions: isObject(validity.bound_versions) ? validity.bound_versions : null,
        },
        outcome,
        condition_match: conditionMatch,
        gate_effect: 'none',
      });
      return matched;
    }, [])
    .sort((a, b) => {
      // 本项目已判定无效的经验始终排在最后。
      if (a.outcome.previously_ineffective_here !== b.outcome.previously_ineffective_here) {
        return a.outcome.previously_ineffective_here ? 1 : -1;
      }
      // 命中已知失效条件的经验随后，避免在明确不适用的情境里优先推送。
      if (a.condition_match !== b.condition_match) {
        return a.condition_match ? 1 : -1;
      }
      // 再按平滑后的有效比例排序，样本多的优先，最后用 id 保证顺序稳定。
      if (b.outcome.score !== a.outcome.score) return b.outcome.score - a.outcome.score;
      if (b.outcome.decided !== a.outcome.decided) return b.outcome.decided - a.outcome.decided;
      return a.id.localeCompare(b.id);
    });
}

/** 审核经验卡：只改审核字段，不改经验内容。 */
export async function reviewCard(filePath, entry = {}) {
  const text = await readFile(filePath, 'utf8');
  const doc = YAML.parseDocument(text);
  const cards = doc.get('cards');
  const items = cards?.items ?? [];
  const target = items.find((item) => item?.get?.('id') === entry.card_id);
  if (!target) throw new Error(`找不到经验卡：${entry.card_id}`);
  if (!['approve', 'reject'].includes(entry.verdict)) throw new Error('verdict 必须是 approve 或 reject');
  if (!isText(entry.reviewed_by)) throw new Error('必须记录审核人');
  if (entry.verdict === 'reject' && !isText(entry.note)) throw new Error('驳回必须写明理由');

  target.set('status', entry.verdict === 'approve' ? 'approved' : 'rejected');
  target.set('review', {
    verdict: entry.verdict,
    reviewed_by: entry.reviewed_by.trim(),
    reviewed_at: entry.reviewed_at || new Date().toISOString().slice(0, 10),
    note: isText(entry.note) ? entry.note.trim() : null,
  });
  await writeFile(filePath, doc.toString(), 'utf8');
  return { card_id: entry.card_id, status: entry.verdict === 'approve' ? 'approved' : 'rejected' };
}

/** 记录项目内经验采纳/驳回；只追加，不覆盖历史。 */
export async function recordDecision(filePath, entry = {}, context = {}) {
  const card = (Array.isArray(context.cards) ? context.cards : []).find((item) => item?.id === entry.card_id);
  if (!card) throw new Error(`找不到经验卡：${entry.card_id}`);
  if (card.status !== 'approved' || card?.review?.verdict !== 'approve') {
    throw new Error(`经验卡未通过审核，不能记录采纳或驳回：${entry.card_id}`);
  }
  if (!DECISIONS.has(entry.decision)) throw new Error('decision 必须是 adopt 或 reject');
  if (!isText(entry.reason)) throw new Error('必须写明采纳或驳回理由');
  if (!isText(entry.engagement)) throw new Error('必须记录目标项目');

  const existing = existsSync(filePath)
    ? YAML.parse(await readFile(filePath, 'utf8')) ?? {}
    : { schema_version: DECISION_SCHEMA, decisions: [] };
  const decisions = Array.isArray(existing.decisions) ? existing.decisions : [];
  decisions.push({
    card_id: entry.card_id,
    engagement: entry.engagement,
    decision: entry.decision,
    reason: entry.reason.trim(),
    at: entry.at || new Date().toISOString(),
    by: entry.by || process.env.FDE_OWNER || 'local-owner',
  });
  await writeFile(filePath, YAML.stringify({ schema_version: DECISION_SCHEMA, decisions }, { lineWidth: 0 }), 'utf8');
  return decisions[decisions.length - 1];
}
