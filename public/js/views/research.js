import {
  addInterview,
  addPainPoint,
  removePainPoint,
  addResearchCheck,
} from '../store.js';
import { icon, esc, badge, toast, openModal, closeOverlay, confirmDialog } from '../ui.js';
import { rerender } from '../router.js';

let deptFilter = '全部';

const DEPTS = ['全部', '客服', '销售', 'HR', '运营'];

const RULES = [
  {
    regex: /大促|新人|三种说法|答不准/,
    dept: '客服',
    title: '大促期间高频咨询应答不一致',
    detail: '大促期间咨询量翻倍，新人培训周期长，同一问题存在多种回答口径。',
    tags: ['高频', '有知识来源', '需规范'],
    volume: '400+ 次 / 日',
    aiFit: '高',
    quote: '同一个问题，不同客服三种说法。',
  },
  {
    regex: /拜访|记录|补录|漏/,
    dept: '销售',
    title: '客户拜访记录滞后与信息缺失',
    detail: '拜访结束后晚上补录，关键需求与承诺容易遗漏，影响后续跟进。',
    tags: ['重复录入', '信息缺失'],
    volume: '35 人 / 日',
    aiFit: '中',
    quote: '晚上补记录，经常想不起来客户说了什么。',
  },
  {
    regex: /口径|返工|Excel|日报/,
    dept: '运营',
    title: '日报口径不一致导致返工',
    detail: '区域字段与统计口径不同，汇总后需人工二次核对。',
    tags: ['格式不统一', '重复执行'],
    volume: '2h / 日',
    aiFit: '中',
    quote: '同一个指标，三个区域能报出三个数。',
  },
];

function stats(state) {
  const stage1 = state.deliverables.filter((d) => d.stage === 1);
  const done = stage1.filter((d) => d.status === 'done').length;
  const depts = new Set(state.painPoints.map((p) => p.dept));
  return { interviews: state.interviews.length, pains: state.painPoints.length, depts: depts.size, done, total: stage1.length };
}

function painCard(p) {
  return `
    <div class="pain-card">
      <button class="pain-card__menu" data-remove="${p.id}" title="移除痛点">${icon('trash', 13)}</button>
      <div class="pain-card__head">
        <span class="pain-card__dept">${esc(p.dept)}</span>
        ${badge(`AI 适配 ${p.aiFit}`, p.aiFit === '高' ? 'green' : p.aiFit === '中' ? 'amber' : 'outline', 'badge--sm')}
        ${p.source === 'AI 提取' ? badge('AI 提取', 'purple') : ''}
      </div>
      <div class="pain-card__title">${esc(p.title)}</div>
      <div class="pain-card__detail">${esc(p.detail)}</div>
      <div class="pain-card__foot">
        ${p.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}
        <span class="pain-card__volume">${esc(p.volume)}</span>
      </div>
      ${p.quote ? `<div class="quote">“${esc(p.quote)}”</div>` : ''}
    </div>`;
}

