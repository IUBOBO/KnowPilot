import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, link, mkdir, mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { AppError } from '@knowpilot/shared';
import { findRepoRoot } from '../config.ts';

const run = promisify(execFile);
const defaultRoot = findRepoRoot(dirname(fileURLToPath(import.meta.url)));
const filters = new Map([['.doc', 'MS Word 97'], ['.docx', 'Office Open XML Text'],
  ['.ppt', 'MS PowerPoint 97'], ['.pptx', 'Impress MS PowerPoint 2007 XML']]);
const pending = new Map<string, Promise<string>>();
let queue: Promise<unknown> = Promise.resolve();

export function isOfficeFile(extension: string): boolean {
  return filters.has(extension.toLowerCase());
}

export async function documentPreviewPdf(bytes: Uint8Array, fileName: string, repoRoot: string) {
  const ext = extname(fileName).toLowerCase();
  if (ext === '.pdf') return bytes;
  return new Uint8Array(await readFile(await officePdf(bytes, ext, repoRoot)));
}

// Read the OOXML ZIP directory without inflating its XML or embedded media. Office's normal
// single-disk ZIPs fit these limits; reject encrypted, multi-disk or oversized packages.
function checkOfficePackage(bytes: Uint8Array) {
  const zip = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const invalid = () => new AppError('invalid_argument', 'Office 文件包结构无效、已加密或超出预览容量。');
  const min = Math.max(0, zip.length - 22 - 65535);
  let eocd = zip.length - 22;
  while (eocd >= min && (zip.readUInt32LE(eocd) !== 0x06054b50 ||
    eocd + 22 + zip.readUInt16LE(eocd + 20) !== zip.length)) eocd--;
  if (eocd < min || zip.readUInt32LE(eocd + 4) !== 0) throw invalid();
  const count = zip.readUInt16LE(eocd + 10), directorySize = zip.readUInt32LE(eocd + 12);
  let position = zip.readUInt32LE(eocd + 16), expanded = 0;
  if (count > 16384 || count !== zip.readUInt16LE(eocd + 8) || position + directorySize !== eocd) throw invalid();
  for (let i = 0; i < count; i++) {
    if (position + 46 > eocd || zip.readUInt32LE(position) !== 0x02014b50 ||
        (zip.readUInt16LE(position + 8) & 1) !== 0) throw invalid();
    expanded += zip.readUInt32LE(position + 24);
    if (expanded > 512 * 1024 ** 2) throw invalid();
    position += 46 + zip.readUInt16LE(position + 28) + zip.readUInt16LE(position + 30) + zip.readUInt16LE(position + 32);
    if (position > eocd) throw invalid();
  }
  if (position !== eocd) throw invalid();
}

// The conversion profile is disposable. No trusted locations, macros, OLE or linked resources.
const profileSettings = (proxyPort: number) => `<?xml version="1.0"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
 <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
  <prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>
  <prop oor:name="DisableActiveContent" oor:op="fuse"><value>true</value></prop>
  <prop oor:name="DisableOLEAutomation" oor:op="fuse"><value>true</value></prop>
  <prop oor:name="SecureURL" oor:op="fuse"><value/></prop>
  <prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop>
  <prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop>
 </item>
 <item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="CrashReport" oor:op="fuse"><value>false</value></prop></item>
 <item oor:path="/org.openoffice.Office.Writer/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>0</value></prop></item>
 <item oor:path="/org.openoffice.Inet/Settings">
  <prop oor:name="ooInetProxyType" oor:op="fuse"><value>2</value></prop>
  <prop oor:name="ooInetNoProxy" oor:op="fuse"><value/></prop>
  <prop oor:name="ooInetHTTPProxyName" oor:op="fuse"><value>127.0.0.1</value></prop>
  <prop oor:name="ooInetHTTPProxyPort" oor:op="fuse"><value>${proxyPort}</value></prop>
  <prop oor:name="ooInetHTTPSProxyName" oor:op="fuse"><value>127.0.0.1</value></prop>
  <prop oor:name="ooInetHTTPSProxyPort" oor:op="fuse"><value>${proxyPort}</value></prop>
 </item>
</oor:items>`;

