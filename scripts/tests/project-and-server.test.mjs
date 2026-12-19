import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import YAML from 'yaml';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const NEW_ENGAGEMENT = join(ROOT, 'scripts', 'new-engagement.mjs');
const execFileAsync = promisify(execFile);

async function reserveFreePort() {
  const probe = createServer();
  await new Promise((resolveListen, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolveListen);
  });
  const address = probe.address();
  assert.ok(address && typeof address === 'object', '必须取得空闲端口');
  const { port } = address;
  await new Promise((resolveClose, reject) => {
    probe.close((error) => (error ? reject(error) : resolveClose()));
  });
  return port;
}

function waitForListening(child, output) {
  return new Promise((resolveListening, reject) => {
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout.off('data', inspect);
      child.off('exit', onExit);
      child.off('error', onError);
      callback(value);
    };
    const inspect = () => {
      const match = output.stdout.match(/FDE Delivery OS running at (http:\/\/\S+)/);
      if (match) finish(resolveListening, match[1]);
    };
    const onExit = (code, signal) => {
      finish(reject, new Error(`服务在启动前退出（code=${code}, signal=${signal}）：${output.stderr}`));
    };
    const onError = (error) => finish(reject, error);
    const timer = setTimeout(() => {
      finish(reject, new Error(`等待服务启动超时：${output.stdout}\n${output.stderr}`));
    }, 30_000);

    child.stdout.on('data', inspect);
    child.once('exit', onExit);
    child.once('error', onError);
    inspect();
  });
}

async function terminate(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolveExit) => child.once('exit', resolveExit));
  child.kill('SIGTERM');
  const forceKill = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }, 3_000);
  await exited;
  clearTimeout(forceKill);
}

test('新建合成项目具有完整初始状态，重复 slug 失败且不覆盖原文件', async (t) => {
  const temporaryRoot = await mkdtemp(join(tmpdir(), 'fde-oss-project-'));
  t.after(async () => {
    await rm(temporaryRoot, { recursive: true, force: true });
  });

  await mkdir(join(temporaryRoot, 'data'), { recursive: true });
  await copyFile(
    join(ROOT, 'data', 'method-pack.yaml'),
    join(temporaryRoot, 'data', 'method-pack.yaml'),
  );

  const pack = YAML.parse(await readFile(join(temporaryRoot, 'data', 'method-pack.yaml'), 'utf8'));
  assert.equal(pack.stages.length, 8, '公开方法包必须包含 8 个阶段');

  const slug = 'synthetic-project';
  const args = [NEW_ENGAGEMENT, slug, '合成项目', '合成客户', '测试负责人', '测试行业'];
  await execFileAsync(process.execPath, args, { cwd: temporaryRoot });

  const engagementPath = join(temporaryRoot, 'data', 'engagements', slug, 'engagement.yaml');
  const evidencePath = join(temporaryRoot, 'data', 'engagements', slug, 'evidence', 'index.yaml');
  const engagementBytes = await readFile(engagementPath);
  const record = YAML.parse(engagementBytes.toString('utf8'));
  const evidenceIndex = YAML.parse(await readFile(evidencePath, 'utf8'));
  const firstHash = createHash('sha256').update(engagementBytes).digest('hex');

  assert.equal(record.engagement.is_demo, false);
  assert.equal(record.engagement.current_stage, pack.stages[0].id);
  assert.equal(record.stages.length, 8);
  assert.deepEqual(record.stages.map((stage) => stage.id), pack.stages.map((stage) => stage.id));
  for (const stage of record.stages) {
    assert.equal(stage.status, 'not-started', `${stage.id} 必须尚未开始`);
    assert.ok(stage.gates.length > 0, `${stage.id} 必须包含关卡`);
    for (const gate of stage.gates) {
      assert.equal(gate.status, 'pending', `${gate.gate_id} 必须为 pending`);
      assert.deepEqual(gate.evidence, [], `${gate.gate_id} 的初始证据必须为空`);
    }
  }
  assert.equal(record.use_case_intake.verdict, 'not_assessed');
  assert.equal(record.acceptance, null);
  assert.deepEqual(evidenceIndex.evidence, []);

  await assert.rejects(
    execFileAsync(process.execPath, args, { cwd: temporaryRoot }),
    (error) => {
      assert.notEqual(error.code, 0, '重复创建同 slug 必须以非零状态退出');
      return true;
    },
  );
  const secondHash = createHash('sha256').update(await readFile(engagementPath)).digest('hex');
  assert.equal(secondHash, firstHash, '重复创建不得覆盖首次生成的 engagement.yaml');
});

