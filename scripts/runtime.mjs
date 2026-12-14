export const SUPPORTED_NODE_RANGE = '>=20 <23';

export function isSupportedNodeVersion(version) {
  if (typeof version !== 'string') return false;
  const match = version.trim().match(/^v?(\d+)(?:\.\d+){0,2}(?:[-+][0-9A-Za-z.-]+)?$/);
  if (!match) return false;
  const major = Number(match[1]);
  return major >= 20 && major < 23;
}

export function assertSupportedNode(version = process.versions.node) {
  if (isSupportedNodeVersion(version)) return;
  throw new Error(
    `不支持的 Node.js 版本：${String(version)}。请使用 Node.js 20 或 22 LTS；`
    + `支持范围为 ${SUPPORTED_NODE_RANGE}，Node.js 23+（包括 25）尚未支持。`,
  );
}
