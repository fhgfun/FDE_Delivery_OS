import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  SUPPORTED_NODE_RANGE,
  assertSupportedNode,
  isSupportedNodeVersion,
} from '../runtime.mjs';

const CHECK_RUNTIME = fileURLToPath(new URL('../check-runtime.mjs', import.meta.url));
const NODE_LTS_GUIDANCE = /Node\.js 20 或 22 LTS/;

test('声明统一的 Node.js 支持范围', () => {
  assert.equal(SUPPORTED_NODE_RANGE, '>=20 <23');
});

test('接受 Node.js 20、21 和 22', () => {
  for (const version of ['20.0.0', '20.19.0', '21.0.0', '21.7.3', '22.0.0', '22.19.0']) {
    assert.equal(isSupportedNodeVersion(version), true, `${version} 应受支持`);
    assert.doesNotThrow(() => assertSupportedNode(version));
  }
});

test('拒绝 Node.js 19、23、24 和 25，并提示使用 LTS', () => {
  for (const version of ['19.9.0', '23.0.0', '24.0.0', '25.2.1']) {
    assert.equal(isSupportedNodeVersion(version), false, `${version} 不应受支持`);
    assert.throws(
      () => assertSupportedNode(version),
      (error) => {
        assert.match(error.message, NODE_LTS_GUIDANCE);
        assert.match(error.message, />=20 <23/);
        return true;
      },
    );
  }
});

test('默认检查当前 Node.js，CLI 在不支持版本上非零退出', () => {
  const supported = isSupportedNodeVersion(process.versions.node);
  if (supported) {
    assert.doesNotThrow(() => assertSupportedNode());
  } else {
    assert.throws(() => assertSupportedNode(), NODE_LTS_GUIDANCE);
  }

  const result = spawnSync(process.execPath, [CHECK_RUNTIME], {
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, supported ? 0 : 1, result.stderr || result.stdout);
  if (!supported) assert.match(result.stderr, NODE_LTS_GUIDANCE);
});

test('不支持的 Node.js 在动态加载 transformers 前清晰失败', {
  skip: isSupportedNodeVersion(process.versions.node)
    ? '仅在不支持版本上执行，避免支持版本加载真实模型'
    : false,
}, async () => {
  const { getExtractor } = await import('../embeddings.mjs');
  await assert.rejects(getExtractor(), NODE_LTS_GUIDANCE);
});
