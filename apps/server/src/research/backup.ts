import { DatabaseSync, backup } from "node:sqlite";
import {
  chmod,
  copyFile,
  mkdir,
  readdir,
  readFile,
  stat,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { createHash } from "node:crypto";
import lockfile from "proper-lockfile";
import {acquireWriter} from './writer-lock.ts';
import { MIGRATIONS } from "../db/migrations.ts";
export async function installationLease(
  dbPath: string,
): Promise<() => Promise<void>> {
  await mkdir(dirname(dbPath), { recursive: true });
  const releaseProcess=await acquireWriter(dbPath+'.service');
  try{const releaseLegacy=await lockfile.lock(dbPath + ".service", {
    realpath: false,
    stale: 15000,
    update: 5000,
    retries: {retries:16,minTimeout:1000,maxTimeout:1000},
  });return async()=>{try{await releaseLegacy();}finally{await releaseProcess();}};
  }catch(error){await releaseProcess();throw error;}
}
async function sqliteFiles(root: string): Promise<string[]> {
  if (!existsSync(root)) return [];
  const files: string[] = [];
  for (const item of await readdir(root, { withFileTypes: true })) {
    if (item.isSymbolicLink())
      throw new Error("备份目录中有符号链接，未跨目录读取。");
    const path = join(root, item.name);
    if (item.isDirectory() && !item.name.endsWith(".lock"))
      files.push(...(await sqliteFiles(path)));
    else if (item.isFile() && item.name.endsWith(".sqlite")) files.push(path);
  }
  return files.sort();
}
interface Manifest {
  version: 1;
  createdAt: string;
  sourceDb: string;
  schemaVersion: number;
  files: { path: string; sha256: string }[];
  externalFiles: string;
}
const checksum = async (path: string) =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
/** Caller holds the installation lease: all app/Durable writers are stopped together. */
export async function backupInstallation(
  dbPath: string,
  destination: string,
): Promise<Manifest> {
  const dest = resolve(destination);
  if (existsSync(dest)) throw new Error("备份目标已存在，未覆盖。");
  await mkdir(dest, { recursive: true, mode: 0o700 });
  const sources = [
    dbPath,
    ...(await sqliteFiles(dbPath + ".research-runtime")),
  ];
  const manifest: Manifest = {
    version: 1,
    createdAt: new Date().toISOString(),
    sourceDb: resolve(dbPath),
    schemaVersion: 0,
    files: [],
    externalFiles:
      "上传文件和模型文件保持在原配置位置，本包不包含这些外部目录；迁移不修改它们。",
  };
  for (const source of sources) {
    const output =
      source === dbPath
        ? "business.sqlite"
        : join(
            "research-runtime",
            relative(dbPath + ".research-runtime", source),
          );
    const target = join(dest, output);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(source, { readOnly: true });
    try {
      if (
        source === dbPath &&
        db
          .prepare("SELECT 1 FROM sqlite_master WHERE name='schema_migrations'")
          .get()
      )
        manifest.schemaVersion = Number(
          (
            db
              .prepare(
                "SELECT COALESCE(MAX(version),0) AS v FROM schema_migrations",
              )
              .get() as { v: number }
          ).v,
        );
      await backup(db, target);
    } finally {
      db.close();
    }
    await chmod(target, 0o600);
    manifest.files.push({ path: output, sha256: await checksum(target) });
  }
  await writeFile(
    join(dest, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
    { mode: 0o600 },
  );
  return manifest;
}
export async function backupBeforeMigration(
  dbPath: string,
): Promise<string | null> {
  if (!existsSync(dbPath)) return null;
  const db = new DatabaseSync(dbPath, { readOnly: true });
  let version = 0;
  try {
    if (
      db
        .prepare("SELECT 1 FROM sqlite_master WHERE name='schema_migrations'")
        .get()
    )
      version = Number(
        (
          db
            .prepare(
              "SELECT COALESCE(MAX(version),0) AS v FROM schema_migrations",
            )
            .get() as { v: number }
        ).v,
      );
  } finally {
    db.close();
  }
  if (version >= Math.max(...MIGRATIONS.map((m) => m.version))) return null;
  const destination = join(
    dirname(dbPath),
    "backups",
    "pre-pi-" +
      new Date().toISOString().replaceAll(":", "-") +
      "-" +
      process.pid,
  );
  await backupInstallation(dbPath, destination);
  return destination;
}
/** Restore into a new directory only. Repoint DB_PATH after inspection; never overwrite a running installation. */
export async function restoreInstallation(
  bundle: string,
  destination: string,
): Promise<string> {
  const manifest = JSON.parse(
    await readFile(join(bundle, "manifest.json"), "utf8"),
  ) as Manifest;
  if (
    manifest.version !== 1 ||
    !Array.isArray(manifest.files) ||
    !manifest.files.some((f) => f.path === "business.sqlite")
  )
    throw new Error("备份清单无效。");
  const dest = resolve(destination);
  if (existsSync(dest)) throw new Error("恢复目标已存在，未覆盖任何数据。");
  for (const file of manifest.files) {
    if (
      typeof file.path !== "string" ||
      file.path.split(/[\\/]/).includes("..") ||
      resolve(bundle, file.path) !== join(resolve(bundle), file.path)
    )
      throw new Error("备份清单路径无效。");
    if ((await checksum(join(bundle, file.path))) !== file.sha256)
      throw new Error("备份校验和不一致，未恢复。");
  }
  await mkdir(dest, { recursive: true, mode: 0o700 });
  for (const file of manifest.files) {
    const target =
      file.path.startsWith("research-runtime/") ||
      file.path.startsWith("research-runtime\\")
        ? join(
            dest,
            "business.sqlite.research-runtime",
            file.path.slice("research-runtime".length + 1),
          )
        : join(dest, file.path);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await copyFile(join(bundle, file.path), target);
    await chmod(target, 0o600);
  }
  return join(dest, "business.sqlite");
}
