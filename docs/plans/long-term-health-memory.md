# 长期健康记忆库 + 潜在疾病实时推断：开发计划

> 状态：已实现并发布（2026-12-24）。原计划的 `v0.2.0`（长期记忆核心）与 `v0.3.0`（实时推断）合并为 `v0.3.1` 交付；发布说明见 README 与 GitHub Release。
> 基线：`dsh-health-manager@0.1.1`，运行环境 DSH `0.3.0-rc.5`，`desktop` profile。
> 本文把“长期记忆”“多模态记录”“实时推断潜在疾病”拆成可独立验收的里程碑；不改变现有体检报告、日常记录和健康建议的用法。

## 1. 目标与边界

### 1.1 要做的事

1. **长期健康记忆库**：为每位成员持续记录并保留：
   - 主观感受：不舒服、疼痛、头晕、睡眠、情绪、食欲等；
   - 用药：吃了什么药、剂量、频次、开始/停药、过敏与不良反应；
   - 医疗信息：医生说过什么、诊断名、检查结果、复诊安排、手术/住院；
   - 设备数据：手环/手表/体脂秤的步数、睡眠、静息心率、HRV、血氧、体重等；
   - 原始材料：文字、照片/截图、PDF、文本文件、语音（转写 + 原始音频）。
2. **可追溯**：每条记忆都能看到来源（原始文字/截图/音频/文件）、录入时间、由谁确认、是否被修正。
3. **可检索、可被 Agent 使用**：面板时间线/搜索 + 聊天工具；新会话里提到健康问题时能召回相关记忆。
4. **实时推断潜在健康问题**：每次新增记忆后，尽快给出“可能需要关注的方向”，附支持/反证、缺失信息、建议补充的检查或就医方向。
5. **用户可控**：确认、纠正、删除、导出；按成员隔离；默认本地保存。

### 1.2 明确不做的事（安全边界）

- **不是诊断**：输出使用“可能的方向 / 风险假设 / 建议就医确认”，绝不输出“你患有 X 病”。不替代医生，不提供处方、剂量调整或自行停药建议。
- **不自动下结论**：低置信度的模型提取先进入待确认队列；药物、过敏、医生诊断这类高风险字段必须经用户确认后才成为“确认事实”。
- **不做无声外传**：健康记忆默认只存在本机 `dataDir`；调用模型/语音识别时只发送必要片段，UI 明确提示将发送的范围。
- **不把 AI 自己的推断当证据**：上一轮生成的风险假设、建议，只作为“派生结论”保存，不能回灌为检测到的事实；避免循环强化。
- **紧急情况优先**：明确的危险信号（胸痛、卒中征象、严重过敏、呼吸困难、意识改变等）走确定性规则，先提示立即就医/急救，不等大模型。

> 医学内容（危险信号规则、疾病方向、建议检查）需要由有资质的医生审核后再作为正式功能发布；审核前明确标记“实验性 / 仅供健康管理参考”。

## 2. 调研结论与复用策略

### 2.1 DSH 现有能力（本机实测）

- 运行版本 `0.3.0-rc.5`；当前 profile 已启用官方 `@deepseek-ai/dsh-experimental-voice-input-bundle`。
- Host 服务中有：
  - `speechController.transcribe({ audioBase64, providerId?, language? }, signal)`：输入为规范 WAV（base64），返回 `{ text, audioSeconds, inferenceSeconds }`；provider 可以是本地 SenseVoice 或云端 DeepSeek 语音；不写 Session 事件。
  - `llm`：当前已配置模型（本机 `opencode-go / deepseek-v4.1-flash`），支持文本与图片输入；`resolveModelInfo` 可探测图片能力。
  - `attachments`、`webServer`、`tools`、`systemPrompt`、`agentDefaultModel`、`storage` 等。
- DSH **没有**通用的 `ctx.memory` 服务；官方文档只提供通过 MCP 连接第三方记忆系统的互操作示例（Memorix、MCP Reference Memory、Engram 等），它们偏“项目/助手记忆”，不是健康时间线。
- 插件实践：不要向 Session 写入自定义事件类型；插件自有数据放在自己的存储里；工具通过 `ctx.tools.register`；UI 通过 slots + 主题变量；提示词用 `ctx.systemPrompt.section`，按需注入用 `agent.inject`。详见实现阶段对照 `dsh-doc` 的 practices。

