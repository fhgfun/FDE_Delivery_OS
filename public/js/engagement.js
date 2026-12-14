// 真实项目数据：读取 build:data 编译产物，维护当前选中的项目实例。
// 与 store.js（演示种子）完全隔离；驾驶舱与外壳只读这里的数据。

const ACTIVE_KEY = 'fde-active-engagement';

let cache = null;
let loading = null;

async function fetchJson(url) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${url} 返回 ${response.status}`);
  return response.json();
}

export function loadWorkspace(force = false) {
  if (cache && !force) return Promise.resolve(cache);
  if (loading && !force) return loading;
  loading = Promise.all([fetchJson('data/method-pack.json'), fetchJson('data/engagements.json')])
    .then(([pack, engagements]) => {
      cache = { pack, records: engagements.engagements ?? [] };
      return cache;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

export function getActiveId() {
  try {
    return localStorage.getItem(ACTIVE_KEY) || '';
  } catch {
    return '';
  }
}

export function setActiveId(id) {
  try {
    localStorage.setItem(ACTIVE_KEY, id);
  } catch {
    /* 存储不可用时仅本次会话生效 */
  }
}

// 选中记录：优先 localStorage 记住的项目，否则选启动日期最新的实例。
export function selectRecord(workspace) {
  const records = workspace?.records ?? [];
  if (records.length === 0) return null;
  const activeId = getActiveId();
  const chosen = records.find((record) => record.engagement?.id === activeId);
  if (chosen) return chosen;
  return records.reduce((latest, record) => {
    const a = String(record.engagement?.started_at ?? '');
    const b = String(latest.engagement?.started_at ?? '');
    return a > b ? record : latest;
  }, records[0]);
}

export function packStage(workspace, stageId) {
  return (workspace?.pack?.stages ?? []).find((stage) => stage.id === stageId) ?? null;
}

export function gateDef(workspace, gateId) {
  for (const stage of workspace?.pack?.stages ?? []) {
    const found = (stage.gates ?? []).find((gate) => gate.id === gateId);
    if (found) return found;
  }
  return null;
}

// 当前阶段：取实例标记的 current_stage，否则第一个进行中的阶段，再否则最后一个阶段。
export function currentStageOf(workspace, record) {
  const stages = record?.stages ?? [];
  if (stages.length === 0) return null;
  const marked = stages.find((stage) => stage.id === record.engagement?.current_stage);
  if (marked) return marked;
  return stages.find((stage) => stage.status === 'in-progress') ?? stages[stages.length - 1];
}

export function gateStats(record) {
  let passed = 0;
  let total = 0;
  (record?.stages ?? []).forEach((stage) => {
    (stage.gates ?? []).forEach((gate) => {
      total += 1;
      if (gate.status === 'passed' || gate.status === 'waived') passed += 1;
    });
  });
  return { passed, total, percent: total === 0 ? 0 : Math.round((passed / total) * 100) };
}

export function stageGateStats(stage) {
  const gates = stage?.gates ?? [];
  const passed = gates.filter((gate) => gate.status === 'passed' || gate.status === 'waived').length;
  return { passed, total: gates.length, percent: gates.length === 0 ? 0 : Math.round((passed / gates.length) * 100) };
}

export function metricOf(record, metricId) {
  return (record?.metric_values ?? []).find((item) => item.metric === metricId) ?? null;
}
