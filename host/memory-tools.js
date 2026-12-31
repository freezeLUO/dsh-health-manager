/**
 * Agent tools for the long-term health memory and the evolving risk
 * hypotheses. They share the same store and inference engine as the panel.
 */
import { defineTool } from './tools.js'

const CATEGORY_LABELS = {
  symptom: '症状/不适',
  medication: '用药',
  clinician: '医生/就诊',
  test: '检查/指标',
  wearable: '手环/设备',
  lifestyle: '生活/习惯',
  mood: '情绪/睡眠',
  other: '其他',
}

/** Require one non-empty string argument. */
function requireText(args, field, label) {
  const value = typeof args?.[field] === 'string' ? args[field].trim() : ''
  if (value.length === 0) throw new Error(`缺少参数 ${label ?? field}`)
  return value
}

/** Short summary of one memory event for model output. */
function eventSummary(event) {
  return {
    id: event.id,
    date: event.date,
    category: event.category,
    categoryLabel: CATEGORY_LABELS[event.category] || event.category,
    title: event.title,
    text: String(event.text || '').slice(0, 1600),
    tags: event.tags || [],
    measurements: event.measurements || [],
    sources: (event.sources || []).map((source) => ({ kind: source.kind, fileName: source.fileName })),
    ...(event.updatedAt && event.updatedAt !== event.createdAt ? { updatedAt: event.updatedAt } : {}),
    ...(event.score !== undefined ? { relevance: event.relevance ?? event.score } : {}),
  }
}

/** Compact hypotheses state for model output (keeps evidence). */
function compactState(state, limit = 5) {
  const decisions = Object.values(state.decisions && typeof state.decisions === 'object' ? state.decisions : {})
    .slice(0, 20)
    .map((item) => ({
      key: item.key,
      value: item.value,
      title: item.titleSnapshot || '',
      ...(item.reason ? { reason: item.reason } : {}),
      at: item.at || '',
    }))
  return {
    analysis: state.analysis || { status: 'idle' },
    summary: state.summary || '',
    questions: state.questions || [],
    alerts: (state.alerts || []).slice(0, 8).map((alert) => ({
      severity: alert.severity,
      title: alert.title,
      detail: alert.detail,
      action: alert.action,
      evidence: alert.evidence || [],
    })),
    hypotheses: (state.hypotheses || []).slice(0, limit).map((item) => ({
      id: item.id,
      key: item.key,
      label: item.label,
      title: item.title,
      condition: item.condition,
      priority: item.priority,
      urgency: item.urgency,
      confidence: item.confidence,
      status: item.status,
      summary: item.summary,
      supporting: item.supporting || [],
      contradicting: item.contradicting || [],
      missingInfo: item.missingInfo || [],
      nextSteps: item.nextSteps || [],
      cannotMiss: item.cannotMiss || [],
      whenToSeekCare: item.whenToSeekCare || [],
      ...(item.feedback ? { feedback: item.feedback } : {}),
      action: item.action,
      redFlags: item.redFlags || item.whenToSeekCare || [],
    })),
    decisions,
    watchingCount: Number(state.watchingCount) || 0,
  }
}

/**
 * Register memory and hypothesis tools on the Host tool registry.
 * @param {object} _ctx cordis Context (owned by caller's effect)
 * @param {object} tools Host tool registry
 * @param {import('./memory.js').HealthMemory} memory
 * @param {import('./inference.js').HealthInference | undefined} inference
 */
