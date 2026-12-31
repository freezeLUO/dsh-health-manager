/**
 * Self-test for the v2 hidden-clue inference engine. No network/model is used:
 * the advisor is a deterministic queue that returns staged JSON responses.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HealthStore, localTimestamp } from '../host/store.js'
import { HealthMemory } from '../host/memory.js'
import { HealthInference, PROMPT_VERSION } from '../host/inference.js'

const failures = []
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  ok  ${name}`)
  else {
    failures.push(name)
    console.log(`FAIL  ${name}${detail ? `  — ${detail}` : ''}`)
  }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const TODAY = '2026-12-31'

function makeAdvisor() {
  const state = { calls: [], fail: false, response: null, responses: [], onCall: null }
  return {
    state,
    async resolveModel() { return { provider: 'stub', model: 'stub' } },
    async complete(payload) {
      state.calls.push(payload)
      if (typeof state.onCall === 'function') await state.onCall(payload, state.calls.length)
      if (state.fail) throw new Error('模型超时')
      const next = state.responses.length > 0 ? state.responses.shift() : state.response
      if (typeof next === 'function') return await next(payload)
      return next ?? JSON.stringify({ candidates: [], results: [] })
    },
  }
}

async function waitUntil(fn, timeoutMs = 4000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await fn()) return true
    await sleep(20)
  }
  return false
}

async function testEngine() {
  console.log('hidden-clue inference engine v2')
  const root = await mkdtemp(join(tmpdir(), 'dsh-health-clue-inference-'))
  try {
    const store = new HealthStore(root)
    await store.init()
    const alice = await store.createPerson({ name: '推断甲', sex: 'male', birthDate: '1990-03-02', heightCm: 175 })
    const bob = await store.createPerson({ name: '推断乙', sex: 'female', birthDate: '1992-06-01', heightCm: 162 })
    const memory = new HealthMemory({ store })
    const dates = ['2026-03-01', '2026-04-05', '2026-05-10', '2026-06-14', '2026-07-20', '2026-08-22', '2026-09-28']
    const back = []
    for (let index = 0; index < dates.length; index += 1) {
      back.push(await memory.addEvent(alice.id, {
        date: dates[index],
        text: index % 2 === 0
          ? '下腰背痛又犯了，早上僵硬，活动一会会好一些。'
          : '下腰背痛，夜间痛，起床活动后减轻。',
      }))
    }
    const { record } = await store.addRecord(alice.id, {
      kind: 'checkup',
      date: '2026-09-30',
      summary: '检验报告',
      indicators: [{ name: '超敏C反应蛋白(hs-CRP)', key: 'hs_crp', value: 18, unit: 'mg/L', status: 'high' }],
      notes: 'CRP 偏高',
    })
    const chest = await memory.addEvent(alice.id, { date: TODAY, text: '今天下午胸痛，出冷汗，喘不上气。' })
    const bobOne = await memory.addEvent(bob.id, { date: '2026-12-20', text: '牙痛两天，牙龈有点肿。' })
    const bobTwo = await memory.addEvent(bob.id, { date: '2026-12-22', text: '还是牙痛，牙龈肿了。' })

    const stage1Alice = JSON.stringify({
      summary: '发现炎性腰背痛线索',
      questions: ['是否查过 HLA-B27？', '晨僵通常持续多久？'],
      candidates: [
        {
          key: 'axial-spondyloarthritis',
          title: '反复腰背痛，晨起重、活动后缓解',
          condition: '脊柱关节炎（含强直性脊柱炎）',
          priority: 'routine',
          confidence: 'moderate',
          reason: '8 个月内 7 次腰背痛，伴晨僵、夜间痛和活动后减轻，CRP 偏高。',
          evidence: [
            { id: back[0].id, quote: '下腰背痛又犯了' },
            { id: record.id, quote: 'CRP 偏高' },
            { id: 'm_fabricated_000', quote: '编造的证据' },
          ],
          missingInfo: ['HLA-B27', '骶髂关节影像'],
          action: { type: 'doctor', department: '风湿免疫科', text: '带记录和报告到风湿免疫科评估', timeframe: '1–3 个月内' },
          redFlags: ['新出现下肢无力或大小便障碍：立即急诊'],
        },
        {
          key: 'other:fake',
          title: '只有伪造证据的候选',
          condition: '某方向',
          priority: 'routine',
          confidence: 'low',
          reason: '应被丢弃',
          evidence: [{ id: 'm_does_not_exist', quote: '不存在' }],
        },
        {
          key: 'other:diag',
          title: '确诊糖尿病',
          condition: '糖尿病',
          priority: 'routine',
          confidence: 'low',
          reason: '不允许的诊断措辞',
          evidence: [{ id: back[0].id, quote: '下腰背痛又犯了' }],
        },
      ],
    })
    const stage2Alice = JSON.stringify({
      results: [{
        key: 'axial-spondyloarthritis',
        verdict: 'active',
        title: '反复腰背痛，晨起重、活动后缓解',
        condition: '脊柱关节炎（含强直性脊柱炎）',
        priority: 'routine',
        confidence: 'moderate',
        reason: '近 8 个月 7 次腰背痛，伴晨僵、活动后减轻和 CRP 偏高。',
        action: { type: 'doctor', department: '风湿免疫科', text: '带记录和报告到风湿免疫科评估', timeframe: '1–3 个月内' },
        supporting: [
          { id: back[0].id, quote: '下腰背痛又犯了' },
          { id: back[2].id, quote: '早上僵硬' },
          { id: record.id, quote: 'CRP 偏高' },
        ],
        contradicting: [{ id: chest.id, quote: '胸痛' }],
        missingInfo: ['HLA-B27', '骶髂关节影像'],
        redFlags: ['新出现下肢无力或大小便障碍：立即急诊'],
      }],
    })

    const advisor = makeAdvisor()
    const config = () => ({ memory: { hypothesisDebounceMs: 25, maxAutoHypotheses: 3 } })
    const inference = new HealthInference({ store, memory, advisor, config })

    const initial = await inference.getState(alice.id)
    check('initial state is idle with no clues', initial.analysis.status === 'idle' && initial.clues.length === 0)
    check('initial state already exposes deterministic alerts', initial.alerts.some((alert) => alert.ruleId === 'chest-pain' && alert.severity === 'emergency'))
    check('other member has no alerts from Alice', (await inference.getState(bob.id)).alerts.every((alert) => alert.ruleId !== 'chest-pain'))
    check('state exposes v2 fields and legacy fields', Array.isArray(initial.hypotheses) && Array.isArray(initial.clues) && initial.decisions !== null && typeof initial.decisions === 'object' && Array.isArray(initial.archive) && typeof initial.watchingCount === 'number')

    advisor.state.responses.push(stage1Alice, stage2Alice)
    const pendingState = await inference.schedule(alice.id)
    check('schedule exposes pending immediately', pendingState.analysis.status === 'pending')
    const done = await waitUntil(async () => (await inference.getState(alice.id)).analysis.status === 'done')
    check('background schedule finishes as done', done)
    const first = await inference.getState(alice.id)
    check('generation + verification call the model twice', advisor.state.calls.length === 2)
    check('generation call uses the hypotheses session id', advisor.state.calls[0].sessionId === `health-manager:${alice.id}:hypotheses`)
    check('verification call uses its own session id', advisor.state.calls[1].sessionId === `health-manager:${alice.id}:hypotheses-verify`)
    check('generation reserves room for reasoning plus JSON', advisor.state.calls[0].maxTokens === 12000, String(advisor.state.calls[0].maxTokens))
    check('verification reserves a separate JSON budget', advisor.state.calls[1].maxTokens === 9000, String(advisor.state.calls[1].maxTokens))
    check('prompt carries facts, alert and evidence ids', advisor.state.calls[0].user.includes('腰背痛') && advisor.state.calls[0].user.includes(back[0].id) && advisor.state.calls[0].user.includes(record.id) && advisor.state.calls[0].user.includes('胸痛'))
    check('prompt is de-identified', !advisor.state.calls[0].user.includes(alice.name) && advisor.state.calls[0].user.includes('匿名成员'))
    check('prompt includes safety and catalog instructions', advisor.state.calls[0].system.includes('不是医生') && advisor.state.calls[0].system.includes('不得编造') && advisor.state.calls[0].user.includes('目录触发的候选方向') && advisor.state.calls[0].user.includes('axial-spondyloarthritis'))
    check('verification prompt asks for an adversarial review', advisor.state.calls[1].system.includes('反方审查') && advisor.state.calls[1].user.includes('候选 axial-spondyloarthritis'))
    check('only one valid clue remains', first.clues.length === 1 && first.hypotheses.length === 1)
    const clue = first.clues[0]
    check('clue has stable key, observed title, condition and priority', clue.key === 'axial-spondyloarthritis' && clue.title === '反复腰背痛，晨起重、活动后缓解' && clue.condition === '脊柱关节炎（含强直性脊柱炎）' && clue.priority === 'routine' && clue.urgency === 'see-doctor')
    check('fabricated-only and diagnostic candidates are dropped', !first.clues.some((item) => item.key === 'other:fake' || item.key === 'other:diag'))
    check('invalid evidence ids are dropped from supporting', clue.supporting.every((item) => item.id !== 'm_fabricated_000' && item.id !== 'm_does_not_exist'))
    check('valid evidence is resolved with date/label/kind/quote', clue.supporting.length === 3 && clue.supporting.every((item) => typeof item.id === 'string' && item.date && item.label && ['memory', 'record'].includes(item.kind) && item.quote) && clue.supporting.some((item) => item.id === record.id && item.kind === 'record' && item.quote === 'CRP 偏高') && clue.supporting.some((item) => item.id === back[2].id && item.quote === '早上僵硬'))
    check('contradicting evidence is kept separately', clue.contradicting.length === 1 && clue.contradicting[0].id === chest.id)
    check('clue exposes compact action and red flags', clue.action.department === '风湿免疫科' && clue.action.timeframe === '1–3 个月内' && clue.redFlags.length === 1 && clue.cannotMiss.length === 0 && Array.isArray(clue.nextSteps))
    check('legacy label and evidence fields are derived', typeof clue.label === 'string' && clue.label.includes('强直性脊柱炎') && clue.evidence.length === 4 && clue.supportingEventIds.length === 3)
    check('summary, questions and model are recorded', first.summary.includes('炎性腰背痛') && first.questions.length === 2 && first.analysis.model === 'stub/stub')

    const helpful = await inference.feedback(alice.id, clue.id, 'helpful')
    const updated = helpful.clues.find((item) => item.id === clue.id)
    check('helpful marks the clue supported and acknowledged', updated.status === 'supported' && updated.feedback === 'helpful' && updated.acknowledged === true)
    const persistedV2 = JSON.parse(await readFile(join(memory.memoryDir(alice.id), 'hypotheses.json'), 'utf8'))
    check('hypotheses.json is persisted as v2 with clues/watching/decisions/archive', persistedV2.version === 2 && Array.isArray(persistedV2.clues) && Array.isArray(persistedV2.watching) && persistedV2.decisions && typeof persistedV2.decisions === 'object' && Array.isArray(persistedV2.archive) && persistedV2.promptVersion === PROMPT_VERSION)
    check('helpful feedback persists on the stored clue', persistedV2.clues.some((item) => item.id === clue.id && item.status === 'supported' && item.feedback === 'helpful'))
    let invalidFeedback = false
    try { await inference.feedback(alice.id, clue.id, 'unknown-value') } catch { invalidFeedback = true }
    check('unknown feedback is rejected', invalidFeedback)
    let missingFeedback = false
    try { await inference.feedback(alice.id, 'h_missing', 'helpful') } catch { missingFeedback = true }
    check('feedback for an unknown clue is rejected', missingFeedback)

    await inference.schedule(alice.id)
    await sleep(90)
    check('unchanged evidence does not call the model again', advisor.state.calls.length === 2)

    await memory.addEvent(alice.id, { date: TODAY, text: '医生说上次血常规提示血红蛋白偏低，建议复查铁蛋白。' })
    advisor.state.responses.push(stage1Alice, stage2Alice)
    const pendingAfterNew = await inference.schedule(alice.id)
    check('new event schedules a new analysis', pendingAfterNew.analysis.status === 'pending' || pendingAfterNew.analysis.status === 'running')
    const doneAgain = await waitUntil(async () => (await inference.getState(alice.id)).analysis.status === 'done', 4000)
    const afterSecond = await inference.getState(alice.id)
    check('second background run finishes with two more calls', doneAgain && advisor.state.calls.length === 4)
    check('feedback survives re-analysis and keeps the same clue id', afterSecond.clues.length === 1 && afterSecond.clues[0].id === clue.id && afterSecond.clues[0].status === 'supported' && afterSecond.clues[0].feedback === 'helpful')
    check('second prompt includes the new doctor note', advisor.state.calls[2].user.includes('血红蛋白偏低'))

    const dismissed = await inference.feedback(alice.id, clue.id, 'not-relevant', { reason: '我觉得不是这个方向' })
    check('dismissal removes the clue from the active list', dismissed.clues.length === 0 && dismissed.hypotheses.length === 0)
    check('dismissal is stored as a durable keyed decision', dismissed.decisions['axial-spondyloarthritis']?.value === 'dismissed' && dismissed.decisions['axial-spondyloarthritis']?.reason === '我觉得不是这个方向' && dismissed.decisions['axial-spondyloarthritis']?.clueId === clue.id)
    check('dismissed clue is archived with its reason', dismissed.archive.some((item) => item.key === 'axial-spondyloarthritis' && item.archiveReason === 'dismissed'))

    // Model tries a synonym for the dismissed direction: must be filtered by key.
    advisor.state.responses.push(JSON.stringify({
      summary: '模型再次提出同一方向',
      candidates: [{
        key: 'ankylosing-spondylitis',
        title: '中轴型脊柱关节炎可能',
        condition: '强直性脊柱炎',
        priority: 'routine',
        confidence: 'moderate',
        reason: '换一种说法再提一次。',
        evidence: [{ id: back[0].id, quote: '下腰背痛又犯了' }, { id: back[2].id, quote: '早上僵硬' }],
      }],
    }))
    const beforeSynonymCalls = advisor.state.calls.length
    const afterSynonym = await inference.refresh(alice.id, { force: true })
    check('a reworded synonym still resolves to the dismissed key', afterSynonym.clues.length === 0 && afterSynonym.decisions['axial-spondyloarthritis']?.value === 'dismissed')
    check('dismissed candidates never reach verification', advisor.state.calls.length === beforeSynonymCalls + 1)

    const ruled = await inference.feedback(alice.id, 'axial-spondyloarthritis', 'ruled-out', { reason: '2026-11 风湿免疫科检查正常' })
    check('a keyed decision can be changed to ruled-out', ruled.decisions['axial-spondyloarthritis']?.value === 'ruled-out' && ruled.decisions['axial-spondyloarthritis']?.reason === '2026-11 风湿免疫科检查正常')
    const stillGone = await inference.feedback(alice.id, 'axial-spondyloarthritis', 'not-relevant')
    check('a ruled-out clue stays hidden when decision is changed', stillGone.clues.length === 0)
    const restored = await inference.feedback(alice.id, 'axial-spondyloarthritis', 'restore')
    check('restore removes the decision and brings the archived clue back', restored.clues.length === 1 && restored.clues[0].key === 'axial-spondyloarthritis' && restored.clues[0].id === clue.id && restored.decisions['axial-spondyloarthritis'] === undefined)
    check('restored clue resets acknowledgement feedback', !restored.clues[0].feedback && !restored.clues[0].acknowledged && restored.clues[0].status === 'new')

    advisor.state.fail = true
    const beforeFailCalls = advisor.state.calls.length
    const failed = await inference.refresh(alice.id, { force: true })
    check('model failure becomes analysis error', failed.analysis.status === 'error' && /健康线索评估暂时失败/.test(failed.analysis.error || '') && advisor.state.calls.length === beforeFailCalls + 1)
    check('model failure keeps previous clues and alert', failed.clues.length === 1 && failed.clues[0].id === clue.id && failed.alerts.some((alert) => alert.ruleId === 'chest-pain'))
    advisor.state.fail = false

    advisor.state.response = 'not a json object'
    const invalidModel = await inference.refresh(alice.id, { force: true })
    check('invalid model JSON becomes analysis error and keeps clues', invalidModel.analysis.status === 'error' && invalidModel.clues.length === 1 && invalidModel.clues[0].id === clue.id)
    advisor.state.response = JSON.stringify({ candidates: [] })
    const recovered = await inference.refresh(alice.id, { force: true })
    check('an empty model answer does not clear existing active clues', recovered.analysis.status === 'done' && recovered.clues.length === 1 && recovered.clues[0].key === 'axial-spondyloarthritis')
    advisor.state.response = null

    // Cross-member isolation: Bob's prompt must not include Alice's evidence.
    const bobStage1 = JSON.stringify({
      candidates: [{
        key: 'other:dental',
        title: '反复牙痛',
        condition: '牙源性问题',
        priority: 'routine',
        confidence: 'low',
        reason: '多次牙痛，牙龈肿胀。',
        evidence: [{ id: bobOne.id, quote: '牙痛两天' }, { id: bobTwo.id, quote: '还是牙痛' }],
        action: { type: 'doctor', department: '口腔科', text: '口腔科检查', timeframe: '近期' },
      }],
    })
    const bobStage2 = JSON.stringify({
      results: [{
        key: 'other:dental',
        verdict: 'active',
        title: '反复牙痛',
        condition: '牙源性问题',
        priority: 'routine',
        confidence: 'low',
        reason: '两次记录牙痛伴牙龈肿胀。',
        action: { type: 'doctor', department: '口腔科', text: '口腔科检查', timeframe: '近期' },
        supporting: [{ id: bobOne.id, quote: '牙痛两天' }, { id: bobTwo.id, quote: '还是牙痛' }],
        contradicting: [],
      }],
    })
    advisor.state.responses.push(bobStage1, bobStage2)
    const bobCallsBefore = advisor.state.calls.length
    await inference.refresh(bob.id, { force: true })
    const bobState = await inference.getState(bob.id)
    const bobCall = advisor.state.calls[bobCallsBefore]
    check('Bob prompt contains only Bob evidence', bobCall.user.includes(bobOne.id) && bobCall.user.includes(bobTwo.id) && !bobCall.user.includes(back[0].id) && !bobCall.user.includes(record.id) && !bobCall.user.includes(alice.name))
    check('Bob clue only cites Bob evidence', bobState.clues.length === 1 && bobState.clues.every((item) => item.supporting.every((ev) => ev.id === bobOne.id || ev.id === bobTwo.id)))
    check('Alice clues are unaffected by Bob', (await inference.getState(alice.id)).clues.every((item) => item.supporting.every((ev) => ev.id !== bobOne.id && ev.id !== bobTwo.id)))

    // Dispose cancels a pending timer.
    await memory.addEvent(alice.id, { date: TODAY, text: '今天又胸痛，出冷汗。' })
    const staleTimer = await inference.schedule(alice.id)
    check('scheduled pending is visible before dispose', staleTimer.analysis.status === 'pending' || staleTimer.analysis.status === 'running')
    const callsBeforeDispose = advisor.state.calls.length
    inference.dispose()
    await sleep(90)
    check('dispose cancels a pending timer', advisor.state.calls.length === callsBeforeDispose)

    // A fresh instance must turn a stale persisted pending state into an error.
    await writeFile(join(memory.memoryDir(alice.id), 'hypotheses.json'), JSON.stringify({
      version: 2, personId: alice.id, updatedAt: localTimestamp(), evidenceHash: '', promptVersion: PROMPT_VERSION,
      analysis: { status: 'pending', updatedAt: localTimestamp(), startedAt: null, error: null, model: null },
      summary: '', questions: [], clues: [], watching: [], decisions: {}, archive: [],
    }), 'utf8')
    const fresh = new HealthInference({ store, memory, advisor: makeAdvisor(), config })
    const stale = await fresh.getState(alice.id)
    check('stale pending state from a previous process becomes an error', stale.analysis.status === 'error' && /中断/.test(stale.analysis.error || ''))
    fresh.dispose()

    // Inference can be disabled without disabling deterministic alerts.
    const disabledAdvisor = makeAdvisor()
    const disabled = new HealthInference({ store, memory, advisor: disabledAdvisor, config: () => ({ memory: { inference: false } }) })
    const disabledState = await disabled.schedule(alice.id)
    check('disabled inference does not call the model', disabledAdvisor.state.calls.length === 0 && disabledState.analysis.status === 'idle')
    check('disabled inference still exposes alerts', disabledState.alerts.some((alert) => alert.ruleId === 'chest-pain'))
    disabled.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

try {
  await testEngine()
} catch (error) {
  failures.push('unexpected error')
  console.error(error)
}
console.log(failures.length === 0 ? 'ALL PASS' : `FAILURES: ${failures.join(', ')}`)
process.exitCode = failures.length === 0 ? 0 : 1
