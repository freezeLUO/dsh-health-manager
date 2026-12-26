# dsh-plugin-health-manager

在 DeepSeek Harness 里管理多人健康的本地插件：

- **每人一个文件夹，一份 `health.json`**：保存基本资料、全部体检/日常记录和历次生成的风险与建议。
- **上传体检报告**：PDF、照片/截图、文本文件或直接粘贴文字；由当前多模态模型识别成结构化指标，**先给你确认/修改，确认后才写入健康 JSON**。
- **长期健康记忆库**：把不舒服、吃了什么药、医生说过什么、检查与生活习惯等日常信息持续记下来；支持文字、文件拖放/选择（PDF/图片/文本）、浏览器录音/音频转写。每条记忆都能追溯原文与原始附件，按成员隔离保存。
- **可能的问题（实时推断）**：每次新增记忆、日常记录或体检记录后，先用本地确定性规则检查紧急信号（如胸痛伴出汗、卒中征象、呼吸困难等），再在后台结合长期记忆生成**风险假设**：可能的方向、紧急度、支持/反证、缺失信息、下一步检查/就医建议，以及需要警惕的严重情况。**不是诊断，不荐药，不替代医生。**
- **每次更新后推送一次《长寿管理》建议**：基于内置的 12 个身体系统 + 三级监测体系，输出系统评估、健康风险、饮食、健身和补充监测建议。
- **深度分析（Agent 模式，可选）**：快速结果信息不足、证据冲突或涉及多项需要尽快评估的方向时，可手动发起一次只读 Agent 深度复核；在独立会话中多步检索完整记录与长期记忆、交叉核对证据，输出独立保存的风险假设与建议，并展示证据→结论关系图、风险分层、证据时间线、12 系统矩阵和可追溯的分析步骤。不自动触发、不覆盖快速结果、不写健康库。
- **聊天里也能用**：注册了一组 `health_*` 工具，可以直接让 Agent 记录/召回长期记忆、查看风险假设、记录、查看趋势、导入并确认体检报告。

> ⚠️ 本插件是健康管理辅助工具，所有风险提示/建议仅供健康管理参考，**不能替代医生诊断或处方**。出现急症或危险信号时请立即联系急救（中国大陆 120）或前往急诊。

> 版本说明：
> - `v0.5.0`：大幅放宽深度分析预算（默认 **30 步 / 80 次只读检索 / 30 分钟**，单次工具输出 8000 字符、累计 160000 字符），并支持**低优先级后台慢跑**：步骤间短暂停顿，后续步骤在前台对话/子任务繁忙时主动让行（每步最多等待 30 秒），前台空闲后自动继续；首次步骤立即开始，停止/超时仍能及时响应。界面轮询降至 2 秒（隐藏页约 6 秒）。
> - `v0.4.1`：新增「深度分析（Agent 模式）」——DSH Agent 独立会话、多步只读检索与严格校验、独立结果存档与证据可视化界面；快速通道与急症规则不变。本版本已在真实 DSH 桌面 profile 与真实模型上完成接口和界面联调，并针对推理模型修正默认输出预算与推理强度（`maxOutputTokens: 24000`、`reasoningEffort: low`）。
> - `v0.3.2`：PDF 渲染改为内置 PDFium（无需安装 Poppler/Ghostscript），支持识别 PDF 全部页面（超过 20 页自动分批识别、去重合并）；修复保存体检记录后自动生成健康建议因模型超时/瞬时失败或输出上限而未写入的问题；修复 `health_*` 工具在成员暂无记录时输出被 Host 拒绝的问题。
> - `v0.3.1` 为合并发布版，包含原计划 `v0.2.0` 的长期记忆核心（文字/文件/语音、检索、工具与界面）和 `v0.3.0` 的实时推断（确定性急症规则 + 后台 LLM 风险假设与反馈），并合入真实安装联调中修复的问题（含网关 `x-opencode-session` 路由、否定语义误报等）。

## 数据存放

