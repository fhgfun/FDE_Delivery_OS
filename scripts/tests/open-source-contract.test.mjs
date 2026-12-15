import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const REQUIRED_SAMPLE_FIELDS = [
  'id',
  'title',
  'category',
  'source_url',
  'source_title',
  'source_publisher',
  'content_mode',
  'usage_basis',
  'license',
];

const pathInRoot = (...parts) => join(ROOT, ...parts);
const toPosix = (value) => value.split(sep).join('/');

function readRequiredFile(relativePath) {
  const filePath = pathInRoot(relativePath);
  assert.ok(
    existsSync(filePath) && statSync(filePath).isFile(),
    `缺少公开仓库必需文件：${relativePath}`,
  );
  return readFileSync(filePath, 'utf8');
}

function listEngagements() {
  const directory = pathInRoot('data', 'engagements');
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const yamlPath = join(directory, entry.name, 'engagement.yaml');
      const ymlPath = join(directory, entry.name, 'engagement.yml');
      const filePath = existsSync(yamlPath) ? yamlPath : ymlPath;
      return { name: entry.name, filePath };
    })
    .filter((entry) => existsSync(entry.filePath));
}

function parseSample(filePath) {
  const text = readFileSync(filePath, 'utf8');
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/);
  assert.ok(match, `${basename(filePath)} 必须使用 YAML frontmatter，并保留独立正文`);
  const metadata = YAML.parse(match[1]);
  assert.ok(metadata && typeof metadata === 'object' && !Array.isArray(metadata), `${basename(filePath)} frontmatter 必须是对象`);
  return { metadata, body: match[2].trim(), filePath };
}

function listSamples() {
  const directory = pathInRoot('data', 'knowledge', 'samples');
  assert.ok(existsSync(directory) && statSync(directory).isDirectory(), '缺少 data/knowledge/samples 目录');
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => parseSample(join(directory, entry.name)));
}

function shouldSkip(relativePath) {
  const path = toPosix(relativePath);
  const prefixes = [
    '.git/',
    '.cache/',
    'node_modules/',
    'dist/',
    'coverage/',
    'intake/',
    'public/data/',
    'data/knowledge/notes/',
  ];
  if (prefixes.some((prefix) => path.startsWith(prefix))) return true;
  return [
    'data/knowledge/index.yaml',
    'data/knowledge/embedding-cache.json',
    'data/knowledge/embeddings.json',
  ].includes(path);
}

function listTextFiles(directory = ROOT) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const filePath = join(directory, entry.name);
    const relativePath = toPosix(relative(ROOT, filePath));
    if (shouldSkip(relativePath)) continue;
    if (entry.isDirectory()) {
      files.push(...listTextFiles(filePath));
      continue;
    }
    if (!entry.isFile()) continue;
    const extension = extname(entry.name).toLowerCase();
    if (
      ['.md', '.mjs', '.js', '.json', '.yaml', '.yml', '.html', '.css', '.ps1', '.txt', '.example'].includes(extension)
      || ['LICENSE', '.gitignore'].includes(entry.name)
    ) {
      files.push(filePath);
    }
  }
  return files;
}

test('公开仓库恰好保留一个标记为 demo 的 engagement', () => {
  const engagements = listEngagements();
  assert.equal(
    engagements.length,
    1,
    `data/engagements 应恰好包含一个 engagement，实际为：${engagements.map((entry) => entry.name).join(', ') || '无'}`,
  );
  const record = YAML.parse(readFileSync(engagements[0].filePath, 'utf8'));
  assert.equal(record?.engagement?.is_demo, true, '唯一 engagement 必须显式设置 engagement.is_demo: true');
  assert.match(String(record?.engagement?.id ?? ''), /demo/i, 'demo engagement ID 应清楚标识演示用途');
});

test('data/knowledge/samples 恰好包含三篇 Markdown 样例', () => {
  const samples = listSamples();
  assert.equal(samples.length, 3, 'data/knowledge/samples 下必须恰好有 3 篇 .md 文件');
  assert.equal(new Set(samples.map((sample) => sample.metadata.id)).size, 3, '三篇样例必须使用不同 ID');
});

