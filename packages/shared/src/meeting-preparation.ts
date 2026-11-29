import type {AdvicePreview} from './research-advice.ts';
export interface PrepItem {id:string;kind:'record'|'feedback'|'progress'|'task'|'question'|'advice';title:string;text:string;href:string|null}
export interface PrepVersion {revision:number;createdAt:string;cutoff:string;discussion:string;items:PrepItem[];hidden:number;startsAt:string}
export interface PreparationView {meeting:{id:string;title:string;status:string;startsAt:string};canEdit:boolean;cutoff:string;digest:string;items:PrepItem[];versions:PrepVersion[];ai:AdvicePreview}
