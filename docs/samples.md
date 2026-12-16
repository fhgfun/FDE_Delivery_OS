# 公开样例与十分钟导览

## 三篇公开笔记的来源与权利

公开知识样例只有以下三篇。它们都是依据公开来源独立撰写的**原创中文摘要与方法点评**，不是原文复制、全文镜像或逐段翻译。摘要中的交付建议不冒充来源机构的强制要求、产品承诺或效果证明。

| 样例 | 公开来源 | 摘要重点 |
| --- | --- | --- |
| `data/knowledge/samples/ai-governance.md` | NIST AIRC，[AI Risk Management Framework 1.0](https://airc.nist.gov/airmf-resources/airmf/0-ai-rmf-1-0/)，执行摘要发布于 2023-01-26 | Govern、Map、Measure、Manage 如何形成 AI 治理闭环，以及如何把可信特征转化为交付证据 |
| `data/knowledge/samples/enterprise-agent.md` | Anthropic，[Building effective agents](https://www.anthropic.com/research/building-effective-agents)，发布于 2024-12-19 | Workflow 与 Agent 的边界、路由和编排、工具接口设计，以及先用简单方案建立基线 |
| `data/knowledge/samples/fde-delivery.md` | Anthropic，[Claude Frontier Academy and the Frontier Deployed Engineer Residency](https://www.anthropic.com/news/claude-frontier-academy)，页面日期为 2026-10-02 | FDE 如何从真实业务命题、模拟部署、安全评审走到交接与实践评估 |

每篇 frontmatter 都保留 `source_url`、`source_title`、`source_publisher`、`content_mode: original_summary`、`usage_basis` 和 `license` 等字段。MIT 仅适用于本项目有权许可的摘要与代码，不替换原始资料的许可；NIST、Anthropic 或相应权利人保留原文和相关材料的权利。使用时应回到原始来源核对版本、语境和后续变化。

## 一个虚构项目

`data/engagements/demo-xinglan-retail/` 是唯一公开 engagement，且 `engagement.is_demo: true`。其中“XX零售”及所有业务事实、证据、指标、验收和评测均为虚构，用于演示：

- 八阶段交付和关卡证据如何关联；
- 用例准入、验收契约、指标复算和版本化评测如何组织；
- LINT-01～10 如何检查结构、证据和发布边界；
- 客户与公众两个只读展示如何按白名单生成。

它不代表真实客户、真实项目、真实业务价值或生产质量。虚构运行记录不能被引用为真实交付效果，也不能替代真实检索或现场验收。

## 一个空白模板

下面的命令按当前方法包生成空白项目骨架：

```bash
npm run intake:new -- my-project "示例项目" "示例组织" "demo-owner" "示例行业"
```

生成的 `engagement.yaml` 会钉住当前方法包版本，所有阶段为未开始、关卡为待处理，证据和成果为空；同时生成空证据索引、目录占位文件和本地 intake 子目录。除虚构 demo 外，用户 engagement 默认被 Git 忽略。公开贡献中只能使用合成内容，不得填入真实客户或个人材料。

## 约十分钟导览

首次 `npm install`、模型下载、构建和服务启动所需时间受网络与机器影响，不计入导览。先完成以下准备：

```bash
npm run build:data
npm run showcase
npm start
```

服务保持运行，打开 `http://127.0.0.1:4173`。`showcase` 默认把虚构 demo 的双受众文件写入 `dist/showcase/`。

### 0～2 分钟：确认证据边界

在 `#/` 查看唯一虚构项目，找到当前阶段、用例准入、验收目标和评测区域。先读虚构声明，区分“页面显示通过”和“已有可复核证据”，不要把演示数字当成真实业务结果。

### 2～4 分钟：沿方法包查看关卡

进入 `#/playbook`，选择一个阶段，查看其方法、关卡、证据类型、成果和指标定义。注意项目实例会钉住方法包版本；方法更新后，既有实例需要通过版本与发布校验，而不是自动继承结论。

### 4～6 分钟：核对来源和失败语义

进入 `#/source`，从一项关卡或结论追到证据索引，检查出处、引文、指标单位、时效与复算信息。再运行 `npm run lint` 和相关负向 fixture，观察“关卡虚过”“结论无出处”和版本漂移为何会被阻断。

### 6～8 分钟：检索三篇公开摘要

进入 `#/knowledge`，分别尝试以下问题：

1. 如何用 Govern、Map、Measure、Manage 建立可信 AI 治理闭环？
2. 企业 Agent 如何用编排器动态拆解任务并综合工作者结果？
3. 模拟部署如何演练输入缺失、工具失败、模型不确定、用户越权和人工接管？

本地向量接口可用时，结果应返回笔记片段、出处和小节；纯静态托管或接口不可用时会回退到关键词过滤。回退结果不能被记录为真实语义检索通过。完整真实检索验收使用 `npm run test:retrieval`，并保存实际响应。

### 8～10 分钟：比较双受众展示

分别打开 `dist/showcase/client/index.html` 与 `dist/showcase/public/index.html`，比较受众摘要、亮点、阶段、验收、指标和明确选择的报告。再检查两个 `snapshot.json` 与 `assets/`，确认没有另一受众的附件、源路径、原始证据或内部字段。

两个版本都是无密码、无有效期、无访问撤销能力的静态文件。`client` 只表示内容选择，不表示只有获授权客户能访问；获得文件或链接的人均可查看和转发。任何外发都必须重新进行内容和附件审查。

## 本地添加知识

将有权处理的 `.html`、`.htm`、`.md` 或 `.txt` 文件直接放在 `intake/` 根目录，再运行 `npm run knowledge` 或完整 `npm run build:data`。原文件、生成笔记、索引、向量缓存和 `public/data/` 都默认被 Git 忽略，但仍会保留在本机并可能进入静态构建。

也可以在知识库页面填写链接，由本地工作台服务端抓取后写入 `intake/`：只接受 `http/https`、HTML / Markdown / 纯文本，单次最大 5MB、15 秒超时，拒绝本机与内网地址并逐跳复验重定向。原始链接保存在同名 `.source.json` 旁车文件中，详情页会显示「打开原文」。静态 GitHub Pages 没有该接口，仅本地 `npm start` 可用。抓取内容同样需要确认你有权处理；遇到付费墙、登录页或站点条款限制时不要导入。

intake ID 只取决于 NFKC 规范化后的文件基本名 SHA-256 前 10 位，前缀为 `u-`。它不受正文、文件顺序或其他新增笔记影响；重命名会改变 ID，碰撞会报错。请勿公开私人环境生成的 `public/data/`，并先阅读 [隐私说明](privacy.md) 与 [安全说明](security.md)。
