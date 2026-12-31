# 更新日志

本项目的显著变更记录在此。每个版本的完整发布说明、安装包与校验值见 [GitHub Releases](https://github.com/freezeLUO/dsh-health-manager/releases)；版本号遵循 [SemVer](https://semver.org/lang/zh-CN/)。

## [0.6.1] – 2026-12-31

- **健康建议更易读**：健康建议卡片默认先展示总体风险、重点摘要与最多 3 条优先关注项，完整系统评估、风险提示、饮食、健身、监测等分组按需展开，长文本支持展开查看全文。
- **饮食建议更易读**：单餐建议与周回顾默认展示摘要、注意事项和调整建议，做得好的方面与详细依据放入可展开区域，免责声明保持可见。
- **交互与无障碍**：新增可复用的折叠组件与无障碍展开/收起控件，补充健康建议和饮食建议的渲染回归测试。

## [0.6.0] – 2026-12-31

- **「可能的问题」重做为「健康线索」**：从每次覆盖式生成的“风险报告卡片”改为持续积累的隐藏健康线索，并将用户可见名称统一为更正式、准确的「健康线索」。后台先从全量记录派生纵向画像（症状反复次数/跨度/性质、异常指标、已知诊断），由隐藏问题线索目录和模型提出候选，再经独立证据复核；只有跨日期多条线索或“客观异常 + 相关症状”达到门槛才展示，默认最多 3 条。证据不足的候选留在内部观察池。
- **稳定身份与用户决定**：`hypotheses.json` 升级为 v2（`clues` / `watching` / `decisions` / `archive`），v1 自动迁移。推断结果与用户决定分开保存，评估期间提交的驳回不会被覆盖；已驳回/已就医排除/已确认按稳定 key 过滤，模型换用同义词也不能重新提出，只能手动恢复。
- **界面精简**：卡片只显示观察到的模式、可能需要排查的方向、简短理由和一个下一步；证据、缺失信息、红旗症状折叠到「查看依据」。已有的驳回/排除/确认记录折叠在页面底部并可恢复；紧急规则预警继续独立置顶。
- **深度分析合并**：深度分析验证后的假设按稳定 key 并入同一个线索库，且不覆盖用户决定；深度页面不再重复渲染第二套假设卡片，只保留健康建议与复核提示。
- **推断与会话**：新增 `host/clue-catalog.js`、`host/clue-facts.js`；推断分“候选生成 + 证据复核”两次模型调用。`health_hypotheses` 工具返回新字段并保留旧字段兼容；`health_hypotheses_feedback` 支持 `dismissed` / `ruled-out` / `confirmed` / `restore` 与 `reason`。
- **测试**：新增 `test/clue-inference-check.mjs`、`test/clue-lifecycle-check.mjs`，覆盖纵向目录触发、观察池转正、活跃上限、v1 迁移、并发反馈、深度合并、同义词抑制与证据失效。

## [0.5.8] – 2026-12-31

- 整目录备份与恢复：新增 `pnpm backup` 与 `pnpm restore` 命令（`scripts/backup.mjs`、`scripts/restore.mjs`、`scripts/backup-lib.mjs`），备份整个 `dataDir`（成员 `health.json`、报告、长期记忆、饮食记录与照片等）为带清单的快照；支持自定义数据目录与备份目录（`--data-dir` / `--out`、`HEALTH_MANAGER_DATA_DIR` / `HEALTH_MANAGER_BACKUP_DIR`），恢复前校验快照并自动创建 `pre-restore` 备份，校验或恢复失败不改动现有数据。
- 回归测试全量接入：`test/run-all.mjs` 新增 `regression-check.mjs` 与 `backup-restore-check.mjs`，全量检查由 15 项增至 17 项；新增备份/恢复 CLI、快照校验与路径保护的回归测试。
- CI 与发布自动化：CI 增加 `npm pack` 冒烟检查；新增 `release.yml`，推送 `v*` tag 后自动运行测试、打包并创建/更新 GitHub Release 与安装包附件。
- 文档与包信息：README 中英文新增饮食照片记忆功能说明与备份/恢复用法，更新安装示例至 v0.5.8；`package.json` 补充饮食/备份相关关键词与命令。

## [0.5.7] – 2026-12-30

- 饮食照片记忆：新增「饮食记忆」Tab，支持上传餐食照片（JPG/PNG/WebP，单张不超过 8MB）→ 识别为可编辑草稿 → 用户确认后才保存到时间线；也支持手动补录、编辑（标记为人工修正）与删除。每位成员独立保存 `meals/meals.json`、照片与一天有效的识别草稿，照片识别不会直接写入历史。
- 营养估算与饮食档案：食物条目包含份量、主要食材、热量区间、蛋白质、碳水、脂肪、纤维、钠、糖等估算值；提供 7/30/90 天统计、常见食物汇总与高钠/高糖餐次提示。饮食档案（过敏原、限制、目标、健康状况、备注）可编辑，并基于过敏原别名做本地确定性筛查，命中时在单餐建议中给出明确提醒。
- 单餐建议与周回顾：新增餐食照片识别与饮食建议接口，生成单餐建议并可保存周回顾；周回顾写入周汇总快照。健康记录建议与就医摘要会引用近期饮食概况，单餐建议会结合成员健康背景。
- 保留策略与隐私：照片、明细与周快照的保留周期可配置（天数 0/30/90/365，周 4/12/26/52）；照片过期先删除照片字节并保留结构化明细，明细过期后保留周快照。照片和记录保存在本机成员目录，仅将本次识别/建议所需内容发送给已配置的模型服务。
- API 与集成：新增 `meal.state`、`meal.profile.update`、`meal.analyze`、`meal.save`、`meal.update`、`meal.delete`、`meal.advice`、`meal.summary`、`meal.weeklyReview` action 与照片读取路由；就医摘要新增「近期饮食概况」，前端新增饮食记忆面板。新增 `test/meals-check.mjs` 回归测试并纳入 `run-all`，全量 15 组检查通过。

## [0.5.6] – 2026-12-29

- 体检报告识别质量检查与原文证据：为每个体检指标自动匹配报告原文中的证据句，并在 LLM（大语言模型）识别结果中把证据规范化为 {quote, page, source}，新增报告质量评分与问题列表，覆盖空报告、缺失证据、单位/范围推断、单位不匹配、可疑数值、范围冲突、重复指标等情况，前端在识别草稿中展示证据与质量提示。
- 指标趋势对比：按指标聚合历史记录，计算最近两次的差值、变化百分比与趋势（up/down/stable/changed），并保留最多 24 个历史点。支持状态变化与异常项的排序展示；API 新增 indicators.compare，并将结果整合进成员详情。前端新增指标趋势对比视图。
- 复查待办与就医摘要导出：新增 followups.js：异常体检指标自动生成复查提醒（高压/偏高 30 天高优先级、偏低/异常 60 天中优先级），并去重；支持手动增删改查、完成/取消/重新打开及逾期统计。新增 visit-summary.js：按时间窗口生成包含成员信息、趋势、异常指标、用药、风险提醒、复查待办与近期记录摘要的就医摘要，支持 Markdown/HTML 导出，HTML 可打印且对内容做转义、避免泄漏私人备注与报告原文。API 与前端已接入复查待办面板及摘要导出。


## [0.5.5] – 2026-12-28

- 适配 DSH 深色主题：主按钮改用 `--dsw-alias-button-primary-fill` / `--dsw-alias-button-primary-hover` 与 `--dsw-alias-label-primary-foreground`，修复「添加」「上传体检报告」等按钮在深色模式下白底白字、文字不可读的问题；悬停通过 CSS 变量保留自定义选中底色，并补充键盘焦点与原生 `disabled` 状态。
- 提示条、告警徽标、弹窗遮罩、弹窗/抽屉阴影、忙碌提示和关系图视图切换改用主题变量与 elevation token，移除界面样式中硬编码的白色/`rgba()` 颜色。
- 同步修复深色与浅色下的小字可读性：免责声明和紧急度筛选中激活项改用正文/次级文字色，`idle` 只作为状态圆点与描边；输入框、下拉框、多行文本框和成员列表补充 `:focus-visible` 焦点环。

## [0.5.4] – 2026-12-28

- 修复「重新评估」后可能显示「模型返回的内容不是有效 JSON 对象」的问题：风险假设生成此前只预留 2800 输出 tokens，推理模型在给出完整 JSON 前就可能耗尽预算而被截断；现将预算提高到 12000 tokens，并在模型因长度上限截断时给出明确错误而非误报 JSON 无效。
- 「可能的问题」页在评估成功但未发现风险时明确显示「暂未评估出风险。」；评估失败仍显示失败原因与重试指引，两者不再混淆。

## [0.5.3] – 2026-12-28

- 修复了一些问题
- API：为非法 URL 编码、无效成员或记录、缺失文件等情形补上明确的 400/404 响应，异常时返回友好的错误信息，不暴露内部细节。
文件安全：报告文件路径被限制在成员 reports/ 目录内，删除记录时只会清理该目录下的归档文件；批量上传会先校验全部图片再写入磁盘，并拦截不支持的图片格式。
- 长期记忆：修复记忆日志末行缺少换行符时追加内容会粘连的问题；编辑记忆和导入外部观测时增加长度校验，并限制来源和标题字段长度。
- 风险推断：完善否定词及“未来、不仅、不同、不断”等词的识别；已否定或已缓解的发热表述不再误触发，危险信号的急症判定保持不变。
- 新增 test/regression-check.mjs 回归测试，并补充 inference-check.mjs 的发热与否定词用例。

## [0.5.2] — 2026-12-27

适配 DSH `0.4.0`。

- 将 `engines.dsh` 从 `^0.3.0-rc.5` 更新为 `^0.4.0-rc.1`：接受 DSH `0.4.0-rc.1` 及后续 `0.4.x`（含 `0.4.0` 正式版），不再接受 `0.3.x`。
- 对照 DSH `0.4.0-rc.1` 安装包自带的升级指南与实际包源码，核对插件使用的 Host / Client 接口：`ctx.agents.create()`、Agent 作用域（`tools.register` / `restrict` / `guard`、`systemPrompt.section`、`agent/pre-step`）、`llm.stream()` / `resolveModelInfo()`、`agentDefaultModel`、`attachments`、`webServer`、`speechController`，以及 `__ModuleLoader__` 与 `slots`（`main` / `sidebar.panellist`）均保持兼容，无需改动业务代码。
- 在 DSH `0.4.0-rc.1` 的 desktop profile 上安装新包并验证插件正常加载，详见 [docs/verification.md](docs/verification.md)。

## [0.5.1] — 2026-12-27

修复 DSH 冷启动后健康管理面板显示「无法连接插件服务：请求失败（HTTP 405）」、`health_*` 工具没有注册的问题。

- 宿主入口改用 `ctx.inject(['webServer'], ...)` 与 `ctx.inject(['tools'], ...)` 注册 API 路由和工具，等待可选服务真正进入 ACTIVE 后再注册，并在服务替换时自动重建。此前在冷启动阶段通过 `ctx.get()` 读取服务：HTTP 服务尚在监听启动（`LOADING`）时返回 `undefined`，注册被跳过且不会重试，POST `/health-manager/api` 因而落入静态资源回退路由并返回 405。热重载/安装时服务已就绪，所以只有重启后会暴露。
- 新增 `test/activation-check.mjs`（已加入 `pnpm test`）：模拟 webServer 与 tools 晚于 `apply()` 激活，验证前缀路由、16 个工具与卸载清理。

## [0.5.0] — 2026-12-26

深度分析：放宽安全预算，低优先级后台慢跑。

- 默认预算由 6 步 / 10 次只读检索 / 120 秒调整为 **30 步 / 80 次只读检索 / 30 分钟**；单次工具输出 8000 字符、累计 160000 字符；`maxOutputTokens` 保持 24000、`reasoningEffort` 保持 `low`。
- 新增后台低优先级策略：后续步骤间默认停顿 1.2 秒；若 `ctx.agents.list()` 显示其它前台 Agent 正在运行，则让行等待前台空闲，每步最多等待 30 秒；首步立即开始，停止/取消/超时仍能及时响应。
- 运行页显示「已用时间 / 上限 30 分钟」「模型步数 / 30 步」「只读检索 / 80 次」与后台运行说明；确认框更新预计耗时（约 1–15 分钟）与安全上限。
- 新增步骤停顿、前台让行、让行中取消等测试；在真实 DSH `0.3.0-rc.5` + 真实模型完成场景 A/B 与 Web 界面联调，详见 [docs/verification.md](docs/verification.md)。

## [0.4.1] — 2026-12-26

新增用户手动触发的「深度分析（Agent 模式）」。

- 独立 DSH side 会话中，通过 5 个快照绑定的只读工具（`deep_overview`、`deep_list_records`、`deep_get_record`、`deep_search_memory`、`deep_trends`）与 `submit_deep_analysis` 交叉核对证据，输出独立保存的风险假设与健康建议。
- 严格校验结构、长度、诊断式措辞、证据引用与原文匹配；结果保存在每人 `deep-analysis/` 目录，不修改 `health.json`、既有建议、假设或反馈。
- 新界面：深度分析 tab、确认框、运行进度、结论摘要与风险分层、证据→结论关系图、证据时间线、12 系统关注矩阵、历史分析抽屉与过期/重跑状态。
- 修正推理模型输出预算：默认 `maxOutputTokens` 提高到 24000、`reasoningEffort` 默认 `low`。

## [0.3.2] — 2026-12-25

内置 PDFium 全页识别与自动建议修复。

- PDF 渲染改用内置 `@hyzyla/pdfium`（WebAssembly），移除对 Poppler / Ghostscript 的依赖，默认 120 DPI 渲染全部页面。
- 超过 20 页的 PDF 自动分批识别（相邻批次重叠 1 页）并去重合并；长期记忆中的 PDF 同样分批。
- 提高报告提取与建议生成输出上限；模型瞬时失败有限重试，修复保存记录后自动建议缺失的问题。
- 修复 `health_*` 工具输出含 `undefined` 字段被 Host 判为无效 JSON 的问题。

## [0.3.1] — 2026-12-24

合并发布「长期健康记忆」与「潜在健康问题实时推断」。

- 每人独立的长期健康记忆库：文字、文本文件、图片、PDF、录音/音频转写；时间线、关键词/分类/日期检索、编辑与删除、Markdown 导出、原始附件留档。
- 每次新增记忆、日常记录或体检记录后：先执行本地确定性急症规则筛查，再在后台结合长期记忆生成带证据的风险假设；支持「符合我的情况 / 不太对 / 医生已确认 / 已排除」反馈。
- 新增长期记忆存储、检索、急症规则、证据校验、后台假设与反馈测试；合入真实安装联调中修复的问题。

## [0.1.1] — 2026-12-24

修复上传体检报告的拖放体验。

- 「上传体检报告」弹窗支持整窗拖入文件，松开后自动开始识别；修复被页面级拖放层或聊天输入框吞掉的问题。

## [0.1.0] — 2026-11-09

首个版本：多成员健康管理。

- 每人一份健康档案、多成员切换、体检报告导入与确认、日常健康记录、基于《长寿管理》框架的 AI 风险与建议、历史与趋势、聊天 `health_*` 工具。

[0.5.2]: https://github.com/freezeLUO/dsh-health-manager/releases/tag/v0.5.2
[0.5.1]: https://github.com/freezeLUO/dsh-health-manager/releases/tag/v0.5.1
[0.5.0]: https://github.com/freezeLUO/dsh-health-manager/releases/tag/v0.5.0
[0.4.1]: https://github.com/freezeLUO/dsh-health-manager/releases/tag/v0.4.1
[0.3.2]: https://github.com/freezeLUO/dsh-health-manager/releases/tag/v0.3.2
[0.3.1]: https://github.com/freezeLUO/dsh-health-manager/releases/tag/v0.3.1
[0.1.1]: https://github.com/freezeLUO/dsh-health-manager/releases/tag/v0.1.1
[0.1.0]: https://github.com/freezeLUO/dsh-health-manager/releases/tag/v0.1.0
