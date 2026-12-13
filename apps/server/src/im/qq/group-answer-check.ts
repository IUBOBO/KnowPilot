import assert from 'node:assert/strict';
import type {KnowledgeAnswer} from '@knowpilot/shared';
import {shortGroupAnswer} from './group-answer.ts';

function evidence(excerpts: string[]): KnowledgeAnswer {
  return {
    version: 2, mode: 'evidence_only', text: '', diagnostics: [],
    citations: excerpts.map((excerpt, i) => ({
      source: {kind: 'document', sourceId: String(i), workspaceId: 'lab', revision: '1', contentHash: 'a'.repeat(64),
        locator: {chunkId: 'chunk', page: i + 1, sectionPath: []}},
      title: '仪器使用指南', excerpt, verification: 'excerpt_matched',
    })),
  };
}
const query = '显微镜需要提前多久预约？';
const fact = '显微镜须提前两天预约。';
const source = evidence(['天气晴朗。' + fact, fact, '显微镜预约应填写样本编号。', '今日有雨。']);
const regular = await shortGroupAnswer(source, query);
assert.equal(regular.citations.length, 2);
assert.equal(regular.text.match(/提前两天/gu)?.length, 1);
assert.ok(regular.text.includes('《仪器使用指南》 第1页'));
assert.ok(!regular.text.includes('天气'));
const weak = await shortGroupAnswer(source, '飞机订票规则');
assert.deepEqual(weak.citations, []);
assert.match(weak.text, /补充/u);

const faq: KnowledgeAnswer = {...source, mode: 'faq_direct', text: fact, citations: [source.citations[0]!]};
let failures = 0;
const blockedFetch: typeof fetch = async () => {failures++; throw new Error('fixture model offline');};
assert.match((await shortGroupAnswer(faq, query, 'local', 8000, blockedFetch)).text, /提前两天预约。/u);
assert.equal(failures, 0);
assert.match((await shortGroupAnswer({...faq, text: fact.repeat(100)}, query)).text, /节选：.*…\n依据/u);
const longLine = '无关'.repeat(180) + '，显微镜须提前两天预约，' + '其他'.repeat(120);
const markdown = '- 填写预约人\n- 显微镜须提前两天预约\n- 收好钥匙';
for (const body of [longLine, markdown, longLine.replaceAll('，', ' ')]) {
  const result = await shortGroupAnswer(evidence([body]), query);
  assert.match(result.text, /显微镜须提前两天预约/u);
  assert.ok([...result.text].length <= 400);
  assert.ok(result.citations.every(c => body.includes(c.excerpt)));
}

let calls = 0;
const mock = (content: string): typeof fetch => async (url, init) => {
  calls++;
  assert.equal(url, 'http://127.0.0.1:8080/v1/chat/completions');
  assert.equal(init?.redirect, 'error');
  const body = JSON.parse(String(init?.body));
  assert.deepEqual(Object.keys(body).sort(), ['max_tokens', 'messages', 'model', 'stream', 'temperature']);
  const input = JSON.parse(body.messages[1].content);
  assert.ok(input.passages.length <= 8);
  assert.equal(input.question, query);
  return Response.json({choices: [{message: {content}}]});
};
const one = await shortGroupAnswer(source, query, 'local', 8000, mock('[2]'));
assert.equal(one.citations.length, 1);
assert.ok(!one.text.includes(fact));
for (const invalid of ['模型自由发挥', '[42]', '[1,1]', '[1,2,3]']) {
  assert.deepEqual(await shortGroupAnswer(source, query, 'local', 8000, mock(invalid)), regular);
}
const none = await shortGroupAnswer(source, query, 'local', 8000, mock('[]'));
assert.deepEqual(none.citations, []);
assert.match(none.text, /补充/u);
const semantic = evidence(['仪器使用须在前一工作日完成登记。']);
const matched = await shortGroupAnswer(semantic, query, 'local', 8000, mock('[1]'));
assert.equal(matched.citations[0]?.excerpt, semantic.citations[0]?.excerpt);
assert.deepEqual(await shortGroupAnswer(source, query, 'local', 8000, blockedFetch), regular);
assert.equal(failures, 1);
assert.deepEqual(await shortGroupAnswer(source, query, 'local', -10, mock('[]')), regular);
assert.equal(calls, 7);
console.log('PASS: short sourced QQ group replies, FAQ, bounded long passages, weak evidence, local-only selection, abstention and fallback.');
