/**
 * Host half of the health-manager bundle.
 *
 * Owns the per-person data folders under `dataDir`, the `/health-manager/api`
 * route used by the panel, and the agent tools. Report recognition and advice
 * generation go through the live Harness `llm` service and the profile's
 * default model; nothing here needs an API key or a build step.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { HealthStore } from './host/store.js'
import { HealthAdvisor } from './host/llm.js'
import { HealthMemory } from './host/memory.js'
import { HealthInference } from './host/inference.js'
import { HealthDeepAnalysis } from './host/deep-analysis.js'
import { HealthMeals } from './host/meals.js'
import { createApiHandler } from './host/api.js'
import { registerHealthTools } from './host/tools.js'
import { registerHealthMemoryTools } from './host/memory-tools.js'

/** Plugin name shown by the Loader. */
export const name = 'health-manager'

/**
 * Activate the plugin. Optional Host services are read through `ctx.get`, so a
 * profile without the web server or model service keeps the rest usable.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {object} [config] the row config from cordis.patch.yml
 */
export function apply(ctx, config) {
  const settings = config !== null && typeof config === 'object' ? config : {}
  const configuredDir = typeof settings.dataDir === 'string' ? settings.dataDir.trim() : ''
  const dataDir = configuredDir.length > 0 ? configuredDir : join(homedir(), '.dsh', 'health-manager')
  const store = new HealthStore(dataDir)
  const advisor = new HealthAdvisor({
    getLlm: () => ctx.get('llm'),
    getDefaultModel: () => ctx.get('agentDefaultModel'),
    getAttachments: () => ctx.get('attachments'),
    timeoutMs: () => (Number(settings.requestTimeoutMs) > 0 ? Number(settings.requestTimeoutMs) : 180_000),
    modelOverride: () => ({
      provider: typeof settings.provider === 'string' ? settings.provider : '',
      model: typeof settings.model === 'string' ? settings.model : '',
    }),
  })
  const memory = new HealthMemory({ store })
  const inference = new HealthInference({ store, memory, advisor, config: () => settings })
  const meals = new HealthMeals({ store, advisor, config: () => settings })
  // Deep analysis (Agent mode) is user-triggered only: no record/memory hook
  // starts it, and it keeps its own storage under each person's folder.
  const deepAnalysis = new HealthDeepAnalysis({
    store,
    memory,
    inference,
    advisor,
    config: () => settings,
    getAgents: () => ctx.get('agents'),
  })
  // The data root is created lazily; opening the panel or adding a member also
  // creates it, so a failure here is not fatal for tool-only use.
  void store.init().catch(() => {})

  // `ctx.get()` only returns a service whose provider fiber is already ACTIVE.
  // On a cold start the HTTP server is still listening (and the tool registry
  // may still be loading), so reading them synchronously here can yield
  // `undefined` and skip registration for the rest of the process lifetime.
  // `ctx.inject()` creates a child fiber that runs once the service is ready
  // and is recreated if the service is replaced.
  ctx.inject(['webServer'], (webCtx) => {
    const handler = createApiHandler({
      store,
      advisor,
      config: () => settings,
      memory,
      inference,
      deepAnalysis,
      meals,
      getSpeech: () => ctx.get('speechController'),
      getAttachments: () => ctx.get('attachments'),
    })
    webCtx.effect(
      () => webCtx.webServer.register({ kind: 'prefix', path: '/health-manager/api', handler }),
      'health-manager: api route',
    )
  })

  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(() => {
      const disposeBase = registerHealthTools(toolCtx, toolCtx.tools, store, advisor)
      const disposeMemory = registerHealthMemoryTools(toolCtx, toolCtx.tools, memory, inference)
      return () => {
        disposeMemory()
        disposeBase()
      }
    }, 'health-manager: tools')
  })
  ctx.effect(() => () => {
    inference.dispose?.()
    return deepAnalysis.dispose?.()
  }, 'health-manager: inference')
}
