#!/usr/bin/env node
// 经验闭环命令行（本地私有版）
//   node scripts/experience-cli.mjs lint
//   node scripts/experience-cli.mjs recommend --engagement <slug> [--stage <id>] [--tag <tag>] [--industry <name>] [--json]
//   node scripts/experience-cli.mjs review --card <id> --verdict approve|reject [--by <name>] [--note <text>]
//   node scripts/experience-cli.mjs decide --card <id> --engagement <slug> --decision adopt|reject --reason <text>
//   node scripts/experience-cli.mjs outcome --card <id> --engagement <slug> --verdict effective|ineffective|inconclusive --reason <text> [--evidence ev.a,ev.b]
//
// 所有子命令都支持 --workspace <dir>，便于在 fixture 工作区验证而不触碰真实项目。

import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import process from 'node:process';
import YAML from 'yaml';

import {
  loadEngagementContext,
  loadExperienceSet,
  loadMethodPackVersion,
  loadStageIds,
  recommendExperiences,
  recordDecision,
  reviewCard,
  validateCards,
} from './experience.mjs';
import { loadOutcomes, recordOutcome, validateOutcomes } from './experience-outcome.mjs';

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = { tags: [], traits: [], failures: [] };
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
    else if (key === 'trait') options.traits.push(...value.split(',').map((item) => item.trim()).filter(Boolean));
    else if (key === 'failure') options.failures.push(value);
    else options[key] = value;
  }
  return { command, options };
}

