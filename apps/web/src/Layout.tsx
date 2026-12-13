import { DocumentUploads } from './components/DocumentUploads.tsx';
import {Button,Hint,IconButton} from './components/ui/controls.tsx';
import {Modal} from './components/Modal.tsx';
import {ChatNavigation,showsResearch} from './components/knowledge/ChatNavigation.tsx';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import type { Permission } from '@knowpilot/shared';
import { useTheme } from './theme.ts';
import { NavIcon, type NavIconName } from './nav-icons.tsx';
import { CommandPalette, type PalettePage } from './components/CommandPalette.tsx';
import { ADMIN_ENTRY_PERMISSIONS, roleLabel, useAuth } from './auth.tsx';
import { toApiError } from './api.ts';
import { readNoteSearchState, type AskActivity, type NoteSearchState } from './ask-session.ts';

const AskPage = lazy(() => import('./pages/AskPage.tsx').then((m) => ({ default: m.AskPage })));
const ASK_ACTIVITY_LABELS = { running: '查询中', answered: '有新回答', failed: '查询未完成' } as const;

interface NavEntry {
  to: string;
  label: string;
  icon: NavIconName;
  end?: boolean;
  /**
   * 看到这一项需要的权限点。**缺省 = 所有登录用户都能看到**。
   *
   * ⚠️ 过滤导航只是**便利**，不是边界：真正的边界在服务端的权限闸门
   * （auth/routes.ts 的 ROUTE_PERMISSIONS）。藏起入口唯一的作用是别让用户
   * 一路点进去撞 403；但它挡不住任何人直接输地址 —— 那正是服务端要管的。
   */
  permission?: Permission;
  /**
   * 持有其中任意一个即可见。给"管理概览"这种没有单一权限点的入口用。
   * 与 `permission` 同时给时以本字段为准。
   */
  anyOf?: readonly Permission[];
}

interface NavGroup {
  title: string;
  items: readonly NavEntry[];
}

interface SidebarGroup extends NavGroup {
  id: 'admin' | 'ledger';
  icon: NavIconName;
  label?: string;
}

function readGroupPreference(group: SidebarGroup): boolean | undefined {
  try {
    const value = localStorage.getItem(`knowpilot.nav.${group.id}.open.v1`);
    if (value === 'true' || value === 'false') return value === 'true';
    if (group.id === 'admin') {
      const previous: unknown = JSON.parse(localStorage.getItem('knowpilot.nav.collapsed.v3') ?? 'null');
      if (Array.isArray(previous)) return !previous.includes(group.title);
    }
  } catch { /* With storage disabled, use the current page as the default. */ }
}

/**
 * 这一项是不是"当前这一页"。
 *
 * 【为什么不直接用 NavLink 的 isActive】那是渲染时的回调，拿不到外面来；
 *   而这里要判断的是"**组**里有没有当前页"，得在渲染 NavLink 之前就知道。
 *   判据与 NavLink 保持一致：`end` 只认全等，否则认前缀（`/datasets` 带了
 *   `end`，所以停在 `/datasets/upload` 时它不算当前页 —— 与它自己不亮是同一回事）。
 */
function matchesPath(item: NavEntry, pathname: string): boolean {
  if (item.end === true) return pathname === item.to;
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}

/**
 * 这一项在不在当前用户的导航里。
 *
 * 【为什么抽出来】⌘K 面板与侧栏必须给出**同一份**页面清单。两处各写一遍
 * 权限判断，某天一侧加了新权限点、另一侧忘了，面板就会把人送进 403 ——
 * 而侧栏看起来完全正常。
 */
function canSeeNavItem(item: NavEntry, can: (permission: Permission) => boolean): boolean {
  if (item.anyOf !== undefined) return item.anyOf.some((p) => can(p));
  if (item.permission !== undefined) return can(item.permission);
  return true;
}

/** 面板里的页面清单：与侧栏同一套过滤，组标题为空时记作「常用」。 */
function palettePages(
  groups: readonly NavGroup[],
  can: (permission: Permission) => boolean,
): PalettePage[] {
  return groups.flatMap((group) =>
    group.items
      .filter((item) => canSeeNavItem(item, can))
      .map((item) => ({
        to: item.to,
        label: item.label,
        group: group.title === '' ? '常用' : group.title,
      })),
  );
}

