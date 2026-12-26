# 贡献指南（Contributing）

感谢你愿意改进 `dsh-plugin-health-manager`！这是一个运行在 DeepSeek Harness（DSH）中的本地健康管理插件，采用 MIT 许可。欢迎提交 Bug 修复、功能、测试、文档和社区改进。

> **医疗与隐私红线**
>
> - 本插件是健康管理辅助工具，**不是医疗器械，不能替代医生诊断**；请勿提交宣称能诊断、荐药、替代急诊或降低急症提示的功能与文案。
> - **不得在代码、测试夹具、Issue、PR、截图、日志或提交历史中提交真实健康数据、报告原文 / 附件、真实成员信息、API Key、Token 或 Cookie。**测试只能使用合成数据。
> - 安全与隐私问题请按 [SECURITY.md](SECURITY.md) 私下报告，**不要先开公开 Issue**；紧急医疗情况请直接拨打 120 或前往急诊。
> - 参与本项目即表示你同意遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

## 开发环境

| 要求 | 说明 |
| --- | --- |
| Node.js >= 22 | 见 `package.json` 的 `engines.node`；请使用 Node 22 或更高版本 |
| pnpm | 依赖管理；仓库使用 `pnpm-lock.yaml`，请勿混用 npm / yarn 生成其他锁文件 |
| DeepSeek Harness `^0.3.0-rc.5` | 仅在实际加载与联调插件时需要；多数自动化测试使用桩，不需要安装 DSH、真实模型或语音服务 |

- 纯 JavaScript（ESM，`"type": "module"`），**没有构建 / 转译步骤**：Host 入口是 `index.js`，Client 模块是 `client.js`，Host 逻辑在 `host/`，直接改源码即可。
- 唯一运行时依赖是 `@hyzyla/pdfium`（内置 PDFium WebAssembly，用于把 PDF 渲染成图片），无需另装 Poppler / Ghostscript。
- 自动化测试不需要真实的模型 API Key 或语音服务；真实模型 / 语音只在手工联调时需要。

## 本地开发

```sh
git clone https://github.com/freezeLUO/dsh-health-manager.git
cd dsh-health-manager
pnpm install
```

`pnpm install` 会安装 `@hyzyla/pdfium` 等依赖；`node_modules/` 已被忽略，请勿提交。

### 在 DSH 中加载本地插件

```sh
# 1. 先安装依赖（必须）
pnpm install

# 2. 把本地目录作为插件加载（把 desktop 换成你的实际 profile，如 web）
dsh plugin --profile desktop add <本目录的绝对路径>

# 3. 重启 dsh web 或让插件重新加载；安装后侧边栏出现「健康管理」入口
```

- 也可以在 Web UI 的插件管理面板中安装本地目录或 tarball。
- 修改 Host 代码后需重启 `dsh web` 或让插件重新加载；仅修改面板客户端代码时，刷新一次 Web 页面即可加载最新客户端代码（见 README「开发与测试」）。
- 本地联调请使用**临时 profile / 临时 `dataDir`**（在 profile 的 `cordis.patch.yml` 中把 `health-manager` 的 `config.dataDir` 指向临时目录）和**合成成员**，验证结束后删除临时数据；不要指向真实健康数据目录。
- 从 GitHub 安装当前发布版可参考 README「快速开始 → 安装」；卸载命令为 `dsh plugin --profile desktop remove dsh-plugin-health-manager`。
- 不要提交 `dist/`、`*.tgz`、`*.log`、`.hm-*`、`health-data/` 或临时 `dataDir`：它们已在 `.gitignore` 中忽略；发布包由维护者构建并上传到 GitHub Releases。

## 项目结构速览

| 路径 | 内容 |
| --- | --- |
| `index.js` | Host 入口：激活插件、注册 `/health-manager/api` 路由与 `health_*` 工具 |
| `client.js` | 浏览器端 ESM：侧边栏入口与健康管理面板（无构建） |
| `host/store.js`、`host/api.js` | 成员 / 记录 / 建议的本地 JSON 存储与 HTTP 路由 |
| `host/memory*.js`、`host/inference*.js` | 长期记忆库、证据与风险假设推断、聊天记忆工具 |
| `host/deep-*.js` | 只读 Agent 深度分析：工具、快照、校验、存储与结果 |
| `host/llm.js`、`host/pdf-images.js` | 模型调用与重试、内置 PDF 渲染 |
| `host/longevity.js`、`host/indicators.js` | 长寿管理框架与指标目录 |
| `test/*.mjs` | 可直接运行的 Node 测试脚本与测试夹具（见下） |
| `locale/*.json`、`cordis.patch.yml` | 插件元信息与默认配置 |
| `docs/plans/` | 长期记忆与深度分析的设计 / 调研记录 |

## 测试

