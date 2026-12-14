#!/usr/bin/env node

import { assertSupportedNode, SUPPORTED_NODE_RANGE } from './runtime.mjs';

try {
  assertSupportedNode();
  console.log(`Node.js ${process.versions.node} 符合支持范围 ${SUPPORTED_NODE_RANGE}。`);
} catch (error) {
  console.error(`运行时检查失败：${error.message}`);
  process.exitCode = 1;
}
