// 经验库：读取 build:data 编译的 experiences.json，只读展示经验卡、有效期、采纳留痕与回填结果。
// 页面不能写 YAML：审核、采纳、回填都在 CLI 完成，这里只负责如实呈现与解释过滤原因。
import { icon, esc, badge } from '../ui.js';
import { rerender } from '../router.js';

const STATUS_LABEL = {
  approved: { text: '已生效', tone: 'green' },
  draft: { text: '待审核', tone: 'amber' },
  rejected: { text: '已驳回', tone: 'red' },
  deprecated: { text: '已失效', tone: 'neutral' },
};

const VERDICT_LABEL = {
  approve: { text: '审核通过', tone: 'green' },
  reject: { text: '审核驳回', tone: 'red' },
  unreviewed: { text: '未审核', tone: 'neutral' },
};

const OUTCOME_LABEL = {
  effective: { text: '有效', tone: 'green' },
  ineffective: { text: '无效', tone: 'red' },
  inconclusive: { text: '无法判定', tone: 'neutral' },
};

const DIMENSION_LABEL = {
  model_change: '模型变更',
  corpus_scale: '语料规模',
  latency_budget: '时延预算',
  data_quality: '数据质量',
  team_capacity: '团队能力',
  regulatory: '合规要求',
  tooling_change: '工具链变更',
  other: '其他',
};

const EXCLUDE_LABEL = {
  not_approved: '未通过审核',
  expired: '已过期',
  version_drift: '绑定方法包版本不一致',
  source_self: '来源项目自身',
  scope_mismatch: '阶段 / 标签 / 行业不匹配',
};

let state = { status: 'idle', data: null, error: null };
let filter = 'all';
const openCards = new Set();

function fmtDate(value) {
  if (!value) return '未声明';
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  return date.toLocaleString('zh-CN', { hour12: false });
}

function startLoad() {
  if (state.status === 'loading') return;
  state = { status: 'loading', data: null, error: null };
  fetch('data/experiences.json', { cache: 'no-store' })
    .then((response) => {
      if (!response.ok) throw new Error(`data/experiences.json 返回 ${response.status}`);
      return response.json();
    })
    .then((data) => {
      state = { status: 'ready', data, error: null };
      rerender();
    })
    .catch((error) => {
      state = { status: 'error', data: null, error: error.message };
      rerender();
    });
}

function loadingCard() {
  return '<div class="card section" style="margin-top:0"><div class="card__body"><p>正在加载经验库…</p></div></div>';
}

function errorCard() {
  return `<div class="card section" style="margin-top:0"><div class="card__body">
    <p class="source-error">经验库加载失败：${esc(state.error)}</p>
    <p class="source-muted">先运行 <code>npm run build:data</code> 生成 public/data/experiences.json，再刷新页面。</p>
    <button class="btn btn--ghost btn--sm" data-exp-retry>${icon('refresh', 14)} 重试</button>
  </div></div>`;
}

function isExpired(card) {
  return card.status === 'deprecated' || card.validity?.expired === true;
}

function hero(data) {
  const meta = data._meta ?? {};
  const counts = meta.counts ?? {};
  return `<div class="card section" style="margin-top:0">
    <div class="card__head">
      <div>
        <div class="eyebrow" style="margin-bottom:4px"><span class="eyebrow__line"></span> 经验闭环</div>
        <h1 style="margin:0;font-size:22px">经验库 · 跨项目复用</h1>
        <div class="card__sub">经验只影响阅读顺序，不修改关卡，也不会让验收自动通过。</div>
      </div>
      <div style="margin-left:auto;flex:none">${badge(`${counts.cards ?? 0} 张`, 'green')}</div>
    </div>
    <div class="card__body">
      <div class="source-kv">
        <div class="source-kv__item"><span>已生效</span><strong>${counts.approved ?? 0}</strong></div>
        <div class="source-kv__item"><span>待审核</span><strong>${counts.draft ?? 0}</strong></div>
        <div class="source-kv__item"><span>已过期</span><strong>${counts.expired ?? 0}</strong></div>
        <div class="source-kv__item"><span>待复核</span><strong>${counts.review_due ?? 0}</strong></div>
        <div class="source-kv__item"><span>采纳留痕</span><strong>${counts.decisions ?? 0}</strong></div>
        <div class="source-kv__item"><span>效果回填</span><strong>${counts.outcomes ?? 0}</strong></div>
      </div>
      <div class="note-box" style="margin-top:12px">
        页面只读：审核、采纳与回填都要写 YAML，请在终端执行
        <code>npm run experience:review</code> / <code>experience:decide</code> / <code>experience:outcome</code>，
        再 <code>npm run build:data</code> 重新编译。编译时间 ${esc(fmtDate(meta.generated_at))}。
      </div>
    </div>
  </div>`;
}

