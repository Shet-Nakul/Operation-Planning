/**
 * Builds the request for the new solver's staff-to-patient matching (`WS /matching/`,
 * hospital_optimizations `resource_matching`), in the shape of its sample `allocation_request.json`:
 *
 *   { data: { staff, patient, staff_availability, shift_timing, previous, allocated },
 *     config: { <component>: {enabled, weight, hard?} }, start_date: "DD-MM-YYYY", time: "HH:MM" }
 *
 * One payload per scope: a ward (`ward_id`) or a department (`department_id`).
 *   - patient            = the beds (units) of the scope's renewable resource pools that have an acuity,
 *                          keyed by bed id (unit_id, or fields[bed_field]); acuteness = fields[acuity_field]
 *                          rounded and clamped to 0-10. A bed without an acuity is empty and left out.
 *   - staff_availability = the stored roster (Rostering.pool_centric) of the scope's staff pools for the
 *                          start day and the next day, keyed DD-MM-YYYY.
 *   - staff              = everyone on that roster: pool_fields.competency_score / min_assignment /
 *                          max_assignment (fields their pools define; request `defaults` when not set).
 *   - shift_timing       = every ACTIVE Shift catalog entry: alias -> [[start, end]] as "HH:MM".
 *   - previous           = saved results (PatientAllocation) of this scope from the previous 2 days (00:00
 *                          two days before the start day) up to the start, per staff member: the beds each had in each block
 *                          (continuity + acuity-load balancing). Staff not on this roster are left out
 *                          (the solver only accepts staff in `staff`).
 *   - allocated          = saved results (PatientAllocation) not yet done for the start day and the next
 *                          day (blocks ending after the start), per staff member; the solver keeps them.
 *                          Entries that no longer fit (bed empty, staff off duty, acuity above competency)
 *                          are dropped with a warning instead of making the solver fail.
 *
 * The solver splits the shifts into time blocks and assigns every bed to exactly one on-duty staff
 * member per block whose competency >= the bed's acuity. `analyseBlocks` mirrors that block split
 * so problems that would make the solver fail are reported here first.
 */
import prisma from '../models/prisma';
import { appDay, appDateTimeString, parseAppDateTime } from '../config/appTime';

/** Fixed solver config for now (the sample's weights); only the automatic adjustments below change it. */
export const DEFAULT_ALLOCATION_CONFIG: Record<string, { enabled: boolean; weight: number; hard?: boolean }> = {
  assignment: { enabled: true, weight: 0 },
  predefine: { enabled: true, weight: 5 },
  continuity: { enabled: true, weight: 3 },
  staff_acute_load: { enabled: true, weight: 1 },
  staff_max_assignment_load: { enabled: true, weight: 1, hard: false },
  staff_min_assignment_load: { enabled: true, weight: 1, hard: false },
  skill_shortage: { enabled: true, weight: 10 },
  skill_surplus: { enabled: true, weight: 1 },
};
/** The solver looks this far before the start for the block patients are continued from. */
const PAST_WINDOW_MS = 8 * 3600 * 1000;

export class AllocationError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

type Block = { start: Date; end: Date; staff: string[] };
type AllocationBlockInput = { start: string; end: string; assignments: string[] };

export interface AllocationInput {
  /** Optional filters: only groups with this department / ward. */
  wardId?: number;
  departmentId?: number;
  /** Only these groups (keys from buildAllocationGroups); used by the auto-trigger. */
  groupKeys?: string[];
  /** Start of the allocation; any instant. Default: now. */
  at?: Date;
  /** Unit field holding the bed id; default the unit's unit_id. */
  bedField?: string;
  acuityField?: string;
  defaults?: { competency_score?: number; min_assignment?: number; max_assignment?: number };
}

