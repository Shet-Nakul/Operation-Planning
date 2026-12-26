import React, { useState, useMemo, useEffect, useContext } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Plus,
  ArrowRight,
  Edit3,
  FileText,
  Info,
  Check,
  Sparkles,
  PieChart,
  User,
  Activity,
  X,
  Edit,
  Clock,
  CheckCircle,
  AlertCircle,
  Lock,
  Users,
  Search,
  ArrowRightLeft,
  CalendarDays,
  Filter,
  Download,
  CornerDownRight,
  ExternalLink,
  AlertTriangle,
  Trash2,
  Heart,
} from 'lucide-react';
import CatalogSelect from '../ui/CatalogSelect';
import { useConfirm } from '../ui/ConfirmDialog';
import type { StaffMember } from './types';
import { canDeleteStaffRequest, createStaffRequest, deleteStaffRequest, getStaffRequests, getRequestCatalogs, reviewStaffRequest, staffRequestStage, type EntitlementDeduction, type StaffRequest } from '../../services/api-staff-requests';
import { inclusiveCalendarDays, lastLeaveDate } from '../../lib/leaveEntitlements';
import { isTimeOffRequest, staffRequestTitle, swapDecisionMessage, swapRosterOutcome, withApprovedTimeOff, type PreferredShiftRange } from '../../lib/shiftRequests';
import { ApiError, readAuthSession } from '../../services/api-core';
import { getAllRosterings, mergeEmployeeRosterings, getUpcomingEmployeeShifts, type ServerEmployeeRosteringByDate, type ServerRosteringRow } from '../../services/api-rosterings';
import { AppStoreContext } from '../../context/AppStoreContext';
import { getCatalogShifts, getPools, getStaff } from '../../lib/api';
import ShiftPreferences, { type ShiftOption } from './ShiftPreferences';
import ShiftSwap, { type Colleague, type SwapPayload, type UpcomingShift } from './ShiftSwap';

type RosterLabels = { shifts: Record<string, { name: string; time: string }>; pools: Record<string, string> };

interface UserProfile {
  name: string;
  department: string;
  role: string;
  avatarUrl: string;
}

type RequestStatus = 'Urgent Review' | 'Pending' | 'Approved' | 'Under Review' | 'Rejected' | 'Draft';

interface LeaveRequest {
  id: string;
  staffId?: string;
  staffName: string;
  staffCategory: string;
  department: string;
  avatarUrl: string;
  category: 'leave' | 'shift';
  type: string;
  startDate: string;
  endDate: string;
  notes: string;
  status: RequestStatus;
  dateSubmitted: string;
  targetColleague?: string;
  originalShift?: string;
  targetShift?: string;
  canReview?: boolean;
  canDelete?: boolean;
  approvalStage?: string;
  leaveTypeKey?: string;
  entitlementDeduction?: EntitlementDeduction | null;
  swapOutcome?: string;
  source: StaffRequest;
}

interface DashboardPendingRequest {
  id: string;
  title: string;
  subtitle: string;
  badgeText: string;
  badgeType: 'review' | 'approved' | 'rejected' | 'draft';
  progress?: { current: number; total: number };
  details?: string;
  canDelete?: boolean;
  entitlementDeduction?: EntitlementDeduction | null;
}

interface StaffRequestCenterProps {
  member: StaffMember;
  onRequestsChanged?: () => void;
  view?: 'all' | 'overview' | 'requests';
}

type SubTab = 'dashboard' | 'leave' | 'shift-swap' | 'preferences';

function formatEntitlementSuccess(request: StaffRequest): string {
  const deduction = request.metadata?.entitlement_deduction as EntitlementDeduction | undefined;
  const kind = request.request_category === 'LEAVE' ? 'Leave' : 'Shift request';
  if (!deduction) return `${kind} approved.`;
  if (deduction.applied) {
    return `${kind} approved: ${deduction.days} ${deduction.days === 1 ? 'day' : 'days'} deducted from ${deduction.key}. Balance: ${deduction.before} → ${deduction.after}.`;
  }
  return 'reason' in deduction
    ? `${kind} approved. No entitlement deduction applied (${deduction.reason}).`
    : `${kind} approved.`;
}

