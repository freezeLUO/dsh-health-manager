/**
 * Cold-start activation self-check (`node test/activation-check.mjs`).
 *
 * On a fresh Harness start the HTTP server is still listening (and the tool
 * registry may still be loading) when this plugin's `apply` runs. `ctx.get()`
 * returns a service only while its provider fiber is ACTIVE, so the plugin must
 * subscribe through `ctx.inject()` instead of reading the service once at
 * apply time. This test models that exact lifecycle: both services are absent
 * during `apply`, then become active afterwards.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

const failures = []
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  ok  ${name}`)
  else { failures.push(name); console.log(`FAIL  ${name}${detail ? `  — ${detail}` : ''}`) }
}

const serviceNames = ['webServer', 'tools', 'llm', 'agentDefaultModel', 'attachments', 'speechController', 'agents']

function createColdStartContext() {
  const active = new Map()
  const getCalls = []
  const injections = []
  const rootEffects = []

  function disposeEffects(effects) {
    for (const effect of effects.reverse()) {
      try { effect.cleanup?.() } catch (error) { failures.push(`cleanup ${effect.label}: ${error}`) }
    }
    effects.length = 0
  }

  function makeContext(effects) {
    const context = {
      get(name) {
        getCalls.push(name)
        return active.get(name)
      },
      effect(execute, label = 'anonymous') {
        const cleanup = execute()
        effects.push({ label, cleanup })
        return () => { cleanup?.() }
      },
      inject(deps, callback) {
        const childEffects = []
        const entry = {
          deps: [...deps],
          callback,
          child: makeContext(childEffects),
          childEffects,
          started: false,
          disposed: false,
        }
        injections.push(entry)
        for (const name of deps) {
          Object.defineProperty(entry.child, name, {
            configurable: true,
            get: () => active.get(name),
          })
        }
        const dispose = () => {
          if (entry.disposed) return
          entry.disposed = true
          disposeEffects(childEffects)
        }
        // Cordis owns the child fiber from the parent fiber's effects.
        effects.push({ label: `ctx.inject(${deps.join(', ')})`, cleanup: dispose })
        return dispose
      },
    }
    return context
  }

  const root = makeContext(rootEffects)

  /** Publish a service: in Cordis every pending dependent fiber starts now. */
  function activate(name, service) {
    active.set(name, service)
    for (const entry of injections) {
      if (entry.started || entry.disposed) continue
      if (!entry.deps.every((dep) => active.has(dep))) continue
      entry.started = true
      entry.callback(entry.child)
    }
  }

  return { root, activate, getCalls, injections, rootEffects, disposeEffects }
}

async function run() {
  console.log('cold start: services become active after apply')
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-health-activation-'))
  try {
    const harness = createColdStartContext()

    // `apply` runs while webServer and tools are not ACTIVE yet.
    apply(harness.root, { dataDir })

    check(
      'registers optional webServer and tools through ctx.inject instead of reading them once',
      harness.injections.some((entry) => entry.deps.length === 1 && entry.deps[0] === 'webServer')
        && harness.injections.some((entry) => entry.deps.length === 1 && entry.deps[0] === 'tools'),
      JSON.stringify(harness.injections.map((entry) => entry.deps)),
    )
    check(
      'does not read webServer or tools directly during apply',
      !harness.getCalls.includes('webServer') && !harness.getCalls.includes('tools'),
      JSON.stringify(harness.getCalls),
    )

    await new Promise((resolve) => setTimeout(resolve, 20))

    // The real server starts listening later; its provider fiber turns ACTIVE.
    const routes = []
    harness.activate('webServer', {
      register(route) {
        routes.push(route)
        return () => { routes.splice(routes.indexOf(route), 1) }
      },
    })
    const route = routes.find((item) => item.path === '/health-manager/api')
    check(
      'registers the prefix API route when webServer becomes active',
      routes.length === 1 && route?.kind === 'prefix' && typeof route?.handler === 'function',
      JSON.stringify(routes.map((item) => ({ kind: item.kind, path: item.path }))),
    )

    // Tools may finish loading at a different moment; registering later is fine.
    const names = new Set()
    harness.activate('tools', {
      register(tool) {
        names.add(tool.name)
        return () => { names.delete(tool.name) }
      },
    })
    check(
      'registers all 16 health tools when tools becomes active',
      names.size === 16 && names.has('health_list_people') && names.has('health_memory_capture'),
      `${names.size} tools: ${[...names].join(', ')}`,
    )

    harness.disposeEffects(harness.rootEffects)
    check('disposing the plugin removes its API route and tools', routes.length === 0 && names.size === 0, `${routes.length} routes / ${names.size} tools`)
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }

  if (failures.length > 0) {
    console.log(`\nFAILED (${failures.length}): ${failures.join('; ')}`)
    process.exit(1)
  }
  console.log('\nACTIVATION CHECK PASSED')
}

await run()
