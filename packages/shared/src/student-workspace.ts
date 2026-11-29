import type {MeetingInstance} from './meeting-instance.ts';
import type {ResearchProgressCycle} from './research-progress.ts';

export interface StudentMeetingRow {
 id:string;seriesId:string;sequence:number;title:string;startsAt:string;timeZone:string;status:MeetingInstance['status'];
 detailVisible:boolean;canSubmit:boolean;submission:'none'|'draft'|'submitted';draftReady:boolean;version:number|null;versionId:string|null;
}
export interface StudentWorkspaceGroup {
 id:string;name:string;active:boolean;
 meetings:StudentMeetingRow[];
 series:{id:string;title:string;cycle:ResearchProgressCycle|null;updatedAt:string|null;updates:number}[];
 tasks:{active:number;blocked:number;reported:number};
}
export interface StudentWorkspace {ownerId:string;groups:StudentWorkspaceGroup[]}
