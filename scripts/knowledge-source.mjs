// 知识库链接导入：把网页转换为可入库的 HTML / Markdown / 纯文本。
//
// 约束：
//   1. 只允许 http/https；拒绝本机、内网、链路本地与保留地址，重定向后的每一跳都要复验；
//   2. 单次抓取限 15 秒、5MB，只接受 HTML、Markdown、纯文本，PDF 等格式直接拒绝；
//   3. 本模块只做抓取与解码，不写文件、不触发构建，便于单独测试。
//
// 说明：这里校验的是 URL 与域名解析结果，没有做 IP 钉扎（fetch 不支持自定义 lookup）。
// 本地工作台默认只监听回环地址，残余的 DNS 重绑定风险属于已知限制。

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export const MAX_REMOTE_BYTES = 5 * 1024 * 1024;
export const REMOTE_TIMEOUT_MS = 15_000;
export const MAX_REDIRECTS = 3;

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);
const USER_AGENT = 'FDE-Delivery-OS knowledge ingest';
const BLOCKED_IPV4 = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function ipv4ToInt(address) {
  const parts = address.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

/** 判断地址是否属于本机、内网或保留网段；无法识别的地址一律视为不可用。 */
export function isBlockedAddress(address) {
  const value = String(address ?? '').trim();
  const version = isIP(value);
  if (version === 4) {
    const target = ipv4ToInt(value);
    if (target === null) return true;
    return BLOCKED_IPV4.some(([base, bits]) => {
      const start = ipv4ToInt(base);
      const shift = 32 - bits;
      return (target >>> shift) === (start >>> shift);
    });
  }
  if (version === 6) {
    const lower = value.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    // fc00::/7（唯一本地地址）
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    // fe80::/10（链路本地）
    if (/^fe[89ab]/.test(lower)) return true;
    const mapped = lower.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
    if (mapped) return isBlockedAddress(mapped[1]);
    return false;
  }
  return true;
}

const defaultResolveHost = (hostname) => lookup(hostname, { all: true, verbatim: true });

/** 校验链接可抓取：协议、账号信息与域名解析结果都不能落在受限范围。 */
export async function assertPublicHttpUrl(rawUrl, { resolveHost = defaultResolveHost } = {}) {
  let url;
  try {
    url = new URL(String(rawUrl ?? '').trim());
  } catch {
    throw new Error('链接格式不正确，请填写完整的 http/https 地址');
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) throw new Error('只支持 http 或 https 链接');
  if (url.username || url.password) throw new Error('链接不能包含账号或密码');
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (!hostname) throw new Error('链接缺少域名');
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) throw new Error('不允许抓取本机地址');
  if (isIP(hostname)) {
    if (isBlockedAddress(hostname)) throw new Error('不允许抓取内网或保留地址');
    return url;
  }
  let addresses;
  try {
    addresses = await resolveHost(hostname);
  } catch {
    throw new Error(`域名解析失败：${hostname}`);
  }
  if (!Array.isArray(addresses) || addresses.length === 0) throw new Error(`域名解析失败：${hostname}`);
  if (addresses.some((item) => isBlockedAddress(item?.address))) throw new Error('不允许抓取内网或保留地址');
  return url;
}

async function readLimitedBody(response, limit) {
  const declared = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > limit) {
    throw new Error('网页内容超过 5MB 限制');
  }
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error('网页内容超过 5MB 限制');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function classifyContent(contentType, pathname, body) {
  if (/^text\/html|^application\/xhtml\+xml/.test(contentType)) return { extension: '.html' };
  if (/^text\/markdown|^text\/x-markdown/.test(contentType)) return { extension: '.md' };
  if (/^text\/plain/.test(contentType)) return { extension: '.txt' };
  if (contentType) return null;
  const lowerPath = pathname.toLowerCase();
  if (/\.html?$/.test(lowerPath)) return { extension: '.html' };
  if (/\.md$/.test(lowerPath)) return { extension: '.md' };
  if (/\.txt$/.test(lowerPath)) return { extension: '.txt' };
  const head = body.subarray(0, 512).toString('utf8').trimStart().toLowerCase();
  if (head.startsWith('<!doctype html') || head.startsWith('<html')) return { extension: '.html' };
  return { extension: '.txt' };
}

function decodeEntities(text) {
  return String(text)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/gi, '&');
}

function decodeBody(body, contentType) {
  const charset = /charset=([^;\s]+)/i.exec(contentType)?.[1]?.replace(/["']/g, '') ?? 'utf-8';
  try {
    return new TextDecoder(charset, { fatal: false }).decode(body);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(body);
  }
}

function extractTitle(extension, text, url) {
  if (extension === '.html') {
    const match = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = match ? decodeEntities(match[1]).replace(/\s+/g, ' ').trim() : '';
    if (title) return title.slice(0, 120);
  }
  if (extension === '.md') {
    const heading = text.match(/^\s*#\s+(.+)$/m);
    if (heading) return heading[1].replace(/\s+/g, ' ').trim().slice(0, 120);
  }
  if (extension === '.txt') {
    const line = text.split('\n').map((item) => item.trim()).find(Boolean);
    if (line) return line.slice(0, 120);
  }
  const base = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '');
  const stem = base.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
  return (stem || url.hostname).slice(0, 120);
}

/**
 * 抓取一个链接并解码为文本。
 * 返回 { url, extension, contentType, title, content, fetchedAt }；
 * 失败时抛出带中文原因的错误，由调用方转换成 4xx 响应。
 */
export async function fetchKnowledgeSource(rawUrl, options = {}) {
  const { fetchImpl = fetch, resolveHost = defaultResolveHost, now = () => new Date() } = options;

  let current = await assertPublicHttpUrl(rawUrl, { resolveHost });

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let response;
    try {
      response = await fetchImpl(current.toString(), {
        redirect: 'manual',
        signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
        headers: {
          'user-agent': USER_AGENT,
          accept: 'text/html,application/xhtml+xml,text/markdown,text/plain;q=0.9,*/*;q=0.1',
        },
      });
    } catch (error) {
      throw new Error(`抓取失败：${String(error.message).split('\n')[0].slice(0, 160)}`);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`链接返回 ${response.status}，缺少跳转地址`);
      current = await assertPublicHttpUrl(new URL(location, current).toString(), { resolveHost });
      continue;
    }
    if (!response.ok) throw new Error(`链接返回 ${response.status}`);

    const body = await readLimitedBody(response, MAX_REMOTE_BYTES);
    if (body.length === 0) throw new Error('链接内容为空');

    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    const kind = classifyContent(contentType, current.pathname, body);
    if (!kind) throw new Error('只支持网页、Markdown 或纯文本链接，暂不支持 PDF 等格式');

    const content = decodeBody(body, contentType).replace(/\r\n?/g, '\n');
    return {
      url: current.toString(),
      extension: kind.extension,
      contentType: contentType || 'unknown',
      title: extractTitle(kind.extension, content, current),
      content,
      fetchedAt: now().toISOString(),
    };
  }

  throw new Error(`跳转次数超过 ${MAX_REDIRECTS} 次限制`);
}
