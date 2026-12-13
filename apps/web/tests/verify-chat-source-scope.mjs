import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { preview } from 'vite';

const { chromium } = await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const web = await preview({ configFile: false, root: resolve('apps/web'),
  build: { outDir: resolve(process.env.KP_SCOPE_DIST ?? 'apps/web/dist') },
  preview: { host: '127.0.0.1', port: 0 } });
const sources = Array.from({ length: 511 }, (_, i) => ({
  id: 'source-' + i, title: '合成资料 ' + i, kind: 'document', state: 'published',
  grounded: true, updatedAt: '2026-01-01T00:00:00Z', revision: '1',
}));
const answer = { version: 2, mode: 'evidence_only', text: '合成答复', diagnostics: [],
  citations: [{ source: { sourceId: 'source-510', kind: 'document', revision: '1', locator: {page:1}, workspaceId:'lab', contentHash:'a'.repeat(64) }, title: '合成资料 510', excerpt: '摘录' }] };
const writes = [], errors = [], historySearches=[];
const question = '投稿前要准备哪些材料？';
const previewAnswer = {...answer, text:'投稿材料需要核对。', citations:[510,407].map(n => ({
  ...answer.citations[0], title:sources[n].title, source:{...answer.citations[0].source,sourceId:sources[n].id},
  excerpt:'摘录 '+n,
}))};
const turns = [];
const older = {id:'quick:archive',originalId:'archive',threadId:'archive-thread',kind:'quick',question:'之前的制度检索',
  status:'completed',createdAt:'2026-01-01T00:00:00Z',answer:previewAnswer};
