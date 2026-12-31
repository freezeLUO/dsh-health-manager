# DSH Health Manager · dsh-health-manager

[简体中文](README.md) · English

[![Release](https://img.shields.io/github/v/release/freezeLUO/dsh-health-manager?label=release&color=2f9e6e&style=flat-square)](https://github.com/freezeLUO/dsh-health-manager/releases/latest)
[![CI](https://github.com/freezeLUO/dsh-health-manager/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/freezeLUO/dsh-health-manager/actions/workflows/ci.yml)
[![License](https://img.shields.io/github/license/freezeLUO/dsh-health-manager?color=2f9e6e&style=flat-square)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.4.0--rc.2-2f9e6e?style=flat-square)](https://github.com/deepseek-ai/deepseek-harness)
[![Node](https://img.shields.io/badge/node-%3E%3D22-2f9e6e?style=flat-square)](https://nodejs.org/)
[![local-first](https://img.shields.io/badge/local--first-privacy-2f9e6e?style=flat-square)](#data-and-privacy)

A **local-first plugin** for managing your own and your family's health inside [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH): it turns checkup reports, daily metrics, and dictated health notes into a separate, traceable health record for each person, and supports everyday health management with evidence-backed advice and risk hypotheses.

[Features](#features) · [Interface preview](#interface-preview) · [Quick start](#quick-start) · [Configuration](#configuration) · [Usage guide](#usage-guide) · [Data and privacy](#data-and-privacy) · [Chat tools](#chat-tools) · [Development and testing](#development-and-testing) · [Versions and updates](#versions-and-updates) · [简体中文](README.md)

> [!WARNING]
> This plugin is a health management aid. It is **not a medical device, not a diagnosis, and does not replace a clinician**. All risk alerts and advice are for general health management reference only. For emergencies such as chest pain, difficulty breathing, altered consciousness, or severe allergic reactions, call 120 in mainland China or your local emergency services immediately, or go to the nearest emergency department; do not wait for analysis results.

## Why dsh-health-manager

- **A health record of your own, for the whole family**: each member has a separate folder and `health.json`; checkups, daily records, long-term memory, risk hypotheses, and deep analysis results all have a clear owner.
- **From "writing it down" to "making sense of it"**: reports, photos, or text → editable confirmation → indicators and reference ranges → advice based on the Longevity Management framework and evidence-backed risk hypotheses.
- **Go deeper when needed**: when quick results are not enough, you can manually start a read-only Agent deep analysis to cross-check evidence and reach traceable conclusions. It is never triggered automatically, does not overwrite quick results, and does not modify the health store.
- **Local-first with clear boundaries**: data is stored locally by default; models and voice only use the DSH services you have already configured; deep analysis runs in a separate side session with only read-only query tools attached.

## Features

| Capability | Description |
|---|---|
| **Multi-member health records** | Each member has a separate folder and `health.json` holding profile details, checkup records, daily metrics (weight, waist circumference, blood pressure, blood glucose, sleep, exercise, etc.), and past advice. Members are isolated from one another, and deleting a member cleans up their data in cascade. |
| **Checkup report recognition** | Drag in or select PDFs, photos/screenshots (up to 6), or text files, or paste report text directly. The built-in PDFium renders every PDF page to an image at 120 DPI (documents longer than 20 pages are batched automatically, then deduplicated and merged); images are compressed and sent to the multimodal model. Recognition results first land in an editable confirmation table and are written to `health.json` **only after you confirm**. |
| **Long-term health memory** | Records symptoms, medication, doctor's instructions, tests, lifestyle habits, and mood; supports text, file drag-and-drop (PDF/images/text), and in-browser recording or audio transcription (depending on the DSH voice configuration). The append-only `events.jsonl` keeps original text and original attachments, and entries can be browsed by timeline, keyword, category, or date, and edited or deleted. |
| **Meal photo memory** | Upload food photos or add meals manually; recognition results first become an editable draft and are written to the meal timeline only after you confirm. Estimates calories and nutrients, offers 7/30/90-day summaries plus per-meal advice and weekly reviews, and runs local allergen screening against the diet profile. |
| **Health clues (hidden health clues)** | After new data is saved, local deterministic rules first screen for emergency signals. In the background the plugin builds a longitudinal fact profile across the full history, proposes candidates from a catalog of hidden-condition patterns plus model review, and applies an independent evidence-verification pass. Only clues that pass the evidence gate (multiple independent clues across dates, or an objective abnormality plus a related symptom) are shown, as at most 3 compact cards: observed pattern, possible direction to investigate, a short reason, and one next step. Evidence, missing information, and red flags expand on demand. Each clue has a stable key: **Not like my situation / Ruled out after seeing a doctor / Confirmed by a doctor** decisions are stored separately and survive rewording; dismissed clues stay in a collapsed history until the user restores them. |
| **Longevity Management advice** | Includes the 12 body systems and three-tier monitoring system of the Longevity Management framework. After each saved record, it pushes one assessment with system evaluation, risk alerts, diet, exercise, and additional monitoring advice. The indicator catalog covers routine checkup items as well as specialized indicators such as HOMA-IR, ApoB, Lp(a), hs-CRP, PWV, grip strength, gait speed, MoCA, and PHQ-9. |
| **Deep analysis (Agent mode)** | Triggered by the user; in a separate DSH side session, the Agent performs multi-step read-only searches across records and long-term memory and, after strict validation, returns advice and reviewed clues. Validated clue directions are merged into the same clue pool under **Health clues** by stable key (never overriding user decisions), so the deep page no longer duplicates a second hypothesis list. It also shows an evidence-to-conclusion graph, evidence timeline, 12-system matrix, and analysis process. See [Deep analysis](#deep-analysis-agent-mode). |
| **Works in chat too** | Registers 16 `health_*` tools so the Agent can record or recall long-term memory, view risk hypotheses, read records and trends, and import and confirm checkup reports. See [Chat tools](#chat-tools) for the full list. |
| **Extension interface** | Reserves the `memory.import` action for observation data import, making it easy to connect wearables or external data adapters in the future. Wristband app parsing and OAuth sync are not included today. |

## Interface preview

**Uploading a checkup report**

![Upload checkup report dialog](docs/screenshots/upload-dialog.png)

<sub>Real interface. To protect privacy, member names and data directory paths have been replaced with examples (synthetic data).</sub>

<details>
<summary><b>Deep analysis interface preview (design mockup, sample data, not real medical advice)</b></summary>
<br>

![Deep analysis interface preview: risk stratification, evidence-to-conclusion graph, evidence timeline, 12-system matrix, and cited hypotheses and advice](docs/plans/deep-analysis-mockup-preview.png)

</details>

## Quick start

### Requirements

- **DeepSeek Harness** `^0.4.0-rc.1` (supports DSH 0.4.x; load-verified on the `0.4.0-rc.2` desktop profile)
- **Node.js** >= 22 and **pnpm**
- The full interface requires the DSH Web GUI; checkup report recognition requires an available multimodal model; deep analysis requires a model that supports tool calling
- Models, voice, and agents services follow the current DSH configuration by default; no separate API key needs to be entered in the plugin

### Installation

```sh
# 1) Install from a GitHub tag (recommended; the local profile is desktop)
dsh plugin --profile desktop add 'git+ssh://git@github.com/freezeLUO/dsh-health-manager.git#v0.6.1'

# Public repositories can also use the shorthand
dsh plugin --profile desktop add github:freezeLUO/dsh-health-manager#v0.6.1
```

From a local directory:

```sh
pnpm install   # install plugin dependencies (including the bundled PDF rendering engine @hyzyla/pdfium)
dsh plugin --profile desktop add <absolute path to this directory>
```

Replace `desktop` with your actual profile name (such as `web`). You can also install from a local directory in the plugin management panel of the DSH Web UI, or [download a Release](https://github.com/freezeLUO/dsh-health-manager/releases/latest) and install its `dsh-plugin-health-manager-0.6.1.tgz`. To uninstall:

```sh
dsh plugin --profile desktop remove dsh-plugin-health-manager
```

> After an upgrade, if DSH is running, reload the profile plugin or restart DSH for the new version to take effect. Existing health data formats remain compatible.

### First use

1. Open **Health Manager** in the sidebar and click **Add** to create a member.
2. Click **Upload checkup report** to upload a report; or record symptoms, medication, or doctor's instructions under **Long-term memory → Quick capture**; or enter weight, blood pressure, and other metrics via **Record daily data**.
3. Review the recognized or entered results and confirm to save. The plugin generates Longevity Management advice for that entry and updates **Health clues** in the background.
4. When you need a more thorough review, click **Deep analysis** in **Health clues** or **Health advice**, review the confirmation dialog, and start.

## Configuration

Override the `config` of the `health-manager` entry in your profile's `cordis.patch.yml`. Common options:

```yaml
- id: health-manager
  config:
    dataDir: ''            # empty = %USERPROFILE%\.dsh\health-manager
    provider: ''           # empty = follow the current DSH default model
    model: ''
    requestTimeoutMs: 180000
    memory:
      inference: true      # when off, only deterministic emergency rules and manual records remain
    deepAnalysis:
      enabled: true        # user-triggered only; when off, no model calls are made
```

For all options, defaults, valid ranges, and behavior, see **[docs/configuration.md](docs/configuration.md)**.

## Usage guide

### Uploading reports and daily records

1. **Upload a report**: Click **Upload checkup report** to choose files, or drag files directly into the dialog (dropping a file starts recognition automatically). One upload can contain one PDF, up to 6 photos/screenshots, or one text file; you can also paste report text directly.
2. **Model recognition**: PDFs are rendered by the plugin's built-in PDFium, with all pages rendered at 120 DPI; photos are compressed in the browser; the images are then sent directly to the current multimodal model (there is no local OCR or text parsing).
3. **Confirm and store**: After the model returns structured indicators, the panel shows an **editable confirmation table** (date, institution/notes, summary, indicators, and reference ranges can all be edited, deleted, or added). Data is written to `health.json` only after you click **Confirm, save and generate advice**.
4. **Push advice**: After saving, risks and advice for that entry are generated based on the Longevity Management framework and returned and displayed in the same request; the same applies to daily data.
5. **Background updates**: After a new memory, daily record, or checkup record is added, long-term risk hypotheses (`memory/hypotheses.json`) are also updated in the background.

> PDF rendering is handled by the bundled `@hyzyla/pdfium` (WebAssembly); no Poppler / Ghostscript installation is needed. Documents with more than 20 pages are recognized in automatic batches (up to 20 pages per batch, with 1 page of overlap between adjacent batches, then results are deduplicated and merged), so nothing is truncated by page count; reading fails only when the PDF is encrypted or corrupted, in which case the UI suggests using report screenshots or pasting text instead.
> Model calls connect directly to the Harness `llm` service, and a single request is not retried automatically by the Agent; the plugin briefly retries transient failures such as rate limits, server errors, interrupted transfers, and empty responses on its own (up to 3 retries, at most 1 retry for timeouts). If it still fails, the UI shows the reason and you can click **Regenerate advice** later.

### Long-term health memory and "Health clues"

Open **Health Manager** in the sidebar and select a member:

1. **Long-term memory → Quick capture**: Type an entry directly, such as "I had a headache this afternoon and took 1 ibuprofen tablet"; or select or drag in PDFs, photos of test results, or text files; or click **Voice record** and say a few sentences. Files and voice are automatically extracted or transcribed into text shown in the input box, which you can edit before clicking **Save to memory**.
2. **Timeline**: View each memory by date, along with its category (symptom / medication / doctor / test / wearable / lifestyle / mood), tags, measured values, and original attachment links; supports keyword search, category and date filters, editing, and deletion.
3. **Health clues**: An assessment runs automatically after each new memory or health record (you can also click **Update clues** manually). Emergency and urgent alerts remain pinned at the top. At most 3 active clues are displayed as compact cards; expand **View evidence** for citations, counter-evidence, missing information, and red flags. Candidates that do not yet meet the evidence gate remain in an internal watching pool.
4. **Dismiss and restore**: each clue's **Dismiss** menu offers **Not like my situation**, **Ruled out after seeing a doctor**, and **Confirmed by a doctor**. Decisions are stored by stable key; the model cannot bring the same direction back under a synonym, and only a manual **Restore** in the collapsed bottom section makes it active again.
5. **Export**: The Long-term memory page can export Markdown; original attachments are kept in `memory/blobs/`.

> Emergency rules are deterministic screening: they favor prompting you to seek care over missing a danger signal, and they cannot rule out disease. Risk hypotheses are generated by a model based on what you have recorded and may be incomplete or wrong; **they must be judged by a doctor**.

### Deep analysis (Agent mode)

Quick results such as **Health clues** and **Health advice** continue to update automatically and do not go through the Agent loop. Deep analysis is an enhanced review **triggered manually by the user**, located in the **Deep analysis** tab:

1. Click `[✦ Deep analysis]` in **Health clues** or **Health advice**, or click **Deep analysis (Agent mode)** when an escalation prompt appears (conflicting evidence, multiple urgent hypotheses, insufficient information while reviewable material is still available, etc.).
2. Review the member, analysis scope, current model, estimated duration (about 1–15 minutes, with multiple model calls), and the read-only/background notes in the confirmation dialog, then click **Start analysis**; you can also start from the empty state of the **Deep analysis** tab.
3. While running you can see the evidence snapshot, current step/tool call, elapsed time, and safety limits; you can click **Stop analysis** at any time, or switch to other tabs or members or continue other conversations. The run continues in the background at low priority, and its result is kept when it finishes; when the step, tool-call, or time limit is reached, it stops automatically and gives the reason.
4. When finished, view the separately stored result in the **Deep analysis** tab:
   - **Conclusion summary and risk stratification**: overall risk, number of systems of concern, comparison of evidence coverage against the quick result, and counts of hypotheses stratified by urgency;
   - **How evidence supports conclusions**: an evidence-to-conclusion graph (solid lines for support / dashed lines for counter-evidence / thin lines for advice citations) with a switchable list view; click an evidence item to see the original quote, source, and related conclusions;
   - **Evidence timeline**: the time distribution of material involved in this analysis (cited evidence is marked with an outer ring);
   - **Longevity system attention matrix**: attention / normal / insufficient data / not covered status for the 12 framework systems;
   - **Health advice**: read-only reviewed advice; each data-based advice item can be clicked to trace its citation back to the evidence. Reviewed clue directions are merged into the **Health clues** list, so this page no longer duplicates them;
   - **Analysis process**: model, steps, duration, separate session, and a summary of read-only tool calls (the model's internal chain of thought is not shown).
5. Past analyses are kept in the **Analysis history** drawer (the most recent 10 per member by default); if source material changes after an analysis, it is marked **Outdated** and can be re-analyzed against the latest material in one click.

> Deep analysis is likewise **not a diagnosis** and cannot replace an in-person medical consultation; do not adjust or stop medication on your own based on it. For emergencies such as chest pain, difficulty breathing, altered consciousness, or severe allergic reactions, call 120 or go to the emergency department immediately; do not wait for analysis results. Local emergency rule alerts remain pinned independently and are never overwritten or weakened by deep analysis results.

#### Read-only and safety boundaries

- **Read-only tools**: The deep analysis Agent is given only 5 snapshot-bound read-only query tools (`deep_overview`, `deep_list_records`, `deep_get_record`, `deep_search_memory`, `deep_trends`) and 1 result-submission tool, `submit_deep_analysis`; `agentCtx.tools.restrict({ allow: [] })` removes inherited tools for writing to the store, files, Shell, Web, etc., and an extra tool guard allows only the 6 names above. Tools are bound server-side to the current member and cannot query other members.
- **Known beta limitation**: On the current DSH `0.4.0-rc.2`, if the profile has CUA enabled, the CUA provider still injects `cua_run_code` into the session tool schema (its child-scope registration is not affected by `tools.restrict`). This is a boundary that is not yet fully closed in the current beta; a later version plans to stop the injection entirely. Until then, do not treat it as strong isolation against untrusted input.
- **Frozen evidence snapshot**: At the start of an analysis, a de-identified evidence snapshot is created (member name → "Member"); tools in that run read only from the snapshot, and the result uses the snapshot hash to determine whether it is outdated. Data added during the analysis does not cause citation drift.
- **Enforced budget**: The DSH agent loop has no built-in step budget, so the plugin enforces limits through an `agent/pre-step` listener, tool counters, a wall-clock timer, and `agent.cancel()`. The default safety ceiling is **30 steps / 80 read-only tool calls / 30 minutes** (8,000 characters per tool output, 160,000 characters in total); a result that exceeds a limit is not saved as a valid conclusion. The prompt makes clear that these are guardrails, not targets; 3–8 steps are usually enough, and the model should not loop inefficiently just to use up the budget. Each model request defaults to `maxOutputTokens: 24000` and `reasoningEffort: low`, so a reasoning model's internal thinking does not exhaust the output budget before it can submit.
- **Low-priority background pacing**: The first model step starts immediately after confirmation; subsequent steps pause for `stepPacingMs` (1.2 seconds) by default. If `ctx.agents.list()` shows other DSH Agents are running when the next step is about to start (foreground conversation, subagents, side sessions, etc.), deep analysis yields and waits until the foreground has been idle for `foregroundQuietMs` (1.5 seconds) before continuing; each step yields for at most `foregroundYieldMaxMs` (30 seconds) to avoid indefinite starvation. If the foreground stays busy, analysis still moves forward after waiting at most 30 seconds; when idle, there is no extra wait. During the wait, stop, cancel, and timeout are handled promptly in slices of about 200 ms, and waiting time counts toward the 30-minute wall clock. Setting `cooperateWithForeground: false` disables yielding, and `stepPacingMs: 0` disables the step pause. The frontend polls every 2 seconds while running (about every 6 seconds when the page is hidden); leaving the **Deep analysis** tab or switching members does not stop the background run.
- **Strict validation**: The final result must be submitted through `submit_deep_analysis`; the server validates structure and length, diagnostic-style wording, whether evidence IDs exist in the snapshot, whether the quoted text matches, and whether data-based advice has evidence coverage. A failed validation lets the model correct itself within the remaining budget; if it still fails, the run is marked as failed and the reason is kept.
- **Read-only agent, manager-owned merge**: Results are stored in `<dataDir>/<personId>/deep-analysis/`; the Agent itself never writes. After a validated run, the manager merges its clue directions into `hypotheses.json` through the same stable-key pool, without overriding user decisions. Deleting a member cascades the deletion; deleting a record or memory that is cited or is the target cleans up the related deep analysis results, and the rest are automatically marked outdated.
- **Separate sessions and privacy**: Each run creates an independent DSH side session (its `sessionId` starts with `deep_`), following DSH's session persistence policy; the result records the `sessionId` and a controlled `trace` (steps, tool names, parameter and result summaries, durations), without storing the model's chain of thought or full raw tool output. The confirmation dialog and this documentation note that the currently configured model will be called; depending on your DSH settings, that model may be cloud-hosted.

## Longevity Management framework

`host/longevity.js` includes the framework content: foundational infrastructure (mitochondria, autophagy, epigenetics, gut microbiota), core mid-level functions (metabolism, inflammation and SASP, lipoproteins), and higher-level functional performance (cardiovascular, immune, liver and protein homeostasis, muscle, neuropsychology), as well as a three-tier monitoring system and advanced indicators. The checkup indicator catalog in `host/indicators.js` covers both routine checkup items and the specialized indicators named by the framework (HOMA-IR, ApoB, Lp(a), hs-CRP, PWV, grip strength, gait speed, MoCA, PHQ-9, etc.), and automatically calculates BMI, waist-to-height ratio, HOMA-IR, pulse pressure, and NLR.

## Data and privacy

### Data storage

Default directory: `%USERPROFILE%\.dsh\health-manager` (change it via the plugin's `dataDir` setting; the top of the Web UI also shows the current data directory).

```text
<dataDir>/
└── p_xxxxxxxxxx/              ← one folder per member
    ├── health.json            ← profile + records + advices
    ├── reports/               ← archived original checkup reports (PDF/images)
    ├── deep-analysis/         ← separately stored deep analysis results (index.json + d_*.json)
    └── memory/                ← long-term health memory
        ├── events.jsonl       ← append-only source of truth (original text, tags, measured values, source; includes revision and deletion tombstones)
        ├── hypotheses.json    ← clues, watching pool, user decisions, and analysis state (v2; contains non-rebuildable dismiss/ruled-out decisions — keep or back it up)
        ├── hypotheses.json.v1.bak ← read-only backup of the old file before the first v2 upgrade
        ├── blobs/             ← original attachments: images, PDFs, text, WAV audio
        └── exports/           ← user exports (optional)
```

Each record in `health.json` contains the date, checkup/daily type, indicators (with reference ranges and high/low status), number of abnormal items, and the Longevity systems involved; after each save, an entry with the risks and advice generated for that occasion is appended to `advices`. Long-term memory does not modify the existing `health.json`; `memory/events.jsonl` is the source of truth for memory, and the search index can be rebuilt. In `memory/hypotheses.json`, inferred clues can be recomputed from records, but user/doctor dismiss, ruled-out, and confirmed decisions cannot — back it up before deleting.

### Local-first and external calls

- Text and attachments are stored only in the local `dataDir` by default; recognition, voice transcription, and risk hypotheses call the models and voice services currently configured in DSH (possibly cloud-hosted, depending on your DSH settings), sending only the content needed for that operation or relevant memory fragments.
- Voice recording depends on DSH's voice service (such as the official Voice input, local SenseVoice, or a cloud provider); when it is not enabled, audio recording or upload reports that transcription is unavailable, and you can still enter text manually.
- When `memory.inference: false`, the model is not called to generate risk hypotheses; local emergency rules still apply, and manually saving memories remains available.
- Deep analysis follows the current default model by default; if the selected model does not support tool calling, an error message is shown. You can specify a model that supports tool calling separately via `deepAnalysis.provider/model`.
- Health data is stored as local files (without additional encryption). Protect your system account, disks, and backups accordingly, and avoid exposing real health information in screenshots, Issues, or logs. Report security and privacy issues privately as described in [SECURITY.md](SECURITY.md).

### Backup and restore

In a checkout of this repository, two commands back up and restore the entire `dataDir` (all members' `health.json`, reports, long-term memory, meal records, and deep analysis):

```sh
# Back up to %USERPROFILE%\.dsh\health-manager-backups\<timestamp>-backup\ (default data directory)
pnpm backup

# Specify a custom data directory and backup directory
pnpm backup -- --data-dir "D:\health-data" --out "E:\health-backups"

# Restore from a snapshot; existing data is auto-backed up as "pre-restore" first
pnpm restore -- "C:\Users\<you>\.dsh\health-manager-backups\<timestamp>-backup"

# Skip the confirmation prompt in non-interactive environments
pnpm restore -- "<snapshot-directory>" --yes
```

You can also set the `HEALTH_MANAGER_DATA_DIR` and `HEALTH_MANAGER_BACKUP_DIR` environment variables. Backups skip temporary files such as `*.tmp` and `.hm-*`; restore validates the manifest and `data/` directory before replacing anything, and a failed validation leaves the current data untouched.

## Chat tools

In a DSH conversation you can directly ask the Agent to call the following 16 `health_*` tools (they share the same data directory as the Web UI and are isolated by member):

| Tool | Purpose |
|---|---|
| `health_list_people` | List members |
| `health_add_person` | Add a member |
| `health_get_person` | Profile + recent records + latest advice |
| `health_add_daily_record` | Record daily metrics and push advice |
| `health_import_report` | Recognize report text into an indicator draft (pending confirmation) |
| `health_confirm_report` | Save a confirmed checkup record and push advice |
| `health_get_history` | History and trends |
| `health_get_advice` | View the latest or a specified advice entry |
| `health_generate_advice` | Regenerate advice |
| `health_memory_capture` | Write health information from the conversation into the specified member's long-term memory |
| `health_memory_search` | Search long-term memory (keyword/category/date; returns original text and source) |
| `health_memory_timeline` | View recent memories as a timeline |
| `health_memory_update` | Correct the text, date, or category of a memory |
| `health_memory_forget` | Delete a memory (only when the user explicitly asks) |
| `health_hypotheses` | View active clues (`clues`), legacy `hypotheses`, user `decisions`, and alerts; `refresh=true` re-evaluates immediately |
| `health_hypotheses_feedback` | Record a user/doctor decision: dismissed / not-relevant, ruled-out, confirmed / doctor-confirmed, helpful, restore; accepts a clue id or stable key and an optional `reason` |

## Extension: wearable and external data interface

Parsing wristband apps, OAuth, and a sync UI are not implemented yet. `host/memory.js` reserves `importObservations(personId, input)`, and the `memory.import` action of `POST /health-manager/api` accepts already-normalized observations (for future adapters to call):

```json
{
  "action": "memory.import",
  "personId": "p_xxxxxxxxxx",
  "source": { "adapter": "my-wearable-export", "fileName": "export.csv" },
  "observations": [
    { "date": "2026-12-20", "metric": "steps", "label": "Steps", "value": 8000, "unit": "steps" },
    { "date": "2026-12-20", "metric": "sleep_hours", "label": "Sleep duration", "value": 6.5, "unit": "hours" }
  ]
}
```

An adapter only needs to convert a device or app export into the `observations` above (metrics aggregated by date); after import, memory events with `category: 'wearable'` are created and participate in search and inference. Future work can build on this to integrate [Open Wearables](https://github.com/the-momentum/open-wearables) or parsers for brand-specific exports.

## Development and testing

Pure JavaScript (ESM), with no build step: the host entry is `index.js` and the client module is `client.js`; host logic lives in `host/` (`store.js`, `indicators.js`, `longevity.js`, `llm.js`, `memory.js`, `inference.js` / `inference-rules.js`, `deep-*.js`, `followups.js`, `health-insights.js`, `meals.js`, `visit-summary.js`, `memory-tools.js`, `tools.js`, `pdf-images.js`, `api.js`), UI code is bundled in `client.js`, and localized strings are in `locale/`. For local development, run `pnpm install` once to install dependencies (`@hyzyla/pdfium` provides the built-in PDF rendering engine); after changes, restart `dsh web` or let the plugin reload. After panel code is updated, refresh the Web page once to load the latest client code; host changes require restarting or reloading the plugin.

Self-checks (no browser required, no real model calls):

```sh
pnpm test                        # runs the 17 checks below in order (equivalent to node test/run-all.mjs)

node test/activation-check.mjs   # Host: wait for webServer / tools on a cold start, then register the route and tools
node test/selftest.mjs           # Host: indicator calculations, health JSON read/write, advice parsing
node test/render-check.mjs       # Client: render all panel components with a stub React + file validation/drag-and-drop tests
node test/memory-selftest.mjs    # Host: long-term memory storage, search, attachments, import interface
node test/inference-check.mjs    # Host: emergency rules, evidence validation, background hypotheses/feedback
node test/pdf-render-check.mjs   # Host: built-in PDFium rendering and PNG encoding
node test/extract-batch-check.mjs # Host: batched recognition of long PDFs, deduplication/merging, and transcription of memory material
node test/llm-retry-check.mjs    # Host: automatic retries for transient model failures and advice output limits
node test/deep-analysis-check.mjs # Host: deep analysis snapshot/validation/budget/Agent lifecycle (stub Agent)
node test/deep-core-check.mjs    # Host: deep advice rules, snapshot hashing/de-identification, submission validation, deep storage
node test/deep-tools-check.mjs   # Host: deep read-only tool pagination/budget/timeout/submission state machine
node test/deep-ui-check.mjs      # Client + Host contract: render every deep analysis tab state with real validation results (stub React)
node test/insights-followup-check.mjs # Host: checkup recognition quality and source evidence, indicator trends, follow-up to-dos, visit summary
node test/meals-check.mjs        # Host: meal memory, nutrition estimates, per-meal advice, weekly review, and retention
node test/regression-check.mjs   # Host: security and robustness regressions (path confinement, HTTP error mapping, memory import limits, emergency negation rules)
node test/backup-restore-check.mjs # Host/CLI: whole-dataDir backup snapshots, validation, restore, and automatic pre-restore backup
node test/integration-check.mjs  # Host: multi-member memory, inference, and tool registration integration flow (stub model)
```

The latest local self-check (2026-12-31): all 19 checks above pass (on Windows, `pnpm test` may intermittently hit a temporary-file `EPERM`; rerun the failing check). For end-to-end verification records on a real DSH instance with real models, see **[docs/verification.md](docs/verification.md)**; before contributing, please read **[CONTRIBUTING.md](CONTRIBUTING.md)**.

## Versions and updates

| Version | Date | Highlights |
|---|---|---|
| **v0.6.1** | 2026-12-31 | Health and meal advice now shows priorities first with expandable details for better readability and accessibility |
| v0.6.0 | 2026-12-31 | Redesigned "Possible health concerns" into "Health clues": longitudinal hidden-clue inference, two-stage evidence verification, watching pool, stable keys and dismiss/restore, compact cards, and one shared clue pool for deep analysis |
| v0.5.8 | 2026-12-31 | Full-dataDir backup/restore CLI, 17-check test suite, CI package smoke check, and tag-driven release automation |
| v0.5.7 | 2026-12-30 | Meal photo memory: photo-recognition drafts, editable confirmation, nutrition estimates and diet profile, per-meal advice and weekly review |
| v0.5.6 | 2026-12-29 | Checkup recognition quality checks with source evidence, indicator trend comparison, follow-up to-dos, and visit summary export |
| v0.5.5 | 2026-12-28 | DSH dark theme support: primary buttons, banners, dialogs, and focus states now use theme tokens |
| v0.5.4 | 2026-12-28 | Fixed truncated JSON when re-evaluating risk hypotheses; clearer truncation errors |
| v0.5.3 | 2026-12-28 | Security and robustness fixes: API error responses, report file path restriction, memory newline append and string validation |
| v0.5.2 | 2026-12-27 | DSH 0.4 compatibility: `engines.dsh` updated to `^0.4.0-rc.1` |
| v0.5.1 | 2026-12-27 | Fixed HTTP 405 and missing health tools after a cold start |
| v0.5.0 | 2026-12-26 | Deep analysis budgets raised to 30 steps / 80 read-only queries / 30 minutes; low-priority background pacing with yielding to foreground work |
| v0.4.1 | 2026-12-26 | Deep analysis (Agent mode): read-only side session, strict validation, and an evidence-visualization results page |
| v0.3.2 | 2026-12-25 | Built-in PDFium full-page recognition; automatic advice generation and retry fixes |
| v0.3.1 | 2026-12-24 | Long-term health memory + real-time emergency rules / risk hypotheses |
| v0.1.1 | 2026-12-24 | Drag-and-drop fix across the entire upload dialog |
| v0.1.0 | 2026-11-09 | First release: multi-member health management |

For the full changelog, see **[CHANGELOG.md](CHANGELOG.md)**; for release notes and installation packages of each version, see **[GitHub Releases](https://github.com/freezeLUO/dsh-health-manager/releases)**. For real-environment verification records, see **[docs/verification.md](docs/verification.md)**.

## Documentation

- [Configuration reference](docs/configuration.md)
- [Verification records (automated self-checks + real-environment end-to-end testing)](docs/verification.md)
- [Long-term health memory design and research](docs/plans/long-term-health-memory.md)
- [Deep analysis design and visual mockup](docs/plans/deep-analysis-agent.md) · [HTML mockup](docs/plans/deep-analysis-mockup.html)
- [Changelog](CHANGELOG.md)
- [Contributing guide](CONTRIBUTING.md) · [Security policy](SECURITY.md) · [Code of Conduct](CODE_OF_CONDUCT.md)
- [Issue tracker](https://github.com/freezeLUO/dsh-health-manager/issues) · [Discussions](https://github.com/freezeLUO/dsh-health-manager/discussions)

## FAQ

**Will my data be uploaded to the cloud?**  
Health records and attachments are stored only in the local `dataDir` by default. When you upload a report, record voice, or trigger advice/inference, the plugin sends the content needed for that operation or relevant memory fragments to the model and voice services you have configured in DSH; these services may be cloud-hosted depending on your DSH settings. The plugin itself does not require an additional API key.

**What models do report recognition and deep analysis need?**  
Report recognition requires a multimodal model; deep analysis requires a model that supports tool calling. It uses the current default model unless you specify one separately via `deepAnalysis.provider/model`. If a model is unavailable or does not support images or tool calling, the UI or tool shows the reason.

**Why is deep analysis unavailable or producing no result?**  
Common causes: the current profile does not provide the DSH `agents` service, `deepAnalysis.enabled` is turned off, the selected model does not support tool calling, the model does not submit a valid result within its output budget, or the step, tool-call, or time limit is reached. The UI keeps the specific reason, so you can check the configuration and retry or switch models; for the known CUA beta boundary, see [Read-only and safety boundaries](#read-only-and-safety-boundaries).

**Can it replace a doctor? Can I adjust my medication based on the results?**  
No. This plugin is only a health management aid; all advice and risk hypotheses may be incomplete or wrong and cannot be used as a basis for diagnosis or medication. Consult a doctor, and for emergencies call 120 or go to the emergency department immediately.

## Disclaimer

This plugin is a health management aid and is not a medical device. All risk alerts, health advice, and deep analysis conclusions are for health management reference only and **cannot replace a doctor's diagnosis, prescription, or emergency care**. Model-generated content may be incomplete, inaccurate, or outdated; local emergency rules also cannot rule out disease. Do not adjust medication, stop medication, or delay seeking care on this basis. For emergencies such as chest pain, difficulty breathing, altered consciousness, or severe allergic reactions, call 120 in mainland China or your local emergency services immediately, or go to the nearest emergency department.

## License

[MIT](LICENSE) © 2026 yanjie098