async function convert(bytes: Uint8Array, ext: string, directory: string, output: string): Promise<string> {
  try { await access(output); return output; } catch { /* First render of these bytes. */ }
  const binary = process.env['KNOWPILOT_SOFFICE'] ?? (process.platform === 'win32'
    ? 'E:/tool/apps/knowpilot-libreoffice-26.8.3/program/soffice.com' : 'soffice');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const job = await mkdtemp(join(directory, 'job-'));
  // Override inherited system proxies for this job. Discard all HTTP(S) proxy connections locally.
  const offlineProxy = createServer(socket => socket.destroy());
  try {
    await new Promise<void>((ready, reject) => {
      offlineProxy.once('error', reject);
      offlineProxy.listen(0, '127.0.0.1', ready);
    });
    const endpoint = offlineProxy.address();
    if (!endpoint || typeof endpoint === 'string') throw new Error('Local conversion proxy is unavailable');
    const input = join(job, 'source' + ext), profile = join(job, 'profile');
    await mkdir(join(profile, 'user'), { recursive: true });
    await writeFile(join(profile, 'user', 'registrymodifications.xcu'), profileSettings(endpoint.port));
    await writeFile(input, bytes, { flag: 'wx' });
    const env: NodeJS.ProcessEnv = { TMP: job, TEMP: job, TMPDIR: job, HOME: profile };
    for (const key of ['SystemRoot', 'WINDIR', 'PATH', 'LANG', 'LC_ALL']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    const proc = run(binary, ['-env:UserInstallation=' + pathToFileURL(profile).href,
      '--headless', '--nologo', '--nodefault', '--norestore', '--infilter=' + filters.get(ext), '--convert-to', 'pdf',
      '--outdir', job, input], { env, cwd: job, windowsHide: true, maxBuffer: 128 * 1024 });
    const child = proc.child;
    const timeout = setTimeout(() => {
      if (!child.pid || child.exitCode !== null) return;
      // soffice.com launches soffice.bin on Windows. Stop the entire owned job on timeout.
      if (process.platform === 'win32') {
        const taskkill = join(process.env['SystemRoot'] ?? 'C:/Windows', 'System32/taskkill.exe');
        void run(taskkill, ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true })
          .catch(() => child.kill());
      } else child.kill('SIGKILL');
    }, 90000).unref();
    try { await proc; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new AppError('upstream_unavailable', '本机 Office 预览组件未安装，请联系管理员。');
      throw new AppError('invalid_argument', 'Office 转换未完成，请查看原件是否加密、损坏或过大。');
    } finally { clearTimeout(timeout); }
    const pdf = join(job, 'source.pdf');
    const size = await stat(pdf).then(s => s.size, () => 0);
    if (!size || size > 64 * 1024 ** 2) throw new AppError('invalid_argument', '未能生成可预览的 PDF，请检查原件是否加密、损坏或过大。');
    const handle = await open(pdf, 'r');
    try {
      const signature = Buffer.alloc(5);
      await handle.read(signature, 0, signature.length, 0);
      if (signature.toString() !== '%PDF-') throw new AppError('invalid_argument', '转换未产生可读的 PDF。');
    } finally { await handle.close(); }
    // Workers in separate processes may finish together. Keep the first complete derivative.
    try { await link(pdf, output); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    return output;
  } finally {
    if (offlineProxy.listening) offlineProxy.close();
    await rm(job, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
  }
}

/** The private derivative is accessed only after the caller verifies the original's scope/version. */
export async function officePdf(bytes: Uint8Array, extension: string, repoRoot = defaultRoot): Promise<string> {
  const ext = extension.toLowerCase();
  if (!isOfficeFile(ext) || !bytes.length || bytes.length > 50 * 1024 ** 2) {
    throw new AppError('invalid_argument', '请选择不超过 50 MiB 的 Word 或 PowerPoint 文件。');
  }
  const signature = ext === '.doc' || ext === '.ppt' ? 'd0cf11e0a1b11ae1' : '504b0304';
  if (Buffer.from(bytes.subarray(0, signature.length / 2)).toString('hex') !== signature) {
    throw new AppError('invalid_argument', '文件内容与 Office 格式不符，请检查原件。');
  }
  if (ext === '.docx' || ext === '.pptx') checkOfficePackage(bytes);
  const hash = createHash('sha256').update(bytes).digest('hex');
  const directory = join(repoRoot, 'tmp', 'office-previews', 'lo-26.8.3-v2');
  const output = join(directory, hash + ext + '.pdf');
  const inProgress = pending.get(output);
  if (inProgress) return inProgress;
  try { await access(output); return output; } catch { /* No completed artifact yet. */ }
  const concurrent = pending.get(output);
  if (concurrent) return concurrent;
  if (pending.size >= 6) throw new AppError('upstream_unavailable', 'Office 预览正在排队，请稍后重试。');
  const next = queue.then(() => convert(bytes, ext, directory, output));
  pending.set(output, next);
  queue = next.catch(() => undefined);
  try { return await next; } finally { pending.delete(output); }
}
