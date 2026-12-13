import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {backup, DatabaseSync} from 'node:sqlite';
import {serve} from '@hono/node-server';
import {build,preview} from 'vite';
import {rankingSourceLabel, reprintedImpactCandidate} from '@knowpilot/shared';
import {createApp} from '../../server/src/app.ts';
import {openDb} from '../../server/src/db/index.ts';
import {MIGRATIONS} from '../../server/src/db/migrations.ts';
import {createSession, SESSION_COOKIE} from '../../server/src/auth/session.ts';
import {insertSubmission} from '../../server/src/submissions/repo.ts';
import {insertUser} from '../../server/src/auth/users.ts';
import {fixtureDeps} from './fixtures/server-deps.mjs';
import {verifyJournalMarks} from './journal-marks-check.mjs';

const root=await mkdtemp(join(tmpdir(),'kp-journal-v57-'));
const oldPath=join(root,'before.sqlite'), prior=new DatabaseSync(oldPath);
prior.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,checksum TEXT NOT NULL,applied_at TEXT NOT NULL)');
for(const m of MIGRATIONS.filter(m=>m.version<=56)){
  prior.exec(m.sql);
  prior.prepare('INSERT INTO schema_migrations VALUES(?,?,?,?)').run(m.version,m.name,createHash('sha256').update(m.sql.replace(/\s+/g,' ').trim()).digest('hex'),'2025');
}
const name='Synthetic Journal of Field Observation and Experimental Attribution';
prior.prepare('INSERT INTO journals(id,name,abbr,issn,created_at) VALUES(?,?,?,?,?)').run('fixture',name,'SJFO','1234-5679','2025');
const origin='https://github.com/hitfyd/ShowJCR';
prior.prepare("INSERT INTO journal_rankings(id,journal_id,year,system,category,rank,source,source_url,note,fetched_at,created_at) VALUES('old','fixture',2024,'JCR','遥感','Q2','official',?,'IF 18.2','2024','2024')").run(origin);
prior.prepare("INSERT INTO journal_rankings(id,journal_id,year,system,category,rank,source,source_url,note,fetched_at,created_at) VALUES('legacy','fixture',2022,'中科院','地震学','2区','official',?,'历史备注','2022','2022')").run(origin);
prior.prepare("INSERT INTO journal_rankings(id,journal_id,year,system,category,rank,source,fetched_at,created_at) VALUES('manual-old','fixture',2021,'中科院','大气科学','2区','manual','2021','2021')").run();
const copy=join(root,'restore.sqlite');
await backup(prior,copy); prior.close();
const restored=new DatabaseSync(copy,{readOnly:true});
assert.equal(restored.prepare('SELECT MAX(version) AS v FROM schema_migrations').get().v,56);
assert.equal(restored.prepare('SELECT note FROM journal_rankings').get().note,'IF 18.2');
restored.close();
const {db,migration}=openDb(oldPath);
assert.equal(migration.fromVersion,56);
const deps=fixtureDeps(db,root), ids={};
for (const [username,role] of [['admin','admin'],['lin','member']]) ids[username]=await insertUser(db,username,{password:'Synthetic-Test-Only-2026',role,displayName:username,groupId:null},new Date());
const app=await createApp({...deps,schemaVersion:migration.toVersion,startedAt:Date.now()});
const tokens = {};
for (const key of ['admin','lin']) {
  const session = await createSession(db,{userId:ids[key],now:new Date(),idleDays:1,maxDays:1,ip:null,userAgent:null});
  tokens[key] = session.token;
}
async function api(path,method='GET',body,actor='admin'){
  return app.request('/api/v1/'+path,{method,headers:{cookie:SESSION_COOKIE+'='+tokens[actor],'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
}
let apiServer,web,browser;
try {
  assert.equal(rankingSourceLabel('official',origin),'第三方转载');
  assert.equal(rankingSourceLabel('official','https://jcr.clarivate.com/jcr/browse-journals'),'原始发布方');
  assert.equal(rankingSourceLabel('manual',origin),'人工录入');
  const base='journals/fixture', m={value:0,origin:'manual',reference:'实验室合成样例'};
  const path=base+'/impact-factors/';
  const levelUrl=base+'/rankings/legacy/level';
  assert.equal((await api(levelUrl,'PUT',{level:'major'},'lin')).status,403);
  assert.equal((await api(levelUrl,'PUT',{level:'major'})).status,200);
  const manualUrl=base+'/rankings/manual-old';
  assert.equal((await api(manualUrl+'/level','PUT',{level:'major'})).status,200);
  const edit={year:2021,system:'中科院',category:'大气科学',rank:'3区',categoryLevel:'major'};
  const edited=await api(manualUrl,'PATCH',edit);
  assert.equal(edited.status,200);
  const {ranking}=await edited.json();
  assert.equal(ranking.category,'大气科学');
  assert.equal(ranking.categoryLevel,'major');
  assert.equal((await api(manualUrl,'PATCH',{...edit,categoryLevel:'unknown'})).status,200);
  assert.equal(db.prepare("SELECT category_level FROM journal_rankings WHERE id='manual-old'").get().category_level,'unknown');
  assert.equal((await api(path+'2025','PUT',m,'lin')).status,403);
  assert.equal((await api(path+'2025','PUT',{...m,value:-1})).status,400);
  assert.equal((await api(path+'2025','PUT',m)).status,200);
  assert.equal((await api(path+'2023','PUT',{...m,value:4.8})).status,200);
  for (const [system,level,category,rank] of [['中科院','major','地球科学','3区'],['中科院','minor','遥感','4区'],['中科院','minor','地球科学','2区'],['JCR','jcr','Remote Sensing','Q2']]){
    assert.equal((await api(base+'/rankings','POST',{system,categoryLevel:level,category,rank,year:2025})).status,201);
  }
  assert.equal((await api(base+'/rankings','POST',{system:'中科院',category:'地球科学',categoryLevel:'major',rank:'1区',year:2025},'lin')).status,403);
  for (const q of ['SJFO','1234-5679',name]){
    const {items}=await (await api('journals?q='+encodeURIComponent(q))).json();
    const detail=items.find(i=>i.id==='fixture');
    assert(detail);assert.deepEqual(detail.impactFactors.map(m=>m.value),[0,4.8]);
    assert.equal(detail.rankings.find(r=>r.id==='old').note,'IF 18.2');
    assert.equal(detail.rankings.find(r=>r.id==='legacy').categoryLevel,'major');
    assert.equal(detail.rankings.find(r=>r.id==='old').sourceUrl,origin);
    const legacy = {...detail.rankings.find(r=>r.id==='old'),year:2025,note:'IF 12.6 · 排名 3/18'};
    assert.equal(reprintedImpactCandidate([legacy],2025),12.6);
    assert.equal(reprintedImpactCandidate([{...legacy,note:'IF 0'}],2025),0);
    assert.equal(reprintedImpactCandidate([legacy,{...legacy,note:'IF 2'}],2025),null);
    assert.equal(reprintedImpactCandidate([{...legacy,note:'预计 IF 12.6'}],2025),null);
    assert.equal(reprintedImpactCandidate([{...legacy,sourceUrl:'https://example.test'}],2025),null);
    assert.equal(reprintedImpactCandidate([legacy],2024),null);
  }
  await insertSubmission(db,{title:'Synthetic Forest Survey',journalId:'fixture',status:'under_review',submittedAt:null,notes:null,userId:ids.admin,submissionNumber:'S-001'},new Date().toISOString());
  const {items}=await (await api('submissions')).json();
  assert.equal(items.find(i=>i.title==='Synthetic Forest Survey').journalDetail.rankings.length,7);
  console.log('PASS v56 restore copy, upgrade, access rules, annual JIF zero/missing, name/ISSN/abbreviation, categories and source preservation');
  if(process.argv.includes('--browser') || process.argv.includes('--marks')){
    const {chromium}=await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
    const webRoot=fileURLToPath(new URL('../',import.meta.url)), dist=join(root,'dist');
    await build({root:webRoot,build:{outDir:dist},logLevel:'error'});
    apiServer=serve({hostname:'127.0.0.1',port:0,fetch:app.fetch});
    if(!apiServer.listening) await once(apiServer,'listening');
    const target='http://127.0.0.1:'+apiServer.address().port;
    web=await preview({root:webRoot,build:{outDir:dist},preview:{host:'127.0.0.1',port:0,proxy:{'/api':target,'/health':target}}});
    const baseURL='http://127.0.0.1:'+web.httpServer.address().port;
    browser=await chromium.launch({headless:true,executablePath:process.env.KP_UI_BROWSER||undefined});
    const shots=resolve(process.env.KP_JOURNAL_SHOTS ||join(root,'images'));await mkdir(shots,{recursive:true});
    if (process.argv.includes('--browser')) for(const width of [1280,360]) for(const theme of ['light','dark']){
      const ctx=await browser.newContext({baseURL,viewport:{width,height:900},colorScheme:theme});
      await ctx.addCookies([{name:SESSION_COOKIE,value:tokens.admin,url:baseURL}]);
      const page=await ctx.newPage();page.setDefaultTimeout(6000);
      for(const route of ['journals','submissions']){
        await page.goto('/'+route+(route==='journals'?'?q=SJFO':''));
        const summary=page.locator('.journal-summary').first();
        await summary.waitFor();
        assert.match(await summary.innerText(),/中科院大类/);
        assert.match(await summary.innerText(),/0/);
        await summary.getByText('其余 1 个学科').click();
        await summary.getByRole('combobox').selectOption('2024');
        assert.match(await summary.innerText(),/待核实（旧备注）/);
        assert.match(await summary.innerText(),/第三方转载/);
        await summary.getByRole('combobox').selectOption('2025');
        if(route==='journals'){
          assert.equal(await page.locator('.journal-maintenance').getAttribute('open'),null);
          if(width===1280 && theme==='light'){
            await page.getByText('期刊详情与维护',{exact:true}).click();
            await page.getByText('添加分区',{exact:true}).first().click();
            const add=page.locator('.add-rank').filter({has:page.locator('select[name=system]')});
            await add.locator('select[name=system]').selectOption('JCR');
            assert.equal(await add.locator('select[name=level]').count(),0);
            await add.locator('select[name=system]').selectOption('中科院');
            await add.locator('select[name=level]').selectOption('minor');
            await page.getByText('登记或更新年度影响因子',{exact:true}).click();
            const editor=page.locator('form').filter({has:page.getByRole('button',{name:'保存年度指标'})});
            await editor.locator('input[name=year]').fill('2021');
            await editor.locator('input[name=value]').fill('3.14');
            await editor.locator('input[name=reference]').fill('实测合成来源');
            await editor.getByRole('button',{name:'保存年度指标'}).click();
            await page.getByText('2021 年影响因子 3.14 · 出处：实测合成来源').waitFor();
            await page.getByText('期刊详情与维护',{exact:true}).click();
          }
          await page.getByRole('searchbox').fill('1234-5679');
          await page.getByRole('button',{name:'查询',exact:true}).click();
          await summary.waitFor();
        }
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),route+' '+width);
        await page.screenshot({path:join(shots,route+'-'+width+'-'+theme+'.png'),animations:'disabled'});
      }
      await ctx.close();
    }
    if (process.argv.includes('--browser')) console.log('PASS desktop/mobile, light/dark, year selection, search and subject expansion; screenshots:',shots);
    if (process.argv.includes('--marks')) {
      await verifyJournalMarks({browser,db,admin:ids.admin,token:tokens.admin,baseURL,
        shots:process.env.KP_MARK_SHOTS || join(root,'marks')});
    }
  }
} finally {
  if(browser) await browser.close();
  if(web) await new Promise(resolve=>web.httpServer.close(resolve));
  if(apiServer) await new Promise(resolve=>apiServer.close(resolve));
  db.close();
}
