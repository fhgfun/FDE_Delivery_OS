// 事实源加载与确定性导入校验。
// 网站只读取 public/data/ 下由 scripts/build-data.mjs 生成的 JSON。
// 导入只做校验与 localStorage 预览，不会写入仓库。

const PREVIEW_KEY = 'fde-source-preview-v1';
const PACK_SCHEMA = 'fde.method-pack/v1';
const ENGAGEMENT_BUNDLE_SCHEMA = 'fde.engagement-bundle/v1';

let cache = null;
let loading = null;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim().length > 0;

function readPreview() {
  try {
    const raw = localStorage.getItem(PREVIEW_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function hasPreview() {
  return Boolean(readPreview());
}

export function setPreview(source) {
  localStorage.setItem(PREVIEW_KEY, JSON.stringify(source));
  cache = { ...source, preview: true };
}

export function clearPreview() {
  localStorage.removeItem(PREVIEW_KEY);
  cache = null;
}

async function fetchJson(url) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${url} 返回 ${response.status}`);
  return response.json();
}

export async function loadSource(force = false) {
  if (cache && !force) return cache;
  if (loading) return loading;

  const preview = readPreview();
  if (preview) {
    cache = { ...preview, preview: true };
    return cache;
  }

  loading = Promise.all([fetchJson('data/method-pack.json'), fetchJson('data/engagements.json')])
    .then(([pack, engagements]) => {
      cache = { pack, engagements, preview: false };
      return cache;
    })
    .finally(() => {
      loading = null;
    });

  return loading;
}

function validatePack(doc) {
  const errors = [];
  if (!isObject(doc.pack)) errors.push('缺少 pack 对象');
  else if (!isText(doc.pack.version)) errors.push('缺少 pack.version');

  if (!Array.isArray(doc.stages) || doc.stages.length === 0) {
    errors.push('stages 不能为空');
  }
  const stageIds = new Set();
  const gateIds = new Set();
  (Array.isArray(doc.stages) ? doc.stages : []).forEach((stage, stageIndex) => {
    const label = stage?.id ?? `stages[${stageIndex}]`;
    if (!isObject(stage)) {
      errors.push(`${label} 不是对象`);
      return;
    }
    if (!isText(stage.id)) errors.push(`stages[${stageIndex}] 缺少 id`);
    else if (stageIds.has(stage.id)) errors.push(`阶段 ID 重复：${stage.id}`);
    else stageIds.add(stage.id);
    if (!isText(stage.name)) errors.push(`${label} 缺少 name`);
    if (!Array.isArray(stage.gates) || stage.gates.length === 0) {
      errors.push(`${label} 缺少 gates`);
      return;
    }
    stage.gates.forEach((gate, gateIndex) => {
      const gateLabel = gate?.id ?? `${label}.gates[${gateIndex}]`;
      if (!isObject(gate)) {
        errors.push(`${gateLabel} 不是对象`);
        return;
      }
      if (!isText(gate.id)) errors.push(`${gateLabel} 缺少 id`);
      else if (gateIds.has(gate.id)) errors.push(`关卡 ID 重复：${gate.id}`);
      else gateIds.add(gate.id);
      if (!isText(gate.rule)) errors.push(`${gateLabel} 缺少可执行 rule`);
      if (!Array.isArray(gate.required_evidence) || gate.required_evidence.length === 0) {
        errors.push(`${gateLabel} 缺少 required_evidence`);
      }
    });
  });

  ['methods', 'metrics', 'evidence_types', 'artifact_types'].forEach((key) => {
    if (!Array.isArray(doc[key])) errors.push(`${key} 必须是数组`);
  });

  const gates = (Array.isArray(doc.stages) ? doc.stages : []).reduce(
    (total, stage) => total + (Array.isArray(stage?.gates) ? stage.gates.length : 0),
    0
  );

  return {
    ok: errors.length === 0,
    kind: 'pack',
    errors,
    summary: {
      version: doc.pack?.version ?? '—',
      stages: Array.isArray(doc.stages) ? doc.stages.length : 0,
      gates,
      methods: Array.isArray(doc.methods) ? doc.methods.length : 0,
      metrics: Array.isArray(doc.metrics) ? doc.metrics.length : 0,
    },
  };
}

function validateEngagements(doc) {
  const errors = [];
  if (!Array.isArray(doc.engagements) || doc.engagements.length === 0) {
    errors.push('engagements 不能为空');
  }
  const ids = new Set();
  let claims = 0;
  let evidence = 0;
  let passedGates = 0;

  (Array.isArray(doc.engagements) ? doc.engagements : []).forEach((record, index) => {
    const label = record?.engagement?.id ?? `engagements[${index}]`;
    if (!isObject(record) || !isObject(record.engagement)) {
      errors.push(`${label} 缺少 engagement 元数据`);
      return;
    }
    if (!isText(record.engagement.id)) errors.push(`engagements[${index}] 缺少 id`);
    else if (ids.has(record.engagement.id)) errors.push(`项目实例 ID 重复：${record.engagement.id}`);
    else ids.add(record.engagement.id);
    if (!isText(record.engagement.name)) errors.push(`${label} 缺少 name`);

    if (!Array.isArray(record.stages)) errors.push(`${label} 缺少 stages`);
    else {
      record.stages.forEach((stage) => {
        (Array.isArray(stage?.gates) ? stage.gates : []).forEach((gate) => {
          if (gate?.status === 'passed' || gate?.status === 'waived') passedGates += 1;
        });
      });
    }
    if (!Array.isArray(record.evidence)) errors.push(`${label} 缺少 evidence`);
    else evidence += record.evidence.length;

    if (!Array.isArray(record.claims)) errors.push(`${label} 缺少 claims`);
    else {
      claims += record.claims.length;
      record.claims.forEach((claim, claimIndex) => {
        const claimLabel = claim?.id ?? `${label}.claims[${claimIndex}]`;
        if (!isObject(claim)) {
          errors.push(`${claimLabel} 不是对象`);
          return;
        }
        if (!isText(claim.id)) errors.push(`${claimLabel} 缺少 id`);
        if (!isText(claim.statement)) errors.push(`${claimLabel} 缺少 statement`);
        if (!isObject(claim.source)) errors.push(`${claimLabel} 缺少 source`);
        else {
          if (!Array.isArray(claim.source.evidence) || claim.source.evidence.length === 0) {
            errors.push(`${claimLabel} 缺少来源证据`);
          }
          if (!isText(claim.source.quote)) errors.push(`${claimLabel} 缺少原文引用`);
        }
      });
    }
  });

  return {
    ok: errors.length === 0,
    kind: 'engagements',
    errors,
    summary: {
      engagements: Array.isArray(doc.engagements) ? doc.engagements.length : 0,
      claims,
      evidence,
      passedGates,
    },
  };
}

export function validateImport(doc) {
  if (!isObject(doc)) {
    return { ok: false, kind: null, errors: ['文件内容不是 JSON 对象'], summary: null };
  }
  if (doc.schema_version === PACK_SCHEMA) return validatePack(doc);
  if (doc.schema_version === ENGAGEMENT_BUNDLE_SCHEMA) return validateEngagements(doc);
  return {
    ok: false,
    kind: null,
    errors: [`无法识别的文件类型，需要 ${PACK_SCHEMA} 或 ${ENGAGEMENT_BUNDLE_SCHEMA}`],
    summary: null,
  };
}

export function mergeImport(kind, doc, current) {
  const base = current ? { pack: current.pack, engagements: current.engagements } : { pack: null, engagements: null };
  if (kind === 'pack') return { ...base, pack: doc };
  if (kind === 'engagements') return { ...base, engagements: doc };
  return base;
}
