import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import ExcelJS from 'exceljs';
import {serve} from '@hono/node-server';
import {preview} from 'vite';
import {openDb} from '../../server/src/db/index.ts';
import {createApp} from '../../server/src/app.ts';
import {insertUser} from '../../server/src/auth/users.ts';
import {fixtureDeps} from '../../../scripts/fixtures/growth/fixture.mjs';

const {chromium} = await import(pathToFileURL(resolve(process.env.KP_UI_PLAYWRIGHT)).href);
const tmp = await mkdtemp(join(tmpdir(),'kp-import-ui-'));
const shots = process.env.KP_UI_SHOTS || join(tmp,'shots'); await mkdir(shots,{recursive:true});
const {db,migration} = openDb(join(tmp,'test.sqlite')); const deps = fixtureDeps(db,tmp);
const secret = 'Local-UI-Review-1234', now=new Date().toISOString();
await insertUser(db,'review-admin',{password:secret,role:'admin'},new Date(now));
db.prepare('INSERT INTO people(id,name,student_no,created_at,updated_at) VALUES(?,?,?,?,?)').run('p','档案样例','00240088',now,now);
for (const [id, no] of [['one','00240001'],['two','00240002']]) {
  db.prepare('INSERT INTO people(id,name,student_no,created_at,updated_at) VALUES(?,?,?,?,?)').run(id,'同名样例',no,now,now);
}
db.prepare('INSERT INTO journals(id,name,abbr,issn,created_at) VALUES(?,?,?,?,?)')
  .run('catalogue','Synthetic Archive of Algorithms','SAA','1234-5679',now);
db.prepare('INSERT INTO theses(id,person_id,author_name,title,created_at,updated_at) VALUES(?,?,?,?,?,?)')
  .run('t','p','档案样例','不同光照条件下的误差分析',now,now);
