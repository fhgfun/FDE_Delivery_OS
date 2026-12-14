import { setDeployment, setPattern } from '../store.js';
import { icon, esc, badge, toast, downloadFile } from '../ui.js';
import { rerender } from '../router.js';

let activeLayer = 'L4';

const DEPLOYMENTS = [
  { id: 'cloud', name: '云端模型', icon: 'external', desc: '通用能力较强、接入快，适合尽快验证场景。需估算 Token 调用费用。' },
  { id: 'local', name: '本地部署', icon: 'lock', desc: '适合数据安全、网络隔离与自主可控要求较高的企业，需计入服务器与运维成本。' },
  { id: 'hybrid', name: '混合部署', icon: 'layers', desc: '简单任务走云端，敏感任务留在本地；提前定义任务路由策略。' },
];

const DEPLOY_NOTE = {
  cloud: '当前为云端方案：接入最快，适合验证阶段；需关注 Token 成本与数据出境边界。',
  local: '当前为本地方案：数据完全留在企业内网，需要额外投入 GPU 服务器与运维人力。',
  hybrid: '当前为混合方案：通用问答走云端，客户资料与工单摘要留在本地模型，兼顾成本与数据边界。',
};

const LAYER_STATUS = {
  ready: ['已就绪', 'green'],
  building: ['建设中', 'amber'],
  planned: ['待启动', 'outline'],
};

function layerDetail(layer) {
  if (!layer) return '';
  const st = LAYER_STATUS[layer.status];
  return `
    <div class="layer-detail">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
        <h3>${esc(layer.id)} · ${esc(layer.name)}</h3>
        ${badge(st[0], st[1])}
      </div>
      <p>${esc(layer.desc)}</p>
      <div class="chip-list">${layer.items.map((item) => `<span class="chip">${esc(item)}</span>`).join('')}</div>
      <div class="note-box" style="margin-top:12px"><strong>责任线：</strong>${esc(layer.owner)} · 九层可以共享部署，执行反馈与持续评估贯穿各层。</div>
    </div>`;
}

function exportArchitecture(state) {
  const lines = [
    '# AI 系统总体架构',
    '',
    `- 部署方式：${state.architecture.deployment === 'hybrid' ? '混合部署' : state.architecture.deployment === 'cloud' ? '云端模型' : '本地部署'}`,
    `- 成本估算：${state.architecture.cost}`,
    `- 任务编排：${state.architecture.pattern === 'workflow' ? 'Workflow' : 'Agent'}`,
    '',
    '## 九个逻辑层',
    ...state.architecture.layers.map((l) => `- ${l.id} ${l.name}：${l.desc}（${l.items.join('、')}）`),
    '',
    '## 工具与权限',
    ...state.architecture.tools.map((t) => `- ${t.name}｜${t.access}｜风险 ${t.risk}｜${t.policy}`),
    '',
    '## 服务流程（三条泳道）',
    ...state.architecture.swimlanes.map((lane) => `- ${lane.lane}：${lane.steps.join(' → ')}`),
    '',
    '## 失败路径',
    ...state.architecture.failurePaths.map((f) => `- ${f.title}：${f.action}`),
  ];
  downloadFile('XX零售-AI系统总体架构.md', lines.join('\n'));
  toast('架构说明已导出', 'success');
}

