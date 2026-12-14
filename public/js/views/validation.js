import { toggleLaunchCheck, toggleMonitoring, setGray } from '../store.js';
import { icon, esc, badge, toast } from '../ui.js';
import { rerender } from '../router.js';

function lineChart(monitoring) {
  const calls = monitoring.calls;
  const w = 360;
  const h = 110;
  const pad = 8;
  const max = Math.max(...calls) * 1.08;
  const min = Math.min(...calls) * 0.85;
  const pts = calls.map((v, i) => {
    const x = pad + (i * (w - pad * 2)) / (calls.length - 1);
    const y = h - pad - ((v - min) / (max - min)) * (h - pad * 2);
    return [x, y];
  });
  const line = pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const area = `M ${pts[0][0]},${h - pad} L ${line} L ${pts[pts.length - 1][0]},${h - pad} Z`;
  return `
    <svg viewBox="0 0 ${w} ${h + 20}" width="100%" style="display:block">
      <defs>
        <linearGradient id="callFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#0d6a56" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="#0d6a56" stop-opacity="0"/>
        </linearGradient>
      </defs>
      ${[0, 1, 2, 3].map((i) => `<line x1="${pad}" x2="${w - pad}" y1="${pad + (i * (h - pad * 2)) / 3}" y2="${pad + (i * (h - pad * 2)) / 3}" stroke="#ece8dd" stroke-width="1"/>`).join('')}
      <path d="${area}" fill="url(#callFill)" stroke="none"/>
      <polyline points="${line}" fill="none" stroke="#0d6a56" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      ${pts.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="2.6" fill="#fffdf8" stroke="#0d6a56" stroke-width="1.6"/>`).join('')}
      ${monitoring.days.map((day, i) => `<text x="${pts[i][0]}" y="${h + 14}" font-size="8" fill="#989c93" text-anchor="middle">${day}</text>`).join('')}
    </svg>`;
}

export default {
  title: '验证与上线',
  render(state) {
    const v = state.validation;
    const launch = v.launch;
    const launchDone = launch.checklist.filter((c) => c.done).length;
    return `
    <div class="page-head">
      <div>
        <div class="eyebrow"><span class="eyebrow__line"></span> 阶段 06 - 07 · 现场验证与生产上线</div>
        <h1 class="page-title">验证与上线</h1>
        <p class="page-sub">在真实数据与真实用户中试运行，用准确率、延迟、采纳率与 ROI 判断是否达标；达标后再灰度放量。</p>
      </div>
      <div class="head-actions">
        <span class="badge ${launchDone === launch.checklist.length ? 'badge--green' : 'badge--amber'}">上线检查 ${launchDone}/${launch.checklist.length}</span>
        <button class="btn btn--ghost" id="submit-review">${icon('check', 14)} 提交上线评审</button>
      </div>
    </div>

    <div class="stat-strip">
      <div class="stat-strip__item"><div class="stat-strip__label">答案准确率</div><div class="stat-strip__value">92.4<small>% · 目标 90%</small></div></div>
      <div class="stat-strip__item"><div class="stat-strip__label">P95 延迟</div><div class="stat-strip__value">1.8<small>s · 目标 2.5s</small></div></div>
      <div class="stat-strip__item"><div class="stat-strip__label">客服采纳率</div><div class="stat-strip__value">68<small>% · 目标 60%</small></div></div>
      <div class="stat-strip__item"><div class="stat-strip__label">年度 ROI</div><div class="stat-strip__value">104.8<small>% · 目标 80%</small></div></div>
    </div>

    <div class="card section" style="margin-top:0">
      <div class="card__head">
        <div>
          <div class="card__title">${icon('chart', 16)} 核心验收指标</div>
          <div class="card__sub">UAT 阶段实测值 · 演示数据</div>
        </div>
        <span class="badge badge--green">全部达标</span>
      </div>
      <div class="card__body">
        <div class="metric-grid">
          ${v.metrics
            .map(
              (m) => `<div class="metric-card">
                <div class="metric-card__label">${esc(m.name)}</div>
                <div class="metric-card__value">${m.value}${esc(m.unit)}</div>
                <div class="metric-card__meta"><span class="ok">${icon('check', 10)}</span> 目标 ${m.reverse ? '≤' : '≥'} ${m.target}${esc(m.unit)}</div>
              </div>`
            )
            .join('')}
        </div>
      </div>
    </div>

    <div class="section split">
      <div class="card">
        <div class="card__head">
          <div>
            <div class="card__title">${icon('table', 16)} UAT 用例</div>
            <div class="card__sub">真实问题 + 权限与兜底场景</div>
          </div>
          <span class="badge badge--green">7 通过 · 1 待优化</span>
        </div>
        <div class="card__body" style="padding-top:8px">
          <table class="uat-table">
            <thead><tr><th>编号</th><th>问题 / 场景</th><th>类型</th><th>结果</th><th>延迟</th></tr></thead>
            <tbody>
              ${v.uat
                .map(
                  (u) => `<tr>
                    <td style="color:var(--faint)">${esc(u.id)}</td>
                    <td>${esc(u.question)}</td>
                    <td style="color:var(--muted)">${esc(u.type)}</td>
                    <td>${badge(u.result, u.result === '通过' ? 'green' : 'amber')}</td>
                    <td style="color:var(--muted)">${esc(u.latency)}</td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card__head">
          <div>
            <div class="card__title">${icon('chart', 16)} 运行监控</div>
            <div class="card__sub">近 7 天调用量（演示数据）</div>
          </div>
          <span class="badge badge--green">成功率 97.9%</span>
        </div>
        <div class="card__body">
          ${lineChart(v.monitoring)}
          <div class="chip-row" style="margin-top:8px">
            <span class="chip">今日调用 ${v.monitoring.calls[v.monitoring.calls.length - 1].toLocaleString()}</span>
            <span class="chip">P95 ${v.monitoring.latency[v.monitoring.latency.length - 1]}s</span>
            <span class="chip">异常 0.4%</span>
          </div>
          <div class="note-box">监控接入：LangFuse（调用链）、ELK（日志与审计）、Prometheus（指标告警）。</div>
        </div>
      </div>
    </div>

    <div class="card section">
      <div class="card__head">
        <div>
          <div class="card__title">${icon('shield', 16)} 上线准备</div>
          <div class="card__sub">灰度放量、权限收敛、监控告警与回滚演练</div>
        </div>
        <span class="badge ${launchDone === launch.checklist.length ? 'badge--green' : 'badge--amber'}">${launchDone}/${launch.checklist.length} 项就绪</span>
      </div>
      <div class="card__body">
        <div class="launch-grid">
          <div>
            <div class="card__sub" style="font-weight:600;color:var(--ink-2)">灰度放量比例</div>
            <div class="gray-control">
              <input type="range" min="0" max="100" step="10" value="${launch.gray}" id="gray-range"/>
              <span class="gray-value" id="gray-value">${launch.gray}%</span>
            </div>
            <p class="form-hint">建议路径：10% 种子门店 → 50% → 全量。每阶段观察准确率、采纳率与投诉率。</p>
            <div class="card__sub" style="font-weight:600;color:var(--ink-2);margin-top:14px">监控与审计</div>
            <div class="monitor-list" style="margin-top:6px">
              ${launch.monitoring
                .map(
                  (m, i) => `<div class="monitor-row">
                    ${icon('shield', 13)}<span>${esc(m.name)}</span>
                    <button class="switch ${m.on ? 'is-on' : ''}" data-monitor="${i}" aria-label="切换监控"></button>
                  </div>`
                )
                .join('')}
            </div>
          </div>
          <div>
            <div class="card__sub" style="font-weight:600;color:var(--ink-2)">上线检查清单</div>
            <div style="margin-top:4px">
              ${launch.checklist
                .map(
                  (c, i) => `<button class="check-row ${c.done ? 'is-done' : ''}" data-launch="${i}">
                    <span class="check-row__box">${icon('check', 10)}</span>
                    <span>${esc(c.label)}</span>
                  </button>`
                )
                .join('')}
            </div>
            <div class="note-box"><strong>回滚策略：</strong>保留上一版本镜像与知识库快照；异常率连续 5 分钟超过 3% 自动回滚，并通知交付负责人。</div>
          </div>
        </div>
      </div>
    </div>
  `;
  },
  mount(root, state) {
    root.querySelectorAll('[data-launch]').forEach((btn) => {
      btn.addEventListener('click', () => toggleLaunchCheck(Number(btn.dataset.launch)));
    });
    root.querySelectorAll('[data-monitor]').forEach((btn) => {
      btn.addEventListener('click', () => {
        toggleMonitoring(Number(btn.dataset.monitor));
        toast('监控项状态已更新');
      });
    });
    const range = root.querySelector('#gray-range');
    const value = root.querySelector('#gray-value');
    range?.addEventListener('input', () => {
      value.textContent = `${range.value}%`;
    });
    range?.addEventListener('change', () => {
      setGray(range.value);
      toast(`灰度比例调整为 ${range.value}%`);
    });
    root.querySelector('#submit-review')?.addEventListener('click', () => {
      const pending = state.validation.launch.checklist.filter((c) => !c.done);
      if (pending.length) {
        toast(`还有 ${pending.length} 项上线检查未完成`, 'error');
        return;
      }
      toast('上线评审材料已提交，等待客户确认', 'success');
    });
  },
};
