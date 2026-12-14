import { deliverableStats, getStage, mvpScenario, roiOf } from '../store.js';
import { icon, esc, badge, openDrawer, toast, downloadFile } from '../ui.js';
import { rerender } from '../router.js';

let stageFilter = '全部';
let statusFilter = '全部';

const STATUS = {
  done: ['已交付', 'green'],
  doing: ['进行中', 'amber'],
  todo: ['待开始', 'outline'],
};

function artifactMarkdown(state, d) {
  const stage = getStage(d.stage);
  return [
    `# ${d.name}`,
    '',
    `- 项目：${state.project.name}`,
    `- 客户：${state.project.client}`,
    `- 阶段：${String(d.stage).padStart(2, '0')} ${stage.name}`,
    `- 状态：${STATUS[d.status][0]}`,
    `- 更新：${d.updated}`,
    '',
    '## 摘要',
    d.summary,
    '',
    '## 阶段目标',
    stage.objective,
    '',
    '## 关键动作',
    ...stage.activities.map((a) => `- ${a}`),
    '',
    '## 关卡条件',
    ...stage.gate.map((g) => `- [${g.done ? 'x' : ' '}] ${g.label}`),
    '',
    '> 由 FDE Delivery OS 基于项目数据自动汇总（演示）。',
  ].join('\n');
}

