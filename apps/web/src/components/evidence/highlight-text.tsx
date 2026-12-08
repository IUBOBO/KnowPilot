export function exactQuoteRange(text:string,quote:string|undefined):readonly[number,number]|null{
 if(!quote?.trim())return null;
 const target=quote.replace(/\s/gu,''),characters:string[]=[],positions:number[]=[];
 for(let i=0;i<text.length;i++){if(!/\s/u.test(text[i]!)){characters.push(text[i]!);positions.push(i);}}
 const plain=characters.join(''),at=plain.indexOf(target);
 return at<0||plain.indexOf(target,at+1)!==-1?null:[positions[at]!,positions[at+target.length-1]!+1];
}
export function HighlightedText({text,range}:{text:string;range:readonly[number,number]|null}){
 return range===null?<>{text}</>:<>{text.slice(0,range[0])}<mark>{text.slice(...range)}</mark>{text.slice(range[1])}</>;
}
