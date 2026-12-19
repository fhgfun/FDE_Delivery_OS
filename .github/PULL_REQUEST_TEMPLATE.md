# 变更说明

<!-- 说明这次改动解决什么问题、改了哪些模块；关联 Issue 用 #号。 -->

## 类型

- [ ] 缺陷修复
- [ ] 新功能
- [ ] 文档
- [ ] 重构或测试

## 影响面

<!-- 是否改动 data/*.yaml、public/、scripts/、server.js、CI；是否影响示范数据或校验规则。 -->

## 提交前检查

- [ ] `npm run lint` 通过
- [ ] `npm run test:oss` 通过（新增行为带测试，先写失败用例）
- [ ] 改动 `data/` 或知识输入后已运行 `npm run build:data`
- [ ] 改动前端或服务端后本地 `npm start` 实际点过相关页面
- [ ] 没有提交真实客户数据、个人材料、密钥、绝对路径或本地生成产物（`public/data/`、`intake/`、`.cache/`）
- [ ] 相关文档（README、docs/、CONTRIBUTING.md）已同步
- [ ] 若改动示例项目或经验卡，仍标记为虚构（`is_demo: true` / `demo: true`）

## 复现与验证

<!-- 给出复现步骤或验证命令，以及你实际观察到的结果。 -->