test('样例 frontmatter 权利与来源字段完整，正文为原创中文摘要', () => {
  for (const sample of listSamples()) {
    const name = basename(sample.filePath);
    for (const field of REQUIRED_SAMPLE_FIELDS) {
      const value = sample.metadata[field];
      assert.ok(
        (typeof value === 'string' && value.trim().length > 0) || (typeof value === 'number' && Number.isFinite(value)),
        `${name} 缺少必需 frontmatter 字段：${field}`,
      );
    }
    assert.match(String(sample.metadata.content_mode), /original[_ -]?summary|原创(?:中文)?摘要/i, `${name} 必须声明原创摘要模式`);
    assert.match(sample.body, /[\u3400-\u9fff]/, `${name} 正文必须包含中文摘要`);
    assert.ok(sample.body.replace(/\s/g, '').length >= 40, `${name} 中文摘要过短，不能只有标题或占位符`);
  }
});

test('三篇样例覆盖 AI 治理、企业 Agent/数字化与 FDE 主题', () => {
  const corpus = listSamples()
    .map((sample) => `${sample.metadata.title}\n${sample.metadata.category}\n${sample.body}`)
    .join('\n');
  assert.match(corpus, /(?:AI|人工智能)\s*治理/i, '样例主题必须包含 AI 治理');
  assert.match(corpus, /企业[\s\S]{0,16}(?:Agent|智能体|数字化)/i, '样例主题必须包含企业 Agent 或企业数字化');
  assert.match(corpus, /\bFDE\b/i, '样例主题必须包含 FDE');
});

test('MIT LICENSE 与 Fang Honggang 署名完整', () => {
  const license = readRequiredFile('LICENSE');
  assert.match(license, /MIT License/i, 'LICENSE 必须明确使用 MIT License');
  assert.match(license, /Permission is hereby granted, free of charge/i, 'LICENSE 必须包含 MIT 许可正文');
  assert.match(license, /Fang Honggang/, 'LICENSE 必须保留 Fang Honggang 署名');
  assert.match(readRequiredFile('README.md'), /Fang Honggang/, 'README 必须包含 Fang Honggang 署名');
});

test('公开仓库文档与贡献指引齐全', () => {
  for (const relativePath of [
    'docs/privacy.md',
    'docs/security.md',
    'docs/samples.md',
    'docs/testing.md',
    'CONTRIBUTING.md',
  ]) {
    const content = readRequiredFile(relativePath);
    assert.ok(content.trim().length > 0, `${relativePath} 不能是空文件`);
  }
});