默认目录：`%USERPROFILE%\.dsh\health-manager`（可在插件配置里改 `dataDir`）。

```
<dataDir>/
└── p_xxxxxxxxxx/              ← 每位成员一个文件夹
    ├── health.json            ← 基本资料 + records + advices
    ├── reports/               ← 归档的原始体检报告（PDF/图片）
    ├── deep-analysis/         ← 新增：深度分析独立结果（index.json + d_*.json）
    └── memory/                ← 长期健康记忆
        ├── events.jsonl       ← 追加式事实源（原文、标签、测量值、来源；含修订/删除墓碑）
        ├── hypotheses.json    ← 风险假设、预警与后台分析状态（派生缓存，可重建）
        ├── blobs/             ← 原始附件：图片、PDF、文本、WAV 语音
        └── exports/           ← 用户导出（可选）
```

`health.json` 里的每条记录包含日期、体检/日常类型、指标（含参考范围与偏高/偏低状态）、异常项数量、涉及的长寿系统；每次保存后在 `advices` 里追加一条该次生成的风险与建议。长期记忆不会修改旧 `health.json`；`memory/events.jsonl` 是记忆的事实源，检索索引与 `hypotheses.json` 均可重建。

## 安装

```sh
# 从 GitHub 安装（本机 profile 为 desktop）
dsh plugin --profile desktop add 'git+ssh://git@github.com/freezeLUO/dsh-health-manager.git#v0.5.0'

# 公开可访问时也可用简写
dsh plugin --profile desktop add github:freezeLUO/dsh-health-manager#v0.5.0

# 或者从本地目录安装
pnpm install
dsh plugin --profile desktop add <本目录的绝对路径>
```

本地目录安装前先执行 `pnpm install`，把插件依赖（含内置 PDF 渲染引擎）装好。也可以在 Web UI 的插件管理面板里安装本地目录或 tarball。安装后在侧边栏出现「健康管理」入口。其他环境请把 `desktop` 换成实际 profile 名（如 `web`）。

卸载：

```sh
dsh plugin --profile desktop remove dsh-plugin-health-manager
```

## 配置

在 profile 的 `cordis.patch.yml` 覆盖 `health-manager` 这一行的 `config`：

```yaml
- id: health-manager
  config:
    dataDir: 'D:\health-data'   # 健康数据根目录；留空 = %USERPROFILE%\.dsh\health-manager
    provider: ''                # 留空跟随 Harness 当前默认模型
    model: ''
    requestTimeoutMs: 180000    # 单次模型调用超时
    maxUploadBytes: 15728640    # 上传文件大小上限
    memory:
      enabled: true
      inference: true           # 是否后台生成风险假设；关闭后只保留规则预警与手动记录
      model: ''                 # 留空跟随默认模型
      sttProvider: ''           # 留空跟随 DSH 语音设置的 provider（本地 SenseVoice 或云端）
      sttLanguage: 'zh'
      hypothesisDebounceMs: 1500
      maxAutoHypotheses: 5
    deepAnalysis:
      enabled: true             # 是否启用「深度分析（Agent 模式）」；仅用户手动触发才调用模型
      provider: ''              # 留空跟随当前默认模型（或顶层 provider/model 覆盖）
      model: ''
      maxSteps: 30              # 最多模型请求步数（安全上限，不是目标；可配 2–60）
      maxToolCalls: 80          # 最多只读工具调用次数（可配 1–200）
      timeLimitMs: 1800000      # 单次深度分析墙钟上限，默认 30 分钟（可配 30000–3600000）
      softWarnMs: 1500000       # UI 提示接近时间上限，默认 25 分钟
      toolTimeoutMs: 15000
      maxToolOutputChars: 8000  # 单次工具输出上限（字符）
      maxToolOutputCharsTotal: 160000 # 累计工具输出上限（字符，最高 500000）
      maxOutputTokens: 24000      # 单次模型输出上限（含内部思考与 submit 参数，1000–64000）
      reasoningEffort: low        # 深度会话推理强度：off/low/high/max（取决于模型）；'' 跟随适配器默认
      stepPacingMs: 1200          # 步骤间停顿（毫秒，0–10000）；0 表示不停顿
      cooperateWithForeground: true # 后续步骤是否让位于正在运行的前台对话/子任务
      foregroundYieldMaxMs: 30000 # 每步最多为前台让行多久（毫秒，0–300000）
      foregroundQuietMs: 1500     # 前台空闲持续多久后继续（毫秒）
      maxRetained: 10           # 每名成员保留最近多少份深度分析
      maxConcurrentRuns: 2      # 全局同时进行的深度分析上限（每成员仍限 1 个）
```

