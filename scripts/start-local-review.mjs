import { existsSync, statSync } from "node:fs";
import { resolve, dirname, join, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const index = process.argv.indexOf("--db"),
  db = index < 0 ? null : process.argv[index + 1];
if (!db || !isAbsolute(db) || !existsSync(db) || !statSync(db).isFile())
  throw new Error(
    "请通过 --db 指定现有 SQLite 数据库的绝对路径。未创建替代数据库。",
  );
const portArg = process.argv.indexOf("--port"),
  port = portArg < 0 ? "3000" : process.argv[portArg + 1];
if (!/^\d{2,5}$/.test(port ?? "")) throw new Error("端口格式无效。");
const env = {
  ...process.env,
  DB_PATH: resolve(db),
  PORT: port,
  HOST: "127.0.0.1",
  SERVE_WEB: "1",
};
const sourceArg = process.argv.indexOf("--source-root");
if (sourceArg >= 0) {
  const sourceRoot = process.argv[sourceArg + 1];
  if (!sourceRoot || !isAbsolute(sourceRoot) || !existsSync(sourceRoot) || !statSync(sourceRoot).isDirectory())
    throw new Error("--source-root 必须指向已有原件相对路径的绝对基准目录。");
  env.DOCUMENT_SOURCE_ROOT = resolve(sourceRoot);
}
if (!existsSync(join(root, "apps/web/dist/index.html")))
  throw new Error("先运行 npm run build -w @knowpilot/web。");
console.log(
  `将使用现有数据库 ${resolve(db)}，迁移前自动联合备份。网页：http://127.0.0.1:${port}`,
);
const child = spawn(
  process.execPath,
  ["--env-file-if-exists=.env", "--import", "tsx", "apps/server/src/index.ts"],
  { cwd: root, env, stdio: "inherit" },
);
process.on("SIGINT", () => child.kill("SIGINT"));
process.on("SIGTERM", () => child.kill("SIGTERM"));
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
