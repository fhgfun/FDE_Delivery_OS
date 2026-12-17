import { subscribe } from './store.js';
import { register, start, navigate, rerender } from './router.js';
import { loadWorkspace, selectRecord, setActiveId, getActiveId, packStage, currentStageOf, stageGateStats } from './engagement.js';
import { icon, esc, openDrawer, openModal, closeOverlay, toast } from './ui.js';
import dashboard from './views/dashboard.js';
import playbook from './views/playbook.js';
import sourceView from './views/source.js';
import knowledgeView from './views/knowledge.js';
import experienceView from './views/experience.js';

register('/', dashboard);
register('/playbook', playbook);
register('/source', sourceView);
register('/knowledge', knowledgeView);
register('/experience', experienceView);

// 演示模块（调研/场景/数据/架构/验证/交付物中心/阶段详情）已从导航与路由收起，
// 代码保留在 views/ 下，等对应数据结构进 YAML 后再接回。

const NAV = [
  {
    label: '工作台',
    items: [
      { path: '/', name: '交付驾驶舱', icon: 'grid' },
      { path: '/source', name: '事实源与校验', icon: 'shield' },
    ],
  },
  {
    label: '沉淀',
    items: [
      { path: '/experience', name: '经验库', icon: 'route' },
      { path: '/knowledge', name: '知识库', icon: 'book' },
      { path: '/playbook', name: '方法库', icon: 'book' },
    ],
  },
];

let workspace = null;

// 静态部署只有只读文件，没有写接口；探测一次，决定新建/删除是否可用。
let apiReady = null;

function probeApi() {
  if (apiReady !== null) return Promise.resolve(apiReady);
  return fetch('/api/engagements', { method: 'GET', cache: 'no-store' })
    .then((response) => {
      apiReady = (response.headers.get('content-type') ?? '').includes('application/json');
      return apiReady;
    })
    .catch(() => {
      apiReady = false;
      return false;
    });
}

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function shell() {
  return `
  <div class="app">
    <aside class="sidebar">
      <div class="brand">
        <div class="brand__mark">FDE</div>
        <div class="brand__text">
          <strong>Delivery OS</strong>
          <span>个人交付工作台</span>
        </div>
      </div>

      <div class="project-switch__label">
        <span>当前项目</span>
        <button class="onboard-chip" id="onboard-tip" data-action="dismiss-onboard" hidden>
          点这里切换或新建 ${icon('chevronDown', 11)}
        </button>
      </div>
      <button class="project-switch" data-action="project-picker">
        <span class="project-switch__logo" id="project-logo">·</span>
        <span class="project-switch__meta">
          <strong id="project-name">正在加载…</strong>
          <small id="project-sub">读取 data/engagements</small>
        </span>
        ${icon('chevronDown', 15)}
      </button>

      <nav class="nav">
        ${NAV.map(
          (group) => `
          <div class="nav__group">
            <div class="nav__label">${group.label}</div>
            ${group.items
              .map(
                (item) => `
              <a class="nav__item" href="#${item.path}" data-nav="${item.path}">
                <span class="nav__icon">${icon(item.icon, 17)}</span>
                <span>${item.name}</span>
              </a>`
              )
              .join('')}
          </div>`
        ).join('')}
      </nav>

      <div class="sidebar__foot">
        <div class="mini-stage" title="当前阶段的关卡完成度；整体进度见驾驶舱">
          <div class="mini-stage__head">
            <span id="side-stage-id">阶段 — / 08</span>
            <strong id="side-stage-pct">—</strong>
          </div>
          <div class="progress" style="height:5px"><span class="progress__fill progress__fill--green" id="side-stage-bar" style="width:0%"></span></div>
          <p id="side-stage-name">读取中…</p>
        </div>
        <div class="sidebar__links">
          <span class="env-tag">本地工作台</span>
          <button class="text-btn" data-action="reload-ui" title="重新加载界面（Ctrl+Alt+R）">${icon('refresh', 13)} 刷新</button>
        </div>
      </div>
    </aside>

    <div class="main">
      <header class="topbar">
        <div class="topbar__left">
          <div class="crumbs">
            <span>交付项目</span>${icon('chevronRight', 13)}<strong id="crumb-client">—</strong>
          </div>
        </div>
        <div class="topbar__right">
          <button class="search-trigger" data-action="search">
            ${icon('search', 16)}<span>搜索模块或页面</span><kbd>Ctrl K</kbd>
          </button>
          <button class="stage-chip" data-action="stage-link" id="stage-chip" title="查看当前阶段">
            <span class="stage-chip__dot"></span>
            <span id="stage-chip-text">阶段 —</span>
          </button>
          <button class="avatar" data-action="profile" aria-label="个人与项目设置">${icon('users', 16)}</button>
        </div>
      </header>

      <main class="view" id="view"></main>
      <footer class="app-foot">
        <span>FDE Delivery OS · 个人交付工作台 · 本地运行</span>
        <span>驾驶舱读取 data/engagements 编译结果，页面只读</span>
      </footer>
    </div>
  </div>`;
}

