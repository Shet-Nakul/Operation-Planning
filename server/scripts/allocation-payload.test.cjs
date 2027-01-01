require('ts-node').register({ project: require('node:path').join(__dirname, '../tsconfig.json') });
process.env.APP_TIMEZONE = 'Asia/Kolkata';
const test = require('node:test');
const assert = require('node:assert');
const prisma = require('../src/models/prisma').default;
const prep = require('../src/services/allocationPayloadPreparer');
const { allocationRows } = require('../src/services/patientAllocation');
const fx = require('./fixtures/allocation-sample-blocks.json');

/** The single group's payload (the mocks have one group: Critical Care, no ward). */
async function onlyGroup(input) {
  const { prepared, skipped } = await prep.prepareAllocationPayloads(1, input);
  if (skipped.length) throw Object.assign(new Error(skipped[0].reason), { status: 409, skipped });
  assert.strictEqual(prepared.length, 1);
  return prepared[0];
}

const fmt = blocks => blocks.map(b => [prep.solverDateTime(b.start), prep.solverDateTime(b.end), b.staff]);
const startOf = (date, time) => prep.parseBlockTime(`${date}T${time}`);

test("block split and future/past match the solver's own ContextBuilder on its sample", () => {
  const blocks = prep.buildAvailabilityBlocks(fx.staff_availability, fx.shift_timing);
  const { future, past, problems } = prep.analyseBlocks(blocks, startOf(fx.start_date, fx.time), fx.competency, fx.acuteness);
  assert.deepStrictEqual(fmt(future), fx.solver_future);
  // The solver drops past staff not seen in the next 8 h; only the block times need to match here.
  assert.deepStrictEqual(fmt(past).map(b => b.slice(0, 2)), fx.solver_past.map(b => b.slice(0, 2)));
  assert.deepStrictEqual(problems, []);
});

test('problems: empty blocks and beds nobody on duty can take', () => {
  const blocks = prep.buildAvailabilityBlocks(
    { P1: { '31-12-2026': { E: ['A'], L: ['B'] } } },
    { E: [['06:00', '10:00']], L: [['12:00', '18:00']] },
  );
  const { problems } = prep.analyseBlocks(blocks, startOf('31-12-2026', '06:00'), { A: 9, B: 4 }, { p1: 3, p2: 8 });
  assert.deepStrictEqual(problems.map(p => [p.start, p.problem.slice(0, 20), p.beds]), [
    ['31-12-2026T10:00', 'No staff on duty in ', undefined],
    ['31-12-2026T12:00', "No on-duty staff mem", ['p2']],
  ]);
});

test('normalizeClock and solver date-times', () => {
  assert.strictEqual(prep.normalizeClock('6:00'), '06:00');
  assert.strictEqual(prep.normalizeClock('22:00:00'), '22:00');
  assert.strictEqual(prep.normalizeClock('25:00'), null);
  const at = prep.parseBlockTime('2026-12-31T06:00');
  assert.strictEqual(at.toISOString(), '2026-12-31T00:30:00.000Z');
  assert.strictEqual(prep.solverDateTime(at), '31-12-2026T06:00');
  assert.strictEqual(prep.parseBlockTime('31-12-2026T06:00').getTime(), at.getTime());
});

test('solver answer -> one saved row per block and staff member', () => {
  const rows = allocationRows({ status: 'OPTIMAL', assignments: [
    { start: '2026-12-31T06:00', end: '2026-12-31T14:00', assignments: { p2: 'A', p1: 'A', p3: 'B' } },
  ] });
  assert.deepStrictEqual(rows.map(r => [r.staff_id, r.bed_ids, r.start_at.toISOString()]), [
    ['A', ['p1', 'p2'], '2026-12-31T00:30:00.000Z'],
    ['B', ['p3'], '2026-12-31T00:30:00.000Z'],
  ]);
});

function mockDb({ roster, units, staff, saved = [], planned = [] }) {
  prisma.department.findMany = async () => [{ id: 2, name: 'Critical Care' }];
  prisma.ward.findMany = async () => [];
  prisma.resourcePool.findMany = async () => [{ pool_id: 'ICU-0007', department_id: 2, ward_id: null }];
  prisma.renewableResourcePool.findMany = async () => [{ id: 1, pool_id: 'ICU-BED-0001', department: 'Critical Care', ward_id: null }];
  prisma.resourceUnit.findMany = async () => units;
  prisma.shift.findMany = async () => [
    { alias: 'E', start_time: '6:00', end_time: '14:00' },
    { alias: 'L', start_time: '14:00', end_time: '22:00' },
    { alias: 'N', start_time: '22:00', end_time: '6:00' },
    { alias: 'X', start_time: '', end_time: '' },
  ];
  prisma.rostering.findMany = async () => [{ year: 2026, month: 12 }, { year: 2027, month: 1 }].map(m => ({ ...m, pool_centric: { 'ICU-0007': roster } }));
  prisma.staff.findMany = async () => staff;
  // History query: end_at <= start. Planned query: end_at > start.
  prisma.patientAllocation.findMany = async args => {
    if (args.where.end_at.lte) { mockDb.lastHistoryQuery = args; return saved; }
    mockDb.lastPlannedQuery = args;
    return planned;
  };
}

