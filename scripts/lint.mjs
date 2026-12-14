#!/usr/bin/env node
// 方法包与项目实例校验
//   LINT-01 方法包引用完整性与结构
//   LINT-02 关卡虚过（已通过的关卡缺少证据、产出或指标）
//   LINT-03 结论无出处（claim 与指标值缺少来源、引文无法核对）
//   LINT-06 用例准入（是否提前判定 Agent 形态与开工条件）
//   LINT-07 验收契约（ARD、书面签认、目标值锁定）
//   LINT-08 评测完整性（冻结题库、运行指纹、逐题结果可复算）
//   LINT-09 验收一致性（验收目标与最新评测指标一致）
//   LINT-10 发布回归（当前版本上线前回归且无 P0 失败）
//
// 用法：
//   node scripts/lint.mjs                          # 只校验方法包
//   node scripts/lint.mjs --all                    # 方法包 + data/engagements/* 全部实例
//   node scripts/lint.mjs --engagement <path> [--evidence <path>]
//   node scripts/lint.mjs --file <pack> --expect-fail

import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import YAML from 'yaml';
import { loadEvals, latestRun, percentile } from './evals.mjs';

const SCHEMA_VERSION = 'fde.method-pack/v1';
const ENGAGEMENT_SCHEMA = 'fde.engagement/v1';
const EVIDENCE_SCHEMA = 'fde.evidence-index/v1';
const PACK_STATUS = new Set(['draft', 'review', 'published', 'deprecated']);
const EXECUTION_MODES = new Set(['sequential', 'parallel', 'hybrid']);
const DEPENDENCY_TYPES = new Set(['finish-to-start', 'start-to-start', 'finish-to-finish']);
const ENGAGEMENT_STATUS = new Set(['planning', 'active', 'paused', 'closed']);
const STAGE_STATUS = new Set(['not-started', 'in-progress', 'passed']);
const GATE_STATUS = new Set(['pending', 'passed', 'waived', 'failed']);
const CLAIM_TYPES = new Set(['pain', 'metric', 'roi', 'risk', 'decision', 'assumption']);
const ADMISSION_VERDICTS = new Set(['advance', 'delay', 'reject', 'not_assessed']);
const SOLUTION_ROUTES = new Set(['agent', 'workflow', 'code', 'single_prompt', 'existing_product', 'human_process', 'undecided']);
const GAP_STATUS = new Set(['open', 'in-progress', 'closed']);
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const RULE_REF = /\b(metric|artifact|evidence)\.([A-Za-z0-9_]+)/g;
const EXECUTABLE_HINTS = ['>=', '<=', '==', '!=', '>', '<', 'exists(', 'AND', 'OR', 'NOT'];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim().length > 0;
const isTextArray = (value) => Array.isArray(value) && value.every(isText);
const hasValue = (value) => {
  if (Array.isArray(value)) return value.length > 0;
  return value !== undefined && value !== null && String(value).trim() !== '';
};
const normalizeText = (value) => String(value).replace(/\s+/g, '');
const daysSince = (dateText) => {
  if (!isText(dateText)) return null;
  const time = Date.parse(`${dateText}T00:00:00Z`);
  if (Number.isNaN(time)) return null;
  return Math.floor((Date.now() - time) / 86400000);
};

// 受限公式解析：数字、metric.* 引用、+ - * / 与括号。
function collectFormulaRefs(node, out = []) {
  if (!node) return out;
  if (node.type === 'ref') out.push(node.id);
  if (node.type === 'neg') collectFormulaRefs(node.value, out);
  if (node.type === 'bin') {
    collectFormulaRefs(node.left, out);
    collectFormulaRefs(node.right, out);
  }
  return out;
}

function parseFormula(formula) {
  const text = String(formula ?? '');
  let pos = 0;
  const skip = () => {
    while (pos < text.length && /\s/.test(text[pos])) pos += 1;
  };
  const peek = () => {
    skip();
    return text[pos];
  };
  const readNumber = () => {
    skip();
    const match = /^\d+(?:\.\d+)?/.exec(text.slice(pos));
    if (!match) return null;
    pos += match[0].length;
    return Number(match[0]);
  };
  const readIdentifier = () => {
    skip();
    const match = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(text.slice(pos));
    if (!match) return null;
    pos += match[0].length;
    return match[0];
  };
  const parseFactor = () => {
    const ch = peek();
    if (ch === '(') {
      pos += 1;
      const node = parseExpr();
      if (peek() !== ')') throw new Error('括号不匹配');
      pos += 1;
      return node;
    }
    if (ch === '-') {
      pos += 1;
      return { type: 'neg', value: parseFactor() };
    }
    const number = readNumber();
    if (number !== null) return { type: 'num', value: number };
    const identifier = readIdentifier();
    if (identifier) return { type: 'ref', id: identifier };
    throw new Error(`无法解析表达式：${text}`);
  };
  const parseTerm = () => {
    let node = parseFactor();
    for (;;) {
      const ch = peek();
      if (ch !== '*' && ch !== '/') break;
      pos += 1;
      node = { type: 'bin', op: ch, left: node, right: parseFactor() };
    }
    return node;
  };
  const parseExpr = () => {
    let node = parseTerm();
    for (;;) {
      const ch = peek();
      if (ch !== '+' && ch !== '-') break;
      pos += 1;
      node = { type: 'bin', op: ch, left: node, right: parseTerm() };
    }
    return node;
  };

  const ast = parseExpr();
  skip();
  if (pos < text.length) throw new Error(`表达式包含无法解析的内容：${text.slice(pos)}`);

  const evaluate = (resolve) => {
    const walk = (node) => {
      if (node.type === 'num') return node.value;
      if (node.type === 'neg') return -walk(node.value);
      if (node.type === 'ref') return resolve(node.id);
      if (node.type === 'bin') {
        const left = walk(node.left);
        const right = walk(node.right);
        if (node.op === '+') return left + right;
        if (node.op === '-') return left - right;
        if (node.op === '*') return left * right;
        if (node.op === '/') {
          if (right === 0) throw new Error('除数为 0');
          return left / right;
        }
      }
      throw new Error('未知表达式节点');
    };
    return walk(ast);
  };

  return { evaluate, refs: [...new Set(collectFormulaRefs(ast))] };
}

/* ------------------------------------------------------------------ */
/* LINT-01：方法包                                                      */
/* ------------------------------------------------------------------ */