- 文本/附件默认只保存在本机 `dataDir`；识别、语音转写和风险假设会调用当前 DSH 已配置的模型与语音服务（可能为云端，取决于你的 DSH 设置），只发送本次所需内容/相关记忆片段。
- 未启用 DSH 语音服务（Voice input）时，录音/音频上传会提示无法转写；仍可手动输入文字。当前 profile 已启用官方 Voice input。
- `memory.inference: false` 时不调用模型做风险假设；本地急症规则仍然生效，手动保存记忆仍可用。
- `deepAnalysis` 的只读 Agent 运行需要当前 profile 提供 DSH `agents` 服务；缺失时会禁用该功能并说明原因。深度分析默认跟随当前默认模型，若所选模型不支持工具调用会给出错误提示，可在 `deepAnalysis.provider/model` 单独指定支持工具调用的模型。

## 使用：长期记忆与「可能的问题」

打开侧边栏「健康管理」，选择成员后：

1. **长期记忆 → 快速记录**：直接输入「今天下午头痛，吃了布洛芬 1 片」；或选择/拖入 PDF、检查单照片、文本文件；或点「语音记录」说一段话。文件/语音会自动抽取或转写成文字，先显示在输入框里，你可以修改后再点「保存到记忆库」。
2. **时间线**：按日期查看每条记忆、分类（症状/用药/医生/检查/手环/生活/情绪）、标签、测量值和原始附件链接；支持关键词搜索、分类/日期筛选、编辑与删除。
3. **可能的问题**：每次新增记忆或健康记录后自动触发评估（也可手动「重新评估」）。急症/紧急信号会在所有 tab 顶部提示；普通结论以「可能的方向」卡片展示，包含紧急度、置信度、支持/反证证据、缺失信息、建议下一步、需要警惕的严重情况和就医时机。
4. **反馈**：对每条假设可以点「符合我的情况 / 不太对 / 医生已确认 / 已排除」，反馈会保留并影响后续状态。
5. **导出**：长期记忆页可导出 Markdown；原始附件在 `memory/blobs/`。

> 紧急规则是确定性筛查，宁可提示就医也不漏掉危险信号；它不能排除疾病。风险假设由模型基于你记录的内容生成，可能不完整或出错，**必须由医生判断**。

## 使用：深度分析（Agent 模式）

「可能的问题」「健康建议」等快速结果继续自动更新，不经过 Agent 循环。深度分析是**用户主动触发**的增强复核，位于「深度分析」tab：

1. 在「可能的问题」或「健康建议」点击 `[✦ 深度分析]`，或在出现升级提示（证据冲突、多条 urgent 假设、信息不足且仍有可核对资料等）时点击「深度分析（Agent 模式）」。
2. 核对确认框中的成员、分析范围、当前模型、预计耗时（约 1–15 分钟，会多次调用模型）与只读/后台说明后点击「开始分析」；也可在「深度分析」tab 的空状态开始。
3. 运行中可看到证据快照、当前步骤/工具调用、已用时间与安全上限；可随时「停止分析」，可切换到其他 tab、成员或继续处理其它对话；本次分析会以低优先级在后台继续，完成后结果会保留。达到步数、工具调用或时间上限时会自动停止并给出原因。
4. 完成后在「深度分析」tab 查看独立结果：
   - **结论摘要与风险分层**：总体风险、关注系统数、与快速结果的证据覆盖对比、按紧急度分层的假设计数；
   - **证据如何支撑结论**：证据→结论关系图（支持实线 / 反证虚线 / 建议引用细线）及可切换的列表视图；点击证据可看原文引用、来源和关联结论；
   - **证据时间线**：本次分析涉及资料的时间分布（被引用证据有外环标记）；
   - **长寿系统关注矩阵**：12 个框架系统的关注/正常/数据不足/未涉及状态；
   - **可能的问题与健康建议**：只读复核结论；每条数据性建议可点击引用回看证据；
   - **分析过程**：模型、步数、耗时、独立会话与只读工具调用摘要（不展示模型内部思维链）。
