/** Local self-test for advice generation limits and direct-LLM retry (`node test/llm-retry-check.mjs`). */
import { HealthAdvisor } from '../host/llm.js'

const failures = []
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  ok  ${name}`)
  else { failures.push(name); console.log(`FAIL  ${name}${detail ? `  — ${detail}` : ''}`) }
}

function makeAdvisor(stream) {
  const calls = []
  const advisor = new HealthAdvisor({
    getLlm: () => ({
      resolveModelInfo: async () => ({ inputModalities: ['text', 'image'] }),
      stream: (options) => {
        calls.push(options)
        return stream(calls.length, options)
      },
    }),
    getDefaultModel: () => ({ currentSelection: () => ({ provider: 'stub', model: 'stub-model' }) }),
    getAttachments: () => undefined,
    timeoutMs: () => 5000,
    modelOverride: () => ({}),
  })
  return { advisor, calls }
}

function failureStream(code, message) {
  return (async function* () {
    yield { type: 'finish', reason: { kind: 'error', failure: { code, message } } }
  })()
}

function successStream(text) {
  return (async function* () {
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })()
}

function truncatedStream(text) {
  return (async function* () {
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'finish', reason: { kind: 'max-tokens' } }
  })()
}

async function testCompleteRetries() {
  console.log('complete retries direct LLM calls')
  const { advisor, calls } = makeAdvisor((call) => (call === 1 ? failureStream('RATE_LIMIT', '模型繁忙') : successStream('重试成功')))
  const text = await advisor.complete({ system: 's', user: 'u', maxTokens: 100 })
  check('RATE_LIMIT is retried and the result returned', text === '重试成功' && calls.length === 2)

  const timeoutAdvisor = makeAdvisor((call) => (call === 1 ? failureStream('TIMEOUT', 'timed out') : successStream('超时后成功')))
  const timeoutText = await timeoutAdvisor.advisor.complete({ system: 's', user: 'u' })
  check('TIMEOUT is retried once', timeoutText === '超时后成功' && timeoutAdvisor.calls.length === 2)

  const serverAdvisor = makeAdvisor(() => failureStream('SERVER', 'server down'))
  let serverError
  try {
    await serverAdvisor.advisor.complete({ system: 's', user: 'u' })
  } catch (error) {
    serverError = error
  }
  check('persistent SERVER failures stop after three attempts', serverAdvisor.calls.length === 3 && serverError?.message === 'server down' && serverError?.code === 'SERVER', `${serverAdvisor.calls.length} / ${serverError?.message} / ${serverError?.code}`)

  const authAdvisor = makeAdvisor(() => failureStream('AUTH', 'bad key'))
  let authError
  try {
    await authAdvisor.advisor.complete({ system: 's', user: 'u' })
  } catch (error) {
    authError = error
  }
  check('non-retryable AUTH fails immediately without extra attempts', authAdvisor.calls.length === 1 && authError?.message === 'bad key' && authError?.code === 'AUTH')

  const truncatedAdvisor = makeAdvisor(() => truncatedStream('{"summary":"写到一半'))
  let truncatedError
  try {
    await truncatedAdvisor.advisor.complete({ system: 's', user: 'u', maxTokens: 100 })
  } catch (error) {
    truncatedError = error
  }
  check('max-tokens completion reports truncation instead of invalid JSON', truncatedAdvisor.calls.length === 1 && truncatedError?.code === 'OUTPUT_TRUNCATED' && /长度上限/.test(truncatedError?.message || ''), `${truncatedAdvisor.calls.length} / ${truncatedError?.message} / ${truncatedError?.code}`)
}

async function testAdviceTokenBudget() {
  console.log('generateAdvice token budget')
  const { advisor } = makeAdvisor(() => successStream('{}'))
  let captured
  advisor.complete = async (options) => {
    captured = options
    return JSON.stringify({ summary: '总体良好', overallRiskLevel: 'low', systems: [], risks: [], diet: [], fitness: [], monitoring: [], trend: [] })
  }
  const person = { id: 'p_1', name: '测试成员', sex: 'male', birthDate: '1985-06-01', heightCm: 175 }
  const record = {
    id: 'r_1',
    kind: 'checkup',
    date: '2026-11-24',
    indicators: [{ key: 'weight_kg', name: '体重', value: 70, unit: 'kg', status: 'normal' }],
  }
  const advice = await advisor.generateAdvice({ person, record, records: [record] })
  check('advice generation asks for a larger output budget', captured?.maxTokens === 12000, String(captured?.maxTokens))
  check('advice generation still returns normalized advice', advice?.summary === '总体良好' && advice?.recordId === 'r_1')
}

await testCompleteRetries()
await testAdviceTokenBudget()

if (failures.length > 0) {
  console.error(`\n${failures.length} FAILED:\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
console.log('ALL PASS')
