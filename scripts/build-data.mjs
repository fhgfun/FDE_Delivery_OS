#!/usr/bin/env node
// 校验并编译方法包与项目实例，输出网站可静态读取的 JSON。
//   data/method-pack.yaml            -> public/data/method-pack.json
//   data/engagements/*/engagement.yaml -> public/data/engagements.json
//
// 注意：网站只读取编译后的 JSON；修改 data/ 后需要重新运行 npm run build:data。

import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import YAML from 'yaml';
import { lintPack, lintEngagement, checkMetricReproducibility } from './lint.mjs';
import { buildKnowledge } from './build-knowledge.mjs';
import { buildEmbeddings } from './build-embeddings.mjs';
import { loadEvals } from './evals.mjs';
import {
  hasVersionDrift,
  isCardExpired,
  isReviewDue,
  loadEngagementContext,
  loadExperienceSet,
  loadStageIds,
  recommendExperiences,
  summarizeOutcomes,
  validateCards,
} from './experience.mjs';
import { loadOutcomes, validateOutcomes } from './experience-outcome.mjs';

const PACK_FILE = 'data/method-pack.yaml';
const ENGAGEMENTS_DIR = 'data/engagements';
const OUT_DIR = 'public/data';

const readYaml = async (filePath) => YAML.parse(await readFile(filePath, 'utf8'));

async function discoverEngagements() {
  const root = resolve(process.cwd(), ENGAGEMENTS_DIR);
  if (!existsSync(root)) return [];
  const entries = await readdir(root, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(ENGAGEMENTS_DIR, entry.name, 'engagement.yaml'))
    .filter((relative) => existsSync(resolve(process.cwd(), relative)));
}

