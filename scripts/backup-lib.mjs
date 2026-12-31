/**
 * Whole-dataDir backup and restore helpers.
 *
 * A backup snapshot has the shape:
 *   <snapshot>/
 *     manifest.json   (source path, file count, byte size, plugin version)
 *     data/           (copy of the health-manager dataDir)
 */
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'

export const DEFAULT_DATA_DIR = join(homedir(), '.dsh', 'health-manager')
export const DEFAULT_BACKUP_ROOT = join(homedir(), '.dsh', 'health-manager-backups')

function two(value) {
  return String(value).padStart(2, '0')
}

export function timestampSlug(date = new Date()) {
  return [
    `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}`,
    `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`,
    String(date.getMilliseconds()).padStart(3, '0'),
  ].join('-')
}

function sanitizeLabel(label) {
  const cleaned = String(label ?? 'backup').trim().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return cleaned || 'backup'
}

function normalizeDirectory(value, label) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label}不能为空`)
  const resolved = resolve(value.trim())
  if (resolved === parse(resolved).root) throw new Error(`${label}不能是文件系统根目录：${resolved}`)
  return resolved
}

function isSameOrInside(parent, child) {
  const rel = relative(resolve(parent), resolve(child))
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

async function summarizeTree(directory) {
  let files = 0
  let bytes = 0
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name)
    if (entry.isDirectory()) {
      const nested = await summarizeTree(full)
      files += nested.files
      bytes += nested.bytes
    } else if (entry.isFile()) {
      files += 1
      bytes += (await stat(full)).size
    }
  }
  return { files, bytes }
}

async function pluginVersion() {
  try {
    const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version : undefined
  } catch {
    return undefined
  }
}

/**
 * Copy the whole dataDir into a timestamped snapshot under backupRoot.
 * Temporary files (*.tmp / .hm-*) are excluded.
 */
export async function backupDataDir({
  dataDir = DEFAULT_DATA_DIR,
  backupRoot = DEFAULT_BACKUP_ROOT,
  label = 'backup',
  now = new Date(),
} = {}) {
  const sourceDir = normalizeDirectory(dataDir, '数据目录')
  const targetRoot = normalizeDirectory(backupRoot, '备份目录')
  if (isSameOrInside(sourceDir, targetRoot)) throw new Error('备份目录不能位于数据目录内')
  const sourceInfo = await stat(sourceDir).catch(() => undefined)
  if (!sourceInfo || !sourceInfo.isDirectory()) throw new Error(`数据目录不存在或不是目录：${sourceDir}`)

  await mkdir(targetRoot, { recursive: true })
  const baseName = `${timestampSlug(now)}-${sanitizeLabel(label)}`
  let snapshotDir = join(targetRoot, baseName)
  for (let suffix = 2; existsSync(snapshotDir); suffix += 1) snapshotDir = join(targetRoot, `${baseName}-${suffix}`)
  const stagingDir = join(targetRoot, `.staging-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)

  try {
    await mkdir(stagingDir, { recursive: true })
    const stagingData = join(stagingDir, 'data')
    await cp(sourceDir, stagingData, {
      recursive: true,
      errorOnExist: true,
      force: false,
      filter: (source) => {
        if (resolve(source) === sourceDir) return true
        const name = basename(source)
        return !name.endsWith('.tmp') && !name.startsWith('.hm-')
      },
    })
    const totals = await summarizeTree(stagingData)
    const version = await pluginVersion()
    const manifest = {
      format: 'health-manager-backup',
      formatVersion: 1,
      createdAt: now.toISOString(),
      sourceDataDir: sourceDir,
      label: sanitizeLabel(label),
      files: totals.files,
      bytes: totals.bytes,
      ...(version ? { pluginVersion: version } : {}),
    }
    await writeFile(join(stagingDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
    await rename(stagingDir, snapshotDir)
    return { snapshotDir, backupRoot: targetRoot, dataDir: sourceDir, manifest }
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}

/** Validate that a directory is a complete snapshot created by backupDataDir. */
export async function validateBackup(snapshotDir) {
  const resolved = normalizeDirectory(snapshotDir, '快照目录')
  const snapshotInfo = await stat(resolved).catch(() => undefined)
  if (!snapshotInfo || !snapshotInfo.isDirectory()) throw new Error(`快照目录不存在或不是目录：${resolved}`)

  const manifestPath = join(resolved, 'manifest.json')
  let manifest
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  } catch {
    throw new Error(`备份清单缺失或无法解析：${manifestPath}`)
  }
  if (!manifest || manifest.format !== 'health-manager-backup' || manifest.formatVersion !== 1) {
    throw new Error(`不支持的备份清单格式：${manifestPath}`)
  }
  if (!Number.isInteger(manifest.files) || manifest.files < 0 || !Number.isInteger(manifest.bytes) || manifest.bytes < 0) {
    throw new Error(`备份清单缺少有效的文件校验信息：${manifestPath}`)
  }

  const dataDir = join(resolved, 'data')
  const dataInfo = await stat(dataDir).catch(() => undefined)
  if (!dataInfo || !dataInfo.isDirectory()) throw new Error(`备份快照缺少 data 目录：${resolved}`)
  const totals = await summarizeTree(dataDir)
  if (manifest.files !== totals.files) {
    throw new Error(`备份文件数量校验失败：清单 ${manifest.files} 个，实际 ${totals.files} 个`)
  }
  if (manifest.bytes !== totals.bytes) {
    throw new Error(`备份文件大小校验失败：清单 ${manifest.bytes} 字节，实际 ${totals.bytes} 字节`)
  }
  return { snapshotDir: resolved, dataDir, manifest }
}

/**
 * Restore a snapshot over dataDir. Existing data is auto-backed up under
 * backupRoot with the label "pre-restore" before anything is replaced.
 */
export async function restoreDataDir({
  snapshotDir,
  dataDir = DEFAULT_DATA_DIR,
  backupRoot = DEFAULT_BACKUP_ROOT,
  now = new Date(),
  autoBackup = true,
} = {}) {
  const validated = await validateBackup(snapshotDir)
  const targetDir = normalizeDirectory(dataDir, '数据目录')
  const targetRoot = normalizeDirectory(backupRoot, '备份目录')

  if (isSameOrInside(validated.snapshotDir, targetDir)) throw new Error('恢复目标不能位于快照目录内')
  if (isSameOrInside(targetDir, validated.snapshotDir)) throw new Error('快照目录不能位于恢复目标内，否则恢复时会删除快照')
  if (autoBackup && isSameOrInside(targetDir, targetRoot)) throw new Error('备份目录不能位于数据目录内')

  const existingInfo = await stat(targetDir).catch(() => undefined)
  if (existingInfo && !existingInfo.isDirectory()) throw new Error(`恢复目标已存在且不是目录：${targetDir}`)

  let preRestoreBackup = null
  if (existingInfo) {
    const entries = await readdir(targetDir)
    if (entries.length > 0 && autoBackup) {
      const created = await backupDataDir({ dataDir: targetDir, backupRoot: targetRoot, label: 'pre-restore', now })
      preRestoreBackup = created.snapshotDir
    }
  }

  const parentDir = dirname(targetDir)
  await mkdir(parentDir, { recursive: true })
  const unique = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const stagingDir = join(parentDir, `.${basename(targetDir)}.restore-${unique}`)
  const oldDir = join(parentDir, `.${basename(targetDir)}.old-${unique}`)
  try {
    await cp(validated.dataDir, stagingDir, { recursive: true, errorOnExist: true, force: false })
    if (existingInfo) {
      await rename(targetDir, oldDir)
      try {
        await rename(stagingDir, targetDir)
      } catch (error) {
        await rename(oldDir, targetDir).catch(() => {})
        throw error
      }
      await rm(oldDir, { recursive: true, force: true }).catch(() => {})
    } else {
      await rename(stagingDir, targetDir)
    }
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => {})
    throw error
  }

  return {
    dataDir: targetDir,
    snapshotDir: validated.snapshotDir,
    manifest: validated.manifest,
    preRestoreBackup,
  }
}

