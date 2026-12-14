import {
  getScenario,
  scenarioValue,
  scenarioFeasibility,
  scenarioPriority,
  roiOf,
  updateScenario,
  setMvpScenario,
} from '../store.js';
import { icon, esc, badge, toast } from '../ui.js';
import { rerender } from '../router.js';

let selectedId = 'sc-knowledge';

const INDICATORS = [
  { key: 'labor', label: '人工成本', hint: '5 = 可节省更多' },
  { key: 'efficiency', label: '处理效率', hint: '5 = 提升更大' },
  { key: 'accuracy', label: '准确率', hint: '5 = 更易达标' },
  { key: 'cost', label: '系统成本', hint: '5 = 成本更可控' },
  { key: 'value', label: '业务价值', hint: '5 = 价值更高' },
  { key: 'difficulty', label: '实施难度', hint: '1 = 更容易' },
];

const CONDITIONS = [
  { key: 'data', label: '数据', note: '数据是否存在、由谁保管' },
  { key: 'connection', label: '连接', note: '系统间能否交换数据' },
  { key: 'format', label: '格式', note: '字段是否统一、是否过期' },
  { key: 'rules', label: '规则', note: '哪些判断依赖经验' },
  { key: 'automation', label: '自动化', note: '系统能否自动执行' },
];

const COND_ORDER = ['满足', '部分', '缺失'];
const COND_TONE = { 满足: 'green', 部分: 'amber', 缺失: 'red' };

function scoreTone(score) {
  if (score >= 4.3) return 'green';
  if (score >= 3.5) return 'amber';
  return 'outline';
}

function matrix(state, selected) {
  return `
    <div class="card">
      <div class="card__head">
        <div>
          <div class="card__title">${icon('chart', 16)} 优先级矩阵</div>
          <div class="card__sub">业务价值 × 落地可行性 · 点击圆点切换场景</div>
        </div>
        <div class="chip-row"><span class="badge badge--green">MVP</span><span class="badge badge--outline">候选</span></div>
      </div>
      <div class="card__body">
        <div class="matrix-wrap" style="position:relative">
          <span class="matrix__axis-y">业务价值 →</span>
          <div class="matrix">
            <span class="matrix__quadrant" style="left:54%;top:8%">立即落地</span>
            <span class="matrix__quadrant" style="left:6%;top:8%">重点攻坚</span>
            <span class="matrix__quadrant" style="left:54%;bottom:8%">顺手做</span>
            <span class="matrix__quadrant" style="left:6%;bottom:8%">暂缓</span>
            ${state.scenarios
              .map((s) => {
                const x = (scenarioFeasibility(s) / 5) * 100;
                const y = (scenarioValue(s) / 5) * 100;
                const isActive = s.id === selected.id;
                return `<button class="matrix__dot ${s.status === 'mvp' ? 'matrix__dot--mvp' : 'matrix__dot--candidate'} ${isActive ? 'is-active' : ''}"
                  style="left:${x}%;bottom:${y}%"
                  data-scenario="${s.id}"
                  title="${esc(s.name)} · 价值 ${scenarioValue(s).toFixed(1)} / 可行性 ${scenarioFeasibility(s).toFixed(1)}"></button>
                  ${isActive ? `<span class="matrix__label" style="left:${x}%;bottom:${y}%">${esc(s.name)}</span>` : ''}`;
              })
              .join('')}
          </div>
          <div class="matrix__axis"><span>低</span><span>落地可行性 →</span><span>高</span></div>
        </div>
      </div>
    </div>`;
}

function roiCard(scenario) {
  const roi = roiOf(scenario);
  return `
    <div class="card">
      <div class="card__head">
        <div>
          <div class="card__title">${icon('target', 16)} ROI 测算</div>
          <div class="card__sub">先做一笔可复核的账，再决定是否投入</div>
        </div>
      </div>
      <div class="card__body">
        <div class="roi-box">
          <div class="form-field">
            <label>年收益（万元）</label>
            <input class="input" id="roi-benefit" type="number" min="0" step="1" value="${scenario.roi.benefit}"/>
          </div>
          <div class="form-field">
            <label>总投入（万元）</label>
            <input class="input" id="roi-investment" type="number" min="1" step="1" value="${scenario.roi.investment}"/>
          </div>
          <div class="roi-result">
            <div class="roi-result__value" id="roi-value">${roi.toFixed(1)}%</div>
            <div class="roi-result__label">预计 ROI</div>
          </div>
        </div>
        <div class="formula" style="margin-top:10px">ROI =（年收益 − 总投入）÷ 总投入 × 100%</div>
        <p class="form-hint" style="margin-top:8px">除节省人工，还应计入响应速度、服务质量、客户体验与跨部门协作效率。</p>
      </div>
    </div>`;
}

