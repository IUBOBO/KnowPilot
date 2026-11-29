import { AppError, type MeetingWallClock } from '@knowpilot/shared';

const DAY = 86400000;
export function invalid(message: string): never { throw new AppError('invalid_argument', message); }
function stamp(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) invalid('日期须为 YYYY-MM-DD。');
  const t = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== date || date < '1900-01-01' || date > '9998-12-31') invalid('无效的日历日期。');
  return t;
}
function formatter(zone: string): Intl.DateTimeFormat {
  if (!zone || zone.length > 100 || /^[+-]/.test(zone)) invalid('请输入 IANA 时区。');
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second:'2-digit' });
  } catch { return invalid('无法识别这个 IANA 时区。'); }
}
function parts(fmt: Intl.DateTimeFormat, t: number) {
  const p = Object.fromEntries(fmt.formatToParts(t).map(item => [item.type, item.value]));
  return { date: p.year+'-'+p.month+'-'+p.day, time: p.hour+':'+p.minute+':'+p.second };
}
export function wallClock(body: Record<string, unknown>): MeetingWallClock {
  const { anchorDate, localTime, timeZone } = body;
  if (typeof anchorDate !== 'string' || typeof localTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(localTime) || typeof timeZone !== 'string') invalid('请提供日期、当地时间和 IANA 时区。');
  stamp(anchorDate);
  formatter(timeZone);
  return { anchorDate, localTime, timeZone };
}
// Offset candidates on either side cover normal instants, DST transitions, and whole-date skips.
// Overlap: choose the earlier instant. Gap: advance by the transition's offset change.
export function occurrenceAt(rule: MeetingWallClock, offset: number): string {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 220000) invalid('无效的周期序号。');
  const wall = stamp(rule.anchorDate) + offset * 14 * DAY + Number(rule.localTime.slice(0,2))*3600000 + Number(rule.localTime.slice(3))*60000;
  const fmt = formatter(rule.timeZone);
  const asWall = (t: number) => { const p=parts(fmt,t); return Date.parse(p.date+'T'+p.time+'Z'); };
  const offsets = new Set([-2,0,2].map(days => {const t=wall+days*DAY; return asWall(t)-t;}));
  const candidates = [...offsets].map(delta => wall-delta).map(t => ({t, difference:asWall(t)-wall}))
    .filter(x => x.difference>=0).sort((a,b)=>a.difference-b.difference || a.t-b.t);
  if (!candidates[0]) invalid('无法换算当地组会时间。');
  return new Date(candidates[0].t).toISOString();
}
export function activeOffset(rule: MeetingWallClock, now: Date): number {
  const localDate=parts(formatter(rule.timeZone),now.getTime()).date;
  return Math.max(0,Math.floor((stamp(localDate)-stamp(rule.anchorDate))/(14*DAY)));
}
