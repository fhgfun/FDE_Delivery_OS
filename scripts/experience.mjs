// 经验卡契约（公开版）
//   data/experiences/cards.yaml      示例经验卡：来源、适用条件、失效边界
//   data/experiences/decisions.yaml  采纳/驳回留痕（只追加）
//
// 硬约束：
//   1. 只有 status=approved 且 review.verdict=approve 的卡片可被推荐；
//   2. 公开版只允许引用 is_demo=true 的虚构项目，避免把真实客户项目带进公开仓库；
//   3. 推荐只输出卡片与证据 id，不复制来源项目的客户、负责人和结论原文；
//   4. 经验永远不能修改方法包规则，也不能让关卡自动通过。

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

const MAX_TEXT = 400;
const MAX_LIMIT_ITEMS = 8;
const MAX_LIMIT_TEXT = 200;
const ID_PATTERN = /^exp\.[a-z0-9][a-z0-9-]*$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const FORBIDDEN_FIELDS = ['stages', 'gates', 'auto_pass_gates', 'acceptance', 'metric_values', 'claims'];
const FORBIDDEN_TEXT = [
  { label: 'Windows 绝对路径', pattern: /[A-Za-z]:[\\/]/ },
  { label: '个人主目录路径', pattern: /(?:^|[\s"'`(=])\/(?:Users|home|root)\// },
  { label: 'UNC 绝对路径', pattern: /\\\\[A-Za-z0-9._$ -]+\\/ },
  { label: '私有占位标记', pattern: /private_canary/i },
];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim().length > 0;
const textArray = (value) => (Array.isArray(value) ? value.filter(isText) : []);
const intersects = (left, right) => textArray(left).some((item) => textArray(right).includes(item));

const finding = (rule_id, path, message, severity = 'error') => ({ rule_id, path, message, severity });

/** 读取经验卡与决策记录；文件不存在时返回空集合。 */
export async function loadExperienceSet(root = process.cwd()) {
  const dir = resolve(root, 'data', 'experiences');
  const cardsPath = join(dir, 'cards.yaml');
  const decisionsPath = join(dir, 'decisions.yaml');
  const cardsDoc = existsSync(cardsPath) ? YAML.parse(await readFile(cardsPath, 'utf8')) ?? {} : {};
  const decisionsDoc = existsSync(decisionsPath) ? YAML.parse(await readFile(decisionsPath, 'utf8')) ?? {} : {};
  return {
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
      findings.push(finding('EXP-09', `${path}.${label}`, `${label} 含${rule.label}`));
    }
  }
}

/** 校验经验卡集合；返回 { ok, findings }。 */
export function validateCards(doc, context = {}) {
  const stageIds = new Set(textArray(context.stageIds));
  const engagements = new Map(
    (Array.isArray(context.engagements) ? context.engagements : []).map((item) => [item.id, item]),
  );
  const findings = [];

  if (!isObject(doc)) {
    return { ok: false, findings: [finding('EXP-01', 'cards.yaml', '经验文件必须是对象')] };
  }
  if (doc.schema_version !== EXPERIENCE_SCHEMA) {
    findings.push(finding('EXP-01', 'schema_version', `schema_version 必须是 ${EXPERIENCE_SCHEMA}`));
  }
  if (!Array.isArray(doc.cards)) {
    findings.push(finding('EXP-02', 'cards', 'cards 必须是数组'));
  }

  const cards = Array.isArray(doc.cards) ? doc.cards : [];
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
    if (card.demo !== true) {
      findings.push(finding('EXP-12', `${path}.demo`, '公开版示例卡必须显式声明 demo: true'));
    }

    for (const field of FORBIDDEN_FIELDS) {
      if (field in card) {
        findings.push(finding('EXP-10', `${path}.${field}`, `经验卡不得包含 ${field}：经验不能改关卡或方法规则`));
      }
    }

    checkText(findings, path, 'title', card.title, 120);
    checkText(findings, path, 'problem', card.problem);
    checkText(findings, path, 'practice', card.practice);
    if (card.expected_result !== undefined) checkText(findings, path, 'expected_result', card.expected_result);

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
        findings.push(
          finding('EXP-13', `${path}.source.engagement`, `公开版只允许引用虚构项目：${source.engagement} 未标记 is_demo`),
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
    if (review.verdict !== undefined && !REVIEW_VERDICTS.has(review.verdict)) {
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
 * 为指定项目筛选经验：
 *   - 只取 approved；
 *   - 来源项目自身不参与推荐；
 *   - 阶段、问题标签、行业按卡片 scope 匹配，未声明视为不限。
 */
export function recommendExperiences(cards, ctx = {}) {
  const engagementId = ctx.engagementId ?? null;
  const stageId = ctx.stageId ?? null;
  const tags = textArray(ctx.tags);
  const industries = textArray(ctx.industries);

  return (Array.isArray(cards) ? cards : [])
    .filter((card) => isObject(card) && card.status === 'approved')
    .filter((card) => card?.review?.verdict === 'approve')
    .filter((card) => card?.source?.engagement !== engagementId)
    .reduce((matched, card) => {
      const scope = isObject(card.scope) ? card.scope : {};
      const scopeStages = textArray(scope.method_stages);
      const scopeTags = textArray(scope.problem_tags);
      const scopeIndustries = textArray(scope.industries);

      if (scopeStages.length > 0 && !(stageId && scopeStages.includes(stageId))) return matched;
      if (scopeTags.length > 0 && !intersects(scopeTags, tags)) return matched;
      if (scopeIndustries.length > 0 && !intersects(scopeIndustries, industries)) return matched;

      const why = [];
      why.push(scopeStages.length > 0 ? `阶段匹配：${stageId}` : '阶段不限');
      if (scopeTags.length > 0) why.push(`问题标签匹配：${scopeTags.filter((tag) => tags.includes(tag)).join('、')}`);
      if (scopeIndustries.length > 0) why.push(`行业匹配：${scopeIndustries.filter((item) => industries.includes(item)).join('、')}`);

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
        gate_effect: 'none',
      });
      return matched;
    }, []);
}

/** 审核经验卡：只改审核字段，不改经验内容。 */
export async function reviewCard(filePath, entry = {}) {
  const text = await readFile(filePath, 'utf8');
  const doc = YAML.parseDocument(text);
  const items = doc.get('cards')?.items ?? [];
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

/** 记录经验采纳/驳回；只追加，不覆盖历史。 */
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
    by: entry.by || 'local-owner',
  });
  await writeFile(filePath, YAML.stringify({ schema_version: DECISION_SCHEMA, decisions }, { lineWidth: 0 }), 'utf8');
  return decisions[decisions.length - 1];
}
