import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// 全部内容均为原创合成测试数据，不来自任何真实笔记或真实项目。
export const SAMPLE_FIXTURES = {
  'ai-governance.md': `---
id: sample-ai-governance
title: AI 治理的合成观察
category: AI 治理
source_url: https://example.com/insights/ai-governance
source_title: 合成 AI 治理资料索引
source_publisher: Example Synthetic Institute
content_mode: original_summary
usage_basis: 合成 fixture，仅用于验证原创中文摘要与来源权利元数据
license: MIT
---
AI 治理需要把责任边界、人工复核、风险分级和运行审计放在同一条交付链路中。本摘要完全为测试而原创，以虚构情境说明治理要求如何转化为可检查的工作项，不包含任何真实客户资料或来源正文。
`,
  'enterprise-agent.md': `---
id: sample-enterprise-agent
title: 企业 Agent 数字化的合成摘要
category: 企业 Agent 与数字化
source_url: https://example.com/insights/enterprise-agent
source_title: 合成企业数字化资料索引
source_publisher: Example Synthetic Institute
content_mode: original_summary
usage_basis: 合成 fixture，仅用于验证原创中文摘要与来源权利元数据
license: MIT
---
企业 Agent 的数字化落地应先明确业务入口、工具权限和异常接管方式，再用可追溯指标验证实际收益。本摘要完全为测试而原创，所有场景均为虚构，重点呈现从流程梳理到持续评测的关系，不复制任何真实笔记。
`,
  'fde-delivery.md': `---
id: sample-fde-delivery
title: FDE 交付方法的合成摘要
category: FDE 交付
source_url: https://example.com/insights/fde-delivery
source_title: 合成 FDE 方法资料索引
source_publisher: Example Synthetic Institute
content_mode: original_summary
usage_basis: 合成 fixture，仅用于验证原创中文摘要与来源权利元数据
license: MIT
---
FDE 交付强调工程人员贴近业务现场，把问题定义、数据接入、原型验证和上线复盘连成闭环。本摘要完全为测试而原创，用虚构步骤说明阶段证据与验收指标如何互相支撑，不代表任何真实项目经验或客户结论。
`,
};

export const INTAKE_FIXTURES = {
  'alpha-note.md': `# 合成流程观察

这是一篇用于测试稳定 ID 的原创虚构笔记。流程负责人先记录问题，再核对输入与输出，最后安排人工复核。

字数变化不应改变由规范化文件名计算出的标识。
`,
  'beta-note.html': `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>合成 HTML 笔记</title></head>
<body>
  <h1>合成验收记录</h1>
  <p>合成验收记录需要保留可追溯的核查步骤，并区分自动检查与人工确认。</p>
  <p>所有名称和结论均为测试虚构内容，不对应真实项目。</p>
</body>
</html>
`,
  'gamma-note.txt': `合成文本笔记：演示环境仅使用虚构数据。
构建顺序与新增文件不应影响这篇笔记的稳定标识。
`,
};

export async function writeKnowledgeFixtures(cwd) {
  const sampleDirectory = join(cwd, 'data', 'knowledge', 'samples');
  const intakeDirectory = join(cwd, 'intake');
  await Promise.all([
    mkdir(sampleDirectory, { recursive: true }),
    mkdir(intakeDirectory, { recursive: true }),
  ]);
  for (const [name, content] of Object.entries(SAMPLE_FIXTURES)) {
    await writeFile(join(sampleDirectory, name), content, 'utf8');
  }
  for (const [name, content] of Object.entries(INTAKE_FIXTURES)) {
    await writeFile(join(intakeDirectory, name), content, 'utf8');
  }
}
