import { icon, esc, badge } from '../ui.js';
import { rerender } from '../router.js';

let openStage = 1;

const WORKSTREAMS = [
  { name: '业务', desc: '确认问题出在哪一步，解决后谁会受益', icon: 'target' },
  { name: '产品', desc: '把问题落到具体场景，设计使用体验', icon: 'grid' },
  { name: '技术', desc: '选择模型和架构，接入知识与工具', icon: 'code' },
  { name: '交付', desc: '在现场验证效果，负责上线与运营', icon: 'shield' },
];

const METHODS = [
  {
    icon: 'users',
    title: '调研：三条线追问',
    desc: '顺着一次真实任务，从业务负责人、一线使用者和技术专家入手，请他们演示一次完整操作。',
    list: ['谁来做：发起、处理、最终决策权', '信息怎么走：从哪来、经过谁、在哪传漏', '谁要复核：哪些可 AI 辅助、哪些必须人工'],
  },
  {
    icon: 'target',
    title: '痛点：四维扫描',
    desc: '把部门痛点落到动作层，再用共同特征筛选可 AI 化的环节。',
    list: ['四部门：客服 / 销售 / HR / 运营', '共同特征：重复、规则明确、有知识来源、耗时量化', '宽泛目标不能直接作为开发依据'],
  },
  {
    icon: 'chart',
    title: '决策：六指标 + ROI',
    desc: '用同一组指标比较投入、收益与落地难度，先做一笔可复核的账。',
    list: ['人工成本 / 处理效率 / 准确率', '系统成本 / 业务价值 / 实施难度', 'ROI =（收益 − 投入）÷ 投入 × 100%'],
    formula: 'ROI =（预期收益 − 总投入）÷ 总投入 × 100%',
  },
  {
    icon: 'filter',
    title: '诊断：五条件检查',
    desc: '把业务人员的一句话拆成操作步骤，逐项检查是否具备落地条件。',
    list: ['数据是否存在、由谁保管', '系统能否通过 API 交换数据', '字段是否统一、有无缺失或过期', '哪些判断依赖经验、能否自动执行'],
  },
  {
    icon: 'database',
    title: '数据：六步清洗',
    desc: '原始文件不能直接交给模型，格式不一、字段缺失或资料过期都会让检索找错内容。',
    list: ['解析 → 清理 → 语义切分', '补齐元数据 → 统一标准 → 标记权限', '切分保留完整语义，权限决定检索范围'],
  },
  {
    icon: 'route',
    title: '知识：双查询路线',
    desc: '根据问题所需的信息，在静态知识库与实时业务系统之间分流。',
    list: ['A 静态知识：向量化 + RAG + 引用出处', 'B 实时状态：API / 数据库 / MCP 工具', '上线前查上下文完整性与越权检索'],
  },
  {
    icon: 'layers',
    title: '部署：云 / 本地 / 混合',
    desc: '先验证业务价值，涉及敏感数据时再确定部署边界，用统一模型服务层承接调用。',
    list: ['云端：接入快，估算 Token 成本', '本地：数据安全与网络隔离', '混合：简单任务上云、敏感任务留本地'],
  },
  {
    icon: 'bot',
    title: '架构：九个逻辑层',
    desc: '业务场景、感知输入、规划决策、RAG、Memory、Skill、MCP/Tool、模型服务、安全监控。',
    list: ['按项目规模组合模块，可共享部署', '执行反馈与持续评估贯穿各层', '工具权限由业务系统校验'],
  },
  {
    icon: 'flow',
    title: '接入：三条泳道',
    desc: '从用户提问开始走完服务流程，用用户 / AI / 业务系统三条泳道划清边界。',
    list: ['识别意图 → 检索知识 → 判断调用工具', '步骤固定用 Workflow，多步判断用 Agent', '失败可重试，关键操作人工确认或移交'],
  },
];

const PRINCIPLES = [
  '痛点必须落到岗位与动作层，“提升运营效率”不能直接作为开发依据。',
  '数据质量决定 AI 成败的一半以上，可靠输出依赖准确、完整、及时的业务数据。',
  '先解决造成阻塞的那一环：数据分散先治理数据，接口不通先补接口。',
  '先验证业务价值，再决定部署边界，避免为了技术而技术。',
  '现场验证的结果，可能要求团队重新定义最初的问题。',
];

