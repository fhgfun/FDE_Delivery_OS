import { icon, esc, badge, toast } from '../ui.js';
import { rerender } from '../router.js';
import { loadKnowledge, loadKnowledgeNote, semanticSearch } from '../knowledge.js';

let state = { status: 'idle', data: null, error: null };
let selectedId = null;
let detail = null;
let detailStatus = 'idle';
let detailError = null;
let scrollToDetail = false;
let searchQuery = '';
let semantic = { status: 'idle', query: '', hits: [], error: null, model: null };

function openNote(id) {
  selectedId = id;
  detail = null;
  detailStatus = 'loading';
  detailError = null;
  scrollToDetail = true;
  rerender();
  loadKnowledgeNote(id)
    .then((data) => {
      detail = data;
      detailStatus = 'ready';
      rerender();
    })
    .catch((error) => {
      detailError = error.message;
      detailStatus = 'error';
      rerender();
    });
}

function startLoad() {
  if (state.status === 'loading') return;
  state = { ...state, status: 'loading', error: null };
  loadKnowledge()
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
  return `<div class="card section" style="margin-top:0"><div class="card__body"><p>正在加载知识库…</p></div></div>`;
}

function errorCard() {
  return `<div class="card section" style="margin-top:0"><div class="card__body">
    <p class="source-error">知识库加载失败：${esc(state.error)}</p>
    <p class="source-muted">先运行 <code>npm run knowledge</code> 生成知识库，再刷新页面。</p>
    <button class="btn btn--ghost btn--sm" data-knowledge-retry>${icon('refresh', 14)} 重试</button>
  </div></div>`;
}

function hero(data) {
  const meta = data._meta ?? {};
  const notes = data.notes ?? [];
  const images = notes.reduce((total, note) => total + (note.images ?? 0), 0);
  return `<div class="card section" style="margin-top:0">
    <div class="card__head">
      <div>
        <div class="eyebrow" style="margin-bottom:4px"><span class="eyebrow__line"></span> 背景知识层</div>
        <h1 style="margin:0;font-size:22px">知识库 · 读书笔记</h1>
        <div class="card__sub">来自个人笔记的结构化索引；原始材料在 intake/，不入库。</div>
      </div>
      <div style="margin-left:auto;flex:none">${badge(`${notes.length} 篇`, 'green')}</div>
    </div>
    <div class="card__body">
      <div class="source-kv">
        <div class="source-kv__item"><span>总字数</span><strong>${((meta.total_chars ?? 0) / 10000).toFixed(1)} 万字</strong></div>
        <div class="source-kv__item"><span>图片引用</span><strong>${images}</strong></div>
        <div class="source-kv__item"><span>主题词</span><strong>${notes.reduce((total, note) => total + (note.topics?.length ?? 0), 0)}</strong></div>
        <div class="source-kv__item"><span>编译时间</span><strong>${esc(new Date(meta.generated_at ?? Date.now()).toLocaleString('zh-CN', { hour12: false }))}</strong></div>
      </div>
      <div class="source-import__row" style="margin-top:14px">
        <input id="knowledge-search" class="input" type="search" value="${esc(searchQuery)}" placeholder="问一句话，或搜索标题、主题、摘要…" style="flex:1;min-width:220px" />
      </div>
      <div class="source-import__row" style="margin-top:6px">
        <span class="source-muted" id="knowledge-search-hint">输入 2 个字以上会自动做语义检索；结果可点击查看全文。</span>
      </div>
      <div id="knowledge-semantic" class="knowledge-semantic" hidden></div>
      <div class="source-import__row" style="margin-top:10px">
        <input id="knowledge-upload" class="input" type="file" accept=".html,.htm,.md,.txt" multiple />
        <button class="btn btn--primary btn--sm" data-knowledge-upload>${icon('plus', 14)} 上传并入库</button>
        <span class="source-muted">本地工作台会写入 intake/ 并自动重建</span>
      </div>
      <div class="source-import__row" style="margin-top:8px">
        <input id="knowledge-url" class="input" type="url" inputmode="url" placeholder="粘贴网页链接，例如 https://example.com/article" style="flex:1;min-width:260px" />
        <button class="btn btn--ghost btn--sm" data-knowledge-url>${icon('link', 14)} 从链接导入</button>
        <span class="source-muted">仅本地工作台可用；支持网页 / Markdown / 纯文本，最大 5MB</span>
      </div>
    </div>
  </div>`;
}

