import { acquireWriter } from './writer-lock.ts';
const path=process.argv[2];if(!path)throw new Error('Missing synthetic lock path');
await acquireWriter(path);
process.send?.('ready');
setInterval(()=>{},1000);