5. 历史分析保留在「历史分析」抽屉（每成员默认保留最近 10 份）；分析后资料有更新会标记「已过期」，可一键基于最新资料重新分析。

> 深度分析同样**不是诊断**，不能替代医生面诊；不得据此自行调整用药或停药。出现胸痛、呼吸困难、意识改变、严重过敏等急症，请立即拨打 120 或前往急诊，不要等待分析结果。本地急症规则提示始终独立置顶，不会被深度结果覆盖或弱化。

### 边界与数据

- **只读**：深度 Agent 只装配 5 个只读查询工具（基线概况、记录列表/详情、记忆检索、趋势）和 1 个结果提交工具；`agentCtx.tools.restrict({ allow: [] })` 会移除继承的写库、文件、Shell、Web 等工具，并额外注册工具 guard 仅放行上述 6 个名称。工具服务端绑定当前成员，不能查询其他成员。
  - **beta 已知限制**：在当前 DSH `0.3.0-rc.5` 下，若 profile 启用了 CUA，CUA 提供方仍会向会话工具 schema 注入 `cua_run_code`（其子作用域注册不受 `tools.restrict` 影响）。这是当前 beta 未完全收紧的边界，计划在后续版本改为彻底不注入；在此之前请勿把它当作对抗不可信输入的强隔离。
- **冻结证据快照**：分析开始时生成去标识化（成员姓名→“成员”）的证据快照；本次运行的工具只读取该快照，结果用快照哈希判断是否过期。分析期间新增数据不会导致引用漂移。
- **强制预算**：DSH agent loop 本身没有内置步数预算，插件通过 `agent/pre-step` 监听、工具计数、墙钟定时器与 `agent.cancel()` 强制限制；默认安全上限为 **30 步 / 80 次只读工具调用 / 30 分钟**（单次工具输出 8000 字符、累计 160000 字符），超限结果不保存为有效结论。提示词明确这些是安全护栏而非目标，通常 3–8 步即可完成；避免模型为了用满预算而低效循环。每次模型请求默认 `maxOutputTokens: 24000`、`reasoningEffort: low`，避免推理模型的内部思考先耗尽输出预算而无法提交。
- **后台低优先级慢跑**：第一个模型步骤在确认后立即开始；后续步骤之间默认停顿 `stepPacingMs`（1.2 秒）。如果启动下一步时 `ctx.agents.list()` 显示还有其它 DSH Agent 正在运行（前台对话、子代理、侧边会话等），深度分析会让行，等待前台空闲 `foregroundQuietMs`（1.5 秒）后再继续；每个步骤最多让行 `foregroundYieldMaxMs`（30 秒），避免无限饿死。前台一直忙碌时最多等待 30 秒后仍会继续推进；空闲时不会额外等待。等待期间停止/取消/超时以约 200ms 切片及时响应，等待时间计入 30 分钟墙钟。`cooperateWithForeground: false` 可关闭让行，`stepPacingMs: 0` 可关闭步骤停顿。前端运行中轮询为 2 秒（隐藏页约 6 秒），离开「深度分析」tab 或切换成员不会停止后台运行。
- **严格校验**：最终结果必须通过 `submit_deep_analysis` 提交；服务端校验结构与长度、诊断式措辞、证据 ID 是否存在于快照、引用原文是否匹配、数据性建议是否有证据覆盖；校验不通过会让模型在剩余预算内修正，仍不通过则标记失败并保留原因。
- **独立存档**：结果保存在 `<dataDir>/<personId>/deep-analysis/`，不修改 `health.json`、`advices`、`hypotheses.json` 或反馈状态。删除成员会级联删除；删除被引用/作为目标的记录或记忆会清理相关深度结果，其余自动标为过期。
- **独立会话与隐私**：每次运行创建独立的 DSH side 会话（`sessionId` 以 `deep_` 开头），沿用 DSH 的会话持久化策略；结果记录 `sessionId` 与受控 `trace`（步骤、工具名、参数/结果摘要、耗时），不保存模型思维链或完整工具原文。确认框和本说明提示会调用当前配置的模型（可能为云端）。

