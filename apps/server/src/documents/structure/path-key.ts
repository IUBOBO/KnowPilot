import {createHash} from 'node:crypto';
/** Logical platform IDs may contain ':' or reserved Windows names; paths never do. */
export function documentPathKey(id:string){
 return /^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(id)&&!/[.]$/u.test(id)&&!/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu.test(id)?id:'key-'+createHash('sha256').update(id).digest('hex').slice(0,32);
}
