import assert from "node:assert/strict";
import test from "node:test";
import { addDays, addMonths, daysInMonth, monthGrid, parseDate, parseDateTime, parseTime, toLocalIso, weekday } from "../dates.ts";

test("月份天数与闰年", () => {
  assert.deepEqual([2024, 2026, 1900, 2000].map((y) => daysInMonth(y, 2)), [29, 28, 28, 29]);
  assert.equal(daysInMonth(2026, 12), 31);
  assert.equal(daysInMonth(2026, 11), 30);
});

test("加减跨月、跨年", () => {
  assert.deepEqual(addDays({ y: 2026, m: 12, d: 31 }, 1), { y: 2027, m: 1, d: 1 });
  assert.deepEqual(addDays({ y: 2024, m: 3, d: 1 }, -1), { y: 2024, m: 2, d: 29 });
  assert.deepEqual(addMonths({ y: 2026, m: 1, d: 31 }, 1), { y: 2026, m: 2, d: 28 });
  assert.deepEqual(addMonths({ y: 2026, m: 1, d: 15 }, -1), { y: 2025, m: 12, d: 15 });
  assert.deepEqual(addMonths({ y: 2024, m: 2, d: 29 }, 12), { y: 2025, m: 2, d: 28 });
});

test("月历以周一开头", () => {
  assert.equal(weekday({ y: 2026, m: 12, d: 25 }), 5);
  const grid = monthGrid(2026, 12);
  assert.deepEqual(grid[0], [undefined, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(grid.at(-1), [28, 29, 30, 31, undefined, undefined, undefined]);
  assert.equal(monthGrid(2027, 2).length, 4); // 2027-02-01 是周一，正好 4 周
});

test("拒绝不存在的日期时间", () => {
  assert.equal(parseDate("2026-02-29"), undefined);
  assert.equal(parseDate("2026/02/01"), undefined);
  assert.equal(parseTime("24:00"), undefined);
  assert.equal(parseDateTime("2026-12-25"), undefined);
});

test("带偏移的时间换算成同一时刻的本机时间", () => {
  for (const text of ["2026-12-25T06:30:00Z", "2026-12-25T14:30+08:00", "2026-12-24T22:30:00-08:00"]) {
    const { date, time } = parseDateTime(text)!;
    assert.equal(Date.parse(toLocalIso(date, time)), Date.parse("2026-12-25T06:30:00Z"), text);
  }
  assert.match(toLocalIso({ y: 2026, m: 12, d: 25 }, { h: 9, mi: 5 }), /^2026-12-25T09:05:00[+-]\d{2}:\d{2}$/);
});