const USER_NAV: NavGroup = {title:'',items:[
 {to:'/',label:'首页',icon:'home',end:true},
 {to:'/workbench',label:'知识检索',icon:'ask'},
 {to:'/library',label:'资料库',icon:'docs'},
]};
const SETTINGS_LINKS: readonly NavEntry[] = [
  {to:'/qq-settings',label:'QQ 机器人',icon:'robot'},
  {to:'/me/usage',label:'我的用量',icon:'usage'},
];
const LEDGER_NAV: SidebarGroup = {id:'ledger',title:'记录台账',icon:'submissions',items:[
  {to:'/submissions',label:'投稿进度',icon:'submissions'},
  {to:'/journals',label:'期刊分区',icon:'journals'},
  {to:'/patents',label:'专利',icon:'patents',permission:'patent.read.all'},
  {to:'/theses',label:'学位论文',icon:'theses',permission:'thesis.read'},
  {to:'/people',label:'人员',icon:'users',permission:'people.read'},
  {to:'/imports',label:'Excel 导入',icon:'imports'},
 ]};
const UTILITY_PAGES: readonly NavGroup[] = [
 {title:'资料库',items:[{to:'/datasets',label:'数据资源',icon:'datasets'},{to:'/drafts',label:'方法与经验',icon:'experience'}]},
 {title:'设置',items:SETTINGS_LINKS},
];
const ADMIN_NAV: SidebarGroup = {id:'admin',title:'管理端',label:'平台管理',icon:'admin',items:[
 {to:'/admin',label:'管理概览',icon:'admin',end:true,anyOf:ADMIN_ENTRY_PERMISSIONS},
 {to:'/admin/users',label:'平台账号',icon:'users',permission:'users.manage'},
 {to:'/admin/usage',label:'用量与预算',icon:'usage',permission:'usage.read.all'},
 {to:'/admin/patrol',label:'巡检',icon:'patrol',permission:'patrol.manage'},
 {to:'/admin/feedback',label:'回答反馈',icon:'feedback',permission:'feedback.manage'},
 {to:'/admin/traces',label:'运行记录',icon:'trace',permission:'trace.read.all'},
 {to:'/admin/config',label:'系统配置',icon:'config',permission:'system.config'},
]};
const NAV_GROUPS = [USER_NAV, LEDGER_NAV, ...UTILITY_PAGES, ADMIN_NAV];

/** 组头的那个小箭头：收起时朝右，展开时转 90° 朝下。 */
function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      className={open ? 'nav-chevron open' : 'nav-chevron'}
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 5l7 7-7 7" />
    </svg>
  );
}

function NavigationLink({item, nested = false, askActivity = 'idle'}: {
  item: NavEntry;
  nested?: boolean;
  askActivity?: AskActivity;
}) {
  return (
    <NavLink to={item.to} title={item.label} aria-label={item.label} end={item.end === true}
      className={({isActive}) => `nav-item${nested ? ' nested' : ''}${isActive ? ' active' : ''}`}>
      <NavIcon name={item.icon} />
      <span className="nav-label">{item.label}</span>
      {item.to === '/workbench' && askActivity !== 'idle' &&
        <span className="nav-ask-status" role="status">{ASK_ACTIVITY_LABELS[askActivity]}</span>}
    </NavLink>
  );
}