test('payload: beds with an acuity, roster availability, profiles, history and auto-adjusted config', async () => {
  mockDb({
    roster: {
      '2026-12-30': { N: ['S9'] },                       // the day before: not sent
      '2026-12-31': { E: ['S1', 'S2'], L: ['S1'], N: ['S1'], O: ['S3'], V: ['S4'] },
      '2027-01-01': { E: ['S1', 'S2'] },
    },
    units: [
      { unit_id: 'ICU-01', status: 'IN_USE', fields: { acuity_score: 8.6 } },
      { unit_id: 'ICU-02', status: 'IN_USE', fields: { acuity_score: 3 } },
      { unit_id: 'ICU-03', status: 'AVAILABLE', fields: { acuity_score: null } },
      { unit_id: 'ICU-04', status: 'AVAILABLE', fields: {} },
      { unit_id: 'ICU-05', status: 'MAINTENANCE', fields: { acuity_score: 'high' } },
    ],
    staff: [
      { staff_id: 'S1', pool_fields: { competency_score: 9, min_assignment: 1, max_assignment: 3 } },
      { staff_id: 'S2', pool_fields: { competency_score: null, min_assignment: null, max_assignment: null } },
    ],
    saved: [
      { staff_id: 'S1', start_at: prep.parseBlockTime('2026-12-30T22:00'), end_at: prep.parseBlockTime('2026-12-31T06:00'), bed_ids: ['ICU-01', 'ICU-03'] },
    ],
  });
  const { payload, summary } = await onlyGroup({ at: prep.parseBlockTime('2026-12-31T06:00') });
  // Empty beds (no acuity) are left out; the key is the bed's unit_id.
  assert.deepStrictEqual(payload.data.patient, { 'ICU-01': { acuteness: 9 }, 'ICU-02': { acuteness: 3 } });
  // The start day and the next day only; off (O) and leave (V) left out.
  assert.deepStrictEqual(payload.data.staff_availability, {
    'ICU-0007': { '31-12-2026': { E: ['S1', 'S2'], L: ['S1'], N: ['S1'] }, '01-01-2027': { E: ['S1', 'S2'] } },
  });
  // Every ACTIVE catalog shift with its times; a shift without usable times is left out.
  assert.deepStrictEqual(payload.data.shift_timing, { E: [['06:00', '14:00']], L: [['14:00', '22:00']], N: [['22:00', '06:00']] });
  assert.ok(summary.warnings.some(w => w.includes('Shift X has no usable start/end time')));
  assert.deepStrictEqual(payload.data.staff, {
    S1: { competency: 9, 'min assignment': 1, 'max assignment': 3 },
    S2: { competency: 5, 'min assignment': 0, 'max assignment': 2 },
  });
  // previous = results that ended in the previous 2 days: from 29 Dec 00:00 (IST) up to the start.
  assert.strictEqual(mockDb.lastHistoryQuery.where.end_at.gt.toISOString(), '2026-12-28T18:30:00.000Z');
  assert.strictEqual(mockDb.lastHistoryQuery.where.end_at.lte.toISOString(), '2026-12-31T00:30:00.000Z');
  assert.strictEqual(mockDb.lastHistoryQuery.where.scope, 'department:2|ward:none');
  // A bed that is empty now is dropped from history.
  assert.deepStrictEqual(payload.data.previous, { S1: [{ start: '30-12-2026T22:00', end: '31-12-2026T06:00', assignments: ['ICU-01'] }] });
  assert.strictEqual(payload.start_date, '31-12-2026');
  assert.strictEqual(payload.time, '06:00');
  // S2 (5) is below ICU-01 (9): the solver's skill components would fail, so they're off.
  assert.strictEqual(payload.config.skill_shortage.enabled, false);
  assert.strictEqual(payload.config.skill_surplus.enabled, false);
  // Nothing is rostered in the 8 h before a 06:00 start on the first sent day.
  assert.strictEqual(payload.config.continuity.enabled, false);
  // Everything else is the fixed config.
  const { continuity, skill_shortage, skill_surplus, ...rest } = payload.config;
  const { continuity: c0, skill_shortage: s0, skill_surplus: s1, ...fixed } = prep.DEFAULT_ALLOCATION_CONFIG;
  assert.deepStrictEqual(rest, fixed);
  assert.deepStrictEqual([continuity.weight, skill_shortage.weight, skill_surplus.weight], [3, 10, 1]);
  // ICU-01 (9) is above S2 but S1 (9) is on duty, so nothing blocks the run.
  assert.deepStrictEqual(summary.problems, []);
  assert.ok(summary.warnings.some(w => w.includes('ICU-05') && w.includes('not a number')));
  assert.deepStrictEqual(summary.beds.map(b => b.bed_id), ['ICU-01', 'ICU-02']);
  assert.ok(summary.warnings.some(w => w.includes('No pool_fields.competency_score set for S2')));
});

