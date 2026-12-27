import type {
  BlockBooking, DateRangeBlockBooking, RenewablePool, RenewableResourceType, RenewableWeeklyTemplate, Weekday, WeeklyBlockBooking,
} from '../services/api-resource-status';

export const RESOURCE_TYPES: Array<{ value: RenewableResourceType; label: string }> = [
  { value: 'BED', label: 'Bed' },
  { value: 'EQUIPMENT', label: 'Equipment' },
  { value: 'ROOM', label: 'Room' },
  { value: 'DEVICE', label: 'Device' },
  { value: 'VEHICLE', label: 'Vehicle' },
];
export const WEEKDAYS: Weekday[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
export const MAX_NEW_UNITS = 1000;
export const HIGH_DEMAND_RATE = 0.9;

export type TimeRange = { start: string; end: string };
/** Open hours per day; an empty list means the pool is closed that day. */
export type WeekDraft = Record<Weekday, TimeRange[]>;

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export const dayLabel = (day: Weekday) => day[0].toUpperCase() + day.slice(1);
export const resourceTypeLabel = (type: string) => RESOURCE_TYPES.find(item => item.value === type)?.label ?? type;

export function weekDraftFrom(template?: RenewableWeeklyTemplate | null): WeekDraft {
  return Object.fromEntries(WEEKDAYS.map(day => [day, (template?.[day]?.hours ?? []).map(([start, end]) => ({ start, end }))])) as WeekDraft;
}

function sortedRanges<T extends TimeRange>(ranges: T[], day: Weekday): T[] {
  for (const range of ranges) {
    if (!TIME_PATTERN.test(range.start) || !TIME_PATTERN.test(range.end)) throw new Error(`Enter a start and end time for every range on ${dayLabel(day)}.`);
    if (range.start >= range.end) throw new Error(`Start time must be before end time on ${dayLabel(day)}.`);
  }
  const sorted = [...ranges].sort((a, b) => a.start.localeCompare(b.start));
  if (sorted.some((range, index) => index > 0 && range.start < sorted[index - 1].end)) throw new Error(`Time ranges overlap on ${dayLabel(day)}.`);
  return sorted;
}

export function buildWeeklyTemplate(draft: WeekDraft): RenewableWeeklyTemplate {
  const template: RenewableWeeklyTemplate = {};
  for (const day of WEEKDAYS) {
    if (draft[day].length) template[day] = { hours: sortedRanges(draft[day], day).map(range => [range.start, range.end]) };
  }
  return template;
}

const withReason = <T extends BlockBooking>(block: T): T => ({ ...block, reason: block.reason?.trim() || undefined });

export function buildBlockBookings(weekly: WeeklyBlockBooking[], dateRanges: DateRangeBlockBooking[]): BlockBooking[] {
  for (const block of dateRanges) {
    if (!block.from || !block.to) throw new Error('Enter both dates for every date-range block.');
    // The server treats a date-only end as the start of that day, so equal dates would block nothing.
    if (block.from >= block.to) throw new Error('A date-range block must end on a later date than it starts.');
  }
  return [...WEEKDAYS.flatMap(day => sortedRanges(weekly.filter(block => block.day === day), day)), ...dateRanges].map(withReason);
}

export function isValidUnitCount(count: number): boolean {
  return Number.isInteger(count) && count >= 1 && count <= MAX_NEW_UNITS;
}

/** Same numbering the server uses when it creates a pool's units. */
export function unitIds(prefix: string, count: number, first = 1): string[] {
  return Array.from({ length: count }, (_, index) => `${prefix}-${String(first + index).padStart(2, '0')}`);
}

export function nextUnitNumber(prefix: string, existing: string[]): number {
  return existing.reduce((highest, id) => {
    const suffix = id.startsWith(`${prefix}-`) ? id.slice(prefix.length + 1) : '';
    return /^\d+$/.test(suffix) ? Math.max(highest, Number(suffix)) : highest;
  }, 0) + 1;
}

export function summarizePools(pools: RenewablePool[]) {
  const total = (field: 'unit_count' | 'in_use' | 'available' | 'in_maintenance') => pools.reduce((sum, pool) => sum + (pool[field] ?? 0), 0);
  const units = total('unit_count');
  const inUse = total('in_use');
  return {
    units, inUse, available: total('available'), maintenance: total('in_maintenance'),
    utilization: units ? Math.round((inUse / units) * 100) : 0,
    highDemand: pools.filter(pool => pool.utilization_rate >= HIGH_DEMAND_RATE),
  };
}
