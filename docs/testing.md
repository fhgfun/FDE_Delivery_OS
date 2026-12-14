# 测试与发布验收

## 运行环境

使用 **Node.js 20 或 22 LTS**（支持范围 `>=20 <23`）。Node.js 23 及更高版本（包括 Node.js 25）尚未支持；`.npmrc` 的 `engine-strict=true` 会在安装时拒绝不支持的版本，`test:retrieval` 也会先运行 `node scripts/check-runtime.mjs`，避免触发原生向量库。

当前未进行 macOS 实机验证。测试记录应写明实际 Node.js 版本和操作系统，不得把其他平台的结果写成 macOS 已验证。

GitHub Actions 工作流 `.github/workflows/ci.yml` 是 macOS 验证入口，在 Windows、macOS 与 Node.js 20/22 矩阵中运行同一套检查，并仅上传由公开演示生成的 `dist/test-evidence` 和 `dist/showcase`。该工作流当前尚未实际运行，因此不得标记 CI 或 macOS 验证通过；只有对应运行成功并核查日志与 artifact 后，才能更新验证状态。

## 测试层级

1. 既有 LINT-01～10 与正负向 fixture。
2. 开源仓库契约：内容数量、署名、文档、隐私标识、MCP 示例和 Git 忽略规则。
3. 知识构建：稳定 ID、重复 ID、Unicode 文件名、来源和权利字段、重复构建。
4. 成果展示：白名单快照、受众隔离、附件边界、HTML 转义、危险 URL、静态展示和移动布局。
5. 真实检索：真实本地向量、实际 HTTP 服务、Top1 与预期小节，不接受 mock 或关键词回退。
6. 发布候选：干净环境安装、构建、静态访问、包清单与隐私复扫。

## 命令

```bash
node scripts/check-runtime.mjs
node --test scripts/tests/runtime.test.mjs
npm run lint
npm run lint:fixture
npm run lint:engagement:fixture
npm run lint:version:fixture
npm run lint:admission:fixture
npm run lint:eval:fixture
npm run test:oss
npm run test:retrieval
npm run build:data
npm run showcase
```

## 阻断级别

- P0：隐私、授权、私人数据完整性、跨受众泄漏、任意代码执行或伪造质量证据；不允许豁免。
- P1：全新安装、lint/build、样例完整性、真实检索、展示主流程或发布包失败；发布前必须清零。
- P2：不影响隐私、安全、真实性和主流程的体验问题；必须记录。

## 发布门槛

- P0=0、P1=0。
- 公开仓库只含 1 个虚构项目、3 篇授权来源原创摘要、1 个空白模板与导览。
- 私人版事实源、浏览器存储和 Trae MCP 配置不因公开版测试而变化。
- 所有既有 fixture 命中指定规则，公开样例 lint 0 error。
- 三个真实检索问题均 Top1，且返回预期小节；模型、索引与原始响应留证。
- 甲方与公开快照字段、文件和网络隔离；公开包中不存在私人字段或另一受众资产。
- 静态页不依赖本地后端，不执行任意用户代码；桌面和移动主流程通过。
- 源码包、静态包、被测版本和哈希清单一一对应。
- 作者 Fang Honggang 完成最终人工签认后才公开发布。

## 证据要求

保留测试输出、干净构建日志、检索原始响应、模型与索引哈希、快照白名单扫描、隐私扫描、包 SHA-256 和人工检查清单。虚构评测只能证明教学、schema、lint 和 UI 行为，不能证明真实交付质量。
