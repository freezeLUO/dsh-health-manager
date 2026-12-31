/**
 * Test helpers for deep-analysis checks: a small in-process fake DSH Agent
 * runtime (scoped tools / systemPrompt / pre-step waterfall / cancel /
 * dispose), a fake clock, and deterministic health fixtures.
 *
 * No real LLM, no network, no real DSH packages.
 */
import { HealthStore } from '../host/store.js'
import { HealthMemory } from '../host/memory.js'

/** Flush pending microtasks and a macrotask. */
export async function flush(rounds = 6) {
  for (let index = 0; index < rounds; index += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
}

/** Poll a predicate until truthy (or throw after timeout). */
export async function waitFor(predicate, { timeoutMs = 3000, label = 'condition' } = {}) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = await predicate()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`waitFor timed out: ${label}`)
}

/** Small deterministic fake timer environment. */
export function createFakeClock(startMs = Date.now()) {
  let current = startMs
  let nextId = 1
  const timers = new Map()
  return {
    now: () => new Date(current),
    nowMs: () => current,
    setTimeout(fn, ms) {
      const id = nextId
      nextId += 1
      timers.set(id, { fn, at: current + Math.max(0, Number(ms) || 0) })
      return id
    },
    clearTimeout(id) {
      timers.delete(id)
    },
    pending() {
      return timers.size
    },
    async advance(ms) {
      current += Math.max(0, Number(ms) || 0)
      let due = [...timers.entries()].filter(([, timer]) => timer.at <= current).sort((left, right) => left[1].at - right[1].at)
      let guard = 0
      while (due.length > 0 && guard < 100) {
        guard += 1
        for (const [id, timer] of due) {
          if (!timers.has(id)) continue
          timers.delete(id)
          timer.fn()
        }
        await flush(2)
        due = [...timers.entries()].filter(([, timer]) => timer.at <= current).sort((left, right) => left[1].at - right[1].at)
      }
    },
  }
}

/**
 * Create a fake `ctx.agents` service.
 *
 * `behaviorFor(options, index)` returns a script:
 *   { step(stepNo, ctx) -> [{ name, args }] | 'hang' | null|undefined|[],
 *     createError?, setupError?, followupError?, disposeError? }
 * Returning tool calls continues to the next pre-step; returning nothing ends
 * the turn (model produced plain text); returning 'hang' waits for cancel().
 */