function noteCard(note) {
  const search = [note.title, note.category, note.excerpt, ...(note.topics ?? [])].join(' ').toLowerCase();
  const topics = note.topics ?? [];
  return `<button class="knowledge-card" data-knowledge-card="${esc(note.id)}" data-search="${esc(search)}">
    <div class="knowledge-card__title">${esc(note.title)}</div>
    <div class="source-meta">
      ${badge(`${((note.chars ?? 0) / 10000).toFixed(1)} 万字`, 'neutral')}
      ${badge(`${note.images ?? 0} 图`, 'neutral')}
      ${badge(`${topics.length} 主题`, 'neutral')}
    </div>
    <div class="knowledge-card__excerpt">${esc(note.excerpt ?? '')}</div>
    <div class="knowledge-topics">
      ${topics.slice(0, 6).map((topic) => badge(topic, 'neutral', 'badge--mono')).join('')}
      ${topics.length > 6 ? badge(`+${topics.length - 6}`, 'neutral') : ''}
    </div>
  </button>`;
}

function semanticHtml() {
  if (semantic.status === 'idle') return '';
  if (semantic.status === 'loading') {
    return `<div class="knowledge-semantic__head">${icon('search', 14)} 正在语义检索「${esc(semantic.query)}」…</div>`;
  }
  if (semantic.status === 'error') {
    return `<div class="knowledge-semantic__head">${icon('alert', 14)} 语义检索不可用：${esc(semantic.error)}。已回退到关键词过滤。</div>`;
  }
  const hits = semantic.hits ?? [];
  if (hits.length === 0) {
    return `<div class="knowledge-semantic__head">没有找到「${esc(semantic.query)}」相关的段落。</div>`;
  }
  return `<div class="knowledge-semantic__head">
      ${icon('search', 14)} 语义检索「${esc(semantic.query)}」· ${hits.length} 段相关原文
      <span class="source-muted" style="margin-left:auto;font-size:11px">模型 ${esc((semantic.model ?? '').split('/').pop() || '本地向量')}</span>
    </div>
    <div class="knowledge-hits">
      ${hits
        .map((hit) => {
          const score = Math.round((hit.score ?? 0) * 100);
          return `<button class="knowledge-hit" data-hit-note="${esc(hit.note)}">
            <div class="knowledge-hit__head">
              <span class="knowledge-hit__title">${esc(hit.title)}</span>
              <span class="knowledge-score">${score}</span>
            </div>
            <div class="knowledge-hit__text">${esc((hit.text ?? '').replace(/\s+/g, ' ').slice(0, 220))}</div>
          </button>`;
        })
        .join('')}
    </div>`;
}

function listCard(data) {
  const notes = data.notes ?? [];
  return `<div class="card section">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('book', 16)} 笔记索引</div>
        <div class="card__sub">点击任意一篇查看全文；搜索会即时过滤。</div>
      </div>
      <div style="margin-left:auto;flex:none" id="knowledge-count">${badge(`${notes.length} 篇`, 'neutral')}</div>
    </div>
    <div class="card__body">
      ${
        notes.length === 0
          ? '<p class="source-muted">还没有笔记。把 Evernote 导出的 HTML 放进 intake/，再运行 npm run knowledge。</p>'
          : `<div class="knowledge-grid">${notes.map(noteCard).join('')}</div>`
      }
    </div>
  </div>`;
}

function detailCard(note) {
  return `<div class="card section knowledge-detail" id="knowledge-detail">
    <div class="card__head">
      <div>
        <div class="card__title">${icon('file', 16)} ${esc(note.title)}</div>
        <div class="card__sub">${esc(note.source)} · ${note.chars} 字 · ${note.images} 张图${
          note.source_url
            ? ` · <a class="knowledge-source-link" href="${esc(note.source_url)}" target="_blank" rel="noopener noreferrer">${icon('external', 12)} 打开原文</a>`
            : ''
        }</div>
      </div>
      <button class="text-btn" data-knowledge-back>${icon('x', 14)} 关闭</button>
    </div>
    <div class="card__body">
      <div class="knowledge-topics" style="margin-bottom:10px">
        ${(note.topics ?? []).map((topic) => badge(topic, 'neutral', 'badge--mono')).join('')}
      </div>
      ${
        detailStatus === 'loading'
          ? '<p class="source-muted">正在加载全文…</p>'
          : detailStatus === 'error'
            ? `<p class="source-error">全文加载失败：${esc(detailError)}</p>`
            : `<div class="knowledge-text">${esc(detail?.text ?? '')}</div>`
      }
    </div>
  </div>`;
}

