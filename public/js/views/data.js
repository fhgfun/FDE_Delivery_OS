import { advanceDataSource, resetDataSource, updateKnowledgeCheck } from '../store.js';
import { icon, esc, badge, toast, donut, confirmDialog } from '../ui.js';
import { rerender } from '../router.js';

let routeTab = 'A';

const STEP_LABELS = ['解析文档', '清理内容', '语义切分', '补齐元数据', '统一标准', '标记权限'];

const SOURCE_STATUS = {
  ready: ['已就绪', 'green'],
  cleaning: ['清洗中', 'amber'],
  pending: ['待接入', 'red'],
};

const SOURCE_ICON = {
  数据库: 'database',
  业务系统: 'layers',
  内部文件: 'file',
  工具服务: 'tool',
};

export default {
  title: '数据与知识',
  render(state) {
    const ready = state.dataSources.filter((s) => s.status === 'ready').length;
    const cleaning = state.dataSources.filter((s) => s.status === 'cleaning').length;
    const route = state.knowledge.routes[routeTab];
    return `
    <div class="page-head">
      <div>
        <div class="eyebrow"><span class="eyebrow__line"></span> 阶段 03 · 数据与知识接入</div>
        <h1 class="page-title">数据与知识</h1>
        <p class="page-sub">把散落在系统与文件里的资料，整理成可检索、可追溯、可控权限的企业知识。</p>
      </div>
      <div class="head-actions">
        <span class="badge badge--green">${ready} 个数据源已就绪</span>
        <button class="btn btn--ghost" id="sync-all">${icon('refresh', 14)} 全部同步</button>
      </div>
    </div>

    <div class="stat-strip">
      <div class="stat-strip__item"><div class="stat-strip__label">数据源</div><div class="stat-strip__value">${state.dataSources.length}<small> 类</small></div></div>
      <div class="stat-strip__item"><div class="stat-strip__label">知识文档</div><div class="stat-strip__value">${state.knowledge.docs.toLocaleString()}<small> 份</small></div></div>
      <div class="stat-strip__item"><div class="stat-strip__label">可检索 Chunk</div><div class="stat-strip__value">${state.knowledge.chunks.toLocaleString()}<small> 个</small></div></div>
      <div class="stat-strip__item"><div class="stat-strip__label">知识覆盖率</div><div class="stat-strip__value">${state.knowledge.coverage}<small>% · 目标 85%</small></div></div>
    </div>

    <div class="card section" style="margin-top:0">
      <div class="card__head">
        <div>
          <div class="card__title">${icon('filter', 16)} 进知识库前的六步清洗</div>
          <div class="card__sub">格式不一、字段缺失或资料过期，都会让检索找错内容</div>
        </div>
        <span class="badge badge--outline">${cleaning} 个数据源清洗中</span>
      </div>
      <div class="card__body">
        <div class="chain">
          ${STEP_LABELS.map(
            (label, i) => `<div class="chain__node ${i < 4 ? 'chain__node--accent' : ''}">${label}<small>步骤 ${i + 1}</small></div>`
          ).join('')}
        </div>
      </div>
    </div>

    <div class="card section">
      <div class="card__head">
        <div>
          <div class="card__title">${icon('database', 16)} 数据源与接入</div>
          <div class="card__sub">接入前核对网络连通性、身份认证、访问权限与数据安全要求</div>
        </div>
        <span class="badge badge--outline">${state.dataSources.length} 个来源</span>
      </div>
      <div class="card__body">
        <div class="source-grid">
          ${state.dataSources
            .map((s) => {
              const st = SOURCE_STATUS[s.status];
              const done = s.steps.filter(Boolean).length;
              const iconName = SOURCE_ICON[s.kind] || 'database';
              return `
              <div class="source-card">
                <div class="source-card__head">
                  <span class="source-card__icon">${icon(iconName, 15)}</span>
                  <div style="min-width:0">
                    <div class="source-card__name">${esc(s.name)}</div>
                    <div class="source-card__meta">${esc(s.type)} · ${esc(s.system)}</div>
                  </div>
                  <div class="source-card__actions">
                    ${badge(st[0], st[1])}
                    ${
                      s.status !== 'ready'
                        ? `<button class="btn btn--ghost btn--sm" data-advance="${s.id}">推进一步</button>`
                        : `<button class="icon-btn" style="width:26px;height:26px" data-reset="${s.id}" title="重置清洗进度">${icon('refresh', 13)}</button>`
                    }
                  </div>
                </div>
                ${badge(s.permission, s.permission === '待授权' || s.permission === '待配置' ? 'red' : 'outline')}
                <div class="steps">
                  ${s.steps.map((step) => `<span class="step-dot ${step ? 'is-done' : ''}"></span>`).join('')}
                </div>
                <div class="steps-labels">
                  <span>解析</span><span>切分</span><span>权限</span>
                </div>
                <div class="source-progress"><span>${esc(s.note)}</span><strong>${done}/6</strong></div>
              </div>`;
            })
            .join('')}
        </div>
      </div>
    </div>

    <div class="section split">
      <div class="card">
        <div class="card__head">
          <div>
            <div class="card__title">${icon('shield', 16)} 知识健康度</div>
            <div class="card__sub">上线前两个最容易漏掉的环节</div>
          </div>
        </div>
        <div class="card__body">
          <div style="display:flex;align-items:center;gap:18px;margin-bottom:14px">
            ${donut(state.knowledge.coverage, 82, 8, 'green', '覆盖率')}
            <div style="flex:1">
              <div class="meta-item" style="margin-bottom:6px"><span>权限标记覆盖</span><strong>${state.knowledge.permissionCoverage}%</strong></div>
              <div class="meta-item"><span>过期资料占比</span><strong style="color:var(--amber)">${state.knowledge.staleRate}%</strong></div>
            </div>
          </div>
          <div class="knowledge-checks">
            ${state.knowledge.checks
              .map(
                (c, i) => `<button class="k-check" data-kcheck="${i}">
                  <span class="k-check__icon k-check__icon--${c.status}">${icon(c.status === 'pass' ? 'check' : 'alert', 11)}</span>
                  <span class="k-check__text">${esc(c.label)}<span>${esc(c.note)}</span></span>
                </button>`
              )
              .join('')}
          </div>
          <p class="form-hint" style="margin-top:8px">点击检查项可切换状态。最后同步：${esc(state.knowledge.lastSync)}</p>
        </div>
      </div>

      <div class="card">
        <div class="card__head">
          <div>
            <div class="card__title">${icon('route', 16)} 双查询路线</div>
            <div class="card__sub">根据问题所需的信息，选择知识库或业务系统</div>
          </div>
        </div>
        <div class="card__body">
          <div class="route-tabs">
            <button class="route-tab ${routeTab === 'A' ? 'is-active' : ''}" data-route="A">路线 A · 查静态知识</button>
            <button class="route-tab ${routeTab === 'B' ? 'is-active' : ''}" data-route="B">路线 B · 查实时状态</button>
          </div>
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
            ${badge(route.example, 'blue')}
            <span style="font-size:10.5px;color:var(--muted)">${esc(route.desc)}</span>
          </div>
          <div class="chain">
            ${route.chain.map((node, i) => `<div class="chain__node ${i === route.chain.length - 1 ? 'chain__node--accent' : ''}">${esc(node)}</div>`).join('')}
          </div>
          <div class="note-box">
            <strong>${routeTab === 'A' ? '检索顺序：' : '调用顺序：'}</strong>
            ${routeTab === 'A'
              ? '用户提问 → 处理查询 → Embedding → 向量检索 → Rerank → 知识片段 → 模型生成答案。回答必须带引用出处。'
              : '用户提问 → 意图识别 → 工具调用 → 权限校验 → 业务系统 → 结果回填 → 生成答案。权限校验由业务系统执行。'}
          </div>
        </div>
      </div>
    </div>

    <div class="card section">
      <div class="card__head">
        <div>
          <div class="card__title">${icon('shield', 16)} 权限与安全边界</div>
          <div class="card__sub">涉及真实业务操作时，权限校验必须由业务系统执行</div>
        </div>
      </div>
      <div class="card__body">
        <div class="pb-grid">
          <div class="pb-block"><h4>数据边界</h4><ul><li>客户资料与工单摘要留在本地模型</li><li>通用问答可走云端模型</li><li>检索结果按部门过滤</li></ul></div>
          <div class="pb-block"><h4>访问控制</h4><ul><li>按部门 / 角色标记文档范围</li><li>越权查询直接拒绝并记录</li><li>敏感操作保留人工确认</li></ul></div>
          <div class="pb-block"><h4>追溯与更新</h4><ul><li>回答返回引用文档与条款</li><li>元数据记录部门、版本、时间</li><li>新品资料自动同步提醒</li></ul></div>
        </div>
      </div>
    </div>
  `;
  },
  mount(root, state) {
    root.querySelectorAll('[data-advance]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const source = state.dataSources.find((s) => s.id === btn.dataset.advance);
        if (!source) return;
        const nextIndex = source.steps.findIndex((step) => !step);
        advanceDataSource(source.id);
        toast(`已推进「${source.name}」：${STEP_LABELS[nextIndex] || '清洗完成'}`, 'success');
      });
    });
    root.querySelectorAll('[data-reset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const source = state.dataSources.find((s) => s.id === btn.dataset.reset);
        if (!source) return;
        confirmDialog(`重置「${source.name}」的六步清洗进度？`, () => {
          resetDataSource(source.id);
          toast('清洗进度已重置');
        });
      });
    });
    root.querySelectorAll('[data-kcheck]').forEach((btn) => {
      btn.addEventListener('click', () => {
        updateKnowledgeCheck(Number(btn.dataset.kcheck));
        toast('知识检查状态已更新');
      });
    });
    root.querySelectorAll('[data-route]').forEach((btn) => {
      btn.addEventListener('click', () => {
        routeTab = btn.dataset.route;
        rerender();
      });
    });
    root.querySelector('#sync-all')?.addEventListener('click', () => {
      toast('已触发全量同步：预计 3 分钟完成，演示版不执行真实任务');
    });
  },
};