export default function StaffRequestCenter({ member, onRequestsChanged, view = 'all' }: StaffRequestCenterProps) {
  const [subTab, setSubTab] = useState<SubTab>('dashboard');
  const app = useContext(AppStoreContext);
  const organizationId = readAuthSession().user?.organization_id ?? app?.activeOrgId ?? 1;
  const [roster, setRoster] = useState<ServerEmployeeRosteringByDate>({});
  const [rosterRows, setRosterRows] = useState<ServerRosteringRow[]>([]);
  const [rosterLabels, setRosterLabels] = useState<RosterLabels>({ shifts: {}, pools: {} });
  const [colleagues, setColleagues] = useState<Colleague[]>([]);
  const [rosterLoading, setRosterLoading] = useState(true);
  const [rosterError, setRosterError] = useState('');
  const [activeShifts, setActiveShifts] = useState<ShiftOption[]>([]);
  const [balances, setBalances] = useState<Record<string, number> | null>(member.availableEntitlements ?? null);
  const [rosterRefresh, setRosterRefresh] = useState(0);
  const staffId = member.employeeId.replace(/^#/, '');
  useEffect(() => {
    setRoster({});
    setRosterRows([]);
    setRosterLabels({ shifts: {}, pools: {} });
    setColleagues([]);
    setActiveShifts([]);
    setBalances(member.availableEntitlements ?? null);
    setRosterLoading(true);
    setRosterError('');
  }, [organizationId, member.employeeId]);

  useEffect(() => {
    let cancelled = false;
    let shiftError = '';
    Promise.all([getAllRosterings({ orgId: organizationId }), getCatalogShifts({ orgId: organizationId }).catch(error => { shiftError = `Unable to load shifts: ${error.message}`; return []; }), getPools({ orgId: organizationId }).catch(() => []), getStaff({ orgId: organizationId })]).then(([rows, shifts, pools, staff]) => {
      if (cancelled) return;
      setRosterError(shiftError);
      setRosterRows(rows);
      setRoster(mergeEmployeeRosterings(rows, member.employeeId));
      setColleagues(staff.filter(person => person.staff_id !== staffId).map(person => ({ id: person.staff_id, name: person.name, department: person.department || '', role: person.designation || '', avatarUrl: person.profile_picture || '' })));
      setBalances(staff.find(person => person.staff_id === staffId)?.availableEntitlements ?? null);
      setActiveShifts(shifts
        .filter(shift => shift.alias && !['O', 'V'].includes(shift.alias) && String(shift.status ?? 'ACTIVE').toUpperCase() === 'ACTIVE')
        .map(shift => ({ alias: shift.alias!, name: shift.name, start: shift.start_time, end: shift.end_time }))
        .sort((first, second) => first.start.localeCompare(second.start)));
      setRosterLabels({
        shifts: Object.fromEntries(shifts.filter(shift => shift.alias).map(shift => [shift.alias!, { name: shift.name, time: `${shift.start_time} - ${shift.end_time}` }])),
        pools: Object.fromEntries(pools.map(pool => [pool.pool_id, pool.pool_name])),
      });
    }).catch(error => { if (!cancelled) setRosterError(error.message); })
      .finally(() => { if (!cancelled) setRosterLoading(false); });
    return () => { cancelled = true; };
  }, [organizationId, member.employeeId, rosterRefresh]);

  const user: UserProfile = {
    name: member.name,
    department: String(member.department ?? '').trim() || 'Surgery Dept.',
    role: member.title,
    avatarUrl: member.avatarUrl || '',
  };

  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [requestError, setRequestError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [requestsRefresh, setRequestsRefresh] = useState(0);

  const mapRequest = (request: StaffRequest): LeaveRequest => {
    const swapMeta = request.metadata && request.metadata.swap ? request.metadata : null;
    return {
      id: String(request.id), staffId: request.staff_id, staffName: request.staff_name || member.name,
      staffCategory: request.staff_designation || member.title, department: request.staff_department || '', avatarUrl: '',
      category: request.request_category === 'LEAVE' ? 'leave' : 'shift',
      type: staffRequestTitle(request),
      startDate: request.start_date, endDate: request.end_date, notes: request.reason || '',
      status: request.status === 'APPROVED' ? 'Approved' : request.status === 'REJECTED' ? 'Rejected' : 'Pending',
      dateSubmitted: request.created_at.slice(0, 10), canReview: request.can_review,
      canDelete: canDeleteStaffRequest(request, readAuthSession().user?.id),
      approvalStage: staffRequestStage(request),
      targetColleague: swapMeta ? swapMeta.target_colleague_name : undefined,
      originalShift: swapMeta ? swapMeta.own_shift : undefined,
      targetShift: swapMeta ? swapMeta.preferred_shift : undefined,
      entitlementDeduction: request.metadata?.entitlement_deduction ?? null,
      swapOutcome: request.status === 'APPROVED' ? swapRosterOutcome(request) : '',
      source: request,
    };
  };

  useEffect(() => {
    setRequests([]);
    setLoading(true);
  }, [member.employeeId, member.email, view]);

  useEffect(() => {
    let cancelled = false;
    setRequestError('');
    const ownProfile = member.email.toLowerCase() === readAuthSession().user?.email.toLowerCase();
    getStaffRequests(view === 'all' && ownProfile ? undefined : staffId).then(rows => {
      if (!cancelled) setRequests((view === 'all' ? rows : rows.filter(row => row.staff_id === staffId)).map(mapRequest));
    }).catch(error => { if (!cancelled) setRequestError(error.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [member.employeeId, member.email, requestsRefresh, view]);

  useEffect(() => {
    const refreshRequests = () => setRequestsRefresh(previous => previous + 1);
    const refreshRoster = () => setRosterRefresh(previous => previous + 1);
    const refresh = () => { refreshRequests(); refreshRoster(); };
    const timer = window.setInterval(refreshRequests, 15000);
    // The roster changes some time after a request is approved, once the server has re-run it.
    const rosterTimer = window.setInterval(refreshRoster, 60000);
    window.addEventListener('focus', refresh);
    window.addEventListener('staff-requests-changed', refresh);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(rosterTimer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('staff-requests-changed', refresh);
    };
  }, []);

  const dashboardRequests: DashboardPendingRequest[] = requests.map(request => ({
    id: request.id, title: request.type.toUpperCase(), subtitle: `${request.startDate} - ${request.endDate}`,
    badgeText: request.approvalStage || request.status, badgeType: request.status === 'Approved' ? 'approved' : request.status === 'Rejected' ? 'rejected' : 'review',
    canDelete: request.canDelete,
    entitlementDeduction: request.entitlementDeduction,
  }));

  const ownRequests = useMemo(() => requests.filter(request => request.staffId === staffId).map(request => request.source), [requests, staffId]);
  const activeShiftAliases = useMemo(() => new Set(activeShifts.map(shift => shift.alias)), [activeShifts]);
  const pendingSwapDates = new Set(ownRequests.filter(request => request.metadata?.swap && request.status === 'PENDING').map(request => request.start_date));

  const toUpcomingShifts = (assignments: ServerEmployeeRosteringByDate): UpcomingShift[] => {
    const today = new Date();
    const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    return getUpcomingEmployeeShifts(assignments, todayIso).map(assignment => ({
      id: `${assignment.date}:${assignment.pool || ''}:${assignment.shift}`, date: assignment.date, shift: assignment.shift!, pool: assignment.pool,
      label: `${rosterLabels.shifts[assignment.shift!]?.name || assignment.shift}${assignment.pool ? ` - ${rosterLabels.pools[assignment.pool] || assignment.pool}` : ''}`,
      time: rosterLabels.shifts[assignment.shift!]?.time || '',
    }));
  };

  // Approved time off is removed, and only shifts that are still active can be swapped.
  const upcomingShifts = toUpcomingShifts(withApprovedTimeOff(roster, ownRequests)).filter(shift => activeShiftAliases.has(shift.shift));

  // Each colleague's roster assignments by date, used to find shifts to swap with.
  const colleagueRosters = useMemo(() => {
    const map: Record<string, ServerEmployeeRosteringByDate> = {};
    for (const colleague of colleagues) {
      map[colleague.id] = mergeEmployeeRosterings(rosterRows, colleague.id);
    }
    return map;
  }, [colleagues, rosterRows]);

  const handleSubmitLeaveRequest = async (newReq: Partial<LeaveRequest>) => {
    const leaveTypeKey = newReq.leaveTypeKey
      || (await getRequestCatalogs()).leaveTypes.find(option => option.name === newReq.type)?.entitlement_key;
    const saved = await createStaffRequest({
      staff_id: staffId, request_category: 'LEAVE', leave_type_key: leaveTypeKey ?? undefined,
      start_date: newReq.startDate || '', end_date: newReq.endDate || '', reason: newReq.notes || '',
    });
    setRequests(previous => [mapRequest(saved), ...previous]);
    setSuccessMessage('Leave request has been sent to your manager.');
    onRequestsChanged?.();
  };

  const handleSubmitPreference = async (range: PreferredShiftRange, reason: string) => {
    const saved = await createStaffRequest({
      staff_id: staffId,
      request_category: 'SHIFT',
      shift: range.shift,
      entitlement_key: range.entitlement_key,
      start_date: range.start_date,
      end_date: range.end_date,
      reason,
    });
    setRequests(previous => [mapRequest(saved), ...previous.filter(request => request.id !== saved.id)]);
    onRequestsChanged?.();
    return saved;
  };

  const handleSubmitSwapRequest = async (payload: SwapPayload) => {
    const saved = await createStaffRequest({
      staff_id: staffId,
      request_category: 'SHIFT',
      shift: payload.ownShiftAlias,
      start_date: payload.ownDate,
      end_date: payload.ownDate,
      reason: payload.justification,
      swap: { target_staff_id: payload.colleagueStaffId, preferred_shift: payload.preferredShift },
    });
    setRequests(previous => [mapRequest(saved), ...previous]);
    setSuccessMessage('Shift swap request has been sent to your supervisor. After their approval, it will go to the hospital admin for final approval.');
    onRequestsChanged?.();
    setSubTab('dashboard');
    window.scrollTo({ top: 0 });
  };

  const handleUpdateStatus = async (requestId: string, nextStatus: RequestStatus) => {
    const saved = await reviewStaffRequest(requestId, nextStatus === 'Approved' ? 'APPROVED' : 'REJECTED');
    setRequests(previous => previous.map(request => request.id === requestId ? mapRequest(saved) : request));
    if (saved.metadata?.swap) setSuccessMessage(swapDecisionMessage(saved));
    if (!saved.metadata?.swap && saved.status === 'APPROVED') {
      setSuccessMessage(formatEntitlementSuccess(saved));
    }
    onRequestsChanged?.();
  };

  const handleDeleteRequest = async (requestId: string) => {
    try {
      await deleteStaffRequest(requestId);
      setRequests(previous => previous.filter(request => request.id !== requestId));
      setSuccessMessage('Request deleted.');
      onRequestsChanged?.();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) throw new Error(error.message);
      throw error;
    }
  };

  const navigateTo = (tabId: string) => {
    if (view === 'requests') return;
    if (tabId === 'leave-preferences') setSubTab('leave');
    else if (tabId === 'shift-swap') setSubTab('shift-swap');
    else if (tabId === 'preferences') setSubTab('preferences');
    else if (tabId === 'dashboard') setSubTab('dashboard');
  };

  return (
    <div className="w-full animate-smooth-fade">
      <style>{`
        @keyframes smooth-fade { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes scale-up { from { opacity: 0; transform: scale(0.97); } to { opacity: 1; transform: scale(1); } }
        .animate-smooth-fade { animation: smooth-fade 0.3s cubic-bezier(0.4, 0, 0.2, 1); }
        .animate-scale-up { animation: scale-up 0.2s ease-out; }
        .animate-fade-in { animation: smooth-fade 0.2s ease-out; }
        .transition-soft { transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1); }
      `}</style>

      <div className="mb-6">
        {successMessage && <div role="status" className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-800"><span>{successMessage}</span><button type="button" aria-label="Dismiss confirmation" onClick={() => setSuccessMessage('')}><X size={18} /></button></div>}
        {loading && <p className="text-sm text-slate-500" role="status">Loading requests...</p>}
        {requestError && <p className="text-sm text-red-700" role="alert">{requestError}</p>}
        {rosterLoading && <p className="text-sm text-slate-500" role="status">Loading staff roster...</p>}
        {rosterError && <p className="text-sm text-red-700" role="alert">{rosterError}</p>}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-6 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 mb-2">{view === 'requests' ? 'My Request' : view === 'overview' ? 'Request Center' : 'Staff Request Center'}</h2>
            <p className="text-slate-600 max-w-2xl text-sm leading-relaxed">
              {view === 'requests' ? 'View your personal request overview and track approval status.' : 'Manage your schedule, leave requests, shift swaps and preferred shifts.'}
            </p>
          </div>
        </div>

        {view !== 'requests' && <div className="bg-slate-100 p-1.5 rounded-2xl h-auto w-full max-w-2xl grid grid-cols-2 sm:flex gap-1">
          {[
            { id: 'dashboard', label: 'Overview', icon: Activity },
            { id: 'leave', label: 'Leave', icon: CalendarDays },
            { id: 'shift-swap', label: 'Shift Swap', icon: ArrowRightLeft },
            { id: 'preferences', label: 'Set Preference', icon: Heart },
          ].map(t => (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as SubTab)}
              className={`flex-1 py-2.5 rounded-xl font-bold text-xs gap-1.5 flex items-center justify-center transition-colors whitespace-nowrap ${
                subTab === t.id ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <t.icon size={16} />
              {t.label}
            </button>
          ))}
        </div>}
      </div>

      {subTab === 'dashboard' && (
        <DashboardView
          key={member.employeeId}
          roster={roster}
          ownRequests={ownRequests}
          rosterLoading={rosterLoading}
          rosterLabels={rosterLabels}
          user={user}
          pendingRequests={dashboardRequests}
          onNavigateToTab={navigateTo}
          onSelectSwapDraft={() => setSubTab('shift-swap')}
          onSubmitLeaveRequest={handleSubmitLeaveRequest}
          requests={requests}
          onUpdateRequestStatus={handleUpdateStatus}
          onDeleteRequest={handleDeleteRequest}
          view={view}
        />
      )}

      {subTab === 'leave' && (
        <AvailabilityLeaveView
          requestHistory={requests.filter(request => request.staffId === staffId)}
          availableEntitlements={balances}
          onSubmitLeaveRequest={handleSubmitLeaveRequest}
          onNavigateToTab={navigateTo}
        />
      )}

      {subTab === 'shift-swap' && (
        <ShiftSwap
          key={member.employeeId}
          upcomingShifts={upcomingShifts.filter(shift => !pendingSwapDates.has(shift.date))}
          pendingSwapCount={upcomingShifts.filter(shift => pendingSwapDates.has(shift.date)).length}
          colleagues={colleagues}
          colleagueRosters={colleagueRosters}
          activeShiftAliases={activeShiftAliases}
          shiftLabels={rosterLabels.shifts}
          poolLabels={rosterLabels.pools}
          loading={rosterLoading}
          draftKey={`op.swapDraft.${readAuthSession().user?.id ?? 'anonymous'}.${staffId}`}
          onSubmitSwap={handleSubmitSwapRequest}
        />
      )}

      {subTab === 'preferences' && (
        <ShiftPreferences
          key={member.employeeId}
          shifts={activeShifts}
          pools={member.pools}
          roster={roster}
          requests={ownRequests}
          balances={balances}
          loading={rosterLoading || loading}
          onSubmitRange={handleSubmitPreference}
        />
      )}
    </div>
  );
}

/* ============================================================
   DASHBOARD VIEW
   ============================================================ */
interface DashboardViewProps {
  view: 'all' | 'overview' | 'requests';
  roster: ServerEmployeeRosteringByDate;
  ownRequests: StaffRequest[];
  rosterLoading: boolean;
  rosterLabels: RosterLabels;
  user: UserProfile;
  pendingRequests: DashboardPendingRequest[];
  onNavigateToTab: (tabId: string) => void;
  onSelectSwapDraft: () => void;
  onSubmitLeaveRequest: (req: Partial<LeaveRequest>) => void;
  requests: LeaveRequest[];
  onUpdateRequestStatus: (id: string, s: RequestStatus) => Promise<void>;
  onDeleteRequest: (id: string) => Promise<void>;
}

function DashboardView({ roster, ownRequests, rosterLoading, rosterLabels, user, pendingRequests, onNavigateToTab, onSelectSwapDraft, onSubmitLeaveRequest, requests, onUpdateRequestStatus, onDeleteRequest, view }: DashboardViewProps) {
  const [selectedDate, setSelectedDate] = useState(() => {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  });
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showEffortModal, setShowEffortModal] = useState(false);
  const [profileMessage, setProfileMessage] = useState('');
  const [clinicalEffort, setClinicalEffort] = useState(70);
  const [researchEffort, setResearchEffort] = useState(20);
  const [adminEffort, setAdminEffort] = useState(10);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategoryFilter, setActiveCategoryFilter] = useState<'All' | 'leave' | 'shift'>('All');
  const [showRosterModal, setShowRosterModal] = useState(false);
  const [bannerAlert, setBannerAlert] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [selectedFloatSurgeon, setSelectedFloatSurgeon] = useState<string | null>(null);

  const [calendarMonth, setCalendarMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const monthLabel = calendarMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const getShiftForDay = (dayNum: number) => {
    const date = `${calendarMonth.getFullYear()}-${String(calendarMonth.getMonth() + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
    const approved = ownRequests.filter(item => item.status === 'APPROVED' && item.start_date <= date && item.end_date >= date);
    const timeOff = approved.find(isTimeOffRequest);
    if (timeOff) return { label: staffRequestTitle(timeOff), type: 'request' };
    const assignment = roster[date];
    // The roster is what counts; an approved preference is only shown while the roster doesn't include it yet.
    const preference = approved.find(item => !item.metadata?.swap);
    const swap = approved.find(item => item.metadata?.swap);
    const shiftName = (alias?: string | null) => (alias ? rosterLabels.shifts[alias]?.name || alias : '');
    const note = preference && preference.shift !== assignment?.shift ? `Preferred: ${shiftName(preference.shift)}` : undefined;
    if (!assignment?.shift && (preference || swap)) return { label: note ?? `Swap: ${shiftName(swap?.metadata?.preferred_shift)}`, type: 'request' };
    return assignment?.shift ? { note, label: assignment.shift === 'O' ? 'Off' : assignment.shift === 'V' ? 'Leave' : rosterLabels.shifts[assignment.shift]?.name || assignment.shift, time: rosterLabels.shifts[assignment.shift]?.time, type: 'roster', pool: assignment.pool ? rosterLabels.pools[assignment.pool] || assignment.pool : undefined } : null;
  };
  const firstDayOffset = (calendarMonth.getDay() + 6) % 7;
  const previousMonthDays = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 0).getDate();
  const monthDays = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate();
  const calendarDays = [
    ...Array.from({ length: firstDayOffset }, (_, index) => ({ day: previousMonthDays - firstDayOffset + index + 1, isPrevMonth: true })),
    ...Array.from({ length: monthDays }, (_, index) => ({ day: index + 1, isPrevMonth: false })),
  ];
  const selectedShift = selectedDate.startsWith(`${calendarMonth.getFullYear()}-${String(calendarMonth.getMonth() + 1).padStart(2, '0')}-`)
    ? getShiftForDay(Number(selectedDate.slice(8, 10)))
    : null;

  const liveRequests = useMemo(() => requests.filter(r => r.status !== 'Draft'), [requests]);
  const totalPending = liveRequests.filter(r => r.status === 'Pending' || r.status === 'Urgent Review' || r.status === 'Under Review').length;
  const urgentCount = liveRequests.filter(r => r.status === 'Urgent Review').length;

  const filteredRequests = useMemo(() => {
    return liveRequests.filter((r) => {
      const matchSearch = r.staffName.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          r.department.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          r.type.toLowerCase().includes(searchQuery.toLowerCase());
      const matchCategory = activeCategoryFilter === 'All' ? true : r.category === activeCategoryFilter;
      return matchSearch && matchCategory;
    });
  }, [liveRequests, searchQuery, activeCategoryFilter]);

  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const handleAction = async (id: string, status: RequestStatus, name: string) => {
    setReviewingId(id);
    setReviewError('');
    setBannerAlert('');
    try {
      await onUpdateRequestStatus(id, status);
      setBannerAlert(`Review saved for ${name}. See the request's current approval stage.`);
    } catch (error) {
      setReviewError(error instanceof Error ? error.message : 'Unable to save decision.');
    } finally {
      setReviewingId(null);
    }
  };
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [confirm, confirmDialog] = useConfirm();
  const handleDelete = async (id: string, label: string) => {
    if (!await confirm({ title: 'Delete request?', message: `Delete this ${label} request? This cannot be undone.`, confirmLabel: 'Delete', tone: 'danger' })) return;
    setDeletingId(id);
    setDeleteError('');
    try {
      await onDeleteRequest(id);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Unable to delete request.');
    } finally {
      setDeletingId(null);
    }
  };
  const deleteButton = (id: string, label: string, className = '') => (
    <button type="button" aria-label={`Delete ${label} request`} disabled={deletingId !== null} onClick={() => handleDelete(id, label)}
      className={`inline-flex items-center justify-center gap-1.5 border border-red-200 text-red-700 hover:bg-red-50 font-bold p-2 px-3 rounded-lg text-xs transition-soft disabled:opacity-50 ${className}`}>
      <Trash2 size={14} /> {deletingId === id ? 'Deleting…' : 'Delete request'}
    </button>
  );

  return (
    <div className="space-y-8">
      {confirmDialog}
      <div className="flex flex-col xl:flex-row gap-8">
        <div className="min-w-0 flex-1 space-y-8">
          {view !== 'requests' && <>
          <section aria-label="Schedule & Time-Off" className="bg-white rounded-2xl border border-slate-100 p-3 sm:p-6 md:p-8 shadow-sm">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 sm:gap-4 mb-4 sm:mb-6 px-1 sm:px-0">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Schedule & Time-Off</h3>
                <p className="text-xs text-slate-500 font-medium">Roster assignments and approved time off</p>
                {!rosterLoading && !Object.keys(roster).length && <p className="text-xs text-slate-500 mt-2">No saved roster assignments for this staff member.</p>}
              </div>
              <div className="flex w-full sm:w-auto items-center justify-between sm:justify-start gap-3">
                <span className="bg-slate-50 border border-slate-100 text-slate-800 px-4 py-1.5 rounded-lg text-xs font-bold">{monthLabel}</span>
                <div className="flex items-center gap-1">
                  <button aria-label="Previous month" onClick={() => setCalendarMonth(month => new Date(month.getFullYear(), month.getMonth() - 1, 1))} className="p-2 sm:p-1.5 rounded-lg border border-slate-100 hover:bg-slate-50 text-slate-600"><ChevronLeft size={16} /></button>
                  <button aria-label="Next month" onClick={() => setCalendarMonth(month => new Date(month.getFullYear(), month.getMonth() + 1, 1))} className="p-2 sm:p-1.5 rounded-lg border border-slate-100 hover:bg-slate-50 text-slate-600"><ChevronRight size={16} /></button>
                </div>
              </div>
            </div>

            <div className="sm:overflow-x-auto">
              <div className="sm:min-w-[640px]">
                <div className="grid grid-cols-7 border-b border-slate-100 pb-3 mb-3">
                  {['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map((d) => (
                    <div key={d} className="text-center text-[10px] sm:text-[11px] font-bold tracking-wider sm:tracking-widest text-slate-400">{d}</div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1 sm:gap-2">
                  {calendarDays.map(({ day, isPrevMonth }, index) => {
                    const shift = !isPrevMonth ? getShiftForDay(day) : null;
                    const cellDate = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - (isPrevMonth ? 1 : 0), day);
                    const date = `${cellDate.getFullYear()}-${String(cellDate.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                    const isSelected = !isPrevMonth && selectedDate === date;
                    return (
                      <button
                        type="button"
                        aria-label={`Schedule for ${date}`}
                        aria-pressed={isSelected}
                        disabled={isPrevMonth}
                        key={index}
                        onClick={() => setSelectedDate(date)}
                        className={`min-h-[3.25rem] sm:min-h-[100px] p-1 sm:p-2.5 rounded-lg sm:rounded-xl border transition-soft cursor-pointer flex flex-col items-center sm:items-stretch justify-between relative ${
                          isPrevMonth ? 'bg-slate-50/50 border-slate-50 text-slate-300 pointer-events-none' :
                          isSelected ? 'bg-blue-600 border-blue-600 text-white shadow-md shadow-blue-600/10' :
                          'bg-white border-slate-100 text-slate-800 hover:border-slate-300'
                        }`}
                      >
                        <span className={`text-xs font-bold ${isPrevMonth ? 'text-slate-300' : isSelected ? 'text-white' : 'text-slate-400'}`}>{day}</span>
                        {shift && <span aria-hidden="true" className={`sm:hidden mb-1 h-1.5 w-1.5 rounded-full ${isSelected ? 'bg-white' : shift.type === 'request' || shift.type === 'consultation' ? 'bg-teal-500' : 'bg-blue-600'}`} />}
                        {shift && (
                          <div className="mt-2 hidden sm:block">
                            {shift.type === 'request' && <div className="mt-1 p-2 rounded-lg bg-teal-50 text-teal-700 border border-teal-100 text-[10px] font-bold leading-snug break-words">{shift.label}</div>}
                            {shift.type === 'roster' && <div className="mt-1 p-2 rounded-lg bg-blue-50 text-blue-700 border border-blue-100 text-[10px] font-bold leading-snug break-words">{shift.label}{shift.time && <div className="mt-1 font-medium">{shift.time}</div>}{shift.pool && <div className="mt-1 font-medium">{shift.pool}</div>}{shift.note && <div className="mt-1 font-medium text-teal-700">{shift.note}</div>}</div>}
                            {shift.type === 'or-shift' && (
                              <div className={`mt-1 p-2 rounded-lg text-[10px] font-extrabold tracking-tight leading-snug ${
                                isSelected ? 'bg-white/20 text-white border border-white/10' : 'bg-blue-50 text-blue-700 border border-blue-100'
                              }`}>
                                OR Shift<div className="font-medium opacity-90">(08:00)</div>
                              </div>
                            )}
                            {shift.type === 'consultation' && (
                              <div className="mt-1 p-2 rounded-lg bg-teal-50 text-teal-700 border border-teal-100 text-[10px] font-extrabold tracking-tight leading-snug">Consultation</div>
                            )}
                            {shift.type === 'admin' && (
                              <div className="mt-1 p-2 rounded-lg bg-sky-50 text-sky-700 border border-sky-100 text-[10px] font-extrabold tracking-tight leading-snug">
                                Admin<div className="font-medium opacity-90">Half-Day</div>
                              </div>
                            )}
                          </div>
                        )}
                        {isSelected && <span className="hidden sm:block absolute bottom-1.5 right-1.5 w-1.5 h-1.5 bg-white rounded-full"></span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="sm:hidden mt-4 pt-4 border-t border-slate-100 px-1" aria-live="polite">
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Selected Day</p>
              <p className="mt-1 text-sm font-bold text-slate-900">{new Date(`${selectedDate}T00:00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
              {selectedShift ? <div className={`mt-2 rounded-lg border p-2.5 text-xs font-bold ${selectedShift.type === 'request' ? 'bg-teal-50 text-teal-700 border-teal-100' : 'bg-blue-50 text-blue-700 border-blue-100'}`}>
                <p>{selectedShift.label}</p>
                {(selectedShift.time || selectedShift.pool || selectedShift.note) && <p className="mt-0.5 font-medium">{[selectedShift.time, selectedShift.pool, selectedShift.note].filter(Boolean).join(' · ')}</p>}
              </div> : <p className="mt-1 text-xs font-semibold text-slate-400">No assignment</p>}
            </div>
          </section>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <button onClick={() => onNavigateToTab('leave-preferences')} className="group text-left bg-white rounded-2xl border border-slate-100 p-6 shadow-sm hover:shadow-md hover:border-slate-300 transition-soft cursor-pointer">
              <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center mb-4 transition-soft group-hover:scale-110">
                <CalendarIcon size={20} />
              </div>
              <h4 className="text-base font-bold text-slate-900 mb-1 group-hover:text-blue-700 transition-colors">Request Vacation</h4>
              <p className="text-slate-500 text-xs leading-relaxed">Submit planned leave for departmental review and approval.</p>
            </button>
            <button onClick={() => onNavigateToTab('shift-swap')} className="group text-left bg-white rounded-2xl border border-slate-100 p-6 shadow-sm hover:shadow-md hover:border-slate-300 transition-soft cursor-pointer">
              <div className="w-12 h-12 rounded-xl bg-purple-50 text-purple-700 flex items-center justify-center mb-4 transition-soft group-hover:scale-110">
                <Activity size={20} />
              </div>
              <h4 className="text-base font-bold text-slate-900 mb-1 group-hover:text-purple-700 transition-colors">Request Shift Swap</h4>
              <p className="text-slate-500 text-xs leading-relaxed">Coordinate shift exchanges with qualified departmental colleagues.</p>
            </button>
            <button onClick={() => onNavigateToTab('preferences')} className="group text-left bg-white rounded-2xl border border-slate-100 p-6 shadow-sm hover:shadow-md hover:border-slate-300 transition-soft cursor-pointer">
              <div className="w-12 h-12 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center mb-4 transition-soft group-hover:scale-110">
                <Heart size={20} />
              </div>
              <h4 className="text-base font-bold text-slate-900 mb-1 group-hover:text-teal-700 transition-colors">Set Preference</h4>
              <p className="text-slate-500 text-xs leading-relaxed">Choose the shifts you would like to work on specific days.</p>
            </button>
          </div>

          </>}

          {view !== 'overview' && <>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-6 sm:mt-8">
            <div className="bg-white rounded-2xl border border-slate-100 p-4 sm:p-6 flex items-center justify-between gap-2 shadow-sm">
              <div>
                <span className="text-3xl sm:text-4xl font-extrabold text-slate-900">{String(totalPending).padStart(2, '0')}</span>
                <p className="text-[10px] uppercase font-extrabold tracking-widest text-slate-400 mt-1">TOTAL PENDING</p>
              </div>
              <div className="hidden sm:flex w-12 h-12 shrink-0 bg-blue-50 text-blue-700 rounded-xl items-center justify-center"><Clock size={20} /></div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-100 p-4 sm:p-6 flex items-center justify-between gap-2 shadow-sm">
              <div>
                <span className="text-3xl sm:text-4xl font-extrabold text-red-600">{String(urgentCount).padStart(2, '0')}</span>
                <p className="text-[10px] uppercase font-extrabold tracking-widest text-slate-400 mt-1">URGENT REVIEW</p>
              </div>
              <div className="hidden sm:flex w-12 h-12 shrink-0 bg-red-50 text-red-600 rounded-xl items-center justify-center"><AlertTriangle size={20} /></div>
            </div>
            {view === 'all' && <div className="bg-white rounded-2xl border border-slate-100 p-4 sm:p-6 flex items-center justify-between gap-2 shadow-sm">
              <div>
                <span className="text-3xl sm:text-4xl font-extrabold text-teal-600">94%</span>
                <p className="text-[10px] uppercase font-extrabold tracking-widest text-slate-400 mt-1">COVERAGE RATE</p>
              </div>
              <div className="hidden sm:flex w-12 h-12 shrink-0 bg-teal-50 text-teal-600 rounded-xl items-center justify-center font-bold">%</div>
            </div>}
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3 w-full sm:w-auto">
              <div className="relative flex-1 sm:flex-initial">
                <Search size={16} className="text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search staff or request..."
                  className="w-full sm:w-72 bg-white border border-slate-200/60 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600 rounded-xl py-2 pl-9 pr-4 text-xs font-medium"
                />
              </div>
              <div className="hidden md:flex bg-slate-100 p-1 rounded-xl border border-slate-200/50">
                <button onClick={() => setActiveCategoryFilter('All')} className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-soft ${activeCategoryFilter === 'All' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'}`}>All</button>
                <button onClick={() => setActiveCategoryFilter('leave')} className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-soft ${activeCategoryFilter === 'leave' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'}`}>Leaves</button>
                <button onClick={() => setActiveCategoryFilter('shift')} className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-soft ${activeCategoryFilter === 'shift' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'}`}>Shifts</button>
              </div>
            </div>
            <button onClick={() => alert('Approval logs exported successfully.')} className="inline-flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs px-6 py-2 rounded-xl transition-soft w-full sm:w-auto">
              <Download size={16} /> Export Log
            </button>
          </div>

          {reviewError && <p role="alert" className="rounded-xl border border-red-100 bg-red-50 p-4 text-xs font-bold text-red-700">{reviewError}</p>}
          {bannerAlert && (
            <div className="bg-emerald-50 border border-emerald-100 text-emerald-800 p-4 rounded-xl text-xs font-bold animate-pulse text-center">{bannerAlert}</div>
          )}

          <div className="bg-white rounded-2xl border border-slate-100 overflow-hidden shadow-sm">
            <div className="md:overflow-x-auto">
              <table aria-label="Personal requests" className="block md:table w-full text-left border-collapse">
                <thead className="hidden md:table-header-group">
                  <tr className="border-b border-slate-100 text-[10px] font-extrabold text-slate-400 uppercase tracking-widest bg-slate-50/50">
                    <th className="p-4 px-6">Staff Member</th>
                    <th className="p-4">Request Type</th>
                    <th className="p-4">Timeline / Details</th>
                    <th className="p-4">Status</th>
                    <th className="p-4 text-right px-6">Actions</th>
                  </tr>
                </thead>
                <tbody className="block md:table-row-group divide-y divide-slate-100">
                  {filteredRequests.map((req) => (
                    <tr key={req.id} className="block md:table-row p-4 md:p-0 space-y-3 md:space-y-0 hover:bg-slate-50/50 transition-colors">
                      <td className="block md:table-cell md:p-4 md:px-6">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-full bg-blue-100 flex items-center justify-center text-blue-700 text-xs font-bold shrink-0">
                            {req.staffName.split(' ').map(n => n[0]).join('').slice(0, 2)}
                          </div>
                          <div className="text-left">
                            <p className="text-xs font-bold text-slate-900">{req.staffName}</p>
                            <p className="text-[10px] text-slate-500">{req.department}</p>
                          </div>
                        </div>
                      </td>
                      <td className="block md:table-cell md:p-4">
                        <div className="flex items-center gap-2">
                          {req.category === 'leave' ? <FileText size={16} className="text-blue-600" /> : <Activity size={16} className="text-purple-600" />}
                          <span className="text-xs font-bold text-slate-800">{req.type}</span>
                        </div>
                      </td>
                      <td className="block md:table-cell md:p-4 text-left">
                        <p className="text-xs font-bold text-slate-800">{req.startDate === req.endDate ? req.startDate : `${req.startDate} — ${req.endDate}`}</p>
                        <p className="text-[10px] text-slate-500 max-w-[200px] truncate" title={req.notes}>{req.notes}</p>
                        {req.targetColleague && <p className="mt-1 text-[10px] font-semibold text-slate-600">With {req.targetColleague}: {rosterLabels.shifts[req.originalShift || '']?.name || req.originalShift} ? {rosterLabels.shifts[req.targetShift || '']?.name || req.targetShift}</p>}
                        {req.swapOutcome && <p className="mt-1 text-[10px] font-bold text-emerald-700">{req.swapOutcome}</p>}
                        {req.status === 'Approved' && req.entitlementDeduction?.applied && (
                          <p className="mt-1 text-[10px] font-bold text-emerald-700">
                            {req.entitlementDeduction.days} {req.entitlementDeduction.days === 1 ? 'day' : 'days'} deducted · {req.entitlementDeduction.key}: {req.entitlementDeduction.before} → {req.entitlementDeduction.after}
                          </p>
                        )}
                        {req.status === 'Approved' && req.entitlementDeduction && !req.entitlementDeduction.applied && 'reason' in req.entitlementDeduction && (
                          <p className="mt-1 text-[10px] font-semibold text-slate-500">
                            No entitlement deduction ({req.entitlementDeduction.reason})
                          </p>
                        )}
                      </td>
                      <td className="block md:table-cell md:p-4">
                        <span className={`text-[9px] px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                          req.status === 'Urgent Review' ? 'bg-red-50 text-red-600 border border-red-100 animate-pulse' :
                          req.status === 'Pending' ? 'bg-blue-50 text-blue-700 border border-blue-100' :
                          req.status === 'Under Review' ? 'bg-amber-50 text-amber-600 border border-amber-100' :
                          req.status === 'Approved' ? 'bg-emerald-50 text-emerald-700 border border-emerald-100' :
                          'bg-slate-100 text-slate-500 border border-slate-200/50'
                        }`}>{req.approvalStage || req.status}</span>
                      </td>
                      <td className="block md:table-cell md:p-4 md:text-right md:px-6">
                        {req.status === 'Approved' || req.status === 'Rejected' ? (
                          <span className="text-xs font-bold text-slate-400 uppercase tracking-widest block md:py-2">Resolved</span>
                        ) : !req.canReview ? (req.canDelete ? deleteButton(req.id, req.type) : <span className="text-xs text-slate-500">Awaiting reviewer</span>) : (
                          <div className="flex items-center md:justify-end gap-2.5">
                            <button disabled={reviewingId !== null} onClick={() => handleAction(req.id, 'Approved', req.staffName)} className="bg-blue-600 hover:bg-blue-700 text-white font-bold p-2 px-3 rounded-lg text-xs transition-soft flex items-center gap-1.5 cursor-pointer">
                              <Check size={14} /> Accept
                            </button>
                            <button disabled={reviewingId !== null} onClick={() => handleAction(req.id, 'Rejected', req.staffName)} className="border border-slate-200/60 hover:bg-red-50 hover:text-red-700 text-slate-600 font-bold p-2 px-3 rounded-lg text-xs transition-soft flex items-center gap-1.5 cursor-pointer">
                              <X size={14} /> Reject
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredRequests.length === 0 && (
                    <tr className="block md:table-row">
                      <td colSpan={5} className="block md:table-cell p-8 text-center text-xs text-slate-400">No requests matching the current filters.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="p-4 px-6 border-t border-slate-100 bg-slate-50/50 flex justify-between items-center text-xs text-slate-500 font-medium">
              <span>Showing {filteredRequests.length} entries</span>
            </div>
          </div>
          </>}
        </div>

        {view !== 'overview' && (
        <div className="w-full xl:w-80 shrink-0 space-y-6">
          <div className="bg-white rounded-2xl border border-slate-100 p-6 shadow-sm">
            <div className="flex items-center gap-2 mb-6">
              <span className="w-1.5 h-6 bg-blue-600 rounded-full"></span>
              <h4 className="text-sm font-extrabold text-slate-950 uppercase tracking-wider">{view === 'requests' ? 'Request Status' : 'Pending Requests'}</h4>
            </div>
            <div className="space-y-6">
              {deleteError && <p role="alert" className="text-xs font-semibold text-red-700">{deleteError}</p>}
              {!pendingRequests.length && <p className="text-xs text-slate-500">No requests yet.</p>}
              {pendingRequests.map((req) => (
                <div key={req.id} className="border-b border-slate-50 pb-5 last:border-0 last:pb-0">
                  <div className="flex justify-between items-start gap-2 mb-2">
                    <h5 className="text-[12px] font-extrabold text-slate-900 tracking-tight leading-none">{req.title}</h5>
                    <span className={`text-[9px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider leading-none ${
                      req.badgeType === 'review' ? 'bg-blue-50 text-blue-700 border border-blue-100' :
                      req.badgeType === 'approved' ? 'bg-emerald-50 text-emerald-700 border border-emerald-100' :
                      req.badgeType === 'rejected' ? 'bg-red-50 text-red-700 border border-red-100' :
                      'bg-amber-50 text-amber-700 border border-amber-100'
                    }`}>{req.badgeText}</span>
                  </div>
                  <p className="text-xs text-slate-500 font-medium mb-3">{req.subtitle}</p>
                  {req.progress && (
                    <div className="space-y-1.5">
                      <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                        <div className="bg-blue-600 h-full rounded-full transition-soft" style={{ width: `${(req.progress.current / req.progress.total) * 100}%` }}></div>
                      </div>
                      <div className="flex justify-between text-[10px] text-slate-400 font-bold uppercase">
                        <span>Roster Sync</span>
                        <span>Step {req.progress.current} of {req.progress.total}</span>
                      </div>
                    </div>
                  )}
                  {req.details && <p className="text-[10px] italic text-slate-400 font-medium">{req.details}</p>}
                  {req.badgeType === 'approved' && req.entitlementDeduction?.applied && (
                    <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-[10px] font-bold text-emerald-700">
                      {req.entitlementDeduction.days} {req.entitlementDeduction.days === 1 ? 'day' : 'days'} · {req.entitlementDeduction.key}: {req.entitlementDeduction.before} → {req.entitlementDeduction.after}
                    </p>
                  )}
                  {req.canDelete && deleteButton(req.id, req.title.toLowerCase(), 'mt-2 w-full')}
                  {view !== 'requests' && req.badgeType === 'draft' && (
                    <button onClick={onSelectSwapDraft} className="mt-2 w-full inline-flex items-center justify-center gap-1.5 bg-slate-50 hover:bg-amber-100 hover:text-amber-800 transition-soft text-slate-600 px-3 py-2 rounded-xl text-xs font-bold">
                      <Edit3 size={14} /> Resume Editing
                    </button>
                  )}
                </div>
              ))}
            </div>
            {view !== 'requests' && <button onClick={() => onNavigateToTab('leave-preferences')} className="mt-6 w-full py-2.5 rounded-xl border border-slate-100 bg-slate-50/50 hover:bg-slate-50 text-xs font-bold text-slate-600 text-center transition-soft">
              View All Activity
            </button>}
          </div>
        </div>
        )}
      </div>

      {showProfileModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-2xl border border-slate-100 p-6 md:p-8 max-w-md w-full shadow-2xl relative animate-scale-up">
            <button onClick={() => setShowProfileModal(false)} className="absolute top-4 right-4 p-1 rounded-lg hover:bg-slate-50 text-slate-400 hover:text-slate-600">
              <X size={20} />
            </button>
            <div className="flex items-center gap-3 mb-6">
              <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center"><User size={20} /></div>
              <div>
                <h3 className="text-lg font-bold text-slate-950">Update Professional Profile</h3>
                <p className="text-xs text-slate-500">Credentialing & Directory Office</p>
              </div>
            </div>
            <form onSubmit={(e) => {
              e.preventDefault();
              setProfileMessage('Profile update requested. A copy has been submitted to medical affairs.');
              setTimeout(() => {
                onSubmitLeaveRequest({ staffName: user.name, staffCategory: user.role, department: user.department, avatarUrl: user.avatarUrl, category: 'leave', type: 'Profile Update', startDate: '2024-05-20', endDate: '2024-05-20', notes: 'Updated biography credentials.', status: 'Pending' });
                setShowProfileModal(false);
                setProfileMessage('');
              }, 2000);
            }} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Professional Degrees / Biography</label>
                <textarea rows={3} required placeholder="e.g. F.A.C.S. - Fellow of the American College of Surgeons; Senior Trauma Director."
                  className="w-full bg-slate-50 border border-slate-200/60 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600 rounded-xl py-2.5 px-4 text-xs font-medium" />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Specialty Fields</label>
                <input type="text" defaultValue="Cardiothoracic Surgery, Emergency Trauma Surgery"
                  className="w-full bg-slate-50 border border-slate-200/60 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600 rounded-xl py-2.5 px-4 text-xs font-medium" />
              </div>
              {profileMessage && (
                <div className="p-3 rounded-xl bg-orange-50 border border-orange-100 text-orange-800 text-[11px] font-bold animate-pulse text-center">{profileMessage}</div>
              )}
              <button type="submit" className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-2.5 rounded-xl text-xs transition-soft">
                Submit Profile Update
              </button>
            </form>
          </div>
        </div>
      )}

      {showEffortModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-2xl border border-slate-100 p-6 md:p-8 max-w-lg w-full shadow-2xl relative animate-scale-up">
            <button onClick={() => setShowEffortModal(false)} className="absolute top-4 right-4 p-1 rounded-lg hover:bg-slate-50 text-slate-400 hover:text-slate-600">
              <X size={20} />
            </button>
            <div className="flex items-center gap-3 mb-6">
              <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center"><PieChart size={20} /></div>
              <div>
                <h3 className="text-lg font-bold text-slate-950">Modify Effort Split</h3>
                <p className="text-xs text-slate-500">Academic & Clinical Time Allocation</p>
              </div>
            </div>
            <div className="space-y-6">
              <div>
                <div className="flex justify-between items-center text-xs font-bold text-slate-700 mb-1">
                  <span>Clinical Coverage (Surgical Shifts)</span>
                  <span className="text-blue-600">{clinicalEffort}%</span>
                </div>
                <input type="range" min="30" max="90" value={clinicalEffort}
                  onChange={(e) => {
                    const clinVal = parseInt(e.target.value);
                    setClinicalEffort(clinVal);
                    const remainder = 100 - clinVal;
                    setResearchEffort(Math.round(remainder * 0.6));
                    setAdminEffort(Math.round(remainder * 0.4));
                  }}
                  className="w-full h-1.5 bg-slate-100 rounded-lg appearance-none cursor-pointer accent-blue-600" />
              </div>
              <div>
                <div className="flex justify-between items-center text-xs font-bold text-slate-700 mb-1">
                  <span>Research & Academic Sabbatical</span>
                  <span className="text-blue-600">{researchEffort}%</span>
                </div>
                <input type="range" min="0" max="100" disabled value={researchEffort}
                  className="w-full h-1.5 bg-slate-100 rounded-lg appearance-none cursor-not-allowed accent-indigo-600 opacity-60" />
              </div>
              <div>
                <div className="flex justify-between items-center text-xs font-bold text-slate-700 mb-1">
                  <span>Department Administration & Board duties</span>
                  <span className="text-blue-600">{adminEffort}%</span>
                </div>
                <input type="range" min="0" max="100" disabled value={adminEffort}
                  className="w-full h-1.5 bg-slate-100 rounded-lg appearance-none cursor-not-allowed accent-teal-600 opacity-60" />
              </div>
              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">Calculated Time Allotment Impact</p>
                <div className="h-4 w-full rounded-full overflow-hidden flex text-white text-[10px] font-bold text-center">
                  <div style={{ width: `${clinicalEffort}%` }} className="bg-blue-600 flex items-center justify-center">{clinicalEffort >= 15 && 'Clinical'}</div>
                  <div style={{ width: `${researchEffort}%` }} className="bg-indigo-600 flex items-center justify-center">{researchEffort >= 15 && 'Research'}</div>
                  <div style={{ width: `${adminEffort}%` }} className="bg-teal-600 flex items-center justify-center">{adminEffort >= 15 && 'Admin'}</div>
                </div>
              </div>
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-100 text-[11px] text-slate-500 leading-relaxed">
                Changes saved will apply immediately to scheduling algorithms for Cycle Q4.
              </div>
              <button
                onClick={() => {
                  onSubmitLeaveRequest({
                    staffName: user.name, staffCategory: user.role, department: user.department, avatarUrl: user.avatarUrl,
                    category: 'leave', type: 'Role Split Shift', startDate: '2024-10-28', endDate: '2024-10-28',
                    notes: `Requested effort reallocation: Clinical ${clinicalEffort}%, Research ${researchEffort}%, Admin ${adminEffort}%`,
                    status: 'Pending',
                  });
                  setShowEffortModal(false);
                }}
                className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-2.5 rounded-xl text-xs transition-soft"
              >
                Apply Allocation Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {showRosterModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-2xl border border-slate-100 p-6 md:p-8 max-w-lg w-full shadow-2xl relative animate-scale-up">
            <button onClick={() => setShowRosterModal(false)} className="absolute top-4 right-4 p-1 rounded-lg hover:bg-slate-50 text-slate-400 hover:text-slate-600">
              <X size={20} />
            </button>
            <div className="flex items-center gap-3 mb-6">
              <div className="w-10 h-10 rounded-xl bg-teal-50 text-teal-800 flex items-center justify-center"><Users size={20} /></div>
              <div>
                <h3 className="text-lg font-bold text-slate-950">Floating Surgi-Pool</h3>
                <p className="text-xs text-slate-500">Available Cover Absences Resolve Desk</p>
              </div>
            </div>
            <div className="space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">The surgeons below match credentials in General and Trauma Surgery, and possess empty slots during the requested period:</p>
              <div className="space-y-3">
                {[
                  { id: 'fs-1', name: 'Dr. Arthur Pendelton', dept: 'Surgery Dept.', load: 'FTE 0.8', rating: 'Senior Specialist' },
                  { id: 'fs-2', name: 'Dr. Clara Oswald', dept: 'Cardiothoracic', load: 'FTE 0.9', rating: 'Attending Consultant' },
                ].map((sur) => {
                  const isPref = selectedFloatSurgeon === sur.id;
                  return (
                    <div key={sur.id} onClick={() => setSelectedFloatSurgeon(sur.id)}
                      className={`p-3 rounded-xl border transition-soft cursor-pointer flex items-center justify-between ${
                        isPref ? 'border-teal-600 bg-teal-50/20' : 'border-slate-100 bg-white hover:border-slate-200'
                      }`}>
                      <div>
                        <p className="text-xs font-bold text-slate-950">{sur.name}</p>
                        <p className="text-[10px] text-slate-500">{sur.dept} • {sur.rating}</p>
                      </div>
                      <span className="text-[10px] bg-slate-100 text-slate-800 font-bold px-2 py-1 rounded">{sur.load}</span>
                    </div>
                  );
                })}
              </div>
              {selectedFloatSurgeon && (
                <div className="p-3 bg-emerald-50 border border-emerald-100 rounded-xl text-emerald-800 text-[11px] font-medium leading-relaxed">
                  ✓ Selected cover. A digital draft message will invite them once the vacation is submitted.
                </div>
              )}
              <button onClick={() => { setShowRosterModal(false); setSelectedFloatSurgeon(null); setBannerAlert('Roster cover resolve setup registered! Coverage rate restored to 94%.'); setTimeout(() => setBannerAlert(''), 3000); }}
                className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-2.5 rounded-xl text-xs transition-soft">
                Assign Selected Coverage
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================
   AVAILABILITY & LEAVE VIEW
   ============================================================ */
interface AvailabilityLeaveProps {
  requestHistory: LeaveRequest[];
  availableEntitlements?: Record<string, number> | null;
  onSubmitLeaveRequest: (req: Partial<LeaveRequest>) => void | Promise<void>;
  onNavigateToTab: (tabId: string) => void;
}

function AvailabilityLeaveView({ requestHistory, availableEntitlements, onSubmitLeaveRequest, onNavigateToTab }: AvailabilityLeaveProps) {
  const [requestType, setRequestType] = useState('');
  const [catalogs, setCatalogs] = useState<{ leaveTypes: Array<{ name: string; entitlement_key?: string | null }> }>({ leaveTypes: [] });
  const [catalogLoading, setCatalogLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    getRequestCatalogs().then(result => {
      if (!cancelled) {
        setCatalogs(result);
        setRequestType(result.leaveTypes[0]?.entitlement_key || result.leaveTypes[0]?.name || '');
      }
    }).catch(error => { if (!cancelled) setSubmitMessage(error.message); })
      .finally(() => { if (!cancelled) setCatalogLoading(false); });
    return () => { cancelled = true; };
  }, []);
  const requestOptions = catalogs.leaveTypes.map(option => ({ value: option.entitlement_key || option.name, label: option.name }));
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState('');
  const [showCoverageCheck, setShowCoverageCheck] = useState(false);
  const approvedLeaveDays = requestHistory.filter(request => request.category === 'leave' && request.status === 'Approved').reduce((total, request) => total + Math.round((Date.parse(request.endDate) - Date.parse(request.startDate)) / 86400000) + 1, 0);
  const pendingShifts = requestHistory.filter(request => request.category === 'shift' && request.status === 'Pending').length;
  const selectedLeaveType = catalogs.leaveTypes.find(option => (option.entitlement_key || option.name) === requestType);
  const selectedLeaveKey = selectedLeaveType?.entitlement_key
    || (selectedLeaveType ? undefined : requestType);
  const applicableBalance = selectedLeaveKey && typeof availableEntitlements?.[selectedLeaveKey] === 'number' && Number.isFinite(availableEntitlements[selectedLeaveKey])
    ? availableEntitlements[selectedLeaveKey]
    : null;
  const calendarDayEstimate = inclusiveCalendarDays(startDate, endDate);
  const remainingLeaveDays = applicableBalance;
  const maximumEndDate = lastLeaveDate(startDate, remainingLeaveDays);
  const noLeaveBalance = remainingLeaveDays !== null && remainingLeaveDays < 1;

  useEffect(() => {
    if (endDate && ((startDate && endDate < startDate) || (maximumEndDate && endDate > maximumEndDate) || noLeaveBalance)) {
      setEndDate('');
    }
  }, [startDate, endDate, maximumEndDate, noLeaveBalance]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!requestType) { setSubmitMessage('Select a request type. Leave types must be configured by an administrator.'); return; }
    if (!startDate || !endDate) {
      alert('Please designate baseline Start and End dates for administrative log.');
      return;
    }
    if (startDate > endDate) {
      setSubmitMessage('End date must be on or after start date.');
      return;
    }
    if (noLeaveBalance) {
      setSubmitMessage('You have no remaining balance for this leave type.');
      return;
    }
    if (remainingLeaveDays !== null && calendarDayEstimate > remainingLeaveDays) {
      setSubmitMessage(`This leave type has ${remainingLeaveDays} ${remainingLeaveDays === 1 ? 'day' : 'days'} remaining. The selected range exceeds that balance.`);
      return;
    }
    setIsSubmitting(true);
    setSubmitMessage('Submitting request...');
    try {
      await onSubmitLeaveRequest({
        category: 'leave',
        type: selectedLeaveType?.name || requestType,
        leaveTypeKey: selectedLeaveKey,
        startDate,
        endDate,
        notes,
        status: 'Pending',
      });
      setSubmitMessage('Absence logged! Forwarded to supervisor approvals.');
      setStartDate(''); setEndDate(''); setNotes('');
      onNavigateToTab('dashboard');
    } catch (error) {
      setSubmitMessage(error instanceof Error ? error.message : 'Unable to submit request. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="pb-2 border-b border-slate-100">
        <div>
          <h2 className="text-3xl font-extrabold text-slate-950 tracking-tight mb-2">Leave Requests</h2>
          <p className="text-slate-600 max-w-lg text-sm leading-relaxed">
            Submit leave requests for supervisor review.
          </p>
        </div>
      </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-100 p-6 md:p-8 shadow-sm">
            <h3 className="text-sm font-bold text-primary uppercase tracking-wider mb-6 flex items-center gap-2">
              <CalendarIcon size={20} /> New Request
            </h3>
            <form onSubmit={handleSubmit} className="space-y-6">
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold text-slate-400 uppercase px-1 tracking-wider">Leave Type</label>
                <CatalogSelect
                  value={requestType}
                  onChange={setRequestType}
                  options={requestOptions}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold text-slate-400 uppercase px-1 tracking-wider">Start Date</label>
                  <input type="date" required disabled={noLeaveBalance} value={startDate} onChange={(e) => setStartDate(e.target.value)}
                    className="w-full bg-slate-50 border-none border-b-2 border-slate-100 focus:border-primary focus:ring-0 text-slate-900 font-medium px-4 py-3 rounded-t-xl transition-all outline-none" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold text-slate-400 uppercase px-1 tracking-wider">End Date</label>
                  <input type="date" required disabled={noLeaveBalance} min={startDate || undefined} max={maximumEndDate} value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full bg-slate-50 border-none border-b-2 border-slate-100 focus:border-primary focus:ring-0 text-slate-900 font-medium px-4 py-3 rounded-t-xl transition-all outline-none" />
                  {maximumEndDate && <p className="px-1 text-xs text-slate-500">Choose up to {remainingLeaveDays} {remainingLeaveDays === 1 ? 'day' : 'days'}, including the start date.</p>}
                </div>
              </div>
              {(selectedLeaveKey || calendarDayEstimate > 0) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" aria-label="Leave request estimate">
                  {selectedLeaveKey && <div className="rounded-xl border border-blue-100 bg-blue-50 px-4 py-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-blue-500">Applicable Balance</p>
                    <p className="mt-1 text-sm font-extrabold text-blue-900">
                      {applicableBalance === null ? 'No balance' : `${applicableBalance} days`}
                    </p>
                    {applicableBalance === null && <p className="mt-1 text-[11px] font-medium text-blue-800">This leave type isn't on your contract, so approval won't deduct any balance.</p>}
                  </div>}
                  {calendarDayEstimate > 0 && <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Calendar-Day Estimate</p>
                    <p className="mt-1 text-sm font-extrabold text-slate-900">{calendarDayEstimate} {calendarDayEstimate === 1 ? 'day' : 'days'} (inclusive)</p>
                  </div>}
                </div>
              )}
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold text-slate-400 uppercase px-1 tracking-wider">Notes & Justification</label>
                <textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)}
                  placeholder="Briefly describe the reason for leave (e.g., attending surgical conference or scheduling CME units)..."
                  className="w-full bg-slate-50 border-none border-b-2 border-slate-100 focus:border-primary focus:ring-0 text-slate-900 font-medium px-4 py-3 rounded-t-xl transition-all outline-none resize-none" />
              </div>
              {submitMessage && (
                <div className="p-4 rounded-xl bg-orange-50 border border-orange-100 text-orange-800 text-xs font-medium animate-pulse text-center">{submitMessage}</div>
              )}
              {!catalogLoading && !catalogs.leaveTypes.length && <p role="status" className="text-xs text-slate-600">No active leave types. An administrator must configure Settings &gt; Catalogs &gt; Leave Types.</p>}
              {noLeaveBalance && (
                <p role="alert" className="text-xs font-bold text-red-700">No remaining balance is available for this leave type.</p>
              )}
              <div className="pt-4 border-t border-slate-50 flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-4">
                <button type="submit" disabled={isSubmitting || catalogLoading || !requestType || noLeaveBalance}
                  className="bg-blue-600 hover:bg-blue-700 text-white px-8 py-3 rounded-xl text-xs font-bold shadow-md shadow-blue-600/10 transition-soft cursor-pointer text-center">
                  {isSubmitting ? 'Syncing...' : 'Submit Request'}
                </button>
              </div>
            </form>
          </div>

          <div className="lg:col-span-4 space-y-6">
            <div className="bg-blue-600 text-white p-6 md:p-8 rounded-2xl relative overflow-hidden shadow-md shadow-blue-600/10">
              <div className="relative z-10 space-y-6">
                <div>
                  <p className="text-blue-100 text-[10px] font-extrabold uppercase tracking-widest">Approved Leave</p>
                  <div className="flex items-baseline gap-2 mt-2">
                    <span className="text-5xl font-extrabold tracking-tight">{approvedLeaveDays}</span>
                    <span className="text-sm font-semibold text-blue-100">days approved</span>
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="text-[10px] text-blue-100 font-bold">{requestHistory.filter(request => request.category === 'leave' && request.status === 'Pending').length} leave requests pending</p>
                </div>
              </div>
              <div className="absolute -right-8 -bottom-8 opacity-10"><CalendarIcon size={176} /></div>
            </div>
            <div className="bg-white p-6 rounded-2xl border border-slate-100 space-y-4">
              <p className="text-slate-400 text-[11px] font-bold uppercase tracking-widest leading-none">Shift Requests</p>
              <div className="flex justify-between items-end">
                <div>
                  <span className="text-2xl font-extrabold text-slate-900">{pendingShifts}</span>
                  <span className="text-[11px] font-bold text-slate-500 ml-1.5">pending requests</span>
                </div>
                <div className="text-right">
                  <span className="text-lg font-extrabold text-teal-600">{requestHistory.filter(request => request.category === 'shift' && request.status === 'Approved').length}</span>
                  <p className="text-[9px] text-slate-400 uppercase font-bold tracking-wider leading-none">Approved</p>
                </div>
              </div>
              <div className="pt-3 border-t border-slate-100 flex justify-between text-xs font-bold">
                <span className="text-slate-500">Total Shift Requests</span>
                <span className="text-blue-700">{requestHistory.filter(request => request.category === 'shift').length}</span>
              </div>
            </div>
            <div className="bg-white p-6 rounded-2xl border border-slate-100 space-y-4">
              <h4 className="font-extrabold text-sm text-slate-900">Recent Activity</h4>
              <div className="space-y-4">
                {requestHistory.slice(0, 4).map(request => ({ icon: request.status === 'Approved' ? CheckCircle : Clock, color: request.status === 'Approved' ? 'emerald' : 'blue', title: `${request.type} (${request.status})`, date: `${request.startDate} - ${request.endDate}` })).map((item, i) => (
                  <div key={i} className={`flex items-start gap-3 ${i < 3 ? 'pb-3 border-b border-slate-50' : ''}`}>
                    <div className={`p-2 bg-${item.color}-50 text-${item.color}-600 rounded-lg shrink-0`} style={{ backgroundColor: `rgb(var(--${item.color}-50))` }}>
                      <item.icon size={16} className={`text-${item.color}-600`} />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-slate-900 leading-none mb-1">{item.title}</p>
                      <p className="text-[10px] text-slate-400 font-medium">{item.date}</p>
                    </div>
                  </div>
                ))}
                {!requestHistory.length && <p className="text-xs text-slate-500">No requests yet.</p>}
              </div>
            </div>
          </div>
        </div>

      {showCoverageCheck && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-2xl border border-slate-100 p-6 md:p-8 max-w-lg w-full shadow-2xl relative animate-scale-up">
            <button onClick={() => setShowCoverageCheck(false)} className="absolute top-4 right-4 p-1 rounded-lg hover:bg-slate-50 text-slate-400 hover:text-slate-600">
              <X size={20} />
            </button>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center"><Activity size={20} /></div>
              <div>
                <h3 className="text-lg font-bold text-slate-950">Unit Coverage Forecast</h3>
                <p className="text-xs text-slate-500">Live Roster Conflict Evaluation</p>
              </div>
            </div>
            <div className="space-y-4 my-4">
              <div className="bg-emerald-50 border border-emerald-100 p-3 rounded-xl text-emerald-800 text-xs">
                <p className="font-bold">✓ Direct Coverage Safe</p>
                <p className="mt-1">Surgeon staffing levels on requested dates are currently at <strong>92% capacity</strong>. No overlaps exist with other attending physicians.</p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="border border-slate-100 p-3 rounded-xl bg-slate-50/50">
                  <p className="text-slate-400 text-[10px] font-bold uppercase">Requested Schedule</p>
                  <p className="text-xs font-bold text-slate-800 mt-1">{startDate && endDate ? `${startDate} to ${endDate}` : 'No Dates Entered'}</p>
                </div>
                <div className="border border-slate-100 p-3 rounded-xl bg-slate-50/50">
                  <p className="text-slate-400 text-[10px] font-bold uppercase">Colliding Absences</p>
                  <p className="text-xs font-bold text-slate-800 mt-1">0 conflicts found</p>
                </div>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Applet parsed 12 active listings in Department of Surgery. Submitting this request is forecast as safe, maintaining optimal operating room coverage rates.
              </p>
            </div>
            <button onClick={() => setShowCoverageCheck(false)} className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-2.5 rounded-xl text-xs transition-soft">
              Acknowledge Coverage Forecast
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
