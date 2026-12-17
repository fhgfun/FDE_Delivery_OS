import { icon, esc, badge, progressBar, toast, downloadFile, openModal } from '../ui.js';
import { rerender } from '../router.js';
import {
  loadWorkspace,
  selectRecord,
  packStage,
  gateDef,
  currentStageOf,
  gateStats,
  stageGateStats,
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

function head(workspace, record, view) {
  const meta = record.engagement ?? {};
  const validation = record.validation ?? { errors: 0, warnings: 0 };
  const hidden = SECTION_DEFS.filter((section) => !view.sections[section.id]).length;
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
      <button class="btn btn--ghost" data-dash-view>${icon('filter', 15)} 视图${hidden ? `<span class="dash-view__count">${hidden}</span>` : ''}</button>
      <button class="btn btn--ghost" id="export-pack">${icon('download', 15)} 导出交付包</button>
      <a class="btn btn--primary" href="#/source">查看事实源 ${icon('arrowUpRight', 14)}</a>
    </div>
  </div>`;
}

// ---------------- 视图设置 ----------------
// 现场工程师关心的信息密度不同：默认只看「流程、阻塞、准入、验收、变化」，其余按需打开。
const VIEW_KEY = 'fde.dash.view';
const SECTION_DEFS = [
  { id: 'flow', name: '流程与关卡', hint: '八阶段进度 + 当前阶段关卡清单' },
  { id: 'risk', name: '风险与阻塞', hint: 'lint 警示、失败关卡、不可复算指标' },
  { id: 'admission', name: '用例准入', hint: '是否 Agent 形态、能否开工' },
  { id: 'acceptance', name: '验收契约', hint: '目标值、口径、锁定状态' },
  { id: 'recent', name: '最近变化', hint: '证据 / 交付物 / 指标的最新时间' },
  { id: 'eval', name: '版本化评测', hint: 'Recall、P95、失败聚类' },
  { id: 'metric', name: '指标与复算', hint: '公式复算与快照出处' },
  { id: 'deliverables', name: '交付物', hint: '交付物清单与更新人' },
  { id: 'claims', name: '结论与出处', hint: '每条结论的原文引用' },
];
const DEFAULT_SECTIONS = {
  flow: true,
  risk: true,
  admission: true,
  acceptance: true,
  recent: true,
  eval: false,
  metric: false,
  deliverables: false,
  claims: false,
};

function loadView() {
  const fallback = { density: 'cozy', sections: { ...DEFAULT_SECTIONS } };
  try {
    const raw = JSON.parse(localStorage.getItem(VIEW_KEY) || '{}');
    return {
      density: raw.density === 'compact' ? 'compact' : 'cozy',
      sections: { ...DEFAULT_SECTIONS, ...(raw.sections ?? {}) },
    };
  } catch {
    return fallback;
  }
}

function saveView(view) {
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify(view));
  } catch {
    /* 存储不可用时本次会话内仍然生效 */
  }
}

function viewModal(view, onToggle, onDensity) {
  const panel = openViewModal(view);
  panel.querySelectorAll('[data-sec]').forEach((input) => {
    input.addEventListener('change', () => {
      onToggle(input.dataset.sec, input.checked);
      panel.querySelector(`[data-sec-row="${input.dataset.sec}"]`)?.classList.toggle('is-on', input.checked);
    });
  });
  panel.querySelectorAll('[data-density]').forEach((button) => {
    button.addEventListener('click', () => {
      panel.querySelectorAll('[data-density]').forEach((other) => other.classList.toggle('is-active', other === button));
      onDensity(button.dataset.density);
    });
  });
  panel.querySelector('[data-view-reset]')?.addEventListener('click', () => {
    panel.querySelectorAll('[data-sec]').forEach((input) => {
      input.checked = DEFAULT_SECTIONS[input.dataset.sec] === true;
      panel.querySelector(`[data-sec-row="${input.dataset.sec}"]`)?.classList.toggle('is-on', input.checked);
      onToggle(input.dataset.sec, input.checked);
    });
    panel.querySelectorAll('[data-density]').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.density === 'cozy');
    });
    onDensity('cozy');
  });
}

function openViewModal(view) {
  const body = `
    <p class="modal-copy">选择驾驶舱要显示的模块。设置只存在本机浏览器，换项目不丢。</p>
    <div class="view-secs">
      ${SECTION_DEFS.map(
        (section) => `<label class="view-sec ${view.sections[section.id] ? 'is-on' : ''}" data-sec-row="${section.id}">
          <input type="checkbox" data-sec="${section.id}" ${view.sections[section.id] ? 'checked' : ''} />
          <span>
            <span class="view-sec__name">${esc(section.name)}</span>
            <span class="view-sec__hint">${esc(section.hint)}</span>
          </span>
        </label>`
      ).join('')}
    </div>
    <div class="np__label" style="margin-top:14px">信息密度</div>
    <div class="view-density">
      <button class="view-density__btn ${view.density === 'cozy' ? 'is-active' : ''}" data-density="cozy">舒适</button>
      <button class="view-density__btn ${view.density === 'compact' ? 'is-active' : ''}" data-density="compact">紧凑</button>
    </div>`;
  return openModal({
    title: '驾驶舱视图',
    body,
    footer: `<button class="btn btn--ghost" data-view-reset>恢复默认</button><button class="btn btn--primary" data-close="1">完成</button>`,
  });
}

// ---------------- 现场焦点 ----------------
// 现场工程师最想掌握的三件事：现在在哪、卡在哪、下一道关卡要交什么。
function collectBlockers(workspace, record) {
  const items = [];
  const validation = record.validation ?? { errors: 0, warnings: 0 };
  if (validation.errors > 0) {
    items.push({ level: '高', title: `${validation.errors} 个校验错误`, detail: 'lint 不通过时构建中断，页面数据会停在上一版' });
  }
  (record.stages ?? []).forEach((stage) => {
    (stage.gates ?? [])
      .filter((gate) => gate.status === 'failed')
      .forEach((gate) => {
        const def = gateDef(workspace, gate.gate_id);
        items.push({
          level: '高',
          title: `关卡失败：${def?.label ?? gate.gate_id}`,
          detail: `${packStage(workspace, stage.id)?.name ?? stage.id} · 需要重新补证`,
        });
      });
  });
  (record.metric_checks ?? [])
    .filter((check) => !check.ok)
    .forEach((check) => {
      items.push({ level: '中', title: `${check.name} 不可复算`, detail: check.message || '报告值与方法包公式不一致' });
    });
  if (!record.acceptance) {
    items.push({ level: '中', title: '验收契约未签认', detail: '诊断阶段通过前必须完成书面签认' });
  } else if (!record.acceptance.locked_at) {
    items.push({ level: '中', title: '验收契约未锁定', detail: '生产验证前锁定目标值，上线只做证据核对' });
  }
  const intake = record.use_case_intake;
  if (!intake || intake.verdict === 'not_assessed') {
    items.push({ level: '中', title: '用例准入未评定', detail: '还没判定是否 Agent 形态、是否具备开工条件' });
  } else if (intake.verdict === 'reject') {
    items.push({ level: '高', title: '准入结论：不建议做', detail: intake.assessed_at ? `评定于 ${intake.assessed_at}` : '需要与客户重新对齐' });
  }
  (intake?.gaps ?? [])
    .filter((gap) => gap.status !== 'closed')
    .forEach((gap) => {
      items.push({ level: '中', title: `准入缺口：${gap.description ?? '未命名'}`, detail: `${gap.owner ?? '未指派'} · 目标 ${gap.due ?? '—'}` });
    });
  if ((record.evidence?.length ?? 0) === 0) {
    items.push({ level: '低', title: '还没有登记证据', detail: 'evidence/index.yaml 为空，关卡无法被真正满足' });
  }
  (validation.findings ?? []).forEach((finding) => {
    items.push({ level: '低', title: finding.message, detail: `${finding.rule_id} · ${finding.path}` });
  });
  const order = { 高: 0, 中: 1, 低: 2 };
  return items.sort((left, right) => order[left.level] - order[right.level]);
}

function collectActions(workspace, record) {
  const actions = [];
  const slug = String(record.file ?? '').replace(/\\/g, '/').split('/')[2] ?? '';
  const file = `data/engagements/${slug}/engagement.yaml`;
  const intake = record.use_case_intake;
  if (!intake || intake.verdict === 'not_assessed') {
    actions.push({ title: '完成用例准入评定', why: '准入未评定，后面每个关卡的证据都缺依据', where: `${file} · use_case_intake` });
  }
  const current = currentStageOf(workspace, record);
  (current?.gates ?? [])
    .filter((gate) => gate.status === 'pending')
    .slice(0, 3)
    .forEach((gate) => {
      const def = gateDef(workspace, gate.gate_id);
      actions.push({
        title: `补齐关卡：${def?.label ?? gate.gate_id}`,
        why: `需要证据：${(def?.required_evidence ?? []).join('、') || '见方法包'}`,
        where: 'evidence/index.yaml + stages[].gates',
      });
    });
  if (!record.acceptance) {
    actions.push({ title: '约定验收目标并写入 acceptance', why: '没有签认的目标值，验收阶段无法判定是否达标', where: `${file} · acceptance` });
  }
  const errors = record.validation?.errors ?? 0;
  if (errors > 0) {
    actions.push({ title: `修复 ${errors} 个 lint 错误`, why: '构建会被中断，页面数据停留在上一版', where: 'npm run lint' });
  }
  const broken = (record.metric_checks ?? []).filter((check) => !check.ok);
  if (broken.length > 0) {
    actions.push({ title: `复核 ${broken.length} 个不可复算指标`, why: broken.map((check) => check.name).join('、'), where: `${file} · metric_values` });
  }
  if ((record.artifacts?.length ?? 0) === 0) {
    actions.push({ title: '登记第一份交付物', why: '交付物是阶段通过时可核对的产物', where: `${file} · artifacts` });
  }
  if (actions.length === 0) {
    actions.push({ title: '推进到下一阶段', why: '当前阶段关卡已全部满足，可以进入下一阶段', where: file });
  }
  return actions;
}

function collectRecent(record) {
  const items = [];
  (record.evidence ?? []).forEach((item) => items.push({ date: item.captured_at, kind: '证据', text: item.title ?? item.id }));
  (record.artifacts ?? []).forEach((item) => items.push({ date: item.updated_at, kind: '交付物', text: item.path }));
  (record.claims ?? []).forEach((item) => items.push({ date: item.captured_at, kind: '结论', text: item.statement }));
  (record.metric_values ?? []).forEach((item) => items.push({ date: item.captured_at, kind: '指标', text: item.metric }));
  (record.evals?.runs ?? []).forEach((item) => items.push({ date: item.run?.started_at, kind: '评测', text: item.run?.id }));
  return items
    .filter((item) => item.date && item.text)
    .sort((left, right) => String(right.date).localeCompare(String(left.date)))
    .slice(0, 6);
}

function focusCard(workspace, record) {
  const current = currentStageOf(workspace, record);
  const def = current ? packStage(workspace, current.id) : null;
  const stats = current ? stageGateStats(current) : { passed: 0, total: 0, percent: 0 };
  const pending = (current?.gates ?? []).filter((gate) => gate.status === 'pending');
  const nextGate = pending[0] ? gateDef(workspace, pending[0].gate_id) : null;
  const blockers = collectBlockers(workspace, record);
  const high = blockers.filter((item) => item.level === '高').length;
  const outputNames = new Map((workspace.pack?.artifact_types ?? []).map((type) => [type.id, type.name]));
  const outputs = (def?.outputs ?? []).map((id) => outputNames.get(id) ?? id);

  return `<div class="focus">
    <div class="focus__cell">
      <div class="focus__label">现在在哪</div>
      <div class="focus__title">${String(def?.order ?? '—').padStart(2, '0')} · ${esc(def?.name ?? current?.id ?? '—')}</div>
      <div class="focus__meter">${progressBar(stats.percent, stats.percent === 100 ? 'green' : 'ink', 5)}<span>${stats.passed}/${stats.total} 关卡</span></div>
      <p class="focus__note">${esc(def?.objective ?? '方法包未提供本阶段目标')}</p>
      ${outputs.length ? `<p class="focus__ev">本阶段应交：${esc(outputs.join(' · '))}</p>` : ''}
    </div>
    <div class="focus__cell">
      <div class="focus__label">卡在哪</div>
      <div class="focus__title">${blockers.length === 0 ? '没有阻塞' : `${blockers.length} 项待处理`}${high ? ` · ${high} 项高优先` : ''}</div>
      ${
        blockers.length === 0
          ? '<p class="focus__note">校验通过、指标可复算、契约与准入都已登记。</p>'
          : `<div class="focus__list">
              ${blockers
                .slice(0, 3)
                .map(
                  (item) => `<div class="focus__item">
                    <span class="risk-item__level risk-item__level--${item.level === '高' ? '高' : item.level === '中' ? '中' : '低'}">${esc(item.level)}</span>
                    <span>${esc(item.title)}</span>
                  </div>`
                )
                .join('')}
            </div>
            ${blockers.length > 3 ? `<p class="focus__ev">另有 ${blockers.length - 3} 项见「风险与阻塞」</p>` : ''}`
      }
    </div>
    <div class="focus__cell">
      <div class="focus__label">下一道关卡</div>
      <div class="focus__title">${nextGate ? esc(nextGate.label) : '当前阶段关卡已满足'}</div>
      ${
        nextGate
          ? `<p class="focus__ev">需要证据：${esc((nextGate.required_evidence ?? []).join('、') || '见方法包')}</p>
             <p class="focus__note">本阶段还有 ${pending.length} 道关卡待完成，共 ${stats.total} 道。</p>`
          : '<p class="focus__note">可以推进到下一阶段：在 engagement.yaml 里把阶段状态改为 passed，再跑 lint + build:data。</p>'
      }
    </div>
  </div>`;
}

function actionCard(workspace, record) {
  const actions = collectActions(workspace, record);
  return `<div class="card">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('sparkles', 16)} 下一步动作</div>
        <div class="card__sub">按当前数据推出来的待办，改完 YAML 再跑 <code>npm run lint &amp;&amp; npm run build:data</code></div>
      </div>
      ${badge(`${actions.length} 项`, actions.length > 0 ? 'amber' : 'green')}
    </div>
    <div class="card__body">
      <div class="action-list">
        ${actions
          .map(
            (action, index) => `<div class="action-item">
              <span class="action-item__idx">${index + 1}</span>
              <div class="action-item__body">
                <div class="action-item__title">${esc(action.title)}</div>
                <p class="action-item__why">${esc(action.why)}</p>
                <div class="action-item__where">${esc(action.where)}</div>
              </div>
            </div>`
          )
          .join('')}
      </div>
    </div>
  </div>`;
}

function recentCard(record) {
  const items = collectRecent(record);
  return `<div class="card">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('clock', 16)} 最近变化</div>
        <div class="card__sub">按日期倒序，取自证据、结论、指标、交付物与评测记录</div>
      </div>
      ${badge(`${items.length} 条`, 'neutral')}
    </div>
    <div class="card__body">
      ${
        items.length === 0
          ? '<p class="source-muted">还没有带日期的记录。登记证据后这里会出现时间线。</p>'
          : `<div class="recent-list">
              ${items
                .map(
                  (item) => `<div class="recent-item">
                    <span class="recent-item__date">${esc(String(item.date).slice(0, 10))}</span>
                    ${badge(item.kind, 'neutral')}
                    <span class="recent-item__text">${esc(item.text)}</span>
                  </div>`
                )
                .join('')}
            </div>`
      }
    </div>
  </div>`;
}

function kpis(workspace, record) {
  const current = currentStageOf(workspace, record);
  const currentDef = current ? packStage(workspace, current.id) : null;
  const totalStages = workspace.pack?.stages?.length ?? record.stages?.length ?? 0;
  const gates = gateStats(record);
  const blockers = collectBlockers(workspace, record);
  const highCount = blockers.filter((item) => item.level === '高').length;
  const blockerTone = highCount > 0 ? 'red' : blockers.length > 0 ? 'amber' : 'green';
  return `<div class="kpis">
    <div class="kpi">
      <div class="kpi__top"><span class="kpi__label">当前阶段</span><span class="kpi__icon">${icon('flow', 14)}</span></div>
      <div class="kpi__value">${String(currentDef?.order ?? '—').padStart(2, '0')}<small>/ ${String(totalStages).padStart(2, '0')}</small></div>
      <div class="kpi__meta">${esc(currentDef?.name ?? current?.id ?? '—')}</div>
    </div>
    <div class="kpi">
      <div class="kpi__top"><span class="kpi__label">关卡通过</span><span class="kpi__icon">${icon('chart', 14)}</span></div>
      <div class="kpi__value">${gates.percent}<small>%</small></div>
      <div class="kpi__bar">${progressBar(gates.percent, 'ink', 5)}</div>
      <div class="kpi__meta"><strong>${gates.passed}/${gates.total}</strong> 关卡已满足</div>
    </div>
    <div class="kpi">
      <div class="kpi__top"><span class="kpi__label">证据与产物</span><span class="kpi__icon">${icon('file', 14)}</span></div>
      <div class="kpi__value">${record.evidence?.length ?? 0}<small> 条证据</small></div>
      <div class="kpi__meta">交付物 ${record.artifacts?.length ?? 0} 项 · 结论 ${record.claims?.length ?? 0} 条</div>
    </div>
    <div class="kpi">
      <div class="kpi__top"><span class="kpi__label">阻塞项</span><span class="kpi__icon">${icon('alert', 14)}</span></div>
      <div class="kpi__value">${blockers.length}<small> 项</small></div>
      <div class="kpi__meta">${blockers.length === 0 ? '校验、指标、契约都没有问题' : badge(blockerTone === 'red' ? `${highCount} 项高优先` : '需要处理', blockerTone)}</div>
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