test('公开文本不含遗留内部标识、个人姓名或私人绝对路径', () => {
  const forbiddenTokens = [
    { label: '遗留工作台标识', value: ['kb', 'workbench'].join('-') },
    { label: '个人账号标识', value: ['fang', 'honggang'].join('-') },
    { label: '个人中文姓名', value: String.fromCodePoint(0x65b9, 0x7ea2, 0x521a) },
  ];
  const privatePathPatterns = [
    { label: 'Windows 绝对路径', pattern: /(?<![A-Za-z0-9+.-])[A-Za-z]:[\\/]/ },
    { label: '个人 POSIX 主目录路径', pattern: /(?:^|[\s"'`(=])\/(?:Users|home|root)\// },
    { label: 'UNC 绝对路径', pattern: /\\\\[A-Za-z0-9._$ -]+\\[A-Za-z0-9._$ -]+/ },
  ];
  const findings = [];

  for (const filePath of listTextFiles()) {
    const relativePath = toPosix(relative(ROOT, filePath));
    const content = readFileSync(filePath, 'utf8');
    for (const token of forbiddenTokens) {
      if (content.toLowerCase().includes(token.value.toLowerCase())) {
        findings.push(`${relativePath}: ${token.label}`);
      }
    }
    for (const pathPattern of privatePathPatterns) {
      if (pathPattern.pattern.test(content)) {
        findings.push(`${relativePath}: ${pathPattern.label}`);
      }
    }
  }

  assert.deepEqual(findings, [], `公开文本检查发现以下内容：\n${findings.join('\n')}`);
});

test('不提供实际 MCP 配置，只保留一个无绝对路径的示例', () => {
  assert.equal(existsSync(pathInRoot('.trae', 'mcp.json')), false, '.trae/mcp.json 不得进入公开仓库');
  const mcpFiles = listTextFiles().filter((filePath) => {
    const name = basename(filePath).toLowerCase();
    return name.includes('mcp') && (name.endsWith('.json') || name.endsWith('.example'));
  });
  assert.equal(
    mcpFiles.length,
    1,
    `仓库应只保留一个 MCP 示例文件，实际为：${mcpFiles.map((file) => toPosix(relative(ROOT, file))).join(', ') || '无'}`,
  );
  assert.match(basename(mcpFiles[0]), /example|sample/i, 'MCP 文件名必须明确标记为 example 或 sample');
  const content = readFileSync(mcpFiles[0], 'utf8');
  assert.doesNotThrow(() => JSON.parse(content), 'MCP 示例必须是有效 JSON');
  assert.doesNotMatch(content, /(?<![A-Za-z0-9+.-])[A-Za-z]:[\\/]|(?:^|[\s"'`(=])\/(?:Users|home|root)\/|file:\/\/|\\\\[A-Za-z0-9._$ -]+\\[A-Za-z0-9._$ -]+/, 'MCP 示例不得包含绝对路径');
  assert.doesNotMatch(content, /private_canary/i, 'MCP 示例不得包含私有占位数据');
});

test('主分支 Pages 部署依赖完整 CI，且只发布公开静态产物', () => {
  const workflow = YAML.parse(readRequiredFile('.github/workflows/ci.yml'));
  const pages = workflow.jobs?.pages;
  assert.ok(pages, 'CI 必须包含 pages 部署任务');
  assert.equal(pages.needs, 'test', '部署必须等待完整测试矩阵');
  assert.match(String(pages.if), /refs\/heads\/main/, '只有 main 可以自动部署');
  assert.equal(pages.permissions?.pages, 'write');
  assert.equal(pages.permissions?.['id-token'], 'write');

  const serialized = JSON.stringify(pages);
  assert.match(serialized, /actions\/deploy-pages@v4/, '必须使用 GitHub Pages 部署动作');
  assert.match(serialized, /SKIP_EMBED/, '静态部署不应构建无用向量索引');
  assert.match(serialized, /dist\/showcase\/public/, '可以发布公众受众展示');
  assert.doesNotMatch(serialized, /dist\/showcase\/client/, '不得发布客户受众展示');
});

test('.gitignore 保护原始材料、公开构建数据、用户项目与生成知识', () => {
  const lines = readRequiredFile('.gitignore')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.replace(/^\.\//, '').replace(/^\//, '').replace(/\\/g, '/'));
  const ignored = lines.filter((line) => !line.startsWith('!'));
  const has = (pattern) => ignored.some((line) => pattern.test(line));

  assert.ok(has(/^intake\/?$/), '.gitignore 必须忽略 intake/');
  assert.ok(has(/^public\/data\/?$/), '.gitignore 必须忽略 public/data/');
  assert.ok(has(/^data\/engagements\/(?:\*|\*\*)\/?$/), '.gitignore 必须默认忽略用户 engagement 项目目录');
  assert.ok(
    lines.some((line) => /^!data\/engagements\/demo-[^/]+\/?$/.test(line)),
    '.gitignore 必须显式保留 demo engagement',
  );
  assert.ok(has(/^data\/knowledge\/notes\/?$/), '.gitignore 必须忽略生成的知识笔记');
  assert.ok(has(/^data\/knowledge\/index\.ya?ml$/), '.gitignore 必须忽略生成的知识索引');
  assert.ok(
    has(/^data\/knowledge\/(?:embedding-cache\.json|embeddings\.json|embeddings\/.*|vectors\.json)$/),
    '.gitignore 必须忽略生成的向量或嵌入产物',
  );
});
