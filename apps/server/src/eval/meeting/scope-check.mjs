import assert from 'node:assert/strict';
import {openDb} from '../../db/index.ts';
import {MEETING_RECORD_VISIBLE} from '../../meetings/domain.ts';
const {db}=openDb(':memory:');
const role={student:'member',mentor:'mentor',admin:'admin',peer:'member'};
for (const [id,r] of Object.entries(role)) db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at,updated_at) VALUES(?,?,?,?,'test','t','t')").run(id,id,id,r);
for (const g of ['a','b']) {db.prepare('INSERT INTO meeting_groups VALUES(?,?)').run(g,g); for(const u of ['student','mentor','peer']) db.prepare('INSERT INTO meeting_memberships(group_id,user_id,active) VALUES(?,?,1)').run(g,u);}
db.exec("INSERT INTO meeting_mentor_assignments VALUES('a','mentor','student');CREATE TEMP TABLE records(group_id TEXT,owner_id TEXT,mentor_visible INTEGER);INSERT INTO records VALUES('a','student',0),('a','student',1),('b','student',1),('a','peer',1)");
const visible = u=>db.prepare('SELECT group_id FROM records r WHERE '+MEETING_RECORD_VISIBLE+' ORDER BY rowid').all(u).map(x=>x.group_id);
assert.deepEqual(visible('mentor'),['a']);assert.deepEqual(visible('admin'),[]);assert.deepEqual(visible('student'),['a','a','b']);
db.exec("UPDATE users SET role='member' WHERE id='mentor';UPDATE users SET role='mentor' WHERE id='mentor'");assert.deepEqual(visible('mentor'),[]);
assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);db.close();console.log('PASS overlapping memberships, same-owner cross-group isolation, draft visibility, role round-trip revocation');