export function lintPack(doc, fileLabel = '<memory>') {
  const findings = [];
  const add = (severity, path, message, fix_hint = '', object_id = '', rule_id = 'LINT-01') => {
    findings.push({ rule_id, severity, path, message, object_id, fix_hint });
  };
  const error = (path, message, fix_hint = '', object_id = '', rule_id = 'LINT-01') => add('error', path, message, fix_hint, object_id, rule_id);
  const warn = (path, message, fix_hint = '', object_id = '', rule_id = 'LINT-01') => add('warning', path, message, fix_hint, object_id, rule_id);

  if (!isObject(doc)) {
    error('$', '方法包根节点必须是对象');
    return findings;
  }
  if (doc.schema_version !== SCHEMA_VERSION) {
    error('schema_version', `schema_version 必须为 ${SCHEMA_VERSION}，实际为 ${String(doc.schema_version)}`);
  }

  const maps = {
    stage: new Map(),
    gate: new Map(),
    method: new Map(),
    metric: new Map(),
    evidence: new Map(),
    artifact: new Map(),
    role: new Map(),
    group: new Map(),
    principle: new Map(),
  };
  const seen = new Map();

  const requireText = (obj, key, path) => {
    const value = isObject(obj) ? obj[key] : undefined;
    if (!isText(value)) {
      error(`${path}.${key}`, `缺少必填字符串字段 ${key}`);
      return null;
    }
    return value;
  };

  const requireArray = (obj, key, path, { nonEmpty = false } = {}) => {
    const value = isObject(obj) ? obj[key] : undefined;
    if (!Array.isArray(value)) {
      error(`${path}.${key}`, `${key} 必须是数组`);
      return null;
    }
    if (nonEmpty && value.length === 0) error(`${path}.${key}`, `${key} 不能为空`);
    return value;
  };

  const register = (prefix, list, pathPrefix) => {
    if (list === undefined) return;
    if (!Array.isArray(list)) {
      error(pathPrefix, `${pathPrefix} 必须是数组`);
      return;
    }
    list.forEach((item, index) => {
      const path = `${pathPrefix}[${index}]`;
      if (!isObject(item)) {
        error(path, '条目必须是对象');
        return;
      }
      const id = item.id;
      if (!isText(id)) {
        error(`${path}.id`, '缺少 id');
        return;
      }
      if (!id.startsWith(`${prefix}.`)) {
        error(`${path}.id`, `id 必须以 ${prefix}. 开头`, '', id);
      }
      const existing = seen.get(id);
      if (existing) {
        error(`${path}.id`, `ID 重复：${id}（首次出现于 ${existing}）`, '保证全局唯一', id);
      } else {
        seen.set(id, path);
        maps[prefix].set(id, { item, path });
      }
    });
  };

  const checkRef = (value, prefix, path, kind) => {
    if (!isText(value)) {
      error(path, `${kind} 引用必须是非空字符串`);
      return;
    }
    if (!value.startsWith(`${prefix}.`)) {
      error(path, `${kind} 引用 ${value} 应以 ${prefix}. 开头`, '', value);
      return;
    }
    if (!maps[prefix].has(value)) {
      error(path, `引用的 ${kind} 不存在：${value}`, '检查 ID 或先定义被引用对象', value);
    }
  };

  const checkRefs = (list, prefix, path, kind) => {
    if (!Array.isArray(list)) return;
    list.forEach((value, index) => checkRef(value, prefix, `${path}[${index}]`, kind));
  };

  const checkRuleRefs = (rule, path) => {
    for (const match of rule.matchAll(RULE_REF)) {
      const id = `${match[1]}.${match[2]}`;
      if (!maps[match[1]].has(id)) {
        error(path, `规则引用了不存在的 ${match[1]}：${id}`, '先定义指标、产出或证据类型', id);
      }
    }
  };

  // 第一遍：注册全部 ID，建立引用表。
  register('group', doc.taxonomy?.groups, 'taxonomy.groups');
  register('role', doc.taxonomy?.roles, 'taxonomy.roles');
  register('principle', doc.principles, 'principles');
  register('metric', doc.metrics, 'metrics');
  register('evidence', doc.evidence_types, 'evidence_types');
  register('artifact', doc.artifact_types, 'artifact_types');
  register('method', doc.methods, 'methods');
  register('stage', doc.stages, 'stages');
  doc.stages?.forEach?.((stage, index) => {
    register('gate', stage?.gates, `stages[${index}].gates`);
  });

  // pack
  if (!isObject(doc.pack)) {
    error('pack', '缺少 pack 对象');
  } else {
    requireText(doc.pack, 'id', 'pack');
    requireText(doc.pack, 'name', 'pack');
    const version = requireText(doc.pack, 'version', 'pack');
    if (version && !SEMVER.test(version)) {
      error('pack.version', `版本号不是合法 semver：${version}`, '使用 x.y.z');
    }
    const status = requireText(doc.pack, 'status', 'pack');
    if (status && !PACK_STATUS.has(status)) {
      error('pack.status', `未知状态：${status}`, `可选值：${[...PACK_STATUS].join(', ')}`);
    }
    if (!isObject(doc.pack.owner)) {
      error('pack.owner', '缺少 owner 对象');
    } else {
      requireText(doc.pack.owner, 'id', 'pack.owner');
      requireText(doc.pack.owner, 'name', 'pack.owner');
    }
    requireArray(doc.pack, 'scope', 'pack', { nonEmpty: true });
    const changelog = requireArray(doc.pack, 'changelog', 'pack', { nonEmpty: true });
    changelog?.forEach?.((entry, index) => {
      const path = `pack.changelog[${index}]`;
      if (!isObject(entry)) {
        error(path, '变更记录必须是对象');
        return;
      }
      const version = requireText(entry, 'version', path);
      if (version && !SEMVER.test(version)) error(`${path}.version`, `变更版本不是合法 semver：${version}`);
      requireText(entry, 'date', path);
      requireArray(entry, 'changes', path, { nonEmpty: true });
    });
  }

  // taxonomy
  if (!isObject(doc.taxonomy)) {
    error('taxonomy', '缺少 taxonomy 对象');
  } else {
    const groups = requireArray(doc.taxonomy, 'groups', 'taxonomy', { nonEmpty: true });
    groups?.forEach?.((group, index) => {
      const path = `taxonomy.groups[${index}]`;
      if (!isObject(group)) return;
      requireText(group, 'name', path);
      const stages = requireArray(group, 'stages', path, { nonEmpty: true });
      checkRefs(stages, 'stage', `${path}.stages`, '阶段');
    });
    const roles = requireArray(doc.taxonomy, 'roles', 'taxonomy', { nonEmpty: true });
    roles?.forEach?.((role, index) => {
      const path = `taxonomy.roles[${index}]`;
      if (!isObject(role)) return;
      requireText(role, 'name', path);
      requireArray(role, 'responsibilities', path, { nonEmpty: true });
    });
  }

  // execution
  if (!isObject(doc.execution)) {
    error('execution', '缺少 execution 对象');
  } else {
    const mode = requireText(doc.execution, 'mode', 'execution');
    if (mode && !EXECUTION_MODES.has(mode)) {
      error('execution.mode', `未知执行模式：${mode}`, `可选值：${[...EXECUTION_MODES].join(', ')}`);
    }
    const workstreams = requireArray(doc.execution, 'workstreams', 'execution', { nonEmpty: true });
    if (workstreams && !isTextArray(workstreams)) {
      error('execution.workstreams', 'workstreams 必须是非空字符串数组');
    }
    const dependencies = requireArray(doc.execution, 'dependencies', 'execution');
    dependencies?.forEach?.((dependency, index) => {
      const path = `execution.dependencies[${index}]`;
      if (!isObject(dependency)) {
        error(path, '依赖必须是对象');
        return;
      }
      checkRef(dependency.from, 'stage', `${path}.from`, '阶段');
      checkRef(dependency.to, 'stage', `${path}.to`, '阶段');
      const type = requireText(dependency, 'type', path);
      if (type && !DEPENDENCY_TYPES.has(type)) {
        error(`${path}.type`, `未知依赖类型：${type}`, `可选值：${[...DEPENDENCY_TYPES].join(', ')}`);
      }
      if (typeof dependency.optional !== 'boolean') {
        error(`${path}.optional`, 'optional 必须是布尔值');
      }
    });

    const graph = new Map();
    dependencies?.forEach?.((dependency) => {
      if (!isObject(dependency) || !isText(dependency.from) || !isText(dependency.to)) return;
      if (!graph.has(dependency.from)) graph.set(dependency.from, []);
      graph.get(dependency.from).push(dependency.to);
    });
    const color = new Map();
    const stack = [];
    let cycleReported = false;
    const visit = (node) => {
      if (cycleReported) return;
      const state = color.get(node);
      if (state === 1) {
        error('execution.dependencies', `阶段依赖存在环：${[...stack, node].join(' -> ')}`, '删除形成环的依赖');
        cycleReported = true;
        return;
      }
      if (state === 2) return;
      color.set(node, 1);
      stack.push(node);
      for (const next of graph.get(node) ?? []) visit(next);
      stack.pop();
      color.set(node, 2);
    };
    for (const node of graph.keys()) visit(node);
  }

  // principles
  if (!Array.isArray(doc.principles)) {
    error('principles', 'principles 必须是数组');
  } else {
    doc.principles.forEach((principle, index) => {
      const path = `principles[${index}]`;
      if (!isObject(principle)) {
        error(path, '准则必须是对象');
        return;
      }
      requireText(principle, 'statement', path);
      requireText(principle, 'rationale', path);
      const appliesTo = requireArray(principle, 'applies_to', path, { nonEmpty: true });
      checkRefs(appliesTo, 'stage', `${path}.applies_to`, '阶段');
    });
  }

  // metrics
  if (!Array.isArray(doc.metrics)) {
    error('metrics', 'metrics 必须是数组');
  } else {
    doc.metrics.forEach((metric, index) => {
      const path = `metrics[${index}]`;
      if (!isObject(metric)) {
        error(path, '指标必须是对象');
        return;
      }
      requireText(metric, 'name', path);
      requireText(metric, 'unit', path);
      requireText(metric, 'definition', path);
      if (metric.formula !== undefined) {
        if (!isText(metric.formula)) {
          error(`${path}.formula`, 'formula 必须是非空字符串');
        } else {
          checkRuleRefs(metric.formula, `${path}.formula`);
        }
      }
      if (metric.inputs !== undefined) {
        const inputs = requireArray(metric, 'inputs', path);
        checkRefs(inputs, 'metric', `${path}.inputs`, '指标');
      }
      if (metric.precision !== undefined && typeof metric.precision !== 'number') {
        error(`${path}.precision`, 'precision 必须是数字');
      }
      if (metric.staleness_days !== undefined && (!Number.isInteger(metric.staleness_days) || metric.staleness_days <= 0)) {
        error(`${path}.staleness_days`, 'staleness_days 必须是正整数');
      }
      if (metric.source_required !== undefined && typeof metric.source_required !== 'boolean') {
        error(`${path}.source_required`, 'source_required 必须是布尔值');
      }
    });
  }

  // LINT-04：公式可解析、inputs 与公式引用一致、公式无环
  if (Array.isArray(doc.metrics)) {
    const graph = new Map();
    doc.metrics.forEach((metric, index) => {
      if (!isObject(metric) || !isText(metric.id) || !isText(metric.formula)) return;
      const path = `metrics[${index}].formula`;
      let parsed;
      try {
        parsed = parseFormula(metric.formula);
      } catch (err) {
        error(path, `公式无法解析：${err.message}`, '', metric.id, 'LINT-04');
        return;
      }
      const inputs = Array.isArray(metric.inputs) ? metric.inputs : [];
      if (inputs.length === 0) {
        error(path, '带 formula 的指标必须声明 inputs', '列出公式依赖的指标', metric.id, 'LINT-04');
      }
      parsed.refs.forEach((ref) => {
        if (maps.metric.has(ref) && inputs.length > 0 && !inputs.includes(ref)) {
          error(path, `公式引用了未在 inputs 声明的指标：${ref}`, '', metric.id, 'LINT-04');
        }
      });
      inputs.forEach((ref) => {
        if (!parsed.refs.includes(ref)) {
          warn(path, `inputs 中的 ${ref} 未被公式使用`, '', metric.id, 'LINT-04');
        }
      });
      graph.set(metric.id, parsed.refs);
    });

    const color = new Map();
    const stack = [];
    let cycleReported = false;
    const visitMetric = (id) => {
      if (cycleReported) return;
      const state = color.get(id);
      if (state === 1) {
        error('metrics', `指标公式存在环：${[...stack, id].join(' -> ')}`, '', id, 'LINT-04');
        cycleReported = true;
        return;
      }
      if (state === 2) return;
      color.set(id, 1);
      stack.push(id);
      (graph.get(id) ?? []).forEach((ref) => {
        if (graph.has(ref)) visitMetric(ref);
      });
      stack.pop();
      color.set(id, 2);
    };
    for (const id of graph.keys()) visitMetric(id);
  }

  // evidence_types
  if (!Array.isArray(doc.evidence_types)) {
    error('evidence_types', 'evidence_types 必须是数组');
  } else {
    doc.evidence_types.forEach((evidence, index) => {
      const path = `evidence_types[${index}]`;
      if (!isObject(evidence)) {
        error(path, '证据类型必须是对象');
        return;
      }
      requireText(evidence, 'name', path);
      const fields = requireArray(evidence, 'required_fields', path, { nonEmpty: true });
      if (fields && !isTextArray(fields)) {
        error(`${path}.required_fields`, 'required_fields 必须是非空字符串数组');
      }
    });
  }

  // artifact_types
  if (!Array.isArray(doc.artifact_types)) {
    error('artifact_types', 'artifact_types 必须是数组');
  } else {
    doc.artifact_types.forEach((artifact, index) => {
      const path = `artifact_types[${index}]`;
      if (!isObject(artifact)) {
        error(path, '产出类型必须是对象');
        return;
      }
      requireText(artifact, 'name', path);
      requireText(artifact, 'format', path);
      const fields = requireArray(artifact, 'required_fields', path, { nonEmpty: true });
      if (fields && !isTextArray(fields)) {
        error(`${path}.required_fields`, 'required_fields 必须是非空字符串数组');
      }
      if (artifact.derived_from !== undefined) {
        const derived = requireArray(artifact, 'derived_from', path);
        checkRefs(derived, 'evidence', `${path}.derived_from`, '证据类型');
      }
    });
  }

  // methods
  if (!Array.isArray(doc.methods)) {
    error('methods', 'methods 必须是数组');
  } else {
    doc.methods.forEach((method, index) => {
      const path = `methods[${index}]`;
      if (!isObject(method)) {
        error(path, '方法必须是对象');
        return;
      }
      requireText(method, 'name', path);
      requireText(method, 'category', path);
      requireText(method, 'intent', path);
      const steps = requireArray(method, 'steps', path, { nonEmpty: true });
      if (steps && !isTextArray(steps)) {
        error(`${path}.steps`, 'steps 必须是非空字符串数组');
      }
      const inputs = requireArray(method, 'inputs', path);
      checkRefs(inputs, 'artifact', `${path}.inputs`, '产出类型');
      const outputs = requireArray(method, 'outputs', path);
      checkRefs(outputs, 'artifact', `${path}.outputs`, '产出类型');
      const stages = requireArray(method, 'applicable_stages', path, { nonEmpty: true });
      checkRefs(stages, 'stage', `${path}.applicable_stages`, '阶段');
    });
  }

  // stages
  if (!Array.isArray(doc.stages)) {
    error('stages', 'stages 必须是数组');
  } else {
    const orders = [];
    doc.stages.forEach((stage, index) => {
      const path = `stages[${index}]`;
      if (!isObject(stage)) {
        error(path, '阶段必须是对象');
        return;
      }
      if (!Number.isInteger(stage.order) || stage.order <= 0) {
        error(`${path}.order`, 'order 必须是正整数');
      } else {
        orders.push(stage.order);
      }
      checkRef(stage.group, 'group', `${path}.group`, '分组');
      requireText(stage, 'name', path);
      requireText(stage, 'short', path);
      requireText(stage, 'objective', path);
      checkRef(stage.owner_role, 'role', `${path}.owner_role`, '角色');
      if (stage.co_owner_role !== undefined) {
        checkRef(stage.co_owner_role, 'role', `${path}.co_owner_role`, '角色');
      }

      const flow = requireArray(stage, 'flow', path, { nonEmpty: true });
      if (flow && !isTextArray(flow)) error(`${path}.flow`, 'flow 必须是非空字符串数组');
      const activities = requireArray(stage, 'activities', path, { nonEmpty: true });
      if (activities && !isTextArray(activities)) error(`${path}.activities`, 'activities 必须是非空字符串数组');

      const inputs = requireArray(stage, 'inputs', path);
      checkRefs(inputs, 'artifact', `${path}.inputs`, '产出类型');
      const methods = requireArray(stage, 'methods', path);
      checkRefs(methods, 'method', `${path}.methods`, '方法');
      methods?.forEach?.((methodId, methodIndex) => {
        const target = maps.method.get(methodId)?.item;
        if (target && Array.isArray(target.applicable_stages) && isText(stage.id) && !target.applicable_stages.includes(stage.id)) {
          error(`${path}.methods[${methodIndex}]`, `方法 ${methodId} 未声明适用于 ${stage.id}`, '同步更新 applicable_stages', methodId);
        }
      });
      const outputs = requireArray(stage, 'outputs', path, { nonEmpty: true });
      checkRefs(outputs, 'artifact', `${path}.outputs`, '产出类型');

      if (stage.note !== undefined && !isText(stage.note)) {
        error(`${path}.note`, 'note 必须是非空字符串');
      }

      const gates = requireArray(stage, 'gates', path, { nonEmpty: true });
      gates?.forEach?.((gate, gateIndex) => {
        const gatePath = `${path}.gates[${gateIndex}]`;
        if (!isObject(gate)) {
          error(gatePath, '关卡必须是对象');
          return;
        }
        requireText(gate, 'label', gatePath);
        const rule = requireText(gate, 'rule', gatePath);
        if (rule) {
          checkRuleRefs(rule, `${gatePath}.rule`);
          if (!EXECUTABLE_HINTS.some((hint) => rule.includes(hint))) {
            warn(`${gatePath}.rule`, '规则看起来是自然语言，无法求值', '改用可比较的表达式');
          }
        }
        const evidence = requireArray(gate, 'required_evidence', gatePath, { nonEmpty: true });
        checkRefs(evidence, 'evidence', `${gatePath}.required_evidence`, '证据类型');
        if (typeof gate.blocking !== 'boolean') {
          error(`${gatePath}.blocking`, 'blocking 必须是布尔值');
        }
        if (!isObject(gate.waiver)) {
          error(`${gatePath}.waiver`, '缺少 waiver 对象');
        } else {
          if (typeof gate.waiver.allowed !== 'boolean') {
            error(`${gatePath}.waiver.allowed`, 'waiver.allowed 必须是布尔值');
          }
          if (gate.waiver.allowed === true) {
            checkRef(gate.waiver.approver, 'role', `${gatePath}.waiver.approver`, '角色');
          }
        }
        checkRef(gate.checked_by, 'role', `${gatePath}.checked_by`, '角色');
      });
    });

    const uniqueOrders = [...new Set(orders)].sort((a, b) => a - b);
    if (uniqueOrders.length !== orders.length) {
      error('stages', '存在重复的 order，阶段顺序不唯一');
    }
    uniqueOrders.forEach((order, index) => {
      if (order !== index + 1) {
        error('stages', `order 不连续：期望 ${index + 1}，实际 ${order}`, '按 1..N 连续编号');
      }
    });
  }

  return findings;
}

