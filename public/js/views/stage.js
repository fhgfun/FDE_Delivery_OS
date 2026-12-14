import { getStage, advanceStage, toggleGate } from '../store.js';
import { icon, esc, badge, progressBar, toast, openDrawer } from '../ui.js';
import { navigate } from '../router.js';

const STATUS = {
  done: ['已完成', 'green'],
  active: ['进行中', 'amber'],
  upcoming: ['待开始', 'outline'],
};

const MODULE = {
  1: { path: '/research', name: '进入调研工作台' },
  2: { path: '/scenarios', name: '进入场景评估' },
  3: { path: '/data', name: '进入数据与知识' },
  4: { path: '/architecture', name: '进入架构与构建' },
  5: { path: '/architecture', name: '查看服务流程' },
  6: { path: '/validation', name: '进入验证与上线' },
  7: { path: '/validation', name: '查看看板上线' },
  8: { path: '/deliverables', name: '进入交付物中心' },
};

const METHOD = {
  1: '方法：沿一件真实任务追问「谁来做 / 信息怎么走 / 谁要复核」，并把痛点落到岗位与动作层。',
  2: '方法：六指标同表比较，ROI =（收益 − 投入）÷ 投入；先解决造成阻塞的那一环。',
  3: '方法：六步清洗（解析、清理、切分、元数据、统一标准、标记权限），静态知识与实时查询分流。',
  4: '方法：三个部署方式与九个逻辑层；步骤固定的任务优先 Workflow，需要判断与多工具协同时用 Agent。',
  5: '方法：用用户 / AI / 业务系统三条泳道划清边界，工具权限由业务系统校验，失败路径要可重试、可转人工。',
  6: '方法：真实数据与真实用户试运行，对照准确率、延迟、使用率与 ROI 判断是否达标。',
  7: '方法：灰度放量、权限收敛、监控告警与回滚演练，关键操作保留人工确认。',
  8: '方法：用使用数据与业务反馈驱动迭代，并重新评估下一个高价值场景。',
};

const DELIV_STATUS = {
  done: ['已交付', 'green'],
  doing: ['进行中', 'amber'],
  todo: ['待开始', 'outline'],
};

function stageDeliverables(state, stageId) {
  return state.deliverables.filter((d) => d.stage === stageId);
}

