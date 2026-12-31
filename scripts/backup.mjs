#!/usr/bin/env node
import {
  backupDataDir,
  parseCliArgs,
  pickBackupRoot,
  pickDataDir,
} from './backup-lib.mjs'

const HELP = `备份健康管理数据目录

用法：
  pnpm backup [-- --data-dir <目录>] [--out <备份目录>] [--label <标签>]

选项：
  --data-dir <目录>   要备份的数据目录（默认 %USERPROFILE%\\.dsh\\health-manager，可用 HEALTH_MANAGER_DATA_DIR 覆盖）
  --out <备份目录>    快照写入的目录（默认 %USERPROFILE%\\.dsh\\health-manager-backups，可用 HEALTH_MANAGER_BACKUP_DIR 覆盖）
  --label <标签>      快照名称后缀，默认 backup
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
  const result = await backupDataDir({
    dataDir: pickDataDir(options),
    backupRoot: pickBackupRoot(options),
    label: options.label,
  })
  console.log(`备份完成：${result.snapshotDir}`)
  console.log(`数据来源：${result.manifest.sourceDataDir}`)
  console.log(`文件数量：${result.manifest.files} 个，共 ${result.manifest.bytes} 字节`)
  console.log(`恢复命令：pnpm restore -- "${result.snapshotDir}" --data-dir "${result.manifest.sourceDataDir}"`)
}

try {
  await main()
} catch (error) {
  console.error(`备份失败：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
