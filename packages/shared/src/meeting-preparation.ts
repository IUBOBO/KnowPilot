import type {AdvicePreview} from './research-advice.ts';
export interface PrepItem {id:string;kind:'record'|'feedback'|'progress'|'task'|'question'|'advice';title:string;text:string;href:string|null}
export interface AdoptedAction {proposal:string;verify:string;citations:{id:string;excerpt:string}[]}
export interface PrepVersion {revision:number;createdAt:string;cutoff:string;discussion:string;items:PrepItem[];hidden:number;adopted:AdoptedAction[];startsAt:string}
export interface PreparationView {cycle:{sequence:number;startsAt:string;endsAt:string}|null;meeting:{id:string;title:string;status:string;startsAt:string};canEdit:boolean;cutoff:string;digest:string;items:PrepItem[];versions:PrepVersion[];ai:AdvicePreview}

export interface PreparationSaveInput {action:'save';revision:number;digest:string;discussion:string;adopted?:number[];aiDigest?:string}
export interface PreparationGenerateInput {action:'generate';digest:string;aiDigest:string;model:string;destination:string;consent:boolean;attempt?:string;retry?:boolean}
export type PreparationInput=PreparationSaveInput|PreparationGenerateInput;