## 识别与生成流程

1. **上传报告** → 点击选择文件，或把文件直接拖进「上传体检报告」对话框（拖入后自动开始识别）；PDF 由插件内置的 PDFium 渲染引擎（WebAssembly，随依赖安装，无需另装 Poppler / Ghostscript）按页转成图片；照片在浏览器里压缩；然后 **图片直接交给多模态模型**（不做本地 OCR/文本解析）。一次可上传一个 PDF、最多 6 张照片/截图，或一个文本文件。
2. 模型返回结构化指标 → 面板展示**可编辑的确认表**（日期、机构/备注、小结、指标与参考范围都可改、可删、可加）。
3. 点「确认保存并生成建议」→ 写入 `health.json` → 基于《长寿管理》框架生成风险与建议 → 同一个请求返回并展示（即“推送”）。
4. 日常数据也一样：保存 → 写入 JSON → 推送一次该更新的建议。
5. 新增记忆/日常/体检记录后，后台还会更新长期健康假设（`memory/hypotheses.json`）。

> PDF 渲染由插件自带的 `@hyzyla/pdfium`（PDFium WebAssembly）完成，开箱即用，不依赖本机安装任何 PDF 工具；默认按 120 DPI 渲染 PDF 的**全部页面**，不会按页数截断。页数较多时会自动分批识别（每批最多 20 页，相邻批次重叠 1 页，结果自动去重合并），确保每一页都被读取。只有 PDF 已加密或损坏时才会读取失败，界面会建议改用报告截图或粘贴文字。
> 面板代码更新后，刷新一次 Web 页面即可加载最新客户端代码。

> 模型调用是直连 Harness `llm` 服务的单次请求，不经过 Agent 循环的自动重试；因此插件会对限流、服务器错误、传输中断、空响应等瞬时失败自动短暂重试（最多 3 次，其中超时最多重试 1 次），避免「保存后自动生成建议」因一次网络抖动而失败。单次尝试的超时由配置里的 `requestTimeoutMs` 控制（默认 180 秒）。如果仍然失败，界面会提示原因，可稍后点击「重新生成建议」。

## 长寿管理框架

`host/longevity.js` 内置了框架内容：底层基础设施（线粒体、自噬、表观遗传、肠道微生态）、中层核心功能（代谢、炎症与 SASP、脂蛋白）、高层功能表现（心血管、免疫、肝脏与蛋白稳态、肌肉、神经心理），以及三级监测体系与进阶指标。体检指标目录 `host/indicators.js` 同时覆盖常规体检项和框架点名的专项指标（HOMA-IR、ApoB、Lp(a)、hs-CRP、PWV、握力、步速、MoCA、PHQ-9 等），并能自动计算 BMI、腰围/身高比、HOMA-IR、脉压差、NLR。

## 聊天工具