/* ------------------------------------------------------------------ */
/* LINT-02 / LINT-03：项目实例                                         */
/* ------------------------------------------------------------------ */

function buildPackIndex(pack) {
  const index = {
    stage: new Map(),
    gate: new Map(),
    method: new Map(),
    metric: new Map(),
    evidence: new Map(),
    artifact: new Map(),
    role: new Map(),
    group: new Map(),
  };
  const put = (key, list) => {
    if (!Array.isArray(list)) return;
    list.forEach((item) => {
      if (isObject(item) && isText(item.id)) index[key].set(item.id, item);
    });
  };
  put('stage', pack?.stages);
  put('gate', (pack?.stages ?? []).flatMap((stage) => (Array.isArray(stage?.gates) ? stage.gates : [])));
  put('method', pack?.methods);
  put('metric', pack?.metrics);
  put('evidence', pack?.evidence_types);
  put('artifact', pack?.artifact_types);
  put('role', pack?.taxonomy?.roles);
  put('group', pack?.taxonomy?.groups);
  return index;
}

function createMetricDeriver(index, metricValues) {
  const derive = (metricId, stack = []) => {
    if (stack.includes(metricId)) {
      throw new Error(`指标公式存在环：${[...stack, metricId].join(' -> ')}`);
    }
    const definition = index.metric.get(metricId);
    if (!definition?.formula) {
      const provided = metricValues.get(metricId);
      if (!provided) throw new Error(`缺少指标值 ${metricId}`);
      return provided.value;
    }
    const parsed = parseFormula(definition.formula);
    return parsed.evaluate((ref) => {
      const provided = metricValues.get(ref);
      return provided ? provided.value : derive(ref, [...stack, metricId]);
    });
  };
  return derive;
}

// 供构建脚本使用：返回每个派生指标的报告值、公式值与是否可复算。
export function checkMetricReproducibility(engagement, pack) {
  const index = buildPackIndex(pack);
  const metricValues = new Map();
  (Array.isArray(engagement?.metric_values) ? engagement.metric_values : []).forEach((item) => {
    if (isObject(item) && isText(item.metric) && typeof item.value === 'number') {
      metricValues.set(item.metric, item);
    }
  });

  const deriveMetric = createMetricDeriver(index, metricValues);
  const rows = [];

  (Array.isArray(engagement?.metric_values) ? engagement.metric_values : []).forEach((item) => {
    if (!isObject(item) || !isText(item.metric)) return;
    const definition = index.metric.get(item.metric);
    if (!definition?.formula) return;

    let expected = null;
    let ok = false;
    let message = '';
    try {
      expected = deriveMetric(item.metric);
      const precision = typeof definition.precision === 'number' ? definition.precision : 0.01;
      ok = typeof item.value === 'number' && Math.abs(expected - item.value) <= precision / 2 + 1e-9;
      if (!ok) message = '报告值与公式计算不一致';
    } catch (error) {
      message = error.message;
    }

    rows.push({
      metric: item.metric,
      name: definition.name ?? item.metric,
      unit: definition.unit ?? item.unit ?? '',
      reported: item.value,
      expected: expected === null ? null : Number(expected.toFixed(4)),
      precision: definition.precision ?? null,
      ok,
      message,
      inputs: Array.isArray(definition.inputs) ? definition.inputs : [],
    });
  });

  return rows;
}

