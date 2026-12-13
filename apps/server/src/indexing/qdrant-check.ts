import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { KnowledgeVectorIndex, pointId } from './qdrant.ts';
const index=new KnowledgeVectorIndex(process.env['KNOWPILOT_TEST_QDRANT_URL']??'http://127.0.0.1:16333',{key:'synthetic-v1',dimensions:4},'knowpilot_check_'+randomUUID().replaceAll('-','').slice(0,12));
const a='check-a',b='check-b',generation=randomUUID();
const pa=pointId('same-title','a',generation,index.model.key),pb=pointId('same-title','b',generation,index.model.key);
try{
  await index.upsert(a,[{id:pa,sourceId:'same-title',partId:'a',generation,revision:1,kind:'document',text:'实验室低温样品保存规范与液氮操作条件',vector:[1,0,0,0]},
    {id:pb,sourceId:'same-title',partId:'b',generation,revision:1,kind:'document',text:'低温样品怎样保存？按审批后的实验室规范操作。',vector:[0.9,0.1,0,0]}]);
  const privateId=pointId('same-title','private',generation,index.model.key);
  await index.upsert(b,[{id:privateId,sourceId:'same-title',partId:'private',generation,revision:1,kind:'document',text:'乙组独有保密样品处置',vector:[1,0,0,0]}]);
  assert.equal((await index.query(a,[pa,pb],{text:'低温样品保存',limit:10})).length,2);
  assert.equal((await index.query(a,[pa],{text:'保存',vector:[1,0,0,0],limit:5}))[0]?.id,pa);
  assert.deepEqual(await index.query(a,[],{text:'保存',limit:5}),[]);
  assert.deepEqual(await index.query(a,[privateId],{text:'乙组',limit:5}),[]);
  await index.upsert(a,[{id:pa,sourceId:'same-title',partId:'a',generation,revision:1,kind:'document',text:'实验室低温样品保存规范与液氮操作条件',vector:[1,0,0,0]}]);
  assert.equal((await index.client.count(index.collection(a),{exact:true})).count,2);
  await index.removeGeneration(a,'same-title',generation);assert.equal((await index.client.count(index.collection(a),{exact:true})).count,0);
  console.log('PASS: Qdrant 1.20 native multilingual BM25 + dense query, complete/empty/cross-group point authorization, idempotent upsert and exact generation removal.');
}finally{
  for(const workspace of [a,b])if((await index.client.collectionExists(index.collection(workspace))).exists)await index.client.deleteCollection(index.collection(workspace));
}
