import { createHash } from 'node:crypto';
import { QdrantClient } from '@qdrant/js-client-rest';

export interface IndexModel {key:string;dimensions:number}
export interface VectorPoint {
  id:string;sourceId:string;partId:string;revision:number;generation:string;kind:string;text:string;vector?:readonly number[];
}
export interface RankedPoint {id:string;score:number}
export function pointId(sourceId:string,partId:string,generation:string,model:string):string {
  const hex=createHash('sha256').update(JSON.stringify([sourceId,partId,generation,model])).digest('hex').slice(0,32);
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-5${hex.slice(13,16)}-8${hex.slice(17,20)}-${hex.slice(20)}`;
}
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');

export class KnowledgeVectorIndex {
  readonly client:QdrantClient;
  private readonly initialized=new Map<string,Promise<void>>();
  constructor(url:string,readonly model:IndexModel,private readonly namespace='knowpilot'){
    if(!/^[a-z][a-z0-9_]{0,50}$/.test(namespace)||!Number.isInteger(model.dimensions)||model.dimensions<1||model.dimensions>4096)throw new Error('Invalid internal vector index configuration');
    this.client=new QdrantClient({url,timeout:15000,...(process.env['QDRANT_API_KEY']?{apiKey:process.env['QDRANT_API_KEY']}: {})});
  }
  collection(workspaceId:string):string {
    if(!workspaceId)throw new Error('Missing workspace');
    return `${this.namespace}_${digest(workspaceId).slice(0,12)}_${digest(this.model.key).slice(0,8)}_d${this.model.dimensions}`;
  }
  async ensure(workspaceId:string):Promise<void>{
    const name=this.collection(workspaceId);let pending=this.initialized.get(name);
    if(!pending){pending=this.initialize(name);this.initialized.set(name,pending);pending.catch(()=>this.initialized.delete(name));}
    await pending;
  }
  private async initialize(name:string):Promise<void>{
    if(!(await this.client.collectionExists(name)).exists){
      try{await this.client.createCollection(name,{vectors:{dense:{size:this.model.dimensions,distance:'Cosine',on_disk:true}},on_disk_payload:true,
        optimizers_config:{default_segment_number:1,max_optimization_threads:1},hnsw_config:{on_disk:true}});}
      catch(error){if(!(await this.client.collectionExists(name)).exists)throw error;}
    }
    const info=await this.client.getCollection(name),vectors=info.config.params.vectors;
    const dense=vectors&&'dense' in vectors?vectors.dense:undefined;
    if(!dense||dense.size!==this.model.dimensions||dense.distance!=='Cosine')throw new Error('Existing Qdrant collection does not match the pinned model/dimension');
    for(const field of ['workspace_id','source_id','generation','kind'])await this.client.createPayloadIndex(name,{field_name:field,field_schema:'keyword',wait:true});
    await this.client.createPayloadIndex(name,{field_name:'text',field_schema:{type:'text',tokenizer:'multilingual',lowercase:true,scoring:true},wait:true});
  }
  async upsert(workspaceId:string,points:readonly VectorPoint[],beforeBatch?:()=>Promise<void>):Promise<void>{
    if(!points.length)return;
    await this.ensure(workspaceId);
    for(const point of points){
      if(!point.id||!point.sourceId||!point.partId||!point.generation||!Number.isSafeInteger(point.revision)||point.revision<1)throw new Error('Invalid index point identity');
      if(point.vector&&(point.vector.length!==this.model.dimensions||!point.vector.every(Number.isFinite)||!point.vector.some(n=>n!==0)))throw new Error('Invalid dense vector');
    }
    for(let offset=0;offset<points.length;offset+=100){
      await beforeBatch?.();
      await this.client.upsert(this.collection(workspaceId),{wait:true,points:points.slice(offset,offset+100).map(p=>({id:p.id,
        vector:p.vector?{dense:[...p.vector]}:{},payload:{workspace_id:workspaceId,source_id:p.sourceId,part_id:p.partId,revision:p.revision,generation:p.generation,kind:p.kind,text:p.text}}))});
    }
  }
  async query(workspaceId:string,authorizedPointIds:readonly string[],input:{text:string;limit:number;vector?:readonly number[]}):Promise<RankedPoint[]>{
    // Empty authorization is an empty corpus, never an unfiltered request.
    if(!authorizedPointIds.length)return [];
    if(authorizedPointIds.length>100000)throw new Error('Authorized corpus exceeds query filter budget; choose a narrower source scope');
    if(!input.text.trim()||!Number.isInteger(input.limit)||input.limit<1||input.limit>1000)throw new Error('Invalid vector query');
    if(input.vector&&(input.vector.length!==this.model.dimensions||!input.vector.every(Number.isFinite)))throw new Error('Invalid query vector');
    const result=await this.client.query(this.collection(workspaceId),{query:input.vector?[...input.vector]:{text:input.text},using:input.vector?'dense':'text',
      filter:{must:[{has_id:[...authorizedPointIds]},{key:'workspace_id',match:{value:workspaceId}}]},limit:input.limit,with_payload:false,with_vector:false});
    const allowed=new Set(authorizedPointIds);
    return result.points.map(p=>({id:String(p.id),score:p.score})).filter(p=>allowed.has(p.id)&&Number.isFinite(p.score));
  }
  async removeGeneration(workspaceId:string,sourceId:string,generation:string):Promise<void>{
    if(!workspaceId||!sourceId||!generation)throw new Error('Deletion requires an exact workspace/source/generation');
    await this.client.delete(this.collection(workspaceId),{wait:true,filter:{must:[{key:'workspace_id',match:{value:workspaceId}},{key:'source_id',match:{value:sourceId}},{key:'generation',match:{value:generation}}]}});
  }
  async removeMappedGeneration(collection:string,workspaceId:string,sourceId:string,generation:string):Promise<void>{
    if(!sourceId||!generation||!new RegExp(`^${this.namespace}_${digest(workspaceId).slice(0,12)}_[a-f0-9]{8}_d[1-9][0-9]{0,3}$`).test(collection))throw new Error('Invalid persisted collection mapping');
    await this.client.delete(collection,{wait:true,filter:{must:[{key:'workspace_id',match:{value:workspaceId}},{key:'source_id',match:{value:sourceId}},{key:'generation',match:{value:generation}}]}});
  }
}