function artifactHtml(state, d) {
  const stage = getStage(d.stage);
  const mvp = mvpScenario();
  const head = `
    <div class="chip-row" style="margin-bottom:14px">
      ${badge(STATUS[d.status][0], STATUS[d.status][1])}
      ${badge(`阶段 ${String(d.stage).padStart(2, '0')} · ${stage.name}`, 'outline')}
      ${badge(`更新 ${d.updated}`, 'outline')}
    </div>
    <p class="modal-copy">${esc(d.summary)}</p>`;

  if (d.id === 'd01') {
    return `${head}
      <h3>痛点清单</h3>
      <table><thead><tr><th>部门</th><th>痛点</th><th>频率 / 耗时</th><th>AI 适配</th></tr></thead><tbody>
        ${state.painPoints
          .map(
            (p) => `<tr><td>${esc(p.dept)}</td><td>${esc(p.title)}</td><td>${esc(p.volume)}</td><td>${esc(p.aiFit)}</td></tr>`
          )
          .join('')}
      </tbody></table>
      <h3>判断标准</h3>
      <ul><li>是否重复执行、规则是否清晰、是否有知识来源、耗时能否量化。</li><li>必须落到岗位与动作层，避免停在“提升效率”这类宽泛描述。</li></ul>`;
  }

  if (d.id === 'd09') {
    return `${head}
      <h3>ROI 初步测算</h3>
      <table><thead><tr><th>项目</th><th>数值</th></tr></thead><tbody>
        <tr><td>首个场景</td><td>${esc(mvp.name)}</td></tr>
        <tr><td>年收益</td><td>${mvp.roi.benefit} 万元</td></tr>
        <tr><td>总投入</td><td>${mvp.roi.investment} 万元</td></tr>
        <tr><td>预计 ROI</td><td><strong>${roiOf(mvp).toFixed(1)}%</strong></td></tr>
      </tbody></table>
      <div class="formula">ROI =（年收益 − 总投入）÷ 总投入 × 100%</div>
      <h3>收益构成</h3>
      <ul><li>节省客服重复查询与工单整理的人工成本。</li><li>缩短单次处理时长，提升响应速度与客户体验。</li><li>沉淀知识资产，降低新人培训周期与跨部门协作成本。</li></ul>`;
  }

  if (d.id === 'd10') {
    return `${head}
      <h3>首期 MVP 范围</h3>
      <p><strong>${esc(mvp.name)}：</strong>${esc(mvp.desc)}</p>
      <ul>${mvp.scope.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>
      <h3>边界与风险</h3>
      <ul>${mvp.risks.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      <h3>验收指标</h3>
      <ul><li>答案准确率 ≥ 90%，引用可追溯率 ≥ 95%。</li><li>P95 延迟 ≤ 2.5s，客服采纳率 ≥ 60%。</li><li>退款审批与特殊投诉保留人工决策。</li></ul>`;
  }

  if (d.id === 'd11') {
    return `${head}
      <h3>数据接入清单</h3>
      <table><thead><tr><th>数据源</th><th>类型</th><th>权限</th><th>状态</th></tr></thead><tbody>
        ${state.dataSources
          .map(
            (s) => `<tr><td>${esc(s.name)}</td><td>${esc(s.type)}</td><td>${esc(s.permission)}</td><td>${s.status === 'ready' ? '已就绪' : s.status === 'cleaning' ? '清洗中' : '待接入'}</td></tr>`
          )
          .join('')}
      </tbody></table>
      <h3>接入前核对</h3>
      <ul><li>网络连通性与身份认证。</li><li>访问权限与数据安全要求。</li><li>数据更新频率与责任人。</li></ul>`;
  }

  if (d.id === 'd14') {
    return `${head}
      <h3>权限矩阵（草案）</h3>
      <table><thead><tr><th>角色</th><th>可检索范围</th><th>敏感操作</th></tr></thead><tbody>
        <tr><td>一线客服</td><td>产品手册、退款政策、本人经手工单</td><td>不可查看他人订单</td></tr>
        <tr><td>客服主管</td><td>本团队工单与知识库</td><td>可审批例外退款</td></tr>
        <tr><td>产品支持</td><td>产品资料与版本记录</td><td>无客户数据权限</td></tr>
        <tr><td>技术运维</td><td>日志与检索配置</td><td>不可读取业务内容</td></tr>
      </tbody></table>
      <p>原则：检索前先鉴权，越权请求直接拒绝并记录审计日志；权限校验由业务系统执行。</p>`;
  }

  if (d.id === 'd15') {
    return `${head}
      <h3>九个逻辑层</h3>
      <table><thead><tr><th>层</th><th>职责</th><th>状态</th></tr></thead><tbody>
        ${state.architecture.layers
          .map(
            (l) => `<tr><td>${esc(l.id)} ${esc(l.name)}</td><td>${esc(l.desc)}</td><td>${l.status === 'ready' ? '已就绪' : l.status === 'building' ? '建设中' : '待启动'}</td></tr>`
          )
          .join('')}
      </tbody></table>
      <p>九个逻辑层可以共享部署；执行反馈与持续评估贯穿各层。</p>`;
  }

  if (d.id === 'd21') {
    return `${head}
      <h3>核心指标</h3>
      <table><thead><tr><th>指标</th><th>实测</th><th>目标</th></tr></thead><tbody>
        ${state.validation.metrics
          .map((m) => `<tr><td>${esc(m.name)}</td><td>${m.value}${esc(m.unit)}</td><td>${m.reverse ? '≤' : '≥'} ${m.target}${esc(m.unit)}</td></tr>`)
          .join('')}
      </tbody></table>
      <h3>结论</h3>
      <p>UAT 共 ${state.validation.uat.length} 条用例，7 条通过、1 条待优化。达到上线门槛，建议进入灰度发布。</p>`;
  }

  return `${head}
    <h3>阶段目标</h3>
    <p>${esc(stage.objective)}</p>
    <h3>关键动作</h3>
    <ul>${stage.activities.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>
    <h3>关卡条件</h3>
    <ul>${stage.gate.map((g) => `<li>${g.done ? '已满足' : '待满足'}：${esc(g.label)}</li>`).join('')}</ul>
    <h3>说明</h3>
    <p>${d.status === 'todo' ? '该文档尚未正式生成，以上为基于当前项目数据自动汇总的草案，会随阶段推进更新。' : '以上内容基于当前项目数据自动汇总，正式交付前需由对应责任人复核。'}</p>`;
}