function syncChrome() {
  syncProjectChrome();
  const notify = document.getElementById('notify-dot');
  if (notify) notify.style.display = 'none';
}

// 外壳（项目选择器、侧栏阶段、顶栏）以真实实例为准，覆盖演示种子的占位值。
function syncProjectChrome() {
  if (!workspace) return;
  const record = selectRecord(workspace);
  if (!record) {
    setText('project-name', '还没有项目');
    setText('project-sub', '本地服务下新建，或运行 intake:new');
    setText('crumb-client', '—');
    setText('side-stage-id', '阶段 — / —');
    setText('side-stage-pct', '0%');
    const emptyBar = document.getElementById('side-stage-bar');
    if (emptyBar) emptyBar.style.width = '0%';
    setText('side-stage-name', '没有可用的项目实例');
    setText('stage-chip-text', '阶段 —');
    return;
  }
  const meta = record.engagement ?? {};
  const current = currentStageOf(workspace, record);
  const def = current ? packStage(workspace, current.id) : null;
  const stats = current ? stageGateStats(current) : { percent: 0 };
  const order = String(def?.order ?? 0).padStart(2, '0');
  const total = String(workspace.pack?.stages?.length ?? 0).padStart(2, '0');

  setText('project-name', meta.client ?? meta.name ?? '未命名项目');
  setText('project-sub', `${meta.name ?? ''}${meta.is_demo ? ' · 示例数据' : ''}`);
  setText('crumb-client', meta.client ?? '');
  const logo = document.getElementById('project-logo');
  if (logo) logo.textContent = String(meta.client ?? meta.name ?? '·').trim().charAt(0);
  setText('side-stage-id', `阶段 ${order} / ${total}`);
  setText('side-stage-pct', `${stats.percent}%`);
  const bar = document.getElementById('side-stage-bar');
  if (bar) bar.style.width = `${stats.percent}%`;
  setText('side-stage-name', def?.name ?? current?.id ?? '—');
  setText('stage-chip-text', `阶段 ${order} · ${def?.name ?? '—'}`);
}

function slugOfRecord(record) {
  return String(record?.file ?? '').replace(/\\/g, '/').split('/')[2] ?? '';
}