const pad = (n: number) => String(n).padStart(2, '0');
/** "YYYY-MM-DD" day value -> "DD-MM-YYYY". */
const solverDate = (isoDay: string) => `${isoDay.slice(8, 10)}-${isoDay.slice(5, 7)}-${isoDay.slice(0, 4)}`;
/** Instant -> "DD-MM-YYYYTHH:MM" wall clock in APP_TIMEZONE. */
export const solverDateTime = (at: Date) => {
  const s = appDateTimeString(at);
  return `${solverDate(s.slice(0, 10))}T${s.slice(11, 16)}`;
};
/** "6:00" / "06:00:00" -> "06:00"; null when it isn't a time. */
export function normalizeClock(value: unknown): string | null {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(value ?? '').trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return `${pad(+m[1])}:${m[2]}`;
}
/** Read a block time: ISO / naive (APP_TIMEZONE) or the solver's DD-MM-YYYYTHH:MM. */
export function parseBlockTime(value: string): Date {
  const m = /^(\d{2})-(\d{2})-(\d{4})T(\d{2}:\d{2})$/.exec(value.trim());
  return parseAppDateTime(m ? `${m[3]}-${m[2]}-${m[1]}T${m[4]}` : value);
}

/** Wall-clock day + "HH:MM" in APP_TIMEZONE -> instant. */
const atClock = (isoDay: string, clock: string) => parseAppDateTime(`${isoDay}T${clock}`);
const addDays = (isoDay: string, n: number) => {
  const d = new Date(`${isoDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Same split as the solver's AvailabilityBlockBuilder: every shift interval start/end is a boundary,
 * each stretch between boundaries is a block with the staff on duty (equal neighbours are merged).
 */
export function buildAvailabilityBlocks(
  availability: Record<string, Record<string, Record<string, string[]>>>,
  shiftTiming: Record<string, Array<[string, string]>>,
): Block[] {
  const events = new Map<number, Array<[string, number]>>();
  const push = (t: number, staff: string, change: number) => {
    if (!events.has(t)) events.set(t, []);
    events.get(t)!.push([staff, change]);
  };
  for (const dates of Object.values(availability)) {
    for (const [dateKey, shifts] of Object.entries(dates)) {
      const isoDay = `${dateKey.slice(6, 10)}-${dateKey.slice(3, 5)}-${dateKey.slice(0, 2)}`;
      for (const [shift, staffIds] of Object.entries(shifts)) {
        for (const [from, to] of shiftTiming[shift] ?? []) {
          const start = atClock(isoDay, from).getTime();
          let end = atClock(isoDay, to).getTime();
          if (end <= start) end = atClock(addDays(isoDay, 1), to).getTime();
          for (const staff of staffIds) { push(start, staff, 1); push(end, staff, -1); }
        }
      }
    }
  }
  const boundaries = [...events.keys()].sort((a, b) => a - b);
  const active = new Map<string, number>();
  const blocks: Block[] = [];
  for (let i = 0; i + 1 < boundaries.length; i++) {
    for (const [staff, change] of events.get(boundaries[i])!) active.set(staff, (active.get(staff) ?? 0) + change);
    const staff = [...active].filter(([, n]) => n > 0).map(([s]) => s).sort();
    const last = blocks[blocks.length - 1];
    if (last && last.staff.join() === staff.join()) last.end = new Date(boundaries[i + 1]);
    else blocks.push({ start: new Date(boundaries[i]), end: new Date(boundaries[i + 1]), staff });
  }
  return blocks;
}

/** Future/past split the solver makes, plus the problems that would make it fail. */
export function analyseBlocks(
  blocks: Block[],
  start: Date,
  competency: Record<string, number>,
  acuteness: Record<string, number>,
) {
  const s = start.getTime();
  const future = blocks.filter(b => b.end.getTime() >= s);
  const futureStarts = new Set(future.map(b => b.start.getTime()));
  // Latest first, like the solver (continuity continues patients from past[0]).
  const past = blocks
    .filter(b => b.end.getTime() >= s - PAST_WINDOW_MS && b.start.getTime() <= s && !futureStarts.has(b.start.getTime()))
    .sort((x, y) => y.start.getTime() - x.start.getTime());
  const problems: Array<{ start: string; end: string; problem: string; beds?: string[] }> = [];
  for (const b of future) {
    const when = { start: solverDateTime(b.start), end: solverDateTime(b.end) };
    if (b.staff.length === 0) {
      problems.push({ ...when, problem: 'No staff on duty in this block' });
      continue;
    }
    const best = Math.max(...b.staff.map(id => competency[id] ?? 0));
    const uncovered = Object.entries(acuteness).filter(([, a]) => a > best).map(([p]) => p);
    if (uncovered.length) {
      problems.push({ ...when, problem: `No on-duty staff member's competency (best ${best}) reaches these beds' acuity`, beds: uncovered });
    }
  }
  return { future, past, problems };
}

export type AllocationGroup = {
  /** "department:<id|none>|ward:<id|none>"; also the scope of the group's saved allocations. */
  key: string;
  name: string;
  department_id: number | null;
  department: string | null;
  ward_id: number | null;
  ward: string | null;
  staffPools: string[];
  resourcePools: Array<{ id: number; pool_id: string }>;
};

const groupKey = (departmentId: number | null, wardId: number | null) =>
  `department:${departmentId ?? 'none'}|ward:${wardId ?? 'none'}`;

/**
 * Group the organization's pools by (department, ward): the staff pools (ResourcePool, by department_id
 * and ward_id) and bed pools (RenewableResourcePool, by ward_id and its free-text department matched to a
 * Department by name) with the same department and ward form one group = one solver payload. A group
 * needs both kinds; bed pools with no matching staff pools (or no department and no ward) are reported.
 */
export async function buildAllocationGroups(organizationId: number) {
  const [departments, wards, staffPools, bedPools] = await Promise.all([
    prisma.department.findMany({ where: { organization_id: organizationId }, select: { id: true, name: true } }),
    prisma.ward.findMany({ where: { organization_id: organizationId }, select: { id: true, name: true } }),
    prisma.resourcePool.findMany({ where: { organization_id: organizationId }, select: { pool_id: true, department_id: true, ward_id: true }, orderBy: { pool_id: 'asc' } }),
    prisma.renewableResourcePool.findMany({ where: { organization_id: organizationId }, select: { id: true, pool_id: true, department: true, ward_id: true }, orderBy: { pool_id: 'asc' } }),
  ]);
  const deptName = new Map(departments.map(d => [d.id, d.name]));
  const deptByName = new Map(departments.map(d => [d.name.trim().toLowerCase(), d.id]));
  const wardName = new Map(wards.map(w => [w.id, w.name]));
  const groups = new Map<string, AllocationGroup>();
  const group = (departmentId: number | null, wardId: number | null) => {
    const key = groupKey(departmentId, wardId);
    if (!groups.has(key)) {
      const department = departmentId != null ? deptName.get(departmentId) ?? null : null;
      const ward = wardId != null ? wardName.get(wardId) ?? null : null;
      groups.set(key, {
        key, name: [department ?? 'No department', ward ?? 'no ward'].join(' / '),
        department_id: departmentId, department, ward_id: wardId, ward, staffPools: [], resourcePools: [],
      });
    }
    return groups.get(key)!;
  };
  for (const pool of staffPools) {
    if (pool.department_id == null && pool.ward_id == null) continue;
    group(pool.department_id, pool.ward_id).staffPools.push(pool.pool_id);
  }
  const unmatched: Array<{ pool_id: string; reason: string }> = [];
  for (const pool of bedPools) {
    const text = pool.department?.trim();
    const departmentId = text ? deptByName.get(text.toLowerCase()) ?? null : null;
    if (text && departmentId == null && pool.ward_id == null) {
      unmatched.push({ pool_id: pool.pool_id, reason: `department "${text}" is not in the Department catalog and it has no ward` });
      continue;
    }
    if (departmentId == null && pool.ward_id == null) {
      unmatched.push({ pool_id: pool.pool_id, reason: 'no department and no ward' });
      continue;
    }
    const g = group(departmentId, pool.ward_id);
    g.resourcePools.push({ id: pool.id, pool_id: pool.pool_id });
  }
  const result: AllocationGroup[] = [];
  for (const g of groups.values()) {
    if (!g.resourcePools.length) continue; // staff-only groups have no beds to allocate
    if (!g.staffPools.length) {
      for (const p of g.resourcePools) unmatched.push({ pool_id: p.pool_id, reason: `no staff pool has the same department and ward (${g.name})` });
      continue;
    }
    result.push(g);
  }
  return { groups: result, unmatched };
}

/** Build the solver payload of one group (see buildAllocationGroups). */
export async function prepareGroupPayload(organizationId: number, group: AllocationGroup, input: AllocationInput) {
  const start = input.at ?? new Date();
  const acuityField = input.acuityField ?? 'acuity_score';
  const warnings: string[] = [];
  const scopeName = group.name;
  const staffPools = group.staffPools.map(pool_id => ({ pool_id }));
  const resourcePools = group.resourcePools;

  // --- Beds: every unit with an acuity (a bed without one is empty) --------------------------------
  const units = await prisma.resourceUnit.findMany({ where: { pool_id: { in: resourcePools.map(p => p.id) } }, orderBy: { unit_id: 'asc' } });
  const patient: Record<string, { acuteness: number }> = {};
  const bedUnits: Record<string, string> = {};
  const noBedId: string[] = [];
  for (const unit of units) {
    const fields = (unit.fields ?? {}) as Record<string, unknown>;
    const rawAcuity = fields[acuityField];
    if (rawAcuity === null || rawAcuity === undefined || String(rawAcuity).trim() === '') continue;
    const acuity = Number(rawAcuity);
    if (!Number.isFinite(acuity)) { warnings.push(`${unit.unit_id}: ${acuityField} is not a number (${JSON.stringify(rawAcuity)}); left out`); continue; }
    let bedId = unit.unit_id;
    if (input.bedField) {
      const raw = fields[input.bedField];
      if (raw === null || raw === undefined || String(raw).trim() === '') { noBedId.push(unit.unit_id); continue; }
      bedId = String(raw).trim();
    }
    if (patient[bedId]) { warnings.push(`Bed id ${bedId} is on more than one unit (${bedUnits[bedId]}, ${unit.unit_id}); kept ${bedUnits[bedId]}`); continue; }
    if (unit.status === 'MAINTENANCE' || unit.status === 'BLOCKED') warnings.push(`${unit.unit_id} has an acuity but its status is ${unit.status}`);
    patient[bedId] = { acuteness: Math.min(10, Math.max(0, Math.round(acuity))) };
    bedUnits[bedId] = unit.unit_id;
  }
  if (noBedId.length) warnings.push(`No fields.${input.bedField} on ${noBedId.join(', ')}; left out`);
  if (!Object.keys(patient).length) {
    throw new AllocationError(409, `No occupied beds in ${scopeName}: no unit has fields.${acuityField} set`);
  }

  // --- Shifts and the stored roster ----------------------------------------------------------------
  const shifts = await prisma.shift.findMany({ where: { organization_id: organizationId, status: 'ACTIVE' } });
  const shiftClock: Record<string, [string, string]> = {};
  for (const shift of shifts) {
    const from = normalizeClock(shift.start_time);
    const to = normalizeClock(shift.end_time);
    if (!from || !to || from === to) { warnings.push(`Shift ${shift.alias} has no usable start/end time; left out`); continue; }
    shiftClock[shift.alias] = [from, to];
  }

  const startDay = appDay(start).toISOString().slice(0, 10);
  const dayKeys = [startDay, addDays(startDay, 1)]; // the start day and the next day
  const monthKeys = [...new Set(dayKeys.map(d => d.slice(0, 7)))];
  const rosters = await prisma.rostering.findMany({
    where: { organization_id: organizationId, OR: monthKeys.map(m => ({ year: +m.slice(0, 4), month: +m.slice(5, 7) })) },
  });
  const staffAvailability: Record<string, Record<string, Record<string, string[]>>> = {};
  const rosteredStaff = new Set<string>();
  for (const { pool_id } of staffPools) {
    for (const isoDay of dayKeys) {
      const row = rosters.find(r => r.year === +isoDay.slice(0, 4) && r.month === +isoDay.slice(5, 7));
      const day = ((row?.pool_centric ?? {}) as any)?.[pool_id]?.[isoDay] as Record<string, unknown> | undefined;
      if (!day) continue;
      for (const [shift, list] of Object.entries(day)) {
        if (!shiftClock[shift] || !Array.isArray(list)) continue; // O / V / DayOff and unknown codes
        const ids = list.map(String);
        if (!ids.length) continue;
        ((staffAvailability[pool_id] ??= {})[solverDate(isoDay)] ??= {})[shift] = ids;
        ids.forEach(id => rosteredStaff.add(id));
      }
    }
  }
  if (!rosteredStaff.size) {
    throw new AllocationError(409, `No staff of ${scopeName} are rostered from ${dayKeys[0]} to ${dayKeys[dayKeys.length - 1]}; run rostering first`);
  }

  // --- Staff profiles -------------------------------------------------------------------------------
  const staffRows = await prisma.staff.findMany({
    where: { organization_id: organizationId, staff_id: { in: [...rosteredStaff] } },
    select: { staff_id: true, pool_fields: true },
  });
  const staff: Record<string, { competency: number; 'min assignment': number; 'max assignment': number }> = {};
  const defaulted: string[] = [];
  for (const row of staffRows) {
    const { competency_score, min_assignment, max_assignment } = allocationValues(row.pool_fields);
    if (competency_score == null) defaulted.push(row.staff_id);
    const min = min_assignment ?? input.defaults?.min_assignment ?? 0;
    const max = Math.max(min, max_assignment ?? input.defaults?.max_assignment ?? Object.keys(patient).length);
    staff[row.staff_id] = { competency: competency_score ?? input.defaults?.competency_score ?? 5, 'min assignment': min, 'max assignment': max };
  }
  if (defaulted.length) warnings.push(`No pool_fields.competency_score set for ${defaulted.join(', ')}; used ${input.defaults?.competency_score ?? 5}`);
  const missing = [...rosteredStaff].filter(id => !staff[id]);
  if (missing.length) {
    warnings.push(`Rostered but not in this organization's staff (left out): ${missing.join(', ')}`);
    for (const dates of Object.values(staffAvailability)) for (const byShift of Object.values(dates)) {
      for (const shift of Object.keys(byShift)) {
        byShift[shift] = byShift[shift].filter(id => staff[id]);
        if (!byShift[shift].length) delete byShift[shift];
      }
    }
  }

  // Every ACTIVE catalog shift with its times (not only the ones on the roster).
  const shiftTiming: Record<string, Array<[string, string]>> = {};
  for (const [alias, clock] of Object.entries(shiftClock)) shiftTiming[alias] = [clock];

  // --- History and fixed assignments ---------------------------------------------------------------
  const scope = group.key;
  // The previous 2 days: 00:00 (APP_TIMEZONE) two days before the start day up to the start.
  const historyFrom = parseAppDateTime(addDays(startDay, -2));
  const saved = await prisma.patientAllocation.findMany({
    where: { organization_id: organizationId, scope, end_at: { gt: historyFrom, lte: start } },
    orderBy: { start_at: 'asc' },
  });
  const previous: Record<string, AllocationBlockInput[]> = {};
  for (const row of saved) {
    if (!staff[row.staff_id]) continue;
    const assignments = ((row.bed_ids ?? []) as string[]).filter(b => patient[b]); // beds emptied since drop out
    if (!assignments.length) continue;
    (previous[row.staff_id] ??= []).push({ start: solverDateTime(row.start_at), end: solverDateTime(row.end_at), assignments });
  }

  // --- Config ---------------------------------------------------------------------------------------
  const config: Record<string, { enabled: boolean; weight: number; hard?: boolean }> = JSON.parse(JSON.stringify(DEFAULT_ALLOCATION_CONFIG));

  // --- Mirror the solver's block split ---------------------------------------------------------------
  const competency = Object.fromEntries(Object.entries(staff).map(([id, p]) => [id, p.competency]));
  const acuteness = Object.fromEntries(Object.entries(patient).map(([id, p]) => [id, p.acuteness]));
  const blocks = buildAvailabilityBlocks(staffAvailability, shiftTiming);
  // The solver counts a block as upcoming when it ends at or after the start, so a block ending exactly
  // at the start (e.g. the gap before a 06:00 shift) would need beds assigned to it. It has no time
  // left in the window, so the solver gets the start one minute later; every real block stays upcoming.
  let solverStart = start;
  if (blocks.some(b => b.end.getTime() === start.getTime())) {
    solverStart = new Date(start.getTime() + 60_000);
    warnings.push(`A rostered block ends exactly at ${solverDateTime(start)}; the solver gets ${solverDateTime(solverStart)} so it isn't counted`);
  }
  const { future, past, problems } = analyseBlocks(blocks, solverStart, competency, acuteness);
  if (!future.length) problems.push({ start: solverDateTime(start), end: solverDateTime(start), problem: 'No rostered shift is on or after the start time' });
  // The solver's skill_shortage / skill_surplus look up every on-duty staff member for every bed,
  // but only staff with competency >= acuity can be assigned, so they fail (KeyError) when someone on
  // duty is below a bed's acuity. Turn them off then; shortage is always 0 for that reason anyway.
  const underQualified = future.some(b => b.staff.some(id => Object.values(acuteness).some(a => a > competency[id])));
  const skillOn = ['skill_shortage', 'skill_surplus'].filter(name => config[name].enabled);
  if (underQualified && skillOn.length) {
    skillOn.forEach(name => { config[name].enabled = false; });
    warnings.push(`Some on-duty staff are below a bed's acuity; ${skillOn.join(' and ')} turned off for this run (the solver fails on them in that case)`);
  }
  if (!past.length && config.continuity.enabled) {
    // The solver reads the last block before the start for continuity and fails when there is none.
    config.continuity.enabled = false;
    warnings.push('No rostered block in the 8 h before the start; continuity turned off for this run');
  }
  // --- allocated: saved results not yet done, for the start day and the next day --------------------
  // The solver must keep these (predefine), so entries that no longer fit are dropped rather than
  // sent: it fails when a fixed staff member isn't on duty in a block or is below a bed's acuity.
  const windowEnd = parseAppDateTime(addDays(startDay, 2));
  const planned = await prisma.patientAllocation.findMany({
    where: { organization_id: organizationId, scope, end_at: { gt: start }, start_at: { lt: windowEnd } },
    orderBy: { start_at: 'asc' },
  });
  const allocated: Record<string, AllocationBlockInput[]> = {};
  const dropped: string[] = [];
  for (const row of planned) {
    const label = `${row.staff_id} ${solverDateTime(row.start_at)}-${solverDateTime(row.end_at)}`;
    if (!staff[row.staff_id]) { dropped.push(`${label} (not on this roster)`); continue; }
    const from = row.start_at.getTime();
    const to = row.end_at.getTime();
    const offDuty = future.some(b => b.start.getTime() >= from && b.end.getTime() <= to && !b.staff.includes(row.staff_id));
    if (offDuty) { dropped.push(`${label} (no longer on duty then)`); continue; }
    const beds = (row.bed_ids ?? []) as string[];
    const emptied = beds.filter(b => !patient[b]);
    const tooAcute = beds.filter(b => patient[b] && acuteness[b] > competency[row.staff_id]);
    if (emptied.length) dropped.push(`${label}: ${emptied.join(', ')} (empty now)`);
    if (tooAcute.length) dropped.push(`${label}: ${tooAcute.join(', ')} (acuity now above competency ${competency[row.staff_id]})`);
    const keep = beds.filter(b => patient[b] && acuteness[b] <= competency[row.staff_id]);
    if (keep.length) (allocated[row.staff_id] ??= []).push({ start: solverDateTime(row.start_at), end: solverDateTime(row.end_at), assignments: keep });
  }
  if (dropped.length) warnings.push(`Saved assignments not kept: ${dropped.join('; ')}`);

  const payload = {
    data: { staff, patient, staff_availability: staffAvailability, shift_timing: shiftTiming, previous, allocated },
    config,
    start_date: solverDate(appDateTimeString(solverStart).slice(0, 10)),
    time: appDateTimeString(solverStart).slice(11, 16),
  };
  return {
    payload,
    scope,
    summary: {
      group: { key: group.key, name: group.name, department_id: group.department_id, department: group.department, ward_id: group.ward_id, ward: group.ward },
      start: solverDateTime(start),
      staff_pools: staffPools.map(p => p.pool_id),
      resource_pools: resourcePools.map(p => p.pool_id),
      beds: Object.entries(patient).map(([id, p]) => ({ bed_id: id, unit_id: bedUnits[id], acuteness: p.acuteness })),
      staff: Object.keys(staff).length,
      future_blocks: future.map(b => ({ start: solverDateTime(b.start), end: solverDateTime(b.end), staff: b.staff })),
      previous_blocks: Object.values(previous).reduce((n, l) => n + l.length, 0),
      problems,
      warnings,
    },
  };
}