export default {
  title: '场景评估',
  render(state) {
    let selected = getScenario(selectedId) || state.scenarios[0];
    selectedId = selected.id;
    const mvp = state.scenarios.find((s) => s.status === 'mvp') || selected;
    const highPriority = state.scenarios.filter((s) => scenarioPriority(s) >= 4.3).length;
    return `
    <div class="page-head">
      <div>
        <div class="eyebrow"><span class="eyebrow__line"></span> 阶段 02 · 业务与技术诊断</div>
        <h1 class="page-title">场景评估</h1>
        <p class="page-sub">用同一组指标比较投入、收益与落地难度。先回答“做得到吗”和“划算吗”，再确定首个 MVP。</p>
      </div>
      <div class="head-actions">
        <button class="btn btn--ghost" id="recalc">${icon('refresh', 14)} 重新测算</button>
        ${
          selected.status === 'mvp'
            ? `<button class="btn btn--soft" disabled>${icon('check', 14)} 当前 MVP</button>`
            : `<button class="btn btn--accent" id="set-mvp">${icon('target', 14)} 设为首个 MVP</button>`
        }
      </div>
    </div>

    <div class="stat-strip">
      <div class="stat-strip__item"><div class="stat-strip__label">候选场景</div><div class="stat-strip__value">${state.scenarios.length}<small> 个</small></div></div>
      <div class="stat-strip__item"><div class="stat-strip__label">当前 MVP</div><div class="stat-strip__value" style="font-size:13px;line-height:1.5">${esc(mvp.name)}</div></div>
      <div class="stat-strip__item"><div class="stat-strip__label">MVP 预期 ROI</div><div class="stat-strip__value">${roiOf(mvp).toFixed(1)}<small>%</small></div></div>
      <div class="stat-strip__item"><div class="stat-strip__label">优先落地</div><div class="stat-strip__value">${highPriority}<small> 个场景评分 ≥ 4.3</small></div></div>
    </div>

    <div class="scenario-layout">
      <div class="card">
        <div class="card__head">
          <div>
            <div class="card__title">${icon('layers', 16)} 候选场景</div>
            <div class="card__sub">按综合优先级排序</div>
          </div>
          <span class="badge badge--outline">${state.scenarios.length}</span>
        </div>
        <div class="card__body" style="padding-top:10px">
          ${[...state.scenarios]
            .sort((a, b) => scenarioPriority(b) - scenarioPriority(a))
            .map(
              (s) => `
            <button class="scenario-item ${s.id === selected.id ? 'is-active' : ''}" data-pick="${s.id}">
              <div class="scenario-item__head">
                <span class="scenario-item__name">${esc(s.name)}</span>
                ${s.status === 'mvp' ? badge('MVP', 'green') : ''}
              </div>
              <div class="scenario-item__meta">
                <span>${esc(s.dept)}</span><span>·</span><span>${esc(s.route)}</span>
                <span class="scenario-item__score">${scenarioPriority(s).toFixed(1)}</span>
              </div>
            </button>`
            )
            .join('')}
        </div>
      </div>

      <div class="stack">
        <div class="card">
          <div class="card__head">
            <div>
              <div class="card__title">${icon('target', 16)} ${esc(selected.name)}</div>
              <div class="card__sub">${esc(selected.desc)}</div>
            </div>
            <div class="chip-row">
              ${badge(selected.route, 'blue')}
              ${badge(selected.pattern, 'purple')}
              ${badge(`综合 ${scenarioPriority(selected).toFixed(1)}`, scoreTone(scenarioPriority(selected)))}
            </div>
          </div>
          <div class="card__body">
            ${selected.status === 'mvp' ? `<div class="mvp-banner">${icon('check', 15)} <span><strong>当前首个 MVP。</strong>范围已收敛为：${selected.scope.map(esc).join(' · ')}</span></div>` : ''}
            <div class="split--even split" style="gap:22px">
              <div>
                <div class="card__sub" style="margin-bottom:6px;font-weight:600;color:var(--ink-2)">六项指标评分</div>
                ${INDICATORS.map(
                  (ind) => `
                  <div class="indicator-row">
                    <span class="indicator-row__label" title="${ind.hint}">${ind.label}</span>
                    <div class="seg">
                      ${[1, 2, 3, 4, 5]
                        .map(
                          (n) => `<button class="seg__btn ${selected.indicators[ind.key] >= n ? 'is-on' : ''}" data-indicator="${ind.key}" data-score="${n}" title="${ind.hint}"></button>`
                        )
                        .join('')}
                    </div>
                    <span class="indicator-row__value">${selected.indicators[ind.key]}</span>
                  </div>`
                ).join('')}
                <p class="form-hint" style="margin-top:6px">点击色块调整评分；实施难度 1 = 更容易。</p>
              </div>

              <div>
                <div class="card__sub" style="margin-bottom:6px;font-weight:600;color:var(--ink-2)">五条件检查</div>
                <div class="condition-list">
                  ${CONDITIONS.map(
                    (c) => `
                    <div class="condition-row">
                      <span class="condition-row__name">${c.label}</span>
                      <span class="condition-row__note">${c.note}</span>
                      <button class="condition-btn" data-condition="${c.key}">${badge(selected.conditions[c.key], COND_TONE[selected.conditions[c.key]])}</button>
                    </div>`
                  ).join('')}
                </div>
                <div class="note-box" style="margin-top:10px">
                  <strong>建议：</strong>${esc(selected.route)}。${
                    selected.pattern === 'Workflow'
                      ? '步骤相对固定、规则清晰，用 Workflow 编排更可控，也更容易维护。'
                      : '需要多步判断与工具协同，适合用 Agent 管理任务状态与异常。'
                  }
                  涉及权限校验的操作交由业务系统执行。
                </div>
              </div>
            </div>
            <div class="chip-row" style="margin-top:12px">
              ${selected.scope.map((s) => `<span class="chip">${esc(s)}</span>`).join('')}
            </div>
            <div class="note-box"><strong>主要风险：</strong>${selected.risks.map((r) => esc(r)).join('；')}</div>
          </div>
        </div>

        <div class="split">
          ${matrix(state, selected)}
          ${roiCard(selected)}
        </div>
      </div>
    </div>
  `;
  },
  mount(root, state) {
    root.querySelectorAll('[data-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedId = btn.dataset.pick;
        rerender();
      });
    });
    root.querySelectorAll('[data-scenario]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedId = btn.dataset.scenario;
        rerender();
      });
    });
    root.querySelectorAll('[data-indicator]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const scenario = getScenario(selectedId);
        updateScenario(selectedId, (s) => {
          s.indicators[btn.dataset.indicator] = Number(btn.dataset.score);
        });
        toast(`「${scenario.name}」评分已更新`);
      });
    });
    root.querySelectorAll('[data-condition]').forEach((btn) => {
      btn.addEventListener('click', () => {
        updateScenario(selectedId, (s) => {
          const key = btn.dataset.condition;
          const idx = COND_ORDER.indexOf(s.conditions[key]);
          s.conditions[key] = COND_ORDER[(idx + 1) % COND_ORDER.length];
        });
      });
    });

    const benefit = root.querySelector('#roi-benefit');
    const investment = root.querySelector('#roi-investment');
    const roiValue = root.querySelector('#roi-value');
    const recalc = () => {
      const b = Number(benefit.value) || 0;
      const i = Math.max(1, Number(investment.value) || 1);
      roiValue.textContent = `${(((b - i) / i) * 100).toFixed(1)}%`;
    };
    const persist = () => {
      const b = Math.max(0, Number(benefit.value) || 0);
      const i = Math.max(1, Number(investment.value) || 1);
      updateScenario(selectedId, (s) => {
        s.roi.benefit = b;
        s.roi.investment = i;
      });
    };
    benefit?.addEventListener('input', recalc);
    investment?.addEventListener('input', recalc);
    benefit?.addEventListener('change', persist);
    investment?.addEventListener('change', persist);

    root.querySelector('#set-mvp')?.addEventListener('click', () => {
      setMvpScenario(selectedId);
      toast('已设为首个 MVP，首期范围同步更新', 'success');
    });
    root.querySelector('#recalc')?.addEventListener('click', () => {
      toast('已按最新评分与 ROI 重新排序', 'success');
      rerender();
    });
  },
};
