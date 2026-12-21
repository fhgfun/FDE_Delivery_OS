# FDE Delivery OS · 技术规格（SPEC）

- 版本：1.1（2026-12-18）
- 对应实现：`public/js/views/dashboard.js`、`public/js/app.js`、`server.js`、`scripts/build-data.mjs`
- 关联：[README](../README.md)、[PRD](prd.md)

## 1. 运行形态

| 形态 | 入口 | 能力 |
| --- | --- | --- |
| 本地工作台 | `npm start`（`server.js`，默认 4173） | 静态页面 + 全部写接口 |
| 静态部署 | 任意静态托管，根目录 `public/` | 只读浏览；写接口不存在，前端按只读降级 |

依赖：Node.js >= 20，唯一业务依赖 `yaml`；向量检索依赖 `@huggingface/transformers`（本地模型，缺依赖时只告警，检索回退关键词）。

```bash
npm start            # 本地工作台
npm run lint         # 方法包 + 全部项目实例
npm run build:data   # 校验并编译 public/data/*.json
npm run test:oss
```

## 2. 分层

```text
data/*.yaml           内容源（人写）
        │
        ├─ scripts/lint.mjs        校验（LINT-01..10 + 经验规则）
        ├─ scripts/build-data.mjs  编译 → public/data/*.json
        ▼
public/data/*.json    页面唯一数据来源（只读）
        │
        ├─ public/js/engagement.js  读取与当前项目选择
        └─ public/js/views/*        渲染
```

约束：页面不写业务数据；所有写操作要么是本地服务端脚本（项目 CRUD、入库），要么改 YAML 后重跑构建。

## 3. 信息架构

导航（`public/js/app.js` 的 `NAV`）：

| 分组 | 路径 | 模块 | 视图文件 |
| --- | --- | --- | --- |
| 工作台 | `#/` | 交付驾驶舱 | `views/dashboard.js` |
| 工作台 | `#/source` | 事实源与校验 | `views/source.js` |
| 沉淀 | `#/experience` | 经验库 | `views/experience.js` |
| 沉淀 | `#/knowledge` | 知识库 | `views/knowledge.js` |
| 沉淀 | `#/playbook` | 方法库 | `views/playbook.js` |

路由是 hash 路由（`router.js`）：`register(path, view)`，`view.render()` 返回 HTML，`view.mount(root)` 绑定事件；未匹配回落 `#/`。`rerender()` 重建 `#view` 内容，浮层（`#overlay`）独立于 `#view`，因此打开弹窗时重渲染不会丢失弹窗。

## 4. 驾驶舱

### 4.1 结构（自上而下）

| 区块 | 函数 | 内容 | 默认显示 |
| --- | --- | --- | --- |
| 页头 | `head` | 项目名、客户/行业/负责人、校验徽标、视图入口、导出交付包、事实源链接 | 恒显示 |
| 现场焦点 | `focusCard` | 现在在哪（阶段序号/名称、阶段进度、方法包 `objective`、本阶段应交产出）；卡在哪（前 3 条阻塞）；下一道关卡（`label` + `required_evidence` + 剩余关卡数） | 恒显示 |
| KPI | `kpis` | 当前阶段、关卡通过率、证据与产物、阻塞项数 | 恒显示 |
| 下一步动作 | `actionCard` | 从数据推出的待办：标题、理由、要改的文件 | 恒显示 |
| 流程与关卡 | `stageRail` + `gateCard` | 八阶段轨道与所选阶段的关卡清单 | `flow` |
| 风险与阻塞 | `riskCard` | 分级（高/中/低）阻塞清单 | `risk` |
| 用例准入 | `admissionCard` | 结论、路线、两个检查点、未关闭缺口 | `admission` |
| 验收契约 | `acceptanceCard` | 口径版本、签认人、目标值、关键错误、锁定状态 | `acceptance` |
| 最近变化 | `recentCard` | 证据/交付物/结论/指标/评测按日期倒序取前 6 条 | `recent` |
| 版本化评测 | `evalCard` | Recall@k、P95、逐题命中、失败聚类、验收目标联动 | `eval`（默认关） |
| 指标与复算 | `metricCard` | 公式复算结果与快照出处 | `metric`（默认关） |
| 交付物 | `deliverablesCard` | 交付物清单（最多 8 条） | `deliverables`（默认关） |
| 结论与出处 | `claimsCard` | 结论 + 原文引用 + 证据 id | `claims`（默认关） |