测试是可直接运行的 Node 脚本，**请在仓库根目录执行**，并先完成 `pnpm install`（Node >= 22）。可运行 `pnpm test` 一次执行全部 12 项（等价于 `node test/run-all.mjs`）；也可以按下面的命令单独运行。

自动化测试以**桩**替代真实模型、语音、附件、浏览器与 DSH 服务，不调用真实模型，也不读取真实成员数据（临时目录由 `mkdtemp()` 创建）；`render-check.mjs` 与 `deep-ui-check.mjs` 使用桩 React。真实 DSH + 模型的端到端验证不在自动化测试范围内（见 [docs/verification.md](docs/verification.md)）。

提交 PR 前请确保以下 **12 项全部通过**：

| # | 命令 | 覆盖范围 |
| --- | --- | --- |
| 1 | `node test/selftest.mjs` | Host：指标计算、健康 JSON 读写、建议解析 |
| 2 | `node test/render-check.mjs` | Client：用桩 React 渲染所有面板组件 + 文件校验 / 拖放测试 |
| 3 | `node test/memory-selftest.mjs` | Host：长期记忆存储、检索、附件、导入接口 |
| 4 | `node test/inference-check.mjs` | Host：急症规则、证据校验、后台假设 / 反馈 |
| 5 | `node test/pdf-render-check.mjs` | Host：内置 PDFium 渲染与 PNG 编码 |
| 6 | `node test/extract-batch-check.mjs` | Host：长 PDF 分批识别、去重合并与记忆材料转写 |
| 7 | `node test/llm-retry-check.mjs` | Host：模型瞬时失败自动重试与建议输出上限 |
| 8 | `node test/deep-analysis-check.mjs` | Host：深度分析快照 / 校验 / 预算 / Agent 生命周期（桩 Agent，无真实模型） |
| 9 | `node test/deep-core-check.mjs` | Host：深度建议规则、快照哈希 / 去标识化、提交校验、深度存储 |
| 10 | `node test/deep-tools-check.mjs` | Host：深度只读工具分页 / 预算 / 超时 / 提交状态机 |
| 11 | `node test/deep-ui-check.mjs` | Client + Host 契约：真实校验结果渲染深度分析 tab 各状态（桩 React） |
| 12 | `node test/integration-check.mjs` | Host：真实 HTTP 路由 + Store / Memory 集成冒烟（模型 / 语音 / 附件为桩；含上传、下载、路径穿越与跨源拒绝检查） |

`test/deep-fake-agents.mjs` 与 `test/pdf-fixture.mjs` 是测试辅助模块，不是独立测试入口。

一次运行全部 12 项：

```sh
pnpm test

# 或直接运行聚合脚本
node test/run-all.mjs
```

CI（GitHub Actions，`.github/workflows/ci.yml`）会在推送到 `main` 与 Pull Request 时，在 Ubuntu + Node 22 环境执行 `pnpm install --frozen-lockfile`、语法检查与全部 12 项自检。

- 各测试通过时以 `ALL PASS` 或类似摘要结束，失败时以非零退出码结束；有失败时请先修复再提交。
- `test/integration-check.mjs` 支持 `INTEGRATION_STRICT=1`：默认会把登记在 `KNOWN_ISSUES` 中的已知问题输出为 `TODO` 而非 `FAIL`；设置为 `1` 后 `TODO` 也计为失败。更严格的本地验证可用 `INTEGRATION_STRICT=1 node test/integration-check.mjs`。
- 如修改了 DSH 服务集成、只读 Agent 工具白名单、证据快照、上传 / 下载路由或成员隔离逻辑，请额外补充对应断言；仅在真实 DSH / 模型环境中才能验证的部分，请在 PR 中说明手工验证环境与结果，且不要附带真实数据。

## 提交 Pull Request

1. **先讨论较大的改动**：新功能、数据模型 / 存储格式变更、配置项调整或安全边界修改，建议先通过 Issue 说明动机与方案（参考 Issue 模板），避免重复劳动；小修复可直接提 PR。
2. **一个 PR 只做一件事**：从最新 `main` 建分支，聚焦单一问题；避免混入无关重构、格式化或文档改动。
3. **提交信息**：沿用仓库的 Conventional Commits 风格，例如 `feat(memory): ...`、`fix(deep-analysis): ...`、`docs: ...`、`test: ...`、`chore: ...`；正文说明原因与影响。
4. **同步文档**：变更配置项、`health_*` 工具、数据存放格式、权限边界、安装方式或测试时，同步更新 `README.md`（必要时更新 `SECURITY.md`、`CONTRIBUTING.md` 与 `docs/plans/`）。
5. **补测试**：修复 Bug 请加回归测试；涉及安全边界的改动请补充对应断言；只能手工验证的部分请写清环境、步骤与结果。
6. **填写 PR 模板**：说明变更、验证方式、数据 / 隐私 / 模型调用影响；界面改动可附合成数据截图或录屏，绝不能包含真实信息。
7. **保持历史干净**：按需整理提交；不要提交 `node_modules/`、`dist/`、`*.tgz`、`*.log`、`.hm-*`、`health-data/` 或临时 `dataDir`。
8. **评审与合并**：维护者会尽力审阅并回复；请回应评审意见并保持测试通过。提交贡献即表示你同意以仓库的 MIT 许可发布你的贡献。

