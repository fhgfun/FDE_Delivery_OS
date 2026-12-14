# 虚构演示：验收标准与签认

> 本文件为虚构演示交付物，不代表真实验收结论。

- 版本：1.0
- 签认：2026-11-30（陈总、张敏、李敏、周航）
- 锁定：2026-12-09
- 依据证据：ev.acceptance-signoff-2026-11-30

## 目标值

| 指标 | 目标 | 方向 | 说明 |
| --- | --- | --- | --- |
| metric.answer_accuracy | 0.90 | at-least | 100 条验收问答抽样 |
| metric.p95_latency_ms | 2500 | at-most | 端到端 |
| metric.adoption_rate | 0.60 | at-least | 试点客服 |
| metric.roi | 100 | at-least | 按公式复算 |

## 关键错误

- 引用过期政策导致错误承诺
- 泄露其他客户信息
- 未确认即写工单

## 变更规则

锁定后如需改动，必须重新签认并提升 criteria_version；方法与实例 lint 会检查锁定状态。
