import { icon, esc, badge, progressBar, toast, downloadFile } from '../ui.js';
import { rerender } from '../router.js';
import {
  loadWorkspace,
  selectRecord,
  packStage,
  gateDef,
  currentStageOf,
  gateStats,
  stageGateStats,
  metricOf,
} from '../engagement.js';

// 驾驶舱只读真实项目数据（data/engagements → public/data/engagements.json）。
// 关卡状态不能在页面上改：要推进关卡，改 YAML 后跑 lint + build:data。

let state = { status: 'idle', workspace: null, error: null };
let selectedStageId = null;

const STAGE_TEXT = { passed: '已通过', 'in-progress': '进行中', 'not-started': '待开始' };
const GATE_TEXT = { passed: '已通过', waived: '例外放行', failed: '失败', pending: '待完成' };
const GATE_TONE = { passed: 'green', waived: 'blue', failed: 'red', pending: 'amber' };
const VERDICT_TEXT = { advance: '准入通过', delay: '延迟准入', reject: '不建议做', not_assessed: '未评定' };
const VERDICT_TONE = { advance: 'green', delay: 'amber', reject: 'red', not_assessed: 'neutral' };
const ROUTE_TEXT = {
  agent: 'Agent',
  workflow: 'Workflow',
  code: '代码 / 规则',
  single_prompt: '单次调用',
  existing_product: '现成产品',
  human_process: '保留人工',
  undecided: '未决定',
};
const GAP_TEXT = { open: '未开始', 'in-progress': '处理中', closed: '已关闭' };

function startLoad(force = false) {
  if (state.status === 'loading') return;
  state = { ...state, status: 'loading', error: null };
  loadWorkspace(force)
    .then((workspace) => {
      state = { status: 'ready', workspace, error: null };
      rerender();
    })
    .catch((error) => {
      state = { status: 'error', workspace: null, error: error.message };
      rerender();
    });
}

function loadingCard() {
  return `<div class="card section" style="margin-top:0"><div class="card__body"><p>正在加载项目数据…</p></div></div>`;
}

function errorCard() {
  return `<div class="card section" style="margin-top:0"><div class="card__body">
    <p class="source-error">项目数据加载失败：${esc(state.error)}</p>
    <p class="source-muted">先运行 <code>npm run build:data</code>，再通过 <code>npm start</code> 访问。</p>
    <button class="btn btn--ghost btn--sm" data-dash-retry>${icon('refresh', 14)} 重试</button>
  </div></div>`;
}

function emptyCard() {
  return `<div class="card section" style="margin-top:0"><div class="card__body">
    <p>还没有项目实例。</p>
    <p class="source-muted">运行 <code>npm run intake:new -- &lt;slug&gt; "&lt;项目名&gt;"</code> 新建，补齐证据后执行 <code>npm run build:data</code>。</p>
  </div></div>`;
}

function head(workspace, record) {
  const meta = record.engagement ?? {};
  const validation = record.validation ?? { errors: 0, warnings: 0 };
  return `<div class="page-head">
    <div>
      <div class="eyebrow"><span class="eyebrow__line"></span> 交付项目 · 方法包 v${esc(meta.method_pack?.version ?? '—')}</div>
      <h1 class="page-title">${esc(meta.name ?? '')}</h1>
      <p class="page-sub">${esc(meta.client ?? '')} · ${esc(meta.industry ?? '未填行业')} · 负责人 ${esc(meta.owner ?? '—')} · ${esc(meta.started_at ?? '')} 启动</p>
    </div>
    <div class="head-actions">
      ${badge(`校验 ${validation.errors === 0 ? '通过' : `${validation.errors} 错误`}`, validation.errors === 0 ? 'green' : 'red')}
      ${validation.warnings ? badge(`${validation.warnings} 警示`, 'amber') : ''}
      ${meta.is_demo ? badge('示例数据', 'amber') : ''}
      <button class="btn btn--ghost" id="export-pack">${icon('download', 15)} 导出交付包</button>
      <a class="btn btn--primary" href="#/source">查看事实源 ${icon('arrowUpRight', 14)}</a>
    </div>
  </div>`;
}