const book = new ExcelJS.Workbook(); const sheet=book.addWorksheet('新成员');sheet.addRows([['姓名','学号'],['映射样例','0000123']]);
const file={name:'人员预检.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(await book.xlsx.writeBuffer())};
const backend=serve({hostname:'127.0.0.1',port:0,fetch:(await createApp({...deps,schemaVersion:migration.toVersion,startedAt:Date.now()})).fetch});
let web,browser;
try {
 if(!backend.listening) await once(backend,'listening'); const target='http://127.0.0.1:'+backend.address().port;
 web=await preview({root:fileURLToPath(new URL('../',import.meta.url)),...(process.env.KP_LEDGER_DIST && {build:{outDir:process.env.KP_LEDGER_DIST}}),preview:{port:0,host:'127.0.0.1',proxy:{'/api':target,'/health':target}}});
 const origin='http://127.0.0.1:'+web.httpServer.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.KP_UI_BROWSER || undefined});
 for (const width of [1366,360]) for (const theme of ['light','dark']) {
   const page=await browser.newPage({baseURL:origin,viewport:{width,height:900},colorScheme:theme,hasTouch:width===360,reducedMotion:width===360?'reduce':'no-preference'});
   page.setDefaultTimeout(6500);
   async function capture(name) {
     assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
     assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' '+width);
     await page.screenshot({path:join(shots,name+'-'+width+'-'+theme+'.png'),animations:'disabled'});
   }
   await page.goto('/people');await page.getByPlaceholder('请输入用户名').fill('review-admin');
   await page.getByPlaceholder('请输入密码').fill(secret);await page.locator('button[type=submit]').click();
   await page.getByRole('button',{name:'档案样例的成果档案'}).click();
   await page.getByRole('link',{name:'不同光照条件下的误差分析'}).waitFor();
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await page.getByLabel('成果类型').selectOption('thesis');
   await capture('outcomes');
   await page.getByRole('button',{name:'关闭',exact:true}).click();
   await page.goto('/admin/users');
   const role=page.getByRole('combobox',{name:'角色',exact:true}).first();
   await role.selectOption('admin');
   await capture('admin-filter');
   await page.getByRole('button',{name:'清空筛选'}).click();
   assert.equal(await role.inputValue(),'all');
   await page.goto('/imports');await page.locator('input[type=file]').setInputFiles(file);
   await page.getByRole('button',{name:'预检工作簿'}).click();
   await page.getByRole('button',{name:'确认映射并生成草稿'}).waitFor();
   assert.equal(await page.getByLabel('姓名（必填）').inputValue(),'1');
   await page.getByLabel('姓名（必填）').focus();
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await capture('excel-mapping');
   await page.getByRole('button',{name:'确认映射并生成草稿'}).click();
   await page.getByLabel('按复核状态筛选').selectOption('invalid');
   await page.getByText('当前状态没有记录。').waitFor();
   assert.equal(db.prepare('SELECT COUNT(*) AS n FROM people').get().n,3);
   await page.goto('/submissions');
   await page.getByRole('button',{name:/登记投稿/}).click();
   const person=page.getByRole('combobox',{name:/关联人员/});
   await person.fill('同名样例');
   const option=page.getByRole('option',{name:/00240002/});
   await option.waitFor();
   assert.equal(await page.getByRole('option',{name:/同名样例/}).count(),2);
   if(width===360) await option.tap(); else await option.click();
   assert.equal(await page.locator('input[name=submitterPersonId]').inputValue(),'two');
   await person.fill('不匹配样例');
   await person.press('Escape');
   assert.equal(await page.locator('input[name=submitterPersonId]').inputValue(),'two');
   const journal=page.getByRole('combobox',{name:'期刊（可留空）'});
   await journal.fill('SAA');
   await page.getByRole('option',{name:/Synthetic Archive of Algorithms/}).waitFor();
   await journal.press('ArrowDown');
   await capture('submission-search');
   await journal.press('Enter');
   assert.equal(await journal.inputValue(),'Synthetic Archive of Algorithms');
   const example='选择框验证 '+width+' '+theme;
   await page.getByLabel('稿件标题',{exact:true}).fill(example);
   await page.locator('button[form=submission-create]').click();
   await page.getByRole('dialog').waitFor({state:'hidden'});
   const saved=db.prepare('SELECT id,journal_id,submitter_person_id FROM submissions WHERE title=?').get(example);
   assert.equal(saved.journal_id,'catalogue');
   assert.equal(saved.submitter_person_id,'two');
   const row=page.locator('[id="submission-'+saved.id+'"]');
   await row.getByRole('button',{name:'编辑资料'}).click();
   const editing=page.getByRole('combobox',{name:'当前轮次期刊'});
   assert.equal(await editing.inputValue(),'Synthetic Archive of Algorithms');
   await editing.fill('手工样例 '+width+theme);
   await editing.press('Tab');
   await page.locator('button[form=submission-details-edit]').click();
   await page.getByRole('dialog').waitFor({state:'hidden'});
   assert.equal(db.prepare('SELECT j.name FROM submissions s JOIN journals j ON s.journal_id=j.id WHERE s.id=?').get(saved.id).name,'手工样例 '+width+theme);
   await row.getByRole('button',{name:/新增一轮/}).click();
   await journal.fill('1234-5679');
   await page.getByRole('option',{name:/Synthetic Archive of Algorithms/}).click();
   await page.locator('#submission-round-create select[name=status]').selectOption('preparing');
   await page.locator('button[form=submission-round-create]').click();
   await page.getByRole('dialog').waitFor({state:'hidden'});
   assert.equal(db.prepare('SELECT journal_id FROM submissions WHERE id=?').get(saved.id).journal_id,'catalogue');
   await page.close();
 }
 console.log('PASS 四组页面，1366px/360px、明暗主题、键盘与触屏；同名区分、取消搜索保留人员、期刊新增/回填/转投、Excel 草稿和成果筛选。截图 '+shots);
} finally {await browser?.close();await web?.close();await new Promise(r=>backend.close(r));db.close();}