## 代码与文档风格

- **语言**：面向用户的界面文案、README 与文档以中文为主；代码注释、标识符与提交信息可使用英文或中文，与周边文件保持一致。修改插件名称、描述等元信息时，请同步更新 `locale/zh.json` 与 `locale/en.json`。
- **格式**：无格式化 / 构建工具，沿用现有风格：2 空格缩进、单引号、行尾不加分号、ESM `import` / `export`（与 `host/*.js` 一致）。可用 `node --check <file>` 快速检查语法。
- **兼容性**：仅使用 Node >= 22 与 DSH `^0.3.0-rc.5` 可用的 API；通过 `ctx.get` 读取可选 DSH 服务（`llm`、语音、`agents`、Web 服务等），服务缺失时应降级并给出说明，不要让插件整体崩溃（参考 `index.js` 与 README 的配置说明）。
- **数据与安全**：按成员隔离数据并校验成员 / 文件归属；新增 `health_*` 工具须明确副作用与参数校验；**不要扩大深度分析的只读工具白名单**（5 个只读查询工具 + 1 个 `submit_deep_analysis`），不要削弱工具 guard、成员绑定、冻结快照与提示注入防护；日志和错误信息不得泄露健康内容或密钥。
- **界面**：延续现有组件与视觉变量（`--dsw-*` 等），保持中文文案简洁、准确；涉及健康风险与紧急度时，不得弱化急症提醒或给出诊断式措辞；保留医疗免责声明。
- **测试**：沿用 `ok` / `FAIL` 输出与 `process.exitCode` 失败约定；测试只使用临时目录、合成数据与桩，不依赖外部网络、真实模型或真实成员数据。
- **文档**：简洁、准确、可执行；命令与配置示例必须与实现一致；不承诺未实现的能力或无法保证的响应时限；保留医疗免责声明与数据边界说明。

## 测试数据与隐私红线

- **只用合成数据**：测试夹具、示例、Issue / PR 描述、截图与录屏一律使用虚构成员、虚构指标与自造报告；不要用自己、家人或朋友的真实数据。
- **不要提交真实数据文件**：`health.json`、`events.jsonl`、`hypotheses.json`、`deep-analysis/`、`memory/blobs/`、报告 PDF / 图片 / 音频、`health-data/`、备份或含真实数据的日志都不得进入提交、分支或 PR 附件。
- **本地验证用临时目录**：通过临时 profile 的 `config.dataDir` 或测试的 `mkdtemp()` 指向临时目录，验证完删除；不要指向默认的 `%USERPROFILE%\.dsh\health-manager`。使用 `memory.import` 等接口做验证时，也要确认没有触碰真实数据。
- **不提交密钥**：API Key、Token、Cookie、带签名的 URL 保持在 DSH 配置中，不写入代码、文档、测试夹具、日志或截图。
- **共享前脱敏**：日志、截图、录屏、导出文件须去除姓名、头像、报告原文、指标、路径中的用户名、密钥等。
- 如果发现真实数据或密钥已被误提交，请立即按 [SECURITY.md](SECURITY.md) 私下联系维护者，并考虑清理历史与轮换可能泄露的密钥。

## 反馈问题与安全报告

- **Bug / 功能建议**：通过 [GitHub Issues](https://github.com/freezeLUO/dsh-health-manager/issues) 的模板提交；先搜索是否已有同类问题，并遵守模板中的数据脱敏要求。
- **安全漏洞或隐私问题**：**不要开公开 Issue**，请通过 [GitHub Security Advisories](https://github.com/freezeLUO/dsh-health-manager/security/advisories/new) 私下报告，详见 [SECURITY.md](SECURITY.md)。
- **行为准则问题**：按 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) 通过 GitHub 私下联系维护者，或提交不含敏感细节的 Issue 请求私下沟通。
- **Discussions**：仓库已启用 [Discussions](https://github.com/freezeLUO/dsh-health-manager/discussions)，可用于使用问答、想法与经验交流；提问前请先搜索已有讨论，且不要粘贴真实健康数据或密钥。
- **医疗问题**：本仓库不提供医疗咨询；紧急情况请拨打 120（中国大陆）或前往急诊。

## 许可

本项目采用 [MIT License](LICENSE)（Copyright (c) 2026 yanjie098）。提交贡献即表示你同意你的贡献以相同许可发布，并确认你有权提交相关内容、未包含他人的真实健康数据或未授权内容。