function NavigationGroup({
  group, can, pathname,
}: {
  group: SidebarGroup;
  can: (permission: Permission) => boolean;
  pathname: string;
}) {
  const [preferredOpen, setPreferredOpen] = useState(() => readGroupPreference(group));
  const items = group.items.filter(item => canSeeNavItem(item, can));
  if (!items.length) return null;
  const hasCurrentPage = items.some(item => matchesPath(item, pathname));
  const open = preferredOpen ?? hasCurrentPage;
  const label = group.label ?? group.title;
  const panelId = `${group.id}-nav-pages`;
  function toggle() {
    setPreferredOpen(!open);
    try { localStorage.setItem(`knowpilot.nav.${group.id}.open.v1`, String(!open)); }
    catch { /* The button still works when local storage is unavailable. */ }
  }
  return (
    <>
      <button type="button" className={'nav-group-toggle' + (hasCurrentPage && !open ? ' active' : '')}
        aria-label={label} title={label} aria-expanded={open} aria-controls={panelId} onClick={toggle}>
        <span className="nav-group-symbol"><NavIcon name={group.icon}/></span>
        <span className="nav-label">{label}</span>
        <Chevron open={open}/>
      </button>
      <div id={panelId} hidden={!open}>
        {items.map(item => <NavigationLink key={item.to} item={item} nested/>)}
      </div>
    </>
  );
}

export function Layout() {
  return <DocumentUploads><WorkspaceLayout /></DocumentUploads>;
}