export function createFakeAgents(behaviorFor = () => ({})) {
  const created = []
  const agents = {
    created,
    async create(options) {
      const index = created.length
      const script = typeof behaviorFor === 'function' ? (behaviorFor(options, index) ?? {}) : behaviorFor
      const record = {
        index,
        options,
        sessionId: options.sessionId,
        meta: options.meta,
        agentOptions: options.agentOptions,
        tools: new Map(),
        registered: [],
        restrictions: [],
        guards: [],
        sections: [],
        listeners: new Map(),
        messages: [],
        results: [],
        denials: [],
        cancelCauses: [],
        disposed: false,
        messagesBeforeSetup: undefined,
        runnerError: null,
        runnerDone: false,
        agentCtx: null,
        agent: null,
      }
      created.push(record)
      if (script.createError !== undefined && script.createError !== null) throw script.createError
      const pull = (event) => record.listeners.get(event) ?? []
      const agentCtx = {
        tools: {
          register(definition) {
            record.registered.push(definition)
            record.tools.set(definition.name, definition)
            return () => { record.tools.delete(definition.name) }
          },
          restrict(filter) {
            record.restrictions.push(filter)
            return () => {}
          },
          guard(guard) {
            record.guards.push(guard)
            return () => {}
          },
        },
        systemPrompt: {
          section(section) {
            record.sections.push(section)
            return () => {}
          },
        },
        on(event, listener) {
          const list = pull(event)
          list.push(listener)
          record.listeners.set(event, list)
          return () => {
            const current = pull(event)
            const at = current.indexOf(listener)
            if (at >= 0) current.splice(at, 1)
          }
        },
        effect(fn) {
          return typeof fn === 'function' ? fn() : () => {}
        },
      }
      record.agentCtx = agentCtx
      let cancelled = false
      let cancelResolve
      const cancelledPromise = new Promise((resolve) => { cancelResolve = resolve })
      let idleResolve
      const idlePromise = new Promise((resolve) => { idleResolve = resolve })
      let resolveDone
      const donePromise = new Promise((resolve) => { resolveDone = resolve })

      const executeCalls = async (calls, stepNo) => {
        for (const call of Array.isArray(calls) ? calls : []) {
          if (cancelled) break
          const definition = record.tools.get(call.name)
          if (definition === undefined) {
            record.results.push({ step: stepNo, name: call.name, denied: 'tool-not-registered' })
            record.denials.push({ name: call.name, reason: 'tool-not-registered' })
            continue
          }
          let denial
          for (const guard of record.guards) {
            const verdict = guard({ name: call.name, args: call.args, agent: agent })
            if (verdict !== undefined) { denial = verdict; break }
          }
          if (denial !== undefined) {
            record.denials.push({ name: call.name, reason: denial })
            record.results.push({ step: stepNo, name: call.name, denial })
            continue
          }
          try {
            const result = await definition.execute(call.args ?? {}, { name: call.name, signal: new AbortController().signal })
            record.results.push({ step: stepNo, name: call.name, result })
          } catch (error) {
            record.results.push({ step: stepNo, name: call.name, thrown: error instanceof Error ? error.message : String(error) })
          }
        }
      }

      const run = async () => {
        try {
          for (let stepNo = 1; stepNo <= 80; stepNo += 1) {
            if (cancelled) break
            let listenerIndex = 0
            const next = async () => {
              if (listenerIndex < pull('agent/pre-step').length) {
                const listener = pull('agent/pre-step')[listenerIndex]
                listenerIndex += 1
                return await listener(payload, next)
              }
              return { kind: 'enter', messages: payload.messages }
            }
            const payload = {
              agent,
              messages: record.messages.slice(),
              turn: 1,
              step: stepNo,
              signal: new AbortController().signal,
              modelSelection: { provider: options.agentOptions?.provider, model: options.agentOptions?.model },
            }
            const decision = await next()
            if (cancelled) break
            if (decision === null || typeof decision !== 'object' || decision.kind !== 'enter') break
            const planned = typeof script.step === 'function' ? await script.step(stepNo, { record, tools: record.tools, agent, cancelled: () => cancelled }) : []
            if (cancelled) break
            if (planned === 'hang') {
              await cancelledPromise
              break
            }
            if (!Array.isArray(planned) || planned.length === 0) break
            await executeCalls(planned, stepNo)
          }
        } catch (error) {
          record.runnerError = error instanceof Error ? error.message : String(error)
        } finally {
          record.runnerDone = true
          idleResolve()
          resolveDone()
        }
      }

      const agent = {
        id: options.sessionId,
        followup(message) {
          record.messages.push(message)
          if (script.followupError !== undefined && script.followupError !== null) throw script.followupError
          void run()
        },
        whenIdle() {
          return idlePromise
        },
        cancel(cause) {
          record.cancelCauses.push(cause)
          cancelled = true
          cancelResolve(cause)
        },
      }
      record.agent = agent

      if (script.setupError !== undefined && script.setupError !== null) throw script.setupError
      if (typeof options.setup === 'function') await options.setup(agentCtx, agent)

      return {
        agent,
        async dispose() {
          record.disposed = true
          if (script.disposeError !== undefined && script.disposeError !== null) throw script.disposeError
        },
      }
    },
  }
  return agents
}

/** Minimal deterministic inference stub. */
export function createInferenceStub({ hypotheses = [], alerts = [], summary = '', decisions = {} } = {}) {
  const state = {
    analysis: { status: 'done', updatedAt: '2026-12-26T00:00:00', startedAt: '2026-12-25T23:59:50', error: null, model: 'test/model' },
    alerts: alerts.slice(),
    hypotheses: hypotheses.slice(),
    decisions: JSON.parse(JSON.stringify(decisions || {})),
    archive: [],
    summary,
    questions: [],
  }
  return {
    state,
    importCalls: [],
    async getState() { return JSON.parse(JSON.stringify(state)) },
    async schedule() { return state },
    async refresh() { return state },
    async importExternalClues(personId, hypotheses, options = {}) {
      this.importCalls.push({ personId, hypotheses: JSON.parse(JSON.stringify(hypotheses || [])), options: JSON.parse(JSON.stringify(options)) })
      return JSON.parse(JSON.stringify(state))
    },
    dispose() {},
  }
}