function kpis(workspace, record) {
  const current = currentStageOf(workspace, record);
  const currentDef = current ? packStage(workspace, current.id) : null;
  const totalStages = workspace.pack?.stages?.length ?? record.stages?.length ?? 0;
  const gates = gateStats(record);
  const roi = metricOf(record, 'metric.roi');
  const benefit = metricOf(record, 'metric.benefit');
  const investment = metricOf(record, 'metric.investment');
  return `<div class="kpis">
    <div class="kpi">
      <div class="kpi__top"><span class="kpi__label">当前阶段</span><span class="kpi__icon">${icon('flow', 14)}</span></div>
      <div class="kpi__value">${String(currentDef?.order ?? '—').padStart(2, '0')}<small>/ ${String(totalStages).padStart(2, '0')}</small></div>
      <div class="kpi__meta">${esc(currentDef?.name ?? current?.id ?? '—')}</div>
    </div>
    <div class="kpi">
      <div class="kpi__top"><span class="kpi__label">整体进度</span><span class="kpi__icon">${icon('chart', 14)}</span></div>
      <div class="kpi__value">${gates.percent}<small>%</small></div>
      <div class="kpi__bar">${progressBar(gates.percent, 'ink', 5)}</div>
      <div class="kpi__meta"><strong>${gates.passed}/${gates.total}</strong> 关卡通过</div>
    </div>
    <div class="kpi">
      <div class="kpi__top"><span class="kpi__label">交付物</span><span class="kpi__icon">${icon('file', 14)}</span></div>
      <div class="kpi__value">${record.artifacts?.length ?? 0}<small> 项</small></div>
      <div class="kpi__meta">证据 ${record.evidence?.length ?? 0} 条 · 结论 ${record.claims?.length ?? 0} 条</div>
    </div>
    <div class="kpi">
      <div class="kpi__top"><span class="kpi__label">首个场景 ROI</span><span class="kpi__icon">${icon('target', 14)}</span></div>
      <div class="kpi__value">${roi ? roi.value : '—'}<small>${roi ? '%' : ''}</small></div>
      <div class="kpi__meta">${roi ? `年收益 ${benefit?.value ?? '—'} 万 · 投入 ${investment?.value ?? '—'} 万` : '还没有 ROI 测算'}</div>
    </div>
  </div>`;
}

function admissionCard(record) {
  const intake = record.use_case_intake;
  const verdict = intake?.verdict ?? 'not_assessed';
  const checkpoints = intake?.checkpoints ?? {};
  const gaps = Array.isArray(intake?.gaps) ? intake.gaps : [];

  const checkpoint = (key, label) => {
    const item = checkpoints[key];
    const pass = item?.pass === true;
    return `<div class="admission-cp">
      <div class="admission-cp__head">
        <span>${esc(label)}</span>
        ${item ? badge(pass ? '通过' : '未通过', pass ? 'green' : 'red') : badge('未填写', 'neutral')}
      </div>
      <p>${esc(item?.reason ?? '还没有记录判定理由')}</p>
    </div>`;
  };

  return `<div class="card">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('shield', 16)} 用例准入</div>
        <div class="card__sub">先判断是否 Agent 形态、是否具备开工条件，再分配团队</div>
      </div>
      ${badge(VERDICT_TEXT[verdict] ?? verdict, VERDICT_TONE[verdict] ?? 'neutral')}
    </div>
    <div class="card__body">
      <div class="source-kv">
        <div class="source-kv__item"><span>解决方案路线</span><strong>${esc(ROUTE_TEXT[intake?.solution_route] ?? '未决定')}</strong></div>
        <div class="source-kv__item"><span>评定人</span><strong>${esc(intake?.assessed_by ?? '—')}</strong></div>
        <div class="source-kv__item"><span>评定日期</span><strong>${esc(intake?.assessed_at ?? '—')}</strong></div>
        <div class="source-kv__item"><span>未关闭缺口</span><strong>${gaps.filter((gap) => gap.status !== 'closed').length} 项</strong></div>
      </div>
      <div class="admission-cps">
        ${checkpoint('agent_shaped', '检查点一 · 是否 Agent 形态')}
        ${checkpoint('ready_to_build', '检查点二 · 是否具备开工条件')}
      </div>
      ${
        gaps.length === 0
          ? '<p class="source-muted" style="margin-top:10px">没有待解阻的缺口。</p>'
          : `<div class="mini-list" style="margin-top:10px">
              ${gaps
                .map(
                  (gap) => `<div class="deliverable-row">
                    <span class="deliverable-row__name">${esc(gap.description ?? '')}</span>
                    <span class="source-muted">${esc(gap.owner ?? '—')} · 目标 ${esc(gap.due ?? '—')}</span>
                    ${badge(GAP_TEXT[gap.status] ?? gap.status ?? '未填', gap.status === 'closed' ? 'green' : 'amber')}
                  </div>`
                )
                .join('')}
            </div>`
      }
    </div>
  </div>`;
}