test('payload errors: filter matches no group, no roster, no occupied beds', async () => {
  const base = {
    roster: { '2026-12-31': { E: ['S1'] } },
    units: [{ unit_id: 'ICU-01', status: 'IN_USE', fields: { acuity_score: 4, bed_id: 'B-12' } }],
    staff: [{ staff_id: 'S1', pool_fields: { competency_score: 9, min_assignment: null, max_assignment: null } }],
  };
  const at = prep.parseBlockTime('2026-12-31T06:00');
  const reject = async (opts, input, status, re) => {
    mockDb({ ...base, ...opts });
    await assert.rejects(onlyGroup({ at, ...input }), e => e.status === status && re.test(e.message));
  };
  await reject({}, { wardId: 1 }, 409, /No allocation group has that department\/ward/);
  await reject({ roster: {} }, {}, 409, /run rostering first/);
  await reject({ units: [{ unit_id: 'ICU-01', status: 'AVAILABLE', fields: {} }] }, {}, 409, /No occupied beds/);
});

test('bed_field: the bed id comes from a unit field instead of unit_id', async () => {
  mockDb({
    roster: { '2026-12-31': { E: ['S1'] } },
    units: [
      { unit_id: 'ICU-01', status: 'IN_USE', fields: { acuity_score: 4, bed_id: 'B-12' } },
      { unit_id: 'ICU-02', status: 'IN_USE', fields: { acuity_score: 6 } },
    ],
    staff: [{ staff_id: 'S1', pool_fields: { competency_score: 9, min_assignment: null, max_assignment: null } }],
  });
  const { payload, summary } = await onlyGroup({ at: prep.parseBlockTime('2026-12-31T06:00'), bedField: 'bed_id' });
  assert.deepStrictEqual(payload.data.patient, { 'B-12': { acuteness: 4 } });
  assert.deepStrictEqual(summary.beds, [{ bed_id: 'B-12', unit_id: 'ICU-01', acuteness: 4 }]);
  assert.ok(summary.warnings.some(w => w.includes('No fields.bed_id on ICU-02')));
});

