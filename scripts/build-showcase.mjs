import { copyFile, lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import YAML from 'yaml';

const AUDIENCES = new Set(['client', 'public']);
const ARTIFACT_TYPES = new Set(['report', 'image', 'pdf', 'video', 'link']);
const LOCAL_EXTENSIONS = {
  report: new Set(['.md']),
  image: new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']),
  pdf: new Set(['.pdf']),
  video: new Set(['.mp4']),
};
const SHOWCASE_SCHEMA_VERSION = 'fde.showcase/v1';
const DEMO_NOTICE = '本展示仅包含虚构演示内容，不构成也不应被引用为任何真实客户、真实项目、交付质量或生产效果的证据。';

function assertAudience(audience) {
  if (!AUDIENCES.has(audience)) {
    throw new TypeError('audience 必须是 client 或 public');
  }
  return audience;
}

function publicText(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return String(value);
  return '';
}

function escapeText(value) {
  return publicText(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('=', '&#61;');
}

function escapeAttribute(value) {
  return publicText(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeArtifactUrl(value) {
  if (typeof value !== 'string') return null;
  const url = value.trim();
  if (!url || /[\u0000-\u0020\u007f]/.test(url)) return null;

  if (/^https:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
      if (parsed.pathname.toLowerCase().includes('/api')) return null;
      return url;
    } catch {
      return null;
    }
  }

  // Only relative paths are accepted besides HTTPS. In particular, protocol-
  // relative URLs, absolute paths, traversal and non-HTTPS schemes are omitted.
  if (
    /^[a-z][a-z\d+.-]*:/i.test(url)
    || url.startsWith('/')
    || url.startsWith('\\')
    || url.includes('\\')
  ) {
    return null;
  }

  const pathPart = url.split('#', 1)[0].split('?', 1)[0];
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathPart);
  } catch {
    return null;
  }
  if (
    !decodedPath
    || decodedPath.startsWith('/')
    || decodedPath.includes('\\')
    || /[\u0000-\u001f\u007f]/.test(decodedPath)
    || decodedPath.split('/').some((segment) => segment === '.' || segment === '..')
    || decodedPath.toLowerCase().split('/').includes('api')
  ) {
    return null;
  }

  return url;
}

function privacyNotice(audience) {
  const label = audience === 'client' ? '客户' : '公众';
  return `本页面为只读静态展示，已按${label}受众移除个人隐私、敏感配置与密钥；无密码保护、无有效期限制、无访问撤销能力。任何获得展示文件或链接的人均可查看，请在分享前确认内容适合相应受众。`;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function publicValue(value) {
  if (value === null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'boolean') return value;
  return null;
}

function showcaseConfiguration(record, audience) {
  if (!isObject(record.showcase) || !isObject(record.showcase[audience])) return {};
  return record.showcase[audience];
}

function createEngagementSummary(record) {
  const source = isObject(record.engagement) ? record.engagement : {};
  const isDemo = source.is_demo === true;

  return {
    id: publicText(source.id),
    name: publicText(source.name),
    client: publicText(source.client),
    industry: publicText(source.industry),
    status: publicText(source.status),
    is_demo: isDemo,
    summary: publicText(source.summary),
    started_at: publicText(source.started_at),
    completed_at: publicText(source.completed_at),
    demo_notice: isDemo ? publicText(source.demo_notice) || DEMO_NOTICE : '',
  };
}

function createSummary(record, audience) {
  const configuration = showcaseConfiguration(record, audience);
  return Object.hasOwn(configuration, 'summary')
    ? publicText(configuration.summary)
    : publicText(record.summary);
}

function normalizeHighlights(source) {
  if (!Array.isArray(source)) return [];
  return source
    .map((highlight) => ({
      text: typeof highlight === 'string' ? highlight : publicText(highlight?.text),
    }))
    .filter((highlight) => highlight.text.length > 0);
}

function createHighlights(record, audience) {
  const configuration = showcaseConfiguration(record, audience);
  return normalizeHighlights(
    Object.hasOwn(configuration, 'highlights') ? configuration.highlights : record.highlights,
  );
}

function createLegacyArtifacts(record) {
  if (!Array.isArray(record.artifacts)) return [];
  return record.artifacts.flatMap((artifact) => {
    if (!isObject(artifact)) return [];
    const type = publicText(artifact.type);
    const url = safeArtifactUrl(artifact.url);
    if (!ARTIFACT_TYPES.has(type) || !url) return [];
    return [{
      id: publicText(artifact.id),
      type,
      title: publicText(artifact.title),
      url,
      description: publicText(artifact.description),
    }];
  });
}

function itemIncludesAudience(item, audience) {
  if (!Object.hasOwn(item, 'audiences')) return audience === 'client';
  return Array.isArray(item.audiences) && item.audiences.includes(audience);
}

function safeAssetId(value) {
  const normalized = publicText(value)
    .replaceAll(/[^A-Za-z0-9_-]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .slice(0, 80);
  return normalized || 'item';
}

function validateLocalItemReference(item, type) {
  if (type === 'link' || !LOCAL_EXTENSIONS[type]) {
    throw new Error('showcase item 的本地 path 仅支持 report、image、pdf、video 类型');
  }
  if (typeof item.path !== 'string' || !item.path.trim()) {
    throw new Error('showcase item path 必须是 engagement 目录内的文件路径');
  }
  const sourcePath = item.path.trim();
  if (
    isAbsolute(sourcePath)
    || /^[a-z][a-z\d+.-]*:/i.test(sourcePath)
    || /[\u0000-\u001f\u007f]/.test(sourcePath)
    || sourcePath.replaceAll('\\', '/').split('/').includes('..')
  ) {
    throw new Error('showcase item path 必须位于 engagement 目录内');
  }
  const extension = extname(sourcePath).toLowerCase();
  if (!LOCAL_EXTENSIONS[type].has(extension)) {
    throw new Error(`showcase item 文件扩展名不适用于 ${type}`);
  }
  return { sourcePath, extension };
}

function safeHttpsUrl(value) {
  const url = safeArtifactUrl(value);
  return url && /^https:\/\//i.test(url) ? url : null;
}

function createShowcaseArtifactEntries(record, audience) {
  if (!isObject(record.showcase)) {
    return createLegacyArtifacts(record).map((artifact) => ({ artifact, localPath: null }));
  }
  if (!Array.isArray(record.showcase.items)) return [];

  const entries = [];
  const usedAssetNames = new Set();
  for (const item of record.showcase.items) {
    if (!isObject(item) || !itemIncludesAudience(item, audience)) continue;
    const type = publicText(item.type);
    if (!ARTIFACT_TYPES.has(type)) throw new Error('showcase item type 不受支持');

    const hasPath = Object.hasOwn(item, 'path');
    const hasUrl = Object.hasOwn(item, 'url');
    if (hasPath === hasUrl) {
      throw new Error('showcase item 必须且只能指定 path 或 HTTPS url 之一');
    }

    let url;
    let localPath = null;
    if (hasPath) {
      const local = validateLocalItemReference(item, type);
      localPath = local.sourcePath;
      const baseId = safeAssetId(item.id);
      let assetName = `${baseId}${local.extension}`;
      let suffix = 2;
      while (usedAssetNames.has(assetName)) {
        assetName = `${baseId}-${suffix}${local.extension}`;
        suffix += 1;
      }
      usedAssetNames.add(assetName);
      url = `assets/${assetName}`;
    } else {
      url = safeHttpsUrl(item.url);
      if (!url) throw new Error('showcase item url 必须是安全 HTTPS 链接');
    }

    entries.push({
      artifact: {
        id: publicText(item.id),
        type,
        title: publicText(item.title),
        url,
        description: publicText(item.description),
      },
      localPath,
    });
  }
  return entries;
}

function createStages(record) {
  if (!Array.isArray(record.stages)) return [];
  return record.stages.flatMap((stage) => {
    if (!isObject(stage)) return [];
    return [{ id: publicText(stage.id), status: publicText(stage.status) }];
  });
}

function createAcceptance(record) {
  const source = isObject(record.acceptance) ? record.acceptance : {};
  return {
    criteria_version: publicText(source.criteria_version),
    locked_at: publicText(source.locked_at),
    targets: Array.isArray(source.targets) ? source.targets.flatMap((target) => {
      if (!isObject(target)) return [];
      return [{
        metric: publicText(target.metric),
        unit: publicText(target.unit),
        baseline: publicValue(target.baseline),
        target: publicValue(target.target),
        direction: publicText(target.direction),
        eval_metric: publicText(target.eval_metric),
        eval_k: publicValue(target.eval_k),
      }];
    }) : [],
  };
}

function createMetrics(record) {
  if (!Array.isArray(record.metric_values)) return [];
  return record.metric_values.flatMap((metric) => {
    if (!isObject(metric)) return [];
    return [{
      metric: publicText(metric.metric),
      value: publicValue(metric.value),
      unit: publicText(metric.unit),
      captured_at: publicText(metric.captured_at),
    }];
  });
}

function makeShowcaseSnapshot(record, audience, artifactEntries) {
  const publicConfiguration = showcaseConfiguration(record, 'public');
  const includeForAudience = (key) => audience === 'client' || publicConfiguration[key] === true;
  const includeStages = Array.isArray(record.stages) && includeForAudience('include_stages');
  const includeAcceptance = isObject(record.acceptance) && includeForAudience('include_acceptance');
  const includeMetrics = Array.isArray(record.metric_values) && includeForAudience('include_metrics');
  const isDemo = isObject(record.engagement) && record.engagement.is_demo === true;

  // Every published property is explicitly selected. Internal copy-plan paths
  // stay in artifactEntries and never become part of the snapshot.
  return {
    schema_version: SHOWCASE_SCHEMA_VERSION,
    audience,
    engagement: createEngagementSummary(record),
    summary: createSummary(record, audience),
    highlights: createHighlights(record, audience),
    artifacts: artifactEntries.map(({ artifact }) => ({
      id: artifact.id,
      type: artifact.type,
      title: artifact.title,
      url: artifact.url,
      description: artifact.description,
    })),
    ...(includeStages ? { stages: createStages(record) } : {}),
    ...(includeAcceptance ? { acceptance: createAcceptance(record) } : {}),
    ...(includeMetrics ? { metrics: createMetrics(record) } : {}),
    privacy_notice: privacyNotice(audience),
    ...(isDemo ? { demo_notice: DEMO_NOTICE } : {}),
  };
}

export function createShowcaseSnapshot(record, audience) {
  assertAudience(audience);
  if (!isObject(record)) throw new TypeError('record 必须是 engagement 对象');
  return makeShowcaseSnapshot(record, audience, createShowcaseArtifactEntries(record, audience));
}

function externalLinkAttributes(url) {
  return /^https:\/\//i.test(url) ? ' target="_blank" rel="noopener noreferrer"' : '';
}

function renderArtifact(artifact) {
  if (!artifact || typeof artifact !== 'object' || Array.isArray(artifact)) return '';
  const type = publicText(artifact.type);
  const url = safeArtifactUrl(artifact.url);
  if (!ARTIFACT_TYPES.has(type) || !url) return '';

  const title = publicText(artifact.title) || '未命名展示材料';
  const description = publicText(artifact.description);
  const escapedUrl = escapeAttribute(url);
  const linkAttributes = externalLinkAttributes(url);
  let content = '';

  if (type === 'image') {
    content = `<img class="artifact-image" src="${escapedUrl}" alt="${escapeText(title)}" loading="lazy">`;
  } else if (type === 'video') {
    content = `<video class="artifact-video" src="${escapedUrl}" controls preload="metadata">您的浏览器不支持原生视频播放。</video>`;
  } else {
    const labels = { report: '查看报告', pdf: '查看 PDF', link: '打开参考链接' };
    content = `<p><a class="artifact-link" href="${escapedUrl}"${linkAttributes}>${labels[type]}</a></p>`;
  }

  return `<article class="artifact"><h3>${escapeText(title)}</h3>${description ? `<p>${escapeText(description)}</p>` : ''}${content}</article>`;
}

function renderStages(stages) {
  if (!Array.isArray(stages) || stages.length === 0) return '';
  const rows = stages.flatMap((stage) => {
    if (!isObject(stage)) return [];
    return [`<li><strong>${escapeText(stage.id)}</strong><span>${escapeText(stage.status)}</span></li>`];
  });
  return rows.length
    ? `<section aria-labelledby="stages-title"><h2 id="stages-title">阶段状态</h2><ul class="stage-list">${rows.join('')}</ul></section>`
    : '';
}

function renderAcceptance(acceptance) {
  if (!isObject(acceptance) || !Array.isArray(acceptance.targets) || acceptance.targets.length === 0) return '';
  const rows = acceptance.targets.flatMap((target) => {
    if (!isObject(target)) return [];
    return [`<tr><td>${escapeText(target.metric)}</td><td>${escapeText(target.unit)}</td><td>${escapeText(target.baseline)}</td><td>${escapeText(target.target)}</td><td>${escapeText(target.direction)}</td><td>${escapeText(target.eval_metric)}</td><td>${escapeText(target.eval_k)}</td></tr>`];
  });
  return `<section aria-labelledby="acceptance-title"><h2 id="acceptance-title">验收目标</h2><p>标准版本：${escapeText(acceptance.criteria_version)}；锁定日期：${escapeText(acceptance.locked_at)}</p><div class="table-wrap"><table><thead><tr><th>指标</th><th>单位</th><th>基线</th><th>目标</th><th>方向</th><th>评测指标</th><th>评测 K</th></tr></thead><tbody>${rows.join('')}</tbody></table></div></section>`;
}

function renderMetrics(metrics) {
  if (!Array.isArray(metrics) || metrics.length === 0) return '';
  const rows = metrics.flatMap((metric) => {
    if (!isObject(metric)) return [];
    return [`<tr><td>${escapeText(metric.metric)}</td><td>${escapeText(metric.value)}</td><td>${escapeText(metric.unit)}</td><td>${escapeText(metric.captured_at)}</td></tr>`];
  });
  return rows.length
    ? `<section aria-labelledby="metrics-title"><h2 id="metrics-title">指标快照</h2><div class="table-wrap"><table><thead><tr><th>指标</th><th>数值</th><th>单位</th><th>采集日期</th></tr></thead><tbody>${rows.join('')}</tbody></table></div></section>`
    : '';
}

export function renderShowcase(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    throw new TypeError('snapshot 必须是展示快照对象');
  }
  assertAudience(snapshot.audience);

  const engagement = isObject(snapshot.engagement) ? snapshot.engagement : {};
  const isDemo = engagement.is_demo === true;
  const name = publicText(engagement.name) || '交付展示';
  const highlights = Array.isArray(snapshot.highlights)
    ? snapshot.highlights.map((highlight) => publicText(highlight?.text)).filter(Boolean)
    : [];
  const artifacts = Array.isArray(snapshot.artifacts)
    ? snapshot.artifacts.map(renderArtifact).filter(Boolean)
    : [];
  const metadata = [
    ['客户', engagement.client],
    ['行业', engagement.industry],
    ['状态', engagement.status],
    ['开始日期', engagement.started_at],
    ['完成日期', engagement.completed_at],
  ].filter(([, value]) => publicText(value));

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${escapeText(name)}</title>
  <style>
    :root { color: #172033; background: #f4f6fa; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; line-height: 1.65; }
    * { box-sizing: border-box; }
    body { margin: 0; }
    main { width: min(100% - 2rem, 68rem); margin: 0 auto; padding: 2.5rem 0 4rem; }
    header, section, .notice { margin-bottom: 1.5rem; padding: clamp(1rem, 3vw, 2rem); background: #fff; border: 1px solid #dfe4ec; border-radius: 1rem; }
    h1, h2, h3, p { overflow-wrap: anywhere; }
    h1 { margin-top: 0; font-size: clamp(1.75rem, 5vw, 2.75rem); line-height: 1.2; }
    h2 { font-size: 1.35rem; }
    h3 { font-size: 1.1rem; }
    dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: .75rem 1.5rem; }
    dt { color: #526078; font-size: .9rem; }
    dd { margin: 0; }
    ul { padding-left: 1.25rem; }
    .artifacts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: 1rem; }
    .artifact { min-width: 0; padding: 1rem; border: 1px solid #dfe4ec; border-radius: .75rem; }
    .artifact-image, .artifact-video { display: block; width: 100%; max-width: 100%; height: auto; border-radius: .5rem; }
    .artifact-video { aspect-ratio: 16 / 9; background: #111; }
    .artifact-link { color: #075ea8; text-decoration-thickness: .1em; text-underline-offset: .2em; }
    .notice { border-left: .3rem solid #526078; }
    .notice.demo { border-left-color: #9a5b00; }
    .label { display: block; margin-bottom: .35rem; color: #526078; font-size: .85rem; font-weight: 700; letter-spacing: .06em; }
    .stage-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); gap: .75rem; padding: 0; list-style: none; }
    .stage-list li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .5rem; padding: .75rem; border: 1px solid #dfe4ec; border-radius: .5rem; }
    .table-wrap { max-width: 100%; overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: .9rem; }
    th, td { padding: .65rem; border-bottom: 1px solid #dfe4ec; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
    th { color: #526078; white-space: nowrap; }
    @media (max-width: 40rem) {
      main { width: min(100% - 1rem, 68rem); padding-top: .5rem; }
      header, section, .notice { border-radius: .75rem; }
      dl { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <main>
    <header>
      <span class="label">${isDemo ? '虚构演示 · ' : '只读展示 · '}${snapshot.audience === 'client' ? '客户受众' : '公众受众'}</span>
      <h1>${escapeText(name)}</h1>
      <p>${escapeText(snapshot.summary || engagement.summary)}</p>
      <dl>${metadata.map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeText(value)}</dd></div>`).join('')}</dl>
    </header>
    <aside class="notice" aria-label="隐私声明"><strong>隐私声明</strong><p>${escapeText(snapshot.privacy_notice || privacyNotice(snapshot.audience))}</p></aside>
    ${isDemo ? `<aside class="notice demo" aria-label="演示声明"><strong>演示声明</strong><p>${escapeText(snapshot.demo_notice || DEMO_NOTICE)}</p></aside>` : ''}
    ${highlights.length ? `<section aria-labelledby="highlights-title"><h2 id="highlights-title">展示亮点</h2><ul>${highlights.map((highlight) => `<li>${escapeText(highlight)}</li>`).join('')}</ul></section>` : ''}
    ${renderStages(snapshot.stages)}
    ${renderAcceptance(snapshot.acceptance)}
    ${renderMetrics(snapshot.metrics)}
    <section aria-labelledby="artifacts-title"><h2 id="artifacts-title">展示材料</h2><div class="artifacts">${artifacts.join('')}</div></section>
  </main>
</body>
</html>`;
}

function isPathInside(parent, candidate) {
  const fromParent = relative(parent, candidate);
  return fromParent !== ''
    && fromParent !== '..'
    && !fromParent.startsWith(`..${sep}`)
    && !isAbsolute(fromParent);
}

function resolveEngagementPath(root, engagement) {
  if (typeof engagement !== 'string' || !engagement.trim()) {
    throw new TypeError('engagement 必须是 engagement.yaml 相对路径或 slug');
  }
  const reference = engagement.trim();
  const isSlug = !isAbsolute(reference)
    && !reference.includes('/')
    && !reference.includes('\\')
    && !reference.toLowerCase().endsWith('.yaml');
  let candidate;
  if (isSlug) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(reference) || reference === '.' || reference === '..') {
      throw new Error('engagement slug 格式不安全');
    }
    candidate = resolve(root, 'data', 'engagements', reference, 'engagement.yaml');
  } else {
    candidate = resolve(root, reference);
  }
  if (!isPathInside(root, candidate)) throw new Error('engagement 路径必须位于 root 内');
  return candidate;
}

async function validateLocalSources(entries, engagementDirectory) {
  const localEntries = entries.filter((entry) => entry.localPath !== null);
  if (localEntries.length === 0) return [];
  const engagementRealPath = await realpath(engagementDirectory);
  const validated = [];

  // Validate every selected source before writing any audience output.
  for (const entry of localEntries) {
    const sourcePath = resolve(engagementDirectory, entry.localPath);
    if (!isPathInside(engagementDirectory, sourcePath)) {
      throw new Error('showcase 本地文件路径必须位于 engagement 目录内');
    }
    let sourceStat;
    try {
      sourceStat = await lstat(sourcePath);
    } catch (error) {
      if (error?.code === 'ENOENT') throw new Error('showcase 本地文件不存在');
      throw error;
    }
    if (!sourceStat.isFile() || sourceStat.isSymbolicLink()) {
      throw new Error('showcase 本地来源必须是非符号链接的普通文件');
    }
    const sourceRealPath = await realpath(sourcePath);
    if (!isPathInside(engagementRealPath, sourceRealPath)) {
      throw new Error('showcase 本地文件真实路径必须位于 engagement 目录内');
    }
    validated.push({ assetName: entry.artifact.url.slice('assets/'.length), sourceRealPath });
  }
  return validated;
}

async function ensureRealDirectory(directory) {
  await mkdir(directory, { recursive: true });
  const directoryStat = await lstat(directory);
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
    throw new Error('输出目录必须是独立真实目录，不得使用符号链接');
  }
}

export async function buildShowcase({ engagement, audience, outputDir, root = process.cwd() } = {}) {
  assertAudience(audience);
  if (typeof root !== 'string' || !root) throw new TypeError('root 必须是目录路径');
  if (typeof outputDir !== 'string' || !outputDir) throw new TypeError('outputDir 必须是输出目录');

  const rootDirectory = resolve(root);
  const engagementPath = resolveEngagementPath(rootDirectory, engagement);
  const engagementDirectory = dirname(engagementPath);
  const source = await readFile(engagementPath, 'utf8');
  const record = YAML.parse(source);
  if (!isObject(record)) throw new TypeError('engagement.yaml 必须包含对象');
  const artifactEntries = createShowcaseArtifactEntries(record, audience);
  const localSources = await validateLocalSources(artifactEntries, engagementDirectory);
  const snapshot = makeShowcaseSnapshot(record, audience, artifactEntries);
  const html = renderShowcase(snapshot);

  const audienceDirectory = resolve(rootDirectory, outputDir, audience);
  await ensureRealDirectory(audienceDirectory);
  if (localSources.length > 0) {
    const assetsDirectory = resolve(audienceDirectory, 'assets');
    await ensureRealDirectory(assetsDirectory);
    await Promise.all(localSources.map((local) => (
      copyFile(local.sourceRealPath, resolve(assetsDirectory, local.assetName))
    )));
  }

  await Promise.all([
    writeFile(resolve(audienceDirectory, 'index.html'), html, 'utf8'),
    writeFile(resolve(audienceDirectory, 'snapshot.json'), `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8'),
  ]);

  return snapshot;
}

function parseCliArguments(argv) {
  const options = { output: 'dist/showcase' };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const optionNames = {
      '--engagement': 'engagement',
      '--output': 'output',
      '--audience': 'audience',
    };
    const key = optionNames[argument];
    if (!key) throw new Error(`未知参数：${argument}`);
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`${argument} 缺少参数值`);
    options[key] = value;
    index += 1;
  }
  if (!options.engagement) throw new Error('必须提供 --engagement <slug 或 engagement.yaml 相对路径>');
  if (options.audience) assertAudience(options.audience);
  return options;
}

async function runCli() {
  const options = parseCliArguments(process.argv.slice(2));
  const audiences = options.audience ? [options.audience] : ['client', 'public'];
  for (const audience of audiences) {
    await buildShowcase({
      engagement: options.engagement,
      audience,
      outputDir: options.output,
      root: process.cwd(),
    });
    console.log(`showcase 已构建：${audience}`);
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  runCli().catch((error) => {
    console.error(`showcase 构建失败：${error.message}`);
    process.exitCode = 1;
  });
}