/**
 * Payloads for every group (or only those matching department_id / ward_id). A group that can't be
 * built (no occupied beds, nobody rostered) is listed in `skipped` instead of failing the others.
 */
/**
 * competency_score / min_assignment / max_assignment from a staff member's pool_fields. A value that isn't a
 * whole number in range (competency 0-10, assignments >= 0) counts as not set.
 */
export function allocationValues(poolFields: unknown): { competency_score: number | null; min_assignment: number | null; max_assignment: number | null } {
  const f = poolFields && typeof poolFields === 'object' && !Array.isArray(poolFields) ? (poolFields as Record<string, unknown>) : {};
  const int = (v: unknown, lo: number, hi = Infinity) => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null);
  return {
    competency_score: int(f.competency_score, 0, 10),
    min_assignment: int(f.min_assignment, 0),
    max_assignment: int(f.max_assignment, 0),
  };
}

export async function prepareAllocationPayloads(organizationId: number, input: AllocationInput) {
  const { groups, unmatched } = await buildAllocationGroups(organizationId);
  const chosen = groups.filter(g =>
    (input.departmentId == null || g.department_id === input.departmentId) && (input.wardId == null || g.ward_id === input.wardId)
    && (input.groupKeys == null || input.groupKeys.includes(g.key)));
  if (!chosen.length) {
    const filter = input.departmentId != null || input.wardId != null;
    throw new AllocationError(409, filter
      ? 'No allocation group has that department/ward (a group needs bed pools and staff pools with the same department and ward)'
      : 'No allocation group: no bed pool shares a department and ward with a staff pool', { unmatched });
  }
  const prepared: Array<Awaited<ReturnType<typeof prepareGroupPayload>>> = [];
  const skipped: Array<{ group: string; name: string; reason: string }> = [];
  for (const group of chosen) {
    try {
      prepared.push(await prepareGroupPayload(organizationId, group, input));
    } catch (err) {
      if (!(err instanceof AllocationError)) throw err;
      skipped.push({ group: group.key, name: group.name, reason: err.message });
    }
  }
  return { prepared, skipped, unmatched };
}
