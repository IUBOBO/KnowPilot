export interface AdviceInput {question:string;cutoff:string;documents:string[]}
export interface AdviceEvidence {id:string;kind:'history'|'literature';originalId:string;version:string;title:string;text:string;href:string|null;documentId?:string}
export interface AdvicePreview {input:AdviceInput;sources:AdviceEvidence[];digest:string;model:string;destination:string;overBudget:boolean;available:boolean}
export interface AdviceItem {kind:'建议'|'待验证假设';basis:'个人历史'|'历史与文献';proposal:string;verify:string;citations:{id:string;excerpt:string}[]}
export interface AdviceResult {id:string;question:string;cutoff:string;shared:boolean;state:'待核对'|'已采纳'|'已忽略';items:AdviceItem[];sources:AdviceEvidence[]}
