import {ActionMenu,IconButton,UiIcon} from './components/ui/controls.tsx';
import {Modal} from './components/Modal.tsx';
import {TaskLauncher} from './components/knowledge/TaskLauncher.tsx';
import {ChatNavigation,getChatMode} from './components/knowledge/ChatNavigation.tsx';
import { Fragment, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import type { Permission } from '@knowpilot/shared';
import { useTheme } from './theme.ts';
import { NavIcon, type NavIconName } from './nav-icons.tsx';
import { CommandPalette, type PalettePage } from './components/CommandPalette.tsx';
import { RecentRail } from './components/RecentRail.tsx';
import { ADMIN_ENTRY_PERMISSIONS, roleLabel, useAuth } from './auth.tsx';
import { toApiError } from './api.ts';
import { readNoteSearchState, type AskActivity, type NoteSearchState } from './ask-session.ts';
import {WorkspaceSwitcher} from './components/WorkspaceSwitcher.tsx';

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

/**
 * 侧栏的一组。`title` 为空串时**不可折叠**、也不显示标题 —— 用得着它的只有
 * "首页"这种单独一项、标题纯属多余的组。
 */
interface NavGroup {
  title: string;
  items: readonly NavEntry[];
}

/** 折叠状态存哪儿。与主题同一个惯例：带版本号的键，读写都包 try。 */
const NAV_COLLAPSE_KEY = 'knowpilot.nav.collapsed.v3';
const GUIDANCE_NAV_TITLE = '科研协作';

/** The approved compact navigation keeps knowledge open; every business group remains expandable. */
function readCollapsed(): readonly string[] {
  const defaults=[...USER_NAV,...ADMIN_NAV].map(group=>group.title).filter(title=>title!==''&&title!=='知识与问答');
  try {
    const raw = localStorage.getItem(NAV_COLLAPSE_KEY) ?? localStorage.getItem('knowpilot.nav.collapsed.v2');
    if (raw === null) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return defaults;
    const names:Record<string,string>={'科研组会':GUIDANCE_NAV_TITLE,'科研指导与成长':GUIDANCE_NAV_TITLE,'投稿与期刊':'成果与投稿','人员与成果':'成果与投稿','数据集':'数据资源','个人':'设置与集成'};
    const migrated=parsed.filter((title):title is string=>typeof title==='string').map(title=>names[title]??title).filter(title=>title!=='知识与问答');
    if(localStorage.getItem(NAV_COLLAPSE_KEY)===null)migrated.push('管理端');
    return [...new Set(migrated)];
  } catch {
    // localStorage 在隐私模式 / 禁用 Cookie 时会**抛异常**而不是返回 null（见 theme.ts）。
    return defaults;
  }
}

function writeCollapsed(titles: readonly string[]): void {
  try {
    localStorage.setItem(NAV_COLLAPSE_KEY, JSON.stringify(titles));
  } catch {
    // Storage failure only affects remembering the current expansion choices.
  }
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

const legacyMeetingTitles:Record<string,string>={
  meetings:'组会安排','student-workspace':'我的科研工作区','mentor-workspace':'导师工作台',
  'research-progress':'周期科研进展','research-tasks':'科研待办','meeting-notifications':'组会通知',
  'meeting-preparation':'组会准备',
};

/**
 * 用户端导航。
 *
 * 【为什么分小标题，而不是继续平铺】原先 15 项一字排开、只有「用户端」一个
 *   标题，四类材料还各自占一条（`/docs` `/experience` `/sop` `/rules` 其实是
 *   同一个组件锁死不同类型），第五类「知识点」反倒没有入口。分组之后，
 *   材料类型不再是导航的一级概念，而是「知识库」页内的标签页。
 * 问答 → 记录 → 知识库对应提问、回看和浏览材料。
 */
const USER_NAV:readonly NavGroup[]=[
 {title:'',items:[{to:'/overview',label:'工作概览',icon:'home',end:true}]},
 {title:'知识与问答',items:[{to:'/workbench',label:'智能问答',icon:'ask'},{to:'/library',label:'知识库',icon:'docs'},{to:'/drafts',label:'草稿与审核',icon:'capture'}]},
 {title:GUIDANCE_NAV_TITLE,items:[{to:'/research-history',label:'个人成长档案',icon:'docs',permission:'meeting.access'},{to:'/research-advice',label:'科研优化建议',icon:'experience',permission:'meeting.access'}]},
 {title:'成果与投稿',items:[{to:'/submissions',label:'投稿进度',icon:'submissions'},{to:'/patents',label:'专利详情',icon:'patents'},{to:'/theses',label:'大论文',icon:'theses'},{to:'/people',label:'人员主档',icon:'users'},{to:'/journals',label:'期刊分区库',icon:'journals'},{to:'/imports',label:'Excel 导入',icon:'imports'}]},
 {title:'数据资源',items:[{to:'/datasets',label:'数据集管理',icon:'datasets',end:true},{to:'/datasets/upload',label:'数据集上传',icon:'upload'},{to:'/datasets/organize',label:'数据集整理',icon:'organize'}]},
 {title:'设置与集成',items:[{to:'/workspace-settings',label:'课题组与成员',icon:'users'},{to:'/qq-settings',label:'QQ 机器人',icon:'config'},{to:'/me/usage',label:'我的用量',icon:'usage'}]},
];
const ADMIN_NAV:readonly NavGroup[]=[{title:'管理端',items:[
 {to:'/admin',label:'管理概览',icon:'admin',end:true,anyOf:ADMIN_ENTRY_PERMISSIONS},
 {to:'/admin/users',label:'平台账号',icon:'users',permission:'users.manage'},
 {to:'/admin/usage',label:'用量与预算',icon:'usage',permission:'usage.read.all'},
 {to:'/admin/patrol',label:'巡检',icon:'patrol',permission:'patrol.manage'},
 {to:'/admin/feedback',label:'回答反馈',icon:'feedback',permission:'feedback.manage'},
 {to:'/admin/traces',label:'运行记录',icon:'trace',permission:'trace.read.all'},
 {to:'/admin/config',label:'系统配置',icon:'config',permission:'system.config'},
]}];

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

function NavSection({
  title,
  groups,
  can,
  collapsed,
  onToggleGroup,
  askActivity = 'idle',
}: {
  title: string;
  groups: readonly NavGroup[];
  can: (permission: Permission) => boolean;
  collapsed: readonly string[];
  onToggleGroup: (groupTitle: string) => void;
  askActivity?: AskActivity;
}) {
  const { pathname } = useLocation();

  const visibleGroups = groups
    .map((group) => ({
      title: group.title,
      items: group.items.filter((item) => canSeeNavItem(item, can)),
    }))
    .filter((group) => group.items.length > 0);

  // 一项都不剩时连标题也不显示 —— 让成员看到一个空的「管理端」分组，
  // 只会让人以为系统坏了或者自己被降权了。整个组被权限筛空时同理。
  if (visibleGroups.length === 0) return null;

  return (
    <>
      {title !== '' && <div className="nav-group-title">{title}</div>}
      {visibleGroups.map((group) => {
        const open = group.title==='知识与问答'||!collapsed.includes(group.title);
        // 组里有没有"当前这一页"。
        // 【为什么组头也要标出来】组一旦被折叠，组里的项就都不渲染了 ——
        //   这时候侧栏上**没有任何东西**说明你在哪一页。所以组头自己顶上：
        //   只要组里有当前页，组头就带主色（哪怕它是收着的），
        //   一眼能看出"我在这组里"，也知道该把哪一组点开。
        const holdsCurrent = group.items.some((item) => matchesPath(item, pathname));
        const nested = group.title !== '';

        return (
          <Fragment key={group.title}>
            {nested && group.title==='知识与问答' ? <div className="nav-section-label">知识与问答</div> : nested && (
              <button
                type="button"
                className={holdsCurrent ? 'nav-group-toggle active' : 'nav-group-toggle'}
                aria-expanded={open}
                title={group.title}
                onClick={() => onToggleGroup(group.title)}
              >
                <span className="nav-group-symbol"><NavIcon name={group.items[0]!.icon}/></span><Chevron open={open} />
                <span className="nav-label">{group.title}</span>
              </button>
            )}
            {open &&
              group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  title={item.label}
                  aria-label={item.label}
                  end={item.end === true}
                  className={({ isActive }) =>
                    `nav-item${nested ? ' nested' : ''}${isActive ? ' active' : ''}`
                  }
                >
                  <NavIcon name={item.icon} />
                  <span className="nav-label">{item.label}</span>
                  {item.to === '/ask' && askActivity !== 'idle' && (
                    <span className="nav-ask-status" role="status">{ASK_ACTIVITY_LABELS[askActivity]}</span>
                  )}
                </NavLink>
              ))}
          </Fragment>
        );
      })}
    </>
  );
}

