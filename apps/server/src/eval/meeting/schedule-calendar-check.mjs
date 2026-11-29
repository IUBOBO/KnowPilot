import assert from 'node:assert/strict';
import { occurrenceAt, wallClock } from '../../meetings/schedule/calendar.ts';
import { cycles } from './fixtures.ts';

const rule = (anchorDate, localTime, timeZone) => wallClock({ anchorDate, localTime, timeZone });
const shanghai = rule('2026-03-02', '09:00', 'Asia/Shanghai');
assert.equal(occurrenceAt(shanghai, 0), new Date(cycles[0].scheduled).toISOString());
assert.equal(occurrenceAt(shanghai, 1), new Date(cycles[1].scheduled).toISOString());
assert.equal(occurrenceAt(rule('2011-12-30', '09:00', 'Pacific/Apia'), 0), '2011-12-30T19:00:00.000Z');
assert.equal(occurrenceAt(rule('2024-10-06', '02:15', 'Australia/Lord_Howe'), 0), '2024-10-05T15:45:00.000Z');
assert.equal(occurrenceAt(rule('2024-04-07', '01:45', 'Australia/Lord_Howe'), 0), '2024-04-06T14:45:00.000Z');
console.log('PASS Shanghai fixture dates, Apia date skip, and Lord Howe half-hour gap and overlap');
