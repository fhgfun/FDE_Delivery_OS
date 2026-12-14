// 知识库数据加载：索引来自 public/data/knowledge.json，全文按需加载。
const indexCache = new Map();
const noteCache = new Map();

async function fetchJson(url) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${url} 返回 ${response.status}`);
  return response.json();
}

export async function loadKnowledge() {
  if (indexCache.has('index')) return indexCache.get('index');
  const data = await fetchJson('data/knowledge.json');
  indexCache.set('index', data);
  return data;
}

export async function loadKnowledgeNote(id) {
  if (noteCache.has(id)) return noteCache.get(id);
  const data = await fetchJson(`data/knowledge/${encodeURIComponent(id)}.json`);
  noteCache.set(id, data);
  return data;
}

// 语义检索：由本地工作台（server.js）算查询向量并做余弦相似度排序。
// 静态部署时接口不存在，调用方需回退到关键词过滤。
export async function semanticSearch(query, k = 8) {
  const response = await fetch(`/api/semantic-search?q=${encodeURIComponent(query)}&k=${k}`, { cache: 'no-store' });
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    throw new Error('当前为静态页面，语义检索需要本地工作台');
  }
  const payload = await response.json();
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error || `语义检索失败：${response.status}`);
  }
  return payload;
}