function openProjectPicker() {
  dismissOnboard();
  if (!workspace) {
    toast('项目数据还在加载，请稍候', 'warning');
    return;
  }
  const records = workspace.records ?? [];
  const active = selectRecord(workspace);
  const readOnly = apiReady === false;
  const panel = openModal({
    title: '选择项目实例',
    body: `<div class="palette">
      ${
        readOnly
          ? `<div class="palette__note">${icon('lock', 13)}<span>当前是静态部署，只能浏览。新建与删除项目请在本地工作台（<code>npm start</code>）里操作。</span></div>`
          : ''
      }
      <div class="palette__list">
      <button class="np-entry" data-new-project>
        <span class="np-entry__icon">${icon('plus', 18)}</span>
        <span class="np-entry__text">
          <strong>新建项目</strong>
          <small>${readOnly ? '静态部署下不可用，需本地 npm start' : '生成标准八阶段骨架，从空白开始'}</small>
        </span>
        ${icon('chevronRight', 14)}
      </button>
      ${records
        .map((record) => {
          const meta = record.engagement ?? {};
          const passed = (record.stages ?? []).filter((stage) => stage.status === 'passed').length;
          const total = (record.stages ?? []).length;
          const isActive = record.engagement?.id === active?.engagement?.id;
          const slug = slugOfRecord(record);
          return `<div class="palette__row">
            <button class="palette__item" data-engagement="${esc(meta.id ?? '')}">
              <span class="palette__icon">${icon(isActive ? 'check' : 'file', 16)}</span>
              <span>${esc(meta.name ?? meta.id)}</span>
              <small>${esc(meta.client ?? '')} · ${passed}/${total} 阶段 · ${record.validation?.errors ?? 0} error${meta.is_demo ? ' · 示例' : ''}</small>
            </button>
            <button class="palette__del" data-delete="${esc(slug)}" data-delete-name="${esc(meta.name ?? slug)}" title="删除项目" aria-label="删除项目">${icon('trash', 14)}</button>
          </div>`;
        })
        .join('')}
      ${records.length === 0 ? '<p class="palette__empty">还没有项目实例，先新建一个。</p>' : ''}
    </div></div>`,
  });
  panel.querySelector('[data-new-project]').addEventListener('click', () => {
    if (readOnly) {
      toast('新建项目需要本地 npm start 服务，静态页面只读', 'warning');
      return;
    }
    openNewProjectModal();
  });
  panel.querySelectorAll('[data-engagement]').forEach((button) => {
    button.addEventListener('click', () => {
      setActiveId(button.dataset.engagement);
      closeOverlay();
      syncProjectChrome();
      rerender();
      toast('已切换项目实例', 'success');
    });
  });
  panel.querySelectorAll('[data-delete]').forEach((button) => {
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      if (readOnly) {
        toast('删除项目需要本地 npm start 服务', 'warning');
        return;
      }
      openDeleteModal(button.dataset.delete, button.dataset.deleteName ?? '');
    });
  });
}

// 删除项目：目录移到 .trash，可人工搬回；要求输入标识二次确认。
function openDeleteModal(slug, name) {
  const panel = openModal({
    title: '删除项目实例',
    body: `<p class="modal-copy">即将把 <strong>${esc(name || slug)}</strong> 移出工作台。</p>
      <p class="del-target">data/engagements/${esc(slug)}</p>
      <div class="del-warn">不会硬删文件：项目目录与 intake 材料会移到 <code>data/engagements/.trash/</code>，需要时搬回来即可。删除后会自动重新编译 public/data。</div>
      <div class="np__field" style="margin-top:12px">
        <label for="del-confirm">输入项目标识 <code>${esc(slug)}</code> 以确认</label>
        <input id="del-confirm" class="input" autocomplete="off" placeholder="${esc(slug)}" />
      </div>`,
    footer: `<span class="np__error" id="del-error"></span>
      <button class="btn btn--ghost" data-close="1">取消</button>
      <button class="btn btn--danger" id="del-submit">${icon('trash', 15)} 确认删除</button>`,
  });
  const input = panel.querySelector('#del-confirm');
  const error = panel.querySelector('#del-error');
  const submit = panel.querySelector('#del-submit');

  submit.addEventListener('click', async () => {
    error.textContent = '';
    if (input.value.trim() !== slug) {
      error.textContent = '标识不一致，请重新输入';
      input.focus();
      return;
    }
    submit.disabled = true;
    submit.textContent = '正在删除并重建…';
    try {
      const response = await fetch(`/api/engagements/${encodeURIComponent(slug)}`, { method: 'DELETE' });
      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) throw new Error('删除项目需要在本地工作台服务下运行');
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || `删除失败：${response.status}`);

      workspace = await loadWorkspace(true);
      const stillThere = (workspace.records ?? []).some((record) => record.engagement?.id === result.id);
      if (stillThere) throw new Error('目录已移动，但编译产物里仍能读到该项目，请检查 npm run build:data');
      if (getActiveId() === result.id) setActiveId('');
      closeOverlay();
      syncProjectChrome();
      rerender();
      toast('项目已移入 data/engagements/.trash，可随时恢复', 'success');
    } catch (exception) {
      error.textContent = exception.message;
      submit.disabled = false;
      submit.innerHTML = `${icon('trash', 15)} 确认删除`;
    }
  });
  input.focus();
}