function recommendationBody(rec) {
  const excluded = rec.excluded ?? {};
  const lines = Object.entries(EXCLUDE_LABEL)
    .filter(([key]) => (excluded[key] ?? 0) > 0)
    .map(([key, label]) => `<li>${esc(label)}：${excluded[key]} 张</li>`);

  if ((rec.count ?? 0) === 0) {
    return `<div class="exp-empty-note">
      ${icon('alert', 14)} 当前没有可推荐经验，原因如下（不是故障）：
      ${lines.length > 0 ? `<ul class="exp-list">${lines.join('')}</ul>` : '<p class="source-muted">经验库里还没有可用的卡片。</p>'}
      ${(excluded.source_self ?? 0) > 0 ? '<p class="source-muted">来源项目不会向自己推荐自己的经验，这些卡片只对其它项目生效。</p>' : ''}
      <p class="source-muted">页面不传问题标签，声明了 <code>problem_tags</code> 的经验不会被匹配；按标签检索请用 CLI：
        <code>npm run experience:recommend -- --engagement &lt;slug&gt; --tag &lt;tag&gt;</code>
      </p>
    </div>`;
  }

  return `<div class="exp-match-list">
    ${(rec.matched ?? [])
      .map(
        (item) => `<div class="exp-match">
          <div class="exp-match__head">
            <strong>${esc(item.title)}</strong>
            ${badge(item.confidence ? `证据强度 ${esc(item.confidence)}` : '证据强度 low', 'neutral')}
            ${item.score === null ? badge('排序分 —', 'neutral') : badge(`排序分 ${Number(item.score).toFixed(2)}`, 'neutral')}
          </div>
          <ul class="exp-list">${(item.why ?? []).map((why) => `<li>${esc(why)}</li>`).join('')}</ul>
        </div>`
      )
      .join('')}
  </div>`;
}

function recommendationCard(data) {
  const records = data.recommendations ?? [];
  return `<div class="card section">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('route', 16)} 推荐到项目</div>
        <div class="card__sub">按当前阶段、问题标签与行业过滤；来源项目、过期和版本漂移的卡片不会出现。</div>
      </div>
    </div>
    <div class="card__body">
      ${
        records.length === 0
          ? '<p class="source-muted">还没有项目实例，无法计算推荐。</p>'
          : records
              .map(
                (rec) => `<div class="exp-rec">
                  <div class="exp-rec__head">
                    <span class="exp-rec__name">${esc(rec.slug ?? rec.engagement)}</span>
                    ${rec.is_demo ? badge('合成示例', 'outline') : ''}
                    ${badge(`阶段 ${esc(rec.stage ?? '未指定')}`, 'neutral', 'badge--mono')}
                    ${rec.industry ? badge(esc(rec.industry), 'neutral') : ''}
                    ${badge(`${rec.count ?? 0} 条`, (rec.count ?? 0) > 0 ? 'green' : 'neutral')}
                  </div>
                  ${recommendationBody(rec)}
                </div>`
              )
              .join('')
      }
    </div>
  </div>`;
}

function scopeChips(card) {
  const stages = (card.scope?.method_stages ?? []).map((id) => String(id).replace(/^stage\./, ''));
  const tags = card.scope?.problem_tags ?? [];
  const industries = card.scope?.industries ?? [];
  const chips = [
    ...stages.map((item) => badge(`阶段 ${item}`, 'neutral', 'badge--mono')),
    ...tags.map((item) => badge(item, 'neutral', 'badge--mono')),
    ...industries.map((item) => badge(item, 'neutral')),
  ];
  return chips.length > 0 ? chips.join('') : badge('不限阶段 / 标签 / 行业', 'neutral');
}

