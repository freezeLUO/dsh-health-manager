# 配置参考

插件通过当前 DSH profile 的 `cordis.patch.yml` 覆盖 `health-manager` 这一行的 `config`。下面给出一份完整示例，随后按模块说明每个选项；未填写的项使用默认值。

```yaml
- id: health-manager
  config:
    dataDir: 'D:\health-data'   # 健康数据根目录；留空 = %USERPROFILE%\.dsh\health-manager
    provider: ''                # 留空跟随 Harness 当前默认模型
    model: ''
    requestTimeoutMs: 180000    # 单次模型调用超时（毫秒）
    maxUploadBytes: 15728640    # 上传文件大小上限（字节，默认 15 MB）
    memory:
      enabled: true
      inference: true           # 是否后台生成风险假设；关闭后只保留规则预警与手动记录
      model: ''                 # 留空跟随默认模型
      sttProvider: ''           # 留空跟随 DSH 语音设置的 provider（本地 SenseVoice 或云端）
      sttLanguage: 'zh'
      hypothesisDebounceMs: 1500
      maxAutoHypotheses: 3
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

## 基础选项

| 选项 | 默认值 | 说明 |
|---|---|---|
| `dataDir` | `%USERPROFILE%\.dsh\health-manager` | 健康数据根目录。每位成员在其中拥有独立文件夹。 |
| `provider` / `model` | 空（跟随 DSH 默认模型） | 体检报告识别、健康建议与快速推断使用的模型。留空时跟随 Harness 当前默认模型。 |
| `requestTimeoutMs` | `180000` | 单次模型调用超时（毫秒）。 |
| `maxUploadBytes` | `15728640` | 上传文件大小上限（字节），默认 15 MB。 |

模型调用是直连 Harness `llm` 服务的单次请求，不经过 Agent 循环的自动重试；插件会对限流、服务器错误、传输中断、空响应等瞬时失败自动短暂重试（最多 3 次，其中超时最多重试 1 次）。如果仍然失败，界面会提示原因，可稍后点击「重新生成建议」。

## 长期记忆与风险假设（`memory`）

| 选项 | 默认值 | 说明 |
|---|---|---|
| `enabled` | `true` | 是否启用长期健康记忆与风险假设功能。 |
| `inference` | `true` | 是否在后台调用模型生成风险假设。设为 `false` 时不调用模型做风险假设；本地确定性急症规则仍然生效，手动记录记忆仍可用。 |
| `model` | 空（跟随默认模型） | 生成风险假设使用的模型。 |
| `sttProvider` | 空（跟随 DSH 语音设置） | 语音转写 provider，本地 SenseVoice 或云端取决于你的 DSH 配置。 |
| `sttLanguage` | `zh` | 语音转写语言。 |
| `hypothesisDebounceMs` | `1500` | 新记录/新体检后合并评估的防抖时间（毫秒）。 |
| `maxAutoHypotheses` | `3` | 最多同时展示的活跃健康线索条数（1–5）；证据不足的候选留在内部观察池，不展示。 |

- 未启用 DSH 语音服务（Voice input）时，录音/音频上传会提示无法转写；仍可手动输入文字。
- 文本/附件默认只保存在本机 `dataDir`；识别、语音转写和风险假设会调用当前 DSH 已配置的模型与语音服务（可能为云端，取决于你的 DSH 设置），只发送本次所需内容/相关记忆片段。

## 深度分析（`deepAnalysis`）

深度分析默认跟随当前默认模型；若所选模型不支持工具调用会给出错误提示，可在 `deepAnalysis.provider/model` 单独指定支持工具调用的模型。该功能需要当前 profile 提供 DSH `agents` 服务；缺失时会禁用该功能并说明原因。

| 选项 | 默认值 | 说明 |
|---|---|---|
| `enabled` | `true` | 是否启用「深度分析（Agent 模式）」。仅用户手动触发才调用模型；关闭后入口显示不可用，不产生任何模型调用。 |
| `provider` / `model` | 空 | 深度分析使用的模型；留空跟随当前默认模型（或顶层 `provider/model` 覆盖）。 |
| `maxSteps` | `30` | 最多模型请求步数（含最终调用 `submit_deep_analysis` 的一步）；宽松安全上限，不是目标。可配 `2–60`。 |
| `maxToolCalls` | `80` | 最多只读工具调用次数（提交工具不计入）。可配 `1–200`。 |
| `timeLimitMs` | `1800000` | 单次分析墙钟上限（毫秒），默认 30 分钟。可配 `30000–3600000`。 |
| `softWarnMs` | `1500000` | 超过该耗时后界面进入「接近上限」提醒（毫秒），默认 25 分钟。 |
| `toolTimeoutMs` | `15000` | 单次只读工具调用超时（毫秒）。 |
| `maxToolOutputChars` | `8000` | 单次工具输出上限（字符）。 |
| `maxToolOutputCharsTotal` | `160000` | 单次分析累计工具输出上限（字符），最高 `500000`。 |
| `maxOutputTokens` | `24000` | 每次模型请求的最大输出 token（含内部思考与 `submit` 参数），可配 `1000–64000`。 |
| `reasoningEffort` | `low` | 深度会话推理强度：`off` / `low` / `high` / `max`（随模型支持而定）；留空字符串表示跟随模型适配器默认。 |
| `stepPacingMs` | `1200` | 步骤间停顿（毫秒，`0–10000`），避免连续请求抢占前台体验；`0` 表示不停顿。 |
| `cooperateWithForeground` | `true` | 后续模型步骤是否让位于正在运行的前台 DSH 对话/子任务（低优先级后台运行）。 |
| `foregroundYieldMaxMs` | `30000` | 每个步骤最多为前台让行多久（毫秒，`0–300000`）；`0` 表示不让行。 |
| `foregroundQuietMs` | `1500` | 前台忙碌后需连续空闲多久才继续（毫秒）。 |
| `maxRetained` | `10` | 每名成员保留的深度分析记录数。 |
| `maxConcurrentRuns` | `2` | 全局同时运行的分析数上限（每名成员仍限 1 个）。 |

## 行为说明

- `memory.inference: false` 时不调用模型做风险假设；本地急症规则仍然生效，手动保存记忆仍可用。
- 深度分析默认预算为 **30 步 / 80 次只读工具调用 / 30 分钟**，单次工具输出 8000 字符、累计 160000 字符；超限结果不会保存为有效结论。提示词明确这些是安全护栏而非目标，通常 3–8 步即可完成。
- `deepAnalysis` 的只读 Agent 运行需要当前 profile 提供 DSH `agents` 服务；缺失时会禁用该功能并说明原因。深度分析默认跟随当前默认模型，若所选模型不支持工具调用会给出错误提示，可在 `deepAnalysis.provider/model` 单独指定支持工具调用的模型。
- PDF 渲染由插件自带的 `@hyzyla/pdfium`（PDFium WebAssembly）完成，无需安装 Poppler / Ghostscript；默认按 120 DPI 渲染全部页面，超过 20 页时自动分批（每批最多 20 页，相邻批次重叠 1 页，结果去重合并），只有 PDF 已加密或损坏时才会读取失败。
- 面板代码更新后，刷新一次 Web 页面即可加载最新客户端代码；Host 逻辑变更需要重启 DSH 或重新加载插件。

更多使用说明、隐私边界与深度分析细节见 [README](../README.md)。
