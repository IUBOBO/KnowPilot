import { useState, type FormEvent } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { SessionUnavailable, useAuth } from '../auth.tsx';
import { ApiError } from '../api.ts';
import { ErrorNotice } from '../components/ErrorNotice.tsx';

function returnPath(raw: string | null) {
  if (!raw?.startsWith('/')) return '/';
  try {
    const url = new URL(raw, window.location.origin);
    if (url.origin === window.location.origin && !url.pathname.startsWith('//') && !/^\/login\/?$/i.test(url.pathname)) {
      return url.pathname + url.search + url.hash;
    }
  } catch { /* An invalid bookmark opens the workspace home. */ }
  return '/';
}

export function LoginPage() {
  const { status, login } = useAuth();
  const [params] = useSearchParams();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const rejected = error instanceof ApiError && error.body.error.code === 'unauthenticated';

  if (status === 'unavailable') return <SessionUnavailable />;
  if (status === 'authenticated') return <Navigate to={returnPath(params.get('next'))} replace />;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!username.trim() || !password) {
      setError(new Error('请填写用户名与密码。'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-gate">
      <form className="auth-card" onSubmit={onSubmit}>
        <header className="auth-header">
          <div className="auth-brand">
            <img className="brand-logo" src="/brand-mark.svg" alt="" width={34} height={34} />
            <span className="brand">KnowPilot</span>
          </div>
          <h1 className="auth-heading">登录工作区</h1>
        </header>
        {status === 'loading' ? <p role="status">正在确认登录状态…</p> : (
          <>
            <label className="field">
              <span>用户名</span>
              <input type="text" autoComplete="username" placeholder="请输入用户名"
                aria-invalid={rejected || undefined} aria-describedby={rejected ? 'login-error' : undefined}
                value={username} disabled={busy} onChange={(e) => { setUsername(e.target.value); setError(null); }} />
            </label>
            <div className="field">
              <label htmlFor="login-password">密码</label>
              <span className="password-control">
                <input id="login-password" type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password" placeholder="请输入密码"
                  aria-invalid={rejected || undefined} aria-describedby={rejected ? 'login-error' : undefined}
                  value={password} disabled={busy} onChange={(e) => { setPassword(e.target.value); setError(null); }} />
                <button type="button" className="password-visibility" disabled={busy}
                  onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? '隐藏密码' : '显示密码'}>
                  {showPassword ? '隐藏' : '显示'}
                </button>
              </span>
            </div>
            {error !== null && (
              <div role="alert">
                {rejected ? (
                  <div className="notice err">
                    <p id="login-error" className="notice-body">用户名或密码不正确，请检查后重新登录。</p>
                    <details><summary>查看错误详情</summary><span className="mono">请求 ID：{error.body.error.requestId}</span></details>
                  </div>
                ) : error instanceof ApiError ? <ErrorNotice error={error} /> : (
                  <p className="notice err">{error instanceof Error ? error.message : String(error)}</p>
                )}
              </div>
            )}
            <button type="submit" className="auth-submit" disabled={busy}>{busy ? '登录中…' : '登录'}</button>
            <p className="auth-foot">忘记密码？请联系管理员重置。</p>
          </>
        )}
      </form>
    </main>
  );
}