区块两两配对规则封装在 `paired(primary, secondary)`：都在则两栏，只有一个则整行。

### 4.2 阻塞与动作的推导规则

`collectBlockers(workspace, record)` 产出 `{level, title, detail}`，按 高 → 中 → 低 排序：

| 级别 | 触发条件 |
| --- | --- |
| 高 | `validation.errors > 0`；任一关卡 `status: failed`；`use_case_intake.verdict: reject` |
| 中 | 指标 `metric_checks[].ok === false`；无 `acceptance` 或未 `locked_at`；准入 `not_assessed`；未关闭的准入缺口 |
| 低 | 没有任何证据；`validation.findings`（lint 警示） |

`collectActions(workspace, record)` 产出待办（带 `title` / `why` / `where`），顺序固定：

1. 准入未评定 → 完成用例准入评定；
2. 当前阶段 `pending` 关卡（最多 3 条）→ 补齐关卡 + 所需证据类型；
3. 无验收契约 → 约定验收目标并写入 `acceptance`；
4. 有 lint error → 修复；
5. 有不可复算指标 → 复核；
6. 没有交付物 → 登记第一份；
7. 以上都没有 → 推进到下一阶段。

### 4.3 视图设置（本机偏好）

- 存储键：`fde.dash.view`，值为 `{ density: 'cozy' | 'compact', sections: { [sectionId]: boolean } }`。
- 合并策略：读取时与 `DEFAULT_SECTIONS` 深合并，历史缺字段自动补默认；解析失败回退默认。
- 交互：`[data-dash-view]` → `openViewModal` → 勾选模块 / 切换密度 → 立即写回并 `rerender()`（弹窗常驻，可连续调整）。
- 密度：容器加 `dash--compact` 类，统一压缩 `section` / `card` / `kpi` 的内边距。

### 4.4 加载与错误

`state = { status: 'idle' | 'loading' | 'ready' | 'error' }`；`startLoad()` 调 `loadWorkspace(force)`，成功后 `rerender()`。渲染异常也会进入 `errorCard` 并展示原始 message，因此视图函数必须对缺失字段做兜底（`record.validation ?? {...}`、`?.`）。

## 5. 数据契约

### 5.1 内容源

`data/method-pack.yaml`（示例字段）：

```yaml
schema_version: fde.method-pack/v1
pack: { id, version }
stages:
  - id: stage.pain
    order: 1
    name: 企业痛点梳理
    short: 痛点梳理
    objective: 走进业务现场，把宽泛需求拆到岗位与动作
    outputs: [artifact.use_case_intake, artifact.pain_list]
    gates:
      - id: gate.pain.admission
        label: 用例准入结论已评定
        required_evidence: [evidence.meeting_confirmation]
metrics: [...]        # id / name / unit / formula
artifact_types: [...] # id / name
evidence_types: [...] # id / name
taxonomy: { groups: [...] }
```

`data/engagements/<slug>/engagement.yaml`：`engagement{ id,name,client,industry,owner,status,is_demo,started_at,method_pack{id,version},current_stage }`、`stages[]{ id,status,gates[]{ gate_id,status,evidence[],checked_by,checked_at } }`、`use_case_intake{ verdict,solution_route,assessed_at,assessed_by,checkpoints{agent_shaped,ready_to_build},gaps[] }`、`acceptance{ criteria_version,agreed_at,participants[],targets[],critical_errors[],locked_at }`、`artifacts[]{ type,path,owner,updated_at }`、`metric_values[]{ metric,value,unit,captured_at }`、`claims[]{ statement,type,confidence,owner,captured_at,source{quote,evidence[]} }`。

`data/engagements/<slug>/evidence/index.yaml`：`evidence[]{ id,type,title,owner,captured_at,file,fields }`。

### 5.2 编译产物（`public/data/`）

