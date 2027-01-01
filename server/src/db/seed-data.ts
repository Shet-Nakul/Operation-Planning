/**
 * Base seed data: "Riverside Medical Center", 400 staff across 2 departments and 5 wards,
 * laid out so that both solvers can run on it straight away:
 *   - rostering: every grouping case is present and every group can be solved;
 *   - bed allocation: each ward has a bed pool (12 beds, 10 occupied with an acuity) in the
 *     same department + ward as its staff pools; every staff pool defines competency_score /
 *     min_assignment / max_assignment as staff_fields, and staff hold their values in pool_fields.
 *
 * Used by db-starter-seed.ts (Docker on an empty database, `npm run seed`). Only touches the
 * organization named SEED_ORG_NAME (and the older demo name); other organizations stay.
 *
 * Ids follow the API's name-based logic (src/utils/logicalId.ts): staff STAFF-<initials>-####,
 * pools / departments / wards <first 3 letters of the first two words>-####, each number being the
 * next free one for its prefix (e.g. the four Cardiology Ward pools are CAR-WAR-0001..0004).
 * The short names below (CAR-RN, IM-FLOAT, ...) are only this file's keys for the pools.
 *
 * Layout (pool keys are <WARD>-<ROLE>):
 *   Internal Medicine: Cardiology (CAR), Respiratory (RES), General Medicine (GEN) wards
 *                      + IM-FLOAT (department, no ward)
 *   Surgery:           Orthopaedic (ORT), Post-Op Recovery (POR) wards
 *                      + SUR-FLOAT (department, no ward)
 *   No department/ward: HOSP-NIGHT (night float, grouped by its staff only)
 *   Each ward: RN (Registered Nurse), SN (Senior Nurse), CN (Charge Nurse), NA (Nursing Assistant),
 *              and a bed pool <WARD>-BEDS (units <WARD>-B01..B12).
 *
 * Grouping cases covered:
 *   - department + ward groups (ORT, POR on their own)
 *   - two wards merged by shared staff (4 CAR senior nurses also work RES-SN)
 *   - a department pool with no ward merged into a ward group by shared staff
 *     (3 IM-FLOAT nurses also work GEN-RN)
 *   - a department pool with no ward on its own (SUR-FLOAT)
 *   - a pool with neither department nor ward (HOSP-NIGHT)
 *   - staff with two pools (senior nurses: SN first, RN second)
 *   - full-time and part-time dynamic contracts, and static staff with a fixed weekly template
 *
 * Demand is hard (at least N) everywhere and sized so each pool's own first-pool staff can
 * cover it (the current solver only rosters a staff member's first pool).
 */
import bcrypt from 'bcrypt';
import { ContractType, PrismaClient } from '@prisma/client';
import { recordEntitlementGrant } from '../services/entitlementPeriods';
import { allocationStaffFieldDefinitions } from '../utils/staffPoolFields';
import { LogicalIdAllocator, nameCodePrefix, staffIdPrefix } from '../utils/logicalId';

export const SEED_ORG_NAME = 'Riverside Medical Center';
/** Name used by the earlier roster demo seed; removed on --reset too. */
const LEGACY_ORG_NAMES = ['Riverside Medical Center (roster demo)'];
const PREFIX = 'RMC';
const EMAIL_DOMAIN = 'riverside-demo.test';
const PASSWORD = 'password123';
const JOINED = new Date('2026-01-05T00:00:00Z');

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] as const;
const WEEKEND = ['saturday', 'sunday'] as const;
const DAYS = [...WEEKDAYS, ...WEEKEND];

const SHIFTS = [
  { name: 'Early', alias: 'E', start_time: '06:00', end_time: '14:00' },
  { name: 'Day', alias: 'D', start_time: '08:00', end_time: '16:00' },
  { name: 'Late', alias: 'L', start_time: '14:00', end_time: '22:00' },
  { name: 'Night', alias: 'N', start_time: '22:00', end_time: '06:00' },
];

const ROLES = {
  RN: 'Registered Nurse',
  SN: 'Senior Nurse',
  CN: 'Charge Nurse',
  NA: 'Nursing Assistant',
} as const;
type RoleCode = keyof typeof ROLES;

