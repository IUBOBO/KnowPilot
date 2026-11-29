import { useState } from 'react';
import type { MeetingAccessChange, MeetingGroupConfiguration } from '@knowpilot/shared';

export function GroupAccess({ config, submit, busy }: {
  config: MeetingGroupConfiguration; submit: (c: MeetingAccessChange) => void; busy: boolean;
}) {
  const [kind, setKind] = useState<MeetingAccessChange['kind']>('membership');
  const [first,setFirst] = useState('');
  const [second,setSecond] = useState('');
  const people = config.users.filter(u=>kind==='membership' || (u.member && (kind!=='mentorship'||u.role==='mentor')));
  const selected = people.find(u=>u.id===first) ?? people[0];
  const choices = kind==='manager' ? config.series.map(s=>({id:s.id,name:s.title})) :
    config.users.filter(u=>u.member && u.role==='member');
  const target = choices.find(u=>u.id===second) ?? choices[0];
  const needsTarget = kind==='manager'||kind==='mentorship';
  const enabled = selected && (kind==='membership' ? selected.member : kind==='series-creator' ? selected.creator :
    kind==='manager' ? config.managers.some(m=>m.series===target?.id&&m.user===selected.id) :
    config.mentors.some(m=>m.mentor===selected.id&&m.student===target?.id));
  function change() {
    if(!selected) return;
    const userId=selected.id;
    if(kind==='membership'||kind==='series-creator') submit({kind,userId,enabled:!enabled});
    else if(target && kind==='manager') submit({kind,seriesId:target.id,userId,enabled:!enabled});
    else if(target && kind==='mentorship') submit({kind,studentId:target.id,mentorId:userId,enabled:!enabled});
  }
  return <fieldset disabled={busy}><legend>小组成员与授权</legend>
    <label>授权类型 <select value={kind} onChange={e=>setKind(e.target.value as typeof kind)}>
      <option value="membership">小组成员</option><option value="series-creator">创建系列</option>
      <option value="mentorship">指导关系</option><option value="manager">系列负责人</option>
    </select></label>{' '}
    <label>{kind==='mentorship'?'导师':'用户'} <select aria-label={kind==='mentorship'?'导师':'用户'} value={selected?.id??''} onChange={e=>setFirst(e.target.value)}>
      {people.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select></label>{' '}
    {needsTarget && <label>{kind==='manager'?'系列':'学生'} <select value={target?.id??''} onChange={e=>setSecond(e.target.value)}>
      {choices.map(u=><option value={u.id} key={u.id}>{u.name}</option>)}</select></label>}{' '}
    <button disabled={!selected||(needsTarget&&!target)} onClick={change}>{enabled?'撤销授权':'授予权限'}</button>
    {!people.length && <p>暂无符合条件的成员。</p>}
  </fieldset>;
}