function WorkspaceLayout() {
  const { can, user, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const themeLabel = theme === 'dark' ? '切换为浅色主题' : '切换为深色主题';
  const logoutLabel = loggingOut ? '正在退出…' : '退出登录';
  async function handleLogout() {
    setLoggingOut(true);
    setLogoutError('');
    try { await logout(); }
    catch (error) { setLogoutError(toApiError(error).body.error.message); }
    finally { setLoggingOut(false); }
  }

  const [navigationOpen,setNavigationOpen]=useState(false);
  const [navigationCompact,setNavigationCompact]=useState(()=>{try{return localStorage.getItem('knowpilot.nav.compact.v1')==='true';}catch{return false;}});
  const navTrigger=useRef<HTMLButtonElement>(null);
  const toggleNavigation=()=>{if(window.matchMedia('(max-width:1199px)').matches){setNavigationOpen(v=>!v);return;}setNavigationCompact(value=>{try{localStorage.setItem('knowpilot.nav.compact.v1',String(!value));}catch{}return !value;});};

  const { pathname, search, state, key } = useLocation();
  const smartPath=pathname==='/workbench';
  const showAsk=smartPath&&showsResearch(new URLSearchParams(search));
  const [askVisited, setAskVisited] = useState(showAsk);
  const [askActivity, setAskActivity] = useState<AskActivity>('idle');
  const [askNoteEntry, setAskNoteEntry] = useState<NoteSearchState>();
  const userId = user?.id;
  useEffect(() => {
    if (showAsk) setAskNoteEntry(readNoteSearchState(state?.noteEntry, userId));
  }, [showAsk, state, userId]);
  const askReturnState = askNoteEntry !== undefined && askNoteEntry.ownerId === userId ? { noteEntry: askNoteEntry } : undefined;

  useEffect(() => {
    if (showAsk) setAskVisited(true);
  }, [showAsk]);
  useEffect(() => {
    if (showAsk && (askActivity === 'answered' || askActivity === 'failed')) setAskActivity('idle');
  }, [askActivity, showAsk]);
  const visibleAskActivity = showAsk && askActivity !== 'running' ? 'idle' : askActivity;

  const activeGroup = NAV_GROUPS.find(group => group.items.some(item => matchesPath(item, pathname)));
  const currentPage = pathname === '/find' ? '全局搜索' : pathname === '/tasks' ? '任务中心'
    : pathname === '/knowledge/notes' ? '研究笔记'
    : pathname.startsWith('/chunk/')
      ? '原文片段'
    : pathname.startsWith('/admin/traces/')
      ? 'Trace 详情'
      : activeGroup?.items
          .filter((item) => matchesPath(item, pathname))
          .sort((a, b) => b.to.length - a.to.length)[0]?.label ?? '页面未找到';

  useEffect(() => { setNavigationOpen(false); }, [key]);

  const navigation = (
    <div className="sidebar-navigation">
      <nav className="primary-navigation" aria-label="工作区">
        {USER_NAV.items.filter(item => canSeeNavItem(item, can)).map(item =>
          <NavigationLink key={item.to} item={item} askActivity={visibleAskActivity}/>)}
        <NavigationGroup group={LEDGER_NAV} can={can} pathname={pathname}/>
      </nav>
      <nav className="account-navigation" aria-label="账号与设置">
        {SETTINGS_LINKS.filter(item => canSeeNavItem(item, can)).map(item =>
          <NavigationLink key={item.to} item={item}/>)}
        <NavigationGroup group={ADMIN_NAV} can={can} pathname={pathname}/>
      </nav>
      <div className="sidebar-footer">
        <Hint label={themeLabel}>
          <Button size="icon" aria-label={themeLabel} onClick={toggle}>
            <NavIcon name={theme === 'dark' ? 'sun' : 'moon'}/>
          </Button>
        </Hint>
        <Hint label={logoutLabel}>
          <Button size="icon" aria-label={logoutLabel} onClick={handleLogout} loading={loggingOut}>
            {!loggingOut && <NavIcon name="logout"/>}
          </Button>
        </Hint>
        {logoutError && <p className="account-error" role="alert">{logoutError}</p>}
        {user && <div className="sidebar-identity" title={user.displayName === roleLabel(user.role) ? user.displayName : user.displayName+' · '+roleLabel(user.role)}>
          <span className="user-avatar" aria-hidden="true">{[...user.displayName][0] ?? '?'}</span>
          <span className="identity-name">{user.displayName}</span>
          {user.displayName !== roleLabel(user.role) && <small className="identity-role">{roleLabel(user.role)}</small>}
        </div>}
      </div>
    </div>
  );

  return (
    <div className={"layout"+(navigationCompact?" navigation-compact":"")}>
      <aside className="sidebar" aria-label="主导航" inert={navigationOpen}>
        <div className="brand-row">
          {/* alt="" 是刻意的：图标紧挨着品牌名，名字已经把信息说完了，
              再让读屏软件念一遍只是噪音（与导航图标同一处理）。 */}
          <img className="brand-logo" src="/brand-mark.svg" alt="" width={40} height={40} />
          <div>
            {/* 用 div 而不是 h1：页面正文里已经有一个 h1（页面标题），
                侧栏的品牌名再占一个，一个页面就有两个一级标题，
                屏幕阅读器按标题跳转时会在两处都停一下。 */}
            <div className="brand">KnowPilot</div>

          </div>
        </div>
        {!navigationOpen && navigation}
      </aside>
      {navigationOpen && (
        <Modal open title="导航" closeLabel="关闭导航" variant="drawer" className="navigation-drawer"
          onClose={() => setNavigationOpen(false)} returnFocusTo={navTrigger}>
          {navigation}
        </Modal>
      )}
      <div className="app-shell">
        <header className="app-topbar">
          <IconButton icon="menu" label="展开或收起导航" className="nav-toggle" ref={navTrigger} onClick={toggleNavigation}/>
          <div className="topbar-breadcrumb" aria-label="当前位置">
            <span className="breadcrumb-parent">{activeGroup?.title || '工作区'} <span aria-hidden="true">/</span> </span>
            <strong>{currentPage}</strong>
          </div>
          <div className="topbar-actions">
            {!showAsk && visibleAskActivity !== 'idle' && (
              <Link to="/workbench?mode=deep" state={askReturnState} className="topbar-ask-status">问答：{ASK_ACTIVITY_LABELS[visibleAskActivity]}</Link>
            )}
            <CommandPalette pages={palettePages(NAV_GROUPS, can)} />
          </div>
        </header>
        <div className="content content-no-rail">
          <main className="main" data-route={pathname}>
            {smartPath&&<ChatNavigation newDisabled={askActivity==='running'}/>}
            {(askVisited || showAsk) && user !== null && (
              <div className="ask-page-slot" hidden={!showAsk}>
                <Suspense fallback={<p className="dim" role="status">正在加载问答…</p>}>
                  <AskPage key={`${user.id}:${user.role}`} active={showAsk} embedded
                    scope={`${user.id}:${user.role}`} onActivity={setAskActivity} />
                </Suspense>
              </div>
            )}
            {!showAsk && <Suspense fallback={<p className="dim" role="status">正在加载界面…</p>}><Outlet /></Suspense>}
          </main>
        </div>
      </div>
    </div>
  );
}
