const STYLES: Record<string, { tile: string; badge: string; dot: string }> = {
  AVAILABLE: { tile: 'border-teal-600 bg-white', badge: 'bg-teal-100 text-teal-700', dot: 'bg-teal-600' },
  IN_USE: { tile: 'border-red-500 bg-red-50', badge: 'bg-red-100 text-red-700', dot: 'bg-red-500' },
  MAINTENANCE: { tile: 'border-amber-500 bg-amber-50', badge: 'bg-amber-100 text-amber-800', dot: 'bg-amber-500' },
  RESERVED: { tile: 'border-indigo-500 bg-indigo-50', badge: 'bg-indigo-100 text-indigo-700', dot: 'bg-indigo-500' },
  BLOCKED: { tile: 'border-slate-500 bg-slate-200', badge: 'bg-slate-200 text-slate-700', dot: 'bg-slate-500' },
};

export const UNIT_STATUSES = Object.keys(STYLES);

export const unitStatusStyle = (status: string) => STYLES[status] ?? { tile: 'border-slate-300 bg-slate-50', badge: 'bg-slate-100 text-slate-600', dot: 'bg-slate-300' };

export function unitStatusLabel(status: string): string {
  const text = status.replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}
