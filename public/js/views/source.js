import { icon, esc, badge, downloadFile, toast } from '../ui.js';
import { rerender } from '../router.js';
import {
  loadSource,
  validateImport,
  mergeImport,
  setPreview,
  clearPreview,
} from '../source.js';

let viewState = { status: 'idle', data: null, error: null };
let pending = null;
let importErrors = [];
let busy = false;
let openStage = null;
let selectedEngagement = null;

function defaultEngagementIndex(records) {
  let best = 0;
  records.forEach((record, index) => {
    const current = String(record.engagement?.started_at ?? '');
    const previous = String(records[best]?.engagement?.started_at ?? '');
    if (current > previous) best = index;
  });
  return best;
}

const STAGE_TONE = { passed: 'green', 'in-progress': 'amber', 'not-started': 'neutral' };
const STAGE_TEXT = { passed: '已完成', 'in-progress': '进行中', 'not-started': '未开始' };
const GATE_TONE = { passed: 'green', waived: 'blue', failed: 'red', pending: 'amber' };
const GATE_TEXT = { passed: '已通过', waived: '例外放行', failed: '失败', pending: '待完成' };

function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('zh-CN', { hour12: false });
}

function startLoad(force = false) {
  if (viewState.status === 'loading') return;
  viewState = { ...viewState, status: 'loading', error: null };
  loadSource(force)
    .then((data) => {
      viewState = { status: 'ready', data, error: null };
      if (!openStage) openStage = data.pack?.stages?.[0]?.id ?? null;
      rerender();
    })
    .catch((error) => {
      viewState = { status: 'error', data: null, error: error.message };
      rerender();
    });
}

function loadingCard() {
  return `<div class="card section" style="margin-top:0"><div class="card__body"><p>正在加载事实源…</p></div></div>`;
}

function errorCard() {
  return `<div class="card section" style="margin-top:0">
    <div class="card__body">
      <p class="source-error">事实源加载失败：${esc(viewState.error)}</p>
      <p class="source-muted">请先运行 <code>npm run build:data</code>，并确认通过 npm start 访问本站。</p>
      <button class="btn btn--ghost btn--sm" data-src-retry>${icon('refresh', 14)} 重试</button>
    </div>
  </div>`;
}

function hero(data) {
  const pack = data.pack;
  const bundle = data.engagements;
  const counts = pack?._meta?.counts ?? {};
  const stages = counts.stages ?? pack?.stages?.length ?? 0;
  const gates = counts.gates ?? 0;
  const methods = counts.methods ?? pack?.methods?.length ?? 0;
  const metrics = counts.metrics ?? pack?.metrics?.length ?? 0;
  const records = bundle?.engagements ?? [];

  return `<div class="card section" style="margin-top:0">
    <div class="card__head">
      <div>
        <div class="eyebrow" style="margin-bottom:4px"><span class="eyebrow__line"></span> 唯一事实源</div>
        <h1 style="margin:0;font-size:22px">事实源与导入</h1>
        <div class="card__sub">页面只读取 <code>data/</code> 编译后的 JSON；导入只做校验与本地预览，不会写入仓库。</div>
      </div>
      <div style="margin-left:auto;text-align:right;flex:none">
        ${data.preview ? badge('本地预览', 'amber') : badge('仓库数据', 'green')}
      </div>
    </div>
    <div class="card__body">
      ${data.preview ? `<div class="note-box" style="margin-bottom:12px">
        <strong>预览模式：</strong>当前显示的是本地导入的临时数据，仅保存在浏览器。
        <button class="text-btn" data-src-clear>${icon('refresh', 13)} 清除预览，恢复仓库数据</button>
      </div>` : ''}
      <div class="source-kv">
        <div class="source-kv__item"><span>方法包版本</span><strong>${esc(pack?.pack?.version ?? '—')}</strong></div>
        <div class="source-kv__item"><span>编译时间</span><strong>${esc(formatTime(pack?._meta?.generated_at))}</strong></div>
        <div class="source-kv__item"><span>阶段 / 关卡</span><strong>${stages} / ${gates}</strong></div>
        <div class="source-kv__item"><span>方法 / 指标</span><strong>${methods} / ${metrics}</strong></div>
        <div class="source-kv__item"><span>项目实例</span><strong>${records.length}</strong></div>
      </div>
    </div>
  </div>`;
}