function outcomeBlock(card) {
  const outcome = card.outcome ?? {};
  const conditions = outcome.failure_conditions ?? [];
  return `<div class="exp-field">
    <div class="exp-field__label">回填结果</div>
    ${
      (outcome.decided ?? 0) > 0
        ? `<p>${outcome.effective ?? 0} 次有效 / ${outcome.ineffective ?? 0} 次无效${
            (outcome.inconclusive ?? 0) > 0 ? ` / ${outcome.inconclusive} 次无法判定` : ''
          } · 排序分 ${Number(outcome.score ?? 0.5).toFixed(2)} · 证据强度 ${esc(outcome.confidence ?? 'low')}</p>`
        : `<p>暂无回填结论，排序分 ${Number(outcome.score ?? 0.5).toFixed(2)}（中性）。没验证过不等于已验证。</p>`
    }
    ${
      conditions.length > 0
        ? `<div class="exp-field__label" style="margin-top:8px">已知失效条件</div>
          <ul class="exp-list">
            ${conditions
              .map(
                (item) => `<li>${esc(DIMENSION_LABEL[item.dimension] ?? item.dimension)}（${item.count} 次）${
                  item.detail ? `：${esc(item.detail)}` : ''
                }</li>`
              )
              .join('')}
          </ul>`
        : ''
    }
  </div>`;
}

function reviewBlock(card) {
  const validity = card.validity ?? {};
  const review = card.review ?? {};
  const verdict = VERDICT_LABEL[review.verdict] ?? { text: review.verdict, tone: 'neutral' };
  const bound = validity.bound_versions?.method_pack ?? '未声明';
  return `<div class="exp-field">
    <div class="exp-field__label">审核与有效期</div>
    <div class="exp-field__kv">
      <div><span>审核结论</span><strong>${badge(verdict.text, verdict.tone)}</strong></div>
      <div><span>审核人</span><strong>${esc(review.reviewed_by ?? '—')}</strong></div>
      <div><span>审核日期</span><strong>${esc(fmtDate(review.reviewed_at))}</strong></div>
      <div><span>复核期限</span><strong>${esc(fmtDate(validity.review_by))}</strong></div>
      <div><span>失效日期</span><strong>${esc(fmtDate(validity.expires_at))}</strong></div>
      <div><span>绑定方法包</span><strong>${esc(bound)}</strong></div>
    </div>
    ${
      validity.expired || validity.review_due || validity.version_drift
        ? `<div class="chip-list" style="margin-top:8px">
            ${validity.expired ? badge('已过期，停止推荐', 'red') : ''}
            ${validity.review_due && !validity.expired ? badge('已到复核期限', 'amber') : ''}
            ${validity.version_drift ? badge('方法包版本已漂移', 'amber') : ''}
          </div>`
        : ''
    }
    ${review.note ? `<p class="source-muted" style="margin-top:6px">审核备注：${esc(review.note)}</p>` : ''}
  </div>`;
}

function cardItem(card) {
  const status = STATUS_LABEL[card.status] ?? { text: card.status, tone: 'neutral' };
  const open = openCards.has(card.id);
  const outcome = card.outcome ?? {};
  const flags = [
    card.demo ? badge('合成示例', 'outline') : '',
    card.validity?.expired ? badge('已过期', 'red') : '',
    card.validity?.version_drift ? badge('版本漂移', 'amber') : '',
    !card.validity?.expired && card.validity?.review_due ? badge('待复核', 'amber') : '',
  ].filter(Boolean);

  return `<div class="exp-item ${open ? 'is-open' : ''}">
    <button class="exp-item__head" data-exp-toggle="${esc(card.id)}">
      <span class="exp-item__title">${esc(card.title)}</span>
      <span class="exp-item__flags">${badge(status.text, status.tone)}${flags.join('')}</span>
      ${icon(open ? 'chevronDown' : 'chevronRight', 14)}
    </button>
    <div class="exp-item__meta">
      <span class="badge badge--mono">${esc(card.id)}</span>
      <span>来源 ${esc(card.source?.engagement_slug ?? card.source?.engagement ?? '未声明')}</span>
      <span>证据 ${card.source?.evidence?.length ?? 0} 条</span>
      <span>失效日期 ${esc(fmtDate(card.validity?.expires_at))}</span>
      <span>回填 ${outcome.effective ?? 0} 有效 / ${outcome.ineffective ?? 0} 无效</span>
    </div>
    ${
      open
        ? `<div class="exp-item__body">
          <div class="exp-grid">
            <div class="exp-field"><div class="exp-field__label">问题</div><p>${esc(card.problem)}</p></div>
            <div class="exp-field"><div class="exp-field__label">做法</div><p>${esc(card.practice)}</p></div>
            <div class="exp-field"><div class="exp-field__label">预期结果</div><p>${esc(card.expected_result ?? '未声明')}</p></div>
            ${outcomeBlock(card)}
            <div class="exp-field">
              <div class="exp-field__label">不能宣称的边界</div>
              <ul class="exp-list">${(card.limits ?? []).map((item) => `<li>${esc(item)}</li>`).join('')}</ul>
            </div>
            ${reviewBlock(card)}
            <div class="exp-field">
              <div class="exp-field__label">适用范围</div>
              <div class="chip-list">${scopeChips(card)}</div>
              ${
                card.value_claim
                  ? `<p class="source-muted" style="margin-top:8px">价值主张：${esc(card.value_claim.status ?? 'hypothesis')} · ${
                      card.value_claim.amount ?? '0'
                    } ${esc(card.value_claim.unit ?? '')} · ${esc(card.value_claim.basis ?? '')}</p>`
                  : ''
              }
            </div>
            <div class="exp-field">
              <div class="exp-field__label">来源证据</div>
              <div class="chip-list">${(card.source?.evidence ?? [])
                .map((id) => badge(id, 'neutral', 'badge--mono'))
                .join('')}</div>
              <p class="source-muted" style="margin-top:6px">经验只引用证据 id，不复制源项目的客户信息与结论原文。</p>
            </div>
          </div>
        </div>`
        : ''
    }
  </div>`;
}