export function lintEngagement(engagement, evidenceDoc, pack, { baseDir = process.cwd(), evals = null } = {}) {
  const findings = [];
  const emit = (severity, rule_id, path, message, fix_hint = '', object_id = '') => {
    findings.push({ rule_id, severity, path, message, fix_hint, object_id });
  };
  const error = (rule_id, path, message, fix_hint = '', object_id = '') => emit('error', rule_id, path, message, fix_hint, object_id);
  const warn = (rule_id, path, message, fix_hint = '', object_id = '') => emit('warning', rule_id, path, message, fix_hint, object_id);

  const index = buildPackIndex(pack);

  if (!isObject(engagement)) {
    error('LINT-02', '$', '项目实例根节点必须是对象');
    return findings;
  }
  if (engagement.schema_version !== ENGAGEMENT_SCHEMA) {
    error('LINT-02', 'schema_version', `schema_version 必须为 ${ENGAGEMENT_SCHEMA}，实际为 ${String(engagement.schema_version)}`);
  }

  const requireText = (obj, key, path, rule = 'LINT-02') => {
    const value = isObject(obj) ? obj[key] : undefined;
    if (!isText(value)) {
      error(rule, `${path}.${key}`, `缺少必填字符串字段 ${key}`);
      return null;
    }
    return value;
  };

  const checkRef = (value, prefix, path, kind, rule = 'LINT-02') => {
    if (!isText(value) || !value.startsWith(`${prefix}.`)) {
      error(rule, path, `${kind} 引用无效：${String(value)}`);
      return;
    }
    if (!index[prefix].has(value)) {
      error(rule, path, `引用的 ${kind} 不存在：${value}`, '检查方法包或 ID 拼写', value);
    }
  };

  // 证据索引
  const evidenceMap = new Map();
  if (!isObject(evidenceDoc)) {
    error('LINT-03', 'evidence', '缺少证据索引或索引格式错误');
  } else {
    if (evidenceDoc.schema_version !== EVIDENCE_SCHEMA) {
      error('LINT-03', 'evidence.schema_version', `schema_version 必须为 ${EVIDENCE_SCHEMA}`);
    }
    if (!Array.isArray(evidenceDoc.evidence)) {
      error('LINT-03', 'evidence', 'evidence 必须是数组');
    } else {
      evidenceDoc.evidence.forEach((item, itemIndex) => {
        const path = `evidence[${itemIndex}]`;
        if (!isObject(item)) {
          error('LINT-03', path, '证据必须是对象');
          return;
        }
        const id = requireText(item, 'id', path, 'LINT-03');
        requireText(item, 'title', path, 'LINT-03');
        requireText(item, 'owner', path, 'LINT-03');
        requireText(item, 'captured_at', path, 'LINT-03');
        const type = requireText(item, 'type', path, 'LINT-03');
        if (type) {
          checkRef(type, 'evidence', `${path}.type`, '证据类型', 'LINT-03');
          const typeDef = index.evidence.get(type);
          if (typeDef) {
            (typeDef.required_fields ?? []).forEach((field) => {
              if (!hasValue(item.fields?.[field])) {
                error('LINT-03', `${path}.fields.${field}`, `证据缺少必填字段 ${field}`, '补齐元数据后再入库');
              }
            });
          }
        }
        if (isText(item.file) && !existsSync(resolve(baseDir, item.file))) {
          warn('LINT-03', `${path}.file`, `证据文件不存在：${item.file}`, '确认原始文件已随项目保存');
        }
        if (isText(id)) {
          if (evidenceMap.has(id)) {
            error('LINT-03', `${path}.id`, `证据 ID 重复：${id}`);
          } else {
            evidenceMap.set(id, item);
          }
        }
      });
    }
  }

  const checkEvidenceRefs = (refs, path, rule) => {
    if (!Array.isArray(refs) || refs.length === 0) {
      error(rule, path, '缺少来源证据');
      return [];
    }
    const resolved = [];
    refs.forEach((id, refIndex) => {
      if (!isText(id)) {
        error(rule, `${path}[${refIndex}]`, '证据引用必须是非空字符串');
        return;
      }
      const item = evidenceMap.get(id);
      if (!item) {
        error(rule, `${path}[${refIndex}]`, `引用的证据不存在：${id}`, '先登记到 evidence/index.yaml', id);
        return;
      }
      resolved.push(item);
    });
    return resolved;
  };

  // engagement 元数据
  const meta = engagement.engagement;
  if (!isObject(meta)) {
    error('LINT-02', 'engagement', '缺少 engagement 元数据对象');
  } else {
    requireText(meta, 'id', 'engagement');
    requireText(meta, 'name', 'engagement');
    requireText(meta, 'client', 'engagement');
    requireText(meta, 'owner', 'engagement');
    requireText(meta, 'started_at', 'engagement');
    const status = requireText(meta, 'status', 'engagement');
    if (status && !ENGAGEMENT_STATUS.has(status)) {
      error('LINT-02', 'engagement.status', `未知状态：${status}`, `可选值：${[...ENGAGEMENT_STATUS].join(', ')}`);
    }
    if (!isObject(meta.method_pack)) {
      error('LINT-02', 'engagement.method_pack', '缺少 method_pack 对象');
    } else {
      requireText(meta.method_pack, 'id', 'engagement.method_pack');
      requireText(meta.method_pack, 'version', 'engagement.method_pack');
    }
    if (meta.current_stage !== undefined) {
      checkRef(meta.current_stage, 'stage', 'engagement.current_stage', '阶段');
    }
  }

  // LINT-05：实例钉住的方法版本漂移与新增关卡
  const currentPackVersion = pack?.pack?.version;
  const pinnedVersion = meta?.method_pack?.version;
  if (isText(pinnedVersion) && isText(currentPackVersion) && pinnedVersion !== currentPackVersion) {
    const compareVersions = (left, right) => {
      const a = String(left).split('.').map((part) => Number.parseInt(part, 10) || 0);
      const b = String(right).split('.').map((part) => Number.parseInt(part, 10) || 0);
      for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
        const diff = (a[index] ?? 0) - (b[index] ?? 0);
        if (diff !== 0) return diff > 0 ? 1 : -1;
      }
      return 0;
    };

    if (compareVersions(pinnedVersion, currentPackVersion) > 0) {
      error('LINT-05', 'engagement.method_pack.version', `实例钉住的版本 ${pinnedVersion} 高于当前方法包 ${currentPackVersion}`, '核对版本来源');
    } else {
      warn('LINT-05', 'engagement.method_pack.version', `方法包已从 ${pinnedVersion} 更新到 ${currentPackVersion}，实例需要复核`, '对比变更后决定是否升级');
    }

    (Array.isArray(engagement.stages) ? engagement.stages : []).forEach((stage, stageIndex) => {
      const stageDef = index.stage.get(stage?.id);
      if (!stageDef) return;
      const present = new Set((Array.isArray(stage.gates) ? stage.gates : []).map((gate) => gate?.gate_id));
      (stageDef.gates ?? []).forEach((gate) => {
        if (present.has(gate.id)) return;
        if (gate.blocking) {
          error('LINT-05', `stages[${stageIndex}].gates`, `方法包新增阻断关卡 ${gate.id}，实例未包含`, '按新版本补充关卡检查', gate.id);
        } else {
          warn('LINT-05', `stages[${stageIndex}].gates`, `方法包新增非阻断关卡 ${gate.id}，实例未包含`, '按需补充', gate.id);
        }
      });
    });
  }

  // LINT-06：用例准入（是否 Agent 形态、是否具备开工条件）
  const engagementStatus = meta?.status;
  const startedStages = (Array.isArray(engagement.stages) ? engagement.stages : []).filter(
    (stage) => isObject(stage) && stage.status && stage.status !== 'not-started'
  );
  const hasStarted = startedStages.length > 0;
  const intake = engagement.use_case_intake;

  if (!isObject(intake)) {
    if (engagementStatus === 'active' || engagementStatus === 'closed' || hasStarted) {
      error(
        'LINT-06',
        'use_case_intake',
        '项目已开工但没有用例准入记录',
        '补写 use_case_intake，并登记 evidence.use_case_intake',
        'use_case_intake'
      );
    }
  } else {
    const verdict = intake.verdict;
    if (!ADMISSION_VERDICTS.has(verdict)) {
      error('LINT-06', 'use_case_intake.verdict', `未知准入结论：${String(verdict)}`, `可选值：${[...ADMISSION_VERDICTS].join(', ')}`);
    }
    if (!SOLUTION_ROUTES.has(intake.solution_route)) {
      error(
        'LINT-06',
        'use_case_intake.solution_route',
        `未知解决方案路线：${String(intake.solution_route)}`,
        `可选值：${[...SOLUTION_ROUTES].join(', ')}`
      );
    }

    if (verdict !== 'not_assessed') {
      requireText(intake, 'assessed_at', 'use_case_intake', 'LINT-06');
      requireText(intake, 'assessed_by', 'use_case_intake', 'LINT-06');

      if (!isObject(intake.checkpoints)) {
        error('LINT-06', 'use_case_intake.checkpoints', '缺少 checkpoints 对象', '分别记录 agent_shaped 与 ready_to_build', 'use_case_intake');
      } else {
        ['agent_shaped', 'ready_to_build'].forEach((key) => {
          const checkpoint = intake.checkpoints[key];
          const path = `use_case_intake.checkpoints.${key}`;
          if (!isObject(checkpoint)) {
            error('LINT-06', path, `缺少检查点 ${key}`);
            return;
          }
          if (typeof checkpoint.pass !== 'boolean') {
            error('LINT-06', `${path}.pass`, 'pass 必须是布尔值');
          }
          if (checkpoint.pass === false && !isText(checkpoint.reason)) {
            error('LINT-06', `${path}.reason`, '未通过的检查点必须写明原因');
          }
        });
      }

      if (!Array.isArray(intake.gaps)) {
        error('LINT-06', 'use_case_intake.gaps', 'gaps 必须是数组', '没有缺口时写 []');
      } else {
        intake.gaps.forEach((gap, index) => {
          const path = `use_case_intake.gaps[${index}]`;
          if (!isObject(gap)) {
            error('LINT-06', path, '缺口必须是对象');
            return;
          }
          requireText(gap, 'description', path, 'LINT-06');
          requireText(gap, 'owner', path, 'LINT-06');
          if (!isText(gap.due)) {
            error('LINT-06', `${path}.due`, '缺口必须有目标日期 due');
          }
          if (gap.status !== undefined && !GAP_STATUS.has(gap.status)) {
            error('LINT-06', `${path}.status`, `未知缺口状态：${String(gap.status)}`, `可选值：${[...GAP_STATUS].join(', ')}`);
          }
        });
      }

      if (verdict === 'advance') {
        if (intake.checkpoints?.agent_shaped?.pass !== true) {
          error('LINT-06', 'use_case_intake.verdict', 'Agent 形态检查未通过，不能给出 advance', '改为 delay 或 reject');
        }
        if (intake.checkpoints?.ready_to_build?.pass !== true) {
          error('LINT-06', 'use_case_intake.verdict', '开工条件检查未通过，不能给出 advance', '改为 delay 并列出解阻缺口');
        }
        const openGaps = (Array.isArray(intake.gaps) ? intake.gaps : []).filter(
          (gap) => isObject(gap) && gap.status !== 'closed'
        );
        if (openGaps.length > 0) {
          error(
            'LINT-06',
            'use_case_intake.gaps',
            `还有 ${openGaps.length} 个未关闭缺口却给出 advance`,
            '关闭缺口或把结论改为 delay',
            'use_case_intake'
          );
        }
      }

      if (verdict === 'delay' && (!Array.isArray(intake.gaps) || intake.gaps.length === 0)) {
        error('LINT-06', 'use_case_intake.gaps', '结论为 delay 时必须列出解阻缺口');
      }

      if (verdict !== 'advance' && (engagementStatus === 'active' || engagementStatus === 'closed' || hasStarted)) {
        error(
          'LINT-06',
          'use_case_intake.verdict',
          `准入结论为 ${verdict}，但项目已开工`,
          '先通过准入，或把项目状态改回 planning',
          'use_case_intake'
        );
      }
    }
  }

  // 产出
  const artifactTypes = new Set();
  if (!Array.isArray(engagement.artifacts)) {
    error('LINT-02', 'artifacts', 'artifacts 必须是数组');
  } else {
    engagement.artifacts.forEach((artifact, artifactIndex) => {
      const path = `artifacts[${artifactIndex}]`;
      if (!isObject(artifact)) {
        error('LINT-02', path, '产出必须是对象');
        return;
      }
      const type = requireText(artifact, 'type', path);
      if (type) {
        checkRef(type, 'artifact', `${path}.type`, '产出类型');
        artifactTypes.add(type);
      }
      requireText(artifact, 'path', path);
      requireText(artifact, 'owner', path);
      requireText(artifact, 'updated_at', path);
      checkEvidenceRefs(artifact.source_evidence, `${path}.source_evidence`, 'LINT-03');
    });
  }

  // 指标值
  const metricValues = new Map();
  if (!Array.isArray(engagement.metric_values)) {
    error('LINT-02', 'metric_values', 'metric_values 必须是数组');
  } else {
    engagement.metric_values.forEach((metricValue, valueIndex) => {
      const path = `metric_values[${valueIndex}]`;
      if (!isObject(metricValue)) {
        error('LINT-03', path, '指标值必须是对象');
        return;
      }
      const metricId = requireText(metricValue, 'metric', path, 'LINT-03');
      const definition = metricId ? index.metric.get(metricId) : null;
      if (metricId) checkRef(metricId, 'metric', `${path}.metric`, '指标', 'LINT-03');
      if (typeof metricValue.value !== 'number') {
        error('LINT-03', `${path}.value`, '指标值必须是数字');
      }
      requireText(metricValue, 'unit', path, 'LINT-03');
      if (definition && isText(metricValue.unit) && metricValue.unit !== definition.unit) {
        error('LINT-03', `${path}.unit`, `单位与指标定义不一致：期望 ${definition.unit}，实际 ${metricValue.unit}`);
      }
      requireText(metricValue, 'captured_at', path, 'LINT-03');
      requireText(metricValue, 'owner', path, 'LINT-03');
      checkEvidenceRefs(metricValue.source_evidence, `${path}.source_evidence`, 'LINT-03');
      if (definition?.staleness_days) {
        const age = daysSince(metricValue.captured_at);
        if (age !== null && age > definition.staleness_days) {
          warn('LINT-03', `${path}.captured_at`, `指标已过期：${age} 天 > ${definition.staleness_days} 天`, '重新采集后再用于决策');
        }
      }
      if (metricId) {
        const existing = metricValues.get(metricId);
        if (!existing || String(metricValue.captured_at) >= String(existing.captured_at)) {
          metricValues.set(metricId, metricValue);
        }
      }
    });
  }

  // LINT-04：按公式复算实例中的派生指标
  const deriveMetric = createMetricDeriver(index, metricValues);

  const compareMetricValue = (metricId, reported, path) => {
    const definition = index.metric.get(metricId);
    if (!definition?.formula) return;
    let expected;
    try {
      expected = deriveMetric(metricId);
    } catch (err) {
      error('LINT-04', path, `无法复算 ${metricId}：${err.message}`, '补齐输入指标值', metricId);
      return;
    }
    const precision = typeof definition.precision === 'number' ? definition.precision : 0.01;
    if (typeof reported !== 'number' || Math.abs(expected - reported) > precision / 2 + 1e-9) {
      error('LINT-04', path, `指标 ${metricId} 不可复算：报告 ${reported}，按公式应为 ${Number(expected.toFixed(4))}`, '核对输入或口径', metricId);
    }
  };

  (Array.isArray(engagement.metric_values) ? engagement.metric_values : []).forEach((metricValue, valueIndex) => {
    if (!isObject(metricValue) || !isText(metricValue.metric)) return;
    if (index.metric.get(metricValue.metric)?.formula) {
      compareMetricValue(metricValue.metric, metricValue.value, `metric_values[${valueIndex}].value`);
    }
  });

  // 阶段与关卡
  if (!Array.isArray(engagement.stages)) {
    error('LINT-02', 'stages', 'stages 必须是数组');
  } else {
    engagement.stages.forEach((stage, stageIndex) => {
      const path = `stages[${stageIndex}]`;
      if (!isObject(stage)) {
        error('LINT-02', path, '阶段必须是对象');
        return;
      }
      const stageId = requireText(stage, 'id', path);
      const stageDef = stageId ? index.stage.get(stageId) : null;
      if (stageId) checkRef(stageId, 'stage', `${path}.id`, '阶段');
      const status = requireText(stage, 'status', path);
      if (status && !STAGE_STATUS.has(status)) {
        error('LINT-02', `${path}.status`, `未知阶段状态：${status}`, `可选值：${[...STAGE_STATUS].join(', ')}`);
      }
      if (!Array.isArray(stage.gates)) {
        error('LINT-02', `${path}.gates`, 'gates 必须是数组');
        return;
      }

      const seenGateIds = new Set();
      stage.gates.forEach((gate, gateIndex) => {
        const gatePath = `${path}.gates[${gateIndex}]`;
        if (!isObject(gate)) {
          error('LINT-02', gatePath, '关卡必须是对象');
          return;
        }
        const gateId = requireText(gate, 'gate_id', gatePath);
        if (gateId) {
          if (seenGateIds.has(gateId)) error('LINT-02', `${gatePath}.gate_id`, `同一阶段内关卡重复：${gateId}`);
          seenGateIds.add(gateId);
          checkRef(gateId, 'gate', `${gatePath}.gate_id`, '关卡');
        }
        const gateStatus = requireText(gate, 'status', gatePath);
        if (gateStatus && !GATE_STATUS.has(gateStatus)) {
          error('LINT-02', `${gatePath}.status`, `未知关卡状态：${gateStatus}`, `可选值：${[...GATE_STATUS].join(', ')}`);
        }

        const gateDef = gateId ? index.gate.get(gateId) : null;
        if (gateDef && stageDef && !(stageDef.gates ?? []).some((candidate) => candidate.id === gateId)) {
          error('LINT-02', `${gatePath}.gate_id`, `关卡 ${gateId} 不属于阶段 ${stageId}`, '按方法包调整关卡所属阶段', gateId);
        }

        const linked = Array.isArray(gate.evidence) ? gate.evidence : [];
        if (gate.evidence !== undefined && !Array.isArray(gate.evidence)) {
          error('LINT-02', `${gatePath}.evidence`, 'evidence 必须是数组');
        }
        const linkedEvidence = linked.length > 0
          ? checkEvidenceRefs(linked, `${gatePath}.evidence`, 'LINT-02')
          : [];
        const linkedTypes = new Set(linkedEvidence.map((item) => item.type));

        if (gateStatus === 'passed' || gateStatus === 'waived') {
          requireText(gate, 'checked_at', gatePath);
          requireText(gate, 'checked_by', gatePath);
        }

        if (gateStatus === 'passed' && gateDef) {
          if (linked.length === 0) {
            error('LINT-02', `${gatePath}.evidence`, '关卡已通过，但没有关联任何证据', '补充证据或改为 pending');
          }
          (gateDef.required_evidence ?? []).forEach((requiredType) => {
            if (!linkedTypes.has(requiredType)) {
              error('LINT-02', `${gatePath}.evidence`, `缺少必需证据类型：${requiredType}`, '上传并关联对应证据', requiredType);
            }
          });
          for (const match of String(gateDef.rule ?? '').matchAll(RULE_REF)) {
            const kind = match[1];
            const id = `${kind}.${match[2]}`;
            if (kind === 'artifact' && !artifactTypes.has(id)) {
              error('LINT-02', `${gatePath}.rule`, `关卡规则要求产出 ${id}，但项目未提供`, '补齐产出并登记到 artifacts');
            }
            if (kind === 'evidence' && !linkedTypes.has(id)) {
              error('LINT-02', `${gatePath}.rule`, `关卡规则要求证据 ${id}，但未关联到该关卡`, '关联对应证据');
            }
            if (kind === 'metric' && !metricValues.has(id)) {
              error('LINT-02', `${gatePath}.rule`, `关卡规则要求指标 ${id}，但未提供指标值`, '补充 metric_values');
            }
          }
        }

        if (gateStatus === 'waived') {
          if (!gateDef || gateDef.waiver?.allowed !== true) {
            error('LINT-02', `${gatePath}.status`, '该关卡不允许例外放行', '改为 passed 或按方法包调整 waiver');
          }
          if (!isObject(gate.waiver)) {
            error('LINT-02', `${gatePath}.waiver`, '例外放行必须记录 waiver 详情');
          } else {
            requireText(gate.waiver, 'reason', `${gatePath}.waiver`);
            requireText(gate.waiver, 'approver', `${gatePath}.waiver`);
            requireText(gate.waiver, 'approved_at', `${gatePath}.waiver`);
          }
        }
      });

      if (status === 'passed') {
        stage.gates.forEach((gate, gateIndex) => {
          if (!isObject(gate) || !['passed', 'waived'].includes(gate.status)) {
            error('LINT-02', `${path}.gates[${gateIndex}].status`, `阶段 ${stageId ?? ''} 已标记通过，但该关卡状态为 ${gate?.status ?? '未知'}`);
          }
        });
      }
    });
  }

  // LINT-07：验收契约（ARD + 书面签认 + 目标值锁定）
  const acceptance = engagement.acceptance;
  const stageStatusMap = new Map(
    (Array.isArray(engagement.stages) ? engagement.stages : [])
      .filter((stage) => isObject(stage) && isText(stage.id))
      .map((stage) => [stage.id, stage.status])
  );
  const validationStarted = ['in-progress', 'passed'].includes(stageStatusMap.get('stage.field-validation'));
  const launchStarted = ['in-progress', 'passed'].includes(stageStatusMap.get('stage.launch'));
  const needsAcceptance = hasStarted || engagementStatus === 'active' || engagementStatus === 'closed';

  if (!isObject(acceptance)) {
    if (needsAcceptance) {
      error('LINT-07', 'acceptance', '项目已开工但没有验收契约', '补写 acceptance，并登记 evidence.acceptance_signoff');
    }
  } else {
    requireText(acceptance, 'criteria_version', 'acceptance', 'LINT-07');
    requireText(acceptance, 'agreed_at', 'acceptance', 'LINT-07');
    if (!Array.isArray(acceptance.participants) || acceptance.participants.length === 0) {
      error('LINT-07', 'acceptance.participants', '验收契约必须记录签认参与方');
    }
    if (!Array.isArray(acceptance.critical_errors) || acceptance.critical_errors.length === 0) {
      error('LINT-07', 'acceptance.critical_errors', '必须列出关键错误清单，即使只有一条');
    }

    if (!Array.isArray(acceptance.targets) || acceptance.targets.length === 0) {
      error('LINT-07', 'acceptance.targets', '验收契约必须至少包含一个可度量目标');
    } else {
      const seenMetrics = new Set();
      acceptance.targets.forEach((target, targetIndex) => {
        const path = `acceptance.targets[${targetIndex}]`;
        if (!isObject(target)) {
          error('LINT-07', path, '验收目标必须是对象');
          return;
        }
        const metricId = requireText(target, 'metric', path, 'LINT-07');
        if (metricId) {
          checkRef(metricId, 'metric', `${path}.metric`, '指标', 'LINT-07');
          if (seenMetrics.has(metricId)) error('LINT-07', `${path}.metric`, `验收目标重复：${metricId}`);
          seenMetrics.add(metricId);
          const definition = index.metric.get(metricId);
          if (isText(target.unit) && definition && target.unit !== definition.unit) {
            error('LINT-07', `${path}.unit`, `单位与指标定义不一致：期望 ${definition.unit}，实际 ${target.unit}`);
          }
        }
        if (typeof target.target !== 'number') {
          error('LINT-07', `${path}.target`, 'target 必须是数字');
        }
        if (target.baseline !== undefined && target.baseline !== null && typeof target.baseline !== 'number') {
          error('LINT-07', `${path}.baseline`, 'baseline 必须是数字或 null');
        }
        if (!['at-least', 'at-most'].includes(target.direction)) {
          error('LINT-07', `${path}.direction`, 'direction 必须是 at-least 或 at-most');
        }
      });
    }

    const resolvedSignoff = checkEvidenceRefs(acceptance.signoff_evidence, 'acceptance.signoff_evidence', 'LINT-07');
    resolvedSignoff.forEach((item, index) => {
      if (item.type !== 'evidence.acceptance_signoff') {
        error(
          'LINT-07',
          `acceptance.signoff_evidence[${index}]`,
          `签认证据类型应为 evidence.acceptance_signoff，实际 ${item.type}`
        );
      }
    });

    if (validationStarted || launchStarted) {
      if (!isText(acceptance.locked_at)) {
        error('LINT-07', 'acceptance.locked_at', '进入现场验证或上线后，验收标准必须锁定', '补写 locked_at');
      } else if (isText(acceptance.agreed_at) && String(acceptance.locked_at) < String(acceptance.agreed_at)) {
        error('LINT-07', 'acceptance.locked_at', '锁定时间早于签认时间');
      }
    }

    if (stageStatusMap.get('stage.diagnosis') === 'passed') {
      if (!artifactTypes.has('artifact.agent_requirement')) {
        error('LINT-07', 'artifacts', '诊断阶段已通过，但缺少 ARD 产出 artifact.agent_requirement');
      }
      if (!artifactTypes.has('artifact.acceptance_criteria')) {
        error('LINT-07', 'artifacts', '诊断阶段已通过，但缺少验收标准产出 artifact.acceptance_criteria');
      }
    }
  }

  // LINT-08/09/10：评测体系（冻结题库、运行指纹、验收一致性、发布回归）
  const gateStatusMap = new Map();
  (Array.isArray(engagement.stages) ? engagement.stages : []).forEach((stage) => {
    (stage?.gates ?? []).forEach((gate) => gateStatusMap.set(gate.gate_id, gate.status));
  });
  const evalGateIds = ['gate.scenario-dev.eval-baseline', 'gate.field-validation.eval-pass', 'gate.launch.regression'];
  const hasEvalGatePassed = evalGateIds.some((id) => gateStatusMap.get(id) === 'passed');
  const recentRun = latestRun(evals);

  if (!evals) {
    if (hasEvalGatePassed) {
      error('LINT-08', 'evals', '评测关卡已通过，但项目没有 evals/cases.yaml 评测集', '先冻结题库，再登记运行记录');
    }
  } else {
    const dataset = evals.dataset ?? {};
    if (evals.schema_version !== 'fde.evals/v1') {
      error('LINT-08', 'evals/cases.yaml#schema_version', '评测集 schema_version 必须为 fde.evals/v1');
    }
    ['id', 'version', 'frozen_at', 'owner'].forEach((key) => requireText(dataset, key, 'evals.dataset', 'LINT-08'));
    if (dataset.hash !== evals.hash) {
      error('LINT-08', 'evals/cases.yaml#dataset.hash', '数据集 hash 与当前题目不一致，疑似静默改题', '改题必须升 version 并重新登记 hash');
    }
    if (!Array.isArray(evals.cases) || evals.cases.length === 0) {
      error('LINT-08', 'evals/cases.yaml#cases', '评测集没有题目');
    }
    const caseIds = new Set();
    (evals.cases ?? []).forEach((item, itemIndex) => {
      const path = `evals.cases[${itemIndex}]`;
      const id = requireText(item, 'id', path, 'LINT-08');
      if (id) {
        if (caseIds.has(id)) error('LINT-08', `${path}.id`, `题目 id 重复：${id}`);
        caseIds.add(id);
      }
      requireText(item, 'input', path, 'LINT-08');
      if (dataset.grading?.type === 'recall_at_k') requireText(item, 'expected', path, 'LINT-08');
      if (item.severity !== undefined && !['P0', 'P1', 'P2'].includes(item.severity)) {
        error('LINT-08', `${path}.severity`, `未知严重级别：${String(item.severity)}`);
      }
    });

    if ((!evals.runs || evals.runs.length === 0) && hasEvalGatePassed) {
      error('LINT-08', 'evals/runs', '评测关卡已通过，但没有任何运行记录');
    }

    const caseById = new Map((evals.cases ?? []).map((item) => [item.id, item]));
    const datasetK = Number(dataset.grading?.k);
    if (dataset.grading?.type === 'recall_at_k' && (!Number.isInteger(datasetK) || datasetK < 1)) {
      error('LINT-08', 'evals/cases.yaml#dataset.grading.k', 'Recall 评测的 k 必须是正整数');
    }
    const versionHashes = new Map();
    const registerDatasetHash = (id, version, hash, path) => {
      if (!isText(id) || !isText(String(version ?? '')) || !isText(hash)) return;
      const key = `${id}@${version}`;
      if (versionHashes.has(key) && versionHashes.get(key) !== hash) {
        error('LINT-08', path, `同一数据集版本 ${key} 出现了不同 hash`, '改题必须升 version，不能重算 hash 后沿用旧版本');
      }
      versionHashes.set(key, hash);
    };
    registerDatasetHash(dataset.id, dataset.version, dataset.hash, 'evals/cases.yaml#dataset');

    const hasMockData = evals.is_demo || (evals.runs ?? []).some((entry) => entry.is_demo === true || entry.run?.subject?.is_demo === true);
    if (engagement.engagement?.is_demo !== true && hasMockData) {
      error('LINT-08', 'evals', '非演示项目包含 mock 评测数据，不能作为真实质量证据');
    }

    (evals.runs ?? []).forEach((entry) => {
      const run = entry.run ?? {};
      const path = entry.file;
      if (entry.schema_version !== 'fde.eval-run/v1') {
        error('LINT-08', `${path}#schema_version`, '运行记录 schema_version 必须为 fde.eval-run/v1');
      }
      requireText(run, 'id', path, 'LINT-08');
      requireText(run, 'started_at', path, 'LINT-08');
      requireText(run.dataset, 'id', `${path}#run.dataset`, 'LINT-08');
      requireText(run.dataset, 'version', `${path}#run.dataset`, 'LINT-08');
      requireText(run.dataset, 'hash', `${path}#run.dataset`, 'LINT-08');
      requireText(run.subject, 'agent_version', `${path}#run.subject`, 'LINT-08');
      requireText(run.subject, 'model', `${path}#run.subject`, 'LINT-08');
      requireText(run.subject, 'prompt_version', `${path}#run.subject`, 'LINT-08');
      requireText(run.subject, 'tool_version', `${path}#run.subject`, 'LINT-08');
      registerDatasetHash(run.dataset?.id, run.dataset?.version, run.dataset?.hash, `${path}#run.dataset`);

      const isCurrentDataset = run.dataset?.hash === evals.hash;
      const gradingType = run.grading?.type ?? (isCurrentDataset ? dataset.grading?.type : undefined);
      const k = Number(run.grading?.k ?? (isCurrentDataset ? datasetK : NaN));
      if (gradingType === 'recall_at_k' && (!Number.isInteger(k) || k < 1)) {
        error('LINT-08', `${path}#run.grading.k`, '运行记录必须保留正整数 Recall k');
      }
      if (!Array.isArray(entry.results)) error('LINT-08', `${path}#results`, '逐题结果必须是数组');
      if (!Array.isArray(entry.failures)) error('LINT-08', `${path}#failures`, '失败列表必须是数组');
      const results = Array.isArray(entry.results) ? entry.results : [];
      const failures = Array.isArray(entry.failures) ? entry.failures : [];
      const metrics = entry.metrics ?? {};
      if (isCurrentDataset && results.length !== evals.cases.length) {
        error('LINT-08', `${path}#results`, `当前题库有 ${evals.cases.length} 题，但运行记录只有 ${results.length} 条逐题结果`);
      }
      const resultIds = new Set();
      const resultById = new Map();
      const isHit = (rank) => Number.isInteger(rank) && rank >= 1 && (!Number.isInteger(k) || rank <= k);
      results.forEach((result, resultIndex) => {
        const resultPath = `${path}#results[${resultIndex}]`;
        requireText(result, 'case_id', resultPath, 'LINT-08');
        if (isCurrentDataset && !caseIds.has(result.case_id)) {
          error('LINT-08', resultPath, `逐题结果引用了当前题库不存在的题目：${String(result.case_id)}`);
        }
        if (resultIds.has(result.case_id)) error('LINT-08', resultPath, `逐题结果重复：${String(result.case_id)}`);
        resultIds.add(result.case_id);
        resultById.set(result.case_id, result);
        if (result.rank !== null && !isHit(result.rank)) {
          error('LINT-08', `${resultPath}.rank`, `排名必须是 null 或 1..${Number.isInteger(k) ? k : 'N'} 的整数`);
        }
        if (!['P0', 'P1', 'P2'].includes(result.severity)) {
          error('LINT-08', `${resultPath}.severity`, `未知严重级别：${String(result.severity)}`);
        }
        const currentCase = isCurrentDataset ? caseById.get(result.case_id) : null;
        if (currentCase?.severity && result.severity !== currentCase.severity) {
          error('LINT-08', `${resultPath}.severity`, '逐题严重级别与冻结题库不一致');
        }
        if (typeof result.latency_ms !== 'number' || !Number.isFinite(result.latency_ms) || result.latency_ms < 0) {
          error('LINT-08', `${resultPath}.latency_ms`, '逐题延迟必须是非负数值');
        }
      });

      if (results.length > 0) {
        if (metrics.cases !== results.length) {
          error('LINT-08', `${path}#metrics.cases`, `声明用例数 ${metrics.cases} 与结果条数 ${results.length} 不一致`);
        }
        const passed = results.filter((item) => isHit(item.rank)).length;
        if (metrics.passed !== passed) {
          error('LINT-08', `${path}#metrics.passed`, `声明通过数 ${metrics.passed} 与结果复算 ${passed} 不一致`);
        }
        if (gradingType === 'recall_at_k') {
          if (typeof metrics.recall_at_k !== 'number') {
            error('LINT-08', `${path}#metrics.recall_at_k`, '检索评测必须记录数值指标 recall_at_k');
          } else if (Math.abs(metrics.recall_at_k - passed / results.length) > 0.001) {
            error('LINT-08', `${path}#metrics.recall_at_k`, 'recall_at_k 无法按有效排名复算');
          }
        }
        if (results.every((item) => typeof item.latency_ms === 'number' && Number.isFinite(item.latency_ms) && item.latency_ms >= 0)) {
          const latencies = results.map((item) => item.latency_ms);
          const expectedLatencies = {
            latency_p50_ms: percentile(latencies, 0.5),
            latency_p95_ms: percentile(latencies, 0.95),
            latency_max_ms: Math.max(...latencies),
          };
          Object.entries(expectedLatencies).forEach(([key, expected]) => {
            if (metrics[key] !== expected) error('LINT-08', `${path}#metrics.${key}`, `声明值 ${metrics[key]} 与逐题复算值 ${expected} 不一致`);
          });
        }
      }

      const actualFailureIds = new Set(results.filter((item) => item.rank === null).map((item) => item.case_id));
      const declaredFailureIds = new Set();
      failures.forEach((failure, failureIndex) => {
        const failurePath = `${path}#failures[${failureIndex}]`;
        if (declaredFailureIds.has(failure.case_id)) error('LINT-08', failurePath, `失败记录重复：${String(failure.case_id)}`);
        declaredFailureIds.add(failure.case_id);
        if (!actualFailureIds.has(failure.case_id)) {
          error('LINT-08', failurePath, `失败记录与逐题未命中集合不一致：${String(failure.case_id)}`);
        }
        const result = resultById.get(failure.case_id);
        const currentCase = isCurrentDataset ? caseById.get(failure.case_id) : null;
        if (!['P0', 'P1', 'P2'].includes(failure.severity)) {
          error('LINT-08', `${failurePath}.severity`, `未知严重级别：${String(failure.severity)}`);
        }
        if (result?.severity && failure.severity !== result.severity) {
          error('LINT-08', `${failurePath}.severity`, '失败严重级别与逐题结果不一致');
        }
        if (currentCase?.severity && failure.severity !== currentCase.severity) {
          error('LINT-08', `${failurePath}.severity`, '失败严重级别与冻结题库不一致');
        }
        const expectedCluster = result?.cluster ?? currentCase?.cluster;
        if (expectedCluster !== undefined && failure.cluster !== expectedCluster) {
          error('LINT-08', `${failurePath}.cluster`, `失败聚类应为 ${expectedCluster}`);
        }
      });
      actualFailureIds.forEach((caseId) => {
        if (!declaredFailureIds.has(caseId)) error('LINT-08', `${path}#failures`, `逐题结果中的未命中 ${caseId} 未登记到 failures`);
      });
    });

    if (gateStatusMap.get('gate.scenario-dev.eval-baseline') === 'passed') {
      const hasCurrentBaseline = (evals.runs ?? []).some((entry) => entry.run?.purpose === 'baseline' && entry.run?.dataset?.hash === evals.hash);
      if (!hasCurrentBaseline) error('LINT-08', 'evals/runs', '基线关卡已通过，但当前冻结题库没有 purpose=baseline 的运行');
    }

    if (recentRun && recentRun.run?.dataset?.hash !== evals.hash) {
      error('LINT-08', recentRun.file, '最新运行记录的数据集 hash 与当前题库不一致', '改题后必须重跑并升版本');
    }
    if (recentRun && String(recentRun.run?.dataset?.version ?? '') !== String(dataset.version ?? '')) {
      error('LINT-08', recentRun.file, '最新运行记录的数据集版本与当前题库不一致');
    }
    if (recentRun && recentRun.run?.dataset?.id !== dataset.id) {
      error('LINT-08', recentRun.file, '最新运行记录的数据集 id 与当前题库不一致');
    }
    if (recentRun) {
      ['agent_version', 'model', 'prompt_version', 'tool_version'].forEach((key) => {
        if (isText(evals.subject?.[key]) && recentRun.run?.subject?.[key] !== evals.subject[key]) {
          error('LINT-08', recentRun.file, `当前 ${key} 已变化，必须重新执行评测`, '不要用旧版本运行证明新版本质量');
        }
      });
    }
  }

  const p0FailuresFor = (entry) => {
    const currentCases = new Map((evals?.cases ?? []).map((item) => [item.id, item]));
    const results = Array.isArray(entry?.results) ? entry.results : [];
    const failures = Array.isArray(entry?.failures) ? entry.failures : [];
    const derived = results
      .filter((item) => item.rank === null && item.severity === 'P0')
      .map((item) => ({ ...item, cluster: item.cluster ?? currentCases.get(item.case_id)?.cluster }));
    const declared = failures.filter((item) => item.severity === 'P0' && !derived.some((result) => result.case_id === item.case_id));
    return [...derived, ...declared];
  };

  // LINT-09：验收目标与评测口径一致
  const boundTargets = isObject(acceptance)
    ? (Array.isArray(acceptance.targets) ? acceptance.targets : []).filter((target) => isText(target?.eval_metric))
    : [];
  if (!evals) {
    boundTargets.forEach((target) => {
      error('LINT-09', `acceptance.targets.${target.metric}`, '绑定了评测指标，但项目没有评测集与运行记录');
    });
  }
  if (isObject(acceptance) && evals) {
    const metrics = recentRun?.metrics ?? {};
    boundTargets.forEach((target) => {
      if (!recentRun) {
        error('LINT-09', `acceptance.targets.${target.metric}`, '绑定了评测指标，但没有任何运行记录');
        return;
      }
      if (typeof metrics[target.eval_metric] !== 'number') {
        error('LINT-09', `acceptance.targets.${target.metric}`, `最新运行记录中不存在指标 ${target.eval_metric}`);
      }
      if (target.eval_metric === 'recall_at_k') {
        const actualK = Number(recentRun.run?.grading?.k ?? evals.dataset?.grading?.k);
        if (!Number.isInteger(target.eval_k) || target.eval_k !== actualK) {
          error('LINT-09', `acceptance.targets.${target.metric}.eval_k`, `验收口径 Recall@${target.eval_k ?? '未填'} 与最新运行 Recall@${actualK} 不一致`);
        }
      }
    });

    if (gateStatusMap.get('gate.field-validation.eval-pass') === 'passed') {
      if (!recentRun) {
        error('LINT-09', 'evals/runs', '评测达标关卡已通过，但没有运行记录');
      } else {
        const criticalMap = Array.isArray(acceptance.critical_error_map) ? acceptance.critical_error_map : [];
        (acceptance.critical_errors ?? []).forEach((criticalError) => {
          const mapping = criticalMap.find((item) => item.error === criticalError);
          if (!mapping || !Array.isArray(mapping.clusters) || mapping.clusters.length === 0) {
            error('LINT-09', 'acceptance.critical_error_map', `关键错误「${criticalError}」未映射到失败聚类`);
          }
        });
        const mappedClusters = new Set(criticalMap.flatMap((item) => item.clusters ?? []));
        const p0 = p0FailuresFor(recentRun);
        if (p0.length > 0) {
          error('LINT-09', recentRun.file, `仍有 ${p0.length} 个 P0 失败，不能通过评测达标关卡`);
        }
        p0.forEach((failure) => {
          if (failure.cluster && !mappedClusters.has(failure.cluster)) {
            error('LINT-09', recentRun.file, `P0 失败聚类 ${failure.cluster} 未映射到任何关键错误`);
          }
        });
        boundTargets.forEach((target) => {
          const value = metrics[target.eval_metric];
          if (typeof value !== 'number') return;
          const satisfied = target.direction === 'at-most' ? value <= target.target : value >= target.target;
          if (!satisfied) {
            error(
              'LINT-09',
              recentRun.file,
              `指标 ${target.eval_metric}=${value} 未达到验收目标（${target.direction} ${target.target}），关卡却已标为通过`
            );
          }
        });
      }
    }
  }

  // LINT-10：发布回归
  if (gateStatusMap.get('gate.launch.regression') === 'passed') {
    if (!isText(engagement.release_version)) {
      error('LINT-10', 'release_version', '上线回归关卡通过前必须声明 release_version');
    }
    ['agent_version', 'model', 'prompt_version', 'tool_version'].forEach((key) => {
      if (!isText(evals?.subject?.[key])) error('LINT-10', `evals.subject.${key}`, '上线前必须声明完整的当前版本指纹');
    });
    const regressions = (evals?.runs ?? []).filter((entry) => entry.run?.purpose === 'regression');
    if (regressions.length === 0) {
      error('LINT-10', 'evals/runs', '上线回归关卡已通过，但没有 purpose=regression 的运行记录');
    } else {
      const last = regressions[regressions.length - 1];
      if (recentRun && last.run?.id !== recentRun.run?.id) {
        error('LINT-10', last.file, '回归之后又有新的运行记录，必须用当前最新版本重新执行发布回归');
      }
      if (last.run?.dataset?.hash !== evals?.hash) {
        error('LINT-10', last.file, '回归运行使用的题库与当前题库不一致');
      }
      ['agent_version', 'model', 'prompt_version', 'tool_version'].forEach((key) => {
        if (isText(evals?.subject?.[key]) && last.run?.subject?.[key] !== evals.subject[key]) {
          error('LINT-10', last.file, `回归 ${key} 与当前版本不一致`);
        }
      });
      const p0 = p0FailuresFor(last);
      if (p0.length > 0) error('LINT-10', last.file, '回归运行存在 P0 失败，不能通过上线关卡');
      if (isText(engagement.release_version) && last.run?.subject?.agent_version !== engagement.release_version) {
        error('LINT-10', last.file, `回归版本 ${last.run?.subject?.agent_version} 与发布版本 ${engagement.release_version} 不一致`);
      }
      boundTargets.forEach((target) => {
        const value = last.metrics?.[target.eval_metric];
        if (typeof value !== 'number') {
          error('LINT-10', last.file, `回归运行缺少验收指标 ${target.eval_metric}`);
          return;
        }
        const satisfied = target.direction === 'at-most' ? value <= target.target : value >= target.target;
        if (!satisfied) error('LINT-10', last.file, `回归指标 ${target.eval_metric}=${value} 未达到验收目标 ${target.target}`);
      });

      const lastIndex = (evals?.runs ?? []).indexOf(last);
      const previous = (evals?.runs ?? []).slice(0, Math.max(lastIndex, 0)).reverse()
        .find((entry) => entry.run?.dataset?.hash === last.run?.dataset?.hash);
      if (!previous) {
        error('LINT-10', last.file, '没有同一题库的上一次运行，无法证明发布回归无回退');
      } else {
        const k = Number(last.run?.grading?.k ?? evals?.dataset?.grading?.k);
        const previousK = Number(previous.run?.grading?.k ?? k);
        const hit = (rank, limit) => Number.isInteger(rank) && rank >= 1 && (!Number.isInteger(limit) || rank <= limit);
        const afterResults = new Map((last.results ?? []).map((item) => [item.case_id, item]));
        const regressed = (previous.results ?? []).filter((item) => {
          const after = afterResults.get(item.case_id);
          return hit(item.rank, previousK) && !hit(after?.rank, k);
        });
        if (regressed.length > 0) {
          error('LINT-10', last.file, `发布回归有 ${regressed.length} 题从命中变为未命中：${regressed.map((item) => item.case_id).join('、')}`);
        }
      }
    }
  }

  // 结论与出处
  if (!Array.isArray(engagement.claims)) {
    error('LINT-03', 'claims', 'claims 必须是数组');
  } else {
    engagement.claims.forEach((claim, claimIndex) => {
      const path = `claims[${claimIndex}]`;
      if (!isObject(claim)) {
        error('LINT-03', path, '结论必须是对象');
        return;
      }
      requireText(claim, 'id', path, 'LINT-03');
      requireText(claim, 'statement', path, 'LINT-03');
      requireText(claim, 'owner', path, 'LINT-03');
      requireText(claim, 'captured_at', path, 'LINT-03');
      const type = requireText(claim, 'type', path, 'LINT-03');
      if (type && !CLAIM_TYPES.has(type)) {
        error('LINT-03', `${path}.type`, `未知结论类型：${type}`, `可选值：${[...CLAIM_TYPES].join(', ')}`);
      }
      if (claim.stage !== undefined) checkRef(claim.stage, 'stage', `${path}.stage`, '阶段', 'LINT-03');

      if (claim.metric !== undefined) {
        checkRef(claim.metric, 'metric', `${path}.metric`, '指标', 'LINT-03');
        const definition = isText(claim.metric) ? index.metric.get(claim.metric) : null;
        if (typeof claim.value !== 'number') {
          error('LINT-03', `${path}.value`, '带指标的结论必须提供数字 value');
        }
        if (definition && isText(claim.unit) && claim.unit !== definition.unit) {
          error('LINT-03', `${path}.unit`, `单位与指标定义不一致：期望 ${definition.unit}，实际 ${claim.unit}`);
        }
        if (definition?.formula && typeof claim.value === 'number') {
          compareMetricValue(claim.metric, claim.value, `${path}.value`);
        }
      }

      if (!isObject(claim.source)) {
        error('LINT-03', `${path}.source`, '结论缺少来源对象');
        return;
      }
      const resolved = checkEvidenceRefs(claim.source.evidence, `${path}.source.evidence`, 'LINT-03');
      if (!isText(claim.source.quote)) {
        error('LINT-03', `${path}.source.quote`, '结论缺少原文引用');
        return;
      }
      if (resolved.length === 0) return;
      const quote = normalizeText(claim.source.quote);
      let hasQuotes = false;
      let matched = false;
      resolved.forEach((item) => {
        const quotes = item.fields?.quotes;
        if (Array.isArray(quotes) && quotes.length > 0) {
          hasQuotes = true;
          if (quotes.some((candidate) => normalizeText(candidate).includes(quote))) {
            matched = true;
          }
        }
      });
      if (hasQuotes && !matched) {
        error('LINT-03', `${path}.source.quote`, '引文在来源证据中定位不到', '核对原文或更新引用');
      }
      if (!hasQuotes) {
        warn('LINT-03', `${path}.source.quote`, '来源证据未提供可核对的引文', '在证据 fields.quotes 中保留原文');
      }
    });
  }

  return findings;
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