function renderGate(gate) {
  return `<div class="source-gate">
    <div class="source-gate__head">
      <span>${esc(gate.label ?? gate.id)}</span>
      ${gate.blocking ? badge('阻断', 'neutral') : badge('非阻断', 'neutral')}
      ${gate.waiver?.allowed ? badge('可例外', 'blue') : ''}
    </div>
    <code class="source-rule">${esc(gate.rule ?? '—')}</code>
    <div class="source-meta">
      <span class="source-muted">必需证据</span>
      ${(gate.required_evidence ?? []).map((id) => badge(id.replace(/^evidence\./, ''), 'neutral', 'badge--mono')).join('')}
    </div>
  </div>`;
}

function packSection(pack) {
  const stages = pack?.stages ?? [];
  if (stages.length === 0) return '';
  const active = openStage ?? stages[0]?.id;

  return `<div class="card section">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('layers', 16)} 方法包</div>
        <div class="card__sub">${esc(pack?.pack?.name ?? '')} · v${esc(pack?.pack?.version ?? '—')} · ${esc(pack?.pack?.attribution ?? '')}</div>
      </div>
    </div>
    <div class="card__body">
      ${stages
        .map((stage, index) => {
          const isOpen = stage.id === active;
          return `<div class="stage-acc ${isOpen ? 'is-open' : ''}">
            <button class="stage-acc__head" data-src-acc="${esc(stage.id)}">
              <span class="stage-acc__num">${String(index + 1).padStart(2, '0')}</span>
              <span class="stage-acc__name">${esc(stage.name)}</span>
              <span class="stage-acc__goal">${esc(stage.objective ?? '')}</span>
              ${icon(isOpen ? 'chevronDown' : 'chevronRight', 14)}
            </button>
            <div class="stage-acc__body">
              <div class="source-meta" style="margin-bottom:8px">
                ${badge(stage.group ?? '未分组', 'neutral', 'badge--mono')}
                ${badge(`${stage.gates?.length ?? 0} 个关卡`, 'neutral')}
                ${badge(`${stage.outputs?.length ?? 0} 项产出`, 'neutral')}
              </div>
              ${(stage.gates ?? []).map(renderGate).join('')}
            </div>
          </div>`;
        })
        .join('')}
    </div>
  </div>`;
}

