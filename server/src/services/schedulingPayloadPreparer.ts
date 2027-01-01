import prisma from '../models/prisma';
import logger from '../config/logger';
import { ContractType } from '@prisma/client';
import { weightedConstraints } from '../config/schedulingConfig';
import { appDay, appToday, appDateString } from '../config/appTime';

function toFiniteNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Solver looks up Python weekday names (`strftime("%A").lower()`), e.g. tuesday not tue. */
function toSolverWeeklyDemand(item: Record<string, any>): Record<string, number> {
  return {
    monday: toFiniteNumber(item.monday ?? item.mon),
    tuesday: toFiniteNumber(item.tuesday ?? item.tue),
    wednesday: toFiniteNumber(item.wednesday ?? item.wed),
    thursday: toFiniteNumber(item.thursday ?? item.thu),
    friday: toFiniteNumber(item.friday ?? item.fri),
    saturday: toFiniteNumber(item.saturday ?? item.sat),
    sunday: toFiniteNumber(item.sunday ?? item.sun),
  };
}

// keepSmallGroups: also build groups with fewer than 2 dynamic staff (swap feasibility needs
// the requester's group even when a full roster run would skip it).
// exactWindow: use triggerDate → endDate as given (swap feasibility sends only the days that are already planned).
export type ScheduleOptions = { triggerDate?: Date; endDate?: Date; poolIds?: string[]; keepSmallGroups?: boolean; exactWindow?: boolean };

// The solver's non-working pool (rest days "O" and vacation "V").
const NON_WORKING_POOL = 'DayOff';