function parseArgs(argv) {
  const options = {
    file: 'data/method-pack.yaml',
    engagement: null,
    evidence: null,
    all: false,
    json: false,
    expectFail: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--file') {
      options.file = argv[index + 1];
      index += 1;
    } else if (arg === '--engagement') {
      options.engagement = argv[index + 1];
      index += 1;
    } else if (arg === '--evidence') {
      options.evidence = argv[index + 1];
      index += 1;
    } else if (arg === '--all') {
      options.all = true;
    } else if (arg === '--json') {
      options.json = true;
    } else if (arg === '--expect-fail') {
      options.expectFail = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：node scripts/lint.mjs [--file <pack>] [--all] [--engagement <path>] [--evidence <path>] [--json] [--expect-fail]');
      process.exit(0);
    } else {
      console.error(`未知参数：${arg}`);
      process.exit(2);
    }
  }
  if (!options.file || !options.engagement && options.engagement !== null) {
    console.error('--file 与 --engagement 需要路径');
    process.exit(2);
  }
  if (options.all && options.engagement) {
    console.error('--all 与 --engagement 不能同时使用');
    process.exit(2);
  }
  return options;
}

async function loadYaml(filePath) {
  const text = await readFile(filePath, 'utf8');
  return YAML.parse(text);
}