const ANNUAL_ENTITLEMENTS = {
  yearlyEntitledCasualLeaves: 12,
  yearlyEntitledSickLeaves: 10,
  monthlyEntitledPaidLeaves: 2,
  yearlyEntitledPreferredShifts: 12,
};

const LEAVE_TYPES = [
  { name: 'Casual Leave', entitlement_key: 'yearlyEntitledCasualLeaves' },
  { name: 'Sick Leave', entitlement_key: 'yearlyEntitledSickLeaves' },
  { name: 'Paid Leave', entitlement_key: 'monthlyEntitledPaidLeaves' },
];

const rule = (value: number) => ({ mode: 'HARD', value, active: true });
const weekendRules = {
  complete_weekends: { mode: 'HARD', active: true },
  no_free_day_before_working_weekend: { mode: 'HARD', active: true },
  no_night_shift_before_free_weekend: { mode: 'HARD', active: true },
  identical_shift_types_during_weekend: { mode: 'HARD', active: true },
};

const CONTRACTS = [
  {
    contract_id: `${PREFIX}-DYN-FT`,
    name: 'Full-time rotating',
    type: ContractType.DYNAMIC,
    configuration: {
      schedulingRules: weekendRules,
      assignmentLimits: {
        max_num_assignments: rule(22),
        min_num_assignments: rule(18),
        max_consecutive_working_days: rule(5),
        min_consecutive_working_days: rule(2),
        max_consecutive_free_days: rule(4),
        min_consecutive_free_days: rule(1),
        max_consecutive_working_weekends: rule(8),
        min_consecutive_working_weekends: rule(1),
      },
      annualEntitlements: ANNUAL_ENTITLEMENTS,
    },
  },
  {
    contract_id: `${PREFIX}-DYN-PT`,
    name: 'Part-time rotating',
    type: ContractType.DYNAMIC,
    configuration: {
      schedulingRules: weekendRules,
      assignmentLimits: {
        max_num_assignments: rule(14),
        min_num_assignments: rule(10),
        max_consecutive_working_days: rule(4),
        min_consecutive_working_days: rule(2),
        max_consecutive_free_days: rule(5),
        min_consecutive_free_days: rule(1),
        max_consecutive_working_weekends: rule(8),
        min_consecutive_working_weekends: rule(1),
      },
      annualEntitlements: ANNUAL_ENTITLEMENTS,
    },
  },
  {
    contract_id: `${PREFIX}-STA-01`,
    name: 'Static weekday',
    type: ContractType.STATIC,
    configuration: {
      weeklyHours: 40,
      weeklyBreakHours: 5,
      activeDaysPerWeek: 5,
      annualEntitlements: ANNUAL_ENTITLEMENTS,
    },
  },
];
const FT = CONTRACTS[0].contract_id;
const PT = CONTRACTS[1].contract_id;
const STATIC = CONTRACTS[2].contract_id;

// Soft shift-order rules. The payload's weighted_constraints names all of these, and the
// solver needs each one in every dynamic contract (KeyError otherwise).
const PATTERNS = [
  ['late_followed_early', ['L', 'E'], 28, 'Late → Early'],
  ['late_followed_night', ['L', 'N'], 28, 'Late → Night'],
  ['late_followed_day', ['L', 'D'], 14, 'Late → Day'],
  ['night_followed_early', ['N', 'E'], 28, 'Night → Early'],
  ['night_followed_day', ['N', 'D'], 28, 'Night → Day'],
  ['day_followed_night', ['D', 'N'], 14, 'Day → Night'],
  ['day_followed_early_followed_day', ['D', 'E', 'D'], 12, 'Day → Early → Day'],
].map(([name, pattern, weight, label]) => ({
  id: String(name).replace(/_/g, '-'),
  name,
  label,
  pattern,
  weight,
  hard: false,
  active: true,
  enabled: true,
  reason: `Avoid ${label}`,
  description: `Avoid ${label}`,
}));

/** Per-day demand for one pool: { Early: {weekday, weekend}, ... } by shift name. */
type Demand = Partial<Record<'Early' | 'Day' | 'Late' | 'Night', [weekday: number, weekend: number]>>;