function engagementSection(data) {
  const records = data.engagements?.engagements ?? [];
  if (records.length === 0) {
    return `<div class="card section"><div class="card__body"><p class="source-muted">还没有项目实例。</p></div></div>`;
  }

  if (selectedEngagement === null || !records[selectedEngagement]) {
    selectedEngagement = defaultEngagementIndex(records);
  }
  const record = records[selectedEngagement];

  const projectTabs = records.length > 1
    ? `<div class="source-projects">
        ${records
          .map((item, index) => {
            const passed = (item.stages ?? []).filter((stage) => stage.status === 'passed').length;
            const total = (item.stages ?? []).length;
            return `<button class="source-project${index === selectedEngagement ? ' is-active' : ''}" data-src-engagement="${index}">
              <span class="source-project__name">${esc(item.engagement?.name ?? item.file)}</span>
              <span class="source-project__meta">${passed}/${total} 阶段 · ${item.validation?.errors ?? 0} error</span>
            </button>`;
          })
          .join('')}
      </div>`
    : '';
  const meta = record.engagement ?? {};
  const packStageMap = new Map((data.pack?.stages ?? []).map((stage) => [stage.id, stage]));
  const gateMap = new Map();
  (data.pack?.stages ?? []).forEach((stage) => {
    (stage.gates ?? []).forEach((gate) => gateMap.set(gate.id, gate));
  });

  const stages = (record.stages ?? [])
    .map((stage) => {
      const definition = packStageMap.get(stage.id);
      const gateRows = (stage.gates ?? [])
        .map((gate) => {
          const gateDef = gateMap.get(gate.gate_id);
          return `<div class="source-gate">
            <div class="source-gate__head">
              <span>${esc(gateDef?.label ?? gate.gate_id)}</span>
              ${badge(GATE_TEXT[gate.status] ?? gate.status ?? '未知', GATE_TONE[gate.status] ?? 'neutral')}
            </div>
            <div class="source-meta">
              <span class="source-muted">关联证据 ${gate.evidence?.length ?? 0} 条</span>
              ${(gate.evidence ?? []).map((id) => badge(id, 'neutral', 'badge--mono')).join('')}
            </div>
          </div>`;
        })
        .join('');
      return `<div class="source-gate" style="padding-top:12px">
        <div class="source-gate__head">
          <strong>${esc(definition?.name ?? stage.id)}</strong>
          ${badge(STAGE_TEXT[stage.status] ?? stage.status ?? '未知', STAGE_TONE[stage.status] ?? 'neutral')}
        </div>
        ${gateRows}
      </div>`;
    })
    .join('');

  const claims = (record.claims ?? [])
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
    .join('');

  const metricChecks = record.metric_checks ?? [];
  const metricBlock = `<div class="card__title" style="margin:16px 0 4px;font-size:14px">${icon('chart', 15)} 指标复算</div>
    ${
      metricChecks.length === 0
        ? '<p class="source-muted">没有带公式的指标值。</p>'
        : metricChecks
            .map(
              (check) => `<div class="source-gate">
                <div class="source-gate__head">
                  <span>${esc(check.name)}</span>
                  ${badge(check.ok ? '可复算' : '不可复算', check.ok ? 'green' : 'red')}
                  ${check.precision ? badge(`精度 ±${check.precision}`, 'neutral') : ''}
                </div>
                <div class="source-meta">
                  <span class="source-muted">报告</span><code>${esc(String(check.reported))} ${esc(check.unit ?? '')}</code>
                  ${check.expected === null ? '' : `<span class="source-muted">按公式</span><code>${esc(String(check.expected))}</code>`}
                  ${check.inputs.length ? `<span class="source-muted">输入</span>${check.inputs.map((id) => badge(id, 'neutral', 'badge--mono')).join('')}` : ''}
                </div>
                ${check.message ? `<div class="source-muted">${esc(check.message)}</div>` : ''}
              </div>`
            )
            .join('')
    }`;

  const validation = record.validation;
  const validationBadge = validation
    ? badge(`校验 ${validation.errors === 0 ? '通过' : `${validation.errors} 错误`}`, validation.errors === 0 ? 'green' : 'red')
    : badge('未编译校验', 'neutral');
  const warningBadge = validation?.warnings ? badge(`${validation.warnings} 警示`, 'amber') : '';

  const warningFindings = validation?.findings ?? [];
  const warningBlock = warningFindings.length
    ? `<details class="source-warnings" open>
        <summary>${icon('alert', 14)} 校验警示 ${warningFindings.length} 条</summary>
        <ul class="source-warning-list">
          ${warningFindings
            .map(
              (finding) => `<li>
                <div><code>${esc(finding.rule_id)}</code> <span class="source-muted">${esc(finding.path)}</span></div>
                <div>${esc(finding.message)}</div>
                ${finding.fix_hint ? `<div class="source-muted">建议：${esc(finding.fix_hint)}</div>` : ''}
              </li>`
            )
            .join('')}
        </ul>
      </details>`
    : '';

  return `<div class="card section">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('shield', 16)} 项目实例</div>
        <div class="card__sub">${esc(meta.name ?? '')} · 钉住方法 v${esc(meta.method_pack?.version ?? '—')} · 当前阶段 ${esc(meta.current_stage ?? '—')}</div>
      </div>
      <div style="margin-left:auto;flex:none">${badge(meta.status ?? '未知', meta.status === 'active' ? 'green' : 'neutral')}</div>
    </div>
    <div class="card__body">
      ${projectTabs}
      <div class="source-meta" style="margin-bottom:6px">
        ${validationBadge}
        ${warningBadge}
        ${badge(`证据 ${record.evidence?.length ?? 0} 条`, 'neutral')}
        ${badge(`结论 ${record.claims?.length ?? 0} 条`, 'neutral')}
        ${badge(`产出 ${record.artifacts?.length ?? 0} 项`, 'neutral')}
        ${meta.is_demo ? badge('示例数据', 'amber') : ''}
      </div>
      ${warningBlock}
      ${stages}
      ${metricBlock}
      <div class="card__title" style="margin:16px 0 4px;font-size:14px">${icon('file', 15)} 结论与出处</div>
      ${claims || '<p class="source-muted">还没有结论。</p>'}
    </div>
  </div>`;
}