/** Stub advisor with a fixed route. */
export function createAdvisorStub({ provider = 'deepseek', model = 'deepseek-v4.1-flash' } = {}) {
  return {
    calls: 0,
    async resolveModel() {
      this.calls += 1
      return { provider, model, imageSupported: false }
    },
  }
}

/**
 * Seed a fresh temporary HealthStore + HealthMemory with one member whose
 * name appears in texts, several records and memory events.
 */
export async function seedDeepFixture() {
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const root = await mkdtemp(join(tmpdir(), 'dsh-deep-test-'))
  const store = new HealthStore(root)
  await store.init()
  const person = await store.createPerson({ name: '王小明', sex: 'male', birthDate: '1985-06-01', heightCm: 175 })
  const memory = new HealthMemory({ store })
  const { record: recordOld } = await store.addRecord(person.id, {
    kind: 'checkup',
    date: '2026-11-01',
    indicators: [
      { name: 'LDL-C', value: 3.8, unit: 'mmol/L', refLow: 0, refHigh: 3.4 },
      { name: '空腹血糖', value: 6.4, unit: 'mmol/L', refLow: 3.9, refHigh: 6.1 },
      { name: '收缩压', value: 145, unit: 'mmHg' },
    ],
    summary: '王小明 血脂偏高，低密度脂蛋白胆固醇升高',
    notes: '王小明 自述偶有胸闷，近期工作压力大',
    rawText: '王小明 体检报告：LDL-C 3.8 mmol/L，参考范围 0–3.4；空腹血糖 6.4 mmol/L；收缩压 145 mmHg。建议复查血脂。',
    source: { type: 'text', fileName: '王小明-2026-11-01.txt' },
  })
  const { record: recordNew } = await store.addRecord(person.id, {
    kind: 'checkup',
    date: '2026-12-20',
    indicators: [
      { name: 'LDL-C', value: 3.1, unit: 'mmol/L', refLow: 0, refHigh: 3.4 },
      { name: '空腹血糖', value: 6.0, unit: 'mmol/L', refLow: 3.9, refHigh: 6.1 },
    ],
    summary: '复查血脂较前下降',
    notes: '近期服药后复查',
    source: { type: 'text' },
  })
  const { record: recordDaily } = await store.addRecord(person.id, {
    kind: 'daily',
    date: '2026-12-21',
    indicators: [{ name: '体重', value: 78.5, unit: 'kg' }],
    notes: '今日体重 78.5 kg',
    source: { type: 'manual' },
  })
  const eventOne = await memory.addEvent(person.id, {
    date: '2026-11-02',
    category: 'symptom',
    title: '夜间胸闷',
    text: '王小明 昨晚夜间胸闷，持续约 10 分钟，休息后缓解。',
  })
  const eventTwo = await memory.addEvent(person.id, {
    date: '2026-12-05',
    category: 'medication',
    title: '开始服用他汀',
    text: '医生开具阿托伐他汀 20mg，每晚一次，王小明 已开始服用。',
  })
  const eventThree = await memory.addEvent(person.id, {
    date: '2026-12-22',
    category: 'lifestyle',
    title: '睡眠不足',
    text: '最近一周入睡较晚，睡眠约 6 小时。',
  })
  return {
    root,
    store,
    memory,
    person,
    recordOld,
    recordNew,
    recordDaily,
    eventOne,
    eventTwo,
    eventThree,
    async cleanup() {
      await rm(root, { recursive: true, force: true })
    },
  }
}