export default {
  title: '调研工作台',
  render(state) {
    const s = stats(state);
    const pains = deptFilter === '全部' ? state.painPoints : state.painPoints.filter((p) => p.dept === deptFilter);
    const stage1 = state.deliverables.filter((d) => d.stage === 1);
    return `
    <div class="page-head">
      <div>
        <div class="eyebrow"><span class="eyebrow__line"></span> 阶段 01 · 企业痛点梳理</div>
        <h1 class="page-title">调研工作台</h1>
        <p class="page-sub">从真实任务出发，沿三条线追问，把宽泛需求拆成可验证的岗位动作与痛点清单。</p>
      </div>
      <div class="head-actions">
        <button class="btn btn--ghost" id="add-interview">${icon('plus', 14)} 新增访谈</button>
        <button class="btn btn--accent" id="extract-pains">${icon('sparkles', 14)} 从访谈提取痛点</button>
      </div>
    </div>

    <div class="stat-strip">
      <div class="stat-strip__item"><div class="stat-strip__label">访谈记录</div><div class="stat-strip__value">${s.interviews}<small> 场</small></div></div>
      <div class="stat-strip__item"><div class="stat-strip__label">痛点清单</div><div class="stat-strip__value">${s.pains}<small> 条</small></div></div>
      <div class="stat-strip__item"><div class="stat-strip__label">覆盖部门</div><div class="stat-strip__value">${s.depts}<small> 个</small></div></div>
      <div class="stat-strip__item"><div class="stat-strip__label">阶段一交付物</div><div class="stat-strip__value">${s.done}<small> / ${s.total}</small></div></div>
    </div>

    <div class="research-layout">
      <div class="card">
        <div class="card__head">
          <div>
            <div class="card__title">${icon('users', 16)} 现场访谈</div>
            <div class="card__sub">业务负责人 / 一线使用者 / 技术专家</div>
          </div>
          <button class="card__link" id="add-interview-2">${icon('plus', 12)} 添加</button>
        </div>
        <div class="card__body" style="padding-top:12px">
          ${state.interviews
            .map(
              (iv) => `<div class="interview-card">
                <div class="interview-card__head">
                  <span class="interview-card__avatar">${esc(iv.role.slice(0, 1))}</span>
                  <span class="interview-card__role">${esc(iv.role)}</span>
                  <span class="interview-card__date">${esc(iv.dept)} · ${esc(iv.date.slice(5))}</span>
                </div>
                <p>“${esc(iv.note)}”</p>
              </div>`
            )
            .join('')}
          <div class="note-box" style="margin-top:10px"><strong>访谈三条线：</strong>谁来做 · 信息怎么走 · 谁要复核。记录重复录入、等待、出错与返工发生的位置。</div>
        </div>
      </div>

      <div class="card">
        <div class="card__head">
          <div>
            <div class="card__title">${icon('target', 16)} 痛点四维扫描</div>
            <div class="card__sub">重复执行 · 规则明确 · 有知识来源 · 耗时量化</div>
          </div>
          <button class="btn btn--ghost btn--sm" id="add-pain">${icon('plus', 12)} 新增痛点</button>
        </div>
        <div class="card__body">
          <div class="filter-bar">
            ${DEPTS.map(
              (d) => `<button class="filter-btn ${deptFilter === d ? 'is-active' : ''}" data-dept="${d}">${d}</button>`
            ).join('')}
            <span style="margin-left:auto;font-size:9.5px;color:var(--faint)">${pains.length} 条</span>
          </div>
          <div class="pain-grid">
            ${pains.map(painCard).join('')}
          </div>
        </div>
      </div>
    </div>

    <div class="section two-col">
      <div class="card">
        <div class="card__head">
          <div>
            <div class="card__title">${icon('route', 16)} 三条线追问</div>
            <div class="card__sub">访谈时沿着这三条线追问，避免停在“效率低”</div>
          </div>
        </div>
        <div class="card__body">
          ${state.research.checks
            .map(
              (c, i) => `<button class="check-row ${c.done ? 'is-done' : ''}" data-check="${i}">
                <span class="check-row__box">${icon('check', 10)}</span>
                <span>${esc(c.label)}</span>
              </button>`
            )
            .join('')}
          <div class="note-box">以客服为例：知识检索、问题分类、回复建议可由 AI 辅助；退款审批与特殊投诉仍需人工决策。</div>
        </div>
      </div>

      <div class="card">
        <div class="card__head">
          <div>
            <div class="card__title">${icon('file', 16)} 访谈五项交付物</div>
            <div class="card__sub">访谈结束必须留下这五项交付物</div>
          </div>
          <a class="card__link" href="#/deliverables">交付物中心 ${icon('chevronRight', 12)}</a>
        </div>
        <div class="card__body">
          ${stage1
            .map(
              (d) => `<div class="output-item">
                ${icon('file', 14)}
                <span style="flex:1">${esc(d.name)}</span>
                ${badge(d.status === 'done' ? '已交付' : d.status === 'doing' ? '进行中' : '待开始', d.status === 'done' ? 'green' : d.status === 'doing' ? 'amber' : 'outline')}
              </div>`
            )
            .join('')}
        </div>
      </div>
    </div>
  `;
  },
  mount(root, state) {
    const openInterview = () => {
      const panel = openModal({
        title: '新增访谈记录',
        body: `
          <div class="form-row">
            <div class="form-field"><label>部门</label><select class="select" id="iv-dept"><option>客服</option><option>销售</option><option>HR</option><option>运营</option><option>其他</option></select></div>
            <div class="form-field"><label>访谈对象 / 角色</label><input class="input" id="iv-role" placeholder="例如：一线客服 小周"/></div>
          </div>
          <div class="form-field"><label>访谈纪要</label><textarea class="textarea" id="iv-note" placeholder="记录真实任务、重复动作、等待与返工发生的位置…"></textarea></div>
          <p class="form-hint">保存后可用「从访谈提取痛点」自动识别可 AI 化的环节。</p>
        `,
        footer: `<button class="btn btn--ghost" data-close="1">取消</button><button class="btn btn--primary" id="iv-save">保存访谈</button>`,
      });
      panel.querySelectorAll('[data-close="1"]').forEach((btn) => btn.addEventListener('click', closeOverlay));
      panel.querySelector('#iv-save').addEventListener('click', () => {
        const role = panel.querySelector('#iv-role').value.trim();
        const note = panel.querySelector('#iv-note').value.trim();
        if (!role || !note) {
          toast('请填写访谈对象与纪要', 'error');
          return;
        }
        addInterview({ dept: panel.querySelector('#iv-dept').value, role, note });
        closeOverlay();
        toast('访谈记录已保存', 'success');
      });
    };

    root.querySelector('#add-interview')?.addEventListener('click', openInterview);
    root.querySelector('#add-interview-2')?.addEventListener('click', openInterview);

    root.querySelector('#extract-pains')?.addEventListener('click', (event) => {
      const btn = event.currentTarget;
      btn.disabled = true;
      const original = btn.innerHTML;
      btn.innerHTML = `${icon('refresh', 14)} 正在识别…`;
      setTimeout(() => {
        const existing = new Set(state.painPoints.map((p) => p.title));
        const notes = state.interviews.map((iv) => iv.note).join('\n');
        const found = RULES.filter((rule) => rule.regex.test(notes) && !existing.has(rule.title));
        found.forEach((rule) => {
          addPainPoint({
            dept: rule.dept,
            title: rule.title,
            detail: rule.detail,
            tags: rule.tags,
            volume: rule.volume,
            aiFit: rule.aiFit,
            quote: rule.quote,
            source: 'AI 提取',
          });
        });
        if (found.length) {
          toast(`已从访谈中识别 ${found.length} 条新痛点，请人工确认`, 'success');
        } else {
          toast('未识别到新的痛点，现有清单已覆盖访谈内容');
        }
        btn.disabled = false;
        btn.innerHTML = original;
      }, 620);
    });

    root.querySelectorAll('[data-dept]').forEach((btn) => {
      btn.addEventListener('click', () => {
        deptFilter = btn.dataset.dept;
        rerender();
      });
    });

    root.querySelectorAll('[data-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = state.painPoints.find((item) => item.id === btn.dataset.remove);
        if (!p) return;
        confirmDialog(`移除痛点「${p.title}」？`, () => {
          removePainPoint(p.id);
          toast('痛点已移除');
        });
      });
    });

    root.querySelectorAll('[data-check]').forEach((btn) => {
      btn.addEventListener('click', () => addResearchCheck(Number(btn.dataset.check)));
    });

    root.querySelector('#add-pain')?.addEventListener('click', () => {
      const panel = openModal({
        title: '新增痛点',
        body: `
          <div class="form-row">
            <div class="form-field"><label>部门</label><select class="select" id="pp-dept"><option>客服</option><option>销售</option><option>HR</option><option>运营</option></select></div>
            <div class="form-field"><label>AI 适配度</label><select class="select" id="pp-fit"><option>高</option><option>中</option><option>低</option></select></div>
          </div>
          <div class="form-field"><label>痛点标题</label><input class="input" id="pp-title" placeholder="例如：订单状态需跨三个系统查询"/></div>
          <div class="form-field"><label>具体描述</label><textarea class="textarea" id="pp-detail" placeholder="描述重复动作、耗时与影响范围"></textarea></div>
          <div class="form-field"><label>发生频率 / 耗时</label><input class="input" id="pp-volume" placeholder="例如：80 次 / 日，单次 4 分钟"/></div>
        `,
        footer: `<button class="btn btn--ghost" data-close="1">取消</button><button class="btn btn--primary" id="pp-save">保存痛点</button>`,
      });
      panel.querySelectorAll('[data-close="1"]').forEach((btn) => btn.addEventListener('click', closeOverlay));
      panel.querySelector('#pp-save').addEventListener('click', () => {
        const title = panel.querySelector('#pp-title').value.trim();
        const detail = panel.querySelector('#pp-detail').value.trim();
        if (!title || !detail) {
          toast('请填写痛点标题与描述', 'error');
          return;
        }
        addPainPoint({
          dept: panel.querySelector('#pp-dept').value,
          title,
          detail,
          tags: ['手工录入'],
          volume: panel.querySelector('#pp-volume').value.trim() || '待补充',
          aiFit: panel.querySelector('#pp-fit').value,
          quote: '',
          source: '手工',
        });
        closeOverlay();
        toast('痛点已添加', 'success');
      });
    });
  },
};
