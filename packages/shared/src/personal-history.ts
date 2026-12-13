export function isPersonalHistoryQuestion(text:string){
  const match=/(?:问过|问了|询问过|提过哪些问题|提问记录|历史问题|历史提问)/u.exec(text.trim());
  if(!match||match.index>24)return false;
  return text.trim().slice(0,match.index)
    .replace(/帮我|查一下|查找|看看|回顾|列出|搜索|显示|查看|给我|最近|刚才|之前|本周|这周|上周|昨天|今天|曾经|有没有|请|查|我|的|都|还|\s/gu,'')==='';
}

interface HistoryOptions {timeZone?:string;defaultDays?:number}
export interface PersonalHistoryFilter {q:string;from?:string;until?:string}

/** Convert a calendar boundary in the caller's timezone to an absolute timestamp. */
function localBoundary(day:number, formatter:Intl.DateTimeFormat){
  let instant=day;
  for(let i=0;i<3;i++){
    const parts=Object.fromEntries(formatter.formatToParts(instant).map(part=>[part.type,part.value]));
    const represented=Date.UTC(+parts.year!,+parts.month!-1,+parts.day!,+parts.hour!,+parts.minute!,+parts.second!);
    const correction=day-represented;
    if(!correction)break;
    instant+=correction;
  }
  return new Date(instant).toISOString();
}

export function personalHistoryFilter(search:string,now=new Date(),options:HistoryOptions={}):PersonalHistoryFilter{
  let keyword=search.trim();
  const period=keyword.match(/今天|昨天|上周|本周|这周/u);
  const bounds:{from?:string;until?:string}={};
  const days=options.defaultDays;
  if(period||days&&Number.isInteger(days)&&days>0){
    const formatter=new Intl.DateTimeFormat('en-GB',{timeZone:options.timeZone??'Asia/Shanghai',
      year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
    const parts=Object.fromEntries(formatter.formatToParts(now).map(part=>[part.type,part.value]));
    const today=Date.UTC(+parts.year!,+parts.month!-1,+parts.day!),oneDay=86400000;
    let first=today,length=1;
    if(period?.[0].endsWith('周')){
      first=today-((new Date(today).getUTCDay()+6)%7+(period[0]==='上周'?7:0))*oneDay;
      length=7;
    }else if(period?.[0]==='昨天')first-=oneDay;
    else if(!period&&days){length=days;first-=(days-1)*oneDay;}
    bounds.from=localBoundary(first,formatter);bounds.until=localBoundary(first+length*oneDay,formatter);
    if(period)keyword=keyword.replace(period[0],'');
  }
  if(isPersonalHistoryQuestion(search)){
    keyword=keyword.replace(/^.*?(?:问过|问了|询问过|提过哪些问题|提问记录|历史问题|历史提问)/u,'')
      .replace(/^(?:的|都|什么|哪些|有|和|关于|与)+/u,'').replace(/(?:有关的?|相关的?|的)?(?:问题|记录|内容|什么)?[呢吗？?。！!]*$/u,'').trim();
  }
  return {q:keyword,...bounds};
}
