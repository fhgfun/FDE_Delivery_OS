#!/usr/bin/env node
// 经验闭环命令行（公开版，仅使用虚构示例）
//   node scripts/experience-cli.mjs lint
//   node scripts/experience-cli.mjs recommend --engagement demo-xinglan-retail [--stage <id>] [--tag <tag>] [--json]
//   node scripts/experience-cli.mjs review --card <id> --verdict approve|reject [--by <name>] [--note <text>]
//   node scripts/experience-cli.mjs decide --card <id> --engagement <slug> --decision adopt|reject --reason <text>
//
// 所有子命令都支持 --workspace <dir>，便于在测试工作区验证而不触碰仓库数据。

import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import process from 'node:process';
import YAML from 'yaml';

import {
  loadEngagementContext,
  loadExperienceSet,
  loadStageIds,
  recommendExperiences,
  recordDecision,
  reviewCard,
  validateCards,
} from './experience.mjs';

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = { tags: [] };
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    if (key === 'json') {
      options.json = true;
      continue;
    }
    const value = rest[index + 1];
    if (value === undefined || value.startsWith('--')) {
      options[key] = true;
      continue;
    }
    index += 1;
    if (key === 'tag') options.tags.push(...value.split(',').map((item) => item.trim()).filter(Boolean));
    else options[key] = value;
  }
  return { command, options };
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  const workspace = options.workspace ? resolve(String(options.workspace)) : resolve(process.cwd());

  if (!command || command === 'help') {
    console.log('用法：lint | recommend | review | decide，均可加 --workspace <dir>');
    return 0;
  }

  const experienceSet = await loadExperienceSet(workspace);
  const engagements = await loadEngagementContext(workspace);
  const stageIds = await loadStageIds(workspace);

  if (command === 'lint') {
    const result = validateCards(experienceSet, { stageIds, engagements });
    const errors = result.findings.filter((item) => item.severity === 'error');
    const warnings = result.findings.filter((item) => item.severity !== 'error');
    if (options.json) {
      console.log(JSON.stringify({ ok: result.ok, findings: result.findings }, null, 2));
    } else {
      console.log(`经验卡校验：${experienceSet.cards.length} 张`);
      for (const item of result.findings) {
        console.log(`${item.severity === 'error' ? 'ERROR' : 'WARN'} ${item.rule_id} ${item.path}: ${item.message}`);
      }
      if (result.findings.length === 0) console.log('ok');
      else console.log(`${errors.length} error(s), ${warnings.length} warning(s)`);
    }
    return result.ok ? 0 : 1;
  }

  if (command === 'recommend') {
    const slug = options.engagement ? String(options.engagement) : null;
    const engagement = engagements.find((item) => item.slug === slug || item.id === slug);
    if (!engagement) {
      console.error(`找不到项目实例：${slug ?? '(未指定 --engagement)'}`);
      return 2;
    }
    const context = {
      engagementId: engagement.id,
      stageId: options.stage ? String(options.stage) : engagement.current_stage,
      tags: options.tags,
      industries: options.industry ? [String(options.industry)] : [engagement.industry].filter(Boolean),
    };
    const matched = recommendExperiences(experienceSet.cards, context);
    const snapshot = {
      schema_version: 'fde.experience-recommendations/v1',
      generated_at: new Date().toISOString(),
      engagement: engagement.id,
      context,
      gate_effect: 'none',
      matched,
      note: '推荐只影响阅读顺序，不修改关卡状态，也不写入项目实例。',
    };

    const outDir = join(workspace, 'data', 'experiences', 'recommendations');
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, `${slug}.yaml`), YAML.stringify(snapshot, { lineWidth: 0 }), 'utf8');

    if (options.json) {
      console.log(JSON.stringify(snapshot, null, 2));
      return 0;
    }

    console.log(`项目：${engagement.id} · 阶段 ${context.stageId ?? '未指定'}`);
    console.log(
      `候选经验：${experienceSet.cards.length} 张（其中已审核 ${experienceSet.cards.filter((card) => card.status === 'approved').length} 张）`,
    );
    if (matched.length === 0) {
      console.log('本次没有可推荐经验：未审核、不匹配或来源项目自身。');
    } else {
      matched.forEach((card, index) => {
        console.log(`\n${index + 1}. ${card.id} · ${card.title}`);
        console.log(`   为什么：${card.why.join('；')}`);
        console.log(`   做法：${card.practice}`);
        console.log(`   边界：${card.limits.join('；')}`);
        console.log(`   出处：${card.source.engagement} · ${card.source.evidence.join(', ')}`);
      });
    }
    console.log(`\n快照已写入 data/experiences/recommendations/${slug}.yaml（gate_effect: none）`);
    return 0;
  }

  if (command === 'review') {
    const cardsPath = join(workspace, 'data', 'experiences', 'cards.yaml');
    if (!existsSync(cardsPath)) {
      console.error('缺少 data/experiences/cards.yaml');
      return 2;
    }
    const result = await reviewCard(cardsPath, {
      card_id: options.card,
      verdict: options.verdict,
      reviewed_by: options.by || 'local-owner',
      reviewed_at: options.at || new Date().toISOString().slice(0, 10),
      note: options.note,
    });
    console.log(`已审核 ${result.card_id} → ${result.status}`);
    return 0;
  }

  if (command === 'decide') {
    const entry = await recordDecision(
      join(workspace, 'data', 'experiences', 'decisions.yaml'),
      {
        card_id: options.card,
        engagement: options.engagement,
        decision: options.decision,
        reason: options.reason,
        by: options.by,
      },
      { cards: experienceSet.cards },
    );
    console.log(`${entry.card_id} · ${entry.decision} · ${entry.engagement} · ${entry.at}`);
    return 0;
  }

  console.error(`未知子命令：${command}`);
  return 2;
}

main()
  .then((code) => process.exit(code ?? 0))
  .catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