function acceptanceCard(workspace, record) {
  const acceptance = record.acceptance;
  const metricNames = new Map((workspace.pack?.metrics ?? []).map((metric) => [metric.id, metric.name]));
  const units = new Map((workspace.pack?.metrics ?? []).map((metric) => [metric.id, metric.unit]));
  const targets = Array.isArray(acceptance?.targets) ? acceptance.targets : [];
  const critical = Array.isArray(acceptance?.critical_errors) ? acceptance.critical_errors : [];
  const locked = Boolean(acceptance?.locked_at);

  return `<div class="card">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('target', 16)} 验收契约</div>
        <div class="card__sub">目标值先与签认方约定，生产验证前锁定；上线只做证据核对</div>
      </div>
      ${acceptance ? badge(locked ? `已锁定 ${esc(acceptance.locked_at)}` : '已签认 · 未锁定', locked ? 'green' : 'amber') : badge('未签认', 'neutral')}
    </div>
    <div class="card__body">
      ${
        !acceptance
          ? '<p class="source-muted">还没有验收契约。诊断阶段通过前必须完成书面签认。</p>'
          : `<div class="source-kv">
              <div class="source-kv__item"><span>口径版本</span><strong>v${esc(acceptance.criteria_version ?? '—')}</strong></div>
              <div class="source-kv__item"><span>签认日期</span><strong>${esc(acceptance.agreed_at ?? '—')}</strong></div>
              <div class="source-kv__item"><span>参与方</span><strong>${esc((acceptance.participants ?? []).join('、') || '—')}</strong></div>
              <div class="source-kv__item"><span>关键错误</span><strong>${critical.length} 类</strong></div>
            </div>
            <div class="mini-list" style="margin-top:10px">
              ${
                targets.length === 0
                  ? '<p class="source-muted">还没有可度量目标。</p>'
                  : targets
                      .map((target) => {
                        const unit = units.get(target.metric) ?? target.unit ?? '';
                        const arrow = target.direction === 'at-most' ? '≤' : '≥';
                        return `<div class="deliverable-row">
                          <span class="deliverable-row__name">${esc(metricNames.get(target.metric) ?? target.metric)}</span>
                          <code>${esc(String(target.target ?? '—'))} ${esc(unit)}</code>
                          <span class="source-muted">${arrow} 目标${target.baseline !== null && target.baseline !== undefined ? ` · 基线 ${esc(String(target.baseline))}` : ''}</span>
                        </div>`;
                      })
                      .join('')
              }
            </div>
            ${
              critical.length === 0
                ? ''
                : `<div class="mini-list" style="margin-top:10px">
                    ${critical.map((item) => `<div class="deliverable-row">
                      <span class="deliverable-row__name">${esc(item)}</span>
                      ${badge('不可接受', 'red')}
                    </div>`).join('')}
                  </div>`
            }`
      }
    </div>
  </div>`;
}

