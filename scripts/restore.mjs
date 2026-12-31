#!/usr/bin/env node
import { createInterface } from 'node:readline/promises'
import {
  parseCliArgs,
  pickBackupRoot,
  pickDataDir,
  restoreDataDir,
  validateBackup,
} from './backup-lib.mjs'

const HELP = `从备份快照恢复健康管理数据目录

用法：
  pnpm restore -- <快照目录> [--data-dir <目录>] [--yes]

选项：
  --data-dir <目录>   要恢复到的数据目录（默认 %USERPROFILE%\\.dsh\\health-manager，可用 HEALTH_MANAGER_DATA_DIR 覆盖）
  --out <备份目录>    自动备份当前数据时写入的目录（默认 %USERPROFILE%\\.dsh\\health-manager-backups，可用 HEALTH_MANAGER_BACKUP_DIR 覆盖）
  -y, --yes           跳过交互确认（适合脚本/非交互环境）
  -h, --help          显示本帮助
`

async function main() {
  let options
  try {
    options = parseCliArgs(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
    return
  }
  if (options.help) {
    console.log(HELP.trim())
    return
  }
  const snapshotDir = options.positional[0]
  if (!snapshotDir) {
    console.error('缺少快照目录。用法：pnpm restore -- <快照目录> [--data-dir <目录>] [--yes]')
    process.exitCode = 1
    return
  }
  if (options.positional.length > 1) {
    console.error('一次只能恢复一个快照目录。')
    process.exitCode = 1
    return
  }
  const dataDir = pickDataDir(options)
  const backupRoot = pickBackupRoot(options)
  const validated = await validateBackup(snapshotDir)

  if (!options.yes) {
    if (!process.stdin.isTTY) {
      console.error('当前是非交互环境，请追加 --yes 确认恢复。')
      process.exitCode = 1
      return
    }
    const prompt = createInterface({ input: process.stdin, output: process.stdout })
    let answer = ''
    try {
      answer = await prompt.question(`即将用快照（${validated.manifest.files} 个文件）覆盖数据目录：\n  ${dataDir}\n恢复前会自动备份当前数据。输入 yes 继续：`)
    } finally {
      prompt.close()
    }
    if (answer.trim().toLowerCase() !== 'yes') {
      console.log('已取消恢复。')
      return
    }
  }

  const result = await restoreDataDir({ snapshotDir: validated.snapshotDir, dataDir, backupRoot })
  console.log(`恢复完成：${result.dataDir}`)
  if (result.preRestoreBackup) console.log(`恢复前的数据已自动备份到：${result.preRestoreBackup}`)
}

try {
  await main()
} catch (error) {
  console.error(`恢复失败：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
