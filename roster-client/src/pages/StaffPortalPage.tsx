import { useEffect, useMemo, useState } from 'react';
import { LogOut, CalendarCheck, Home, Hospital, Users, ClipboardList, PanelLeftClose, PanelLeftOpen, UserRound } from 'lucide-react';
import { getStaff, readAuthSession, type ServerStaff } from '../lib/api';
import StaffRequestCenter from '../components/staff/StaffRequestCenter';
import StaffCalendar from '../components/staff/StaffCalendar';
import StaffSelfProfile from '../components/staff/StaffSelfProfile';
import type { StaffMember } from '../components/staff/types';
import SupervisorRequestsPage from './SupervisorRequestsPage';
import { displayName } from '../lib/displayName';

const karmarkerLogo = new URL('../assets/karmarkar_color_logo.png', import.meta.url).href;

type StaffPortalPageProps = {
  orgName?: string;
  onLogout: () => void;
  pendingApprovals: number;
  notificationError: string;
};

function toStaffMember(row: ServerStaff): StaffMember {
  const pools = Array.isArray(row.pool_assignments)
    ? row.pool_assignments.map((assignment: any) => String(assignment?.pool_id ?? assignment)).filter(Boolean)
    : [];
  return {
    id: String(row.id),
    name: row.name,
    title: row.designation || 'Clinical Staff',
    specialization: ['General'],
    contractId: row.contract_id || '',
    department: row.department || undefined,
    departmentId: typeof row.department_id === 'number' ? row.department_id : undefined,
    ward: row.ward || undefined,
    wardId: typeof row.ward_id === 'number' ? row.ward_id : undefined,
    supervisor: row.supervisor || 'Hospital Admin',
    status: 'Active',
    email: row.email || '',
    employeeId: row.staff_id.startsWith('#') ? row.staff_id : `#${row.staff_id}`,
    skills: ['General Medicine'],
    weeklySchedule: [],
    effortRoles: [],
    pools,
    availableEntitlements: row.availableEntitlements ?? null,
    contractAssignedAt: row.contract_assigned_at ?? null,
  };
}