| 工具 | 用途 |
|---|---|
| `health_list_people` | 列出成员 |
| `health_add_person` | 新增成员 |
| `health_get_person` | 档案 + 最近记录 + 最新建议 |
| `health_add_daily_record` | 记录日常数据并推送建议 |
| `health_import_report` | 把报告文字识别成指标草稿（待确认） |
| `health_confirm_report` | 保存已确认的体检记录并推送建议 |
| `health_get_history` | 历史与趋势 |
| `health_get_advice` | 查看最新/指定建议 |
| `health_generate_advice` | 重新生成建议 |
| `health_memory_capture` | 把对话中的健康信息写入指定成员的长期记忆 |
| `health_memory_search` | 检索长期记忆（关键词/分类/日期，返回原文与来源） |
| `health_memory_timeline` | 按时间线查看近期记忆 |
| `health_memory_update` | 修正一条记忆的文字/日期/分类 |
| `health_memory_forget` | 删除一条记忆（仅用户明确要求时） |
| `health_hypotheses` | 查看当前风险假设/预警；`refresh=true` 立即重新评估 |
| `health_hypotheses_feedback` | 记录用户/医生对假设的反馈（helpful / not-relevant / doctor-confirmed / ruled-out） |

## 未来可穿戴/外部数据接口

暂未实现手环 App 的解析、OAuth 或同步 UI。`host/memory.js` 预留了 `importObservations(personId, input)`，`POST /health-manager/api` 的 `memory.import` action 接收已经规范化的观测数据（供后续适配器调用）：

```json
{
  "action": "memory.import",
  "personId": "p_xxxxxxxxxx",
  "source": { "adapter": "my-wearable-export", "fileName": "export.csv" },
  "observations": [
    { "date": "2026-12-20", "metric": "steps", "label": "步数", "value": 8000, "unit": "步" },
    { "date": "2026-12-20", "metric": "sleep_hours", "label": "睡眠时长", "value": 6.5, "unit": "小时" }
  ]
}
```