export default {
  title: '方法库',
  render(state) {
    return `
    <div class="playbook-hero card">
      <div class="playbook-hero__mark">${icon('book', 26)}</div>
      <div>
        <div class="eyebrow" style="margin-bottom:4px"><span class="eyebrow__line"></span> FDE 全流程方法库</div>
        <h1>从业务现场到生产环境</h1>
        <p>整理自 FDE 全流程搭建方法：四项分工、八个阶段、四段推进。工作台里的每个模块，都能在这里找到对应的方法与检查清单。</p>
      </div>
      <div style="margin-left:auto;text-align:right;flex:none">
        <div class="badge badge--green" style="margin-bottom:6px">8 个阶段</div><br/>
        <div class="badge badge--outline">4 项分工</div>
      </div>
    </div>

    <div class="card section" style="margin-top:0">
      <div class="card__head">
        <div>
          <div class="card__title">${icon('users', 16)} 四项工作一起推进</div>
          <div class="card__sub">不是串行交接，而是四条线同步对齐</div>
        </div>
      </div>
      <div class="card__body">
        <div class="pb-grid" style="grid-template-columns:repeat(4,1fr)">
          ${WORKSTREAMS.map(
            (w) => `<div class="pb-block">
              <div class="method-card__icon">${icon(w.icon, 15)}</div>
              <h4>${w.name}</h4>
              <div style="font-size:10.5px;color:var(--muted);line-height:1.55">${esc(w.desc)}</div>
            </div>`
          ).join('')}
        </div>
      </div>
    </div>

    <div class="card section">
      <div class="card__head">
        <div>
          <div class="card__title">${icon('flow', 16)} 八阶段速查</div>
          <div class="card__sub">点击展开关键流程、活动、产出与关卡</div>
        </div>
      </div>
      <div class="card__body">
        ${state.stages
          .map(
            (s) => `<div class="stage-acc ${openStage === s.id ? 'is-open' : ''}">
              <button class="stage-acc__head" data-acc="${s.id}">
                <span class="stage-acc__num">${String(s.id).padStart(2, '0')}</span>
                <span class="stage-acc__name">${esc(s.name)}</span>
                <span class="stage-acc__goal">${esc(s.objective)}</span>
                ${icon(openStage === s.id ? 'chevronDown' : 'chevronRight', 14)}
              </button>
              <div class="stage-acc__body">
                <div class="pb-grid">
                  <div class="pb-block"><h4>关键流程</h4><ul>${s.flow.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>
                  <div class="pb-block"><h4>关键活动</h4><ul>${s.activities.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></div>
                  <div class="pb-block"><h4>阶段产出</h4><ul>${s.outputs.map((o) => `<li>${esc(o)}</li>`).join('')}</ul></div>
                </div>
                <div class="note-box" style="margin-top:8px"><strong>关卡：</strong>${s.gate.map((g) => esc(g.label)).join(' · ')}</div>
              </div>
            </div>`
          )
          .join('')}
      </div>
    </div>

    <div class="card section">
      <div class="card__head">
        <div>
          <div class="card__title">${icon('book', 16)} 方法卡</div>
          <div class="card__sub">访谈、诊断、数据、架构与接入的核心方法</div>
        </div>
      </div>
      <div class="card__body">
        <div class="method-grid">
          ${METHODS.map(
            (m) => `<div class="method-card">
              <div class="method-card__icon">${icon(m.icon, 15)}</div>
              <h3>${esc(m.title)}</h3>
              <p>${esc(m.desc)}</p>
              <ul class="method-card__list">${m.list.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
              ${m.formula ? `<div class="formula">${esc(m.formula)}</div>` : ''}
            </div>`
          ).join('')}
        </div>
      </div>
    </div>

    <div class="card section">
      <div class="card__head">
        <div>
          <div class="card__title">${icon('shield', 16)} 五条判断准则</div>
          <div class="card__sub">在每次阶段评审前重新核对</div>
        </div>
      </div>
      <div class="card__body">
        <div class="mini-list">
          ${PRINCIPLES.map((p) => `<div class="mini-list__item">${icon('check', 14)}<span>${esc(p)}</span></div>`).join('')}
        </div>
        <div class="note-box" style="margin-top:12px">作者提示：以上为个人观点与方法总结，仅供项目参考。真正落地时，应结合企业数据、系统与组织现状调整。</div>
      </div>
    </div>
  `;
  },
  mount(root) {
    root.querySelectorAll('[data-acc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openStage = Number(btn.dataset.acc) === openStage ? 0 : Number(btn.dataset.acc);
        rerender();
      });
    });
  },
};