/**
 * 顶栏里的当前用户。
 *
 * 【为什么退出按钮失败时要说出来，而不是照样清空】本地清空而后端会话还在的话，
 *   下一次整页刷新会把人变回登录态 —— "登出了又自己登回来"这种表现
 *   比直接报一句错难查得多。所以失败时保留登录态、把错误显示出来。
 */
function CurrentUser(){
 const {user,logout}=useAuth();const {theme,toggle}=useTheme();const [busy,setBusy]=useState(false);const [error,setError]=useState<string|null>(null);
 if(!user)return null;
 async function onLogout(){setBusy(true);setError(null);try{await logout();}catch(e){setError(toApiError(e).body.error.message);}finally{setBusy(false);}}
 return <div className="account-control"><ActionMenu ariaLabel="账号与设置" className="account-menu-trigger" trigger={<><span className="user-avatar" aria-hidden="true">{[...user.displayName][0]??'?'}</span><span className="account-name">{user.displayName}</span></>} items={[
 {label:user.displayName+' · '+roleLabel(user.role),disabled:true},null,{label:'课题组与成员',href:'/workspace-settings'},{label:'我的用量',href:'/me/usage'},{label:theme==='dark'?'切换为浅色主题':'切换为深色主题',onSelect:toggle},null,{label:busy?'正在退出…':'退出登录',onSelect:()=>void onLogout(),disabled:busy},
 ]}/>{error&&<p className="account-error" role="alert">{error}</p>}</div>;
}

