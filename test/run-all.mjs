#!/usr/bin/env node
/**
 * Run every self-check in a stable order.
 *
 * Usage:
 *   node test/run-all.mjs             # run all checks
 *   node test/run-all.mjs deep         # only checks whose file name matches
 *   node test/run-all.mjs selftest ui  # multiple case-insensitive substrings
 *
 * No real model, network, or browser is needed.
 */
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const CHECKS = [
  'activation-check.mjs',
  'selftest.mjs',
  'render-check.mjs',
  'memory-selftest.mjs',
  'inference-check.mjs',
  'clue-inference-check.mjs',
  'clue-lifecycle-check.mjs',
  'pdf-render-check.mjs',
  'extract-batch-check.mjs',
  'llm-retry-check.mjs',
  'deep-analysis-check.mjs',
  'deep-core-check.mjs',
  'deep-tools-check.mjs',
  'deep-ui-check.mjs',
  'insights-followup-check.mjs',
  'meals-check.mjs',
  'regression-check.mjs',
  'backup-restore-check.mjs',
  'integration-check.mjs',
]

const filters = process.argv.slice(2).map((arg) => arg.toLowerCase())
const selected = filters.length === 0
  ? CHECKS
  : CHECKS.filter((name) => filters.some((filter) => name.toLowerCase().includes(filter)))

if (selected.length === 0) {
  console.error(`No checks match: ${process.argv.slice(2).join(' ')}`)
  process.exit(1)
}

const failed = []
const startedAt = Date.now()
for (const [index, name] of selected.entries()) {
  const label = `[${index + 1}/${selected.length}] ${name}`
  console.log(`\n=== ${label} ===`)
  const result = spawnSync(process.execPath, ['--no-warnings', join(here, name)], {
    cwd: join(here, '..'),
    stdio: 'inherit',
  })
  if (result.error) console.error(result.error.message)
  if (result.status !== 0) failed.push({ name, status: result.status ?? 1 })
}

const seconds = ((Date.now() - startedAt) / 1000).toFixed(1)
if (failed.length > 0) {
  console.error(`\nFAILED (${failed.length}/${selected.length}) in ${seconds}s:`)
  for (const item of failed) console.error(`  - ${item.name} (exit ${item.status})`)
  process.exit(1)
}
console.log(`\nALL ${selected.length} CHECKS PASSED in ${seconds}s`)
