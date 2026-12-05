import { resolve } from "node:path";
import {
  installationLease,
  backupInstallation,
  restoreInstallation,
} from "../apps/server/src/research/backup.ts";
const [command, source, destination] = process.argv.slice(2);
if (!["backup", "restore"].includes(command) || !source || !destination)
  throw new Error(
    "用法：node --import tsx scripts/research-backup.mjs backup <数据库> <新备份目录>，或 restore <备份目录> <新的恢复目录>",
  );
if (command === "backup") {
  const release = await installationLease(resolve(source));
  try {
    const result = await backupInstallation(
      resolve(source),
      resolve(destination),
    );
    console.log(
      `已联合备份 ${result.files.length} 个 SQLite 数据库至 ${resolve(destination)}。`,
    );
  } finally {
    await release();
  }
} else
  console.log(
    "恢复完成，检查后设置 DB_PATH：" +
      (await restoreInstallation(resolve(source), resolve(destination))),
  );