function failWith(findings, label) {
  const errors = findings.filter((finding) => finding.severity === 'error');
  if (errors.length === 0) return false;
  console.error(`\n${label} 未通过校验，已停止构建：`);
  errors.forEach((finding) => {
    console.error(`ERROR ${finding.rule_id} ${finding.path}: ${finding.message}`);
  });
  return true;
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const textArray = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string' && item.trim()) : []);

// 经验闭环：把卡片、有效期、采纳留痕、效果回填与推荐结果编译成页面只读的 JSON。
// 页面不能写 YAML：审核、采纳、回填仍走 CLI，这里只负责如实呈现。
async function buildExperiences(methodPackVersion) {
  const set = await loadExperienceSet(process.cwd());
  const engagements = await loadEngagementContext(process.cwd());
  const stageIds = await loadStageIds(process.cwd());
  const outcomeSet = await loadOutcomes(process.cwd());
  const now = new Date();

  const findings = [
    ...validateCards(set, { stageIds, engagements, now, methodPackVersion }).findings,
    ...validateOutcomes(
      outcomeSet,
      { cards: set.cards, decisions: set.decisions, engagements, now },
    ).findings,
  ];

  const slugOf = new Map(engagements.map((item) => [item.id, item.slug]));
  const cards = set.cards.map((card) => {
    const validity = isObject(card.validity) ? card.validity : {};
    const review = isObject(card.review) ? card.review : {};
    const source = isObject(card.source) ? card.source : {};
    return {
      id: card.id,
      demo: card.demo === true,
      title: card.title,
      status: card.status,
      scope: isObject(card.scope) ? card.scope : {},
      problem: card.problem,
      practice: card.practice,
      expected_result: card.expected_result ?? null,
      limits: textArray(card.limits),
      value_claim: isObject(card.value_claim) ? card.value_claim : null,
      source: {
        engagement: source.engagement ?? null,
        engagement_slug: slugOf.get(source.engagement) ?? null,
        evidence: textArray(source.evidence),
        method_pack_version: source.method_pack_version ?? null,
      },
      review: {
        verdict: review.verdict ?? 'unreviewed',
        reviewed_by: review.reviewed_by ?? null,
        reviewed_at: review.reviewed_at ?? null,
        note: review.note ?? null,
      },
      validity: {
        review_by: validity.review_by ?? null,
        expires_at: validity.expires_at ?? null,
        bound_versions: isObject(validity.bound_versions) ? validity.bound_versions : null,
        expired: isCardExpired(card, now),
        review_due: isReviewDue(card, now),
        version_drift: hasVersionDrift(card, methodPackVersion),
      },
      outcome: summarizeOutcomes(card.id, outcomeSet.outcomes),
    };
  });

  // 推荐为空时，页面必须能解释是哪一步过滤掉的，而不是显示成故障。
  const recommendations = engagements.map((engagement) => {
    const matched = recommendExperiences(set.cards, {
      engagementId: engagement.id,
      stageId: engagement.current_stage,
      tags: [],
      industries: engagement.industry ? [engagement.industry] : [],
      methodPackVersion,
      now,
      outcomes: outcomeSet.outcomes,
    });
    const excluded = { not_approved: 0, expired: 0, version_drift: 0, source_self: 0, scope_mismatch: 0 };
    for (const card of set.cards) {
      if (!isObject(card)) continue;
      const scope = isObject(card.scope) ? card.scope : {};
      if (card.status !== 'approved' || card.review?.verdict !== 'approve') excluded.not_approved += 1;
      else if (isCardExpired(card, now)) excluded.expired += 1;
      else if (hasVersionDrift(card, methodPackVersion)) excluded.version_drift += 1;
      else if (card.source?.engagement === engagement.id) excluded.source_self += 1;
      else if (textArray(scope.method_stages).length > 0 && !textArray(scope.method_stages).includes(engagement.current_stage)) {
        excluded.scope_mismatch += 1;
      } else if (textArray(scope.problem_tags).length > 0) excluded.scope_mismatch += 1;
      else if (textArray(scope.industries).length > 0 && !textArray(scope.industries).includes(engagement.industry)) {
        excluded.scope_mismatch += 1;
      }
    }
    return {
      engagement: engagement.id,
      slug: engagement.slug,
      is_demo: engagement.is_demo,
      stage: engagement.current_stage,
      industry: engagement.industry,
      count: matched.length,
      matched: matched.map((item) => ({
        id: item.id,
        title: item.title,
        why: item.why,
        score: item.outcome?.score ?? null,
        confidence: item.outcome?.confidence ?? null,
      })),
      excluded,
    };
  });

  const countStatus = (status) => cards.filter((card) => card.status === status).length;
  const payload = {
    schema_version: 'fde.experience-bundle/v1',
    _meta: {
      generated_at: new Date().toISOString(),
      source: set.path,
      decisions_source: set.decisionsPath,
      outcomes_source: 'data/experiences/outcomes.yaml',
      schema: set.schema_version,
      method_pack_version: methodPackVersion,
      counts: {
        cards: cards.length,
        approved: countStatus('approved'),
        draft: countStatus('draft'),
        rejected: countStatus('rejected'),
        deprecated: countStatus('deprecated'),
        expired: cards.filter((card) => card.validity.expired).length,
        review_due: cards.filter((card) => card.validity.review_due).length,
        version_drift: cards.filter((card) => card.validity.version_drift).length,
        decisions: set.decisions.length,
        outcomes: outcomeSet.outcomes.length,
        errors: findings.filter((item) => item.severity === 'error').length,
        warnings: findings.filter((item) => item.severity !== 'error').length,
      },
    },
    engagements: engagements.map((item) => ({
      id: item.id,
      slug: item.slug,
      is_demo: item.is_demo,
      stage: item.current_stage,
      industry: item.industry,
    })),
    cards,
    decisions: set.decisions,
    outcomes: outcomeSet.outcomes,
    recommendations,
    findings,
  };

  await writeFile(join(resolve(process.cwd(), OUT_DIR), 'experiences.json'), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`built ${OUT_DIR}/experiences.json`);
  console.log(
    `  ${cards.length} card(s) · ${payload._meta.counts.approved} approved · ${payload._meta.counts.outcomes} outcome(s) · ${payload._meta.counts.errors} error(s)`,
  );
}

async function main() {
  const packPath = resolve(process.cwd(), PACK_FILE);
  let pack;
  try {
    pack = await readYaml(packPath);
  } catch (error) {
    console.error(`无法读取方法包 ${PACK_FILE}：${error.message}`);
    process.exit(2);
  }

  let failed = failWith(lintPack(pack, PACK_FILE), PACK_FILE);

  const engagementFiles = await discoverEngagements();
  const engagementRecords = [];

  for (const file of engagementFiles) {
    const engagementPath = resolve(process.cwd(), file);
    let engagement;
    try {
      engagement = await readYaml(engagementPath);
    } catch (error) {
      console.error(`无法读取项目实例 ${file}：${error.message}`);
      process.exit(2);
    }

    const evidencePath = join(dirname(engagementPath), 'evidence', 'index.yaml');
    let evidence = null;
    if (existsSync(evidencePath)) {
      try {
        evidence = await readYaml(evidencePath);
      } catch (error) {
        console.error(`无法读取证据索引 ${evidencePath}：${error.message}`);
        process.exit(2);
      }
    }

    const evals = await loadEvals(dirname(engagementPath));
    const findings = lintEngagement(engagement, evidence, pack, {
      baseDir: evidence ? dirname(evidencePath) : dirname(engagementPath),
      evals,
    });
    if (failWith(findings, file)) failed = true;

    engagementRecords.push({
      file,
      schema_version: engagement.schema_version,
      engagement: engagement.engagement,
      stages: engagement.stages ?? [],
      artifacts: engagement.artifacts ?? [],
      metric_values: engagement.metric_values ?? [],
      metric_checks: checkMetricReproducibility(engagement, pack),
      use_case_intake: engagement.use_case_intake ?? null,
      acceptance: engagement.acceptance ?? null,
      evals,
      validation: {
        errors: findings.filter((finding) => finding.severity === 'error').length,
        warnings: findings.filter((finding) => finding.severity === 'warning').length,
        findings: findings.filter((finding) => finding.severity === 'warning').slice(0, 20),
      },
      claims: engagement.claims ?? [],
      evidence: evidence?.evidence ?? [],
    });
  }

  if (failed) process.exit(1);

  await buildKnowledge();
  await buildExperiences(pack.pack?.version ?? null);

  // 向量索引：缺模型或缺依赖时只告警，不阻断主构建（页面会回退到关键词检索）。
  if (process.env.SKIP_EMBED !== '1') {
    try {
      await buildEmbeddings({ quiet: true });
    } catch (error) {
      console.warn(`向量索引跳过：${error.message.split('\n')[0]}`);
    }
  }

  const generatedAt = new Date().toISOString();
  const packPayload = {
    _meta: {
      generated_at: generatedAt,
      source: PACK_FILE,
      schema_version: pack.schema_version,
      pack_version: pack.pack?.version ?? null,
      counts: {
        stages: pack.stages?.length ?? 0,
        gates: (pack.stages ?? []).reduce((total, stage) => total + (stage.gates?.length ?? 0), 0),
        methods: pack.methods?.length ?? 0,
        metrics: pack.metrics?.length ?? 0,
        evidence_types: pack.evidence_types?.length ?? 0,
        artifact_types: pack.artifact_types?.length ?? 0,
      },
    },
    ...pack,
  };

  const engagementPayload = {
    schema_version: 'fde.engagement-bundle/v1',
    _meta: {
      generated_at: generatedAt,
      source: ENGAGEMENTS_DIR,
      count: engagementRecords.length,
    },
    engagements: engagementRecords,
  };

  const outDir = resolve(process.cwd(), OUT_DIR);
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'method-pack.json'), `${JSON.stringify(packPayload, null, 2)}\n`, 'utf8');
  await writeFile(join(outDir, 'engagements.json'), `${JSON.stringify(engagementPayload, null, 2)}\n`, 'utf8');

  console.log(`built ${OUT_DIR}/method-pack.json`);
  console.log(`  pack ${pack.pack?.version ?? '?'} · ${packPayload._meta.counts.stages} stages · ${packPayload._meta.counts.gates} gates`);
  console.log(`built ${OUT_DIR}/engagements.json`);
  console.log(`  ${engagementRecords.length} engagement(s)`);
}

main().catch((error) => {
  console.error(error);
  process.exit(2);
});
