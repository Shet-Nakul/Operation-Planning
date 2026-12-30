import { useEffect, useState } from 'react';
import { getCatalogShifts, type ServerShift } from '../../services/api-catalogs';
import { getAllRosterings, mergeEmployeeRosterings, type ServerEmployeeRosteringByDate } from '../../services/api-rosterings';
import { getStaffRequests } from '../../services/api-staff-requests';
import { withApprovedTimeOff } from '../../lib/shiftRequests';
import EmployeeCalendar from './EmployeeCalendar';

export default function StaffCalendar({ employeeId, organizationId }: { employeeId: string; organizationId: number }) {
  const [assignments, setAssignments] = useState<ServerEmployeeRosteringByDate>({});
  const [shifts, setShifts] = useState<ServerShift[]>([]);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selectedDate, setSelectedDate] = useState<string | null>(() => {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    const refresh = () => setRefreshTick(previous => previous + 1);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setError('');
    Promise.all([getAllRosterings({ orgId: organizationId }), getCatalogShifts({ orgId: organizationId }), getStaffRequests(employeeId.replace(/^#/, ''))])
      .then(([rows, catalog, requests]) => {
        if (cancelled) return;
        const own = requests.filter(request => request.staff_id === employeeId.replace(/^#/, ''));
        setAssignments(withApprovedTimeOff(mergeEmployeeRosterings(rows, employeeId), own));
        setShifts(catalog);
      })
      .catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Unable to load employee calendar.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [employeeId, organizationId, refreshTick]);

  return <EmployeeCalendar assignments={assignments} shifts={shifts} month={month} selectedDate={selectedDate} loading={loading} error={error} onMonthChange={setMonth} onSelectDate={setSelectedDate} />;
}