const WARD_POOLS: Record<RoleCode, { demand: Demand }> = {
  RN: { demand: { Early: [4, 3], Day: [4, 3], Late: [3, 2], Night: [3, 2] } }, // 30 staff
  SN: { demand: { Early: [2, 1], Day: [2, 1], Late: [2, 1] } },              // 14 staff
  CN: { demand: { Early: [1, 1], Day: [1, 0], Late: [1, 1] } },              // 8 staff
  NA: { demand: { Early: [3, 2], Day: [3, 2], Late: [2, 1], Night: [1, 1] } }, // 18 staff
};

/** Staff per ward pool: [full-time, part-time, static]. 30 + 14 + 8 + 18 = 70 per ward. */
const WARD_STAFF: Record<RoleCode, [number, number, number]> = {
  RN: [26, 3, 1],
  SN: [12, 2, 0],
  CN: [8, 0, 0],
  NA: [14, 2, 2],
};

const DEPARTMENTS = [
  {
    key: 'IM',
    name: 'Internal Medicine',
    description: 'Medical inpatient wards',
    wards: [
      { code: 'CAR', name: 'Cardiology Ward' },
      { code: 'RES', name: 'Respiratory Ward' },
      { code: 'GEN', name: 'General Medicine Ward' },
    ],
    float: { code: 'IM-FLOAT', name: 'Internal Medicine Float Nurses', staff: 15, demand: { Early: [2, 1], Day: [2, 1], Late: [1, 1], Night: [1, 1] } as Demand },
  },
  {
    key: 'SUR',
    name: 'Surgery',
    description: 'Surgical inpatient wards',
    wards: [
      { code: 'ORT', name: 'Orthopaedic Ward' },
      { code: 'POR', name: 'Post-Op Recovery Ward' },
    ],
    float: { code: 'SUR-FLOAT', name: 'Surgery Float Nurses', staff: 15, demand: { Early: [2, 1], Day: [2, 1], Late: [1, 1], Night: [1, 1] } as Demand },
  },
];
const HOSPITAL_FLOAT = { code: 'HOSP-NIGHT', name: 'Hospital Night Float', staff: 20, demand: { Night: [8, 6] } as Demand };

const FIRST = ['Aarav', 'Maya', 'Liam', 'Priya', 'Noah', 'Sara', 'Ethan', 'Ananya', 'Lucas', 'Zoe', 'Rohan', 'Emma', 'Kabir', 'Chloe', 'Arjun', 'Isla', 'Dev', 'Nora', 'Vikram', 'Leah'];
const LAST = ['Rao', 'Fernandes', 'Patel', 'Iyer', 'Menon', 'Shah', 'Nair', 'Das', 'Kapoor', 'Reddy', 'Pillai', 'Joshi', 'Bose', 'Kulkarni', 'Sethi', 'Varma', 'Ghosh', 'Mathew', 'Khan', 'Dutta'];

function demandMatrix(demand: Demand) {
  return Object.entries(demand).map(([shift, [weekday, weekend]]) => ({
    shift,
    ...Object.fromEntries(WEEKDAYS.map(d => [d, weekday])),
    ...Object.fromEntries(WEEKEND.map(d => [d, weekend])),
  }));
}

function weeklyHours(demand: Demand) {
  return Object.values(demand).reduce((sum, [weekday, weekend]) => sum + (weekday * 5 + weekend * 2) * 8, 0);
}

/** Static staff: fixed Day shift Monday–Friday in their pool, weekends off. */
function staticTemplate(poolId: string) {
  return Object.fromEntries(DAYS.map(day => [day, WEEKDAYS.includes(day as any) ? { pool: poolId, shift: 'D' } : { pool: null, shift: 'O' }]));
}

const BEDS_PER_WARD = 12;
const OCCUPIED_BEDS = 10;
const BED_UNIT_FIELDS = [
  { key: 'bed_id', label: 'Bed', type: 'string' },
  { key: 'acuity_score', label: 'Acuity (0-10)', type: 'number' },
  { key: 'patient_id', label: 'Patient', type: 'string' },
];