function importSection(data) {
  return `<div class="card section" id="src-import">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('file', 16)} 确定性导入</div>
        <div class="card__sub">选择 build:data 生成的 JSON，先校验、再看差异；应用后只在本浏览器预览。</div>
      </div>
    </div>
    <div class="card__body">
      <div class="source-import__row">
        <input id="src-import-file" class="input" type="file" accept=".json,application/json" />
        <button class="btn btn--ghost btn--sm" data-src-download="pack">${icon('download', 14)} 方法包 JSON</button>
        <button class="btn btn--ghost btn--sm" data-src-download="engagements">${icon('download', 14)} 实例 JSON</button>
      </div>
      <div id="src-import-result"></div>
      <div class="note-box" style="margin-top:12px">
        导入不会写入仓库。确认无误后，把文件放回 <code>data/</code>，再运行 <code>npm run build:data</code> 才是正式变更。
      </div>
    </div>
  </div>`;
}

function statusLine(ok, text) {
  return `<div class="${ok ? 'source-ok' : 'source-error'}">${icon(ok ? 'check' : 'alert', 14)} ${esc(text)}</div>`;
}

function summaryRows(result) {
  if (result.kind === 'pack') {
    const s = result.summary;
    return [
      ['版本', s.version],
      ['阶段', s.stages],
      ['关卡', s.gates],
      ['方法', s.methods],
      ['指标', s.metrics],
    ];
  }
  const s = result.summary;
  return [
    ['项目实例', s.engagements],
    ['结论', s.claims],
    ['证据', s.evidence],
    ['已通过关卡', s.passedGates],
  ];
}

function diffLines(kind, result, data) {
  if (!data) return ['当前没有已加载的事实源，导入后将只显示该文件。'];
  if (kind === 'pack') {
    const before = data.pack?.pack?.version ?? '—';
    const after = result.summary.version;
    const beforeStages = data.pack?._meta?.counts?.stages ?? data.pack?.stages?.length ?? 0;
    return [`方法包版本：${before} → ${after}`, `阶段数：${beforeStages} → ${result.summary.stages}`];
  }
  const before = data.engagements?.engagements?.length ?? 0;
  return [`项目实例数：${before} → ${result.summary.engagements}`];
}