let browser,page,revoked=false;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.KP_UI_CHROME });
  page = await browser.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    const send = json => route.fulfill({json});
    if (req.method() !== 'GET') writes.push({path, body: req.postDataJSON()});
    if (path === '/api/v1/auth/me') return send({user: {id:'tester',displayName:'验收',role:'member'}, permissions:['chat.use']});
    if (path === '/api/v2/workspaces') return send({workspaces:[{id:'lab',name:'实验室',role:'member'}],legacyWorkspaceId:'lab'});
    if(path==='/api/v2/chat/preferences')return send({historyDays:null});
    if(path.endsWith('/related'))return send({items:[{...older,reason:'同一来源 · 合成资料 510'}]});
    if (path === '/api/v2/chat/history') {
      historySearches.push(Object.fromEntries(url.searchParams));
      if(url.searchParams.get('view')==='groups')return send({items:[{id:'thread:'+older.threadId,title:older.question,kind:'quick',count:1,latestAt:older.createdAt,latestId:older.id}],hasMore:false});
      const group=url.searchParams.get('group'),q=url.searchParams.get('q')??'';
      return send({items:[older,...turns].filter(turn=>(!group||'thread:'+turn.threadId===group)&&turn.question.includes(q)).toReversed(),hasMore:false});
    }
    if (path.startsWith('/api/v2/chat/history/')) {
      const id=decodeURIComponent(path.slice('/api/v2/chat/history/'.length));
      if(req.method()==='DELETE'){
        const at=turns.findIndex(row=>row.id===id);assert(at>=0);turns.splice(at,1);return send({ok:true});
      }
      const turn=[older,...turns].find(row=>row.id===id);
      if(revoked)return route.fulfill({status:403,json:{error:{code:'permission_denied',title:'无权限',message:'记录不可读',retryable:false}}});
      return send({...turn,turnId:turn.originalId,sourceIds:turn===older?['source-407']:null,conditions:[]});
    }
    if (path === '/api/v2/sources/read') return send({});
    const source = sources.find(s => path === '/api/v2/sources/'+s.id);
    if (source) return send({source:{...source, revision:1,currentRevision:1,metadata:{},
      body:'投稿材料原文。摘录 '+source.id.slice('source-'.length)+'。'}});
    if (path.endsWith('/dependencies')) return send({sources:[]});
    if (path.endsWith('/versions')) return send({versions:[]});
    if(path==='/api/v1/ask/stream')return route.fulfill({contentType:'text/event-stream',body:'data: '+JSON.stringify({type:'failed',error:{error:{code:'upstream_unavailable',title:'测试结束',message:'已结束测试调用',retryable:false}}})+'\n\n'});
    return send({items:[],jobs:[],feedback:null});
  });

  const origin=web.resolvedUrls.local[0];
  const url=path=>new URL(path,origin).href;
  turns.push({...older,id:'quick:active',originalId:'active',threadId:'active-thread',question});
  await page.goto(url('workbench?turn=active'));
  const answerArea=page.getByRole('article',{name:'本轮回答'});
  await answerArea.getByTitle('合成资料 407',{exact:true}).click();
  const sidebar=page.getByRole('complementary',{name:'会话与资料'});
  await sidebar.locator('.source-full-text mark').filter({hasText:'摘录 407'}).waitFor();
  await sidebar.getByRole('button',{name:'返回当前会话',exact:true}).click();
  assert.equal(await page.locator('#knowledge-question:visible').count(),0);
  await answerArea.getByRole('link',{name:'从这轮继续研究'}).click();
  const composer=page.locator('#knowledge-question');
  await composer.waitFor();await page.waitForURL(u=>!u.searchParams.has('new'));
  await page.getByRole('checkbox',{name:'我已阅读并理解',exact:true}).click();
  await composer.fill('为什么需要这些材料？');await composer.press('Enter');
  await page.getByText('已结束测试调用',{exact:true}).waitFor();
  const first=writes.find(w=>w.path==='/api/v1/ask/stream');
  assert.deepEqual(first.body.history,[{question,answer:previewAnswer.text}]);
  assert.equal(first.body.documentScope,undefined);
  assert.equal(writes.some(w=>w.path==='/api/v2/chat/resolve'),false);

  await page.goto(url('workbench?new=1&fromTurn=active'));
  await composer.waitFor();await page.waitForURL(u=>!u.searchParams.has('new'));
  revoked=true;await composer.fill('再查这些材料');await composer.press('Enter');
  await page.getByText('记录不可读',{exact:true}).first().waitFor();
  assert.equal(writes.filter(w=>w.path==='/api/v1/ask/stream').length,1,'revoked historical content cannot be sent');
  revoked=false;
  await composer.fill('我上周问过哪些投稿问题？');await composer.press('Enter');
  const history=page.getByRole('region',{name:'历史会话'});
  await history.getByRole('textbox',{name:'搜索历史问题'}).waitFor();
  await history.getByRole('button',{name:new RegExp(question)}).first().click();
  assert(historySearches.some(filter=>filter.q==='投稿'&&filter.from&&filter.until));
  await history.getByRole('button',{name:'相关问题',exact:true}).click();
  await history.getByRole('button',{name:/之前的制度检索.*同一来源/u}).click();
  await history.getByRole('heading',{name:older.question}).waitFor();
  await page.goto(url('workbench?turn=active'));await answerArea.waitFor();
  await sidebar.getByRole('button',{name:new RegExp(question)}).first().click();
  await sidebar.getByRole('button',{name:'删除这轮记录'}).click();
  assert.equal(turns.length,1);await sidebar.getByRole('button',{name:'确认删除'}).click();
  await page.waitForURL(u=>u.searchParams.get('mode')==='history'&&!u.searchParams.has('turn'));
  assert.equal(turns.length,0);
  assert.deepEqual(errors,[]);
  console.log('PASS private legacy turn, highlighted source, consented deep follow-up, revocation, local historical lookup, related questions and confirmed deletion.');
} catch (error) {
  console.error({writes: writes.map(x=>x.path), errors, visible: await page?.locator('body').innerText({timeout:1500}).catch(()=>undefined)});
  throw error;
} finally {
  await browser?.close();
  await web.close();
}