const root = resolve(process.cwd());

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  const workspace = options.workspace ? resolve(String(options.workspace)) : root;

  if (!command || command === 'help') {
    console.log('用法：lint | recommend | review | decide | outcome，均可加 --workspace <dir>');
    return 0;
  }

  const experienceSet = await loadExperienceSet(workspace);
  const engagements = await loadEngagementContext(workspace);
  const stageIds = await loadStageIds(workspace);
  const methodPackVersion = await loadMethodPackVersion(workspace);
  const nowIso = options.now ? String(options.now) : new Date().toISOString();
  const outcomeSet = await loadOutcomes(workspace);

  if (command === 'lint') {
    const cardResult = validateCards(experienceSet, {
      stageIds,
      engagements,
      now: nowIso,
      methodPackVersion,
    });
    const outcomeResult = validateOutcomes(outcomeSet, {
      cards: experienceSet.cards,
      decisions: experienceSet.decisions,
      engagements,
    });
    const findings = [...cardResult.findings, ...outcomeResult.findings];
    const ok = cardResult.ok && outcomeResult.ok;
    const errors = findings.filter((item) => item.severity === 'error');
    const warnings = findings.filter((item) => item.severity !== 'error');
    if (options.json) {
      console.log(JSON.stringify({ ok, findings }, null, 2));
    } else {
      console.log(`经验卡校验：${experienceSet.cards.length} 张，效果回填：${outcomeSet.outcomes.length} 条`);
      for (const item of findings) console.log(`${item.severity === 'error' ? 'ERROR' : 'WARN'} ${item.rule_id} ${item.path}: ${item.message}`);
      if (findings.length === 0) console.log('ok');
      else console.log(`${errors.length} error(s), ${warnings.length} warning(s)`);
    }
    return ok ? 0 : 1;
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
      methodPackVersion,
      now: nowIso,
      outcomes: outcomeSet.outcomes,
      traits: options.traits,
    };
    const matched = recommendExperiences(experienceSet.cards, context);
    const snapshot = {
      schema_version: 'fde.experience-recommendations/v1',
      generated_at: new Date().toISOString(),
      engagement: engagement.id,
      context,
      gate_effect: 'none',
      matched,
      note: '推荐只影响阅读顺序，不修改关卡状态，也不写入项目实例；已过期或绑定版本不一致的经验不会出现在结果里。',
    };

    const outDir = join(workspace, 'data', 'experiences', 'recommendations');
    await mkdir(outDir, { recursive: true });
    const outPath = join(outDir, `${slug}.yaml`);
    await writeFile(outPath, YAML.stringify(snapshot, { lineWidth: 0 }), 'utf8');

    if (options.json) {
      console.log(JSON.stringify(snapshot, null, 2));
      return 0;
    }

    console.log(`项目：${engagement.id} · 阶段 ${context.stageId ?? '未指定'}`);
    console.log('排序依据：本项目历史回填 → 平滑有效比例 → 样本量（小样本只作参考）');
    console.log(`候选经验：${experienceSet.cards.length} 张（其中已审核 ${experienceSet.cards.filter((card) => card.status === 'approved').length} 张）`);
    if (matched.length === 0) {
      console.log('本次没有可推荐经验：未审核、不匹配、已过期、绑定版本漂移或来源项目自身。');
    } else {
      matched.forEach((card, index) => {
        console.log(`\n${index + 1}. ${card.id} · ${card.title}`);
        console.log(`   为什么：${card.why.join('；')}`);
        console.log(`   做法：${card.practice}`);
        console.log(`   边界：${card.limits.join('；')}`);
        console.log(`   出处：${card.source.engagement} · ${card.source.evidence.join(', ')}`);
        console.log(
          `   有效期：复核 ${card.validity?.review_by ?? '未声明'} · 失效 ${card.validity?.expires_at ?? '未声明'}` +
            (card.validity?.review_due ? ' · 已到复核期限' : ''),
        );
        const outcome = card.outcome ?? {};
        console.log(
          outcome.decided > 0
            ? `   回填：${outcome.effective} 有效 / ${outcome.ineffective} 无效 · 排序分 ${outcome.score} · 证据强度 ${outcome.confidence}`
            : `   回填：暂无结论 · 排序分 ${outcome.score ?? '0.500'}（中性）`,
        );
        if ((outcome.failure_conditions ?? []).length > 0) {
          console.log(
            `   已知失效条件：${outcome.failure_conditions
              .map((item) => `${item.dimension}（${item.count} 次）${item.detail ? `：${item.detail}` : ''}`)
              .join('；')}`,
          );
        }
        if (card.condition_match) console.log('   注意：当前项目情境命中已知失效条件，已降到最后');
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
      reviewed_by: options.by || process.env.FDE_OWNER || 'local-owner',
      reviewed_at: options.at || new Date().toISOString().slice(0, 10),
      note: options.note,
    });
    console.log(`已审核 ${result.card_id} → ${result.status}`);
    return 0;
  }

  if (command === 'decide') {
    const target = engagements.find((item) => item.slug === options.engagement || item.id === options.engagement);
    if (!target) {
      console.error(`找不到项目实例：${options.engagement ?? '(未指定 --engagement)'}`);
      return 2;
    }
    const decisionsPath = join(workspace, 'data', 'experiences', 'decisions.yaml');
    const entry = await recordDecision(
      decisionsPath,
      {
        card_id: options.card,
        engagement: target.id,
        decision: options.decision,
        reason: options.reason,
        by: options.by,
      },
      { cards: experienceSet.cards },
    );
    console.log(`${entry.card_id} · ${entry.decision} · ${entry.engagement} · ${entry.at}`);
    return 0;
  }

  if (command === 'outcome') {
    const target = engagements.find((item) => item.slug === options.engagement || item.id === options.engagement);
    if (!target) {
      console.error(`找不到项目实例：${options.engagement ?? '(未指定 --engagement)'}`);
      return 2;
    }
    const entry = await recordOutcome(
      join(workspace, 'data', 'experiences', 'outcomes.yaml'),
      {
        card_id: options.card,
        engagement: target.id,
        verdict: options.verdict,
        reason: options.reason,
        evidence: typeof options.evidence === 'string'
          ? options.evidence.split(',').map((item) => item.trim()).filter(Boolean)
          : [],
        failure_conditions: options.failures.map((item) => {
          const [dimension, ...rest] = String(item).split('|');
          return { dimension: (dimension ?? '').trim(), detail: rest.join('|').trim() };
        }),
        by: options.by,
      },
      { cards: experienceSet.cards, decisions: experienceSet.decisions },
    );
    console.log(`${entry.card_id} · ${entry.engagement} · ${entry.verdict} · ${entry.recorded_at}`);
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
