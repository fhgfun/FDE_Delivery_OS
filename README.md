# FDE Delivery OS

[![CI](https://github.com/fhgfun/FDE_Delivery_OS/actions/workflows/ci.yml/badge.svg)](https://github.com/fhgfun/FDE_Delivery_OS/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%20%7C%2022-339933.svg)](package.json)

本地优先、证据驱动的企业 AI 应用交付工作台。它用八阶段方法包组织从痛点调研、用例准入、数据与架构到现场验证、上线和持续迭代的交付过程，并把阶段状态、关卡证据、指标复算、验收契约与评测记录放在同一条可核查链路中。

本仓库是公开开源版本：只保留公开方法内容、三篇基于公开资料撰写的原创中文摘要、一个完全虚构的演示项目，以及可按需生成的空白项目模板。虚构数据只能用于理解 schema、校验规则和界面，不能作为真实客户成果或生产质量证明。

### 适合谁 / 不适合谁

| 适合 | 不适合 |
| --- | --- |
| 要把 AI 用例从“想法”推到“现场可验收”的交付工程师 | 想要开箱即用的 Chatbot 或低代码平台 |
| 需要把证据、指标、验收契约留痕并复核的人 | 需要多租户、账号体系、在线协作的团队 |
| 想读一套可执行的方法包与校验规则（YAML + lint） | 只要一份方法论 PPT，不打算改数据文件 |
| 愿意跑本地 Node 服务、自己维护数据的人 | 只想点开网页就用、不愿安装环境的人 |

最小路径：线上[在线工作台](https://fhgfun.github.io/FDE_Delivery_OS/)看界面 → 本地 `npm install && npm start` 看完整能力 → 读 [样例与导览](docs/samples.md) 用十分钟走一遍架空项目。

### 界面预览

截图取自公开演示站（虚构项目 `XX零售集团`）：

| 交付驾驶舱 | 经验库 |
| --- | --- |
| ![交付驾驶舱](docs/assets/dashboard.png) | ![经验库](docs/assets/experience.png) |

截图里的「指标已过期」「3 项阻碍」是虚构项目时间点固定导致的结果，属于演示数据的预期表现，用来展示系统如何拦截过期证据，不是故障。

产品定位、用户与范围见 [产品需求](docs/prd.md)；信息架构、数据契约、接口与验收口径见 [技术规格](docs/spec.md)。

## 快速开始

### 在线查看（零安装）

[在线工作台](https://fhgfun.github.io/FDE_Delivery_OS/) 展示公开方法包、虚构项目和三篇公开摘要。它是只读静态版本，不提供上传、新建项目和语义检索 API；知识页使用关键词检索。首次启用方式见[自动构建与部署](#自动构建与部署)。

### 本地使用（两条命令）

要求 **Node.js 20 或 22 LTS**（支持范围 `>=20 <23`）。**Node.js 23 及更高版本（包括 Node.js 25）尚未支持**；仓库已启用 `engine-strict`，也可运行 `node scripts/check-runtime.mjs` 做前置检查。GitHub Actions 已在 Windows 与 macOS 的 Node.js 20/22 矩阵中实际运行并通过（见仓库 Actions 记录）；作者本机为 Windows + Node.js 22，未单独进行 macOS 手工验收，其他平台的测试结果不代表已完成人工验收。

在仓库根目录运行：

```bash
npm install
npm start
```

`npm start` 会自动校验并构建网站数据，然后启动服务。打开 `http://127.0.0.1:4173`；存在校验 error 时会停止，不会使用不完整的构建结果。

Windows 也可以双击 `start-windows.bat`。首次运行会检查 Node.js、安装依赖并构建数据，之后启动本地服务并打开浏览器；原始笔记和生成数据只保留在本机。

首次生成向量或启动服务预热模型时，可能从 `hf-mirror.com` 下载约 120 MB 的本地嵌入模型；可用 `HF_ENDPOINT` 更改模型镜像。模型缓存位于 `.cache/transformers/`。依赖安装也会访问包注册表，详见 [隐私说明](docs/privacy.md)。

开发时可使用 `npm run dev` 监听服务文件变化。贡献者与 CI 使用 `npm ci` 安装锁定依赖；修改 `data/` 或知识输入后可单独运行 `npm run build:data`。`PORT` 可覆盖端口，`HOST` 可覆盖监听地址；默认仅监听 `127.0.0.1`。不要把服务暴露到不受信任的网络：当前服务没有登录、密码或访问控制。

## 公开样例与十分钟导览

| 内容 | 位置或生成方式 | 边界 |
| --- | --- | --- |
| AI 治理原创中文摘要 | `data/knowledge/samples/ai-governance.md` | 基于 NIST AIRC 的 AI RMF 1.0 公开资料独立归纳 |
| 企业 Agent 原创中文摘要 | `data/knowledge/samples/enterprise-agent.md` | 基于 Anthropic 的 Building effective agents 独立归纳 |
| FDE 交付原创中文摘要 | `data/knowledge/samples/fde-delivery.md` | 基于 Anthropic 的 Claude Frontier Academy 公告独立归纳 |
| 虚构零售项目 | `data/engagements/demo-xinglan-retail/` | 客户称谓、事实、证据、指标和结论均为虚构 |
| 空白项目模板 | `npm run intake:new -- <slug> "<项目名称>"` | 生成未开始阶段、待处理关卡、空证据索引和空成果目录 |

三篇摘要不是原文复制或逐段翻译；原文及相关材料的权利仍归相应权利人。来源、使用依据和摘要许可记录在每篇 Markdown 的 frontmatter 中。完整来源清单与约十分钟的操作导览见 [样例与导览](docs/samples.md)。

新建完整空白模板时可提供组织、负责人和行业：

```bash
npm run intake:new -- my-project "示例项目" "示例组织" "demo-owner" "示例行业"
```

该命令会在 `data/engagements/my-project/` 和 `intake/my-project/` 创建本地骨架。不要使用真实客户或个人材料来填充公开仓库的样例。

## 本地知识与证据工作流

### 知识 intake

知识构建读取 `data/knowledge/samples/*.md`，以及直接放在 `intake/` 根目录的 `.html`、`.htm`、`.md` 和 `.txt` 文件。页面知识上传会先把文件写入本地 `intake/`，再在本地重建知识库与向量索引。HTML 会抽取正文文本，Markdown 和 TXT 会保留清洗后的文本。

页面还支持**从链接导入**：由本地工作台服务端抓取 `http/https` 页面，只接受 HTML、Markdown 与纯文本（单次最大 5MB、15 秒超时），拒绝本机与内网地址，并对重定向后的每一跳重新校验。抓取结果写入 `intake/`，原始链接记录在同名 `.source.json` 旁车文件中，进入索引后在详情里显示「打开原文」。静态 GitHub Pages 没有服务端接口，该入口只在本地 `npm start` 下可用。

```bash
npm run knowledge       # 重建笔记与知识索引
npm run embed           # 本地切块、嵌入并生成向量索引
npm run build:data      # 完整校验、知识构建和增量向量构建
```

- 知识清洗、嵌入和检索在当前机器执行，不调用第三方在线推理 API。
- intake 笔记 ID 为 `u-` 加文件基本名经 **NFKC 规范化后**的 SHA-256 前 10 位；正文变化、目录顺序变化或新增其他笔记不会改变既有 ID，重命名文件会改变 ID。规范化后发生碰撞会使构建失败。
- 公开样例使用 frontmatter 中的固定 ID，并必须包含来源和权利字段。
- `intake/<slug>/` 可用于整理项目材料，但知识构建不递归扫描子目录；项目证据和结论应整理到对应 engagement 的证据索引与结构化记录中。

### 方法包、项目实例与证据

方法的唯一内容源是 `data/method-pack.yaml`。项目实例位于 `data/engagements/<slug>/engagement.yaml`，证据索引位于该项目目录下的 `evidence/index.yaml`。项目实例钉住方法包版本，并记录关卡证据、结论出处、指标数值、准入与验收信息。

网站读取 `public/data/` 下编译后的 JSON；修改 `data/` 或知识输入后需重新运行 `npm run build:data`。向量构建失败时主构建可以保留关键词检索回退，但这不等于语义检索验收通过。

主要校验包括：

- LINT-01：方法包结构。
- LINT-02～05：关卡证据、结论出处、指标复算与方法版本漂移。
- LINT-06～07：用例准入与验收契约。
- LINT-08～10：评测完整性、失败聚类映射与发布回归门禁。

正负向 fixture、评测命令与发布证据要求见 [测试与发布验收](docs/testing.md)。

## 文件夹同步（可选）

材料如果本来就在某个目录里，可以用采集器一次性或持续同步进 `intake/`，省掉逐个上传。它只搬运文件和记录出处，**不写证据索引、不改关卡状态**。

```bash
# 先看会同步哪些文件（不写盘）
npm run collect:folder -- --root ./materials/my-project --slug my-project --dry-run

# 扫描一次
npm run collect:folder -- --root ./materials/my-project --slug my-project

# 驻留监听，目录变化时增量同步（Ctrl+C 退出）
npm run collect:folder -- --root ./materials/my-project --slug my-project --watch
```

规则：只收 `.html/.htm/.md/.txt`（单文件默认 5MB）；跳过隐藏文件与隐藏目录、依赖目录与符号链接；校验真实路径不越出根目录；同一文件内容变化时原地覆盖，不重复堆积；每个文件旁写 `.source.json` 记录相对路径、摘要与采集时间。同步后运行 `npm run build:data` 重建知识库。

边界：采集器不判断材料属于哪个项目或阶段，归类与判定仍要人改 YAML 完成。消息机器人同步（飞书 / 企业微信）等未实现方向记录在 [backlog](docs/backlog.md)。

## 示例经验卡与推荐

`data/experiences/cards.yaml` 提供三张**合成示例经验卡**，用于理解经验闭环的 schema、校验规则和推荐机制。它们全部标记 `demo: true`，来源为虚构项目 `demo-xinglan-retail`，不代表任何真实客户项目或真实业务收益。

| 卡片 | 状态 | 演示重点 |
| --- | --- | --- |
| `exp.demo-freeze-eval-before-tuning` | approved | 先冻结回归集再调优，指标达标不放行关卡 |
| `exp.demo-shadow-run-before-field` | approved | 进入现场验证前先做影子运行与人机对照 |
| `exp.demo-roi-as-hypothesis` | draft | 未审核卡不会出现在任何推荐里 |

```bash
npm run lint:experience                 # 校验证据引用、正文长度与公开边界
npm run experience:recommend -- --engagement <项目 slug> --stage stage.scenario-dev --tag eval-discipline
npm run experience:review -- --card <卡片 id> --verdict approve --by <审核人>
npm run experience:decide -- --card <卡片 id> --engagement <项目 slug> --decision adopt --reason "<理由>"
npm run experience:outcome -- --card <卡片 id> --engagement <项目 slug> --verdict effective --reason "<判断理由>" --evidence <证据 id>
```

规则：

- 只有 `status: approved` 且 `review.verdict: approve` 的卡片会被推荐；`draft`、`rejected`、`deprecated` 一律排除。
- **公开版只允许经验卡引用 `is_demo: true` 的虚构项目**（`EXP-26`），防止真实客户项目被带进公开仓库。
- 卡片必须显式声明 `demo: true`（`EXP-25`），正文有长度上限，且禁止绝对路径与私有标记。
- `approved` 卡必须声明 `validity.review_by` 与 `validity.expires_at`，可用 `bound_versions` 绑定方法包版本；`expires_at` 已过即报错并停止推荐（`EXP-21`），`review_by` 已过只提示（`EXP-22`），绑定版本不一致时提示并停止推荐（`EXP-23`）。用 `--now 2028-01-01` 可提前验证到期行为。
- 回填结果影响推荐排序（`data/experiences/outcomes.yaml`）：本项目曾判定无效的经验排最后；其余按平滑有效比例 `(有效+1)/(有效+无效+2)` 排序，样本量作为次级依据，无结论保持中性 0.50。结论少于 2 次标记 `low` 证据强度，`inconclusive` 不计入分母；累计 2 次以上无效且从未有效时提示复核（`EXP-24`）。
- 只有已审核且在该项目采纳过的经验才能回填效果，`verdict` 限 `effective`/`ineffective`/`inconclusive`，理由必填，历史只追加。
- 跨项目失效条件：判定 `ineffective` 时必须归因到受控维度（`model_change`、`corpus_scale`、`latency_budget`、`data_quality`、`team_capacity`、`regulatory`、`tooling_change`、`other`）并写明具体说明（`EXP-27`～`EXP-29`）。同一维度在多个项目出现时合并计数。
- 推荐时用 `--trait` 声明当前项目情境；命中已知失效维度则降到最后并说明原因。**只做显式匹配，不按行业或阶段自动推断**，避免造出假因果。
- 推荐只输出卡片与证据 id，写入 `data/experiences/recommendations/<slug>.yaml` 并标记 `gate_effect: none`；该目录是生成产物，不入库。
- 经验不能修改方法包，也不能让关卡通过；采纳与驳回追加到 `data/experiences/decisions.yaml`，历史不可覆盖。

由于公开仓库只有一个虚构项目，而**来源项目不会推荐自己的经验**，对 `demo-xinglan-retail` 执行推荐会返回 0 条。想看效果可先 `npm run intake:new` 建一个空白项目，再对它执行推荐。

工作台侧栏的**经验库**（`#/experience`）读取 `npm run build:data` 编译出的 `public/data/experiences.json`，只读展示卡片状态、有效期、审核信息、采纳留痕、效果回填与「推荐为空」的具体原因。页面不写 YAML：审核、采纳与回填仍然只能用上面的 CLI 命令完成。

## 用户数据与公开边界

`.gitignore` 默认保护本地依赖、环境变量、实际 MCP 配置、原始材料、生成知识和用户项目：

- `intake/`、`public/data/`、`dist/`、`.cache/`、`.env` 和 `.trae/mcp.json` 不入库。
- `data/engagements/*` 下的用户项目默认不入库，仅取反保留 `demo-xinglan-retail` 目录及其公开演示内容。
- `data/knowledge/notes/`、`data/knowledge/index.yaml` 和 `data/knowledge/embedding-cache.json` 等生成产物不入库；公开原创摘要源文件保留在 `data/knowledge/samples/`。

**Git 忽略不等于脱敏，也不会自动取消跟踪已入库文件。尤其不要公开、复制或部署私人工作环境中的 `public/data/`：其中可能包含 intake 清洗后的完整知识正文、项目事实、证据和向量索引。** 公开发布前应仅从已审查的公开输入重新构建，并检查最终包，而不是假定目录名或忽略规则能替代人工审查。

浏览器中的交互状态保存在当前浏览器的 `localStorage`；知识上传和新建项目等本地 API 会写入本机目录。更多数据位置、网络行为和清理边界见 [隐私说明](docs/privacy.md)。

## 双受众成果展示

默认命令为虚构 demo 同时构建客户受众与公众受众两套静态文件：

```bash
npm run showcase
```

输出分别位于 `dist/showcase/client/` 和 `dist/showcase/public/`。也可显式执行等价命令：

```bash
node scripts/build-showcase.mjs --engagement demo-xinglan-retail --output dist/showcase
```

只构建一个受众时：

```bash
node scripts/build-showcase.mjs --engagement demo-xinglan-retail --audience client
node scripts/build-showcase.mjs --engagement demo-xinglan-retail --audience public
```

展示构建使用字段白名单，按受众选择摘要、亮点和成果，并将本地成果复制到各自独立的 `assets/`。公众受众的阶段、验收与指标必须显式开启；未声明受众的成果默认仅进入客户版本。静态页不依赖本地 API，不接受 `javascript:`、`data:` 或 `file:` 成果链接。

**`client` 和 `public` 只是内容视图，不是权限系统。生成的展示没有密码、有效期或访问撤销能力；任何获得文件或链接的人都能查看和转发。不得把客户版当作机密分享方案，公开前仍须逐页、逐附件核查。** 详见 [安全说明](docs/security.md)。

虚构 demo（`demo-xinglan-retail`）的**公众受众页**已随 CI 发布到 GitHub Pages：

- 展示页：<https://fhgfun.github.io/FDE_Delivery_OS/showcase/>
- 早期独立站点（已归档，只读保留）：<https://fhgfun.github.io/fde-showcase/>

该站点只包含 `public` 受众内容；客户受众页不对外发布，需要时以静态包单独交付。站点没有访问控制，可能被搜索引擎收录，因此只适合放虚构或已脱敏的内容。

## 测试与验收

```bash
npm run test:oss        # Node 运行时、开源契约、知识稳定 ID、双受众展示及扩展安全测试
npm run lint            # 方法包与全部项目实例
node --check server.js  # 服务入口语法检查
npm run test:retrieval  # 真实本地向量与实际 HTTP 检索验收
```

`test:oss` 包含运行时版本测试和 `showcase-extended.test.mjs`，不会因为 mock 或静态快照通过而替代真实检索。`test:retrieval` 会先检查 Node.js 版本，再依次重建知识和嵌入并运行真实检索脚本，可能访问模型镜像；其 Top1、小节命中和原始响应只能以实际运行结果为准，不能由文档或其他测试推定。本地默认镜像为 `hf-mirror.com`，CI 中通过 `HF_ENDPOINT=https://huggingface.co` 覆盖，因为 GitHub runner 位于境外。

CI 把真实检索拆成独立任务（Windows/macOS × Node.js 22，带模型缓存，任务超时 12 分钟）：它失败会让 CI 变红，但**不阻断 Pages 静态发布**——发布内容只由 lint、fixture、`test:oss` 和构建步骤把关。因此「Pages 已发布」不等于「真实检索已通过」，两者必须分别查看。

数据变更至少运行 `npm run lint`、`npm run build:data` 和相关测试。贡献流程、测试先行要求与禁止提交内容见 [贡献指南](CONTRIBUTING.md)。

> 跑 `npm run lint` 时会看到虚构项目上 3 条 `LINT-03` 指标过期告警：演示数据的时间点是固定的，跑得越晚过期越久，这是**预期现象**，也是这条规则要表达的东西——过期指标不能拿来支撑决策。它不是缺陷，不需要为了消除告警去改演示数据的时间。

## MCP 知识服务

仓库仅提供不含绝对路径的 `.trae/mcp.example.json`，实际 `.trae/mcp.json` 被 Git 忽略。复制示例后，在仓库根目录由 Trae 重新加载 MCP：

```bash
cp .trae/mcp.example.json .trae/mcp.json
```

也可直接启动 stdio 服务：

```bash
npm run mcp:knowledge
```

服务提供知识、方法、关卡、项目与评测查询工具。自测命令：

```bash
node scripts/mcp-knowledge-server.mjs --selftest
node scripts/mcp-knowledge-server.mjs --eval-selftest
```

MCP 继承本地知识库的内容边界；配置、日志和检索内容不得被当作可公开材料直接提交。

## 页面与静态部署

| 路径 | 模块 |
| --- | --- |
| `#/` | 交付驾驶舱：现场焦点、下一步动作、流程与关卡、风险与阻塞、准入、验收、最近变化（评测 / 指标 / 交付物 / 结论可开关） |
| `#/playbook` | 方法库 |
| `#/source` | 事实源与校验 |
| `#/knowledge` | 知识与检索 |
| `#/experience` | 经验库：示例卡、推荐与采纳留痕 |

### 交付驾驶舱

驾驶舱只读 `public/data/*.json`，按「现场工程师当天要做的判断」组织，而不是按数据表罗列：

- **现在在哪**：当前阶段序号与名称、阶段进度、方法包给该阶段写的目标、本阶段应交的产物。
- **卡在哪**：校验错误、失败关卡、不可复算指标、未签认或未锁定的验收契约、未评定的用例准入、未关闭缺口，按高/中/低排序。
- **下一道关卡**：下一道待完成关卡的名称与所需证据类型，以及本阶段还剩几道。
- **下一步动作**：从上述数据推出的待办，每条给出理由和要改的文件（例如「补齐关卡：验收目标已签认 → 需要证据：验收纪要 → `stages[].gates`」）。
- **KPI**：当前阶段、关卡通过率、证据与交付物数量、阻塞项数量。

右上角「视图」可以开关 9 个模块（流程与关卡、风险与阻塞、用例准入、验收契约、最近变化、版本化评测、指标与复算、交付物、结论与出处），并在「舒适 / 紧凑」之间切换密度；选择只存在浏览器 `localStorage`（`fde.dash.view`），刷新和换项目都保留。

页面没有任何「点一下就让关卡通过」的入口：关卡状态只来自 YAML 与 lint 结果，推进方式是改 `data/` 后运行 `npm run lint && npm run build:data`。

### 项目新建与删除（仅本地）

左上角项目选择器提供两个写操作，只在本地 `npm start` 下可用；静态 GitHub Pages 没有这些接口，页面会明确提示「只能浏览」。

- **新建**：生成 8 阶段 38 关卡骨架与 `evidence/`、`deliverables/`、`intake/<slug>/`，随后自动校验并编译。前端会核对返回的项目 id 是否真的出现在编译产物中，缺失就报错并提示重跑 `npm run build:data`，不会静默成功。
- **删除**：要求输入项目标识二次确认；服务端把 `data/engagements/<slug>/` 与 `intake/<slug>/` 移到 `data/engagements/.trash/<slug>-<时间戳>/` 后重新编译。不是硬删，把目录搬回并重跑构建即可恢复。公开仓库里的虚构样例删除后需要重新 `git checkout` 才能恢复。

前端使用原生 HTML、CSS 和 JavaScript ES Modules，服务入口使用 Node.js 内置 HTTP 模块。`public/` 可作为静态目录托管，但静态托管没有上传、新建项目、删除项目和语义检索 API；知识页会回退到关键词过滤。静态部署前必须重新审查全部生成 JSON 和附件，不能发布私人工作环境的 `public/data/`。

## 自动构建与部署

`.github/workflows/ci.yml` 会先完成 Windows、macOS 与 Node.js 20/22 的完整测试矩阵，再从 `main` 分支自动发布 GitHub Pages，无需个人访问令牌：

- 站点根目录：公开工作台、方法包、虚构项目与公开摘要。
- `/showcase/`：仅 `public` 受众的虚构成果展示；`client` 受众文件不会进入 Pages 构建包。
- 静态部署跳过本地向量索引，不发布模型缓存、原始材料或本地 API。

首次启用只需在仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。之后推送到 `main`，或在 Actions 手工运行 CI，即可自动构建和部署；测试失败时不会发布。部署地址由 Actions 的 `pages` 任务输出。

## 限制

- 这是交付组织与证据核查工具，不是自动证明业务价值、合规或生产质量的系统。
- 唯一项目是虚构演示；模拟评测、签到式文档或界面状态不能替代真实现场证据。
- 本地服务没有身份认证、密码、TLS、分享有效期或访问撤销能力，默认回环监听不是完整安全方案。写接口只接受本机页面：带跨站 `Origin` 的请求返回 403，但这只是降低被任意网页驱动的风险，不是权限系统。
- 语义检索依赖本地模型和生成索引；未建索引、模型不可用或纯静态托管时只能使用能力受限的回退。
- 白名单和危险 URL 校验只能降低风险，不能识别文本、图片、PDF 或视频中所有敏感和危险内容。
- 首版未提供通用 LLM API 配置、密钥托管或在线模型调用；本地嵌入检索不需要 LLM API Key，也不要求用户把密钥填入公开仓库。
- 真实检索、真实项目影子运行和发布回归必须分别执行并留证；其他测试通过不代表这些验收已经完成。

## 作者与许可

作者：**Fang Honggang**。

本项目以 [MIT License](LICENSE) 发布。公开摘要所引用的原始资料不属于本项目再许可范围，其权利归相应权利人所有。

安全问题的报告方式、支持版本与已知边界见 [安全策略](SECURITY.md)；运行时依赖、嵌入模型与公开摘要的来源许可见 [第三方组件与许可](THIRD-PARTY.md)。
