import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {preview} from 'vite';

const {chromium}=await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const source={id:'protocol',kind:'document',title:'归档规范',workspaceId:'lab',
  revision:'1',state:'published',indexState:'ready',grounded:true,material:'sop'};
const quote='原始数据需保留完整版本。';
const citation={source:{kind:'document',sourceId:source.id,workspaceId:'lab',revision:'1',
  contentHash:'a'.repeat(64),locator:{chunkId:'paragraph',page:1,sectionPath:[]}},
  title:source.title,excerpt:quote,verification:'excerpt_matched'};
const timing={startedAt:'2026-12-13T02:03:04.000Z',durationMs:1630,
  steps:[{stepId:'retrieval',message:'核对资料',atMs:50,durationMs:1040}]};
const evidence={version:2,timing,mode:'evidence_only',text:'核对完成，依据来自归档规范。',citations:[citation],diagnostics:[]};
const catalog={version:2,mode:'evidence_only',text:'目前有 1 份可见资料。',
  catalog:{total:1,items:[{sourceId:source.id,title:source.title,material:'sop',state:'published',grounded:true}]},
  citations:[],diagnostics:[]};
const archived=[
  {kind:'quick',id:'quick:catalog',originalId:'catalog',turnId:'catalog',threadId:'original',question:'现在资料库有什么内容',answer:catalog},
  {kind:'quick',id:'quick:evidence',originalId:'evidence',turnId:'evidence',threadId:'original',question:'归档规范有什么要求',answer:evidence},
].map(t=>({...t,status:'completed',createdAt:timing.startedAt}));
const errors=[],submitted=[];
function json(res,value) {
  res.writeHead(200,{'Content-Type':'application/json'});
  res.end(JSON.stringify(value));
}
async function handleApi(req,res,next) {
  const path=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  if (!path.startsWith('/api/')) return next();
  if(path==='/api/v2/chat/resolve'||path==='/api/v1/ask/stream')submitted.push(path);
  if(path==='/api/v1/auth/me')return json(res,{user:{id:'tester',displayName:'测试',role:'member'},permissions:['chat.use','knowledge.read']});
  if(path==='/api/v2/workspaces')return json(res,{workspaces:[{id:'lab',name:'实验室',role:'member'}],legacyWorkspaceId:'lab'});
  if(path==='/api/v2/chat/history')return json(res,{items:archived,hasMore:false});
  if(path.startsWith('/api/v2/chat/history/'))return json(res,archived.find(t=>t.id===path.split('/').at(-1)));
  if(path==='/api/v2/sources/'+source.id)return json(res,{source:{...source,currentRevision:1,metadata:{},body:quote}});
  if(path.endsWith('/versions'))return json(res,{versions:[]});
  return json(res,{items:[],jobs:[],sources:[],documents:[]});
}
const web=await preview({configFile:false,root:resolve('apps/web'),
  plugins:[{name:'stream-fixture',configurePreviewServer(server){
    server.middlewares.use((req,res,next)=>{void handleApi(req,res,next).catch(error=>{errors.push(error.message);res.destroy();});});
  }}],
  preview:{host:'127.0.0.1',port:0},
});
let browser;
try {
  browser=await chromium.launch({headless:true,executablePath:process.env.KP_UI_CHROME});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(8000);
  page.on('pageerror',error=>errors.push(error.message));
  for(const turn of archived){
    await page.goto(new URL('workbench?turn='+turn.turnId,web.resolvedUrls.local[0]).href);
    const answer=page.getByRole('article',{name:'本轮回答'});
    await answer.getByText(turn.answer.text,{exact:true}).waitFor();
    assert.equal(await page.locator('#knowledge-question:visible').count(),0);
    await answer.getByRole('button',{name:new RegExp(source.title)}).first().click();
    const panel=page.getByRole('complementary',{name:'会话与资料'});
    await panel.locator('.source-full-text').getByText(quote,{exact:true}).waitFor();
    await panel.getByRole('button',{name:'返回当前会话'}).click();
    if(turn.answer.timing)await answer.getByText(/1.63 秒/).first().waitFor();
  }
  await page.getByRole('button',{name:'新建会话'}).click();
  await page.getByRole('textbox',{name:'你想查找或分析什么？'}).waitFor();
  assert.deepEqual(submitted,[]);assert.deepEqual(errors,[]);
  console.log('PASS archived catalog and evidence links, timings, source reading, and new research session without resubmission.');
}finally{await browser?.close();await web.close();}