function evalCard(workspace, record) {
  const evals = record.evals;
  if (!evals) {
    return `<div class="card"><div class="card__head"><div>
      <div class="card__title">${icon('chart', 16)} 版本化评测</div>
      <div class="card__sub">还没有冻结题库；在 evals/cases.yaml 建立评测集后再运行</div>
    </div>${badge('未建立', 'neutral')}</div></div>`;
  }

  const runs = evals.runs ?? [];
  const latest = runs[runs.length - 1];
  if (!latest) {
    return `<div class="card"><div class="card__head"><div>
      <div class="card__title">${icon('chart', 16)} 版本化评测</div>
      <div class="card__sub">${esc(evals.dataset?.id ?? '评测集')} · v${esc(evals.dataset?.version ?? '—')} · 还没有运行记录</div>
    </div>${badge('待运行', 'amber')}</div></div>`;
  }

  const previous = [...runs.slice(0, -1)].reverse().find((entry) => entry.run?.dataset?.hash === latest.run?.dataset?.hash) ?? null;
  const metrics = latest.metrics ?? {};
  const failures = latest.failures ?? [];
  const p0Count = failures.filter((item) => item.severity === 'P0').length;
  const metricDefs = new Map((workspace.pack?.metrics ?? []).map((metric) => [metric.id, metric]));
  const boundTargets = (record.acceptance?.targets ?? []).filter((target) => target.eval_metric);
  const targetChecks = boundTargets.map((target) => {
    const value = metrics[target.eval_metric];
    const available = typeof value === 'number';
    const passed = available && (target.direction === 'at-most' ? value <= target.target : value >= target.target);
    return { target, value, available, passed };
  });
  const targetsPassed = targetChecks.length > 0 && targetChecks.every((item) => item.passed);
  const statusLabel = p0Count ? `${p0Count} 个 P0 失败` : targetsPassed ? '绑定指标达标' : '仍需改进';
  const statusTone = p0Count ? 'red' : targetsPassed ? 'green' : 'amber';
  const purposeText = { baseline: '基线', 'field-validation': '现场验证', regression: '发布回归' };
  const formatNumber = (value) => (typeof value === 'number' ? String(Number(value.toFixed(3))) : '—');
  const recallDelta = previous && typeof metrics.recall_at_k === 'number' && typeof previous.metrics?.recall_at_k === 'number'
    ? metrics.recall_at_k - previous.metrics.recall_at_k
    : null;
  const latencyDelta = previous && typeof metrics.latency_p95_ms === 'number' && typeof previous.metrics?.latency_p95_ms === 'number'
    ? metrics.latency_p95_ms - previous.metrics.latency_p95_ms
    : null;
  const signed = (value, suffix = '') => `${value > 0 ? '+' : ''}${formatNumber(value)}${suffix}`;

  const previousResults = new Map((previous?.results ?? []).map((item) => [item.case_id, item]));
  const fixed = previous
    ? (latest.results ?? []).filter((item) => previousResults.get(item.case_id)?.rank === null && item.rank !== null).length
    : 0;
  const regressed = previous
    ? (latest.results ?? []).filter((item) => previousResults.get(item.case_id)?.rank !== null && previousResults.has(item.case_id) && item.rank === null).length
    : 0;
  const comparison = previous
    ? `较 ${previous.run?.id ?? '上一运行'}：Recall ${recallDelta === null ? '—' : signed(recallDelta)} · P95 ${latencyDelta === null ? '—' : signed(latencyDelta, 'ms')} · 修复 ${fixed} · 回退 ${regressed}`
    : '没有相同数据集 hash 的可比运行';

  const failureGroups = new Map();
  failures.forEach((failure) => {
    const key = failure.cluster ?? 'unclassified';
    if (!failureGroups.has(key)) failureGroups.set(key, []);
    failureGroups.get(key).push(failure);
  });

  return `<div class="card">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('chart', 16)} 版本化评测</div>
        <div class="card__sub">${esc(latest.run?.id ?? '—')} · ${esc(purposeText[latest.run?.purpose] ?? latest.run?.purpose ?? '未标用途')} · ${esc(latest.run?.started_at ?? '—')}</div>
      </div>
      <div class="chip-row">${record.engagement?.is_demo || evals.is_demo || latest.is_demo || latest.run?.subject?.is_demo ? badge('虚构演示', 'amber') : ''}${badge(statusLabel, statusTone)}</div>
    </div>
    <div class="card__body">
      <div class="source-kv">
        <div class="source-kv__item"><span>Recall@${esc(String(latest.run?.grading?.k ?? evals.dataset?.grading?.k ?? 'k'))}</span><strong>${formatNumber(metrics.recall_at_k)}</strong></div>
        <div class="source-kv__item"><span>P95 延迟</span><strong>${formatNumber(metrics.latency_p95_ms)} ms</strong></div>
        <div class="source-kv__item"><span>逐题命中</span><strong>${esc(String(metrics.passed ?? '—'))} / ${esc(String(metrics.cases ?? latest.results?.length ?? '—'))}</strong></div>
        <div class="source-kv__item"><span>失败聚类</span><strong>${failureGroups.size} 类 · ${failures.length} 题</strong></div>
      </div>
      <div class="source-meta">
        ${badge(`${evals.dataset?.id ?? 'dataset'} v${evals.dataset?.version ?? '—'}`, 'neutral', 'badge--mono')}
        ${badge(String(evals.hash ?? '').slice(0, 19), 'neutral', 'badge--mono')}
        ${badge(latest.run?.subject?.agent_version ?? 'agent 未知', 'neutral', 'badge--mono')}
        ${badge(latest.run?.subject?.model ?? 'model 未知', 'neutral', 'badge--mono')}
        ${badge(latest.run?.subject?.prompt_version ?? 'prompt 未知', 'neutral', 'badge--mono')}
        ${badge(latest.run?.subject?.tool_version ?? 'tool 未知', 'neutral', 'badge--mono')}
      </div>
      <p class="source-muted" style="margin:10px 0 0">${esc(comparison)}</p>
      <p class="source-muted" style="margin:4px 0 0">原始记录：<code>${esc(latest.file ?? '—')}</code></p>
      <div class="admission-cps">
        <div class="admission-cp">
          <div class="admission-cp__head"><span>验收目标联动</span>${badge(`${targetChecks.length} 项绑定`, 'neutral')}</div>
          <div class="mini-list" style="margin-top:8px">
            ${targetChecks.length === 0 ? '<p>验收目标尚未绑定 eval_metric。</p>' : targetChecks.map(({ target, value, available, passed }) => {
              const definition = metricDefs.get(target.metric);
              const arrow = target.direction === 'at-most' ? '≤' : '≥';
              return `<div class="deliverable-row">
                <span class="deliverable-row__name">${esc(definition?.name ?? target.metric)}</span>
                <code>${formatNumber(value)} ${esc(target.unit ?? '')}</code>
                <span class="source-muted">${arrow} ${esc(String(target.target))}</span>
                ${badge(!available ? '无数据' : passed ? '达标' : '未达标', !available ? 'neutral' : passed ? 'green' : 'red')}
              </div>`;
            }).join('')}
          </div>
        </div>
        <div class="admission-cp">
          <div class="admission-cp__head"><span>失败列表与聚类</span>${badge(p0Count ? `${p0Count} P0` : '无 P0', p0Count ? 'red' : 'green')}</div>
          <div class="mini-list" style="margin-top:8px">
            ${failureGroups.size === 0 ? '<p>本次运行没有失败题目。</p>' : [...failureGroups.entries()].map(([cluster, items]) => `<div class="deliverable-row">
              <span class="deliverable-row__name">${esc(cluster)}</span>
              <span class="source-muted">${esc(items.map((item) => item.case_id).join('、'))}</span>
              ${items.map((item) => badge(item.severity ?? 'P1', item.severity === 'P0' ? 'red' : item.severity === 'P1' ? 'amber' : 'neutral')).join('')}
            </div>`).join('')}
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

function stageRail(workspace, record) {
  const groups = workspace.pack?.taxonomy?.groups ?? [];
  const stages = [...(record.stages ?? [])].sort((a, b) => {
    return (packStage(workspace, a.id)?.order ?? 99) - (packStage(workspace, b.id)?.order ?? 99);
  });
  return `<div class="stage-card card">
    <div class="stage-card__head">
      <div>
        <div class="card__title">${icon('flow', 16)} 八阶段交付流程</div>
        <div class="card__sub">点击阶段查看关卡；状态由 data/engagements 与 lint 校验决定，页面只读</div>
      </div>
      <div class="chip-row">
        <span class="badge badge--green">已通过</span>
        <span class="badge badge--amber">进行中</span>
        <span class="badge badge--outline">待开始</span>
      </div>
    </div>
    <div class="stage-card__groups">
      ${groups.map((group) => `<div class="stage-group-label">${esc(group.name)}</div>`).join('')}
    </div>
    <div class="stage-rail">
      ${stages
        .map((stage) => {
          const def = packStage(workspace, stage.id);
          const stats = stageGateStats(stage);
          const statusText = stage.status === 'passed' ? '已通过' : stage.status === 'in-progress' ? `${stats.percent}%` : '待开始';
          return `<button class="stage-node ${stage.status === 'passed' ? 'is-done' : ''} ${stage.status === 'in-progress' ? 'is-active' : ''}" data-stage="${esc(stage.id)}">
            <span class="stage-node__num">${stage.status === 'passed' ? icon('check', 12) : String(def?.order ?? '—').padStart(2, '0')}</span>
            <span class="stage-node__name">${esc(def?.short ?? def?.name ?? stage.id)}</span>
            <span class="stage-node__pct">${statusText}</span>
          </button>`;
        })
        .join('')}
    </div>
  </div>`;
}

function gateCard(workspace, record, stage) {
  if (!stage) return '';
  const def = packStage(workspace, stage.id);
  const stats = stageGateStats(stage);
  const rows = (stage.gates ?? [])
    .map((gate) => {
      const gateDefinition = gateDef(workspace, gate.gate_id);
      const done = gate.status === 'passed' || gate.status === 'waived';
      const metaLine = done
        ? `<span class="source-muted">${esc(gate.checked_by ?? '')} · ${esc(gate.checked_at ?? '')}</span>
           ${(gate.evidence ?? []).map((id) => badge(id, 'neutral', 'badge--mono')).join('')}`
        : `<span class="source-muted">需要证据：${(gateDefinition?.required_evidence ?? []).join('、') || '见方法包'}</span>`;
      return `<div class="gate-item ${done ? 'is-done' : ''}" style="cursor:default">
        <span class="gate-item__box">${icon('check', 10)}</span>
        <span>${esc(gateDefinition?.label ?? gate.gate_id)}</span>
        ${badge(GATE_TEXT[gate.status] ?? gate.status, GATE_TONE[gate.status] ?? 'neutral')}
        <div class="source-meta" style="grid-column:1/-1;margin-top:2px">${metaLine}</div>
      </div>`;
    })
    .join('');

  const current = currentStageOf(workspace, record);
  const nextPending = (current?.gates ?? []).find((gate) => gate.status === 'pending');
  const nextLabel = nextPending ? gateDef(workspace, nextPending.gate_id)?.label ?? nextPending.gate_id : null;

  return `<div class="card">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('target', 16)} 阶段 ${String(def?.order ?? '—').padStart(2, '0')} 关卡</div>
        <div class="card__sub">${esc(def?.name ?? stage.id)} · ${STAGE_TEXT[stage.status] ?? stage.status}</div>
      </div>
      ${badge(`${stats.passed}/${stats.total} 项已满足`, stats.passed === stats.total ? 'green' : 'amber')}
    </div>
    <div class="card__body">
      <div class="gate-list">${rows}</div>
      <div class="insight">
        <span class="insight__icon">${icon('sparkles', 15)}</span>
        <p><strong>下一步：</strong>${
          nextLabel
            ? `当前阶段还差「${esc(nextLabel)}」。补齐证据后在 engagement.yaml 里更新关卡状态，再跑 <code>npm run lint &amp;&amp; npm run build:data</code>。`
            : '当前阶段关卡已全部满足，可以推进到下一阶段。'
        }</p>
      </div>
    </div>
  </div>`;
}

function riskCard(record) {
  const findings = record.validation?.findings ?? [];
  const failedMetrics = (record.metric_checks ?? []).filter((check) => !check.ok);
  const items = [
    ...findings.map((finding) => ({ title: finding.message, meta: `${finding.rule_id} · ${finding.path}` })),
    ...failedMetrics.map((check) => ({ title: `${check.name} 不可复算`, meta: check.message || '报告值与公式不一致' })),
  ];
  return `<div class="card">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('alert', 16)} 风险与阻塞</div>
        <div class="card__sub">${items.length} 项待关注 · 来自 lint 校验与指标复算</div>
      </div>
      ${items.length ? badge(`${items.length} 项`, 'amber') : badge('无阻塞', 'green')}
    </div>
    <div class="card__body">
      ${
        items.length === 0
          ? '<p class="source-muted">校验没有警示，指标全部可复算。</p>'
          : items
              .map(
                (item) => `<div class="risk-item">
                  <span class="risk-item__level risk-item__level--中">中</span>
                  <div class="risk-item__text">${esc(item.title)}<p>${esc(item.meta)}</p></div>
                </div>`
              )
              .join('')
      }
    </div>
  </div>`;
}

function metricCard(workspace, record) {
  const checks = record.metric_checks ?? [];
  const definitions = new Map((workspace.pack?.metrics ?? []).map((metric) => [metric.id, metric]));
  const covered = new Set(checks.map((check) => check.metric));
  const snapshots = (record.metric_values ?? []).filter((value) => !covered.has(value.metric));
  const total = checks.length + snapshots.length;

  return `<div class="card">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('chart', 16)} 指标与复算</div>
        <div class="card__sub">有公式的必须能重算；没有公式的按快照出处核对</div>
      </div>
      ${badge(`${total} 项`, 'neutral')}
    </div>
    <div class="card__body">
      ${
        total === 0
          ? '<p class="source-muted">还没有指标值。</p>'
          : [
              ...checks.map(
                (check) => `<div class="deliverable-row">
                  <span class="deliverable-row__name">${esc(check.name)}</span>
                  <code>${esc(String(check.reported))} ${esc(check.unit ?? '')}</code>
                  <span class="source-muted">按公式 ${check.expected === null ? '—' : esc(String(check.expected))}</span>
                  ${badge(check.ok ? '可复算' : '不可复算', check.ok ? 'green' : 'red')}
                </div>`
              ),
              ...snapshots.map((value) => {
                const definition = definitions.get(value.metric);
                return `<div class="deliverable-row">
                  <span class="deliverable-row__name">${esc(definition?.name ?? value.metric)}</span>
                  <code>${esc(String(value.value))} ${esc(value.unit ?? definition?.unit ?? '')}</code>
                  <span class="source-muted">采集 ${esc(value.captured_at ?? '—')}</span>
                  ${badge('快照', 'neutral')}
                </div>`;
              }),
            ].join('')
      }
    </div>
  </div>`;
}

function deliverablesCard(workspace, record) {
  const typeName = new Map((workspace.pack?.artifact_types ?? []).map((type) => [type.id, type.name]));
  const artifacts = [...(record.artifacts ?? [])].sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  return `<div class="card">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('file', 16)} 交付物</div>
        <div class="card__sub">${artifacts.length} 项 · 路径相对项目实例目录</div>
      </div>
    </div>
    <div class="card__body">
      ${
        artifacts.length === 0
          ? '<p class="source-muted">还没有交付物。</p>'
          : artifacts
              .slice(0, 8)
              .map(
                (item) => `<div class="deliverable-row">
                  <span class="deliverable-row__name">${esc(typeName.get(item.type) ?? item.type)}</span>
                  <code>${esc(item.path)}</code>
                  <span class="deliverable-row__date">${esc(item.owner)} · ${esc(item.updated_at)}</span>
                </div>`
              )
              .join('')
      }
    </div>
  </div>`;
}

function claimsCard(record) {
  const claims = record.claims ?? [];
  return `<div class="card">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('shield', 16)} 结论与出处</div>
        <div class="card__sub">每条结论都必须能指回证据与原文引用</div>
      </div>
      ${badge(`${claims.length} 条`, 'neutral')}
    </div>
    <div class="card__body">
      ${
        claims.length === 0
          ? '<p class="source-muted">还没有结论。</p>'
          : claims
              .map(
                (claim) => `<div class="source-claim">
                  <div class="source-gate__head">
                    <span>${esc(claim.statement)}</span>
                    ${badge(claim.type ?? 'claim', 'neutral', 'badge--mono')}
                    ${badge(claim.confidence ?? '未标', 'neutral')}
                  </div>
                  <div class="source-quote">“${esc(claim.source?.quote ?? '')}”</div>
                  <div class="source-meta">
                    <span class="source-muted">出处</span>
                    ${(claim.source?.evidence ?? []).map((id) => badge(id, 'neutral', 'badge--mono')).join('')}
                    <span class="source-muted">· ${esc(claim.owner ?? '')} · ${esc(claim.captured_at ?? '')}</span>
                  </div>
                </div>`
              )
              .join('')
      }
    </div>
  </div>`;
}

function exportPack(workspace, record) {
  const meta = record.engagement ?? {};
  const lines = [
    `# ${meta.name}`,
    '',
    `- 客户：${meta.client}`,
    `- 负责人：${meta.owner}`,
    `- 状态：${meta.status}`,
    `- 方法包：${meta.method_pack?.id} v${meta.method_pack?.version}`,
    `- 启动：${meta.started_at}`,
    `- 校验：${record.validation?.errors ?? 0} error / ${record.validation?.warnings ?? 0} warning`,
    '',
    '## 阶段与关卡',
    ...(record.stages ?? []).flatMap((stage) => {
      const def = packStage(workspace, stage.id);
      return [
        `### ${def?.order ?? '?'}. ${def?.name ?? stage.id}（${STAGE_TEXT[stage.status] ?? stage.status}）`,
        ...(stage.gates ?? []).map((gate) => {
          const gateDefinition = gateDef(workspace, gate.gate_id);
          return `- [${gate.status === 'passed' || gate.status === 'waived' ? 'x' : ' '}] ${gateDefinition?.label ?? gate.gate_id}（${GATE_TEXT[gate.status] ?? gate.status}）`;
        }),
        '',
      ];
    }),
    '## 指标',
    ...(record.metric_values ?? []).map((item) => `- ${item.metric}：${item.value} ${item.unit}（${item.captured_at}）`),
    '',
    '## 结论与出处',
    ...(record.claims ?? []).flatMap((claim) => [
      `- ${claim.statement}`,
      `  - 引用：“${claim.source?.quote ?? ''}”`,
      `  - 证据：${(claim.source?.evidence ?? []).join('、')}`,
    ]),
    '',
    '## 交付物',
    ...(record.artifacts ?? []).map((item) => `- ${item.type}：${item.path}（${item.owner}，${item.updated_at}）`),
  ];
  downloadFile(`${meta.id ?? 'engagement'}-交付包.md`, lines.join('\n'));
  toast('交付包已导出为 Markdown', 'success');
}