/** Competency 0-10 by role, so on every shift someone on duty can take the most acute bed (7). */
function competencyFor(designation: string, n: number): number {
  if (designation === ROLES.CN) return 10;
  if (designation === ROLES.SN) return 8 + (n % 2);
  if (designation === ROLES.NA) return 4 + (n % 3);
  return 7 + (n % 3);
}

async function deleteOrganization(prisma: PrismaClient, organizationId: number) {
  const where = { organization_id: organizationId };
  const staffIds = (await prisma.staff.findMany({ where, select: { id: true } })).map(s => s.id);
  const poolIds = (await prisma.resourcePool.findMany({ where, select: { id: true } })).map(p => p.id);
  const bedPoolIds = (await prisma.renewableResourcePool.findMany({ where, select: { id: true } })).map(p => p.id);
  await prisma.$transaction([
    prisma.resourceEvent.deleteMany({ where }),
    prisma.resourceUnitReservation.deleteMany({ where: { unit: { pool_id: { in: bedPoolIds } } } }),
    prisma.resourceUnit.deleteMany({ where: { pool_id: { in: bedPoolIds } } }),
    prisma.renewableResourcePool.deleteMany({ where }),
    prisma.attendance.deleteMany({ where }),
    prisma.leaveShiftRequest.deleteMany({ where }),
    prisma.entitlementAccrual.deleteMany({ where: { staff_id: { in: staffIds } } }),
    prisma.rostering.deleteMany({ where }),
    prisma.patientAllocation.deleteMany({ where }),
    prisma.staff.deleteMany({ where }),
    prisma.poolDemandConfig.deleteMany({ where: { pool_id: { in: poolIds } } }),
    prisma.resourcePool.deleteMany({ where }),
    prisma.contract.deleteMany({ where }),
    prisma.forbiddenPattern.deleteMany({ where }),
    prisma.leaveType.deleteMany({ where }),
    prisma.shift.deleteMany({ where }),
    prisma.staffTag.deleteMany({ where }),
    prisma.ward.deleteMany({ where }),
    prisma.department.deleteMany({ where }),
    prisma.globalSettings.deleteMany({ where }),
    prisma.userActivityLog.deleteMany({ where }),
    prisma.accessRequest.deleteMany({ where }),
    prisma.user.deleteMany({ where }),
    prisma.organization.delete({ where: { id: organizationId } }),
  ]);
}

type PoolRow = { id: string; name: string; role: string; departmentId: number | null; department: string | null; wardId: number | null; ward: string | null; demand: Demand };
type StaffPlan = {
  roles: string[];
  roleDistribution: Record<string, number>;
  pools: string[]; // first pool = the one the solver rosters
  contract: string;
  departmentId: number | null;
  department: string | null;
  wardId: number | null;
  ward: string | null;
  designation: string;
  supervisor: string | null;
};

/** Deletes the seed organization (and the older demo one) with all of its data. */
export async function deleteSeedOrganization(prisma: PrismaClient): Promise<number> {
  const orgs = await prisma.organization.findMany({ where: { name: { in: [SEED_ORG_NAME, ...LEGACY_ORG_NAMES] } } });
  for (const org of orgs) {
    await deleteOrganization(prisma, org.id);
    console.log(`  deleted "${org.name}" (organization ${org.id})`);
  }
  return orgs.length;
}