export function pickDataDir(options = {}) {
  return options.dataDir ?? (process.env.HEALTH_MANAGER_DATA_DIR?.trim() || DEFAULT_DATA_DIR)
}

export function pickBackupRoot(options = {}) {
  return options.backupRoot ?? (process.env.HEALTH_MANAGER_BACKUP_DIR?.trim() || DEFAULT_BACKUP_ROOT)
}

/** Small argument parser for the backup/restore CLIs. */
export function parseCliArgs(argv) {
  const options = { positional: [] }
  const flagsWithValue = new Map([
    ['--data-dir', 'dataDir'],
    ['--out', 'backupRoot'],
    ['--backup-root', 'backupRoot'],
    ['--label', 'label'],
  ])
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--yes' || arg === '-y') {
      options.yes = true
    } else if (flagsWithValue.has(arg)) {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} 需要一个值`)
      options[flagsWithValue.get(arg)] = value
      index += 1
    } else if (arg.startsWith('--') && arg.includes('=')) {
      const separator = arg.indexOf('=')
      const key = arg.slice(0, separator)
      const value = arg.slice(separator + 1)
      if (!flagsWithValue.has(key)) throw new Error(`未知参数：${key}`)
      if (value === '') throw new Error(`${key} 需要一个值`)
      options[flagsWithValue.get(key)] = value
    } else if (arg.startsWith('-')) {
      throw new Error(`未知参数：${arg}`)
    } else {
      options.positional.push(arg)
    }
  }
  return options
}