async function discoverEngagements() {
  const root = resolve(process.cwd(), 'data/engagements');
  if (!existsSync(root)) return [];
  const entries = await readdir(root, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => join('data/engagements', entry.name, 'engagement.yaml'))
    .filter((relative) => existsSync(resolve(process.cwd(), relative)));
}

function summarize(findings) {
  return {
    errors: findings.filter((finding) => finding.severity === 'error').length,
    warnings: findings.filter((finding) => finding.severity === 'warning').length,
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const packPath = resolve(process.cwd(), options.file);
  const results = [];

  let packDoc;
  try {
    packDoc = await loadYaml(packPath);
  } catch (error) {
    console.error(`无法读取或解析方法包 ${options.file}：${error.message}`);
    process.exit(2);
  }

  results.push({ file: options.file, kind: 'pack', findings: lintPack(packDoc, options.file) });

  const engagementFiles = options.all
    ? await discoverEngagements()
    : options.engagement
      ? [options.engagement]
      : [];

  for (const engagementFile of engagementFiles) {
    const engagementPath = resolve(process.cwd(), engagementFile);
    let engagementDoc;
    try {
      engagementDoc = await loadYaml(engagementPath);
    } catch (error) {
      console.error(`无法读取或解析项目实例 ${engagementFile}：${error.message}`);
      process.exit(2);
    }
    const evidencePath = options.evidence
      ? resolve(process.cwd(), options.evidence)
      : join(dirname(engagementPath), 'evidence', 'index.yaml');
    let evidenceDoc = null;
    if (existsSync(evidencePath)) {
      try {
        evidenceDoc = await loadYaml(evidencePath);
      } catch (error) {
        console.error(`无法读取或解析证据索引 ${evidencePath}：${error.message}`);
        process.exit(2);
      }
    }
    const findings = lintEngagement(engagementDoc, evidenceDoc, packDoc, {
      baseDir: evidenceDoc ? dirname(evidencePath) : dirname(engagementPath),
      evals: await loadEvals(dirname(engagementPath)),
    });
    results.push({ file: engagementFile, kind: 'engagement', findings });
  }

  const allFindings = results.flatMap((result) => result.findings);
  const summary = summarize(allFindings);

  if (options.json) {
    console.log(JSON.stringify({
      pack: options.file,
      results: results.map((result) => ({ file: result.file, kind: result.kind, summary: summarize(result.findings), findings: result.findings })),
      summary,
    }, null, 2));
  } else {
    console.log('FDE delivery lint (LINT-01/02/03/04/05/06/07/08/09/10)');
    results.forEach((result) => {
      console.log(`\n== ${result.kind}: ${result.file} ==`);
      if (result.findings.length === 0) {
        console.log('ok');
        return;
      }
      result.findings.forEach((finding) => {
        const tag = finding.severity === 'error' ? 'ERROR' : 'WARN ';
        const hint = finding.fix_hint ? ` (${finding.fix_hint})` : '';
        console.log(`${tag} ${finding.rule_id} ${finding.path}: ${finding.message}${hint}`);
      });
    });
    console.log(`\n${summary.errors} error(s), ${summary.warnings} warning(s)`);
  }

  if (options.expectFail) {
    process.exit(summary.errors > 0 ? 0 : 1);
  }
  process.exit(summary.errors > 0 ? 1 : 0);
}

const entryPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (entryPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(2);
  });
}