test('allocated = saved results not yet done for the start day and the next day; stale entries dropped', async () => {
  const t = v => prep.parseBlockTime(v);
  mockDb({
    roster: { '2026-12-31': { E: ['S1', 'S2'], L: ['S1'], N: ['S1', 'S2'] }, '2027-01-01': { E: ['S1'] } },
    units: [
      { unit_id: 'ICU-01', status: 'IN_USE', fields: { acuity_score: 8 } },
      { unit_id: 'ICU-02', status: 'IN_USE', fields: { acuity_score: 3 } },
      { unit_id: 'ICU-03', status: 'AVAILABLE', fields: {} },
    ],
    staff: [
      { staff_id: 'S1', pool_fields: { competency_score: 9, min_assignment: null, max_assignment: null } },
      { staff_id: 'S2', pool_fields: { competency_score: 6, min_assignment: null, max_assignment: null } },
    ],
    planned: [
      { staff_id: 'S1', start_at: t('2026-12-31T06:00'), end_at: t('2026-12-31T14:00'), bed_ids: ['ICU-01', 'ICU-03'] }, // ICU-03 empty now
      { staff_id: 'S2', start_at: t('2026-12-31T06:00'), end_at: t('2026-12-31T14:00'), bed_ids: ['ICU-02'] },
      { staff_id: 'S2', start_at: t('2026-12-31T14:00'), end_at: t('2026-12-31T22:00'), bed_ids: ['ICU-02'] },          // S2 not on L
      { staff_id: 'S2', start_at: t('2026-12-31T22:00'), end_at: t('2027-01-01T06:00'), bed_ids: ['ICU-01', 'ICU-02'] }, // ICU-01 (8) > S2 (6)
      { staff_id: 'S9', start_at: t('2027-01-01T06:00'), end_at: t('2027-01-01T14:00'), bed_ids: ['ICU-02'] },          // not rostered
    ],
  });
  const { payload, summary } = await onlyGroup({ at: t('2026-12-31T06:00') });
  assert.deepStrictEqual(payload.data.allocated, {
    S1: [{ start: '31-12-2026T06:00', end: '31-12-2026T14:00', assignments: ['ICU-01'] }],
    S2: [
      { start: '31-12-2026T06:00', end: '31-12-2026T14:00', assignments: ['ICU-02'] },
      { start: '31-12-2026T22:00', end: '01-01-2027T06:00', assignments: ['ICU-02'] },
    ],
  });
  // Not yet done (ends after the start) and before 2 Jan 00:00 (IST).
  assert.strictEqual(mockDb.lastPlannedQuery.where.end_at.gt.toISOString(), '2026-12-31T00:30:00.000Z');
  assert.strictEqual(mockDb.lastPlannedQuery.where.start_at.lt.toISOString(), '2027-01-01T18:30:00.000Z');
  const w = summary.warnings.find(x => x.startsWith('Saved assignments not kept'));
  for (const part of ['ICU-03 (empty now)', 'S2 31-12-2026T14:00-31-12-2026T22:00 (no longer on duty then)', 'ICU-01 (acuity now above competency 6)', 'S9 01-01-2027T06:00-01-01-2027T14:00 (not on this roster)']) {
    assert.ok(w.includes(part), part);
  }
  assert.deepStrictEqual(summary.problems, []);
});

test('groups: staff pools and bed pools with the same department + ward; unmatched bed pools reported', async () => {
  prisma.department.findMany = async () => [{ id: 1, name: 'Surgery' }, { id: 2, name: 'Critical Care' }];
  prisma.ward.findMany = async () => [{ id: 7, name: 'ICU Ward A' }];
  prisma.resourcePool.findMany = async () => [
    { pool_id: 'ICU-0007', department_id: 2, ward_id: 7 },
    { pool_id: 'CRI-RES-0002', department_id: 2, ward_id: 7 },
    { pool_id: 'FLOAT', department_id: 2, ward_id: null },
    { pool_id: 'SUR-0011', department_id: 1, ward_id: null },
    { pool_id: 'NOWHERE', department_id: null, ward_id: null },
  ];
  prisma.renewableResourcePool.findMany = async () => [
    { id: 1, pool_id: 'ICU-BED-A', department: 'critical care ', ward_id: 7 },  // name matched case-insensitively
    { id: 2, pool_id: 'ICU-BED-HALL', department: 'Critical Care', ward_id: null },
    { id: 3, pool_id: 'VENT', department: 'Perioperative Services', ward_id: null }, // not a catalog department
    { id: 4, pool_id: 'WARD-ONLY', department: null, ward_id: 7 },                  // ward 7, no department: own group
    { id: 5, pool_id: 'LOOSE', department: null, ward_id: null },
  ];
  const { groups, unmatched } = await prep.buildAllocationGroups(1);
  assert.deepStrictEqual(groups.map(g => [g.key, g.name, g.staffPools, g.resourcePools.map(p => p.pool_id)]), [
    ['department:2|ward:7', 'Critical Care / ICU Ward A', ['ICU-0007', 'CRI-RES-0002'], ['ICU-BED-A']],
    ['department:2|ward:none', 'Critical Care / no ward', ['FLOAT'], ['ICU-BED-HALL']],
  ]);
  assert.deepStrictEqual(unmatched.map(u => u.pool_id), ['VENT', 'LOOSE', 'WARD-ONLY']);
  assert.match(unmatched.find(u => u.pool_id === 'WARD-ONLY').reason, /No department \/ ICU Ward A/);
});

test('allocationValues: reads pool_fields, out-of-range or non-integer values count as not set', () => {
  const { allocationValues } = require('../src/services/allocationPayloadPreparer');
  assert.deepStrictEqual(allocationValues({ competency_score: 8, min_assignment: 1, max_assignment: 3, badge_no: 'x' }), { competency_score: 8, min_assignment: 1, max_assignment: 3 });
  assert.deepStrictEqual(allocationValues({ competency_score: 11, min_assignment: -1, max_assignment: 2.5 }), { competency_score: null, min_assignment: null, max_assignment: null });
  assert.deepStrictEqual(allocationValues(null), { competency_score: null, min_assignment: null, max_assignment: null });
});
