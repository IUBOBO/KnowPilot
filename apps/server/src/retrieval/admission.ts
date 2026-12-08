import {AppError} from '@knowpilot/shared';
import type {Db} from '../db/index.ts';
import {PgDatabase} from '../db/pg-database.ts';
import {workspaceRagProfile} from './profile.ts';
import {inferRagIntent} from './intent.ts';
import {RagRunState,type RagRunSnapshot} from './run-state.ts';

export interface RagConsent {knowledgeProtocolVersion?:3;consentVersion?:3;allowFullDocumentRead?:boolean}
/** Absence means the original protocol. A saved acknowledgement is never silently expanded. */
export function parseRagConsent(body:Record<string,unknown>):RagConsent {
 if(body['knowledgeProtocolVersion']===undefined&&body['consentVersion']===undefined&&body['allowFullDocumentRead']===undefined)return {};
 if(body['knowledgeProtocolVersion']!==3||body['consentVersion']!==3||body['consentConfirmed']!==true||body['allowFullDocumentRead']!==undefined&&typeof body['allowFullDocumentRead']!=='boolean')throw new AppError('invalid_argument','请重新确认本轮资料及必要上下文的处理授权。');
 return {knowledgeProtocolVersion:3,consentVersion:3,allowFullDocumentRead:body['allowFullDocumentRead']===true};
}
export async function admitRagState(db:Db,question:string,consent:RagConsent={},snapshot?:RagRunSnapshot){
 if(snapshot)return new RagRunState({profile:snapshot.profile,intent:snapshot.intent,snapshot});
 const profile=consent.knowledgeProtocolVersion===3&&consent.consentVersion===3&&db instanceof PgDatabase?await workspaceRagProfile(db):'legacy';
 return new RagRunState({profile,intent:inferRagIntent(question),allowFullDocument:consent.allowFullDocumentRead===true});
}
