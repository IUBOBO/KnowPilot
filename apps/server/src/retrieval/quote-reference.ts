import {validUtf16Boundary,type EvidenceBundle,type EvidenceReferenceV3} from '@knowpilot/shared';
function normalizedMap(text:string){let normalized='';const offsets:number[]=[];for(let i=0;i<text.length;i++)if(!/\s/u.test(text[i]!)){normalized+=text[i];offsets.push(i);}return {normalized,offsets};}
/** A quote must come from one continuous canonical segment, never a pasted gap. */
export function bundleQuoteReference(bundle:EvidenceBundle,quote:string):{matched:boolean;reference:EvidenceReferenceV3}{
 const q=quote.replace(/\s/gu,''),matches:{segment:EvidenceBundle['segments'][number];start:number;end:number}[]=[];
 if(q.length>=8)for(const segment of bundle.segments){const map=normalizedMap(segment.text);let from=0;while(from<=map.normalized.length-q.length){const at=map.normalized.indexOf(q,from);if(at<0)break;const start=map.offsets[at]!,end=map.offsets[at+q.length-1]!+1;if(validUtf16Boundary(segment.text,start)&&validUtf16Boundary(segment.text,end))matches.push({segment,start,end});from=at+1;}}
 const reference:EvidenceReferenceV3={...bundle.reference,quote,spans:[],quoteMatch:matches.length===1?'matched':matches.length?'ambiguous':'unmatched',precision:'unmapped',semanticSupport:'unverified'};
 for(const match of matches){for(const range of match.segment.ranges){const start=range.start+match.start,end=Math.min(range.end,range.start+match.end);reference.spans.push(...bundle.reference.spans.filter(s=>s.nodeId===range.nodeId&&s.start<end&&s.end>start).map(s=>({...s,start:Math.max(start,s.start),end:Math.min(end,s.end)})));}}
 if(matches.length===1){const m=matches[0]!;reference.quote=m.segment.text.slice(m.start,m.end);reference.precision=reference.spans.length&&reference.spans.every(s=>s.box)?'exact_region':'unmapped';}
 else if(matches.length)reference.precision='approximate';
 return {matched:matches.length>0,reference};
}
