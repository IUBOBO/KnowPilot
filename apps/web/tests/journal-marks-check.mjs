import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {SESSION_COOKIE} from '../../server/src/auth/session.ts';
import {insertSubmission} from '../../server/src/submissions/repo.ts';

const fallbackExamples = [
  {name:'Archive for Computational Research and Systems', field:'计算机科学', kind:'subject', title:'复杂系统中的数据一致性验证'},
  {name:'Field Methods Bulletin', kind:'generic', title:'田野观测方法比较'},
  {name:null, kind:'generic', title:'尚未选择期刊的稿件'},
];

async function readMark(card, titleSelector, example) {
  const mark=card.locator('.journal-mark');
  await mark.waitFor();
  assert.equal(await mark.getAttribute('data-kind'),example.kind,example.title);
  const bounds=await mark.boundingBox();
  const heading=await card.locator(titleSelector).first().boundingBox();
  assert(bounds && heading);
  assert(bounds.width>0 && bounds.height>0 && bounds.x+bounds.width<=heading.x+1,
    '刊标位于标题左侧：'+example.title);
  if(example.kind==='journal'){
    const img=mark.locator('img');
    await img.evaluate(el=>el.decode());
    const url=await img.getAttribute('src');
    assert.match(url,/^\/journal-marks\//);
    return {key:url, bounds};
  }
  const svg=mark.locator('svg');
  assert.equal(await svg.count(),1);
  const key=await svg.evaluate(el=>el.innerHTML.replace(/\s+/g,' ').trim());
  assert(key.length>0);
  return {key,bounds};
}

/** Invoked after the existing journal migration fixture is ready, with --marks. */
export async function verifyJournalMarks({browser,db,admin,token,baseURL,shots}) {
  await mkdir(shots,{recursive:true});
  const catalog=JSON.parse(await readFile(new URL('../public/journal-marks/catalog.json',import.meta.url),'utf8'));
  assert(catalog.length>0,'至少有一种可核验的专属刊标');
  // Legacy imports keep print and online ISSNs together, including repeated values.
  const brandExamples=catalog.map((official,i)=>{
    assert(official.name && official.issns?.length);
    const issn=[official.issns[0], official.issns.at(-1)].join('/');
    return {name:official.name,issn,kind:'journal',title:'跨学科观测的重复性研究 · '+(i+1)};
  });
  const examples=[...brandExamples,...fallbackExamples];
  const addJournal=db.prepare('INSERT INTO journals(id,name,issn,field,created_at) VALUES(?,?,?,?,?)');
  const cases=[];
  for (const [i,example] of examples.entries()) {
    const journalId=example.name?'mark-test-'+i:null;
    const now='2026-12-02T00:00:0'+(9-i)+'Z';
    if(journalId) addJournal.run(journalId,example.name,example.issn??null,example.field??null,now);
    const id=await insertSubmission(db,{title:example.title,journalId,status:'preparing',submittedAt:null,notes:null,userId:admin},now);
    cases.push({...example,id});
  }
  for(const width of [1280,360]) for(const theme of ['light','dark']){
    const context=await browser.newContext({baseURL,viewport:{width,height:920},colorScheme:theme});
    try {
      await context.addCookies([{name:SESSION_COOKIE,value:token,url:baseURL}]);
      const page=await context.newPage();
      page.setDefaultTimeout(6500);
      const errors=[];
      const foreignImages=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('request',req=>{
        if(req.resourceType()==='image' && new URL(req.url()).protocol.startsWith('http') &&
            new URL(req.url()).origin!==baseURL) foreignImages.push(req.url());
      });
      const byJournal=new Map();
      for(const route of ['journals','submissions']){
        await page.goto('/'+route);
        let firstBounds;
        for(const example of cases){
          if(route==='journals' && !example.name) continue;
          const card=route==='journals'
            ? page.locator('.journal-item').filter({has:page.getByText(example.name,{exact:true})})
            : page.locator('#submission-'+example.id);
          const {key,bounds}=await readMark(card,route==='journals'?'.journal-name':'.sub-title',example);
          if(firstBounds){
            for (const prop of ['x','width','height']) assert(Math.abs(firstBounds[prop]-bounds[prop])<1,
              route+' 各行图标的 '+prop+' 一致');
          } else firstBounds=bounds;
          if(route==='journals') byJournal.set(example.name,key);
          else if(example.name) assert.equal(key,byJournal.get(example.name),'同一本期刊在两个页面使用同一标识');
        }
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),route+' '+width);
        assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
        const first=cases[0];
        const card=route==='journals'
          ? page.locator('.journal-item').filter({has:page.getByText(first.name,{exact:true})})
          : page.locator('#submission-'+first.id);
        await card.evaluate(el=>{
          // Keep the first example below the sticky application header in the evidence image.
          el.style.scrollMarginTop='84px';
          el.scrollIntoView({block:'start',behavior:'instant'});
        });
        await page.screenshot({path:join(shots,route+'-'+width+'-'+theme+'.png'),animations:'disabled'});
      }
      assert.notEqual(byJournal.get(fallbackExamples[0].name),byJournal.get(fallbackExamples[1].name),'学科图形和通用图形可辨');
      if(width===360 && theme==='dark'){
        const officialRow=page.locator('#submission-'+cases[0].id+' .journal-mark');
        await page.route('**/journal-marks/**',route=>route.abort());
        await page.reload();
        await officialRow.locator('svg').waitFor();
        assert.notEqual(await officialRow.getAttribute('data-kind'),'journal','刊标图片加载失败后恢复图形');
        await page.unroute('**/journal-marks/**');
        db.prepare('UPDATE journals SET issn=? WHERE id=?').run('0000-0000','mark-test-0');
        await page.reload();
        await officialRow.locator('svg').waitFor();
        assert.notEqual(await officialRow.getAttribute('data-kind'),'journal','同名但 ISSN 不符时不得误配专属刊标');
      }
      assert.deepEqual(errors,[]);
      assert.deepEqual(foreignImages,[]);
    } finally {await context.close();}
  }
  console.log('PASS 期刊库与投稿台账同刊同标；有刊标、学科回退、未知与未选刊；1280/360 像素和浅/深色主题对齐、图片均在本机加载。截图 '+shots);
}