function slugify(name) {
  const ascii = String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  if (ascii.length >= 2) return ascii;
  return `project-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
}

function existingSlugs() {
  return new Set(
    (workspace?.records ?? [])
      .map((record) => String(record.file ?? '').replace(/\\/g, '/').split('/')[2] ?? '')
      .filter(Boolean)
  );
}

function openNewProjectModal() {
  const today = new Date().toISOString().slice(0, 10);
  const total = (workspace?.records ?? []).length;
  const taken = existingSlugs();
  let slugTouched = false;

  const panel = openModal({
    wide: true,
    title: '新建项目',
    body: `<form id="new-project-form" class="np" novalidate>
      <div class="np__grid">
        <div class="np__main">
          <section class="np__section">
            <div class="np__label">基本信息</div>
            <div class="np__field">
              <label for="np-name">项目名称 <em>必填</em></label>
              <input id="np-name" class="input" name="name" maxlength="80" autocomplete="off" placeholder="例如：门店服务智能化诊断" />
            </div>
            <div class="np__row">
              <div class="np__field">
                <label for="np-client">客户 / 组织 <em>必填</em></label>
                <input id="np-client" class="input" name="client" maxlength="80" autocomplete="off" placeholder="个人项目可填 个人（自用）" />
              </div>
              <div class="np__field">
                <label for="np-industry">行业</label>
                <input id="np-industry" class="input" name="industry" maxlength="50" autocomplete="off" placeholder="例如：零售" />
              </div>
            </div>
          </section>
          <section class="np__section">
            <div class="np__label">交付设置</div>
            <div class="np__row">
              <div class="np__field">
                <label for="np-owner">负责人</label>
                <input id="np-owner" class="input" name="owner" maxlength="50" value="demo.fde" />
              </div>
              <div class="np__field">
                <label>启动日期</label>
                <div class="np__readonly">${esc(today)}</div>
              </div>
            </div>
          </section>
          <section class="np__section">
            <div class="np__label">项目标识</div>
            <div class="np__slug" id="np-slug-wrap">
              <span class="np__slug-prefix">data/engagements/</span>
              <input id="np-slug" class="input" name="slug" maxlength="61" autocomplete="off" placeholder="store-ai-diagnosis" />
            </div>
            <p class="np__hint" id="np-slug-hint">由项目名自动生成，决定目录名与项目 ID；创建后不建议改动。</p>
          </section>
        </div>
        <aside class="np__aside">
          <div class="np__preview">
            <div class="np__label">将自动生成</div>
            <ul class="np__list">
              <li>${icon('flow', 13)}<span>8 阶段 · 32 关卡骨架</span></li>
              <li>${icon('file', 13)}<span>evidence/ 证据索引与 files/</span></li>
              <li>${icon('file', 13)}<span>deliverables/ 交付物目录</span></li>
              <li>${icon('shield', 13)}<span>创建后立即校验并编译</span></li>
            </ul>
          </div>
          <div class="np__count">
            <span>项目总数</span>
            <strong>${total} → ${total + 1}</strong>
          </div>
          <p class="np__note">不复制演示数据。创建后先在 evidence/ 登记真实证据，关卡才会真正通过。</p>
        </aside>
      </div>
    </form>`,
    footer: `<span class="np__error" id="np-error"></span>
      <button class="btn btn--ghost" data-cancel-new>取消</button>
      <button class="btn btn--primary" id="np-submit">${icon('plus', 15)} 创建并校验</button>`,
  });

  const form = panel.querySelector('#new-project-form');
  const nameInput = panel.querySelector('#np-name');
  const clientInput = panel.querySelector('#np-client');
  const slugInput = panel.querySelector('#np-slug');
  const slugWrap = panel.querySelector('#np-slug-wrap');
  const slugHint = panel.querySelector('#np-slug-hint');
  const submit = panel.querySelector('#np-submit');
  const error = panel.querySelector('#np-error');

  const defaultHint = '由项目名自动生成，决定目录名与项目 ID；创建后不建议改动。';

  function checkSlug() {
    const value = slugInput.value.trim();
    if (!value) {
      slugWrap.classList.remove('is-invalid');
      slugHint.textContent = defaultHint;
      slugHint.classList.remove('is-invalid');
      return false;
    }
    if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(value)) {
      slugWrap.classList.add('is-invalid');
      slugHint.textContent = '只能用小写字母、数字和连字符，且以字母或数字开头。';
      slugHint.classList.add('is-invalid');
      return false;
    }
    if (taken.has(value)) {
      slugWrap.classList.add('is-invalid');
      slugHint.textContent = `data/engagements/${value} 已存在，请换一个标识。`;
      slugHint.classList.add('is-invalid');
      return false;
    }
    slugWrap.classList.remove('is-invalid');
    slugHint.textContent = `将创建 data/engagements/${value}/`;
    slugHint.classList.remove('is-invalid');
    return true;
  }

  nameInput.addEventListener('input', () => {
    if (!slugTouched) slugInput.value = slugify(nameInput.value);
    checkSlug();
  });
  slugInput.addEventListener('input', () => {
    slugTouched = true;
    checkSlug();
  });

  panel.querySelector('[data-cancel-new]').addEventListener('click', closeOverlay);
  submit.addEventListener('click', () => form.requestSubmit());

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    if (!nameInput.value.trim()) {
      error.textContent = '请填写项目名称';
      nameInput.focus();
      return;
    }
    if (!clientInput.value.trim()) {
      error.textContent = '请填写客户 / 组织';
      clientInput.focus();
      return;
    }
    if (!checkSlug()) {
      error.textContent = '请先修正项目标识';
      slugInput.focus();
      return;
    }

    const payload = Object.fromEntries(new FormData(form).entries());
    const controls = form.querySelectorAll('input, button');
    controls.forEach((node) => {
      node.disabled = true;
    });
    submit.textContent = '正在创建并编译…';

    try {
      const response = await fetch('/api/engagements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) throw new Error('新建项目需要在本地工作台服务下运行');
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || `创建失败：${response.status}`);

      workspace = await loadWorkspace(true);
      const created = (workspace.records ?? []).some((record) => record.engagement?.id === result.id);
      if (!created) {
        throw new Error(`目录已生成，但编译产物里没有 ${result.id}。请运行 npm run build:data 后重试，并检查 lint 是否报错。`);
      }
      setActiveId(result.id);
      closeOverlay();
      syncProjectChrome();
      rerender();
      toast('项目已创建，接下来登记第一条证据', 'success');
    } catch (exception) {
      error.textContent = exception.message;
      controls.forEach((node) => {
        node.disabled = false;
      });
      submit.innerHTML = `${icon('plus', 15)} 创建并校验`;
    }
  });

  nameInput.focus();
}

function openProfile() {
  const record = workspace ? selectRecord(workspace) : null;
  const meta = record?.engagement ?? {};
  const current = record ? currentStageOf(workspace, record) : null;
  const def = current ? packStage(workspace, current.id) : null;
  const ownerRaw = String(meta.owner ?? '').trim();
  const ownerName = ownerRaw === 'demo.fde' ? '演示负责人' : ownerRaw || '未设置负责人';
  const body = `
    <div class="profile-card">
      <div class="profile-card__avatar">${esc(ownerName.charAt(0))}</div>
      <div>
        <h3>${esc(ownerName)}</h3>
        <p>FDE Lead · ${esc(meta.name ?? '未选择项目')}</p>
      </div>
    </div>
    <div class="meta-grid">
      <div class="meta-item"><span>客户</span><strong>${esc(meta.client ?? '—')}</strong></div>
      <div class="meta-item"><span>当前阶段</span><strong>${def ? `${String(def.order).padStart(2, '0')} ${esc(def.name)}` : '—'}</strong></div>
      <div class="meta-item"><span>项目启动</span><strong>${esc(meta.started_at ?? '—')}</strong></div>
      <div class="meta-item"><span>方法包版本</span><strong>${esc(meta.method_pack?.version ?? '—')}</strong></div>
    </div>
    <div class="drawer-note">
      ${icon('shield', 16)}
      <p>驾驶舱为只读：改项目数据请编辑 data/engagements 下的 YAML，再运行 npm run lint 和 npm run build:data。</p>
    </div>
    <p class="source-muted" style="margin-top:10px">界面文件更新时间：${esc(new Date(document.lastModified).toLocaleString('zh-CN', { hour12: false }))}</p>
  `;
  openDrawer({ title: '项目信息', subtitle: 'FDE Delivery OS · 本地工作台', body });
}

function openPalette() {
  const items = [
    ...NAV.flatMap((group) =>
      group.items.map((item) => ({ label: item.name, hint: group.label, path: item.path, icon: item.icon }))
    ),
  ];
  const panel = openModal({
    title: '快速跳转',
    body: `
      <div class="palette">
        <div class="palette__search">${icon('search', 17)}<input id="palette-input" placeholder="输入模块名称，例如 知识库 / 方法库 / 事实源" autocomplete="off"/></div>
        <div class="palette__list" id="palette-list">
          ${items
            .map(
              (item) => `<button class="palette__item" data-path="${item.path}">
                <span class="palette__icon">${icon(item.icon, 16)}</span>
                <span>${esc(item.label)}</span>
                <small>${esc(item.hint)}</small>
                ${icon('arrowUpRight', 14)}
              </button>`
            )
            .join('')}
        </div>
      </div>`,
  });
  const input = panel.querySelector('#palette-input');
  const list = panel.querySelector('#palette-list');
  const renderList = (keyword) => {
    const filtered = items.filter((item) => `${item.label}${item.hint}`.toLowerCase().includes(keyword.toLowerCase()));
    list.innerHTML = filtered.length
      ? filtered
          .map(
            (item) => `<button class="palette__item" data-path="${item.path}">
              <span class="palette__icon">${icon(item.icon, 16)}</span>
              <span>${esc(item.label)}</span>
              <small>${esc(item.hint)}</small>
              ${icon('arrowUpRight', 14)}
            </button>`
          )
          .join('')
      : `<p class="palette__empty">没有匹配的模块</p>`;
    bind();
  };
  const bind = () => {
    list.querySelectorAll('[data-path]').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeOverlay();
        navigate(btn.dataset.path);
      });
    });
  };
  bind();
  input.addEventListener('input', () => renderList(input.value.trim()));
  setTimeout(() => input.focus(), 80);
}

function handleGlobalClick(event) {
  const actionEl = event.target.closest('[data-action]');
  if (!actionEl) return;
  const action = actionEl.dataset.action;
  if (action === 'search') {
    event.preventDefault();
    openPalette();
  }
  if (action === 'profile') openProfile();
  if (action === 'dismiss-onboard') dismissOnboard();
  if (action === 'reload-ui') window.location.reload();
  if (action === 'stage-link') navigate('/source');
  if (action === 'project-picker') openProjectPicker();
  if (action === 'project-home') navigate('/');
}

function boot() {
  const app = document.getElementById('app');
  app.innerHTML = shell();
  syncChrome();
  probeApi();
  start(document.getElementById('view'));
  subscribe(syncChrome);
  loadWorkspace()
    .then((data) => {
      workspace = data;
      syncProjectChrome();
    })
    .catch(() => {
      setText('project-name', '项目数据不可用');
      setText('project-sub', '请先运行 npm run build:data');
    });
  document.addEventListener('click', handleGlobalClick);
  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey && event.altKey && event.key.toLowerCase() === 'r') {
      event.preventDefault();
      window.location.reload();
    }
  });
  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openPalette();
    }
    if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
      event.preventDefault();
      openPalette();
    }
  });
  window.addEventListener('hashchange', () => closeOverlay());
  showOnboard();
  dismissBootSplash();
}

function dismissBootSplash() {
  window.__fdeReady = true;
  const boot = document.getElementById('boot');
  if (!boot) return;
  boot.classList.add('is-hiding');
  window.setTimeout(() => boot.remove(), 280);
}

const ONBOARD_KEY = 'fde-onboard-project';

function showOnboard() {
  let seen = false;
  try {
    seen = localStorage.getItem(ONBOARD_KEY) === '1';
  } catch {
    seen = true;
  }
  if (seen) return;
  const tip = document.getElementById('onboard-tip');
  if (tip) tip.hidden = false;
  document.querySelector('.project-switch')?.classList.add('is-hinting');
}

function dismissOnboard() {
  const tip = document.getElementById('onboard-tip');
  if (tip) tip.hidden = true;
  document.querySelector('.project-switch')?.classList.remove('is-hinting');
  try {
    localStorage.setItem(ONBOARD_KEY, '1');
  } catch {
    /* 存储不可用时每次都会提示 */
  }
}

boot();