| 文件 | 结构 | 消费者 |
| --- | --- | --- |
| `method-pack.json` | `_meta{generated_at,source,schema_version,pack_version,counts}` + 方法包原文 | 全部页面 |
| `engagements.json` | `schema_version, _meta{generated_at,source,count}`, `engagements[]{ file, schema_version, engagement, stages, artifacts, metric_values, metric_checks, use_case_intake, acceptance, evals, validation{errors,warnings,findings}, claims, evidence }` | 驾驶舱、事实源、经验库 |
| `experiences.json` | `_meta{counts...}`, `engagements[]`, `cards[]`, `decisions[]`, `outcomes[]`, `recommendations[]`, `findings[]` | 经验库 |
| `knowledge.json` | `schema_version: fde.knowledge/v1`, `_meta{generated_at,source,count,total_chars}`, `notes[]{ id,title,category,source,chars,images,topics,excerpt }` | 知识库 |
| `knowledge-vectors.json` | `_meta{model,...}`, `chunks[]{ id,note,title,category,heading,text,v }`（`v` 为 int8 量化向量的 base64） | 语义检索 |

`metric_checks` 由 `checkMetricReproducibility` 生成，形如 `{ metric, name, reported, expected, unit, ok, message }`；`ok: false` 会同时进入阻塞列表。

`data/engagements/.trash/` 不参与编译：`discoverEngagements()` 只认 `data/engagements/<slug>/engagement.yaml` 这一层的目录。

### 5.3 前端状态

| 键 | 作用 | 默认 |
| --- | --- | --- |
| `fde-active-engagement` | 当前项目 id | 空 → 选 `started_at` 最新 |
| `fde.dash.view` | 驾驶舱模块与密度 | `DEFAULT_SECTIONS` + `cozy` |
| `fde-onboard-project` | 首访引导是否已读 | 未读 |
| `fde-delivery-os-v1` | 演示种子状态（`store.js`，仅遗留模块使用） | 由 `seed.version` 决定是否重置 |

`engagement.js` 内部缓存 `workspace`，`loadWorkspace(true)` 强制重新拉取；`fetch` 使用 `cache: 'no-store'`，服务端对 html/js/css/json 也返回 `no-store`。

## 6. 接口

| 方法 | 路径 | 用途 | 只在本地服务 |
| --- | --- | --- | --- |
| GET | `/api/engagements` | 探测写接口是否存在（返回 405 JSON 即存在） | 是 |
| POST | `/api/engagements` | 新建项目：`{name, client, owner, industry, slug}` | 是 |
| DELETE | `/api/engagements/:slug` | 删除项目：目录移入 `.trash` 后重建 | 是 |
| POST | `/api/ingest` | 上传文件入库（`x-file-name` 头，仅 `.html/.htm/.md/.txt`，≤ 20MB） | 是 |
| POST | `/api/ingest-url` | 链接导入：抓取正文写入 `intake/`，并写 `<文件>.source.json` 记录出处 | 是 |
| GET | `/api/semantic-search?q=&k=` | 语义检索；`q` 至少 2 字符，`k` 1–30 | 是 |

所有非 `GET`/`HEAD` 请求先经过跨站写请求守卫：带 `Origin` 且主机不是 `127.0.0.1`、`localhost`、`::1` 时返回 `403 {ok:false,error:"只接受本机页面发起的写请求"}`；不带 `Origin` 的脚本调用不受影响。该守卫只防浏览器跨站触发，不提供认证。

### 6.1 新建项目

1. 服务端校验 `name`、`client` 非空，`slug` 匹配 `^[a-z0-9][a-z0-9-]{1,60}$`。
2. `scripts/new-engagement.mjs` 生成 `data/engagements/<slug>/`（`engagement.yaml`、`evidence/index.yaml`、`evidence/files/`、`deliverables/`）与 `intake/<slug>/`，阶段与关卡数量取自方法包。
3. 直接调用 `build-data.mjs` 重建，返回 `201 {ok, id:'eng.<slug>', file, build[]}`；目录已存在返回 409。
4. 前端收到结果后强制重拉 `engagements.json`，**校验返回的 id 是否真的出现在记录里**；缺失则抛出「目录已生成，但编译产物里没有 …」，提示重跑 `npm run build:data`，不切换项目。

### 6.2 删除项目

1. `slug` 合法性校验；`data/engagements/<slug>/engagement.yaml` 不存在返回 404。
2. 生成时间戳，把项目目录改名到 `data/engagements/.trash/<slug>-<stamp>/`；若 `intake/<slug>/` 存在，一并移到 `.trash/<slug>-<stamp>-intake/`。
3. 重建后返回 `200 {ok, id, moved_to[], build[]}`；重建失败返回 500，并明确告知目录已移动。
4. 前端要求输入 slug 二次确认；删除成功后重拉数据、校验该项目已消失、清空 `fde-active-engagement`（若删的是当前项目）、刷新外壳与页面。

