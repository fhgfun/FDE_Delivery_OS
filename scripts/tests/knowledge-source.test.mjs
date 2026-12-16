import test from 'node:test';
import assert from 'node:assert/strict';

import {
  assertPublicHttpUrl,
  fetchKnowledgeSource,
  isBlockedAddress,
  MAX_REMOTE_BYTES,
} from '../knowledge-source.mjs';

const publicResolve = async () => [{ address: '93.184.216.34', family: 4 }];
const privateResolve = async () => [{ address: '10.0.0.5', family: 4 }];

function fakeFetch(handler) {
  return async (url, init) => handler(url, init);
}

test('拒绝本机、内网与保留地址，放行公网地址', () => {
  for (const address of [
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
  ]) {
    assert.equal(isBlockedAddress(address), true, `${address} 必须被拒绝`);
  }
  for (const address of ['93.184.216.34', '8.8.8.8', '2606:4700:4700::1111']) {
    assert.equal(isBlockedAddress(address), false, `${address} 必须放行`);
  }
  assert.equal(isBlockedAddress('not-an-address'), true, '无法识别的地址必须拒绝');
});

test('链接协议、账号信息与解析结果都会被校验', async () => {
  await assert.rejects(() => assertPublicHttpUrl('file:///etc/passwd'), /http/i);
  await assert.rejects(() => assertPublicHttpUrl('javascript:alert(1)'), /http/i);
  await assert.rejects(() => assertPublicHttpUrl('http://user:pass@example.com/a'), /账号|密码/);
  await assert.rejects(() => assertPublicHttpUrl('http://localhost:4173/x'), /本机/);
  await assert.rejects(() => assertPublicHttpUrl('http://127.0.0.1/x'), /内网|保留/);
  await assert.rejects(
    () => assertPublicHttpUrl('https://intranet.example.com/doc', { resolveHost: privateResolve }),
    /内网|保留/,
  );
  const url = await assertPublicHttpUrl('https://example.com/doc', { resolveHost: publicResolve });
  assert.equal(url.toString(), 'https://example.com/doc');
});

test('抓取 HTML 并提取标题，按内容类型决定扩展名', async () => {
  const html = '<!doctype html><html><head><title>示例 页面</title></head><body><p>正文</p></body></html>';
  const source = await fetchKnowledgeSource('https://example.com/article', {
    resolveHost: publicResolve,
    now: () => new Date('2026-12-16T00:00:00.000Z'),
    fetchImpl: fakeFetch(async (url, init) => {
      assert.equal(url, 'https://example.com/article');
      assert.equal(init.redirect, 'manual');
      return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
    }),
  });

  assert.equal(source.extension, '.html');
  assert.equal(source.title, '示例 页面');
  assert.equal(source.url, 'https://example.com/article');
  assert.equal(source.fetchedAt, '2026-12-16T00:00:00.000Z');
  assert.match(source.content, /<title>示例 页面<\/title>/);
});

test('支持 Markdown 标题与纯文本首行标题', async () => {
  const markdown = await fetchKnowledgeSource('https://example.com/note', {
    resolveHost: publicResolve,
    fetchImpl: fakeFetch(
      async () => new Response('# 合成笔记\n\n正文内容。', { status: 200, headers: { 'content-type': 'text/markdown' } }),
    ),
  });
  assert.equal(markdown.extension, '.md');
  assert.equal(markdown.title, '合成笔记');

  const plain = await fetchKnowledgeSource('https://example.com/note.txt', {
    resolveHost: publicResolve,
    fetchImpl: fakeFetch(
      async () => new Response('第一行标题\n正文内容。', { status: 200, headers: { 'content-type': 'text/plain' } }),
    ),
  });
  assert.equal(plain.extension, '.txt');
  assert.equal(plain.title, '第一行标题');
});

test('跳转到内网地址必须被拒绝', async () => {
  await assert.rejects(
    () =>
      fetchKnowledgeSource('https://example.com/go', {
        resolveHost: publicResolve,
        fetchImpl: fakeFetch(async () => new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1/secret' },
        })),
      }),
    /内网|保留/,
  );
});

test('超过大小上限、非文本类型与失败状态都给出明确错误', async () => {
  await assert.rejects(
    () =>
      fetchKnowledgeSource('https://example.com/big', {
        resolveHost: publicResolve,
        fetchImpl: fakeFetch(
          async () => new Response('x', {
            status: 200,
            headers: { 'content-type': 'text/plain', 'content-length': String(MAX_REMOTE_BYTES + 1) },
          }),
        ),
      }),
    /5MB/,
  );

  await assert.rejects(
    () =>
      fetchKnowledgeSource('https://example.com/file.pdf', {
        resolveHost: publicResolve,
        fetchImpl: fakeFetch(
          async () => new Response('%PDF-1.7', { status: 200, headers: { 'content-type': 'application/pdf' } }),
        ),
      }),
    /只支持/,
  );

  await assert.rejects(
    () =>
      fetchKnowledgeSource('https://example.com/missing', {
        resolveHost: publicResolve,
        fetchImpl: fakeFetch(async () => new Response('not found', { status: 404 })),
      }),
    /404/,
  );
});