/** Build a valid submission against a seeded snapshot (hesitations optional). */
export function buildValidSubmission(snapshot, { overrides = {} } = {}) {
  const record = snapshot.records.find((entry) => entry.kind === 'checkup' && entry.rawText !== undefined) ?? snapshot.records[0]
  const event = snapshot.events.find((entry) => typeof entry.title === 'string' && entry.title.includes('夜间胸闷')) ?? snapshot.events[0]
  const otherCheckup = snapshot.records.find((entry) => entry.id !== record.id && entry.kind === 'checkup')
  const quote = record.rawText.includes('LDL-C 3.8 mmol/L') ? 'LDL-C 3.8 mmol/L' : String(record.summary ?? '').slice(0, 8)
  const eventQuote = String(event.text ?? '').slice(0, 10)
  const contradicting = otherCheckup !== undefined && String(otherCheckup.summary ?? '').includes('复查血脂较前下降')
    ? [{ eventId: otherCheckup.id, quote: '复查血脂较前下降' }]
    : []
  return {
    summary: '综合近期体检与记忆，血脂偏高与夜间胸闷值得与医生讨论，需进一步核实心血管风险。',
    overallRiskLevel: 'medium',
    hypotheses: [
      {
        label: '血脂异常相关的心血管风险方向',
        urgency: 'see-doctor',
        confidence: 'moderate',
        summary: '既往 LDL-C 3.8 mmol/L 偏高，近期复查 3.1 mmol/L 较前下降，但仍需结合整体风险由医生评估。',
        supporting: [
          { eventId: record.id, quote },
          { eventId: event.id, quote: eventQuote },
        ],
        contradicting,
        missingInfo: ['既往血脂长期趋势与家族史'],
        nextSteps: [{ type: 'doctor', text: '携带两次体检结果到心内科或全科门诊评估心血管风险', timeframe: '1–2 周内' }],
        cannotMiss: ['急性冠脉综合征等急症信号'],
        whenToSeekCare: ['出现持续胸痛、呼吸困难或大汗时立即拨打 120'],
      },
    ],
    advice: {
      summary: '总体风险中等，应优先通过饮食与运动管理血脂，并按医生建议复查。',
      overallRiskLevel: 'medium',
      systems: [
        { system: '脂蛋白结构与脂质转运系统', status: '关注', finding: 'LDL-C 3.8 mmol/L 偏高，近期复查 3.1 mmol/L。', advice: '减少饱和脂肪，增加膳食纤维，规律有氧运动。' },
        { system: '心血管老化系统', status: '正常', finding: '本次未提供血管硬化相关检查。', advice: '保持限盐与规律运动。' },
      ],
      risks: [
        { level: 'medium', system: '脂蛋白结构与脂质转运系统', title: '血脂异常', detail: 'LDL-C 偏高，建议结合整体风险由医生评估是否需要干预。' },
      ],
      diet: [
        { title: '减少饱和脂肪', detail: '少吃肥肉、动物内脏与油炸食品，烹调油每日控制在 25 克左右。' },
        { title: '增加膳食纤维', detail: '每日蔬菜 300–500 克，主食中用燕麦、糙米等全谷物替代三分之一。' },
        { title: '限制含糖饮料', detail: '尽量不喝含糖饮料，以白水或淡茶为主。' },
      ],
      fitness: [
        { title: '规律有氧运动', detail: '每周至少 150 分钟中等强度有氧运动，如快走、骑车，分 5 次进行。' },
        { title: '每周力量训练', detail: '每周 2 次抗阻训练，每次 20–30 分钟，覆盖大肌群。' },
        { title: '减少久坐', detail: '每坐 1 小时起身活动 3–5 分钟。' },
      ],
      monitoring: [
        { title: '复查血脂', detail: '建议 3 个月后复查血脂四项与 ApoB。' },
      ],
      trend: ['复查 LDL-C 由 3.8 降至 3.1 mmol/L，趋势向好，但仍高于参考上限。'],
    },
    adviceCitations: [
      { path: 'risks[0]', eventIds: [record.id] },
      { path: 'systems[0]', eventIds: [record.id] },
      { path: 'trend[0]', eventIds: [snapshot.records.find((entry) => entry.kind === 'checkup' && entry.id !== record.id)?.id ?? record.id] },
    ],
    ...overrides,
  }
}
