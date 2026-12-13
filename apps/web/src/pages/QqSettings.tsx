import {useEffect, useState, type FormEvent} from 'react';
import type {KnowledgeSourceSummary} from '@knowpilot/shared';
import {apiGet, apiPatch, apiPost, apiPut, isAbort} from '../api.ts';
import {PageTitle} from '../components/PageTitle.tsx';
import {listKnowledgeSources} from '../components/knowledge/list-knowledge-sources.ts';

const gatewayLabels = {connecting:'连接中', connected:'已连接', retrying:'等待重连', stopped:'未连接'};
type Transport = 'websocket' | 'webhook';
type Channel = {
  id:string; name:string; appId:string; transport:Transport; gatewayStatus?:keyof typeof gatewayLabels;
  enabled:boolean; outboundEnabled:boolean; publicUrl:string|null; urlsApproved:boolean; revision:number;
};
type Group = {channelId:string; groupOpenId:string; sourceIds:string[]; enabled:boolean; revision:number};
type State = {
  canManage:boolean; channels:Channel[]; groups:Group[]; candidates:{channelId:string;groupOpenId:string;lastSeenAt:string}[];
  bindings:{channelId:string;platformSuffix:string;active:boolean}[];
  challenges:{id:string;channelId:string;candidateSuffix:string|null}[];
};
type Run = (operation:()=>Promise<unknown>, message:string)=>Promise<void>;
const empty:State = {canManage:false, channels:[], groups:[], candidates:[], bindings:[], challenges:[]};

function ConnectionSettings({channel, busy, run}:{channel:Channel; busy:boolean; run:Run}) {
  const [transport, setTransport] = useState(channel.transport);
  function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(()=>apiPatch('/api/v2/qq/channels/'+channel.id, {
      transport, enabled:form.has('enabled'), outboundEnabled:form.has('outbound'),
      publicUrl:transport==='webhook' ? String(form.get('publicUrl')??'').trim()||null : channel.publicUrl,
      urlsApproved:transport==='webhook' ? form.has('urls') : channel.urlsApproved, expectedRevision:channel.revision,
    }), '连接设置已保存。');
  }
  return <form onSubmit={save}>
    <label className="kp-field">接入方式<select value={transport} onChange={e=>setTransport(e.target.value as Transport)}>
      <option value="websocket">WebSocket · 本地单群</option><option value="webhook">Webhook · HTTPS 回调</option>
    </select></label>
    {transport==='websocket'
      ? <p className="dim">在 QQ 开放平台选择 WebSocket，将机器人添加到目标群，允许接收群内 @ 消息。</p>
      : <><p>回调路径 <code>/api/qq/{channel.id}/events</code></p>
        <label className="kp-field">站内 HTTPS 根地址（可选）<input name="publicUrl" type="url" defaultValue={channel.publicUrl??''}/></label>
        <label className="kp-check"><input name="urls" type="checkbox" defaultChecked={channel.urlsApproved}/>该域名已通过 QQ 消息 URL 准入，允许附带登录回链</label></>}
    <label className="kp-check"><input name="enabled" type="checkbox" defaultChecked={channel.enabled}/>启用消息接收</label>
    <label className="kp-check"><input name="outbound" type="checkbox" defaultChecked={channel.outboundEnabled}/>允许机器人回复提问</label>
    <button className="btn" disabled={busy}>保存连接设置</button>
  </form>;
}