适配器只需把设备/App 导出转成上述 `observations`（按日期聚合的指标）；导入后会生成 `category: 'wearable'` 的记忆事件并参与检索与推断。未来可在此基础上接入 [Open Wearables](https://github.com/the-momentum/open-wearables) 或各品牌导出解析器。

## 开发

纯 JavaScript，无需构建：Host 入口 `index.js`，Client 模块 `client.js`，Host 逻辑在 `host/`（`memory.js` 记忆库、`inference.js`/`inference-rules.js` 推断、`deep-*.js` 深度分析、`memory-tools.js` 工具、`pdf-images.js` 内置 PDF 渲染）。本地开发先执行一次 `pnpm install` 安装依赖（`@hyzyla/pdfium` 提供内置 PDF 渲染引擎）。改动后重启 `dsh web` 或让插件重新加载即可。

自检（无需浏览器）：

```sh
node test/selftest.mjs          # Host：指标计算、健康 JSON 读写、建议解析
node test/render-check.mjs      # Client：用桩 React 渲染所有面板组件 + 文件校验/拖放测试
node test/memory-selftest.mjs   # Host：长期记忆存储、检索、附件、导入接口
node test/inference-check.mjs   # Host：急症规则、证据校验、后台假设/反馈
node test/pdf-render-check.mjs  # Host：内置 PDFium 渲染与 PNG 编码
node test/extract-batch-check.mjs # Host：长 PDF 分批识别、去重合并与记忆材料转写
node test/llm-retry-check.mjs  # Host：模型瞬时失败自动重试与建议输出上限
node test/deep-analysis-check.mjs # Host：深度分析快照/校验/预算/Agent 生命周期（桩 Agent，无真实模型）
node test/deep-core-check.mjs  # Host：深度建议规则、快照哈希/去标识化、提交校验、深度存储
node test/deep-tools-check.mjs # Host：深度只读工具分页/预算/超时/提交状态机
node test/deep-ui-check.mjs    # Client+Host 契约：真实校验结果渲染深度分析 tab 各状态（桩 React）
```

### 真实环境联调记录（2026-12-26）

在 DSH `0.3.0-rc.5` 桌面 profile（插件通过 bundle 热重载生效，模型 `opencode-go/deepseek-v4.1-flash`）上使用临时合成成员完成真实端到端验证，测试后已删除临时成员：

- 真实模型 API 流程：3 步 / 5 次只读检索 / 约 50 秒完成，`submit_deep_analysis` 校验通过（5 条假设、5 条引用、12 个建议路径全部可定位）；历史、复用、过期、强制重跑、取消、删除、级联清理与去标识化 15 项检查通过，`health.json` 未被深度分析修改。
- 真实 Web 界面（独立 headless Edge 加载 DSH Web 面板）：打开健康管理 → 选择成员 →「深度分析」tab → 开始 → 确认框 → 运行进度 → 完成结果，界面无 console/page error；实际运行 4 步 / 7 次只读检索 / 1 分 28 秒，结果页完整显示摘要、风险分层、证据→结论关系图、证据详情、时间线、12 系统矩阵、假设、建议、引用与「分析过程」。
- 首轮真实联调发现：默认 `maxOutputTokens: 8000` 被推理模型内部思考耗尽（第 3 步输出 8000 token、未发出 submit），导致 `DEEP_NO_RESULT`；已将默认值提高到 24000、默认 `reasoningEffort: low` 并加强提示词，后续真实 API 与界面运行均成功。
- 自动化测试仍以桩 Agent / 桩 React 为主，不调用真实模型；上述真实环境记录为人工/脚本联调证据。

**v0.5.0 后台慢跑 / 放宽上限的真实联调（同日，临时成员测试后已删除）：**

- **场景 A（2 条体检 + 3 条记忆）**：真实 API 运行 `6 步 / 5 次只读检索 / wall 315 秒`。第 4 步提交被校验拒绝（4 项）、第 5 步修正后仍被拒（2 项）、第 6 步修正通过（最终 5 条假设 / 5 条引用）。此前旧的 120 秒墙钟会在修复提交前终止任务，旧的 6 步上限也没有重试余量；新默认值完整跑完。扣除 5 次约 30 秒的前台让行与步骤停顿后，有效工作约 159 秒。
- **场景 B（复现用户截图：仅 1 条大体检记录、21 项指标 + 约 1.3k 字报告原文，0 条长期记忆）**：真实 API 运行 `5 步 / 4 次只读检索 / wall 238 秒`（4 次前台让行约 120 秒，有效工作约 113 秒）；第 4 步提交被校验拒绝、第 5 步修正通过，最终 6 条假设、1 条来源引用。旧 120 秒限制会在提交校验阶段终止；新预算完成。
- **让行真实生效**：A/B 的步骤 trace 显示首步立即开始，后续步骤间隔约 33 秒（30 秒让行上限 + 1.2 秒停顿）；`agents.list()` 将正在运行的根会话识别为前台并触发等待。真实运行中在前台让行窗口内取消：`cancel` 在 **186ms** 内返回，状态 `cancelled`、`error: null`、无结果。
- **真实 Web 界面（headless Edge 加载运行中的 DSH Web GUI）**：选择场景 B 成员打开已完成结果（5 步 / 4 次只读 / 3 分 58 秒），点击「重新分析」→ 确认框显示「预计耗时 约 1–15 分钟…后台低优先级运行，会让位于繁忙的前台对话；安全上限 30 分钟 / 30 步」→ 启动后运行页显示 `已用时间 … / 上限 30 分钟`、`模型步数 1 / 30 步`、`只读检索 2 / 80 次`、`25 分钟后提示接近上限`、`30 分钟自动停止 · 低优先级后台运行` 与后台让行说明 → 完成页实际 4 步 / 5 次只读检索 / 3 分 25 秒，6 条假设、1 条来源引用，结果可视化正常；浏览器全程 0 个 console/page error。
- 测试结束后临时成员、临时脚本、测试 Cookie、headless Edge 配置与截图均已清理；真实成员目录与数据未改动。

开发计划与调研见 [docs/plans/long-term-health-memory.md](docs/plans/long-term-health-memory.md)；深度分析方案与视觉稿见 [docs/plans/deep-analysis-agent.md](docs/plans/deep-analysis-agent.md) 与 [docs/plans/deep-analysis-mockup.html](docs/plans/deep-analysis-mockup.html)。
