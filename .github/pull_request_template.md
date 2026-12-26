## 变更说明

<!-- 这个 PR 解决了什么问题、为什么这样改？关联 Issue：Closes #... / Refs #... -->

-

## 变更类型

<!-- 勾选适用项；可多选 -->

- [ ] Bug 修复
- [ ] 新功能 / 体验改进
- [ ] 文档 / 社区文件
- [ ] 测试 / 工程维护
- [ ] 重构（不改变外部行为）

## 验证方式

<!--
请先执行一次 `pnpm install`，再运行 `pnpm test`（等价于 `node test/run-all.mjs`）或下面的单测。
完整清单与说明见 CONTRIBUTING.md。提交前请运行全部 12 项并确认全部通过；
确因仅文档改动、环境限制等原因未运行时，请在下方逐项注明。
`INTEGRATION_STRICT=1 node test/integration-check.mjs` 会把已知 TODO 也计为失败，可用于更严格的本地验证。
-->

已运行并通过（`pnpm test`；或逐项运行 `node test/<name>.mjs`）：

- [ ] `node test/selftest.mjs` — Host：指标计算、健康 JSON 读写、建议解析
- [ ] `node test/render-check.mjs` — Client：用桩 React 渲染所有面板组件 + 文件校验 / 拖放测试
- [ ] `node test/memory-selftest.mjs` — Host：长期记忆存储、检索、附件、导入接口
- [ ] `node test/inference-check.mjs` — Host：急症规则、证据校验、后台假设 / 反馈
- [ ] `node test/pdf-render-check.mjs` — Host：内置 PDFium 渲染与 PNG 编码
- [ ] `node test/extract-batch-check.mjs` — Host：长 PDF 分批识别、去重合并与记忆材料转写
- [ ] `node test/llm-retry-check.mjs` — Host：模型瞬时失败自动重试与建议输出上限
- [ ] `node test/deep-analysis-check.mjs` — Host：深度分析快照 / 校验 / 预算 / Agent 生命周期（桩 Agent）
- [ ] `node test/deep-core-check.mjs` — Host：深度建议规则、快照哈希 / 去标识化、提交校验、深度存储
- [ ] `node test/deep-tools-check.mjs` — Host：深度只读工具分页 / 预算 / 超时 / 提交状态机
- [ ] `node test/deep-ui-check.mjs` — Client + Host 契约：深度分析 tab 各状态（桩 React）
- [ ] `node test/integration-check.mjs` — Host：真实 HTTP 路由 + Store / Memory 集成冒烟（模型 / 语音 / 附件为桩）

未运行的测试及原因（如适用）：

<!-- 例如：仅文档改动，未运行测试；或某项测试因本机环境限制未运行。 -->

手工验证与其他说明（可选）：

<!-- 如涉及真实 DSH、真实模型或真实界面的联调，请说明环境（DSH 版本、profile、模型）与结果；请勿粘贴真实健康数据、报告原文或密钥。 -->

## 数据、隐私与模型调用

<!-- 勾选适用项；涉及健康数据处理时请说明设计考虑与兼容性。 -->

- [ ] 本 PR 不涉及健康数据、隐私、模型调用或数据边界变更
- [ ] 不涉及模型 / 语音调用，但涉及本地数据读写、存储格式或导出（已说明兼容性与迁移方式）
- [ ] 涉及模型 / 语音等外部服务调用（已说明触发时机、发送哪些字段、失败 / 超时表现与重试行为，并确认未扩大外发范围）
- [ ] 涉及成员隔离、文件访问、API 路由或权限边界（已补充对应测试）
- [ ] 涉及只读 Agent 边界、工具白名单、提示注入防护或证据快照（已补充对应测试并更新文档）
- [ ] 涉及配置项、`health_*` 工具或安装方式变更（已同步 README / 配置说明 / CONTRIBUTING）
- [ ] 已确认不引入未说明的外部数据外发、遥测或隐藏权限

## 测试数据与截图

<!-- 如涉及界面改动，可附使用合成数据的截图或录屏。 -->

- [ ] 我已确认本 PR 的代码、测试夹具、提交历史与截图中**不包含真实健康数据、报告原文 / 附件、真实成员信息、API Key、Token 或 Cookie**。
- [ ] 本 PR 的测试数据均为合成 / 匿名数据；如用临时 `dataDir` 做过验证，已确认不会提交本地数据目录。
- [ ] 如附截图或录屏，已遮挡 / 移除真实姓名、头像、健康指标、报告原文、设备信息、密钥与本机用户名路径；未附截图时可勾选。

截图 / 录屏（可选）：

<!-- 仅使用合成数据；请勿上传含真实个人信息或健康数据的图片、PDF、音频。 -->

## 提交前检查

- [ ] 我已阅读 [CONTRIBUTING.md](https://github.com/freezeLUO/dsh-health-manager/blob/main/CONTRIBUTING.md) 与 [SECURITY.md](https://github.com/freezeLUO/dsh-health-manager/blob/main/SECURITY.md)，并确认本次贡献不包含敏感信息。
- [ ] 我已检查 `git diff` / `git status`，未包含 `node_modules/`、`dist/`、`*.tgz`、临时日志或本地数据目录。
- [ ] 我已同步更新相关文档（如配置项、工具、数据格式、权限边界或测试方式有变化）。

## 其他说明

<!-- 兼容性影响、已知限制、后续工作、需要评审关注的点等。 -->