function GroupSettings({channel, data, sources, busy, run}:{
  channel:Channel; data:State; sources:KnowledgeSourceSummary[]; busy:boolean; run:Run;
}) {
  const groups = data.groups.filter(group=>group.channelId===channel.id);
  const active = groups.find(group=>group.enabled);
  const [groupId, setGroupId] = useState(active?.groupOpenId??'');
  const group = groups.find(item=>item.groupOpenId===groupId);
  const local = channel.transport==='websocket';
  const recent = new Map(data.candidates.filter(item=>item.channelId===channel.id)
    .map(item=>[item.groupOpenId, new Date(item.lastSeenAt).toLocaleString()]));
  const candidates = [...new Set([...recent.keys(), ...groups.map(item=>item.groupOpenId)])];
  function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(()=>apiPut('/api/v2/qq/channels/'+channel.id+'/groups',{
      groupOpenId:groupId, sourceIds:form.getAll('sourceId').map(String),
      enabled:form.has('allowGroup'), expectedRevision:group?.revision??0,
    }), '群资料范围已保存。');
  }
  return <section><h3>群资料白名单</h3>
    {local && <p>在目标群 @ 一次机器人，然后点「刷新状态」，按最近收到 @ 的时间核对目标群。每个本地渠道可启用一个群。</p>}
    <label className="kp-field">目标群 OpenID
      {local ? <select value={groupId} onChange={e=>setGroupId(e.target.value)}>
        <option value="">选择收到 @ 的群</option>
        {candidates.map(id=><option key={id} value={id}>{id}{recent.has(id)?' · '+recent.get(id):''}{id===active?.groupOpenId?'（已启用）':''}</option>)}
      </select> : <input list={'qq-groups-'+channel.id} value={groupId} onChange={e=>setGroupId(e.target.value.trim())}/>}
    </label>
    {!local && <datalist id={'qq-groups-'+channel.id}>{groups.map(item=><option key={item.groupOpenId} value={item.groupOpenId}/>)}</datalist>}
    {groupId && <form key={groupId+':'+(group?.revision??0)} onSubmit={save}>
      <fieldset className="source-picker"><legend>允许在群内引用的资料</legend>
        {sources.length===0 && <p>请先在资料库共享一份已可检索的文档。</p>}
        {sources.map(source=><label key={source.id}>
          <input name="sourceId" type="checkbox" value={source.id} defaultChecked={group?.sourceIds.includes(source.id)}/>
          <span>{source.title}<small>版本 {source.revision}</small></span>
        </label>)}
      </fieldset>
      <label className="kp-check"><input name="allowGroup" type="checkbox" defaultChecked={group?.enabled}/>
        允许本群所有成员直接 @ 机器人查询所选文档
      </label>
      <button className="btn primary" disabled={busy}>保存群范围</button>
    </form>}
  </section>;
}