export function Layout() {
  const { can, user } = useAuth();
  const userNav = USER_NAV;
  const [navigationOpen,setNavigationOpen]=useState(false);
  const [navigationCompact,setNavigationCompact]=useState(()=>{try{return localStorage.getItem('knowpilot.nav.compact.v1')==='true';}catch{return false;}});
  const navTrigger=useRef<HTMLButtonElement>(null);
  const toggleNavigation=()=>{if(window.matchMedia('(max-width:1199px)').matches){setNavigationOpen(v=>!v);return;}setNavigationCompact(value=>{try{localStorage.setItem('knowpilot.nav.compact.v1',String(!value));}catch{}return !value;});};

  const { pathname, search, state } = useLocation();
  const smartPath=pathname==='/workbench';
  const showAsk=smartPath&&getChatMode(new URLSearchParams(search))==='deep';
  const [askVisited, setAskVisited] = useState(showAsk);
  const [askActivity, setAskActivity] = useState<AskActivity>('idle');
  const [researchToolbar, setResearchToolbar] = useState<HTMLDivElement | null>(null);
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

  /**
   * 右栏（最近入库）在**所有用户端页面**出现，管理端除外。
   *
   * 2026-10-18 用户明确要求"随时随地看到最近谁入库的"，取代原先的白名单
   * （首页 / 知识库）。管理端仍有自己的任务密度，不塞资料栏。
   *
   * 【为什么判断写成"等于或以其开头"】`/admin` 下还有 users/review/usage 等子路径，
   * 只比相等会让子页面上右栏忽然冒出来 —— 那种"点进去就变样"是最难查的界面回归。
   */
  const showRail = true;
  const railTitle = can('ledger.deletions.read') ? '最近消息' : '最近入库';
  const [railOpen, setRailOpen] = useState(false);
  const railToggleRef = useRef<HTMLButtonElement>(null);
  const closeRail = () => {
    setRailOpen(false);
    railToggleRef.current?.focus();
  };
  const currentPage = pathname === '/find' ? '全局搜索' : pathname === '/tasks' ? '任务中心' : pathname === '/overview' ? '工作概览' : pathname === '/'
    ? '今天的工作台'
    : pathname === '/knowledge/notes' ? '研究笔记'
    : pathname.startsWith('/chunk/')
      ? '原文片段'
    : pathname.startsWith('/admin/traces/')
      ? 'Trace 详情'
      : [...userNav, ...ADMIN_NAV]
          .flatMap((group) => group.items)
          .filter((item) => matchesPath(item, pathname))
          .sort((a, b) => b.to.length - a.to.length)[0]?.label ?? legacyMeetingTitles[pathname.split('/')[1]??''] ?? '首页';

  useEffect(() => {setRailOpen(false);setNavigationOpen(false);}, [pathname]);
  useEffect(() => {
    if (!railOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setRailOpen(false);
        railToggleRef.current?.focus();
        return;
      }
      if (event.key !== 'Tab') return;
      const rail = document.getElementById('recent-rail');
      const focusables = [...(rail?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]') ?? [])]
        .filter((element) => getComputedStyle(element).display !== 'none');
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (first === undefined || last === undefined) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [railOpen]);

  /**
   * 折叠状态放在这里（而不是两个 NavSection 各存一份）：
   * 它是**一个** localStorage 键，两个组件各自持有就会各写各的、互相覆盖。
   * 一处持有、往下传，就不存在这个可能。
   */
  const [collapsed, setCollapsed] = useState<readonly string[]>(readCollapsed);

  function toggleGroup(groupTitle: string) {
    setCollapsed((prev) => {
      const next = prev.includes(groupTitle)
        ? prev.filter((t) => t !== groupTitle)
        : [...prev, groupTitle];
      writeCollapsed(next);
      return next;
    });
  }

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
            <p className="brand-sub">让研究知识，持续生长</p>
          </div>
        </div>
        <WorkspaceSwitcher />
        <nav className="primary-navigation"><NavSection
          title=""
          groups={userNav}
          can={can}
          collapsed={collapsed}
          onToggleGroup={toggleGroup}
          askActivity={visibleAskActivity}
        />
        <NavSection
          title=""
          groups={ADMIN_NAV}
          can={can}
          collapsed={collapsed}
          onToggleGroup={toggleGroup}
        /></nav>
      </aside>
      {navigationOpen&&<Modal open title="导航" variant="drawer" className="navigation-drawer" onClose={()=>setNavigationOpen(false)} returnFocusTo={navTrigger}><WorkspaceSwitcher/><nav className="primary-navigation"><NavSection title="" groups={userNav} can={can} collapsed={collapsed} onToggleGroup={toggleGroup} askActivity={visibleAskActivity}/><NavSection title="" groups={ADMIN_NAV} can={can} collapsed={collapsed} onToggleGroup={toggleGroup}/></nav></Modal>}
      {/* 主区与右栏打包在 .content 里，由它统一限宽并居中 ——
          直接把右栏放在 .layout 下的话，主区限宽后多出来的宽度会全堆在最右边，
          右栏反而被推到贴着屏幕边缘，离内容很远。 */}
      <div className="app-shell">
        <header className="app-topbar">
          <IconButton icon="menu" label="展开或收起导航" className="nav-toggle" ref={navTrigger} onClick={toggleNavigation}/>
          <div className="topbar-breadcrumb" aria-label="当前位置">
            {pathname !== '/' && <span>首页 <span aria-hidden="true">›</span> </span>}
            <strong>{currentPage}</strong>
          </div>
          <div className="topbar-actions">
            <Link className="mobile-workspace-link" to="/workspace-settings">课题组</Link>
            {!showAsk && visibleAskActivity !== 'idle' && (
              <Link to="/workbench?mode=deep" state={askReturnState} className="topbar-ask-status">问答：{ASK_ACTIVITY_LABELS[visibleAskActivity]}</Link>
            )}
            <CommandPalette pages={palettePages([...userNav, ...ADMIN_NAV], can)} />
            <TaskLauncher/>
            {showRail && (
              <button
                type="button"
                className="rail-toggle"
                aria-label={railTitle} title={railTitle}
                ref={railToggleRef}
                aria-controls="recent-rail"
                aria-expanded={railOpen}
                onClick={() => setRailOpen((open) => !open)}
              >
                <UiIcon name="activity"/><span className="topbar-action-label">{railTitle}</span>
              </button>
            )}
            <CurrentUser />
          </div>
        </header>
        <div className="content content-no-rail">
          <main className="main" data-route={pathname}
            onChangeCapture={event => {
              const picker = event.target;
              if (picker instanceof HTMLSelectElement && !picker.multiple && picker.size <= 1 &&
                  window.matchMedia('(prefers-reduced-motion: no-preference)').matches && typeof picker.animate === 'function') {
                picker.animate([{backgroundColor:'var(--accent-soft)'},{backgroundColor:'var(--field)'}],
                  {duration:180,easing:'ease-out'});
              }
            }}>
            {smartPath&&<ChatNavigation newDisabled={showAsk&&visibleAskActivity==='running'} toolbarRef={setResearchToolbar}/>}
            {(askVisited || showAsk) && user !== null && (
              <div className="ask-page-slot" hidden={!showAsk}>
                <Suspense fallback={<p className="dim" role="status">正在加载问答…</p>}>
                  <AskPage key={`${user.id}:${user.role}`} active={showAsk} embedded
                    toolbarHost={researchToolbar}
                    scope={`${user.id}:${user.role}`} onActivity={setAskActivity} />
                </Suspense>
              </div>
            )}
            {!showAsk && <Suspense fallback={<p className="dim" role="status">正在加载界面…</p>}><Outlet /></Suspense>}
          </main>
          {railOpen&&<Modal open title={railTitle} variant="drawer" className="recent-activity-drawer" onClose={closeRail} returnFocusTo={railToggleRef}><RecentRail overlayOpen onClose={closeRail}/></Modal>}
        </div>
      </div>
    </div>
  );
}
