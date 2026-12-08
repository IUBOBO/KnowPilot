import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {openDb} from '../db/index.ts';
import {getChunkContext as currentContext} from './repo.ts';
const baseline=process.env['KNOWPILOT_CONTEXT_BASELINE'];
const getContext:typeof currentContext=baseline?(await import(pathToFileURL(resolve(baseline)).href)).getChunkContext:currentContext;
const tmp=resolve('tmp/checks');mkdirSync(tmp,{recursive:true});const dir=mkdtempSync(join(tmp,'reading-context-')),{db}=openDb(join(dir,'fixture.sqlite'));
try{
 for(const id of ['word','pdf','large'])await db.prepare("INSERT INTO documents(id,material,title,content_hash,status,created_at) VALUES(?,'paper',?,?, 'ready',?)").run(id,'合成上下文 '+id,id.repeat(32).slice(0,64),new Date().toISOString());
 async function chunk(doc:string,n:number,page:number|null,section:string){await db.prepare('INSERT INTO doc_chunks(id,doc_id,ordinal,text,text_seg,page,token_count,section_path) VALUES(?,?,?,?,?,?,5,?)').run(doc+n,doc,n,'合成段落 '+n,'合 成 段 落 '+n,page,JSON.stringify([section]));}
 await chunk('word',0,null,'方法');await chunk('word',1,null,'方法');await chunk('word',2,null,'限制');
 const before=await db.prepare("SELECT id,text FROM doc_chunks WHERE doc_id='word' ORDER BY ordinal").all();
 const word=await getContext(db,'word1');assert.deepEqual(word?.siblings.map(c=>c.id),['word0','word1'],'Unpaged reading must include the complete short section');assert.equal(word?.readingContext?.scope,'section');assert.equal(word?.readingContext?.complete,true);
 assert.deepEqual(await db.prepare("SELECT id,text FROM doc_chunks WHERE doc_id='word' ORDER BY ordinal").all(),before,'Reading must not rewrite chunks');
 await chunk('pdf',0,1,'引言');await chunk('pdf',1,1,'方法');await chunk('pdf',2,2,'方法');const pdf=await getContext(db,'pdf1');assert.deepEqual(pdf?.siblings.map(c=>c.id),['pdf0','pdf1']);assert.equal(pdf?.readingContext?.scope,'page');
 for(let n=0;n<40;n++)await chunk('large',n,null,'长节');const large=await getContext(db,'large28');assert.equal(large?.siblings.length,25);assert.equal(large?.readingContext?.complete,false);assert.equal(large?.readingContext?.totalChunks,40);assert.ok(large?.siblings.some(c=>c.id==='large28'));
 await db.prepare("INSERT INTO archived_doc_chunks(id,doc_id,ordinal,text,page,section_path,index_version,doc_title,material,file_name,archived_at) SELECT c.id,c.doc_id,c.ordinal,c.text,c.page,c.section_path,d.index_version,d.title,d.material,d.file_name,? FROM doc_chunks c JOIN documents d ON d.id=c.doc_id WHERE c.id='word1'").run(new Date().toISOString());await db.prepare("DELETE FROM doc_chunks WHERE id='word1'").run();
 const old=await getContext(db,'word1');assert.deepEqual(old?.siblings.map(c=>c.id),['word1']);assert.equal(old?.readingContext?.scope,'archived');assert.equal(old?.readingContext?.complete,false);
 console.log('PASS: complete short section, bounded long section including hit, PDF page boundaries, unchanged chunks, and isolated historical fragment.');
}finally{await db.close();}