export function QqSettings() {
  const [data, setData] = useState<State>(empty);
  const isAdmin = data.canManage;
  const [sources, setSources] = useState<KnowledgeSourceSummary[]>([]);
  const [deliveries, setDeliveries] = useState<{id:string;status:string;errorCode:string|null}[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState<{command:string;channelId:string}>();
  const [confirmId, setConfirmId] = useState('');
  async function load(signal:AbortSignal) {
    const [channels,history] = await Promise.all([
      apiGet<State>('/api/v2/qq/channels',signal),
      apiGet<{deliveries:typeof deliveries}>('/api/v2/qq/deliveries',signal),
    ]);
    const library = channels.canManage ? await listKnowledgeSources(signal,'published') : [];
    signal.throwIfAborted();
    setData(channels); setSources(library.filter(s=>s.kind==='document'&&s.visibility==='workspace'&&s.state==='published'&&s.grounded));
    setDeliveries(history.deliveries);
  }
  useEffect(()=>{
    const ctrl = new AbortController();
    void load(ctrl.signal).catch(e=>{if(!isAbort(e)) setError(e.message);});
    return ()=>ctrl.abort();
  },[]);
  const run:Run = async (operation,message)=>{
    setBusy(true); setError(''); setNotice('');
    try { await operation(); await load(new AbortController().signal); setNotice(message); }
    catch(e) { if(!isAbort(e)) setError((e as Error).message); }
    finally { setBusy(false); }
  };
  function create(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget, form = new FormData(element);
    void run(async()=>{
      await apiPost('/api/v2/qq/channels',{name:form.get('name'),appId:form.get('appId'),secret:form.get('secret'),transport:'websocket'});
      element.reset();
    },'渠道已保存，请在下方启用消息接收。');
  }
  const statuses:Record<string,string> = {sent:'已发送',unknown:'投递待核实',failed:'发送失败',prepared:'已准备',sending:'发送中'};
  return <section className="knowledge-main">
    <header className="kp-page-heading"><div><PageTitle icon="config">QQ 机器人</PageTitle>
      <p>群内 @ 可查询本群获准的文档。绑定 QQ 后，可通过 Webhook 私聊查询自己的可见资料与台账。</p></div>
      <button className="btn" disabled={busy} onClick={()=>void run(()=>Promise.resolve(),'已刷新状态。')}>刷新状态</button>
    </header>
    {error&&<p className="kp-error" role="alert">{error}</p>}
    {notice&&<p className="kp-success" role="status">{notice}</p>}
    {!data.channels.length&&!error&&<p>尚未配置 QQ 官方机器人。</p>}
    {isAdmin&&<section className="kp-settings-section"><h2>添加官方渠道</h2><form onSubmit={create}>
      <div className="kp-two-cols"><label className="kp-field">渠道名称<input name="name" required maxLength={100}/></label>
        <label className="kp-field">AppID<input name="appId" required inputMode="numeric"/></label></div>
      <label className="kp-field">AppSecret<input name="secret" type="password" required autoComplete="new-password"/></label>
      <button className="btn primary" disabled={busy}>保存本地 WebSocket 渠道</button>
    </form></section>}
    {data.channels.map(channel=><section key={channel.id} className="kp-settings-section">
      <h2>{channel.name}</h2><dl className="consent-summary">
        <dt>AppID</dt><dd>{channel.appId}</dd><dt>接收方式</dt><dd>{channel.transport==='websocket'?'WebSocket · '+gatewayLabels[channel.gatewayStatus??'stopped']:'Webhook'}</dd>
        <dt>被动回复</dt><dd>{channel.enabled&&channel.outboundEnabled?'已启用':'关闭'}</dd>
      </dl>
      {isAdmin&&<ConnectionSettings key={channel.revision} channel={channel} busy={busy} run={run}/>}
      {isAdmin&&<GroupSettings key={channel.transport} channel={channel} data={data} sources={sources} busy={busy} run={run}/>}
      {channel.transport==='webhook'&&<><h3>我的 QQ 身份</h3><p>绑定后可私聊机器人提问。30 分钟内发「追问：…」可接着查询同一件事。</p>
        {data.bindings.filter(b=>b.channelId===channel.id&&b.active).map(b=><p key={b.channelId}>已绑定，标识末 6 位 {b.platformSuffix} <button className="btn" disabled={busy} onClick={()=>void run(()=>apiPost('/api/v2/qq/channels/'+channel.id+'/unbind',{}),'已解绑。')}>解绑</button></p>)}
        <button className="btn" disabled={busy} onClick={()=>void run(async()=>{
          const result=await apiPost<{command:string}>('/api/v2/qq/channels/'+channel.id+'/bind-challenge',{});
          setChallenge({...result,channelId:channel.id}); setConfirmId('');
        },'绑定码 10 分钟内有效。')}>获取一次性绑定码</button>
        {challenge?.channelId===channel.id&&<p>私聊机器人发送 <code>{challenge.command}</code>，然后刷新本页确认身份。</p>}
        {data.challenges.filter(c=>c.channelId===channel.id&&c.candidateSuffix).map(c=><div key={c.id}>
          <p>已收到 QQ 身份，标识末 6 位 {c.candidateSuffix}</p>
          <label className="kp-check"><input type="checkbox" checked={confirmId===c.id} onChange={e=>setConfirmId(e.target.checked?c.id:'')}/>我确认这是本人的 QQ，允许发送本人获准资料的回答到该 QQ 私聊。</label>
          <button className="btn primary" disabled={busy||confirmId!==c.id} onClick={()=>void run(()=>apiPost('/api/v2/qq/bindings/confirm',{challengeId:c.id,confirmed:true}),'已完成身份绑定。')}>确认身份及私聊投递权限</button>
        </div>)}
      </>}
    </section>)}
    <section className="kp-settings-section"><h2>投递回执</h2>
      {deliveries.length?<div className="kp-table-scroll"><table><thead><tr><th>回执</th><th>状态</th><th>提示</th></tr></thead>
        <tbody>{deliveries.map(d=><tr key={d.id}><td><a href={'/workbench?receipt='+d.id}>{d.id.slice(0,8)}</a></td><td>{statuses[d.status]??d.status}</td><td>{d.errorCode??'—'}</td></tr>)}</tbody>
      </table></div>:<p>暂无投递记录。</p>}
    </section>
  </section>;
}
