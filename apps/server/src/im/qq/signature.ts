import {createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';

function key(secret:string){
 const bytes=Buffer.from(secret,'utf8');if(!bytes.length)throw new Error('QQ secret missing');
 const seed=Buffer.alloc(32);for(let n=0;n<32;n++)seed[n]=bytes[n%bytes.length]!;
 return createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),seed]),format:'der',type:'pkcs8'});
}
export function signQqChallenge(secret:string,eventTs:string,plainToken:string):string{return sign(null,Buffer.from(eventTs+plainToken),key(secret)).toString('hex');}
export function verifyQqEvent(secret:string,raw:Uint8Array,timestamp:string,signature:string,now=Date.now()):boolean{
 if(!/^\d{10}(?![\s\S])/.test(timestamp)||Math.abs(now-Number(timestamp)*1000)>300000||!/^([a-fA-F0-9]{128})(?![\s\S])/.test(signature))return false;
 try{return verify(null,Buffer.concat([Buffer.from(timestamp),Buffer.from(raw)]),createPublicKey(key(secret)),Buffer.from(signature,'hex'));}catch{return false;}
}
