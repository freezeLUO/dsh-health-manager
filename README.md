# DSH 健康管理 · dsh-health-manager

[![Release](https://img.shields.io/github/v/release/freezeLUO/dsh-health-manager?label=release&color=2f9e6e&style=flat-square)](https://github.com/freezeLUO/dsh-health-manager/releases/latest)
[![CI](https://github.com/freezeLUO/dsh-health-manager/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/freezeLUO/dsh-health-manager/actions/workflows/ci.yml)
[![License](https://img.shields.io/github/license/freezeLUO/dsh-health-manager?color=2f9e6e&style=flat-square)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.4.0--rc.2-2f9e6e?style=flat-square)](https://github.com/deepseek-ai/deepseek-harness)
[![Node](https://img.shields.io/badge/node-%3E%3D22-2f9e6e?style=flat-square)](https://nodejs.org/)
[![local-first](https://img.shields.io/badge/local--first-privacy-2f9e6e?style=flat-square)](#数据与隐私)

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）中管理自己和家人健康的**本地优先插件**：把体检报告、日常指标和口述健康信息整理成每人独立、可追溯的健康档案，并用带证据的建议与风险假设辅助日常健康管理。

[功能特性](#功能特性) · [界面预览](#界面预览) · [快速开始](#快速开始) · [配置](#配置) · [使用指南](#使用指南) · [数据与隐私](#数据与隐私) · [聊天工具](#聊天工具) · [开发与测试](#开发与测试) · [版本与更新](#版本与更新) · [English](README.en.md)

> [!WARNING]
> 本插件是健康管理辅助工具，不是医疗器械，**不能替代医生诊断、处方或急诊**。所有风险提示与建议仅供健康管理参考；出现胸痛、呼吸困难、意识改变、严重过敏等急症，请立即拨打 120（中国大陆）或前往急诊，不要等待分析结果。

## 为什么是 dsh-health-manager

- **一份属于自己的家庭健康档案**：每位成员独立目录与 `health.json`，体检、日常记录、长期记忆、风险假设与深度分析结果都有清晰归属。
- **从“记下来”到“看得懂”**：报告/照片/文字 → 可编辑确认 → 指标与参考范围 → 基于《长寿管理》框架的建议与带证据的风险假设。
- **需要时再深入**：快速结果不够用时，可手动发起只读 Agent 深度分析，交叉核对证据并给出可追溯的结论；不自动触发、不覆盖快速结果、不改写健康库。
- **本地优先、边界清晰**：数据默认存本机，模型与语音只走你已配置的 DSH 服务；深度分析在独立 side 会话中运行，只装配只读查询工具。

## 功能特性

| 能力 | 说明 |
|---|---|
| **多成员健康档案** | 每位成员独立文件夹与 `health.json`，保存基本资料、体检记录、日常指标（体重、腰围、血压、血糖、睡眠、运动等）和历次建议；按成员隔离，删除成员时级联清理。 |
| **体检报告识别** | 拖入/选择 PDF、照片/截图（最多 6 张）或文本文件，也可直接粘贴报告文字；内置 PDFium 将 PDF 全部页面按 120 DPI 转成图片（超过 20 页自动分批并去重合并），图片压缩后交给多模态模型。识别结果先进入可编辑确认表，**确认后才写入** `health.json`。 |
| **长期健康记忆** | 记录症状、用药、医生嘱托、检查、生活习惯与情绪；支持文字、文件拖放（PDF/图片/文本）、浏览器录音/音频转写（取决于 DSH 语音配置）。追加式 `events.jsonl` 保留原文与原始附件，可按时间线、关键词、分类、日期查看、编辑与删除。 |
| **饮食照片记忆** | 上传餐食照片或手动补录，识别结果先进入可编辑草稿，确认后才写入饮食时间线；自动估算热量与营养，提供 7/30/90 天统计、单餐建议与周回顾，并结合饮食档案中的过敏原做本地筛查。 |
| **健康线索（隐藏健康线索）** | 新增记忆、日常或体检记录后，先由本地确定性规则筛查急症信号；后台再从全量记录中整理纵向画像，用隐藏问题线索目录和模型两阶段复核，只把证据达到门槛（跨日期多条线索，或客观异常 + 相关症状）的少量方向展示为紧凑卡片。卡片只讲「观察到的模式 / 可能需要排查 / 一个下一步」，依据按需展开；每条线索有稳定 key，用户点「不像我的情况 / 已就医排除 / 医生已确认」后不会换名重来，可在底部历史中手动恢复。 |
| **长寿管理建议** | 内置《长寿管理》框架的 12 个身体系统与三级监测体系；每次保存记录后推送一次系统评估、风险提示、饮食、健身与补充监测建议。指标目录覆盖常规体检项与 HOMA-IR、ApoB、Lp(a)、hs-CRP、PWV、握力、步速、MoCA、PHQ-9 等专项指标。 |
| **深度分析（Agent 模式）** | 用户主动触发；在独立 DSH side 会话中由 Agent 多步只读检索记录与长期记忆，经严格校验后给出健康建议与复核后的线索。假设方向会按 key 并入「健康线索」同一个线索库（不会覆盖用户已排除的决定），深度页面不再重复显示第二套卡片；同时提供证据→结论关系图、证据时间线、12 系统矩阵与分析过程。详见[深度分析](#深度分析agent-模式)。 |
| **聊天里也能用** | 注册 16 个 `health_*` 工具，让 Agent 记录/召回长期记忆、查看风险假设、读取记录与趋势、导入并确认体检报告。完整列表见[聊天工具](#聊天工具)。 |
| **扩展接口** | 预留 `memory.import` 观测数据导入 action，便于未来接入可穿戴设备或外部数据适配器；目前不包含手环 App 解析或 OAuth 同步。 |

## 界面预览

**上传体检报告**

![上传体检报告弹窗](docs/screenshots/upload-dialog.png)

<sub>真实界面。为保护隐私，成员名与数据目录路径已替换为示例（合成数据）。</sub>

<details>
<summary><b>深度分析界面预览（设计视觉稿，示例数据，非真实医疗建议）</b></summary>
<br>

![深度分析界面预览：风险分层、证据关系图、证据时间线、12 系统矩阵与带引用的假设/建议](docs/plans/deep-analysis-mockup-preview.png)

</details>

## 快速开始

### 环境要求

- **DeepSeek Harness** `^0.4.0-rc.1`（兼容 DSH 0.4.x；已在 `0.4.0-rc.2` 的 desktop profile 上完成加载验证）
- **Node.js** >= 22 与 **pnpm**
- 完整界面需要 DSH Web GUI；体检报告识别需要可用的多模态模型；深度分析需要支持工具调用的模型
- 模型、语音与 agents 服务默认跟随 DSH 当前配置，无需在插件里另外填写 API Key

### 安装

```sh
# 1）从 GitHub 标签安装（推荐；本机 profile 为 desktop）
dsh plugin --profile desktop add 'git+ssh://git@github.com/freezeLUO/dsh-health-manager.git#v0.6.1'

# 公开仓库也可使用简写
dsh plugin --profile desktop add github:freezeLUO/dsh-health-manager#v0.6.1
```

从本地目录安装：

```sh
pnpm install   # 安装插件依赖（含内置 PDF 渲染引擎 @hyzyla/pdfium）
dsh plugin --profile desktop add <本目录的绝对路径>
```

把 `desktop` 换成实际 profile 名（如 `web`）。也可以在 DSH Web UI 的插件管理面板中安装本地目录，或[下载 Release](https://github.com/freezeLUO/dsh-health-manager/releases/latest) 中的 `dsh-plugin-health-manager-0.6.1.tgz` 后安装。卸载：

```sh
dsh plugin --profile desktop remove dsh-plugin-health-manager
```

> 升级后如果 DSH 正在运行，重新加载 profile 插件或重启 DSH 使新版本生效；已有健康数据格式兼容。

### 第一次使用

1. 打开侧边栏 **「健康管理」**，点击 **「添加」** 创建成员。
2. 点击 **「上传体检报告」** 上传报告；或在 **「长期记忆 → 快速记录」** 记下症状、用药、医生嘱托；或 **「记录日常数据」** 录入体重、血压等。
3. 核对识别/录入结果并确认保存，插件会生成该次的长寿管理建议，并在后台更新「健康线索」。
4. 需要更深入的复核时，在「健康线索」或「健康建议」中点击 **「深度分析」**，核对确认框后开始。

## 配置

在 profile 的 `cordis.patch.yml` 中覆盖 `health-manager` 一行的 `config`。常用项：

```yaml
- id: health-manager
  config:
    dataDir: ''            # 留空 = %USERPROFILE%\.dsh\health-manager
    provider: ''           # 留空跟随 DSH 当前默认模型
    model: ''
    requestTimeoutMs: 180000
    memory:
      inference: true      # 关闭后只保留确定性急症规则与手动记录
    deepAnalysis:
      enabled: true        # 仅用户手动触发；关闭后不产生模型调用
```

完整选项、默认值、取值范围与行为说明见 **[docs/configuration.md](docs/configuration.md)**。

## 使用指南

### 上传体检报告与日常记录

1. **上传报告**：点击「上传体检报告」选择文件，或把文件直接拖进对话框（拖入后自动开始识别）。一次可上传一个 PDF、最多 6 张照片/截图或一个文本文件，也可直接粘贴报告文字。
2. **模型识别**：PDF 由插件内置的 PDFium 按 120 DPI 渲染全部页面；照片在浏览器里压缩；随后图片直接交给当前多模态模型识别（不做本地 OCR / 文本解析）。
3. **确认入库**：模型返回结构化指标后，面板展示**可编辑确认表**（日期、机构/备注、小结、指标、参考范围均可改、删、加）。点击「确认保存并生成建议」后才写入 `health.json`。
4. **推送建议**：保存后基于《长寿管理》框架生成该次风险与建议，并在同一个请求返回展示；日常数据同理。
5. **后台更新**：新增记忆、日常或体检记录后，后台还会更新长期风险假设（`memory/hypotheses.json`）。

> PDF 渲染由内置 `@hyzyla/pdfium`（WebAssembly）完成，无需安装 Poppler / Ghostscript。超过 20 页会自动分批识别（每批最多 20 页、相邻批次重叠 1 页、结果去重合并），不会按页数截断；只有 PDF 已加密或损坏时才会读取失败，界面会建议改用报告截图或粘贴文字。  
> 模型调用直连 Harness `llm` 服务，单次请求不经过 Agent 自动重试；插件会对限流、服务器错误、传输中断、空响应等瞬时失败自动短暂重试（最多 3 次，超时最多 1 次）。仍失败时界面会提示原因，可稍后点击「重新生成建议」。

### 长期健康记忆与「健康线索」

打开侧边栏「健康管理」，选择成员后：

1. **长期记忆 → 快速记录**：直接输入「今天下午头痛，吃了布洛芬 1 片」；或选择/拖入 PDF、检查单照片、文本文件；或点击「语音记录」说一段话。文件/语音会自动抽取或转写成文字并显示在输入框里，可修改后再点击「保存到记忆库」。
2. **时间线**：按日期查看每条记忆、分类（症状/用药/医生/检查/手环/生活/情绪）、标签、测量值和原始附件链接；支持关键词搜索、分类/日期筛选、编辑与删除。
3. **健康线索**：每次新增记忆或健康记录后自动评估（也可手动「更新线索」）。急症/紧急信号独立置顶；普通线索最多同时展示 3 条，每条卡片只显示观察到的模式、可能需要排查的方向、简短理由和一个下一步。点击「查看依据」再展开证据、缺失信息和红旗症状；未达到证据门槛的候选只进入内部观察池。
4. **驳回与恢复**：每条卡片可通过「驳回」菜单选择「不像我的情况 / 已就医排除 / 医生已确认」。决定按稳定 key 持久保存，模型换一种说法也不能重新提出；已处理的线索折叠在页面底部，只有本人手动点「恢复」才会重新出现。
5. **导出**：长期记忆页可导出 Markdown；原始附件保存在 `memory/blobs/`。

> 紧急规则是确定性筛查，宁可提示就医也不漏掉危险信号；它不能排除疾病。风险假设由模型基于你记录的内容生成，可能不完整或出错，**必须由医生判断**。

### 深度分析（Agent 模式）

「健康线索」「健康建议」等快速结果继续自动更新，不经过 Agent 循环。深度分析是**用户主动触发**的增强复核，位于「深度分析」tab：

1. 在「健康线索」或「健康建议」点击 `[✦ 深度分析]`，或在出现升级提示（证据冲突、多条 urgent 假设、信息不足且仍有可核对资料等）时点击「深度分析（Agent 模式）」。
2. 核对确认框中的成员、分析范围、当前模型、预计耗时（约 1–15 分钟，会多次调用模型）与只读/后台说明后点击「开始分析」；也可在「深度分析」tab 的空状态开始。
3. 运行中可看到证据快照、当前步骤/工具调用、已用时间与安全上限；可随时「停止分析」，也可切换到其他 tab、成员或继续处理其它对话。本次分析会以低优先级在后台继续，完成后结果会保留；达到步数、工具调用或时间上限时会自动停止并给出原因。
4. 完成后在「深度分析」tab 查看独立结果：
   - **结论摘要与风险分层**：总体风险、关注系统数、与快速结果的证据覆盖对比、按紧急度分层的假设计数；
   - **证据如何支撑结论**：证据→结论关系图（支持实线 / 反证虚线 / 建议引用细线）及可切换的列表视图；点击证据可看原文引用、来源和关联结论；
   - **证据时间线**：本次分析涉及资料的时间分布（被引用证据有外环标记）；
   - **长寿系统关注矩阵**：12 个框架系统的关注/正常/数据不足/未涉及状态；
   - **健康建议**：只读复核结论；每条数据性建议可点击引用回看证据。风险假设方向已并入「健康线索」主列表，不再在深度页面重复展示；页面会提示本次复核新增/更新了哪些线索；
   - **分析过程**：模型、步数、耗时、独立会话与只读工具调用摘要（不展示模型内部思维链）。
5. 历史分析保留在「历史分析」抽屉（每成员默认保留最近 10 份）；分析后资料有更新会标记「已过期」，可一键基于最新资料重新分析。

> 深度分析同样**不是诊断**，不能替代医生面诊；不得据此自行调整用药或停药。出现胸痛、呼吸困难、意识改变、严重过敏等急症，请立即拨打 120 或前往急诊，不要等待分析结果。本地急症规则提示始终独立置顶，不会被深度结果覆盖或弱化。

#### 只读与安全边界

- **只读工具**：深度 Agent 只装配 5 个快照绑定的只读查询工具（`deep_overview`、`deep_list_records`、`deep_get_record`、`deep_search_memory`、`deep_trends`）和 1 个结果提交工具 `submit_deep_analysis`；`agentCtx.tools.restrict({ allow: [] })` 会移除继承的写库、文件、Shell、Web 等工具，并额外注册工具 guard 仅放行上述 6 个名称。工具服务端绑定当前成员，不能查询其他成员。
- **beta 已知限制**：在当前 DSH `0.4.0-rc.2` 下，若 profile 启用了 CUA，CUA 提供方仍会向会话工具 schema 注入 `cua_run_code`（其子作用域注册不受 `tools.restrict` 影响）。这是当前 beta 未完全收紧的边界，计划在后续版本改为彻底不注入；在此之前请勿把它当作对抗不可信输入的强隔离。
- **冻结证据快照**：分析开始时生成去标识化（成员姓名→“成员”）的证据快照；本次运行的工具只读取该快照，结果用快照哈希判断是否过期。分析期间新增数据不会导致引用漂移。
- **强制预算**：DSH agent loop 本身没有内置步数预算，插件通过 `agent/pre-step` 监听、工具计数、墙钟定时器与 `agent.cancel()` 强制限制；默认安全上限为 **30 步 / 80 次只读工具调用 / 30 分钟**（单次工具输出 8000 字符、累计 160000 字符），超限结果不保存为有效结论。提示词明确这些是安全护栏而非目标，通常 3–8 步即可完成；避免模型为了用满预算而低效循环。每次模型请求默认 `maxOutputTokens: 24000`、`reasoningEffort: low`，避免推理模型的内部思考先耗尽输出预算而无法提交。
- **后台低优先级慢跑**：第一个模型步骤在确认后立即开始；后续步骤之间默认停顿 `stepPacingMs`（1.2 秒）。如果启动下一步时 `ctx.agents.list()` 显示还有其它 DSH Agent 正在运行（前台对话、子代理、侧边会话等），深度分析会让行，等待前台空闲 `foregroundQuietMs`（1.5 秒）后再继续；每个步骤最多让行 `foregroundYieldMaxMs`（30 秒），避免无限饿死。前台一直忙碌时最多等待 30 秒后仍会继续推进；空闲时不会额外等待。等待期间停止/取消/超时以约 200ms 切片及时响应，等待时间计入 30 分钟墙钟。`cooperateWithForeground: false` 可关闭让行，`stepPacingMs: 0` 可关闭步骤停顿。前端运行中轮询为 2 秒（隐藏页约 6 秒），离开「深度分析」tab 或切换成员不会停止后台运行。
- **严格校验**：最终结果必须通过 `submit_deep_analysis` 提交；服务端校验结构与长度、诊断式措辞、证据 ID 是否存在于快照、引用原文是否匹配、数据性建议是否有证据覆盖；校验不通过会让模型在剩余预算内修正，仍不通过则标记失败并保留原因。
- **独立存档**：结果保存在 `<dataDir>/<personId>/deep-analysis/`，不修改 `health.json`、`advices`、`hypotheses.json` 或反馈状态。删除成员会级联删除；删除被引用/作为目标的记录或记忆会清理相关深度结果，其余自动标为过期。
- **独立会话与隐私**：每次运行创建独立的 DSH side 会话（`sessionId` 以 `deep_` 开头），沿用 DSH 的会话持久化策略；结果记录 `sessionId` 与受控 `trace`（步骤、工具名、参数/结果摘要、耗时），不保存模型思维链或完整工具原文。确认框和本说明提示会调用当前配置的模型（可能为云端）。

## 长寿管理框架

`host/longevity.js` 内置了框架内容：底层基础设施（线粒体、自噬、表观遗传、肠道微生态）、中层核心功能（代谢、炎症与 SASP、脂蛋白）、高层功能表现（心血管、免疫、肝脏与蛋白稳态、肌肉、神经心理），以及三级监测体系与进阶指标。体检指标目录 `host/indicators.js` 同时覆盖常规体检项和框架点名的专项指标（HOMA-IR、ApoB、Lp(a)、hs-CRP、PWV、握力、步速、MoCA、PHQ-9 等），并能自动计算 BMI、腰围/身高比、HOMA-IR、脉压差、NLR。

## 数据与隐私

### 数据存放

默认目录：`%USERPROFILE%\.dsh\health-manager`（可在插件配置里改 `dataDir`；Web 界面顶部也会显示当前数据目录）。

```text
<dataDir>/
└── p_xxxxxxxxxx/              ← 每位成员一个文件夹
    ├── health.json            ← 基本资料 + records + advices
    ├── reports/               ← 归档的原始体检报告（PDF/图片）
    ├── deep-analysis/         ← 深度分析独立结果（index.json + d_*.json）
    └── memory/                ← 长期健康记忆
        ├── events.jsonl       ← 追加式事实源（原文、标签、测量值、来源；含修订/删除墓碑）
        ├── hypotheses.json    ← 健康线索、观察池、用户决定与评估状态（v2；包含不可重建的驳回/排除决定，请保留或备份）
        ├── hypotheses.json.v1.bak ← 首次升级 v2 前保留的旧版文件（只读备份）
        ├── blobs/             ← 原始附件：图片、PDF、文本、WAV 语音
        └── exports/           ← 用户导出（可选）
```

`health.json` 里的每条记录包含日期、体检/日常类型、指标（含参考范围与偏高/偏低状态）、异常项数量、涉及的长寿系统；每次保存后在 `advices` 里追加一条该次生成的风险与建议。长期记忆不会修改旧 `health.json`；`memory/events.jsonl` 是记忆的事实源，检索索引可重建。`memory/hypotheses.json` 中推断线索可从记录重算，但用户/医生的驳回、排除与确认决定无法重建，删除前请先备份。

### 本地优先与外部调用

- 文本/附件默认只保存在本机 `dataDir`；识别、语音转写和风险假设会调用当前 DSH 已配置的模型与语音服务（可能为云端，取决于你的 DSH 设置），只发送本次所需内容/相关记忆片段。
- 语音记录依赖 DSH 的语音服务（如官方 Voice input / 本地 SenseVoice 或云端 provider）；未启用时录音/音频上传会提示无法转写，仍可手动输入文字。
- `memory.inference: false` 时不调用模型做风险假设；本地急症规则仍然生效，手动保存记忆仍可用。
- 深度分析默认跟随当前默认模型；若所选模型不支持工具调用会给出错误提示，可在 `deepAnalysis.provider/model` 单独指定支持工具调用的模型。
- 健康数据以本地文件形式保存（未额外加密），请自行保护系统账户、磁盘与备份，并避免在截图、Issue 或日志中暴露真实健康信息。安全与隐私问题请按 [SECURITY.md](SECURITY.md) 私下报告。

### 备份与恢复

在仓库目录中可以备份和恢复整个 `dataDir`（包含所有成员的 `health.json`、报告、长期记忆、饮食记录与深度分析）：

```sh
# 备份到 %USERPROFILE%\.dsh\health-manager-backups\<时间戳>-backup\（默认数据目录）
pnpm backup

# 指定自定义数据目录与备份目录
pnpm backup -- --data-dir "D:\health-data" --out "E:\health-backups"

# 从快照恢复；数据目录已存在时会先自动创建 pre-restore 备份
pnpm restore -- "C:\Users\<你>\.dsh\health-manager-backups\<时间戳>-backup"

# 非交互环境跳过确认
pnpm restore -- "<快照目录>" --yes
```

也可以设置 `HEALTH_MANAGER_DATA_DIR` 与 `HEALTH_MANAGER_BACKUP_DIR` 环境变量。备份会跳过 `*.tmp` 与 `.hm-*` 临时文件；恢复前会校验备份清单与 `data/` 目录，校验失败不会改动当前数据。

## 聊天工具

在 DSH 对话中可直接让 Agent 调用以下 16 个 `health_*` 工具（与 Web 界面共享同一数据目录，按成员隔离）：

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
| `health_hypotheses` | 查看当前活跃线索（clues）、旧版 hypotheses、用户决定 decisions 与预警；`refresh=true` 立即重新评估 |
| `health_hypotheses_feedback` | 记录用户/医生决定：dismissed / not-relevant、ruled-out、confirmed / doctor-confirmed、helpful、restore；可按线索 id 或稳定 key 提交，并可附 `reason` |

## 扩展：可穿戴 / 外部数据接口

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

## 开发与测试

纯 JavaScript（ESM），无需构建：Host 入口 `index.js`，Client 模块 `client.js`，Host 逻辑在 `host/`（`store.js`、`indicators.js`、`longevity.js`、`llm.js`、`memory.js`、`inference.js` / `inference-rules.js`、`deep-*.js`、`followups.js`、`health-insights.js`、`meals.js`、`visit-summary.js`、`memory-tools.js`、`tools.js`、`pdf-images.js`、`api.js`），界面代码打包在 `client.js`，多语言文案在 `locale/`。本地开发先执行一次 `pnpm install` 安装依赖（`@hyzyla/pdfium` 提供内置 PDF 渲染引擎）；改动后重启 `dsh web` 或让插件重新加载。面板代码更新后，刷新一次 Web 页面即可加载最新客户端代码；Host 改动需要重启/重载插件。

自检（无需浏览器、不调用真实模型）：

```sh
pnpm test                        # 依次运行以下 17 项检查（等价于 node test/run-all.mjs）

node test/activation-check.mjs   # Host：冷启动时等待 webServer / tools 就绪并注册路由与工具
node test/selftest.mjs           # Host：指标计算、健康 JSON 读写、建议解析
node test/render-check.mjs       # Client：用桩 React 渲染所有面板组件 + 文件校验/拖放测试
node test/memory-selftest.mjs    # Host：长期记忆存储、检索、附件、导入接口
node test/inference-check.mjs    # Host：急症规则、证据校验、后台假设/反馈
node test/pdf-render-check.mjs   # Host：内置 PDFium 渲染与 PNG 编码
node test/extract-batch-check.mjs # Host：长 PDF 分批识别、去重合并与记忆材料转写
node test/llm-retry-check.mjs    # Host：模型瞬时失败自动重试与建议输出上限
node test/deep-analysis-check.mjs # Host：深度分析快照/校验/预算/Agent 生命周期（桩 Agent）
node test/deep-core-check.mjs    # Host：深度建议规则、快照哈希/去标识化、提交校验、深度存储
node test/deep-tools-check.mjs   # Host：深度只读工具分页/预算/超时/提交状态机
node test/deep-ui-check.mjs      # Client+Host 契约：真实校验结果渲染深度分析 tab 各状态（桩 React）
node test/insights-followup-check.mjs # Host：体检识别质量与原文证据、指标趋势对比、复查待办、就医摘要
node test/meals-check.mjs        # Host：饮食记忆、营养估算、单餐建议、周回顾与保留策略
node test/regression-check.mjs   # Host：安全与健壮性回归（路径限制、HTTP 错误映射、记忆导入限制、急症否定规则）
node test/backup-restore-check.mjs # Host/CLI：整个数据目录备份、快照校验、恢复与恢复前自动备份
node test/integration-check.mjs  # Host：多成员记忆、推理与工具注册集成流程（桩模型）
```

最近一次本地自检（2026-12-31）：以上 19 项检查通过（Windows 下 `pnpm test` 偶发临时文件 `EPERM`，可重跑失败项）。真实 DSH + 真实模型环境下的联调记录见 **[docs/verification.md](docs/verification.md)**；参与贡献请先阅读 **[CONTRIBUTING.md](CONTRIBUTING.md)**。

## 版本与更新

| 版本 | 日期 | 亮点 |
|---|---|---|
| **v0.6.1** | 2026-12-31 | 健康建议与饮食建议改为优先展示重点、详细内容折叠展开，提升可读性与无障碍体验 |
| v0.6.0 | 2026-12-31 | 「可能的问题」重做为「健康线索」：隐匿问题纵向推断、两阶段证据复核、观察池、稳定 key 与驳回/恢复、紧凑卡片、深度分析统一线索库 |
| v0.5.8 | 2026-12-31 | 整目录备份/恢复 CLI、17 项全量测试、CI 打包冒烟检查与 tag 自动发布 |
| v0.5.7 | 2026-12-30 | 饮食照片记忆：照片识别草稿、可编辑确认、营养估算与饮食档案、单餐建议与周回顾 |
| v0.5.6 | 2026-12-29 | 体检报告识别质量检查与原文证据、指标趋势对比、复查待办与就医摘要导出 |
| v0.5.5 | 2026-12-28 | 适配 DSH 深色主题：主按钮、提示条、弹窗与焦点态改用主题变量 |
| v0.5.4 | 2026-12-28 | 修复风险假设重新评估时的 JSON 截断问题，截断错误提示更明确 |
| v0.5.3 | 2026-12-28 | 安全与健壮性修复：API 错误响应、报告文件路径限制、记忆追加换行与字符串校验 |
| v0.5.2 | 2026-12-27 | 适配 DSH 0.4：`engines.dsh` 更新为 `^0.4.0-rc.1` |
| v0.5.1 | 2026-12-27 | 修复冷启动后 HTTP 405、健康工具未注册的问题 |
| v0.5.0 | 2026-12-26 | 深度分析预算放宽至 30 步 / 80 次只读检索 / 30 分钟；低优先级后台慢跑与前台让行 |
| v0.4.1 | 2026-12-26 | 深度分析（Agent 模式）：只读 side 会话、严格校验、证据可视化结果页 |
| v0.3.2 | 2026-12-25 | 内置 PDFium 全页识别；自动建议生成与重试修复 |
| v0.3.1 | 2026-12-24 | 长期健康记忆 + 实时急症规则 / 风险假设 |
| v0.1.1 | 2026-12-24 | 上传弹窗整窗拖放修复 |
| v0.1.0 | 2026-11-09 | 首个版本：多成员健康管理 |

完整更新日志见 **[CHANGELOG.md](CHANGELOG.md)**，每个版本的发布说明与安装包见 **[GitHub Releases](https://github.com/freezeLUO/dsh-health-manager/releases)**。真实环境验证记录见 **[docs/verification.md](docs/verification.md)**。

## 文档

- [配置参考](docs/configuration.md)
- [验证记录（自动化自检 + 真实环境联调）](docs/verification.md)
- [长期健康记忆设计与调研](docs/plans/long-term-health-memory.md)
- [深度分析方案与视觉稿](docs/plans/deep-analysis-agent.md) · [HTML 视觉稿](docs/plans/deep-analysis-mockup.html)
- [更新日志](CHANGELOG.md)
- [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md) · [行为准则](CODE_OF_CONDUCT.md)
- [问题反馈](https://github.com/freezeLUO/dsh-health-manager/issues) · [讨论区](https://github.com/freezeLUO/dsh-health-manager/discussions)

## 常见问题

**数据会上传到云端吗？**  
健康档案与附件默认只保存在本机 `dataDir`。当你上传报告、记录语音或触发建议/推断时，插件会把本次所需内容或相关记忆片段发送给你在 DSH 中配置的模型/语音服务；这些服务可能为云端，取决于你的 DSH 设置。插件本身不要求额外的 API Key。

**报告识别和深度分析分别需要什么模型？**  
报告识别需要多模态模型；深度分析需要支持工具调用的模型，默认跟随当前默认模型，也可在 `deepAnalysis.provider/model` 单独指定。模型不可用、不支持图像/工具调用时，界面或工具会给出原因。

**为什么深度分析不可用或没有结果？**  
常见原因：当前 profile 未提供 DSH `agents` 服务、`deepAnalysis.enabled` 被关闭、所选模型不支持工具调用、模型在输出预算内未提交有效结果，或达到步数/工具调用/时间上限。界面会保留具体原因，可在确认配置后重试或更换模型；已知的 CUA beta 边界见[只读与安全边界](#只读与安全边界)。

**能替代医生吗？能根据结果自行调药吗？**  
不能。本插件仅用于健康管理辅助，所有建议与风险假设都可能不完整或出错，不能作为诊断或用药依据；请咨询医生，急症立即拨打 120 或前往急诊。

## 免责声明

本插件是健康管理辅助工具，不是医疗器械，所有风险提示、健康建议与深度分析结论仅供健康管理参考，**不能替代医生诊断、处方或急诊**。模型生成内容可能不完整、不准确或过时；本地急症规则也不能排除疾病。请勿据此自行调整用药、停药或延迟就医。出现胸痛、呼吸困难、意识改变、严重过敏等急症，请立即拨打 120（中国大陆）或前往急诊。

## License

[MIT](LICENSE) © 2026 yanjie098