export async function prepareSchedulePayload(
  organizationId: number,
  options?: ScheduleOptions
): Promise<any[]> {
  try {
    // Get staff data
    const staff = await prisma.staff.findMany({
      where: { organization_id: organizationId }
    });

    // Get resource pools
    const resourcePools = await prisma.resourcePool.findMany({
      where: { organization_id: organizationId },
      include: { demand_configs: { orderBy: { created_at: 'desc' }, take: 1 } }
    });

    // Get shifts
    const shifts = await prisma.shift.findMany({
      where: { organization_id: organizationId }
    });

    // Get contracts
    const contracts = await prisma.contract.findMany({
      where: { organization_id: organizationId }
    });

    // Prepare dynamic contracts and staff first
    const dynamicContracts = contracts.filter(c => c.type === ContractType.DYNAMIC);
    const dynamicContractIds = dynamicContracts.map(c => c.contract_id);
    const dynamicStaff = staff.filter(emp => 
      emp.contract_id !== null && dynamicContractIds.includes(emp.contract_id)
    );
    
    // Determine start date and horizon.
    // Dirty trigger (triggerDate supplied): start from today, cover remaining days of current month.
    // Normal trigger (cron / manual): start from first day of next month, full month.
    const currentDate = appToday(); // calendar day in APP_TIMEZONE
    let startDate: Date;
    let numDays: number;

    if (options?.triggerDate) {
      startDate = appDay(options.triggerDate);
      // 1. Get the last day of NEXT month
      const defaultEnd = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth() + 2, 0));
      const endDate = options.exactWindow && options.endDate
        ? appDay(options.endDate)
        : options.endDate && options.endDate > defaultEnd ? options.endDate : defaultEnd;

      // 2. Calculate the difference in days (adding 1 to make it inclusive of the start date)
      const diffTime = endDate.getTime() - startDate.getTime();
      numDays = Math.round(diffTime / (1000 * 60 * 60 * 24)) + 1;
    } else {
      startDate = new Date(Date.UTC(currentDate.getUTCFullYear(), currentDate.getUTCMonth() + 1, 1));
      numDays = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth() + 1, 0)).getUTCDate();
    }    
    const dateMap: Record<string, number> = {};
    
    for (let i = 0; i < numDays; i++) {
      const date = new Date(startDate);
      date.setUTCDate(startDate.getUTCDate() + i);
      const dateStr = date.toISOString().split('T')[0];
      dateMap[dateStr] = i;
    }
    
    // Prepare shift aliases and shift name to alias map
    const shiftAliases = shifts.map(s => s.alias || s.name.charAt(0));
    const shiftNameToAliasMap: Record<string, string> = {};
    shifts.forEach(s => {
      shiftNameToAliasMap[s.name] = s.alias || s.name.charAt(0);
    });
    
    // Group pools into solver jobs using union-find:
    // 1. pools with the same (department, ward) are joined (a pool with only one of the
    //    two is keyed by that one, e.g. department X with no ward);
    // 2. any pools that share a staff member are joined too, so nobody is solved in two
    //    payloads. Pools with neither department nor ward are grouped by step 2 only.
    // Pools with no staff are left out (nothing to roster).
    const buildPoolGroups = (
      poolEmployeeSets: Record<string, Set<string>>,
      poolLocationKey: Record<string, string | null>
    ) => {
      const pools = Object.keys(poolEmployeeSets).filter(p => poolEmployeeSets[p].size > 0);
      const parent: Record<string, string> = {};
      pools.forEach(p => parent[p] = p);

      const find = (x: string): string => {
        while (parent[x] !== x) {
          parent[x] = parent[parent[x]];
          x = parent[x];
        }
        return x;
      };

      const union = (a: string, b: string) => {
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb) {
          parent[rb] = ra;
        }
      };

      const poolByLocation: Record<string, string> = {};
      for (const pool of pools) {
        const key = poolLocationKey[pool];
        if (!key) continue;
        if (poolByLocation[key]) union(poolByLocation[key], pool);
        else poolByLocation[key] = pool;
      }

      for (let i = 0; i < pools.length; i++) {
        const p1 = pools[i];
        const s1 = poolEmployeeSets[p1];
        for (let j = i + 1; j < pools.length; j++) {
          const p2 = pools[j];
          const s2 = poolEmployeeSets[p2];
          let hasOverlap = false;
          for (const emp of s1) {
            if (s2.has(emp)) {
              hasOverlap = true;
              break;
            }
          }
          if (hasOverlap) {
            union(p1, p2);
          }
        }
      }

      const groupedEmployeeMap: Record<string, Set<string>> = {};
      const groupedPoolsMap: Record<string, Set<string>> = {};

      for (const poolId of pools) {
        const employeeSet = poolEmployeeSets[poolId];
        const root = find(poolId);
        if (!groupedEmployeeMap[root]) {
          groupedEmployeeMap[root] = new Set();
        }
        for (const emp of employeeSet) {
          groupedEmployeeMap[root].add(emp);
        }
        if (!groupedPoolsMap[root]) {
          groupedPoolsMap[root] = new Set();
        }
        groupedPoolsMap[root].add(poolId);
      }

      // Filter out groups with no employees
      const rootsWithEmployees = Object.keys(groupedEmployeeMap).filter(root => groupedEmployeeMap[root].size > 0);
      const groupedEmployee = rootsWithEmployees.map(root => Array.from(groupedEmployeeMap[root]));
      const groupPools: Record<number, string[]> = {};
      rootsWithEmployees.forEach((root, idx) => {
        groupPools[idx] = Array.from(groupedPoolsMap[root]);
      });
      return { groupedEmployee, groupPools };
    };

    // Create poolEmployeeSets
    const poolEmployeeSets: Record<string, Set<string>> = {};
    resourcePools.forEach(pool => {
      const employees = staff.filter(s => {
        const assignments = (s.pool_assignments as Array<{ pool_id?: string }>) || [];
        return assignments.some(a => a.pool_id === pool.pool_id);
      }).map(s => s.staff_id);
      poolEmployeeSets[pool.pool_id] = new Set(employees);
    });

    const poolLocationKey: Record<string, string | null> = {};
    resourcePools.forEach(pool => {
      poolLocationKey[pool.pool_id] = pool.department_id == null && pool.ward_id == null
        ? null
        : `department:${pool.department_id ?? '-'}|ward:${pool.ward_id ?? '-'}`;
    });

    // Get global forbidden patterns (once for all groups)
    const globalForbiddenPatterns = await prisma.forbiddenPattern.findFirst({
      where: { organization_id: organizationId, scope: 'GLOBAL' }
    });
    const constraintList = globalForbiddenPatterns?.forbidden_patterns as Array<any> || [];

    // Planned (not yet worked) schedule: every stored roster day from start_date (never
    // before today) to the end of the horizon. The horizon can span two months (a dirty
    // trigger runs from today to the end of next month), so read every month it touches.
    const todayStr = appDateString();
    const horizonDates: string[] = [];
    for (let i = 0; i < numDays; i++) {
      const date = new Date(startDate);
      date.setUTCDate(startDate.getUTCDate() + i);
      horizonDates.push(date.toISOString().split('T')[0]);
    }
    const plannedDates = new Set(horizonDates.filter(date => date >= todayStr));
    const plannedMonths = [...new Set([...plannedDates].map(date => date.slice(0, 7)))];
    const plannedEmployeeCentric: Record<string, Record<string, any>> = {};
    for (const ym of plannedMonths) {
      const row = await prisma.rostering.findUnique({
        where: {
          organization_id_year_month: {
            organization_id: organizationId,
            year: Number(ym.slice(0, 4)),
            month: Number(ym.slice(5, 7)),
          }
        }
      });
      const employeeCentric = (row?.employee_centric ?? {}) as Record<string, Record<string, any>>;
      for (const [empId, schedule] of Object.entries(employeeCentric)) {
        for (const [date, entry] of Object.entries(schedule ?? {})) {
          if (date.slice(0, 7) === ym && plannedDates.has(date)) {
            (plannedEmployeeCentric[empId] ??= {})[date] = entry;
          }
        }
      }
    }

    const acceptedStaffRequests = await prisma.leaveShiftRequest.findMany({
      where: {
        organization_id: organizationId,
        status: 'APPROVED'
      },
      include: { staff: true },
      orderBy: [{ updated_by_at: 'asc' }, { id: 'asc' }],
    });

    // previous_schedules = real history from attendance, for the solver's look-back window
    // (3 × horizon days before start_date), never after today. Per staff member and day:
    //  - PRESENT -> {pool, shift alias}; with several PRESENT shifts the latest-starting one
    //    counts (it decides next-day rest). Pool = the stored roster's pool for that day if it
    //    is a real pool, else the staff member's first assigned pool.
    //  - only ABSENT -> {pool: "DayOff", shift: "V"} if an approved LEAVE covers the day, else "O".
    //  - no attendance -> the day is left out.
    const historyEnd = (() => {
      const dayBeforeStart = new Date(startDate);
      dayBeforeStart.setUTCDate(dayBeforeStart.getUTCDate() - 1);
      const last = dayBeforeStart.toISOString().split('T')[0];
      return last < todayStr ? last : todayStr;
    })();
    const historyStartDate = new Date(startDate);
    historyStartDate.setUTCDate(historyStartDate.getUTCDate() - numDays * 3);
    const historyStart = historyStartDate.toISOString().split('T')[0];

    const attendanceRows = historyStart <= historyEnd
      ? await prisma.attendance.findMany({
          where: { organization_id: organizationId, date: { gte: historyStart, lte: historyEnd } },
          include: { shift: true, staff: { select: { staff_id: true, pool_assignments: true } } },
        })
      : [];

    const historyRosterPool: Record<string, Record<string, string | null>> = {};
    const historyMonths = [...new Set(attendanceRows.map((row: any) => row.date.slice(0, 7)))];
    for (const ym of historyMonths) {
      const row = await prisma.rostering.findUnique({
        where: { organization_id_year_month: { organization_id: organizationId, year: Number(ym.slice(0, 4)), month: Number(ym.slice(5, 7)) } }
      });
      const employeeCentric = (row?.employee_centric ?? {}) as Record<string, Record<string, any>>;
      for (const [empId, schedule] of Object.entries(employeeCentric)) {
        for (const [date, entry] of Object.entries(schedule ?? {})) {
          if (date.slice(0, 7) === ym) (historyRosterPool[empId] ??= {})[date] = entry?.pool ?? null;
        }
      }
    }

    const approvedLeaveDays = new Set<string>();
    acceptedStaffRequests.forEach((request: any) => {
      if (request.request_type !== 'LEAVE' || !request.staff?.staff_id) return;
      const cursor = new Date(`${request.start_date}T00:00:00Z`);
      const stop = new Date(`${request.end_date}T00:00:00Z`);
      while (cursor <= stop) {
        approvedLeaveDays.add(`${request.staff.staff_id}|${cursor.toISOString().split('T')[0]}`);
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
    });

    const attendanceByStaffDay: Record<string, Record<string, any[]>> = {};
    attendanceRows.forEach((row: any) => {
      const empId = row.staff?.staff_id;
      if (!empId) return;
      ((attendanceByStaffDay[empId] ??= {})[row.date] ??= []).push(row);
    });
    const attendanceHistory: Record<string, Record<string, { pool: string; shift: string }>> = {};
    for (const [empId, days] of Object.entries(attendanceByStaffDay)) {
      for (const [date, rows] of Object.entries(days)) {
        const present = rows
          .filter(row => row.status === 'PRESENT' && row.shift?.alias)
          .sort((a, b) => String(a.shift.start_time).localeCompare(String(b.shift.start_time)));
        let entry: { pool: string; shift: string };
        if (present.length > 0) {
          const worked = present[present.length - 1];
          const rosterPool = historyRosterPool[empId]?.[date];
          const firstPool = ((worked.staff?.pool_assignments as Array<{ pool_id?: string }>) || []).find(a => a.pool_id)?.pool_id;
          const pool = rosterPool && rosterPool !== NON_WORKING_POOL ? rosterPool : firstPool ?? NON_WORKING_POOL;
          entry = { pool, shift: worked.shift.alias };
        } else {
          entry = { pool: NON_WORKING_POOL, shift: approvedLeaveDays.has(`${empId}|${date}`) ? 'V' : 'O' };
        }
        (attendanceHistory[empId] ??= {})[date] = entry;
      }
    }

    const formatRequestDay = (date: Date) => appDateString(date);
    const getDatesBetween = (start: string, end: string) => {
      const dates: string[] = [];
      let current = new Date(`${start}T00:00:00Z`);
      const stop = new Date(`${end}T00:00:00Z`);
      while (current <= stop) {
        dates.push(current.toISOString().split('T')[0]);
        current.setUTCDate(current.getUTCDate() + 1);
      }
      return dates;
    };

    const acceptedRequestMap: Record<string, Array<{ pool: string | null; shift: string | null; day_of_request: string; start_date: string; end_date: string }>> = {};
    acceptedStaffRequests.forEach((request: any) => {
      const staffExternalId = request.staff?.staff_id;
      if (!staffExternalId) return;
      const poolId = typeof request.metadata?.pool_id === 'string' ? request.metadata.pool_id : null;
      const shift = request.metadata?.swap ? request.metadata.preferred_shift : request.shift_preference || "V";
      if (typeof shift !== 'string' || !shift) throw new Error(`Approved request ${request.id} is missing its requested shift`);
      const requestDate = formatRequestDay(request.created_at ? new Date(request.created_at) : new Date());

      if (!acceptedRequestMap[staffExternalId]) {
        acceptedRequestMap[staffExternalId] = [];
      }
      acceptedRequestMap[staffExternalId].push({
        pool: poolId,
        shift,
        day_of_request: requestDate,
        start_date: request.start_date,
        end_date: request.end_date
      });
      if (request.metadata?.swap) {
        const targetId = request.metadata.target_staff_code
          ?? (typeof request.metadata.target_staff_id === 'string' ? request.metadata.target_staff_id : staff.find(member => member.id === request.metadata.target_staff_id)?.staff_id);
        if (typeof targetId !== 'string' || !targetId || !request.shift_preference) throw new Error(`Approved swap ${request.id} is missing its colleague or original shift`);
        (acceptedRequestMap[targetId] ??= []).push({
          pool: null, shift: request.shift_preference, day_of_request: requestDate,
          start_date: request.start_date, end_date: request.end_date,
        });
      }
    });

    // Helper to convert camelCase to snake_case
    const toSnakeCase = (str: string) => str.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);

    // Helper to find constraint by name
    const findConstraint = (name: string) => constraintList.find((c: any) => c.name === name);

    const { groupedEmployee, groupPools } = buildPoolGroups(poolEmployeeSets, poolLocationKey);

    // Helper to prepare a single payload for a group
    const preparePayloadForGroup = (allGroupEmployeeIds: string[], groupPoolIds: string[]): any | null => {
        // The solver needs each of a staff member's pools' primary_role in their roles
        // (roles_distribution); otherwise it fails with a KeyError. Drop such pools from that
        // staff member, and leave out staff with no pool left (they could never be rostered).
        const poolRole: Record<string, string | null> = {};
        resourcePools.filter(pool => groupPoolIds.includes(pool.pool_id)).forEach(pool => { poolRole[pool.pool_id] = pool.primary_role ?? null; });
        const eligiblePools: Record<string, string[]> = {};
        const droppedPools: Array<{ staff_id: string; pool_id: string; pool_role: string | null }> = [];
        const droppedStaff: string[] = [];
        allGroupEmployeeIds.forEach(empId => {
            const member = staff.find(s => s.staff_id === empId);
            const roles = new Set(((member?.roles as string[]) || []));
            const pools = ((member?.pool_assignments as Array<{ pool_id?: string }>) || [])
                .flatMap(a => (a.pool_id && groupPoolIds.includes(a.pool_id) ? [a.pool_id] : []));
            const kept = pools.filter(pool => poolRole[pool] != null && roles.has(poolRole[pool] as string));
            pools.filter(pool => !kept.includes(pool)).forEach(pool => droppedPools.push({ staff_id: empId, pool_id: pool, pool_role: poolRole[pool] }));
            if (kept.length > 0) eligiblePools[empId] = kept;
            else droppedStaff.push(empId);
        });
        if (droppedPools.length > 0) {
            logger.warn('Roster payload: pools dropped where the staff member lacks the pool role', { groupPoolIds, droppedPools, droppedStaff });
        }
        const groupEmployeeIds = allGroupEmployeeIds.filter(empId => eligiblePools[empId]);

        // Prepare shift requirements
        const shiftRequirements: Record<string, any> = {};
        
        // Process only the resource pools in this group
        resourcePools.filter(pool => groupPoolIds.includes(pool.pool_id)).forEach(pool => {
            // Compute employees: only include those in this group
            const employees = staff.filter(s => {
                return groupEmployeeIds.includes(s.staff_id) && (eligiblePools[s.staff_id] || []).includes(pool.pool_id);
            }).map(s => s.staff_id);
            
            // Skip if no employees
            if (employees.length === 0) {
                return;
            }
            
            // Prepare demand matrix - use demand config if available and replace shift name with alias
            let demandMatrix: Record<string, any> = {};

            if (pool.demand_configs && pool.demand_configs.length > 0) {
                const rows = Array.isArray(pool.demand_configs[0].demand_matrix)
                    ? (pool.demand_configs[0].demand_matrix as any[])
                    : [];
                demandMatrix = rows.reduce(
                    (acc, item) => {
                        const shiftAlias =
                            shiftNameToAliasMap[item.shift] || item.shift;
                        if (!shiftAlias) return acc;

                        acc[shiftAlias] = toSolverWeeklyDemand(item);

                        return acc;
                    },
                    {} as Record<string, any>
                );
            }
            
            // Only include if we have demand matrix
            if (Object.keys(demandMatrix).length > 0) {
                shiftRequirements[pool.pool_id] = demandMatrix;
            }
        });

        // Prepare pools object, and whether each pool's demand is a hard rule
        const poolsMap: Record<string, any> = {};
        const poolDemandHard: Record<string, boolean> = {};
        // Only pools at least one staff member here can work (others have no one to roster).
        const workablePools = new Set(Object.values(eligiblePools).flat());
        resourcePools.filter(pool => groupPoolIds.includes(pool.pool_id) && workablePools.has(pool.pool_id)).forEach(pool => {
            poolsMap[pool.pool_id] = pool.primary_role;
            poolDemandHard[pool.pool_id] = pool.demand_hard ?? true;
        });

        // Prepare employee profiles - include both dynamic and static contract employees in this group
        const employeeProfiles: Record<string, any> = {};
        
        // First process dynamic staff
        const groupDynamicStaff = dynamicStaff.filter(emp => groupEmployeeIds.includes(emp.staff_id));
        groupDynamicStaff.forEach((employee: any) => {
            const empKey = employee.staff_id;
            
            // Extract roles directly from employee
            const employeeRoles = employee.roles as string[] || [];
            
            // Prepare shifts and roles distribution
            const roleDistribution = employee.role_distribution as Record<string, number> || {};
            const rolesDist: Record<string, number> = {};
            
            employeeRoles.forEach((role: string) => {
                rolesDist[role] = roleDistribution[role] || (1 / employeeRoles.length);
            });

            // Extract pool assignments from staff (only include those in this group)
            const poolAssignments = eligiblePools[employee.staff_id] || [];
            
            employeeProfiles[empKey] = {
                roles_distribution: rolesDist,
                pools: poolAssignments,
                contract: employee.contract_id || 'default'
            };
        });

        // Then process static staff
        const staticContractIds = contracts.filter(c => c.type === ContractType.STATIC).map(c => c.contract_id);
        const staticStaff = staff.filter(emp => 
            emp.contract_id !== null && staticContractIds.includes(emp.contract_id) && groupEmployeeIds.includes(emp.staff_id)
        );

        staticStaff.forEach((employee: any) => {
            const empKey = employee.staff_id;
            
            // Extract roles directly from employee
            const employeeRoles = employee.roles as string[] || [];
            
            // Prepare shifts and roles distribution
            const roleDistribution = employee.role_distribution as Record<string, number> || {};
            const rolesDist: Record<string, number> = {};
            
            employeeRoles.forEach((role: string) => {
                rolesDist[role] = roleDistribution[role] || (1 / employeeRoles.length);
            });

            // Extract pool assignments from staff (only include those in this group)
            const poolAssignments = eligiblePools[employee.staff_id] || [];
            
            employeeProfiles[empKey] = {
                roles_distribution: rolesDist,
                pools: poolAssignments,
                contract: employee.contract_id,
                ...(employee.weekly_template && Object.keys(employee.weekly_template).length > 0 && { weekly_template: employee.weekly_template })
            };
        });

        // If less than 2 dynamic contract employees, skip this group
        if (groupDynamicStaff.length < 2 && !options?.keepSmallGroups) {
            return null;
        }

        // Prepare contracts - dynamic ones with constraints, static ones with null
        const contractsMap: Record<string, any> = {};

        // Add dynamic contracts with constraints first
        dynamicContracts.forEach(contract => {
            const contractConstraints: any[] = [];
            const config = contract.configuration as any || {};

            // Process scheduling rules
            if (config.schedulingRules) {
                Object.entries(config.schedulingRules).forEach(([ruleName, rule]: [string, any]) => {
                    const snakeName = toSnakeCase(ruleName);
                    const existingConstraint = findConstraint(snakeName);
                    contractConstraints.push({
                        name: snakeName,
                        active: rule.active || true,
                        hard: rule.mode === 'HARD',
                        weight: existingConstraint?.weight || 10,
                        reason: existingConstraint?.reason || 'Standard scheduling rule'
                    });
                });
            }

            // Process assignment limits
            if (config.assignmentLimits) {
                Object.entries(config.assignmentLimits).forEach(([ruleName, rule]: [string, any]) => {
                    const snakeName = toSnakeCase(ruleName);
                    const existingConstraint = findConstraint(snakeName);
                    contractConstraints.push({
                        name: snakeName,
                        active: rule.active || true,
                        hard: rule.mode === 'HARD',
                        weight: existingConstraint?.weight || 10,
                        value: rule.value,
                        reason: existingConstraint?.reason || 'Assignment limit'
                    });
                });
            }

            // Add forbidden patterns from constraints. The solver treats a pattern as forbidden only with
            // forbidden: true (otherwise it is a preferred pattern, and swap scoring never reports it).
            constraintList.forEach(constraint => {
                if (constraint.pattern) {
                    contractConstraints.push({ ...constraint, forbidden: constraint.forbidden !== false });
                }
            });

            contractsMap[contract.contract_id] = contractConstraints;
        });

        // Add static contracts with null values
        const staticContracts = contracts.filter(c => c.type === ContractType.STATIC);
        staticContracts.forEach(contract => {
            contractsMap[contract.contract_id] = null;
        });

        // previous_schedules: this group's attendance history (see attendanceHistory above)
        const previousSchedules: Record<string, any> = {};
        groupEmployeeIds.forEach(empId => {
            const history = attendanceHistory[empId];
            if (history && Object.keys(history).length > 0) {
                previousSchedules[empId] = Object.fromEntries(Object.entries(history).sort(([a], [b]) => a.localeCompare(b)));
            }
        });

        // assigned_schedules: this group's already-planned roster days, from start_date
        // (never before today) through the end of the horizon, across every month row
        const assignedSchedules: Record<string, any> = {};
        const allowedDates = new Set(horizonDates);
        groupEmployeeIds.forEach(empId => {
            const schedule = plannedEmployeeCentric[empId];
            if (schedule && Object.keys(schedule).length > 0) {
                assignedSchedules[empId] = { ...schedule };
            }
        });

        const preferredSchedules: Record<string, any> = {};
        groupEmployeeIds.forEach(empId => {
            const requests = acceptedRequestMap[empId] || [];
            const schedule: Record<string, any> = {};

            requests.forEach(request => {
                getDatesBetween(request.start_date, request.end_date).forEach(date => {
                    if (!allowedDates.has(date)) return;
                    schedule[date] = {
                        pool: request.pool,
                        shift: request.shift,
                        status: 'accepted',
                        day_of_request: request.day_of_request
                    };
                    // A saved assignment must not pin the employee to the pre-swap shift.
                    if (assignedSchedules[empId]) delete assignedSchedules[empId][date];
                });
            });

            if (Object.keys(schedule).length > 0) {
                preferredSchedules[empId] = schedule;
            }
        });
        logger.info(`Assigned Schedules`,{ assignedSchedules });
        logger.info(`Previous Schedules`,{ previousSchedules });
        return {
            start_date: startDate.toISOString().split('T')[0],
            horizon: numDays,
            pool_demand_hard: poolDemandHard,
            pool_role_map: poolsMap,
            employee_profiles: employeeProfiles,
            contracts: contractsMap,
            shift_requirements: shiftRequirements,
            preferred_schedules: preferredSchedules,
            assigned_schedules: assignedSchedules,
            previous_schedules: previousSchedules,
            weighted_constraints: weightedConstraints,
            swap_requests: [] as unknown[] // new solver's swap-scoring input; empty for a roster run (swap feasibility fills it)
        };
    };

    // Prepare payloads for all groups, filter out groups with less than 2 dynamic contract employees
    const payloads: any[] = [];
    const requestedPoolIds = options?.poolIds;
    for (let groupIdx = 0; groupIdx < groupedEmployee.length; groupIdx++) {
        if (requestedPoolIds && !groupPools[groupIdx].some(poolId => requestedPoolIds.includes(poolId))) continue;
        const groupEmployees = groupedEmployee[groupIdx];
        const payload = preparePayloadForGroup(groupEmployees, groupPools[groupIdx]);
        if (payload !== null) {
            payloads.push(payload);
        }
    }

    return payloads;
  } catch (error) {
    logger.error('Error preparing schedule payload:', error);
    throw error;
  }
}