### 6.3 文件夹采集器

`scripts/collector-folder.mjs`，通过 `npm run collect:folder` 调用。它是"材料搬运"，不是判定入口：只把用户指定目录里的文本文件增量复制进 `intake/`，不写证据索引、不改关卡状态。

| 参数 | 说明 |
| --- | --- |
| `--root <目录>` | 必填，扫描根目录；不存在时退出码 1 |
| `--slug <项目>` | 可选，目标文件名前缀 |
| `--once` / `--watch` | 单次扫描（默认）/ 驻留监听（递归 `fs.watch` + 800ms 防抖） |
| `--dry-run` | 只打印计划，不写盘、不改状态 |
| `--max-bytes <n>` | 单文件上限，默认 5MB |

契约：

1. 只处理 `.html`、`.htm`、`.md`、`.txt`；跳过隐藏文件与隐藏目录、`.git`、`node_modules`、`.cache`、`dist`、`public`、`__pycache__`、`.venv` 以及符号链接。
2. 真实路径（`realpath`）必须位于根目录内，越界文件跳过。
3. 目标文件名 = `<slug>--<安全文件名>-<相对路径 sha256 前 8 位><扩展名>`，落在 `intake/` 根目录。知识构建对 `intake/` 文件使用 `u-<文件名哈希>` 作为笔记 id，因此同一文件的多次覆盖不会改变笔记 id。
4. 同一相对路径内容变化时原地覆盖；已同步状态记录在 `.cache/collector-folder.json`（键为 `根目录::相对路径`）。
5. 每个目标旁写 `<目标名>.source.json`，字段 `source_kind=folder`、`relative_path`、`slug`、`title`、`fetched_at`、`sha256`、`bytes`；知识构建只消费 `title` 与 `fetched_at`。
6. 采集器不得写 `data/engagements/<slug>/evidence/index.yaml`，不得修改 `gate.status`。

## 7. 校验与构建流水线

`npm run lint` → `scripts/lint.mjs --all`；`npm run build:data` → `scripts/build-data.mjs`：

1. `lintPack` 校验方法包（LINT-01）；
2. 逐个 `engagement.yaml` + `evidence/index.yaml` 做 `lintEngagement`（LINT-02..07 等）；
3. 有 error 立即退出，不写任何文件（保证页面永远读不到半成品）；
4. 写 `method-pack.json`、`engagements.json`；
5. `buildKnowledge()` 重建知识库，`buildExperiences()` 编译经验闭环数据；
6. `buildEmbeddings()` 更新向量（`SKIP_EMBED=1` 可跳过；失败只告警）。

## 8. 只读边界

- 页面不提供「点过关卡」「改指标」「删结论」的入口；关卡状态只来自 YAML。
- 驾驶舱的「下一步动作」只给建议与文件路径，不代写 YAML。
- 写接口只在本机服务进程内执行，且只操作 `data/`、`intake/` 两个目录；静态部署下这些请求落到静态文件（HTML），前端识别后按只读提示，不静默失败。

## 9. 测试与验收

```bash
npm run lint                     # 期望 0 error
npm run lint:eval:fixture        # 评测规则正负样例
npm run test:oss                 # 公开版契约测试（含项目与 server 断言）
npm run build:data               # 编译成功
```

本次改版的验收点：

1. `POST /api/engagements` 后 `public/data/engagements.json` 计数 +1，且前端能选中新项目；
2. `DELETE /api/engagements/<slug>` 后计数 -1，目录出现在 `data/engagements/.trash/`，原目录与 `intake/<slug>` 消失；
3. 驾驶舱渲染无异常，包含三栏焦点、「下一步动作」、4 项 KPI；
4. `fde.dash.view` 勾选模块后刷新仍生效；
5. 项目选择器每项都有删除入口，静态部署下新建按钮给出只读提示。

## 10. 已知限制

- 单机单人：没有并发写保护，两个进程同时构建可能互相覆盖 `public/data`。
- 删除不可在页面上一键撤销，需要在文件系统里把 `.trash` 目录搬回并重跑构建。
- 驾驶舱不缓存历史快照，指标趋势需要看评测运行记录或指标快照时间。
- 静态部署下知识库只有关键词检索，语义检索与入库都不可用。
