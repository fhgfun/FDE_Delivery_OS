#!/usr/bin/env node
// 新建项目实例骨架：钉住当前方法包版本，所有阶段/关卡置为未开始。
// 用法：npm run intake:new -- <slug> "<项目名称>" ["客户名"] ["负责人"] ["行业"]
// 原始材料放到 intake/<slug>/；结构化的证据与结论写入 data/engagements/<slug>/。

import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import YAML from 'yaml';

const [slug, name, clientArg, ownerArg, industryArg] = process.argv.slice(2);

if (!slug || !name) {
  console.error('用法：npm run intake:new -- <slug> "<项目名称>" ["客户名"] ["负责人"]');
  process.exit(2);
}
if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
  console.error('slug 只能包含小写字母、数字和连字符，且以字母或数字开头');
  process.exit(2);
}

const targetDir = resolve(process.cwd(), 'data/engagements', slug);
if (existsSync(targetDir)) {
  console.error(`项目实例已存在：data/engagements/${slug}`);
  process.exit(1);
}

const pack = YAML.parse(await readFile(resolve(process.cwd(), 'data/method-pack.yaml'), 'utf8'));
const packVersion = pack?.pack?.version;
const stages = Array.isArray(pack?.stages) ? pack.stages : [];
if (!packVersion || stages.length === 0) {
  console.error('无法读取方法包版本或阶段，请先检查 data/method-pack.yaml');
  process.exit(2);
}

const today = new Date().toISOString().slice(0, 10);
const client = clientArg || name;
const owner = ownerArg || 'fde-lead';

const engagement = {
  schema_version: 'fde.engagement/v1',
  engagement: {
    id: `eng.${slug}`,
    name,
    client,
    industry: industryArg || '未填行业',
    owner,
    status: 'planning',
    is_demo: false,
    started_at: today,
    method_pack: {
      id: pack.pack.id,
      version: packVersion,
    },
    current_stage: stages[0].id,
  },
  stages: stages.map((stage) => ({
    id: stage.id,
    status: 'not-started',
    gates: (stage.gates ?? []).map((gate) => ({
      gate_id: gate.id,
      status: 'pending',
      evidence: [],
    })),
  })),
  use_case_intake: {
    verdict: 'not_assessed',
    solution_route: 'undecided',
    assessed_at: null,
    assessed_by: null,
    checkpoints: {
      agent_shaped: null,
      ready_to_build: null,
    },
    gaps: [],
  },
  acceptance: null,
  artifacts: [],
  metric_values: [],
  claims: [],
};

const evidenceIndex = {
  schema_version: 'fde.evidence-index/v1',
  evidence: [],
};

await mkdir(resolve(targetDir, 'evidence/files'), { recursive: true });
await mkdir(resolve(targetDir, 'deliverables'), { recursive: true });
await writeFile(resolve(targetDir, 'engagement.yaml'), YAML.stringify(engagement, { lineWidth: 0 }), 'utf8');
await writeFile(resolve(targetDir, 'evidence/index.yaml'), YAML.stringify(evidenceIndex, { lineWidth: 0 }), 'utf8');
await writeFile(resolve(targetDir, 'evidence/files/.gitkeep'), '', 'utf8');
await writeFile(resolve(targetDir, 'deliverables/.gitkeep'), '', 'utf8');

const intakeDir = resolve(process.cwd(), 'intake', slug);
await mkdir(intakeDir, { recursive: true });
await writeFile(resolve(intakeDir, '.gitkeep'), '', 'utf8');

console.log(`created data/engagements/${slug}/engagement.yaml`);
console.log(`created data/engagements/${slug}/evidence/index.yaml`);
console.log(`created intake/${slug}/`);
console.log('\n下一步：');
console.log('  0. 先完成用例准入：填写 use_case_intake，登记 evidence.use_case_intake');
console.log(`  1. 把原始材料放进 intake/${slug}/`);
console.log('  2. 用 Trae 抽取证据与结论，补全 engagement.yaml 和 evidence/index.yaml');
console.log('  3. npm run lint && npm run build:data');