export default {
  title: '阶段详情',
  render(state, params) {
    const stage = getStage(params.id);
    if (!stage) {
      return `<div class="card"><div class="card__body">未找到该阶段。<a class="btn btn--ghost" href="#/">返回驾驶舱</a></div></div>`;
    }
    const status = STATUS[stage.status];
    const done = stage.gate.filter((g) => g.done).length;
    const total = stage.gate.length;
    const deliverables = stageDeliverables(state, stage.id);
    const module = MODULE[stage.id];
    const prev = getStage(stage.id - 1);
    const next = getStage(stage.id + 1);

    return `
    <div class="page-head">
      <div>
        <div class="eyebrow"><span class="eyebrow__line"></span> 交付流程 · 阶段 ${String(stage.id).padStart(2, '0')}</div>
        <h1 class="page-title">${esc(stage.name)}</h1>
        <p class="page-sub">${esc(stage.objective)}</p>
      </div>
      <div class="head-actions">
        <a class="btn btn--ghost" href="#/">${icon('arrowLeft', 14)} 返回驾驶舱</a>
        <a class="btn btn--primary" href="#${module.path}">${module.name} ${icon('arrowUpRight', 13)}</a>
      </div>
    </div>

    <div class="stage-hero card">
      <div class="stage-hero__left">
        <div class="stage-hero__num">${String(stage.id).padStart(2, '0')}</div>
        <div>
          <div class="chip-row" style="margin-bottom:6px">
            ${badge(status[0], status[1])}
            ${badge(stage.status === 'done' ? `完成于 ${stage.completedAt}` : `关卡目标 ${state.project.gateDate}`, 'outline')}
          </div>
          <h1>${esc(stage.name)}</h1>
          <p>${esc(METHOD[stage.id])}</p>
        </div>
      </div>
      <div class="stage-hero__right">
        <div class="stage-meta"><span>阶段负责人</span><strong>${esc(stage.owner)}</strong></div>
        <div class="stage-meta"><span>阶段进度</span><strong>${stage.progress}%</strong></div>
        ${progressBar(stage.progress, stage.status === 'done' ? 'green' : 'ink', 6)}
      </div>
    </div>

    <div class="split">
      <div class="card">
        <div class="card__head">
          <div>
            <div class="card__title">${icon('flow', 16)} 关键流程</div>
            <div class="card__sub">这一阶段按什么顺序推进</div>
          </div>
          <span class="badge badge--outline">${stage.flow.length} 个步骤</span>
        </div>
        <div class="card__body">
          <div class="flow-list">
            ${stage.flow
              .map(
                (step, i) => `<div class="flow-item">
                  <span class="flow-item__num">${i + 1}</span>
                  <p>${esc(step)}</p>
                </div>`
              )
              .join('')}
          </div>
          <div class="note-box"><strong>关键活动：</strong>${stage.activities.map((a) => esc(a)).join(' · ')}</div>
          <div class="note-box"><strong>阶段提示：</strong>${esc(stage.note)}</div>
        </div>
      </div>

      <div class="card">
        <div class="card__head">
          <div>
            <div class="card__title">${icon('shield', 16)} 关卡检查</div>
            <div class="card__sub">全部满足后才能推进到下一阶段</div>
          </div>
          ${badge(`${done}/${total}`, done === total ? 'green' : 'amber')}
        </div>
        <div class="card__body">
          <div class="gate-list">
            ${stage.gate
              .map(
                (g, i) => `<button class="gate-item ${g.done ? 'is-done' : ''}" data-gate="${stage.id}" data-index="${i}">
                  <span class="gate-item__box">${icon('check', 10)}</span>
                  <span>${esc(g.label)}</span>
                  <span class="gate-item__idx">${String(i + 1).padStart(2, '0')}</span>
                </button>`
              )
              .join('')}
          </div>
          <div class="gate-summary">${icon(done === total ? 'check' : 'clock', 14)} ${done === total ? '关卡条件已满足，可以推进。' : `还有 ${total - done} 项未满足，推进后会自动记录项目动态。`}</div>
          ${
            stage.status === 'active'
              ? `<div class="gate-actions"><button class="btn btn--primary" id="stage-advance">${icon('check', 15)} 完成关卡并推进</button></div>`
              : `<div class="gate-actions"><button class="btn btn--ghost" disabled>${stage.status === 'done' ? '该阶段已完成' : '阶段尚未激活'}</button></div>`
          }
          <div class="drawer-actions" style="margin-top:12px">
            ${prev ? `<a class="btn btn--ghost btn--sm" href="#/stage/${prev.id}">${icon('arrowLeft', 12)} 阶段 ${String(prev.id).padStart(2, '0')}</a>` : ''}
            ${next ? `<a class="btn btn--ghost btn--sm" href="#/stage/${next.id}">阶段 ${String(next.id).padStart(2, '0')} ${icon('chevronRight', 12)}</a>` : ''}
          </div>
        </div>
      </div>
    </div>

    <div class="section split">
      <div class="card">
        <div class="card__head">
          <div>
            <div class="card__title">${icon('file', 16)} 阶段产出</div>
            <div class="card__sub">${deliverables.length} 项交付物</div>
          </div>
          <a class="card__link" href="#/deliverables">交付物中心 ${icon('chevronRight', 12)}</a>
        </div>
        <div class="card__body">
          ${deliverables
            .map((d) => {
              const st = DELIV_STATUS[d.status];
              return `<button class="output-item" data-deliv="${d.id}" style="width:100%;background:none;border-left:0;border-right:0;border-top:0;text-align:left">
                ${icon('file', 14)}
                <span style="flex:1">${esc(d.name)}</span>
                ${badge(st[0], st[1])}
              </button>`;
            })
            .join('')}
        </div>
      </div>

      <div class="card">
        <div class="card__head">
          <div>
            <div class="card__title">${icon('book', 16)} 阶段方法</div>
            <div class="card__sub">来自 FDE 全流程方法库</div>
          </div>
        </div>
        <div class="card__body">
          <div class="mini-list">
            <div class="mini-list__item">${icon('check', 14)}<span>每一步都有明确产出与责任人，避免“调研完只剩一份会议纪要”。</span></div>
            <div class="mini-list__item">${icon('check', 14)}<span>关卡未满足时，允许回退到上一阶段修正，而不是带病推进。</span></div>
            <div class="mini-list__item">${icon('check', 14)}<span>现场验证结果可能要求重新定义最初的问题。</span></div>
          </div>
          <div class="note-box"><strong>${esc(stage.name)}：</strong>${esc(stage.note)}</div>
        </div>
      </div>
    </div>
  `;
  },
  mount(root, state, params) {
    const stage = getStage(params.id);
    if (!stage) return;
    root.querySelectorAll('[data-gate]').forEach((btn) => {
      btn.addEventListener('click', () => toggleGate(btn.dataset.gate, Number(btn.dataset.index)));
    });
    root.querySelectorAll('[data-deliv]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const d = state.deliverables.find((item) => item.id === btn.dataset.deliv);
        if (!d) return;
        const st = DELIV_STATUS[d.status];
        openDrawer({
          title: d.name,
          subtitle: `阶段 ${String(d.stage).padStart(2, '0')} · 更新于 ${d.updated}`,
          body: `
            <div class="chip-row" style="margin-bottom:16px">${badge(st[0], st[1])}${badge(`阶段 ${d.stage}`, 'outline')}</div>
            <p class="modal-copy">${esc(d.summary)}</p>
            <div class="note-box" style="margin-top:16px">该交付物的完整内容可在「交付物中心」中查看与导出。演示版本中，部分文档基于项目数据自动生成。</div>
          `,
          footer: `<a class="btn btn--ghost" href="#/deliverables" data-close="1">前往交付物中心</a>`,
        });
      });
    });
    const advance = root.querySelector('#stage-advance');
    if (advance) {
      advance.addEventListener('click', () => {
        const result = advanceStage();
        if (result.ok) {
          toast(result.next ? `关卡通过，已进入阶段 ${String(result.next.id).padStart(2, '0')} · ${result.next.name}` : '全部阶段已完成', 'success');
          navigate(result.next ? `/stage/${result.next.id}` : '/');
        } else {
          toast(result.message, 'error');
        }
      });
    }
  },
};
