# 验证记录

本页记录自动化自检结果与真实环境联调情况。自动化测试以桩 Agent / 桩 React 为主，不调用真实模型；真实模型与界面的记录为人工 / 脚本联调证据，测试后临时成员与临时文件均已清理。

## 本地自动化自检（2026-12-26，2026-12-27 增补冷启动回归）

环境：Windows、Node.js `v22.20.0`、pnpm `11.20.0`。

以下 13 项自检全部以退出码 `0` 通过（均不调用真实模型，不需要浏览器）：

```sh
node test/activation-check.mjs
node test/selftest.mjs
node test/render-check.mjs
node test/memory-selftest.mjs
node test/inference-check.mjs
node test/pdf-render-check.mjs
node test/extract-batch-check.mjs
node test/llm-retry-check.mjs
node test/deep-analysis-check.mjs
node test/deep-core-check.mjs
node test/deep-tools-check.mjs
node test/deep-ui-check.mjs
node test/integration-check.mjs
```

各测试覆盖范围：

| 测试 | 覆盖内容 |
|---|---|
| `activation-check.mjs` | 冷启动时 webServer / tools 晚于 `apply()` 激活：验证路由与 16 个工具延迟注册、卸载清理 |
| `selftest.mjs` | 指标计算、健康 JSON 读写、建议解析、无损 JSON 工具输出 |
| `render-check.mjs` | 用桩 React 渲染所有面板组件、文件校验与拖放状态 |
| `memory-selftest.mjs` | 长期记忆存储、检索、附件、导入接口、成员隔离与删除级联 |
| `inference-check.mjs` | 急症规则、证据校验、后台风险假设、反馈与过期状态 |
| `pdf-render-check.mjs` | 内置 PDFium 渲染与 PNG 编码 |
| `extract-batch-check.mjs` | 长 PDF 分批识别、去重合并与记忆材料转写 |
| `llm-retry-check.mjs` | 模型瞬时失败自动重试与建议输出上限 |
| `deep-analysis-check.mjs` | 深度分析快照 / 校验 / 预算 / Agent 生命周期（桩 Agent） |
| `deep-core-check.mjs` | 深度建议规则、快照哈希 / 去标识化、提交校验、深度存储 |
| `deep-tools-check.mjs` | 深度只读工具分页 / 预算 / 超时 / 提交状态机 |
| `deep-ui-check.mjs` | Client + Host 契约：真实校验结果渲染深度分析 tab 各状态（桩 React） |
| `integration-check.mjs` | 多成员记忆、推理与工具注册等集成流程（桩模型） |

## 冷启动回归（2026-12-27，v0.5.1）

- **现象与复现**：DSH `0.3.0-rc.5` 重启后，健康管理面板显示「无法连接插件服务：请求失败（HTTP 405）」，`health_*` 工具缺失；`POST /health-manager/api` 返回 `405` 且 `Allow: GET, HEAD`，说明请求落入静态资源回退路由，插件行仍为 active。
- **根因**：冷启动时 `apply()` 先于 `webServer` / `tools` 的 provider fiber 进入 ACTIVE；`ctx.get()` 严格读取 ACTIVE 服务，拿到 `undefined` 后跳过注册且不会重试。热重载 / 安装时服务已就绪，所以重启前正常。
- **修复**：用 `ctx.inject(['webServer'], ...)` 与 `ctx.inject(['tools'], ...)` 等待服务可用后再注册；用真实 Cordis（`4.2.1`）的延时 provider 验证路由与 16 个工具自动出现、卸载后清理。
- **热重载对照**：在 `0.3.0-rc.5` 中通过 `plugin_manager set_plugin` 关闭再启用（服务已就绪的热重载）后，路由恢复注册（未登录返回 `401` 而非 `405`），面板数据重新显示。
- **真实 DSH 冷启动**：在隔离的临时 `DSH_HOME` 中用 `0.3.0-rc.5` web 模板创建 profile，安装 `0.5.1` 后全新启动进程；带 token 登录 Cookie 的 `POST /health-manager/api`（`action: "state"`）返回 `200` 与现有成员数据，未登录返回 `401`（不再是 `405`）。测试用临时 profile、进程与日志已清理。

## DSH 0.4 兼容性验证（2026-12-27，v0.5.2）

- **环境**：Windows desktop profile，DSH `0.4.0-rc.1`，Node `v22.20.0`。
- **版本门禁**：0.5.1 的 `engines.dsh: ^0.3.0-rc.5` 被判定 `incompatible-version`；0.5.2 改为 `^0.4.0-rc.1` 后重新打包为 `dsh-plugin-health-manager-0.5.2.tgz`。
- **真实安装与激活**：在 desktop profile 安装 0.5.2（`plugin_manager install_bundle`，`stage=enable`、`application=applied`、无 warnings）；`list_bundles` 显示版本 `0.5.2`、`enabled: true`、无 `error`，`rows` 含 `health-manager`；`list_plugins` 显示 `include:health-manager` 为 `enabled: true`、`fiberPhase: active`。
- **接口核对**：对照 DSH `0.4.0-rc.1` 安装包自带的升级指南（最高到 `v0.4.0-alpha.3`，之后没有条目）与实际包源码，插件使用的 Agent / tools / LLM / attachments / webServer / speechController 与 Client `__ModuleLoader__` / slots 接口均保持兼容，无需改动业务代码。
- **路由**：`GET` / `POST /health-manager/api` 未登录均返回 `401`（路由已注册，而非静态回退的 `405`）。
- **自动化自检**：`pnpm test` 13 项全部通过。
- **范围说明**：本轮未调用真实模型，未执行深度分析模型链路与浏览器 UI 交互；健康数据格式未改动。