/** Creates the seed organization. Needs the ADMIN and USER roles. Returns its id. */
export async function createSeedOrganization(prisma: PrismaClient): Promise<number> {
  const org = await prisma.organization.create({
    data: { name: SEED_ORG_NAME, location: 'Riverside', contact_email: `admin@${EMAIL_DOMAIN}` },
  });
  const organization_id = org.id;

  await prisma.globalSettings.create({
    data: { organization_id, operation_hours_start: '08:00', operation_hours_end: '18:00', roster_planning_horizon: 28, schedule_date: 1 },
  });
  await prisma.shift.createMany({ data: SHIFTS.map(s => ({ ...s, organization_id, description: `${s.name} shift` })) });
  await prisma.staffTag.createMany({ data: Object.values(ROLES).map(name => ({ organization_id, name })) });
  await prisma.leaveType.createMany({
    data: LEAVE_TYPES.map(t => ({ ...t, organization_id, effective_from: '2026-01-01', description: t.name })),
  });
  await prisma.forbiddenPattern.create({
    data: { organization_id, scope: 'GLOBAL', applies_to: 'ALL_CONTRACT_TYPES', forbidden_patterns: PATTERNS as any },
  });
  for (const c of CONTRACTS) {
    await prisma.contract.create({ data: { ...c, organization_id, configuration: c.configuration as any } });
  }

  // Departments, wards, pools
  const pools: PoolRow[] = [];
  const deptIds: Record<string, number> = {};
  const wardIds: Record<string, { id: number; name: string; deptKey: string }> = {};
  // A new organization has no department/ward codes yet, so numbering starts at 0001.
  const deptCodes = new LogicalIdAllocator();
  const wardCodes = new LogicalIdAllocator();
  for (const dept of DEPARTMENTS) {
    const d = await prisma.department.create({
      data: { organization_id, code: deptCodes.next(nameCodePrefix(dept.name)), name: dept.name, description: dept.description },
    });
    deptIds[dept.key] = d.id;
    for (const w of dept.wards) {
      const ward = await prisma.ward.create({
        data: { organization_id, code: wardCodes.next(nameCodePrefix(w.name)), name: w.name, description: `${dept.name} · ${w.name}` },
      });
      wardIds[w.code] = { id: ward.id, name: ward.name, deptKey: dept.key };
      for (const role of Object.keys(WARD_POOLS) as RoleCode[]) {
        pools.push({
          id: `${w.code}-${role}`,
          name: `${w.name} ${ROLES[role]}s`,
          role: ROLES[role],
          departmentId: d.id,
          department: d.name,
          wardId: ward.id,
          ward: ward.name,
          demand: WARD_POOLS[role].demand,
        });
      }
    }
    pools.push({ id: dept.float.code, name: dept.float.name, role: ROLES.RN, departmentId: d.id, department: d.name, wardId: null, ward: null, demand: dept.float.demand });
  }
  pools.push({ id: HOSPITAL_FLOAT.code, name: HOSPITAL_FLOAT.name, role: ROLES.RN, departmentId: null, department: null, wardId: null, ward: null, demand: HOSPITAL_FLOAT.demand });

  // pool_id is unique across organizations, so numbering continues after any pool already using a prefix.
  const poolIds = new LogicalIdAllocator((await prisma.resourcePool.findMany({ select: { pool_id: true } })).map(x => x.pool_id));
  const poolId: Record<string, string> = {}; // this file's pool key -> generated pool_id
  for (const p of pools) {
    poolId[p.id] = poolIds.next(nameCodePrefix(p.name));
    const pool = await prisma.resourcePool.create({
      data: {
        organization_id,
        pool_id: poolId[p.id],
        pool_name: p.name,
        department_id: p.departmentId,
        department: p.department,
        ward_id: p.wardId,
        ward: p.ward,
        location: p.ward ?? p.department ?? 'Hospital-wide',
        primary_role: p.role,
        demand_hard: true,
        // Bed allocation fields every member gets (pool_fields); the pool's default is by role.
        staff_fields: allocationStaffFieldDefinitions({ competency_score: competencyFor(p.role, 0), min_assignment: 1, max_assignment: 4 }) as any,
      },
    });
    await prisma.poolDemandConfig.create({
      data: { pool_id: pool.id, effective_from: JOINED, demand_matrix: demandMatrix(p.demand) as any, weekly_hours: weeklyHours(p.demand) },
    });
  }
  const poolName = Object.fromEntries(pools.map(p => [p.id, p.name]));

  // One bed pool per ward, in the same department + ward as that ward's staff pools, so bed
  // allocation groups them together. 10 of 12 beds are occupied (acuity 2-7), 2 are empty.
  let bedCount = 0;
  for (const dept of DEPARTMENTS) {
    for (const [wi, w] of dept.wards.entries()) {
      const ward = wardIds[w.code];
      const bedPool = await prisma.renewableResourcePool.create({
        data: {
          organization_id,
          pool_id: `${w.code}-BEDS`,
          pool_name: `${w.name} Beds`,
          resource_type: 'BED',
          department: dept.name,
          ward_id: ward.id,
          ward: ward.name,
          location: ward.name,
          total_capacity: BEDS_PER_WARD,
          unit_fields: BED_UNIT_FIELDS as any,
        },
      });
      await prisma.resourceUnit.createMany({
        data: Array.from({ length: BEDS_PER_WARD }, (_, b) => {
          const occupied = b < OCCUPIED_BEDS;
          const bedNo = String(b + 1).padStart(2, '0');
          return {
            pool_id: bedPool.id,
            unit_id: `${w.code}-B${bedNo}`,
            status: occupied ? 'IN_USE' : 'AVAILABLE',
            variant: 'STANDARD',
            fields: {
              bed_id: `${w.code}-${bedNo}`,
              acuity_score: occupied ? 2 + ((b + wi) % 6) : null,
              patient_id: occupied ? `PAT-${w.code}-${bedNo}` : null,
            },
          };
        }),
      });
      bedCount += BEDS_PER_WARD;
    }
  }

  // Staff plan
  const plans: StaffPlan[] = [];
  const contractsFor = ([ft, pt, st]: [number, number, number]) => [
    ...Array(ft).fill(FT), ...Array(pt).fill(PT), ...Array(st).fill(STATIC),
  ] as string[];
  for (const dept of DEPARTMENTS) {
    for (const w of dept.wards) {
      const ward = wardIds[w.code];
      const base = { departmentId: deptIds[dept.key], department: dept.name, wardId: ward.id, ward: ward.name, supervisor: `${w.name} Manager` };
      for (const role of Object.keys(WARD_STAFF) as RoleCode[]) {
        contractsFor(WARD_STAFF[role]).forEach((contract, i) => {
          const own = `${w.code}-${role}`;
          if (role === 'SN') {
            // Senior nurses also hold the Registered Nurse role and pool (second pool).
            // The first 4 Cardiology senior nurses also cover Respiratory senior shifts,
            // which merges the two ward groups.
            const shared = w.code === 'CAR' && i < 4;
            plans.push({
              ...base,
              roles: [ROLES.SN, ROLES.RN],
              roleDistribution: { [ROLES.SN]: 0.7, [ROLES.RN]: 0.3 },
              pools: shared ? [own, 'RES-SN', `${w.code}-RN`] : [own, `${w.code}-RN`],
              contract,
              designation: ROLES.SN,
            });
          } else {
            plans.push({
              ...base,
              roles: [ROLES[role]],
              roleDistribution: { [ROLES[role]]: 1 },
              pools: [own],
              contract,
              designation: ROLES[role],
            });
          }
        });
      }
    }
    // Department float nurses (department, no ward). In Internal Medicine the first 3 also
    // cover General Medicine RN shifts, which merges IM-FLOAT into the General Medicine group.
    for (let i = 0; i < dept.float.staff; i++) {
      plans.push({
        roles: [ROLES.RN],
        roleDistribution: { [ROLES.RN]: 1 },
        pools: dept.key === 'IM' && i < 3 ? [dept.float.code, 'GEN-RN'] : [dept.float.code],
        contract: i >= dept.float.staff - 2 ? PT : FT,
        departmentId: deptIds[dept.key],
        department: dept.name,
        wardId: null,
        ward: null,
        designation: ROLES.RN,
        supervisor: `${dept.name} Nursing Lead`,
      });
    }
  }
  for (let i = 0; i < HOSPITAL_FLOAT.staff; i++) {
    plans.push({
      roles: [ROLES.RN],
      roleDistribution: { [ROLES.RN]: 1 },
      pools: [HOSPITAL_FLOAT.code],
      contract: FT,
      departmentId: null,
      department: null,
      wardId: null,
      ward: null,
      designation: ROLES.RN,
      supervisor: 'Night Nursing Supervisor',
    });
  }
  if (plans.length !== 400) throw new Error(`Expected 400 staff, planned ${plans.length}`);

  const entitlements = { ...ANNUAL_ENTITLEMENTS };
  // staff_id is unique across organizations, so numbering continues after ids already in use.
  const staffIds = new LogicalIdAllocator((await prisma.staff.findMany({ select: { staff_id: true } })).map(x => x.staff_id));
  const created: Array<{ id: number; staff_id: string; name: string; email: string }> = [];
  for (const [i, p] of plans.entries()) {
    const n = i + 1;
    const name = `${FIRST[i % FIRST.length]} ${LAST[Math.floor(i / FIRST.length) % LAST.length]}`;
    const staffCode = staffIds.next(staffIdPrefix(name));
    // Logins stay numbered by position (rmc-0001 ... rmc-0400), independent of the staff id.
    const email = `${PREFIX.toLowerCase()}-${String(n).padStart(4, '0')}@${EMAIL_DOMAIN}`;
    const row = await prisma.staff.create({
      data: {
        organization_id,
        staff_id: staffCode,
        name,
        email,
        phone: `+91-90000${String(n).padStart(5, '0')}`,
        department_id: p.departmentId,
        department: p.department,
        ward_id: p.wardId,
        ward: p.ward,
        designation: p.designation,
        contract_id: p.contract,
        contract_assigned_at: JOINED,
        supervisor: p.supervisor,
        roles: p.roles,
        role_distribution: p.roleDistribution,
        weekly_template: p.contract === STATIC ? staticTemplate(poolId[p.pools[0]]) : {},
        pool_assignments: p.pools.map(key => ({ pool_id: poolId[key], pool_name: poolName[key] })),
        // Values of the pools' staff_fields (per person, within the role's range).
        pool_fields: { competency_score: competencyFor(p.designation, n), min_assignment: 1, max_assignment: 4 },
        availableEntitlements: entitlements,
        created_at: JOINED,
      },
    });
    await recordEntitlementGrant(prisma, row, entitlements);
    created.push({ id: row.id, staff_id: staffCode, name, email });
  }

  // Logins: an admin, plus one nurse per ward pool pair for testing staff requests and swaps.
  const hash = await bcrypt.hash(PASSWORD, 10);
  const adminRole = await prisma.role.findUnique({ where: { name: 'ADMIN' } });
  const userRole = await prisma.role.findUnique({ where: { name: 'USER' } });
  if (!adminRole || !userRole) throw new Error('Roles ADMIN/USER are missing; run the main seed first');
  await prisma.user.create({
    data: { organization_id, role_id: adminRole.id, first_name: 'Riverside', last_name: 'Admin', email: `admin@${EMAIL_DOMAIN}`, password_hash: hash },
  });
  const carRn = plans.map((p, i) => ({ p, s: created[i] })).filter(x => x.p.pools[0] === 'CAR-RN').slice(0, 2);
  const porRn = plans.map((p, i) => ({ p, s: created[i] })).filter(x => x.p.pools[0] === 'POR-RN').slice(0, 2);
  for (const { s } of [...carRn, ...porRn]) {
    const [first, ...rest] = s.name.split(' ');
    await prisma.user.create({
      data: { organization_id, role_id: userRole.id, first_name: first, last_name: rest.join(' '), email: s.email, password_hash: hash },
    });
  }

  const count = (pred: (p: StaffPlan) => boolean) => plans.filter(pred).length;
  console.log(`Created "${SEED_ORG_NAME}" (organization ${organization_id})`);
  console.log(`  ${DEPARTMENTS.length} departments, ${Object.keys(wardIds).length} wards, ${pools.length} staff pools`);
  console.log(`  ${plans.length} staff: ${count(p => p.contract === FT)} full-time, ${count(p => p.contract === PT)} part-time, ${count(p => p.contract === STATIC)} static; ${count(p => p.pools.length > 1)} with more than one pool`);
  console.log(`  ${Object.keys(wardIds).length} bed pools, ${bedCount} beds (${OCCUPIED_BEDS} occupied per ward)`);
  console.log(`  logins (password ${PASSWORD}): admin@${EMAIL_DOMAIN}, ${[...carRn, ...porRn].map(x => x.s.email).join(', ')}`);
  return organization_id;
}

