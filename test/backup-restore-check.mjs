/**
 * Backup / restore checks for whole dataDir snapshots.
 */
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  backupDataDir,
  parseCliArgs,
  restoreDataDir,
  timestampSlug,
  validateBackup,
} from '../scripts/backup-lib.mjs'

const failures = []
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  ok  ${name}`)
  else {
    failures.push(name)
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

async function expectReject(name, action, pattern) {
  try {
    await action()
    check(name, false, '预期抛错但没有抛错')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    check(name, pattern.test(message), message)
  }
}

const root = await mkdtemp(join(tmpdir(), 'hm-backup-check-'))
const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const dataDir = join(root, 'data')
const backupRoot = join(root, 'backups')
const originalHealth = '{"id":"p_demo","name":"测试成员","records":[]}\n'
const eventsText = '{"id":"m_1","text":"测试记忆"}\n'
const mealsText = '{"records":[{"id":"meal_1","name":"测试餐"}]}\n'
const reportBytes = Buffer.from([0, 1, 2, 3, 255, 128])
const photoBytes = Buffer.from('fake-jpeg-photo-bytes')

try {
  console.log('备份快照创建与校验')
  await mkdir(join(dataDir, 'p_demo', 'reports'), { recursive: true })
  await mkdir(join(dataDir, 'p_demo', 'memory'), { recursive: true })
  await mkdir(join(dataDir, 'p_demo', 'meals', 'photos'), { recursive: true })
  await writeFile(join(dataDir, 'p_demo', 'health.json'), originalHealth, 'utf8')
  await writeFile(join(dataDir, 'p_demo', 'reports', 'report.pdf'), reportBytes)
  await writeFile(join(dataDir, 'p_demo', 'memory', 'events.jsonl'), eventsText, 'utf8')
  await writeFile(join(dataDir, 'p_demo', 'meals', 'meals.json'), mealsText, 'utf8')
  await writeFile(join(dataDir, 'p_demo', 'meals', 'photos', 'photo.jpg'), photoBytes)
  await writeFile(join(dataDir, 'health.json.tmp'), 'temp', 'utf8')
  await writeFile(join(dataDir, '.hm-lock'), 'temp', 'utf8')
  await writeFile(join(dataDir, 'p_demo', 'ignore.tmp'), 'temp', 'utf8')

  const now = new Date(2026, 11, 31, 10, 20, 30, 45)
  const created = await backupDataDir({ dataDir, backupRoot, label: 'manual', now })
  const expectedName = `${timestampSlug(now)}-manual`
  check('备份生成时间戳目录', created.snapshotDir.endsWith(expectedName) && existsSync(created.snapshotDir), created.snapshotDir)
  check('清单标记为 health-manager-backup v1', created.manifest.format === 'health-manager-backup' && created.manifest.formatVersion === 1)
  check('清单记录源数据目录', created.manifest.sourceDataDir === dataDir, created.manifest.sourceDataDir)
  check('清单标签正确', created.manifest.label === 'manual', created.manifest.label)
  check('清单统计文件数量（排除临时文件）', created.manifest.files === 5, String(created.manifest.files))
  check('清单统计字节数', created.manifest.bytes === Buffer.byteLength(originalHealth) + Buffer.byteLength(eventsText) + Buffer.byteLength(mealsText) + reportBytes.length + photoBytes.length, String(created.manifest.bytes))
  check('备份内包含报告、记忆、饮食与照片',
    existsSync(join(created.snapshotDir, 'data', 'p_demo', 'reports', 'report.pdf'))
    && existsSync(join(created.snapshotDir, 'data', 'p_demo', 'memory', 'events.jsonl'))
    && existsSync(join(created.snapshotDir, 'data', 'p_demo', 'meals', 'meals.json'))
    && existsSync(join(created.snapshotDir, 'data', 'p_demo', 'meals', 'photos', 'photo.jpg')))
  check('备份排除了 *.tmp 与 .hm-* 临时文件',
    !existsSync(join(created.snapshotDir, 'data', 'health.json.tmp'))
    && !existsSync(join(created.snapshotDir, 'data', '.hm-lock'))
    && !existsSync(join(created.snapshotDir, 'data', 'p_demo', 'ignore.tmp')))
  const validated = await validateBackup(created.snapshotDir)
  check('validateBackup 通过有效快照', validated.manifest.files === 5 && validated.manifest.bytes === created.manifest.bytes)
  const manifestOnDisk = JSON.parse(await readFile(join(created.snapshotDir, 'manifest.json'), 'utf8'))
  check('manifest.json 已落盘', manifestOnDisk.createdAt === now.toISOString())

  console.log('恢复与恢复前自动备份')
  await writeFile(join(dataDir, 'p_demo', 'health.json'), '{"id":"p_demo","name":"已修改"}\n', 'utf8')
  await writeFile(join(dataDir, 'p_demo', 'meals', 'meals.json'), '{"records":[]}\n', 'utf8')
  await writeFile(join(dataDir, 'p_demo', 'new.txt'), 'new', 'utf8')
  const restoreNow = new Date(2026, 11, 31, 11, 0, 0, 0)
  const restored = await restoreDataDir({ snapshotDir: created.snapshotDir, dataDir, backupRoot, now: restoreNow })
  check('恢复返回目标数据目录', restored.dataDir === dataDir, restored.dataDir)
  check('恢复前自动创建 pre-restore 备份', typeof restored.preRestoreBackup === 'string' && existsSync(restored.preRestoreBackup), String(restored.preRestoreBackup))
  check('pre-restore 备份包含恢复前的修改',
    JSON.parse(await readFile(join(restored.preRestoreBackup, 'data', 'p_demo', 'health.json'), 'utf8')).name === '已修改'
    && existsSync(join(restored.preRestoreBackup, 'data', 'p_demo', 'new.txt')))
  check('恢复后 health.json 回到快照内容', await readFile(join(dataDir, 'p_demo', 'health.json'), 'utf8') === originalHealth)
  check('恢复后报告与照片字节一致',
    (await readFile(join(dataDir, 'p_demo', 'reports', 'report.pdf'))).equals(reportBytes)
    && (await readFile(join(dataDir, 'p_demo', 'meals', 'photos', 'photo.jpg'))).equals(photoBytes))
  check('恢复会移除快照中不存在的文件', !existsSync(join(dataDir, 'p_demo', 'new.txt')) && !existsSync(join(dataDir, 'health.json.tmp')))
  const leftovers = (await readdir(root)).filter((name) => name.startsWith('.data.restore-') || name.startsWith('.data.old-'))
  check('恢复后无残留临时目录', leftovers.length === 0, leftovers.join(', '))

  console.log('恢复边界与错误处理')
  await expectReject('备份目录位于数据目录内时拒绝', () => backupDataDir({ dataDir, backupRoot: join(dataDir, 'backups') }), /备份目录不能位于数据目录内/)
  await expectReject('数据目录不存在时拒绝备份', () => backupDataDir({ dataDir: join(root, 'missing'), backupRoot }), /数据目录不存在或不是目录/)
  const fakeSnapshot = join(root, 'fake-snapshot')
  await mkdir(join(fakeSnapshot, 'data'), { recursive: true })
  await writeFile(join(fakeSnapshot, 'data', 'health.json'), '{}\n', 'utf8')
  const beforeFailedRestore = await readFile(join(dataDir, 'p_demo', 'health.json'), 'utf8')
  await expectReject('缺少清单的快照被拒绝', () => restoreDataDir({ snapshotDir: fakeSnapshot, dataDir, backupRoot }), /备份清单缺失或无法解析/)
  check('无效快照不会改动当前数据', await readFile(join(dataDir, 'p_demo', 'health.json'), 'utf8') === beforeFailedRestore)
  const tampered = join(root, 'tampered')
  await cp(created.snapshotDir, tampered, { recursive: true })
  await writeFile(join(tampered, 'data', 'extra.txt'), 'extra', 'utf8')
  await expectReject('文件数量与清单不一致时拒绝', () => validateBackup(tampered), /备份文件数量校验失败/)
  await expectReject('恢复目标不能位于快照内', () => restoreDataDir({ snapshotDir: created.snapshotDir, dataDir: join(created.snapshotDir, 'data', 'nested'), backupRoot }), /恢复目标不能位于快照目录内/)
  const freshTarget = join(root, 'fresh-data')
  const freshRestore = await restoreDataDir({ snapshotDir: created.snapshotDir, dataDir: freshTarget, backupRoot: join(root, 'backups-fresh') })
  check('恢复到新目录时不产生 pre-restore 备份', freshRestore.preRestoreBackup === null && existsSync(join(freshTarget, 'p_demo', 'health.json')))

  console.log('CLI 与参数解析')
  const cliOptions = parseCliArgs(['--data-dir', 'D:\\hdata', '--out=E:\\backups', '--label', 'manual', '--yes', 'snap'])
  check('parseCliArgs 支持空格与等号赋值', cliOptions.dataDir === 'D:\\hdata' && cliOptions.backupRoot === 'E:\\backups' && cliOptions.label === 'manual' && cliOptions.yes === true && cliOptions.positional[0] === 'snap')
  await expectReject('parseCliArgs 拒绝未知参数', async () => parseCliArgs(['--unknown']), /未知参数/)
  const cliBackupRoot = join(root, 'cli-backups')
  const backupRun = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'backup.mjs'), '--data-dir', dataDir, '--out', cliBackupRoot, '--label', 'cli'], { cwd: repoRoot, encoding: 'utf8' })
  check('备份 CLI 退出码为 0 并提示完成', backupRun.status === 0 && backupRun.stdout.includes('备份完成'), `${backupRun.stdout}${backupRun.stderr}`)
  const cliEntries = (await readdir(cliBackupRoot, { withFileTypes: true })).filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
  const cliSnapshot = join(cliBackupRoot, cliEntries[0]?.name ?? 'missing')
  const restoreRun = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'restore.mjs'), cliSnapshot, '--data-dir', dataDir, '--out', cliBackupRoot, '--yes'], { cwd: repoRoot, encoding: 'utf8' })
  check('恢复 CLI --yes 退出码为 0 并提示完成', restoreRun.status === 0 && restoreRun.stdout.includes('恢复完成'), `${restoreRun.stdout}${restoreRun.stderr}`)
  const helpRun = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'restore.mjs'), '--help'], { cwd: repoRoot, encoding: 'utf8' })
  check('恢复 CLI --help 可用', helpRun.status === 0 && helpRun.stdout.includes('用法'))
} catch (error) {
  console.error(error)
  failures.push('unexpected error')
} finally {
  await rm(root, { recursive: true, force: true }).catch(() => {})
}

if (failures.length > 0) {
  console.log(`\nFAILED (${failures.length}): ${failures.join('; ')}`)
  process.exitCode = 1
} else {
  console.log('\nALL PASS')
}