function cardsSection(data) {
  const cards = data.cards ?? [];
  const filters = [
    { key: 'all', label: '全部', match: () => true },
    { key: 'approved', label: '已生效', match: (card) => card.status === 'approved' && !isExpired(card) },
    { key: 'draft', label: '待审核', match: (card) => card.status === 'draft' },
    { key: 'rejected', label: '已驳回', match: (card) => card.status === 'rejected' },
    { key: 'expired', label: '已失效', match: (card) => isExpired(card) },
  ];
  const active = filters.find((item) => item.key === filter) ?? filters[0];
  const visible = cards.filter(active.match);

  return `<div class="card section">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('book', 16)} 经验卡</div>
        <div class="card__sub">点击展开做法、边界、审核信息与回填结果；状态与有效期以编译结果为准。</div>
      </div>
      <div style="margin-left:auto;flex:none">${badge(`${visible.length} / ${cards.length}`, 'neutral')}</div>
    </div>
    <div class="card__body">
      <div class="exp-filter">
        ${filters
          .map(
            (item) =>
              `<button class="exp-filter__btn ${item.key === active.key ? 'is-active' : ''}" data-exp-filter="${item.key}">
                ${item.label} ${cards.filter(item.match).length}
              </button>`
          )
          .join('')}
      </div>
      ${
        visible.length === 0
          ? '<p class="source-muted">这个筛选下没有经验卡。</p>'
          : `<div class="exp-list-wrap">${visible.map(cardItem).join('')}</div>`
      }
    </div>
  </div>`;
}

function ledgerCard(data) {
  const cards = data.cards ?? [];
  const titleOf = (id) => cards.find((card) => card.id === id)?.title ?? id;
  const decisions = data.decisions ?? [];
  const outcomes = data.outcomes ?? [];

  const decisionRows = decisions
    .map(
      (entry) => `<div class="exp-ledger__row">
        ${badge(entry.decision === 'adopt' ? '采纳' : '驳回', entry.decision === 'adopt' ? 'green' : 'red')}
        <span class="exp-ledger__title">${esc(titleOf(entry.card_id))}</span>
        <span class="source-muted">${esc(entry.engagement ?? '')} · ${esc(fmtDate(entry.at))} · ${esc(entry.by ?? '')}</span>
        <p>${esc(entry.reason ?? '')}</p>
      </div>`
    )
    .join('');

  const outcomeRows = outcomes
    .map((entry) => {
      const verdict = OUTCOME_LABEL[entry.verdict] ?? { text: entry.verdict, tone: 'neutral' };
      const conditions = (entry.failure_conditions ?? [])
        .map((item) => `${DIMENSION_LABEL[item.dimension] ?? item.dimension}：${item.detail ?? ''}`)
        .join('；');
      return `<div class="exp-ledger__row">
        ${badge(verdict.text, verdict.tone)}
        <span class="exp-ledger__title">${esc(titleOf(entry.card_id))}</span>
        <span class="source-muted">${esc(entry.engagement ?? '')} · ${esc(fmtDate(entry.recorded_at))} · ${esc(entry.by ?? '')}</span>
        <p>${esc(entry.reason ?? '')}</p>
        ${conditions ? `<p class="source-muted">失效条件：${esc(conditions)}</p>` : ''}
        ${(entry.evidence ?? []).length > 0
          ? `<div class="chip-list">${(entry.evidence ?? []).map((id) => badge(id, 'neutral', 'badge--mono')).join('')}</div>`
          : ''}
      </div>`;
    })
    .join('');

  return `<div class="card section">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('clock', 16)} 采纳与回填留痕</div>
        <div class="card__sub">只追加、不覆盖：采纳不等于有效，无效结论同样如实保留。</div>
      </div>
    </div>
    <div class="card__body">
      ${
        decisions.length === 0 && outcomes.length === 0
          ? `<p class="source-muted">还没有记录。采纳与回填只能通过 CLI 写入，页面不提供操作入口。</p>
            <div class="exp-cmd">
              <code>npm run experience:decide -- --card &lt;id&gt; --engagement &lt;slug&gt; --decision adopt --reason "&lt;理由&gt;"</code>
              <code>npm run experience:outcome -- --card &lt;id&gt; --engagement &lt;slug&gt; --verdict ineffective --reason "&lt;理由&gt;" --failure data_quality|&lt;说明&gt;</code>
            </div>`
          : `${decisionRows}${outcomeRows}`
      }
    </div>
  </div>`;
}