export default {
  title: '交付物中心',
  render(state) {
    const s = deliverableStats();
    const stages = state.stages;
    let rows = state.deliverables;
    if (stageFilter !== '全部') rows = rows.filter((d) => d.stage === Number(stageFilter));
    if (statusFilter !== '全部') {
      const map = { 已交付: 'done', 进行中: 'doing', 待开始: 'todo' };
      rows = rows.filter((d) => d.status === map[statusFilter]);
    }
    return `
    <div class="page-head">
      <div>
        <div class="eyebrow"><span class="eyebrow__line"></span> 交付沉淀</div>
        <h1 class="page-title">交付物中心</h1>
        <p class="page-sub">每个阶段都有明确的交付物与责任人。点击任意文档查看内容，并可导出为 Markdown。</p>
      </div>
      <div class="head-actions">
        <span class="badge badge--green">${s.done} 项已交付</span>
        <span class="badge badge--amber">${s.doing} 项进行中</span>
      </div>
    </div>

    <div class="card">
      <div class="card__head">
        <div>
          <div class="card__title">${icon('file', 16)} 文档清单</div>
          <div class="card__sub">共 ${s.total} 项 · 已交付 ${s.done} 项 · 进行中 ${s.doing} 项</div>
        </div>
        <div style="width:220px">${`<div class="progress" style="height:6px"><span class="progress__fill" style="width:${Math.round((s.done / s.total) * 100)}%"></span></div>`}</div>
      </div>
      <div class="card__body">
        <div class="filter-bar">
          <span style="font-size:9.5px;color:var(--faint);margin-right:2px">阶段</span>
          <button class="filter-btn ${stageFilter === '全部' ? 'is-active' : ''}" data-stage-filter="全部">全部</button>
          ${stages.map((st) => `<button class="filter-btn ${stageFilter === String(st.id) ? 'is-active' : ''}" data-stage-filter="${st.id}">S${st.id}</button>`).join('')}
          <span style="font-size:9.5px;color:var(--faint);margin:0 4px 0 10px">状态</span>
          ${['全部', '已交付', '进行中', '待开始']
            .map((st) => `<button class="filter-btn ${statusFilter === st ? 'is-active' : ''}" data-status-filter="${st}">${st}</button>`)
            .join('')}
          <span style="margin-left:auto;font-size:9.5px;color:var(--faint)">${rows.length} 项</span>
        </div>
        <table class="deliv-table">
          <thead><tr><th style="width:50px">阶段</th><th>交付物</th><th style="width:280px">摘要</th><th style="width:70px">状态</th><th style="width:60px">更新</th><th style="width:40px"></th></tr></thead>
          <tbody>
            ${rows
              .map(
                (d) => `<tr data-deliv-row="${d.id}">
                  <td class="deliv-stage">S${d.stage}</td>
                  <td style="font-weight:500">${esc(d.name)}</td>
                  <td style="color:var(--muted);font-size:10px">${esc(d.summary)}</td>
                  <td>${badge(STATUS[d.status][0], STATUS[d.status][1])}</td>
                  <td style="color:var(--faint);font-size:9.5px">${esc(d.updated)}</td>
                  <td style="color:var(--faint)">${icon('chevronRight', 14)}</td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
  },
  mount(root, state) {
    root.querySelectorAll('[data-stage-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        stageFilter = btn.dataset.stageFilter;
        rerender();
      });
    });
    root.querySelectorAll('[data-status-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        statusFilter = btn.dataset.statusFilter;
        rerender();
      });
    });
    root.querySelectorAll('[data-deliv-row]').forEach((row) => {
      row.addEventListener('click', () => {
        const d = state.deliverables.find((item) => item.id === row.dataset.delivRow);
        if (!d) return;
        const panel = openDrawer({
          title: d.name,
          subtitle: `${state.project.client} · 阶段 ${String(d.stage).padStart(2, '0')}`,
          wide: true,
          body: `<div class="artifact">${artifactHtml(state, d)}</div>`,
          footer: `<button class="btn btn--ghost" data-close="1">关闭</button><button class="btn btn--primary" id="artifact-download">${icon('download', 14)} 下载 Markdown</button>`,
        });
        panel.querySelector('#artifact-download').addEventListener('click', () => {
          downloadFile(`${d.name}.md`, artifactMarkdown(state, d));
          toast('文档已导出', 'success');
        });
      });
    });
  },
};
