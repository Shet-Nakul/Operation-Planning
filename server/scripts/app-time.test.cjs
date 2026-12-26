require('ts-node').register({ project: require('node:path').join(__dirname, '../tsconfig.json') });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const t = require('../src/config/appTime');

// 23:30 UTC on 23 Dec 2026 is 05:00 on 24 Dec in India.
const lateUtc = new Date('2026-12-23T23:30:00Z');

test('APP_TIMEZONE decides the calendar day and wall-clock time', () => {
  assert.equal(t.appDateString(lateUtc, 'Asia/Kolkata'), '2026-12-24');
  assert.equal(t.appTimeString(lateUtc, 'Asia/Kolkata'), '05:00');
  assert.equal(t.appDateTimeString(lateUtc, 'Asia/Kolkata'), '2026-12-24T05:00');
  assert.equal(t.appDateString(lateUtc, 'UTC'), '2026-12-23');
  assert.equal(t.appClockParts(lateUtc, 'Asia/Kolkata').weekday, 4); // Thursday
  assert.equal(t.appToday(lateUtc, 'Asia/Kolkata').toISOString(), '2026-12-24T00:00:00.000Z'); // day value
});

test('the setting is read from the environment; unset or invalid means UTC', () => {
  const original = process.env.APP_TIMEZONE;
  try {
    process.env.APP_TIMEZONE = 'Asia/Kolkata';
    assert.equal(t.appTimeZone(), 'Asia/Kolkata');
    assert.equal(t.appDateString(lateUtc), '2026-12-24');
    process.env.APP_TIMEZONE = 'Not/AZone';
    assert.equal(t.appTimeZone(), 'UTC');
    delete process.env.APP_TIMEZONE;
    assert.equal(t.appTimeZone(), 'UTC');
  } finally {
    if (original === undefined) delete process.env.APP_TIMEZONE; else process.env.APP_TIMEZONE = original;
  }
});

test('datetimes without an offset are wall-clock times in APP_TIMEZONE; with an offset they are kept', () => {
  assert.equal(t.parseAppDateTime('2027-01-10T08:00', 'Asia/Kolkata').toISOString(), '2027-01-10T02:30:00.000Z');
  assert.equal(t.parseAppDateTime('2027-01-10', 'Asia/Kolkata').toISOString(), '2027-01-09T18:30:00.000Z');
  assert.equal(t.parseAppDateTime('2027-01-10T08:00Z', 'Asia/Kolkata').toISOString(), '2027-01-10T08:00:00.000Z');
  assert.equal(t.parseAppDateTime('2027-01-10T08:00+05:30', 'UTC').toISOString(), '2027-01-10T02:30:00.000Z');
  // daylight-saving zone: summer and winter offsets
  assert.equal(t.parseAppDateTime('2027-07-01T12:00', 'Europe/London').toISOString(), '2027-07-01T11:00:00.000Z');
  assert.equal(t.parseAppDateTime('2027-01-01T12:00', 'Europe/London').toISOString(), '2027-01-01T12:00:00.000Z');
  assert.ok(Number.isNaN(t.parseAppDateTime('not a date').getTime()));
});

test('entitlement rules use the joining day in APP_TIMEZONE', () => {
  const original = process.env.APP_TIMEZONE;
  try {
    const { monthlyTopUpAllowed } = require('../src/services/entitlementPeriods');
    // Joined 05:00 on 4 Jan in India (23:30 UTC on 3 Jan). 1 Feb is day 28 counted from 4 Jan -> allowed.
    const joined = new Date('2027-01-03T23:30:00Z');
    process.env.APP_TIMEZONE = 'Asia/Kolkata';
    assert.equal(monthlyTopUpAllowed(joined, '2027-01-31'), false); // day 27
    assert.equal(monthlyTopUpAllowed(joined, '2027-02-01'), true);  // day 28
    process.env.APP_TIMEZONE = 'UTC'; // joining day is 3 Jan in UTC -> 31 Jan is already day 28
    assert.equal(monthlyTopUpAllowed(joined, '2027-01-31'), true);
  } finally {
    if (original === undefined) delete process.env.APP_TIMEZONE; else process.env.APP_TIMEZONE = original;
  }
});