function findingsCard(data) {
  const findings = data.findings ?? [];
  const errors = findings.filter((item) => item.severity === 'error');
  const warnings = findings.filter((item) => item.severity !== 'error');
  return `<div class="card section">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('shield', 16)} 契约校验</div>
        <div class="card__sub">来自 <code>npm run lint:experience</code> 的同一套规则；错误不会在页面上被隐藏。</div>
      </div>
      <div style="margin-left:auto;flex:none">
        ${badge(`${errors.length} error`, errors.length > 0 ? 'red' : 'green')}
        ${badge(`${warnings.length} warning`, warnings.length > 0 ? 'amber' : 'neutral')}
      </div>
    </div>
    <div class="card__body">
      ${
        findings.length === 0
          ? '<p class="source-ok">没有校验问题。</p>'
          : `<details class="source-warnings">
              <summary>展开 ${findings.length} 条校验提示</summary>
              <ul class="source-warning-list">
                ${findings
                  .map(
                    (item) =>
                      `<li><code>${esc(item.rule_id)}</code> ${esc(item.path)}：${esc(item.message)}${
                        item.severity === 'error' ? '（error）' : '（warning）'
                      }</li>`
                  )
                  .join('')}
              </ul>
            </details>`
      }
    </div>
  </div>`;
}

function flowCard() {
  const steps = [
    '记录：从项目证据里提炼经验，写明适用范围、做法与不能宣称的边界（cards.yaml）。',
    '审核：只有 status=approved 且 review.verdict=approve 的卡片才会被推荐；审核不修改正文。',
    '采纳 / 驳回：项目内留痕，理由必填；历史只追加（decisions.yaml）。',
    '回填：采纳后按真实结果判定有效、无效或无法判定；判无效必须写明失效维度（outcomes.yaml）。',
    '失效：过期、绑定方法包不一致，或多次判定无效且从未有效，就停止推荐或置为 deprecated。',
  ];
  return `<div class="card section">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('route', 16)} 闭环怎么走</div>
        <div class="card__sub">经验不能改方法包、不能改关卡，也不能让验收自动通过。</div>
      </div>
    </div>
    <div class="card__body">
      <div class="mini-list">
        ${steps.map((step) => `<div class="mini-list__item">${icon('check', 14)}<span>${esc(step)}</span></div>`).join('')}
      </div>
    </div>
  </div>`;
}

export default {
  title: '经验库',
  render() {
    if (state.status === 'idle') {
      startLoad();
      return loadingCard();
    }
    if (state.status === 'loading') return loadingCard();
    if (state.status === 'error') return errorCard();

    const data = state.data;
    return `${hero(data)}${recommendationCard(data)}${cardsSection(data)}${ledgerCard(data)}${findingsCard(data)}${flowCard()}`;
  },
  mount(root) {
    root.querySelector('[data-exp-retry]')?.addEventListener('click', () => {
      state = { status: 'idle', data: null, error: null };
      rerender();
    });
    root.querySelectorAll('[data-exp-filter]').forEach((button) => {
      button.addEventListener('click', () => {
        filter = button.dataset.expFilter;
        rerender();
      });
    });
    root.querySelectorAll('[data-exp-toggle]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.dataset.expToggle;
        if (openCards.has(id)) openCards.delete(id);
        else openCards.add(id);
        rerender();
      });
    });
  },
};