export default {
  title: '架构与构建',
  render(state) {
    const arch = state.architecture;
    const layer = arch.layers.find((l) => l.id === activeLayer) || arch.layers[0];
    activeLayer = layer.id;
    return `
    <div class="page-head">
      <div>
        <div class="eyebrow"><span class="eyebrow__line"></span> 阶段 04 - 05 · 架构搭建与场景开发</div>
        <h1 class="page-title">架构与构建</h1>
        <p class="page-sub">把部署方式与知识服务放进同一套架构，用九层逻辑层划清职责，再把 AI 接进真实业务流程。</p>
      </div>
      <div class="head-actions">
        <a class="btn btn--ghost" href="#/stage/5">查看阶段五 ${icon('chevronRight', 13)}</a>
        <button class="btn btn--primary" id="export-arch">${icon('download', 14)} 导出架构说明</button>
      </div>
    </div>

    <div class="stat-strip">
      <div class="stat-strip__item"><div class="stat-strip__label">部署方式</div><div class="stat-strip__value" style="font-size:15px">${arch.deployment === 'hybrid' ? '混合部署' : arch.deployment === 'cloud' ? '云端模型' : '本地部署'}</div></div>
      <div class="stat-strip__item"><div class="stat-strip__label">模型成本估算</div><div class="stat-strip__value" style="font-size:15px">${esc(arch.cost)}</div></div>
      <div class="stat-strip__item"><div class="stat-strip__label">逻辑层</div><div class="stat-strip__value">9<small> 层</small></div></div>
      <div class="stat-strip__item"><div class="stat-strip__label">已注册工具</div><div class="stat-strip__value">${arch.tools.length}<small> 个</small></div></div>
    </div>

    <div class="card section" style="margin-top:0">
      <div class="card__head">
        <div>
          <div class="card__title">${icon('layers', 16)} 选择模型部署方式</div>
          <div class="card__sub">先看任务与数据要求，再决定云、本地或混合</div>
        </div>
        <span class="badge badge--outline">阶段四设计</span>
      </div>
      <div class="card__body">
        <div class="deploy-grid">
          ${DEPLOYMENTS.map(
            (d) => `<button class="deploy-card ${arch.deployment === d.id ? 'is-active' : ''}" data-deploy="${d.id}">
              <div class="deploy-card__name">${icon(d.icon, 14)} ${d.name} ${arch.deployment === d.id ? badge('当前', 'green') : ''}</div>
              <div class="deploy-card__desc">${esc(d.desc)}</div>
            </button>`
          ).join('')}
        </div>
        <div class="insight" style="margin-top:12px">
          <span class="insight__icon">${icon('shield', 15)}</span>
          <p>${esc(DEPLOY_NOTE[arch.deployment])} 业务系统通过统一模型服务层访问模型，便于管理调用，也便于替换供应商。</p>
        </div>
      </div>
    </div>

    <div class="section split">
      <div class="card">
        <div class="card__head">
          <div>
            <div class="card__title">${icon('layers', 16)} 九层逻辑架构</div>
            <div class="card__sub">点击任意一层查看职责与组件</div>
          </div>
          <span class="badge badge--outline">总体架构图</span>
        </div>
        <div class="card__body">
          <div class="layer-stack">
            ${arch.layers
              .map((l) => {
                const st = LAYER_STATUS[l.status];
                return `<button class="layer-row ${l.id === activeLayer ? 'is-active' : ''}" data-layer="${l.id}">
                  <span class="layer-row__id">${l.id}</span>
                  <span class="layer-row__name">${esc(l.name)}</span>
                  <span class="layer-row__desc">${esc(l.desc)}</span>
                  ${badge(st[0], st[1])}
                </button>`;
              })
              .join('')}
          </div>
        </div>
      </div>

      <div class="stack">
        ${layerDetail(layer)}
        <div class="card">
          <div class="card__head">
            <div>
              <div class="card__title">${icon('flow', 16)} Workflow 还是 Agent</div>
              <div class="card__sub">按任务特点选择，不要为了“智能”而智能</div>
            </div>
          </div>
          <div class="card__body">
            <div class="pattern-grid">
              <button class="pattern-card ${arch.pattern === 'workflow' ? 'is-active' : ''}" data-pattern="workflow">
                <strong>${icon('route', 14)} Workflow ${arch.pattern === 'workflow' ? badge('已选', 'green') : ''}</strong>
                <p>步骤固定、规则清楚。编排执行顺序，每个环节按既定规则推进，更容易控制和维护。</p>
              </button>
              <button class="pattern-card ${arch.pattern === 'agent' ? 'is-active' : ''}" data-pattern="agent">
                <strong>${icon('bot', 14)} Agent ${arch.pattern === 'agent' ? badge('已选', 'green') : ''}</strong>
                <p>需要判断、调用多个工具。管理多步任务，跟踪状态，并根据执行结果决定下一步。</p>
              </button>
            </div>
            <div class="note-box"><strong>当前选择：</strong>${arch.pattern === 'workflow' ? '标准客服问答步骤固定，优先 Workflow。' : '复杂投诉排查需要多工具协同，使用 Agent。'} 退款与特殊投诉转交人工审核。</div>
          </div>
        </div>
      </div>
    </div>

    <div class="card section">
      <div class="card__head">
        <div>
          <div class="card__title">${icon('tool', 16)} 工具与权限</div>
          <div class="card__sub">涉及真实业务操作时，权限校验必须由业务系统执行</div>
        </div>
        <span class="badge badge--outline">${arch.tools.length} 个工具</span>
      </div>
      <div class="card__body" style="padding-top:8px">
        <table class="tool-table">
          <thead><tr><th>工具</th><th>系统</th><th>权限</th><th>风险</th><th>策略</th><th>状态</th></tr></thead>
          <tbody>
            ${arch.tools
              .map(
                (t) => `<tr>
                  <td style="font-weight:500">${esc(t.name)}</td>
                  <td style="color:var(--muted)">${esc(t.system)}</td>
                  <td>${badge(t.access === '读' ? '只读' : '写入', t.access === '读' ? 'blue' : 'amber')}</td>
                  <td>${badge(t.risk, t.risk === '高' ? 'red' : t.risk === '中' ? 'amber' : 'green')}</td>
                  <td style="color:var(--muted)">${esc(t.policy)}</td>
                  <td>${badge(t.status, t.status === '已注册' ? 'green' : t.status === '人工保留' ? 'outline' : 'amber')}</td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="section split">
      <div class="card">
        <div class="card__head">
          <div>
            <div class="card__title">${icon('flow', 16)} 服务流程 · 三条泳道</div>
            <div class="card__sub">从用户提问开始，划清用户、AI 与业务系统的职责</div>
          </div>
        </div>
        <div class="card__body">
          <div class="swimlane">
            ${arch.swimlanes
              .map(
                (lane) => `<div class="swimlane__row" data-lane="${lane.lane === 'AI 系统' ? 'ai' : lane.lane === '业务系统' ? 'system' : 'user'}">
                  <div class="swimlane__label">${esc(lane.lane)}</div>
                  <div class="swimlane__steps">
                    ${lane.steps.map((step) => `<div class="swimstep">${esc(step)}</div>`).join('')}
                  </div>
                </div>`
              )
              .join('')}
          </div>
          <div class="note-box"><strong>边界：</strong>知识足够时 AI 直接回答；需要操作时发起工具调用；退款和特殊投诉可转交人工审核。权限校验由业务系统执行。</div>
        </div>
      </div>

      <div class="card">
        <div class="card__head">
          <div>
            <div class="card__title">${icon('alert', 16)} 失败路径</div>
            <div class="card__sub">开发时就把异常写清楚</div>
          </div>
        </div>
        <div class="card__body">
          ${arch.failurePaths
            .map(
              (f) => `<div class="risk-item">
                <span class="risk-item__level risk-item__level--中" style="width:22px">!</span>
                <div class="risk-item__text">${esc(f.title)}<p>${esc(f.action)}</p></div>
              </div>`
            )
            .join('')}
          <div class="note-box"><strong>验收：</strong>异常时能重试，关键操作能人工确认或移交。</div>
        </div>
      </div>
    </div>
  `;
  },
  mount(root, state) {
    root.querySelectorAll('[data-deploy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setDeployment(btn.dataset.deploy);
        toast('部署方式已更新');
      });
    });
    root.querySelectorAll('[data-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeLayer = btn.dataset.layer;
        rerender();
      });
    });
    root.querySelectorAll('[data-pattern]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setPattern(btn.dataset.pattern);
        toast(btn.dataset.pattern === 'workflow' ? '已选择 Workflow 编排' : '已选择 Agent 编排');
      });
    });
    root.querySelector('#export-arch')?.addEventListener('click', () => exportArchitecture(state));
  },
};
