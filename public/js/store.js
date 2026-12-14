import { seed } from './seed.js';

const KEY = 'fde-delivery-os-v1';
const listeners = new Set();

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return clone(seed);
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== seed.version) return clone(seed);
    return parsed;
  } catch {
    return clone(seed);
  }
}

let state = load();

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage may be unavailable */
  }
}

export function getState() {
  return state;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function commit(mutator) {
  mutator(state);
  persist();
  listeners.forEach((fn) => fn(state));
}

export function resetDemo() {
  state = clone(seed);
  persist();
  listeners.forEach((fn) => fn(state));
}

export function currentStage() {
  return getStage(state.project.stage);
}

export function getStage(id) {
  return state.stages.find((stage) => stage.id === Number(id));
}

export function overallProgress() {
  const total = state.stages.reduce((sum, stage) => sum + stage.progress, 0);
  return Math.round(total / state.stages.length);
}

export function deliverableStats() {
  const done = state.deliverables.filter((d) => d.status === 'done').length;
  const doing = state.deliverables.filter((d) => d.status === 'doing').length;
  return { total: state.deliverables.length, done, doing, todo: state.deliverables.length - done - doing };
}

export function getScenario(id) {
  return state.scenarios.find((s) => s.id === id);
}

export function mvpScenario() {
  return getScenario(state.project.mvpScenarioId) || state.scenarios[0];
}

const CONDITION_SCORE = { 满足: 5, 部分: 3, 缺失: 1 };

export function scenarioValue(s) {
  const { labor, efficiency, accuracy, value } = s.indicators;
  return (labor + efficiency + accuracy + value) / 4;
}

export function scenarioFeasibility(s) {
  const values = Object.values(s.conditions).map((v) => CONDITION_SCORE[v] || 1);
  const conditionAvg = values.reduce((a, b) => a + b, 0) / values.length;
  const difficultyScore = 6 - s.indicators.difficulty;
  return conditionAvg * 0.7 + difficultyScore * 0.3;
}

export function scenarioPriority(s) {
  return scenarioValue(s) * 0.65 + scenarioFeasibility(s) * 0.35;
}

export function roiOf(s) {
  if (!s.roi.investment) return 0;
  return ((s.roi.benefit - s.roi.investment) / s.roi.investment) * 100;
}

export function advanceStage() {
  const stage = currentStage();
  if (stage.status === 'done') return { ok: false, message: '当前阶段已完成。' };
  if (stage.gate.some((item) => !item.done)) {
    return { ok: false, message: '仍有未满足的关卡条件，请先完成检查。' };
  }
  const nextId = stage.id + 1;
  const next = getStage(nextId);
  commit((s) => {
    const current = s.stages.find((item) => item.id === stage.id);
    current.status = 'done';
    current.progress = 100;
    current.completedAt = new Date().toISOString().slice(0, 10);
    if (next) {
      const nextStage = s.stages.find((item) => item.id === nextId);
      nextStage.status = 'active';
      s.project.stage = nextId;
    }
    s.activities.unshift({
      time: '刚刚',
      actor: s.project.owner,
      text: next ? `关卡 ${String(stage.id).padStart(2, '0')} 通过，项目进入阶段${nextId}` : `阶段 ${stage.id} 完成`,
      kind: 'gate',
    });
  });
  return { ok: true, next: next || null };
}

export function toggleGate(stageId, index) {
  commit((s) => {
    const stage = s.stages.find((item) => item.id === Number(stageId));
    if (!stage) return;
    stage.gate[index].done = !stage.gate[index].done;
  });
}

export function toggleWorkstreamTask(workstreamKey, index) {
  commit((s) => {
    const ws = s.workstreams.find((item) => item.key === workstreamKey);
    if (!ws) return;
    const task = ws.tasks[index];
    task.done = !task.done;
    task.state = task.done ? '已完成' : '待开始';
    ws.progress = Math.min(100, Math.max(0, ws.progress + (task.done ? 6 : -6)));
  });
}

export function addPainPoint(painPoint) {
  commit((s) => {
    s.painPoints.unshift({
      ...painPoint,
      id: `pp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      source: painPoint.source || '手工',
    });
  });
}

export function removePainPoint(id) {
  commit((s) => {
    s.painPoints = s.painPoints.filter((p) => p.id !== id);
  });
}

export function addInterview(interview) {
  commit((s) => {
    s.interviews.unshift({
      ...interview,
      id: `iv-${Date.now()}`,
      date: new Date().toISOString().slice(0, 10),
    });
  });
}

export function setMvpScenario(id) {
  commit((s) => {
    s.project.mvpScenarioId = id;
    s.scenarios.forEach((sc) => {
      if (sc.status === 'mvp') sc.status = 'candidate';
    });
    const chosen = s.scenarios.find((sc) => sc.id === id);
    if (chosen) chosen.status = 'mvp';
    s.activities.unshift({
      time: '刚刚',
      actor: s.project.owner,
      text: `将「${chosen ? chosen.name : '场景'}」设为首个 MVP`,
      kind: 'scenario',
    });
  });
}

export function addActivity(text, actor = state.project.owner, kind = 'update') {
  commit((s) => {
    s.activities.unshift({ time: '刚刚', actor, text, kind });
    s.activities = s.activities.slice(0, 20);
  });
}

export function updateScenario(id, mutator) {
  commit((s) => {
    const scenario = s.scenarios.find((sc) => sc.id === id);
    if (scenario) mutator(scenario);
  });
}

export function advanceDataSource(id) {
  commit((s) => {
    const source = s.dataSources.find((ds) => ds.id === id);
    if (!source) return;
    const nextIndex = source.steps.findIndex((step) => !step);
    if (nextIndex === -1) return;
    source.steps[nextIndex] = true;
    const done = source.steps.filter(Boolean).length;
    source.status = done === 6 ? 'ready' : source.status === 'pending' && done > 0 ? 'cleaning' : source.status;
    if (source.status === 'pending' && done > 0) source.status = 'cleaning';
    if (done === 6) source.status = 'ready';
  });
}

export function resetDataSource(id) {
  commit((s) => {
    const source = s.dataSources.find((ds) => ds.id === id);
    if (!source) return;
    source.steps = source.steps.map(() => false);
    source.status = 'pending';
  });
}

export function updateKnowledgeCheck(index) {
  commit((s) => {
    const check = s.knowledge.checks[index];
    if (!check) return;
    check.status = check.status === 'pass' ? 'warn' : 'pass';
  });
}

export function setDeployment(value) {
  commit((s) => {
    s.architecture.deployment = value;
  });
}

export function setPattern(value) {
  commit((s) => {
    s.architecture.pattern = value;
  });
}

export function toggleLaunchCheck(index) {
  commit((s) => {
    s.validation.launch.checklist[index].done = !s.validation.launch.checklist[index].done;
  });
}

export function toggleMonitoring(index) {
  commit((s) => {
    s.validation.launch.monitoring[index].on = !s.validation.launch.monitoring[index].on;
  });
}

export function setGray(value) {
  commit((s) => {
    s.validation.launch.gray = Number(value);
  });
}

export function updateDeliverableStatus(id, status) {
  commit((s) => {
    const item = s.deliverables.find((d) => d.id === id);
    if (item) item.status = status;
  });
}

export function addResearchCheck(index) {
  commit((s) => {
    const check = s.research.checks[index];
    if (check) check.done = !check.done;
  });
}

export function markTodayFocus(index) {
  commit((s) => {
    const item = s.todayFocus[index];
    if (item) item.done = !item.done;
  });
}