export default function StaffPortalPage({ orgName, onLogout, pendingApprovals, notificationError }: StaffPortalPageProps) {
  const session = readAuthSession();
  const authUser = session.user;
  const organizationId = authUser?.organization_id ?? 1;
  const [member, setMember] = useState<StaffMember | null>(null);
  const [staffRecord, setStaffRecord] = useState<ServerStaff | null>(null);
  const [profileRefresh, setProfileRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activePage, setActivePage] = useState<'home' | 'team' | 'requests' | 'request-center' | 'profile'>('home');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const navLabelClass = sidebarCollapsed ? 'hidden' : 'inline';

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setMember(null);
    setStaffRecord(null);
    getStaff({ orgId: organizationId })
      .then(rows => {
        if (cancelled) return;
        const email = authUser?.email?.toLowerCase() || '';
        const match = rows.find(row => (row.email || '').toLowerCase() === email);
        if (!match) { setError('No staff profile is linked to this account. Please contact an administrator.'); return; }
        setMember(toStaffMember(match));
        setStaffRecord(match);
      })
      .catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load your profile.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [organizationId, authUser?.email, profileRefresh]);

  // Requests change leave and preferred-shift balances, so reload the record without unmounting the page.
  useEffect(() => {
    let latest = 0;
    const refresh = () => {
      const current = ++latest;
      getStaff({ orgId: organizationId }).then(rows => {
        const email = authUser?.email?.toLowerCase() || '';
        const match = rows.find(row => (row.email || '').toLowerCase() === email);
        if (current !== latest || !match) return;
        setMember(toStaffMember(match));
        setStaffRecord(match);
      }).catch(() => { /* keep the current record; the next refresh retries */ });
    };
    window.addEventListener('staff-requests-changed', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      latest = -1;
      window.removeEventListener('staff-requests-changed', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [organizationId, authUser?.email]);

  const initials = useMemo(() => (authUser?.first_name || authUser?.email || 'U').slice(0, 1).toUpperCase(), [authUser]);
  const navItems = [
    { id: 'home' as const, label: 'Home', shortLabel: 'Home', icon: Home },
    { id: 'profile' as const, label: 'My Profile', shortLabel: 'Profile', icon: UserRound },
    { id: 'request-center' as const, label: 'Request Center', shortLabel: 'Requests', icon: CalendarCheck },
    { id: 'requests' as const, label: 'My Request', shortLabel: 'My Request', icon: ClipboardList },
    { id: 'team' as const, label: 'My Team', shortLabel: 'Team', icon: Users },
  ];
  const navAriaLabel = (item: typeof navItems[number]) => item.id === 'team' && pendingApprovals ? `My Team, ${pendingApprovals} requests require approval` : item.label;
  const userName = displayName([authUser?.first_name, authUser?.last_name].filter(Boolean).join(' ')) || authUser?.email;

  return (
    <div className="min-h-screen bg-slate-50">
      <aside className={`fixed inset-y-0 left-0 z-50 hidden md:flex flex-col border-r border-slate-200 bg-white transition-[width] duration-300 motion-reduce:transition-none ${sidebarCollapsed ? 'w-20 p-3' : 'w-56 p-5'}`}>
        <div className="mb-8">
          <div className={`flex items-center gap-2 ${sidebarCollapsed ? 'justify-center' : ''}`}>
            <div className="relative w-12 h-12 shrink-0 overflow-hidden">
              <img
                src={karmarkerLogo}
                alt="Karmarker logo"
                className="absolute left-1/2 top-1/2 w-[246%] h-auto max-w-none -translate-x-1/2 -translate-y-1/2"
                style={{ clipPath: 'polygon(50.1% 17.2%, 70.4% 83.5%, 29.7% 83.5%)' }}
              />
            </div>
            <div className={sidebarCollapsed ? 'hidden' : 'block text-left'}>
              <h3 className="text-[22px] font-black text-primary leading-none font-headline">Karmarker</h3>
              <p className="mt-1 text-sm font-extrabold text-blue-700">Rostering</p>
            </div>
          </div>
        </div>
        <nav aria-label="Staff navigation" className="flex-1 min-h-0 overflow-y-auto space-y-2">
          {navItems.map(item => <button key={item.id} type="button" title={item.label} aria-current={activePage === item.id ? 'page' : undefined} aria-label={navAriaLabel(item)} onClick={() => setActivePage(item.id)} className={`relative flex w-full items-center gap-3 rounded-xl p-3 text-sm font-bold ${sidebarCollapsed ? 'justify-center' : ''} ${activePage === item.id ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-50'}`}>
            <item.icon size={20} className="shrink-0" /><span className={navLabelClass}>{item.label}</span>
            {item.id === 'team' && pendingApprovals > 0 && <span className={`${sidebarCollapsed ? 'absolute right-0 top-0' : 'ml-auto'} flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] text-white`}>{pendingApprovals}</span>}
          </button>)}
        </nav>
        <div className="mt-auto shrink-0 border-t border-slate-200 pt-4 space-y-1">
          <button type="button" onClick={onLogout} aria-label="Sign out" title="Sign out" className={`flex w-full items-center gap-3 rounded-xl p-3 text-sm font-bold text-red-700 hover:bg-red-50 ${sidebarCollapsed ? 'justify-center' : ''}`}>
            <LogOut size={20} className="shrink-0" /><span className={navLabelClass}>Sign out</span>
          </button>
          <button type="button" onClick={() => setSidebarCollapsed(previous => !previous)} aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!sidebarCollapsed} className={`flex w-full items-center gap-3 rounded-xl p-3 text-sm font-bold text-slate-600 hover:bg-slate-50 ${sidebarCollapsed ? 'justify-center' : ''}`}>
            {sidebarCollapsed ? <PanelLeftOpen size={20} className="shrink-0" /> : <PanelLeftClose size={20} className="shrink-0" />}
            <span className={navLabelClass}>Collapse sidebar</span>
          </button>
        </div>
      </aside>
      <div className={`min-w-0 transition-[margin] duration-300 motion-reduce:transition-none ${sidebarCollapsed ? 'md:ml-20' : 'md:ml-56'}`}>
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-100 pt-[env(safe-area-inset-top)]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 md:h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0"><Hospital size={18} aria-hidden="true" /></div>
            <div className="min-w-0">
              <p className="text-sm font-extrabold text-slate-900 truncate">{orgName || 'Staff Portal'}</p>
              <p className="text-[11px] text-slate-500 truncate">My Schedule & Requests</p>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div className="hidden sm:block text-right leading-tight">
              <p className="text-xs font-bold text-slate-900">{userName}</p>
              <p className="text-[10px] text-slate-400">{authUser?.email}</p>
            </div>
            <button type="button" aria-label="Profile avatar" title="View my profile" onClick={() => setActivePage('profile')} className="w-9 h-9 md:w-8 md:h-8 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center text-xs font-bold">{initials}</button>
            <button type="button" onClick={onLogout} aria-label="Sign out" title="Sign out" className="md:hidden w-9 h-9 rounded-full text-red-700 hover:bg-red-50 flex items-center justify-center"><LogOut size={18} /></button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-3 sm:px-6 pt-4 md:pt-8 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-8">
        {notificationError && <p role="alert" className="mb-4 text-sm text-red-700">Unable to refresh approval notifications: {notificationError}</p>}
        {activePage === 'team' ? <SupervisorRequestsPage directReportsOnly /> : <>
          {loading && <p className="text-sm text-slate-500" role="status">Loading your staff information...</p>}
          {error && !loading && <div className="text-sm text-red-700 bg-red-50 border border-red-100 rounded-xl p-4"><p role="alert">{error}</p><button type="button" onClick={() => setProfileRefresh(previous => previous + 1)} className="mt-3 font-bold underline">Retry loading profile</button></div>}
          {member && !loading && (activePage === 'profile' && staffRecord
            ? <StaffSelfProfile key={`${staffRecord.id}:${profileRefresh}`} staff={staffRecord} onRefresh={() => setProfileRefresh(previous => previous + 1)} refreshing={loading} />
            : activePage === 'home'
            ? <StaffCalendar key={member.employeeId} employeeId={member.employeeId} organizationId={organizationId} />
            : <StaffRequestCenter key={activePage} member={member} view={activePage === 'requests' ? 'requests' : 'overview'} />)}
        </>}
      </main>
      </div>
      <nav aria-label="Staff mobile navigation" className="md:hidden fixed inset-x-0 bottom-0 z-50 border-t border-slate-200 bg-white/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
        <div className="grid grid-cols-5">
          {navItems.map(item => {
            const active = activePage === item.id;
            return <button key={item.id} type="button" aria-current={active ? 'page' : undefined} aria-label={navAriaLabel(item)} onClick={() => setActivePage(item.id)} className={`relative flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-2 text-[10px] font-bold ${active ? 'text-blue-700' : 'text-slate-500'}`}>
              {active && <span aria-hidden="true" className="absolute top-0 h-0.5 w-8 rounded-full bg-blue-600" />}
              <span className="relative">
                <item.icon size={20} />
                {item.id === 'team' && pendingApprovals > 0 && <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[9px] text-white">{pendingApprovals}</span>}
              </span>
              <span className="max-w-full truncate">{item.shortLabel}</span>
            </button>;
          })}
        </div>
      </nav>
    </div>
  );
}