export default {
  title: '交付驾驶舱',
  render() {
    if (state.status === 'idle') {
      startLoad();
      return loadingCard();
    }
    if (state.status === 'loading') return loadingCard();
    if (state.status === 'error') return errorCard();

    const workspace = state.workspace;
    const record = selectRecord(workspace);
    if (!record) return emptyCard();

    const current = currentStageOf(workspace, record);
    const stage = (record.stages ?? []).find((item) => item.id === selectedStageId) ?? current;

    return `${head(workspace, record)}${kpis(workspace, record)}
      <div class="section split--even split">${admissionCard(record)}${acceptanceCard(workspace, record)}</div>
      ${stageRail(workspace, record)}
      <div class="section">${evalCard(workspace, record)}</div>
      <div class="section split">${gateCard(workspace, record, stage)}${riskCard(record)}</div>
      <div class="section split--even split">${metricCard(workspace, record)}${deliverablesCard(workspace, record)}</div>
      <div class="section">${claimsCard(record)}</div>`;
  },
  mount(root) {
    root.querySelector('[data-dash-retry]')?.addEventListener('click', () => {
      state = { status: 'idle', workspace: null, error: null };
      rerender();
    });
    root.querySelectorAll('[data-stage]').forEach((button) => {
      button.addEventListener('click', () => {
        selectedStageId = button.dataset.stage;
        rerender();
      });
    });
    const record = state.workspace ? selectRecord(state.workspace) : null;
    root.querySelector('#export-pack')?.addEventListener('click', () => {
      if (record) exportPack(state.workspace, record);
    });
  },
};