## 真实环境联调记录（2026-12-26）

在 DSH `0.3.0-rc.5` 桌面 profile（插件通过 bundle 热重载生效，模型 `opencode-go/deepseek-v4.1-flash`）上使用临时合成成员完成真实端到端验证，测试后已删除临时成员。真实成员的目录与数据未改动。

### 基础链路与深度分析（v0.4.1）

- 真实模型 API 流程：3 步 / 5 次只读检索 / 约 50 秒完成，`submit_deep_analysis` 校验通过（5 条假设、5 条引用、12 个建议路径全部可定位）；历史、复用、过期、强制重跑、取消、删除、级联清理与去标识化 15 项检查通过，`health.json` 未被深度分析修改。
- 真实 Web 界面（独立 headless Edge 加载 DSH Web 面板）：打开健康管理 → 选择成员 →「深度分析」tab → 开始 → 确认框 → 运行进度 → 完成结果，界面无 console / page error；实际运行 4 步 / 7 次只读检索 / 1 分 28 秒，结果页完整显示摘要、风险分层、证据→结论关系图、证据详情、时间线、12 系统矩阵、假设、建议、引用与「分析过程」。
- 首轮真实联调发现：默认 `maxOutputTokens: 8000` 被推理模型内部思考耗尽（第 3 步输出 8000 token、未发出 submit），导致 `DEEP_NO_RESULT`；已将默认值提高到 24000、默认 `reasoningEffort: low` 并加强提示词，后续真实 API 与界面运行均成功。

### 后台慢跑与放宽上限（v0.5.0，同日临时成员测试后已删除）

- **场景 A（2 条体检 + 3 条记忆）**：真实 API 运行 `6 步 / 5 次只读检索 / wall 315 秒`。第 4 步提交被校验拒绝（4 项）、第 5 步修正后仍被拒（2 项）、第 6 步修正通过（最终 5 条假设 / 5 条引用）。此前旧的 120 秒墙钟会在修复提交前终止任务，旧的 6 步上限也没有重试余量；新默认值完整跑完。扣除 5 次约 30 秒的前台让行与步骤停顿后，有效工作约 159 秒。
- **场景 B（仅 1 条大体检记录、21 项指标 + 约 1.3k 字报告原文，0 条长期记忆）**：真实 API 运行 `5 步 / 4 次只读检索 / wall 238 秒`（4 次前台让行约 120 秒，有效工作约 113 秒）；第 4 步提交被校验拒绝、第 5 步修正通过，最终 6 条假设、1 条来源引用。旧 120 秒限制会在提交校验阶段终止；新预算完成。
- **让行真实生效**：A/B 的步骤 trace 显示首步立即开始，后续步骤间隔约 33 秒（30 秒让行上限 + 1.2 秒停顿）；`agents.list()` 将正在运行的根会话识别为前台并触发等待。真实运行中在前台让行窗口内取消：`cancel` 在 **186 ms** 内返回，状态 `cancelled`、`error: null`、无结果。
- **真实 Web 界面（headless Edge 加载运行中的 DSH Web GUI）**：选择场景 B 成员打开已完成结果（5 步 / 4 次只读 / 3 分 58 秒），点击「重新分析」→ 确认框显示「预计耗时 约 1–15 分钟…后台低优先级运行，会让位于繁忙的前台对话；安全上限 30 分钟 / 30 步」→ 启动后运行页显示 `已用时间 … / 上限 30 分钟`、`模型步数 1 / 30 步`、`只读检索 2 / 80 次`、`25 分钟后提示接近上限`、`30 分钟自动停止 · 低优先级后台运行` 与后台让行说明 → 完成页实际 4 步 / 5 次只读检索 / 3 分 25 秒，6 条假设、1 条来源引用，结果可视化正常；浏览器全程 0 个 console / page error。
- 测试结束后临时成员、临时脚本、测试 Cookie、headless Edge 配置与截图均已清理。

## 深色主题适配（2026-12-28，v0.5.5）

- **现象与根因**：深色主题下「添加」「上传体检报告」等主按钮显示为白底白字。插件此前把 `--dsw-alias-brand-primary` 当作主按钮背景色，同时把文字颜色硬编码为 `#fff`；该 token 在浅色主题下为近黑色、深色主题下为近白色（`#f9fafb`），文字因此与背景融为一体。
- **修复**：主按钮改用 `--dsw-alias-button-primary-fill`、`--dsw-alias-button-primary-hover` 与 `--dsw-alias-label-primary-foreground`；提示条、告警徽标、弹窗/抽屉遮罩与阴影、忙碌提示和视图切换阴影改用主题 token / elevation token；悬停通过 CSS 变量覆盖自定义选中底色；补充按钮、输入控件与成员列表的键盘焦点、原生 disabled 状态；免责声明和紧急度筛选激活项改用可读的文字色。
- **自动化自检**：`pnpm test` 的 13 项检查全部通过；`render-check.mjs` 新增 13 项主题回归断言，覆盖主按钮填充/前景色/悬停/自定义底色、禁用态、提示条、遮罩与 elevation、焦点环，以及界面样式中除 canvas 图片底色外不残留颜色字面量。
- **实时检查**：通过 `plugin_manager` 在 desktop profile 将插件更新为本地目录链接（`0.5.5`，`application: applied`）；`cordis_inspect` 的 `Slots.listSubTree(main)` 确认 `health-manager` 仍为 active。本轮未进行真实浏览器明暗主题截图对比，视觉效果需刷新页面后确认。

> 以上为历史联调记录，用于说明功能在真实 DSH + 模型环境中的行为；不构成对任何模型、网络或环境下的结果保证。医疗相关输出仅供健康管理参考，不能替代医生诊断。