function riskCard(workspace, record) {
  const items = collectBlockers(workspace, record);
  return `<div class="card">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('alert', 16)} 风险与阻塞</div>
        <div class="card__sub">${items.length} 项待关注 · 来自 lint 校验、关卡状态、指标复算与契约登记</div>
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
                  <span class="risk-item__level risk-item__level--${esc(item.level)}">${esc(item.level)}</span>
                  <div class="risk-item__text">${esc(item.title)}<p>${esc(item.detail)}</p></div>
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

function paired(primary, secondary) {
  if (primary && secondary) return `<div class="section split--even split">${primary}${secondary}</div>`;
  if (primary) return `<div class="section">${primary}</div>`;
  return secondary ? `<div class="section">${secondary}</div>` : '';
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

    const view = loadView();
    const show = (id) => view.sections[id] === true;
    const current = currentStageOf(workspace, record);
    const stage = (record.stages ?? []).find((item) => item.id === selectedStageId) ?? current;

    return `<div class="dash ${view.density === 'compact' ? 'dash--compact' : ''}">
      ${head(workspace, record, view)}
      ${focusCard(workspace, record)}
      ${kpis(workspace, record)}
      <div class="section">${actionCard(workspace, record)}</div>
      ${show('flow') ? `<div class="section">${stageRail(workspace, record)}</div>` : ''}
      ${paired(show('flow') ? gateCard(workspace, record, stage) : '', show('risk') ? riskCard(workspace, record) : '')}
      ${paired(show('admission') ? admissionCard(record) : '', show('acceptance') ? acceptanceCard(workspace, record) : '')}
      ${show('recent') ? `<div class="section">${recentCard(record)}</div>` : ''}
      ${show('eval') ? `<div class="section">${evalCard(workspace, record)}</div>` : ''}
      ${paired(show('metric') ? metricCard(workspace, record) : '', show('deliverables') ? deliverablesCard(workspace, record) : '')}
      ${show('claims') ? `<div class="section">${claimsCard(record)}</div>` : ''}
    </div>`;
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
    root.querySelector('[data-dash-view]')?.addEventListener('click', () => {
      const view = loadView();
      viewModal(
        view,
        (id, on) => {
          view.sections[id] = on;
          saveView(view);
          rerender();
        },
        (density) => {
          view.density = density;
          saveView(view);
          rerender();
        }
      );
    });
    const record = state.workspace ? selectRecord(state.workspace) : null;
    root.querySelector('#export-pack')?.addEventListener('click', () => {
      if (record) exportPack(state.workspace, record);
    });
  },
};