function renderImportResult(root) {
  const box = root.querySelector('#src-import-result');
  if (!box) return;

  if (busy) {
    box.innerHTML = `<p class="source-muted" style="margin-top:12px">正在读取并校验文件…</p>`;
    return;
  }

  if (importErrors.length > 0) {
    box.innerHTML = `<div style="margin-top:12px">
      ${statusLine(false, `校验未通过，共 ${importErrors.length} 项`)}
      <ul class="source-list">${importErrors.slice(0, 12).map((item) => `<li>${esc(item)}</li>`).join('')}</ul>
      ${importErrors.length > 12 ? `<p class="source-muted">仅显示前 12 项。</p>` : ''}
    </div>`;
    return;
  }

  if (!pending) {
    box.innerHTML = `<p class="source-muted" style="margin-top:12px">尚未选择文件。</p>`;
    return;
  }

  const { result, fileName } = pending;
  box.innerHTML = `<div style="margin-top:12px">
    ${statusLine(true, `${fileName} 校验通过`)}
    <div class="source-kv" style="margin-top:10px">
      ${summaryRows(result).map(([label, value]) => `<div class="source-kv__item"><span>${esc(label)}</span><strong>${esc(String(value))}</strong></div>`).join('')}
    </div>
    <div class="source-diff">${diffLines(result.kind, result, viewState.data).map((line) => `<div>${esc(line)}</div>`).join('')}</div>
    <div class="source-import__row" style="margin-top:12px">
      <button class="btn btn--primary btn--sm" data-src-apply>${icon('check', 14)} 应用为本地预览</button>
      <button class="btn btn--ghost btn--sm" data-src-normalize>${icon('download', 14)} 下载规范化 JSON</button>
      <button class="text-btn" data-src-cancel>取消</button>
    </div>
  </div>`;

  box.querySelector('[data-src-apply]')?.addEventListener('click', () => {
    const merged = mergeImport(result.kind, pending.parsed, viewState.data);
    setPreview(merged);
    viewState = { status: 'ready', data: { ...merged, preview: true }, error: null };
    pending = null;
    importErrors = [];
    toast('已应用为本地预览', 'success');
    rerender();
  });

  box.querySelector('[data-src-normalize]')?.addEventListener('click', () => {
    downloadFile(`fde-${result.kind}.json`, JSON.stringify(pending.parsed, null, 2), 'application/json');
  });

  box.querySelector('[data-src-cancel]')?.addEventListener('click', () => {
    pending = null;
    importErrors = [];
    const input = root.querySelector('#src-import-file');
    if (input) input.value = '';
    renderImportResult(root);
  });
}

export default {
  title: '事实源',
  render() {
    if (viewState.status === 'idle') {
      startLoad();
      return loadingCard();
    }
    if (viewState.status === 'loading') return loadingCard();
    if (viewState.status === 'error') return errorCard();

    const data = viewState.data;
    return `${hero(data)}${packSection(data.pack)}${engagementSection(data)}${importSection(data)}`;
  },
  mount(root) {
    root.querySelector('[data-src-retry]')?.addEventListener('click', () => {
      viewState = { status: 'idle', data: null, error: null };
      rerender();
    });

    root.querySelector('[data-src-clear]')?.addEventListener('click', () => {
      clearPreview();
      viewState = { status: 'idle', data: null, error: null };
      pending = null;
      importErrors = [];
      toast('已清除预览，恢复仓库数据', 'success');
      rerender();
    });

    root.querySelectorAll('[data-src-acc]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.dataset.srcAcc;
        openStage = openStage === id ? null : id;
        rerender();
      });
    });

    root.querySelectorAll('[data-src-engagement]').forEach((button) => {
      button.addEventListener('click', () => {
        selectedEngagement = Number(button.dataset.srcEngagement);
        rerender();
      });
    });

    root.querySelectorAll('[data-src-download]').forEach((button) => {
      button.addEventListener('click', () => {
        if (!viewState.data) return;
        if (button.dataset.srcDownload === 'pack') {
          downloadFile('method-pack.json', JSON.stringify(viewState.data.pack, null, 2), 'application/json');
        } else {
          downloadFile('engagements.json', JSON.stringify(viewState.data.engagements, null, 2), 'application/json');
        }
      });
    });

    const input = root.querySelector('#src-import-file');
    if (input) {
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        pending = null;
        importErrors = [];
        if (!file) {
          renderImportResult(root);
          return;
        }
        busy = true;
        renderImportResult(root);
        try {
          const text = await file.text();
          let parsed;
          try {
            parsed = JSON.parse(text);
          } catch {
            throw new Error('文件不是合法 JSON');
          }
          const result = validateImport(parsed);
          if (!result.ok) {
            importErrors = result.errors;
          } else {
            pending = { parsed, result, fileName: file.name };
          }
        } catch (error) {
          importErrors = [error.message];
        } finally {
          busy = false;
          renderImportResult(root);
        }
      });
    }

    renderImportResult(root);
  },
};
