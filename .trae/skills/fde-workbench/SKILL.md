---
name: fde-workbench
description: 操作 FDE 交付工作台，包括材料入库重建知识库、向量语义检索、方法包与项目实例校验、周报汇总。当用户要导入笔记、检索背景知识、检查关卡证据或生成交付周报时使用。不做前端页面改版。
---

# FDE 工作台

本仓库是通用开源 FDE 交付工作台：`data/` 存结构化事实，`intake/` 存原始材料（不入库），`public/` 是页面，`server.js` 是本地服务（端口 4173）。默认演示项目为 `demo-xinglan-retail`，其中业务事实、证据、指标与结论均为虚构数据。

## 操作原则

- 只改 `data/`、`intake/`、`scripts/` 与页面源码；`public/data/*.json` 是构建产物，不手改。
- 每次改 `data/` 后必须跑 `npm run build:data`，它会先 lint 再编译，失败即停止。
- 所有结论必须能追溯到证据；不编造指标值、客户名或项目结果。
- 输出用中文；回答里给出可点击的文件路径。

## 1. 材料入库

1. 原始文件只放 `intake/`，支持 `.html`（Evernote 导出）、`.md`、`.txt`。
2. 运行 `npm run build:data`：重建 `data/knowledge/`、`public/data/knowledge*.json`，并增量更新向量索引。
3. 首次或模型缺失时单独跑 `npm run embed`，模型缓存在 `.cache/transformers/`（约 120MB，走 hf-mirror）。
4. 核对：`data/knowledge/index.yaml` 的 `_meta.count`、`total_chars` 与页面 `#/knowledge` 一致。
5. 页面也可上传：本地服务运行时 `POST /api/ingest` 会写 `intake/` 并自动重建。

排错：构建报 `向量索引跳过` 属正常降级（页面回退关键词检索）；`lint` 报错必须先修，不允许绕过。

## 2. 语义检索

- 服务端接口：`GET /api/semantic-search?q=<问题>&k=8`，按笔记聚合返回原文片段；评分为 0.75 × 向量相似度 + 0.25 × 词面重合度。
- 命令行等价：`node scripts/mcp-knowledge-server.mjs --selftest` 或调用 MCP 工具 `search_knowledge`。
- 索引结构：`public/data/knowledge-vectors.json`，每条约 420 字、重叠 80 字，向量 int8 量化。
- 引用知识时必须带出处（笔记 id + 标题 + 相似度），相似度低于 0.45 时说明“弱相关”。

## 3. 方法包与实例校验

- 全量校验：`npm run lint`（LINT-01 引用完整性、02 关卡虚过、03 结论无出处、04 口径可复算、05 版本漂移、06 用例准入、07 验收契约、08 评测完整性、09 验收一致性、10 发布回归）。
- 反向用例：`npm run lint:fixture`、`npm run lint:engagement:fixture`、`npm run lint:version:fixture`、`npm run lint:admission:fixture` 必须仍然失败；`npm run lint:eval:fixture` 包含正向对照及 LINT-08/09/10 负向用例。
- 新建实例：`npm run intake:new`，然后补 `engagement.yaml` 与 `evidence/index.yaml`。
- 读方法细节用 MCP 工具 `get_gate`（传阶段 id 与关卡 id），不要凭记忆描述通过条件。

## 3.1 用例准入与验收契约（方法包 0.2.0）

- 开工前先写 `use_case_intake`：`verdict`（advance / delay / reject / not_assessed）、`solution_route`（agent / workflow / code / single_prompt / existing_product / human_process / undecided）、两个检查点（`agent_shaped`、`ready_to_build`）与缺口列表。
- 判定 advance 的前提：两个检查点都 `pass: true`，且所有缺口 `status: closed`；不打分、不写「基本满足」。
- 结论非 advance 却已开工，lint 直接报错；delay 必须写清解阻缺口、负责人和目标日期。
- 诊断阶段通过前必须有 `acceptance`：口径版本、签认日期、参与方、可度量目标、关键错误清单、签认证据（类型必须是 `evidence.acceptance_signoff`）。
- 目标值的 `metric` 必须存在于方法包，单位必须与指标定义一致；进入现场验证或上线后必须有 `locked_at`，锁定后改标准要升版本并重新签认。
- 固定阈值（如准确率 90%）只是默认建议，项目应在诊断阶段约定自己的目标值。

## 3.2 版本化评测（方法包 0.3.0）

- 评测集在 `data/engagements/<slug>/evals/cases.yaml`，运行记录在 `evals/runs/<run-id>.yaml`；每次运行写新文件，不覆盖历史。
- 真实项目执行：`npm run eval -- --engagement <slug> --purpose baseline`；必须显式指定项目，当前 runner 支持 `recall_at_k`，需先启动 4173 服务。`is_demo: true` 的项目（包括默认的 `demo-xinglan-retail`）会被拒绝生成真实运行，虚构记录不可转真实证据。
- 对比：`npm run eval:compare -- --engagement <slug> --before <run-a> --after <run-b>`；省略 run id 时比较最近两次，数据集 hash 不同则拒绝直接比较。
- 改题必须升数据集 `version` 并更新 hash；同一版本出现不同 hash 也会报错。不得为达标改题或覆盖旧运行。验收目标用 `eval_metric` 绑定运行记录指标，Recall 还需 `eval_k`，关键错误用 `critical_error_map` 关联失败聚类。
- runner 会核对服务端实际 Agent、模型、Prompt 和工具指纹；缺少指纹或版本不一致时中止，不写正式运行。
- MCP 只读工具：`get_eval_run`、`list_failed_cases`、`get_acceptance_status`；本地自测：`node scripts/mcp-knowledge-server.mjs --eval-selftest`。
- 指标达标不等于关卡已通过；现场验证还需影子运行，上线还需当前版本 `purpose: regression` 的最新运行。演示项目的 mock 数据不可作为真实质量证据。

## 4. 周报

数据来源：`public/data/engagements.json`（阶段状态、结论、证据、指标复算、validation）与 `data/knowledge/index.yaml`（主题）。

固定结构：

```markdown
# 交付周报 YYYY-Www

## 一句话结论
<本周最重要的进展或风险>

## 推进情况
- 阶段：<已完成阶段数/总数>，卡点：<blocking 关卡>
- 结论：<新增结论数> 条，均有证据支撑
- 指标：<可复算指标数>/<总数>

## 风险与待决
- <validation warning 或缺失证据>

## 下周动作
- <可执行动作，标明责任角色与验收关卡>

## 背景知识引用
- <笔记标题>（k0x，相似度 0.xx）
```

生成前先跑 `npm run build:data`，避免引用旧数据；数字必须来自 JSON，不估算。

## 5. 常见问题

- 页面显示“语义检索不可用”：说明用的是静态托管，需本地 `node server.js`。
- 端口占用：`scripts/workbench.ps1` 会复用 4173 上已在运行的服务。
- MCP 工具没出现：确认 `.trae/mcp.json` 指向 `scripts/mcp-knowledge-server.mjs`，并在 Trae 中重新加载 MCP。
