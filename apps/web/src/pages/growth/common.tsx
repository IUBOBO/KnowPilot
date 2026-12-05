import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { GrowthPerson } from '@knowpilot/shared';
import { apiGet, isAbort, toApiError } from '../../api.ts';
import { SearchChoice } from '../../components/SearchChoice.tsx';
import { NavIcon, type NavIconName } from '../../nav-icons.tsx';
export const base = '/api/v1/growth';
export const personUrl = (id: string) => base + '/people/' + encodeURIComponent(id);
export const day = (date: string) => date.slice(5, 10).split('-').map(Number).join('月') + '日';
export function useRead<T>(url: string, revision = 0) {
  const [state, set] = useState<{ url: string; data?: T; error?: string }>();
  const [nonce, reload] = useState(0);
  useEffect(() => {
    const ac = new AbortController();
    apiGet<T>(url, ac.signal)
      .then((data) => {
        if (!ac.signal.aborted) set({ url, data });
      })
      .catch((e) => {
        if (!isAbort(e) && !ac.signal.aborted) set({ url, error: toApiError(e).message });
      });
    return () => ac.abort();
  }, [url, revision, nonce]);
  return {
    data: state?.url === url ? state.data : undefined,
    error: state?.url === url ? state.error : undefined,
    reload: () => reload((n) => n + 1),
  };
}
export function useAction() {
  const lock = useRef(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(toApiError(e).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run, clear: () => setError('') };
}
export function Notice({ message, retry }: { message?: string | undefined; retry?: () => void }) {
  return message ? (
    <p className="gr-error" role="alert">
      {message} {retry && <button onClick={retry}>重试</button>}
    </p>
  ) : null;
}
export function SourceLink({ href, children }: { href: string; children: ReactNode }) {
  if (href.startsWith('/') && !href.startsWith('//') && !href.startsWith('/api/')) {
    return <Link to={href}>{children}</Link>;
  }
  return <a href={href}>{children}</a>;
}
export function Card({
  title,
  icon,
  children,
  className = '',
}: {
  title: string;
  icon: NavIconName;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={'card gr-card ' + className}>
      <h2>
        <NavIcon name={icon} />
        {title}
      </h2>
      {children}
    </section>
  );
}
export function PersonPicker({
  people,
  value,
  onChange,
}: {
  people: GrowthPerson[];
  value: string;
  onChange: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const p = people.find((p) => p.id === value);
  const names = new Map<string, number>();
  for (const person of people) names.set(person.name,(names.get(person.name) ?? 0)+1);
  const labelFor = (person: GrowthPerson) => (names.get(person.name) ?? 0) > 1
    ? person.name + ' · ' + (person.studentNo ?? person.id.slice(-6)) : person.name;
  const search = query.trim().toLowerCase();
  const options = people.filter(person => [person.name,person.studentNo].some(text => text?.toLowerCase().includes(search)))
    .map(person => ({ value:person.id, label:labelFor(person) }));
  return (
    <div className="gr-person">
      <SearchChoice label="选择学生" placeholder="搜索姓名或学号" value={value}
        selectedLabel={p ? labelFor(p) : ''} options={options} query={query}
        onQuery={setQuery} onSelect={onChange} />
      <span className="dim">
        {[p?.grade ? p.grade + '级' + (p.degree ?? '') : '', p?.direction].filter(Boolean).join(' · ')}
      </span>
    </div>
  );
}