export default {
  title: '知识库',
  render() {
    if (state.status === 'idle') {
      startLoad();
      return loadingCard();
    }
    if (state.status === 'loading') return loadingCard();
    if (state.status === 'error') return errorCard();

    const data = state.data;
    const note = (data.notes ?? []).find((item) => item.id === selectedId);
    return `${hero(data)}${listCard(data)}${note ? detailCard(note) : ''}`;
  },
  mount(root) {
    root.querySelector('[data-knowledge-retry]')?.addEventListener('click', () => {
      state = { status: 'idle', data: null, error: null };
      rerender();
    });

    const filterCards = (rawQuery) => {
      const query = rawQuery.trim().toLowerCase();
      let visible = 0;
      root.querySelectorAll('[data-knowledge-card]').forEach((card) => {
        const match = !query || card.dataset.search.includes(query);
        card.hidden = !match;
        if (match) visible += 1;
      });
      const counter = root.querySelector('#knowledge-count');
      if (counter) counter.innerHTML = badge(`${visible} 篇`, 'neutral');
      return visible;
    };

    const semanticBox = root.querySelector('#knowledge-semantic');
    const paintSemantic = () => {
      if (!semanticBox) return;
      semanticBox.hidden = semantic.status === 'idle';
      semanticBox.innerHTML = semanticHtml();
      semanticBox.querySelectorAll('[data-hit-note]').forEach((button) => {
        button.addEventListener('click', () => openNote(button.dataset.hitNote));
      });
    };

    let timer = null;
    const runSemantic = (query) => {
      if (query.length < 2) {
        semantic = { status: 'idle', query: '', hits: [], error: null, model: semantic.model };
        paintSemantic();
        return;
      }
      semantic = { status: 'loading', query, hits: [], error: null, model: semantic.model };
      paintSemantic();
      semanticSearch(query, 8)
        .then((payload) => {
          if (semantic.query !== query) return;
          semantic = { status: 'ready', query, hits: payload.hits ?? [], error: null, model: payload.model ?? null };
          paintSemantic();
        })
        .catch((error) => {
          if (semantic.query !== query) return;
          semantic = { status: 'error', query, hits: [], error: error.message, model: semantic.model };
          paintSemantic();
        });
    };

    const search = root.querySelector('#knowledge-search');
    if (search) {
      search.value = searchQuery;
      search.addEventListener('input', () => {
        searchQuery = search.value;
        filterCards(searchQuery);
        clearTimeout(timer);
        timer = setTimeout(() => runSemantic(searchQuery.trim()), 350);
      });
      search.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          clearTimeout(timer);
          runSemantic(searchQuery.trim());
        }
      });
    }

    filterCards(searchQuery);
    paintSemantic();

    root.querySelectorAll('[data-knowledge-card]').forEach((button) => {
      button.addEventListener('click', () => {
        openNote(button.dataset.knowledgeCard);
      });
    });

    const uploadInput = root.querySelector('#knowledge-upload');
    const uploadButton = root.querySelector('[data-knowledge-upload]');
    if (uploadInput && uploadButton) {
      uploadButton.addEventListener('click', async () => {
        const files = Array.from(uploadInput.files ?? []);
        if (files.length === 0) {
          toast('请先选择文件', 'warning');
          return;
        }
        uploadButton.disabled = true;
        uploadButton.textContent = '上传中…';
        try {
          for (const file of files) {
            const response = await fetch('/api/ingest', {
              method: 'POST',
              headers: { 'x-file-name': encodeURIComponent(file.name) },
              body: file,
            });
            const contentType = response.headers.get('content-type') ?? '';
            if (!contentType.includes('application/json')) {
              throw new Error('当前不是本地工作台，无法上传');
            }
            const payload = await response.json();
            if (!response.ok || !payload.ok) {
              throw new Error(payload.error || `上传失败：${response.status}`);
            }
          }
          toast(`已入库 ${files.length} 个文件，知识库已重建`, 'success');
          setTimeout(() => window.location.reload(), 800);
        } catch (error) {
          toast(error.message, 'error');
          uploadButton.disabled = false;
          uploadButton.textContent = '上传并入库';
        }
      });
    }

    const urlInput = root.querySelector('#knowledge-url');
    const urlButton = root.querySelector('[data-knowledge-url]');
    if (urlInput && urlButton) {
      const resetUrlButton = () => {
        urlButton.disabled = false;
        urlButton.innerHTML = `${icon('link', 14)} 从链接导入`;
      };
      urlButton.addEventListener('click', async () => {
        const value = urlInput.value.trim();
        if (!value) {
          toast('请先填写要导入的链接', 'warning');
          return;
        }
        urlButton.disabled = true;
        urlButton.textContent = '抓取中…';
        try {
          const response = await fetch('/api/ingest-url', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ url: value }),
          });
          const contentType = response.headers.get('content-type') ?? '';
          if (!contentType.includes('application/json')) {
            throw new Error('当前不是本地工作台，无法从链接导入');
          }
          const payload = await response.json();
          if (!response.ok || !payload.ok) {
            throw new Error(payload.error || `导入失败：${response.status}`);
          }
          toast(`已导入「${payload.title || '网页'}」，知识库已重建`, 'success');
          setTimeout(() => window.location.reload(), 800);
        } catch (error) {
          toast(error.message, 'error');
          resetUrlButton();
        }
      });
    }

    root.querySelector('[data-knowledge-back]')?.addEventListener('click', () => {
      selectedId = null;
      detail = null;
      detailStatus = 'idle';
      rerender();
    });

    if (scrollToDetail) {
      scrollToDetail = false;
      root.querySelector('#knowledge-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  },
};