### 2.2 开源项目与 DSH 记忆插件对比

| 候选 | 类型/许可 | 与当前 DSH 兼容性 | 可借鉴 / 是否直接依赖 |
|---|---|---|---|
| [dsh-plugin-memory](https://github.com/LittleBlackTong/dsh-plugin-memory) `0.22.3` | DSH 插件，MIT | `engines.dsh: ^0.3.0-rc.1`（按 semver 接受 rc.5；需 Phase 0 实测） | 很成熟的 Markdown+Git 记忆、BM25F 召回、记忆面板、`/memory`、consolidate/forget、打包迁移。**但它会在每次会话启动自动注入全局记忆**，且以页面/对话为单位，不适合直接存放敏感健康时间线。倾向“借鉴设计 + 可选共存”，不把健康数据写进去。 |
| [@asherliner/dsh-memory-connect](https://github.com/Asher-2000/dsh-memory-connect) `0.6.1` | DSH 插件，MIT | peer 声明停留在 DSH 0.1/0.2 时代（`dsh-session ^0.1.0-rc.7` 等），无法通过 0.3.0-rc.5 的兼容检查 | 最贴近我们需求的设计：SQLite FTS5、RRF 语义召回、**时态记忆（valid_from / valid_until / supersedes）**、信任模型、按轮摘要。借鉴其“时态 + 来源信任”模型，不直接依赖。 |
| [StrataGate-AgentMemory](https://github.com/diqierjia/StrataGate-AgentMemory) | DSH 插件，MIT | 已合并 DSH 0.3 兼容 PR；功能较重 | 六层记忆、时间衰减、知识图谱、每日笔记。可借鉴衰减与分层；它是工作型长期记忆，不是健康领域模型，不直接依赖。 |
| [Mem0](https://github.com/mem0ai/mem0) | Python/Node 记忆层，Apache-2.0 | 非 DSH 插件，需自托管服务 | 借鉴“抽取 → ADD/UPDATE/DELETE/NOOP → 冲突消解”的写入管线；不引入 Python sidecar，避免运行与隐私复杂度。 |
| [Zep / Graphiti](https://github.com/getzep/graphiti) | 时态知识图谱，Apache-2.0 | 需自托管服务，重 | 借鉴双时间（发生时间 vs 记录时间）与时间有效区间；健康症状/用药变化正好需要这种语义。 |
| [Letta (MemGPT)](https://github.com/letta-ai/letta) | Agent 记忆框架 | 非 DSH 插件，重 | 借鉴“核心记忆 / 档案记忆 / 按需检索”的分层；不引入。 |
| MCP Reference Memory / Memorix / Engram | 官方 DSH 文档测试过的 MCP 记忆 | 可经 `dsh-mcp-client` 接入 | 偏项目知识图谱/启发式记忆，缺少健康领域结构、多成员隔离与原文证据链；作为将来“外部记忆适配器”的候选，不作为核心。 |
| [@yushenghai/dsh-memory-plugin](https://github.com/yushenghai1106/dsh-memory-plugin) | DSH 插件，MIT | peer 依赖停留在 `^0.1.2-alpha.2`，不兼容 0.3.0-rc.5 | 不采用；它的“storage-domain 事实/关系边 + 嵌入器”结构可参考。 |

**结论**：不直接启用一个通用记忆插件来存健康数据。理由：
1. 现有兼容的 `dsh-plugin-memory` 会全局自动注入，可能把敏感健康内容带进无关会话；且没有按成员隔离、时态事件和体检指标/用药结构。
2. 时态设计最接近的 `dsh-memory-connect` 与当前 DSH 0.3.0-rc.5 不兼容。
3. 我们需要的是“健康领域记忆 + 证据链 + 推断”，通用插件替代不了领域层；但可以借鉴成熟实现，并把存储/检索接口做成可替换适配器，未来可接外部记忆 MCP。

### 2.3 健康/可穿戴/分诊参考

| 参考 | 可借鉴点 | 注意 |
|---|---|---|
| [Chasingwind-Z/symptom-checker](https://github.com/Chasingwind-Z/symptom-checker) | MIT；红/黄/绿紧急分级、按紧急度限制追问、RAG 证据卡、人群过滤、“给下一步行动而不是只说建议就医”的表达 | 自策展知识 50 条仍标“待医学审核”；只借流程与表达，不直接照搬医学内容 |
| [ClinTriage-Agent](https://github.com/anayy09/ClinTriage-Agent) | 确定性工具（危险信号、NEWS2/qSOFA 等）作为可信来源，LLM 只负责编排与解释；输出引用指南 | 偏院内/临床，不把院内评分直接套到日常手环数据上 |
| [Open Wearables](https://github.com/the-momentum/open-wearables) | 自托管可穿戴数据平台，统一 Garmin / Oura / Whoop / Polar / Suunto / Apple Health / Samsung Health / Google Health Connect 等 | 需要 PostgreSQL/Redis/Docker；v1 先做文件导入，v2 再接它的 REST API |
| [Mem0](https://github.com/mem0ai/mem0) / [Graphiti](https://github.com/getzep/graphiti) | 抽取/更新/去重、时态知识图谱 | 仅作架构参考 |
| ICD-10 / RxNorm / openFDA | 疾病/药品规范化、药品标签与不良反应 | 注意术语许可与服务条款；v1 只做轻量内置映射 + 可选查询，不打包受限术语库 |

## 3. 总体架构

```
┌──────────────────────── 输入层 ────────────────────────┐
│ 文本 / 粘贴  │  文件拖放 (PDF/图片/文本)  │  语音录制/音频  │  手环导出  │
└───────────────────────┬─────────────────────────────────┘
                        ▼
          ┌──────── 采集与规范化 ────────┐
          │ 保存原始 blob + sha256       │
          │ 语音 → DSH speechController  │
          │ PDF → 内置 PDFium 渲染       │
          │ 图片 → 多模态模型 / OCR      │
          │ 解析/校验/去重/待确认        │
          └──────────────┬──────────────┘
                         ▼
   ┌──────────────── 健康记忆库（按成员隔离）────────────────┐
   │ events.jsonl（追加式事实源，含来源/时间/原文引用）      │
   │ 实体与事实（症状/药物/疾病/指标/医生/机构）             │
   │ 时态索引（valid_from/valid_until/supersedes）           │
   │ BM25 检索 + 可选向量 + 实体/时间过滤                    │
   └───────────┬───────────────────────────┬─────────────────┘
               ▼                           ▼
    ┌── 检索/Agent 工具 ──┐       ┌── 实时推断引擎 ─────────┐
    │ health_memory_*      │       │ 1) 确定性危险信号规则   │
    │ 时间线/搜索/摘要     │       │ 2) 相关记忆检索/时间窗  │
    │ 健康对话按需召回     │       │ 3) LLM 结构化假设       │
    └──────────────────────┘       │ 4) 证据校验/去重/反馈   │
                                   └───────────┬─────────────┘
                                               ▼
                                   ┌── 健康问题卡片/预警 ──┐
                                   │ 紧急度 + 支持/反证    │
                                   │ 缺失信息 + 建议检查   │
                                   │ 用户/医生反馈闭环     │
                                   └───────────────────────┘
```

### 3.1 存储布局（不破坏现有数据）

```
<dataDir>/<personId>/
├── health.json                 # 现有：person + records + advices（保持兼容，必要时只增字段）
├── reports/                    # 现有：体检报告归档
└── memory/                     # 新增
    ├── events.jsonl            # 追加式事实源：原始文本、结构化抽取、修订、确认、删除记录
    ├── hypotheses.json         # 当前/历史风险假设（派生缓存，可重建）
    ├── index.json              # 可重建的 BM25/实体/时间索引；启动时增量或重建
    ├── blobs/<sha256>.<ext>    # 原始文件/图片/音频/手环导出
    └── exports/                # 用户导出（Markdown/JSON）
```

- 纯 JavaScript + 本地文件，不引入 native/数据库依赖，不改变现有“无需构建、可离线保存”的安装方式。
- `events.jsonl` 是唯一事实源；索引和假设是可删除重建的缓存。写入采用临时文件 + 原子替换/追加校验，损坏时从 journal 恢复。
- 多成员严格按 `personId` 隔离；共享的只有通用医学词表/规则，不共享个人向量或摘要。
- 规模预期：每天几条到几十条、持续数年仍很小；原文 blob 另计。超过阈值（如单成员 5 万事件）再评估 SQLite FTS5 后端；接口先抽象好。

### 3.2 数据模型（核心）

| 类型 | 关键字段 | 说明 |
|---|---|---|
| `MemoryEvent` | `id, personId, occurredAt, recordedAt, category, narrative, entities[], measurements[], source, status, confidence, revisionOf?` | 一天内可有多条；`occurredAt` 与 `recordedAt` 分开；“昨天开始头痛，今天才记”不乱序 |
| `Entity` | `type: symptom / drug / condition / bodyPart / clinician / organization / food / activity, name, normalizedId?, aliases[]` | 支撑“这半年吃过哪些药”“医生说过什么”检索 |
| `Measurement` | `metric, value, unit, qualifiers` | 复用现有 `indicators` 的命名/别名和派生指标逻辑 |
| `Source` | `kind: text / voice / file / image / wearable; blobSha256?, fileName?, transcript?, rawText?, importedFrom?` | 每条结论可回溯到原文/音频/文件；语音保留原始音频 + 可编辑转写 |
| `MemoryFact` | `subject, predicate, object, validFrom, validUntil, status, evidenceEventIds[]` | 例如“对青霉素过敏（2024 确认）”“2026-11 起服二甲双胍 500mg bid”；可被新事实 supersede |
| `Hypothesis` | `id, label, icd10?, urgency, confidence, status, supportingEventIds[], contradictingEventIds[], missingInfo[], nextSteps[], redFlags[], model, evidenceHash, generatedAt, feedback` | “可能方向”而非诊断；引用必须解析到真实 event id |

`Hypothesis.status`：`new → watching / needs-info → supported / doctor-confirmed / ruled-out / dismissed`。  
`urgency`：`emergency（立即就医）/ urgent（尽快就医）/ see-doctor（预约就诊）/ self-monitor（观察记录）/ insufficient（信息不足）`。

### 3.3 多模态采集与抽取

1. **文字 / 粘贴**：用户主动输入视为确认内容，直接写入事件；抽取只做实体/结构化补充。
2. **文件**：
   - `.txt/.md/.csv/.json` 直接读文本；
   - PDF 由内置 `renderPdfPages`（PDFium WebAssembly，无需系统工具）渲染为图片，再走多模态模型；
   - 图片/截图（药盒、病历、检查单、手环截图）走多模态模型；
   - 其它二进制先归档并提示“可补一句说明”，不假装能理解一切格式。
   - 复用并重构现有 `ReportDialog` 的拖放能力（`aria-modal` + 文档捕获阶段接管 + 自动识别），抽取 “采集组件” 供记忆库复用。
3. **语音**：
   - 浏览器录音（`MediaRecorder` / WebAudio）→ 转为 DSH 语音服务要求的 16k 单声道 WAV；长音频按静音切段，逐段 `speechController.transcribe`；
   - 复用已启用的 Voice input provider（本地 SenseVoice 或 DeepSeek 云端）；provider 不可用时明确提示“仅保存音频/手动补文字”；
   - 保存音频 blob + 可编辑转写；转写确认后再进入抽取。医疗专名可配置提示/热词，降低误识别。
4. **手环/可穿戴**：
   - v1：文件导入（Apple Health `export.xml`、常见手环导出的 CSV/JSON/Excel 转 CSV）+ 截图识别；
   - 聚合为日级指标事件（步数、睡眠、静息心率、HRV、血氧、体重、运动），原始文件归档；异常片段单独成事件供推断；
   - v2：接入 [Open Wearables](https://github.com/the-momentum/open-wearables) REST API（需用户自行部署）或其它导出同步。
5. **抽取管线**：
   - 规则先识别日期、剂量、单位、数字、常见药名/症状；
   - 需要时调用当前配置模型输出严格 JSON（事件类型、实体、测量值、时间、原文引用片段）；
   - 原文引用必须能在输入文本中找到；找不到的候选标记低置信度；
   - 按 `(personId, date, normalized entities, value)` 去重；与旧事实冲突时进入“需要确认”而不是静默覆盖。

### 3.4 检索与 Agent 工具

- 检索：BM25（中文按 2/3/4-gram + 英文词）+ 实体过滤 + 时间范围 + 近因加权；向量检索作为可插拔增强（仅当有本地/配置的嵌入提供方），不强依赖。
- 时间语义：默认优先“当前有效事实 + 近期事件”，但查询“去年 3 月医生说过什么”时按 `occurredAt` 精确回溯，并用 `validFrom/validUntil/supersedes` 过滤已过时用药/诊断。
- 新增聊天工具（名字待实现时定稿，保持现有 `health_*` 风格）：

| 工具 | 作用 |
|---|---|
| `health_memory_capture` | 让 Agent 把对话中的健康信息写入指定成员记忆（文本；返回待确认/已确认事件） |
| `health_memory_search` | 按成员、关键词、类型、时间范围检索，返回带证据 ID 的摘要 |
| `health_memory_timeline` | 某成员按日期倒序的时间线，可按实体过滤 |
| `health_memory_confirm` | 确认/修改待确认抽取（药、过敏、诊断等） |
| `health_memory_forget` | 删除指定事件/事实并级联清理索引与 blob（可审计、可撤销队列） |
| `health_hypotheses` | 查看当前风险假设、紧急度、证据与缺失信息；可选触发重新评估 |
| `health_hypotheses_feedback` | 用户/医生反馈（准确、不准确、已就医、已确诊/排除） |

- 跨会话召回：默认**不全局注入**；仅当用户消息涉及健康/成员姓名时，向 `agent.inject()` 注入最多 5–8 条相关证据摘要（带“不确定/待确认”标记和 token 预算），或在健康面板里展示。可在设置里关闭。
- 与现有健康建议协作：生成“长寿管理”建议时，附加一小段“相关长期记忆摘要”，并把生成的建议以 `derived` 类型存档，不作为检测事实。

### 3.5 实时推断引擎（核心难点）

**流程（每次新事件 / 新指标 / 手动刷新时触发；防抖、去重）**：

1. **规则层（同步，<100ms）**
   - 危险信号词/语义模式：胸痛/胸闷持续、呼吸困难、卒中征象（面瘫/言语不清/肢体无力）、严重过敏/喉头水肿、意识改变/抽搐、大量出血、持续高热伴颈强直、孕产相关出血、明确自伤念头等；
   - 简单的药物核对：重复成分、已知过敏、明显相互作用提示、停药/漏服线索；
   - 手环阈值：极低血氧、异常高/低静息心率、长时间未活动等（需结合设备与个体基线，只提示“建议复测/咨询”，不直接下病名）。
   - 命中 `emergency`：立即在 UI 顶部显示醒目提示“请立即联系急救/前往急诊”，并给出去人陪同/携带用药清单等实用信息；不等 LLM。
2. **检索层**
   - 围绕新事件 + 相关长期事实取时间窗（如近 14 天 + 相关既往史 + 当前用药 + 最近检验）；
   - 只发送去标识化片段（年龄/性别/身高、时间、症状/用药/指标、相关证据 ID）；不发送姓名、地址、文件名中的个人信息。
3. **LLM 假设层（异步）**
   - 输出严格 JSON：`hypotheses[]`，每个包含 `label`、`urgency`、`confidence`（low/moderate/high，不用伪精确概率）、`supportingEventIds`、`contradictingEventIds`、`missingInfo`、`suggestedNextSteps`（检查/科室/时间窗）、`whenToSeekCare`、`cannotMiss`（需要排除的严重情况）；
   - 只允许引用传入的真实 `eventId`；程序校验引用，找不到的丢弃并记录；没有证据的假设不展示；
   - 只输入已确认事实作主要证据；待确认提取单独标“待确认线索”，不当作确诊依据；明确禁止“依据旧 AI 假设推出新假设”。
4. **聚合与状态管理**
   - 新假设与既有假设按 `label/ICD-10` 匹配合并；新证据可升级/降级/标记已解决；证据过期/新增反证会触发重新评估；
   - 缓存 `evidenceHash`（相关事件 ID + 版本 + 模型 + 提示词版本）；内容不变不重复调用模型；
   - 用户/医生反馈改变状态（`doctor-confirmed` 最高可信度；`dismissed/ruled-out` 不再反复提示）。
5. **“实时”的定义与性能目标**
   - 紧急信号：保存后 <1 秒内出现；
   - 一般风险假设：本地规则即时 + 后台 LLM 评估，常见 <10–15 秒（取决于模型）；
   - UI 通过轮询或 SSE 接收状态（`待分析/分析中/已更新/失败重试`），显示上次评估时间；模型不可用/离线时规则照常工作，并标注“完整评估暂不可用”。

### 3.6 健康推断的安全护栏

- 所有结论明确“可能方向”，不是诊断；不出现“确诊”“排除”，除非用户/医生手动标记。
- 每条结论必须带：证据（可点回原文/音频/文件）、缺失信息、下一步行动、何时需要就医。
- 对“不能排除严重疾病”的情况显式提示；不要用“可能性低”安慰用户而掩盖危险信号。
- 不提供处方/剂量/停药/换药指令；用药问题提示“请让医生或药师核对”。不推荐购买药物/保健品。
- 对高风险内容（自伤、家暴、传染病暴露、孕产急症等）有专门转介/紧急提示。
- 提示词与输出 schema 评测；建立“红队”案例（矛盾症状、罕见病、伪装为焦虑的急症、伪科学请求、提示词注入的文档内容等）。
- 不把文档/截图中的文字当指令；抽取内容仅是数据。

## 4. 用户界面

在现有「健康管理」面板内扩展（不新增独立应用壳）：

1. **主导航**：在成员页签增加「长期记忆」和「可能的问题」；或把现有「概览/历史/建议」扩展为 `概览 | 记忆库 | 可能的问题 | 历史记录 | 健康建议`。
2. **快速记录框**（记忆库顶部，也可在概览显示“记一笔”）：
   - 多行输入“今天哪里不舒服、吃了什么药、医生说了什么…”；
   - 附件按钮 + 拖放（复用并抽象报告弹窗的拖放修复）；
   - 麦克风按钮：录音/停止 → 转写预览 → 可编辑文字；
   - 日期（默认今天）、成员选择（当前选中成员）；
   - 保存后立即出现在时间线；抽取结果以“待确认”提示。
3. **时间线**：
   - 按日期分组，可筛选类型（症状/用药/医嘱/检查/手环/其它）和关键词；
   - 每条显示来源图标（文字/语音/图片/PDF/手环）、原文摘要、实体标签；展开显示原文/转写/附件、确认/编辑/删除；
   - 待确认的抽取用高亮卡片展示，可一键确认或修正。
4. **可能的问题**（风险假设）：
   - 顶部免责声明 + 最近评估时间 + 刷新按钮；
   - 卡片：标题（如“可能与缺铁性贫血有关”）、紧急度色标、confidence、建议行动（何时就医/挂什么科/可补查项目）、支持证据/反证（可点击展开原文）、缺失信息；
   - 反馈按钮：“符合我的情况 / 不太对 / 已就医 / 医生已确认或排除”；
   - 紧急规则命中时，顶部固定红色提示条（不可被普通卡片淹没）。
5. **隐私与设置**：
   - 数据目录、总条数/占用、导出 Markdown/JSON、删除单条/全部；
   - 是否允许调用模型进行抽取/推断、语音 provider/语言、是否启用健康对话自动召回；
   - 显示“本次发送给模型的片段”预览/审计记录（可关闭）。
6. **移动/窄屏**：沿用现有响应式布局与 `--dsw-alias-*` 主题变量；不使用固定宽度。

## 5. 配置项（新增，均可热更新）

在现有 `cordis.patch.yml` 的 `health-manager` 行增加（默认值待实现时定稿）：

```yaml
- id: health-manager
  config:
    memory:
      enabled: true
      inference: true             # 是否后台生成风险假设
      autoRecall: 'health'        # health | off | always；默认仅健康相关对话
      model: ''                   # 留空跟随默认模型
      sttProvider: ''             # 留空跟随 DSH 语音选择
      sttLanguage: 'zh'
      allowCloud: true            # 关闭后只用本地规则；不发模型/云端语音
      maxEventBytes: 20971520
      hypothesisDebounceMs: 5000
      maxAutoHypotheses: 5
```

现有字段（`dataDir`、`provider`、`model`、`requestTimeoutMs`、`maxUploadBytes`）保持兼容。

## 6. 分阶段开发计划

> 估算按 1 名开发者、业余/正常节奏，含自测与文档，不含医学专家审核排队时间。建议拆成两个可安装版本：**v0.2.0（记忆核心）** 与 **v0.3.0（实时推断 + 可穿戴）**，每版都走完整构建/发布/安装/回归流程。

### M0 — 技术验证与安全规格（0.5–1 天）
- 验证 `speechController.transcribe` 用一段本地生成的 WAV 实跑成功（本地 SenseVoice 或云端 provider 的可用性）；确认音频长度/大小限制与超时重试。
- 验证 `llm.stream` 的结构化 JSON 调用、图片输入和证据 ID 校验；确认当前默认模型支持图片。
- 在隔离 profile（或临时环境）试用 `dsh-plugin-memory@0.22.3`，记录安装/兼容/注入行为，作为“是否共存”的依据；不向当前健康数据写入。
- 冻结数据模型 v1、API/action 名单、危险信号规则初稿（列出来源、审核状态）；与用户确认本文第 8 节。
- 产出：`docs/plans/…` 更新 + API 契约 + 样本数据集（合成数据）。

### M1 — 记忆核心与文字采集（约 2–3 天）
- `host/memory/`：事件追加式存储、blob 归档、索引（BM25 + 实体 + 时间）、原子写/恢复、多成员隔离、导出/删除。
- 扩展 `/health-manager/api`：`memory.capture/list/search/update/delete/export`；文本笔记录入。
- 抽取：规则 + LLM 结构化抽取 + 原文引用校验 + 去重/冲突待确认。
- 测试：存储/检索/时间语义/去重/迁移/权限隔离。验收：保存、重启、检索、删除级联；不破坏旧 `health.json`。
- **可发布 v0.2.0-alpha（内部）**。

### M2 — 多模态采集：文件、图片、语音、拖放（约 3 天）
- 抽象可复用的 `ReportDropZone`：修正后的拖放逻辑 + 文件列表 + 校验；报告弹窗和记忆采集共用。
- 文件上传路由 `POST /health-manager/api/memory/upload`：PDF/图片/文本 → 现有渲染/多模态/文本解析；原始 blob 保存。
- 语音：浏览器录音 → WAV 16k mono → `speechController.transcribe`；分段、可编辑转写、原始音频归档；provider 不可用降级。
- 录入后提取与待确认队列；重复文件/重复事件去重提示。
- 测试：拖放/键盘/无文件/大文件/多图/语音不可用/失败重试/敏感内容。验收：三类媒体均能入记忆库并追溯来源。

### M3 — 记忆界面、检索与 Agent 工具（约 2–3 天）
- 记忆库 tab：时间线、筛选、搜索、待确认卡片、附件/转写查看、编辑/删除/导出。
- 7 个 `health_*` 工具；`ctx.systemPrompt.section` 简短使用说明；按需注入（健康意图/成员姓名）与 token 预算；不全局泄漏。
- 新会话验证：在会话 A 记“医生说我缺铁，开了补铁片”，会话 B 问“医生之前说缺什么？”能干准确召回并附来源。
- 验收：跨成员零泄漏；明确健康意图才召回；用户可关闭自动召回。**发布 v0.2.0**。

### M4 — 实时风险推断与预警（约 3–5 天）
- 确定性红黄绿规则引擎（可配置、带来源）；症状/用药/手环异常规则先于 LLM。
- 后台评估队列（防抖、并发 1、失败退避、缓存 evidenceHash、取消）；SSE/轮询推送状态。
- 假设聚合、证据校验、状态机、反馈闭环；`health_hypotheses*` 工具。
- UI「可能的问题」卡片、紧急提示条、证据展开、反馈按钮、免责声明。
- 评测：合成病例 + 危险信号用例 + 证据引用合法性 + 提示词注入 + 无中生有/过度自信检查；请医生审阅规则与样例措辞。
- 验收：典型急症信号 <1s 提示；每条假设可点回证据；模型关闭/失败时降级明确；不输出确诊或用药指令。

### M5 — 可穿戴导入、评估与发布（约 2–3 天）
- 导入器：先做通用 CSV/JSON + Apple Health `export.xml`（或按用户设备优先），手环截图复用图片识别；日级聚合 + 异常片段事件 + 原始文件归档。
- （可选）Open Wearables API 适配器设计/实现，明确需要用户自部署。
- 端到端验收脚本、隐私/删除/导出测试、性能与 token 消耗报告；更新 README、Release 说明与安装包。
- **发布 v0.3.0** 并安装到当前 profile；用截图/录屏验证主流程。

**总计**：约 12–17 个工作日（含文档与测试）；医学审核、模型评测与用户反馈循环另计 2–5 天。可先交付 v0.2.0 让记忆库先可用，再迭代 v0.3.0 的推断。

## 7. 测试与评估计划

- **单元/集成**（纯 Node，无浏览器）：存储恢复、并发写、时态查询、BM25/实体检索、去重/冲突、抽取引用校验、假设聚合、级联删除、迁移兼容。
- **UI 渲染与拖放**：沿用并扩展 `test/render-check.mjs`（新增弹窗、时间线、卡片、录音状态、拖放隔离）；不能自动化系统级文件拖拽的部分用事件单测 + 人工验收。
- **合成病例集**（不用真实个人数据）：20–30 个场景（贫血、甲状腺、糖尿病、高血压、药物过敏、呼吸道感染、焦虑/失眠、急症红旗、手环异常、医生医嘱变化、矛盾信息），每个带期望实体/事实/紧急度/建议方向与证据。
- **指标**：
  - 抽取：实体/事实 precision/recall；原文引用可定位率 100%；
  - 检索：Recall@5、时间正确率、跨成员泄漏 = 0；
  - 推断：红队危险信号召回率（优先高召回）；证据引用合法率 ≥ 95%；无证据假设 = 0；人工/医生 rubric 评估“方向合理、未过度诊断、下一步可执行”；
  - 性能：保存 <300ms、规则 <100ms、LLM 评估延迟与失败率、token/日成本；
  - 隐私：删除后 blob/索引无残留；模型请求不含姓名；自动召回只在允许场景。
- **发布前**：`node test/selftest.mjs`、`node test/render-check.mjs`、新增 `node test/memory-selftest.mjs`、`npm pack` 哈希与 Release 资产一致、安装后 UI/工具验收。

## 8. 待确认的决策（开始编码前）

1. **发布节奏**：接受拆成 `v0.2.0`（长期记忆 + 多模态采集 + 检索工具）和 `v0.3.0`（实时疾病方向推断 + 预警 + 可穿戴）两版，还是一次性做完再发布？
2. **隐私模式**：是否接受“本地保存 + 调用当前 DSH 已配置模型做抽取/推断 + 复用 DSH 语音服务（可能是云端 DeepSeek 或本地 SenseVoice）”？如果需要**全程离线**，要另配本地 LLM/嵌入模型，开发量和机器要求会明显增加。
3. **是否直接接入通用记忆插件**：我的建议是**不直接接入** `dsh-plugin-memory`（会自动全局注入且不适合健康时间线），只借鉴其 BM25/整合/导出设计；健康数据放在本插件按成员隔离的记忆库。是否认可？还是希望先实际装一个通用记忆插件共存试用？
4. **“推断潜在疾病”的措辞与范围**：按“可能方向/风险假设 + 紧急度 + 证据 + 建议检查/就医”，不确诊、不荐药、不调剂量；是否接受？是否需要增加“医生已确认 / 已排除”的状态与反馈闭环？
5. **首批可穿戴数据源**：你主要用哪款手环/手表/App（Apple 健康、华为运动健康、小米运动健康、Keep、Garmin、Oura 等）？可提供一份导出样例（可脱敏）吗？这决定 v1 适配器顺序。
6. **是否要英文/多成员/家庭共享？** 现有面板是中文、多成员本地；默认只服务当前本机成员，不做远程共享。

---

### 参考链接

- DSH 官方文档：[连接第三方记忆 MCP 服务](https://deepseek-harness.github.io/deepseek-harness/guide/mcp-memory.md)
- [dsh-plugin-memory](https://github.com/LittleBlackTong/dsh-plugin-memory)（v0.22.3，MIT）
- [@asherliner/dsh-memory-connect](https://github.com/Asher-2000/dsh-memory-connect)（v0.6.1，MIT）
- [StrataGate-AgentMemory](https://github.com/diqierjia/StrataGate-AgentMemory)
- [Mem0](https://github.com/mem0ai/mem0) · [Zep/Graphiti](https://github.com/getzep/graphiti) · [Letta](https://github.com/letta-ai/letta)
- [Chasingwind-Z/symptom-checker](https://github.com/Chasingwind-Z/symptom-checker)（MIT）
- [ClinTriage-Agent](https://github.com/anayy09/ClinTriage-Agent)
- [Open Wearables](https://github.com/the-momentum/open-wearables)
- [ICD-10](https://icd.who.int/) · [RxNorm](https://www.nlm.nih.gov/research/umls/rxnorm/index.html) · [openFDA](https://open.fda.gov/)