test('server.js 未设置 HOST 时仅监听 127.0.0.1，并提供首页与核心静态 JS', async (t) => {
  const port = await reserveFreePort();
  const env = { ...process.env, PORT: String(port) };
  delete env.HOST;
  const child = spawn(process.execPath, [join(ROOT, 'server.js')], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = { stdout: '', stderr: '' };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { output.stdout += chunk; });
  child.stderr.on('data', (chunk) => { output.stderr += chunk; });
  t.after(() => terminate(child));

  try {
    const listeningUrl = await waitForListening(child, output);
    const listening = new URL(listeningUrl);
    assert.equal(listening.hostname, '127.0.0.1', '监听日志必须明确使用 127.0.0.1');
    assert.equal(listening.port, String(port));

    const home = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(10_000) });
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type') ?? '', /text\/html/);
    const homeHtml = await home.text();
    assert.match(homeHtml, /FDE Delivery OS/);
    assert.match(homeHtml, /id="app"/);

    for (const path of ['/js/app.js', '/js/engagement.js', '/js/views/experience.js']) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        signal: AbortSignal.timeout(10_000),
      });
      assert.equal(response.status, 200, `${path} 必须可读取`);
      assert.match(response.headers.get('content-type') ?? '', /javascript/, `${path} 必须返回 JavaScript`);
      const source = await response.text();
      assert.ok(source.trim().length > 0, `${path} 不能为空`);
      assert.doesNotMatch(source, /<!doctype html>/i, `${path} 不得回退为首页 HTML`);
    }

    const appSource = await (await fetch(`http://127.0.0.1:${port}/js/app.js`, {
      signal: AbortSignal.timeout(10_000),
    })).text();
    assert.match(appSource, /register\('\/experience'/, '经验库页面必须注册路由');
    assert.match(appSource, /path: '\/experience'/, '经验库必须出现在导航');

    const ingestResponse = await fetch(`http://127.0.0.1:${port}/api/ingest-url`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'file:///tmp/secret.md' }),
      signal: AbortSignal.timeout(10_000),
    });
    assert.equal(ingestResponse.status, 400, '非法链接必须以 400 拒绝');
    const ingestPayload = await ingestResponse.json();
    assert.match(String(ingestPayload.error ?? ''), /http/i, '拒绝原因必须说明只支持 http/https');

    const crossSite = await fetch(`http://127.0.0.1:${port}/api/ingest-url`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://example.invalid' },
      body: JSON.stringify({ url: 'https://example.com' }),
      signal: AbortSignal.timeout(10_000),
    });
    assert.equal(crossSite.status, 403, '跨站写请求必须以 403 拒绝');
    const crossSitePayload = await crossSite.json();
    assert.match(String(crossSitePayload.error ?? ''), /本机/, '拒绝原因必须说明只接受本机页面');

    const loopbackOrigin = await fetch(`http://127.0.0.1:${port}/api/ingest-url`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}` },
      body: JSON.stringify({ url: 'file:///tmp/secret.md' }),
      signal: AbortSignal.timeout(10_000),
    });
    assert.equal(loopbackOrigin.status, 400, '本机页面的写请求仍应进入原有校验');
  } catch (error) {
    error.message += `\n服务 stdout：${output.stdout}\n服务 stderr：${output.stderr}`;
    throw error;
  } finally {
    await terminate(child);
  }
});

test('本地启动自动准备数据，首页支持 Pages 子路径', async () => {
  const manifest = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(manifest.scripts.prestart, 'npm run build:data', 'npm start 必须先准备网站数据');

  const html = await readFile(join(ROOT, 'public', 'index.html'), 'utf8');
  assert.match(html, /href="\.\/css\/main\.css"/, '样式必须使用相对路径');
  assert.match(html, /src="\.\/js\/app\.js"/, '入口脚本必须使用相对路径');
  assert.doesNotMatch(html, /(?:href|src)="\/(?:css|js)\//, '静态资源不能依赖站点根目录');
});

test('公开版没有实际 mcp.json，且 MCP 示例可解析并指向存在的入口脚本', async () => {
  assert.equal(existsSync(join(ROOT, '.trae', 'mcp.json')), false);
  const example = JSON.parse(await readFile(join(ROOT, '.trae', 'mcp.example.json'), 'utf8'));
  assert.ok(example.mcpServers && typeof example.mcpServers === 'object' && !Array.isArray(example.mcpServers));
  const entries = Object.entries(example.mcpServers);
  assert.ok(entries.length > 0, 'MCP 示例必须至少声明一个服务');
  for (const [name, config] of entries) {
    assert.equal(typeof config.command, 'string', `${name} 必须声明 command`);
    assert.ok(config.command.length > 0, `${name} 的 command 不能为空`);
    assert.ok(Array.isArray(config.args), `${name} 必须声明 args 数组`);
    assert.ok(config.args.every((arg) => typeof arg === 'string'), `${name} 的 args 必须全部为字符串`);
    for (const arg of config.args.filter((value) => value.endsWith('.mjs'))) {
      assert.equal(existsSync(resolve(ROOT, arg)), true, `${name} 引用的入口脚本必须存在：${arg}`);
    }
  }
});

test('虚构项目保持上线进行中、上线关卡待完成且持续迭代未开始', async () => {
  const record = YAML.parse(await readFile(
    join(ROOT, 'data', 'engagements', 'demo-xinglan-retail', 'engagement.yaml'),
    'utf8',
  ));
  const launch = record.stages.find((stage) => stage.id === 'stage.launch');
  const iterate = record.stages.find((stage) => stage.id === 'stage.iterate');
  assert.ok(launch, '虚构项目必须包含 stage.launch');
  assert.equal(launch.status, 'in-progress');
  assert.ok(launch.gates.length > 0, 'stage.launch 必须包含关卡');
  assert.ok(launch.gates.every((gate) => gate.status === 'pending'), 'stage.launch 的全部关卡必须为 pending');
  assert.ok(iterate, '虚构项目必须包含 stage.iterate');
  assert.equal(iterate.status, 'not-started');
});
