import type { AuthUser, ListWorkspacesResponse, MeResponse, Permission, Role } from '@knowpilot/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ApiError, apiGet, apiPost, isAbort, toApiError } from './api.ts';
import { forgetAskSession } from './ask-storage.ts';
import { ErrorNotice } from './components/ErrorNotice.tsx';
import { ForbiddenPage } from './pages/ForbiddenPage.tsx';
import { rememberWorkspace, selectedWorkspace } from './workspace-selection.ts';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous' | 'unavailable';

interface AuthState {
  status: AuthStatus;
  user: AuthUser | null;
  permissions: readonly Permission[];
  workspaces: ListWorkspacesResponse['workspaces'] | null;
  startupError?: ApiError;
}

interface AuthContextValue extends AuthState {
  can: (permission: Permission) => boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const ANONYMOUS: AuthState = { status: 'anonymous', user: null, permissions: [], workspaces: null };
const AuthContext = createContext<AuthContextValue | null>(null);
const probe = { noAuthRedirect: true };

async function readSession(signal: AbortSignal): Promise<AuthState> {
  let workspaces: AuthState['workspaces'] = null;
  try {
    const data = await apiGet<ListWorkspacesResponse>('/api/v2/workspaces', signal, probe);
    signal.throwIfAborted();
    const previous = selectedWorkspace();
    const current = data.workspaces.find(w => w.id === previous)
      ?? data.workspaces.find(w => w.id === data.legacyWorkspaceId)
      ?? data.workspaces[0];
    rememberWorkspace(current?.id);
    workspaces = data.workspaces;
  } catch (error) {
    if (isAbort(error) || (error instanceof ApiError && error.status === 401)) throw error;
    // Keep the selected workspace on transient failures; v1-only installations still support /me.
  }

  const me = await apiGet<MeResponse>('/api/v1/auth/me', signal, probe);
  signal.throwIfAborted();
  return { status: 'authenticated', user: me.user, permissions: me.permissions, workspaces };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ ...ANONYMOUS, status: 'loading' });
  const activeRead = useRef<AbortController | null>(null);
  const beginRead = useCallback(() => {
    activeRead.current?.abort();
    const controller = new AbortController();
    activeRead.current = controller;
    return controller.signal;
  }, []);
  const clearSession = useCallback(() => {
    activeRead.current?.abort();
    forgetAskSession();
    rememberWorkspace(undefined);
    setState(ANONYMOUS);
  }, []);

  useEffect(() => {
    const signal = beginRead();
    void readSession(signal).then(session => {
      if (!signal.aborted) setState(session);
    }).catch(error => {
      if (signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) clearSession();
      else setState({ ...ANONYMOUS, status: 'unavailable', startupError: toApiError(error) });
    });
    return () => activeRead.current?.abort();
  }, [beginRead, clearSession]);

  const login = useCallback(async (username: string, password: string) => {
    const signal = beginRead();
    await apiPost('/api/v1/auth/login', { username, password }, signal);
    const session = await readSession(signal);
    signal.throwIfAborted();
    setState(session);
  }, [beginRead]);

  const logout = useCallback(async () => {
    await apiPost('/api/v1/auth/logout', {});
    clearSession();
  }, [clearSession]);

  const refresh = useCallback(async () => {
    const signal = beginRead();
    try {
      const me = await apiGet<MeResponse>('/api/v1/auth/me', signal, probe);
      if (signal.aborted) return;
      if (me.user.id !== state.user?.id) {
        // A different tab changed the account cookie. Discard this page's previous account state.
        clearSession();
        window.location.replace('/');
        return;
      }
      setState(current => ({ ...current, user: me.user, permissions: me.permissions }));
    } catch (error) {
      if (!signal.aborted && error instanceof ApiError && error.status === 401) clearSession();
    }
  }, [beginRead, clearSession, state.user?.id]);

  const value = useMemo<AuthContextValue>(() => ({
    ...state, can: permission => state.permissions.includes(permission), login, logout, refresh,
  }), [state, login, logout, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx === null) throw new Error('useAuth 必须在 <AuthProvider> 之内使用（见 main.tsx）。');
  return ctx;
}

export const ADMIN_ENTRY_PERMISSIONS: readonly Permission[] = [
  'users.manage',
  'usage.read.all',
  'patrol.manage',
  'system.config',
];

/**
 * 角色的中文名。放在这里而不是各页面各写一份 —— 侧栏与 403 页都要显示它，
 * 两处各写一份的结果是"管理员"和"管理员（admin）"这种不一致。
 */
const ROLE_LABELS: Record<Role, string> = { admin: '管理员', mentor: '导师', member: '成员' };

export function roleLabel(role: Role): string {
  return ROLE_LABELS[role];
}

/** 探测会话期间的占位。什么都不显示会让人以为页面坏了。 */
function CheckingSession() {
  return (
    <div className="auth-gate">
      <p className="dim" style={{ margin: 0 }}>
        正在确认登录状态…
      </p>
    </div>
  );
}

export function SessionUnavailable() {
  const { startupError } = useAuth();
  return <main className="auth-gate"><section className="auth-card" role="alert">
    <h1 className="auth-heading">暂时无法确认登录状态</h1>
    {startupError && <ErrorNotice error={startupError} />}
    <button type="button" className="btn" onClick={() => window.location.reload()}>重新检查</button>
  </section></main>;
}

/**
 * 要求已登录。包住整个用户区（Layout）。
 *
 * 【为什么把待跳转的地址放进查询串】用户点开的是一个深链接、或从收藏夹
 *   进来的，登录后应当回到那里，而不是一律回首页。
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <CheckingSession />;
  if (status === 'unavailable') return <SessionUnavailable />;
  if (status === 'anonymous') {
    const next = location.pathname + location.search + location.hash;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return <>{children}</>;
}

/**
 * 要求某个权限点。包住管理区路由。
 *
 * 【为什么无权限时显示 403 页，而不是把入口藏起来】
 *   藏起来的话，用户从别处（文档、同事给的链接、浏览器历史）走到这一页时
 *   看到的是"正常页面但不该进来"或者干脆被重定向回首页 ——
 *   两种都无法自查，只能来问开发。明确的 403 至少回答了
 *   "是权限不够，不是你操作错了"。侧栏仍然是按权限过滤的，
 *   但那是**便利**，不是边界；边界在服务端。
 */
export function RequirePermission({
  permission,
  children,
}: {
  permission: Permission;
  children: ReactNode;
}) {
  const { can } = useAuth();
  if (!can(permission)) return <ForbiddenPage needed={`权限点 ${permission}`} />;
  return <>{children}</>;
}

/**
 * 需要若干权限点里的**任意一个**。
 *
 * 【为什么需要它】「管理概览」没有单一对应的权限点 —— 它给"有任一管理能力的人"
 *   看，而不是某一件具体的事。硬给它挑一个权限点（比如 system.config）会变成
 *   一个假的依赖：将来加了第四种管理能力，概览页的准入条件却被写成与它无关。
 */
export function RequireAnyPermission({
  permissions,
  children,
}: {
  permissions: readonly Permission[];
  children: ReactNode;
}) {
  const { can } = useAuth();
  if (!permissions.some((p) => can(p))) {
    return <ForbiddenPage needed={`以下权限中的任意一个：${permissions.join(' / ')}`} />;
  }
  return <>{children}</>;
}