export function registerHealthMemoryTools(_ctx, tools, memory, inference) {
  const definitions = []

  definitions.push(defineTool({
    name: 'health_memory_capture',
    description: '把用户口述或对话中出现的健康信息记入指定成员的长期健康记忆（症状、用药、医生说过的话、检查、生活习惯、情绪等）。保存后会自动触发潜在健康问题的重新评估。',
    parameters: {
      personId: { type: 'string', description: '成员 id；不知道时先用 health_list_people' },
      text: { type: 'string', description: '要记住的原文内容，尽量保留日期、药名/剂量、医生原话和具体数值' },
      date: { type: 'string', description: '发生日期 YYYY-MM-DD，可省略（默认今天）' },
    },
    async execute(args) {
      const personId = requireText(args, 'personId')
      const text = requireText(args, 'text', 'text（要记住的内容）')
      const event = await memory.addEvent(personId, { text, date: args?.date })
      if (inference !== undefined) {
        try { await inference.schedule(personId) } catch {}
      }
      return {
        ok: true,
        event: eventSummary(event),
        message: '已记入长期健康记忆。若内容涉及用药、过敏或医生诊断，请在健康面板「长期记忆」中核对；后台会重新评估可能需要注意的健康方向。',
      }
    },
  }))

  definitions.push(defineTool({
    name: 'health_memory_search',
    description: '检索指定成员的长期健康记忆（支持关键词、分类、日期范围）。返回原文、日期、来源、实体和测量值，可用于回答“之前医生说过什么”“这半年吃过什么药”“有没有提到过某症状”等问题。',
    parameters: {
      personId: { type: 'string', description: '成员 id' },
      query: { type: 'string', description: '关键词，例如“头痛”“二甲双胍”“医生 复查”；留空则按时间最新返回' },
      category: { type: 'string', description: '可选分类：symptom / medication / clinician / test / wearable / lifestyle / mood / other' },
      from: { type: 'string', description: '起始日期 YYYY-MM-DD，可省略' },
      to: { type: 'string', description: '结束日期 YYYY-MM-DD，可省略' },
      limit: { type: 'integer', description: '返回条数，1–50，默认 15' },
    },
    async execute(args) {
      const personId = requireText(args, 'personId')
      const limit = Number.isInteger(args?.limit) ? Math.min(50, Math.max(1, args.limit)) : 15
      const result = await memory.search(personId, {
        query: typeof args?.query === 'string' ? args.query : '',
        category: args?.category,
        from: args?.from,
        to: args?.to,
        limit: Math.max(limit, 50),
      })
      return {
        total: result.total,
        query: result.query,
        events: result.events.slice(0, limit).map(eventSummary),
      }
    },
  }))

  definitions.push(defineTool({
    name: 'health_memory_timeline',
    description: '按时间线查看指定成员最近的长期健康记忆，可按起止日期过滤。适合回顾“最近一个月发生了什么”“医生最近说了什么”。',
    parameters: {
      personId: { type: 'string', description: '成员 id' },
      from: { type: 'string', description: '起始日期 YYYY-MM-DD，可省略' },
      to: { type: 'string', description: '结束日期 YYYY-MM-DD，可省略' },
      limit: { type: 'integer', description: '返回条数，1–50，默认 20' },
    },
    async execute(args) {
      const personId = requireText(args, 'personId')
      const limit = Number.isInteger(args?.limit) ? Math.min(50, Math.max(1, args.limit)) : 20
      const result = await memory.search(personId, { query: '', from: args?.from, to: args?.to, limit })
      return { total: result.total, events: result.events.slice(0, limit).map(eventSummary) }
    },
  }))

  definitions.push(defineTool({
    name: 'health_memory_update',
    description: '修改一条长期健康记忆的文字、日期或分类（用于纠正口述/语音转写中的错误）。',
    parameters: {
      personId: { type: 'string', description: '成员 id' },
      eventId: { type: 'string', description: '记忆条目 id（m_ 开头）' },
      text: { type: 'string', description: '修正后的完整文字，可省略；若提供则替换原文并重算标签/测量值' },
      date: { type: 'string', description: '日期 YYYY-MM-DD，可省略' },
      category: { type: 'string', description: '分类，可省略' },
    },
    async execute(args) {
      const personId = requireText(args, 'personId')
      const eventId = requireText(args, 'eventId')
      const patch = {}
      if (typeof args?.text === 'string') patch.text = args.text
      if (typeof args?.date === 'string') patch.date = args.date
      if (typeof args?.category === 'string') patch.category = args.category
      const event = await memory.updateEvent(personId, eventId, patch)
      if (inference !== undefined) {
        try { await inference.schedule(personId) } catch {}
      }
      return { ok: true, event: eventSummary(event) }
    },
  }))

  definitions.push(defineTool({
    name: 'health_memory_forget',
    description: '删除一条长期健康记忆，并触发重新评估。删除后不再出现在检索与风险推断中；只有用户明确要求时才调用。',
    parameters: {
      personId: { type: 'string', description: '成员 id' },
      eventId: { type: 'string', description: '记忆条目 id（m_ 开头）' },
    },
    async execute(args) {
      const personId = requireText(args, 'personId')
      const eventId = requireText(args, 'eventId')
      const result = await memory.deleteEvent(personId, eventId)
      if (inference !== undefined) {
        try { await inference.schedule(personId) } catch {}
      }
      return { ok: true, deleted: result.deleted, eventId }
    },
  }))

  definitions.push(defineTool({
    name: 'health_hypotheses',
    description: '读取指定成员当前基于长期记忆与健康记录推断出的隐藏健康线索（活跃线索 clues、legacy hypotheses、用户已驳回/已排除/已确认的决定 decisions、紧急提示与证据）。设置为 refresh=true 会立即重新评估（需要数十秒）。这些只是健康管理参考，不是诊断。',
    parameters: {
      personId: { type: 'string', description: '成员 id' },
      refresh: { type: 'boolean', description: '是否立即重新评估，默认 false 读取当前结果' },
    },
    async execute(args) {
      const personId = requireText(args, 'personId')
      if (inference === undefined) throw new Error('当前插件未启用健康推断引擎')
      const state = args?.refresh === true
        ? await inference.refresh(personId, { force: true })
        : await inference.getState(personId)
      return compactState(state)
    },
  }))

  definitions.push(defineTool({
    name: 'health_hypotheses_feedback',
    description: '记录用户或医生对一条健康线索的决定：dismissed/not-relevant（不像我的情况，不再主动提示）、ruled-out（已就医排除，永久静默）、confirmed/doctor-confirmed（医生已确认，移入按医嘱管理）、helpful（认可但继续关注）、restore（撤销决定并恢复该线索）。可按线索 id 或 key 提交，可附 reason。',
    parameters: {
      personId: { type: 'string', description: '成员 id' },
      hypothesisId: { type: 'string', description: '线索 id（h_ 开头）或稳定 key，来自 health_hypotheses' },
      feedback: { type: 'string', enum: ['dismissed', 'not-relevant', 'ruled-out', 'confirmed', 'doctor-confirmed', 'helpful', 'restore'], description: '决定类型' },
      reason: { type: 'string', description: '可选原因/备注，例如“2026-11 风湿科检查正常”' },
    },
    async execute(args) {
      const personId = requireText(args, 'personId')
      const hypothesisId = requireText(args, 'hypothesisId')
      const feedback = requireText(args, 'feedback')
      if (inference === undefined) throw new Error('当前插件未启用健康推断引擎')
      const reason = typeof args?.reason === 'string' ? args.reason : undefined
      const state = await inference.feedback(personId, hypothesisId, feedback, reason !== undefined ? { reason } : {})
      return compactState(state)
    },
  }))

  const disposers = []
  for (const definition of definitions) disposers.push(tools.register(definition))
  return () => {
    for (const dispose of disposers.reverse()) dispose()
  }
}
