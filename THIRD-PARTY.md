# 第三方组件与许可

本仓库自身以 [MIT License](LICENSE) 发布。以下是运行时依赖与外部资料的许可与归属说明，均不改变 MIT 条款对**本仓库原创代码**的授权。

## 运行时依赖

| 组件 | 版本约束 | 用途 | 许可 |
| --- | --- | --- | --- |
| [`@huggingface/transformers`](https://www.npmjs.com/package/@huggingface/transformers) | `^4.3.2` | 本地文本嵌入（Node 侧加载 ONNX 模型） | Apache-2.0 |
| [`yaml`](https://www.npmjs.com/package/yaml)（仅开发/构建期） | `^2.9.1` | 解析 `data/*.yaml` 与 frontmatter | ISC |

`npm ci` 会按 `package-lock.json` 安装这些依赖及其传递依赖，各自许可以其发布包内声明为准。

## 嵌入模型

| 模型 | 用途 | 许可 |
| --- | --- | --- |
| `Xenova/paraphrase-multilingual-MiniLM-L12-v2` | 本地语义检索的向量编码 | Apache-2.0（以模型卡为准） |

模型**不入库**：首次构建向量时由 `scripts/build-embeddings.mjs` 从 `hf-mirror.com`（可用 `HF_ENDPOINT` 覆盖）下载，缓存在本地 `.cache/transformers/`。CI 中使用 `HF_ENDPOINT=https://huggingface.co`。仓库不包含模型权重。

## 公开样例摘要

`data/knowledge/samples/` 下三篇中文摘要是基于公开资料的**原创归纳**，不是原文复制、逐段翻译或再许可：

| 文件 | 依据的公开资料 |
| --- | --- |
| `ai-governance.md` | NIST AIRC 的 AI Risk Management Framework 1.0 |
| `enterprise-agent.md` | Anthropic《Building effective agents》 |
| `fde-delivery.md` | Anthropic Claude Frontier Academy 公告 |

每篇文件的 frontmatter 记录了来源、使用依据与摘要许可；原始资料的权利仍归相应权利人。

## 界面资源

前端不包含第三方字体、图标库、图片或 CSS 框架：图标为内联 SVG，字体使用系统字体栈，样式为本仓库原创。

## 虚构数据

`data/engagements/demo-xinglan-retail/`、`data/experiences/cards.yaml` 中的项目、客户称谓、证据、指标与经验卡均为虚构演示内容（`is_demo: true` / `demo: true`），不对应任何真实客户或真实业务收益。
