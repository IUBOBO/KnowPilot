import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { acquireWriter } from './writer-lock.ts';
import { findRepoRoot } from '../config.ts';

const root=join(findRepoRoot(import.meta.dirname),'tmp/checks/writer-'+randomUUID());await mkdir(root,{recursive:true});
const path=join(root,'synthetic.sqlite');
const child=fork(join(import.meta.dirname,'writer-lock-fixture.ts'),[path],{execArgv:['--import','tsx'],windowsHide:true,stdio:['ignore','ignore','pipe','ipc']});
try {
  await Promise.race([once(child,'message'),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('Writer fixture did not start')),10000);timer.unref();})]);
  await assert.rejects(acquireWriter(path),/其他进程占用/);
  await utimes(path+'.writer',new Date('2000-01-01'),new Date('2000-01-01'));
  await assert.rejects(acquireWriter(path),/其他进程占用/);
  const stopped=once(child,'exit');child.kill('SIGKILL');await stopped;
  const release=await acquireWriter(path);await assert.rejects(acquireWriter(path));await release();
  await(await acquireWriter(path))();
  console.log('PASS: live process never reclaimed even with old timestamps; confirmed process exit recovers ownership; release permits reuse.');
} finally {if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');}
