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
