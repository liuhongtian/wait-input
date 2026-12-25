// 纯日期/时间计算，不依赖界面。日期用 YYYY-MM-DD、时间用 HH:MM 表示，字符串可直接比较大小。

export interface Ymd {
  y: number;
  m: number; // 1-12
  d: number;
}

export interface Hm {
  h: number;
  mi: number;
}

export const WEEKDAYS_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

export const formatDate = ({ y, m, d }: Ymd) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
export const formatTime = ({ h, mi }: Hm) => `${pad(h)}:${pad(mi)}`;

export function daysInMonth(y: number, m: number): number {
  if (m === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

export function parseDate(text: string): Ymd | undefined {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text.trim());
  if (!match) return undefined;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return undefined;
  return { y, m, d };
}

export function parseTime(text: string): Hm | undefined {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(text.trim());
  if (!match) return undefined;
  const [h, mi] = [Number(match[1]), Number(match[2])];
  return h > 23 || mi > 59 ? undefined : { h, mi };
}

/** 接受 `YYYY-MM-DD[T ]HH:MM[:SS]`；带时区偏移（或 Z）的会换算成本机时间。 */
export function parseDateTime(text: string): { date: Ymd; time: Hm } | undefined {
  const match = /^(\d{4}-\d{1,2}-\d{1,2})[T ](\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$/i.exec(text.trim());
  if (!match) return undefined;
  const date = parseDate(match[1]);
  const time = parseTime(match[2]);
  if (!date || !time) return undefined;
  if (!match[3]) return { date, time };
  const zone = match[3].toUpperCase();
  const sign = zone.startsWith("-") ? -1 : 1;
  const offset = zone === "Z" ? 0 : sign * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)));
  const local = new Date(utcMs(date) + (time.h * 60 + time.mi - offset) * 60_000);
  return {
    date: { y: local.getFullYear(), m: local.getMonth() + 1, d: local.getDate() },
    time: { h: local.getHours(), mi: local.getMinutes() },
  };
}

function utcMs({ y, m, d }: Ymd): number {
  const date = new Date(0);
  date.setUTCFullYear(y, m - 1, d); // Date.UTC 会把 0-99 年当成 19xx
  return date.getTime();
}

function fromUtcMs(ms: number): Ymd {
  const date = new Date(ms);
  return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
}

export const addDays = (date: Ymd, days: number): Ymd => fromUtcMs(utcMs(date) + days * 86_400_000);

/** 日号超出目标月时取该月最后一天，例如 1 月 31 日加一个月得到 2 月 28/29 日。 */
export function addMonths(date: Ymd, months: number): Ymd {
  const index = date.y * 12 + (date.m - 1) + months;
  const y = Math.floor(index / 12);
  const m = index - y * 12 + 1;
  return { y, m, d: Math.min(date.d, daysInMonth(y, m)) };
}

/** 0 = 周日 */
export const weekday = (date: Ymd): number => new Date(utcMs(date)).getUTCDay();

export function today(now = new Date()): Ymd {
  return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
}

export const nowTime = (now = new Date()): Hm => ({ h: now.getHours(), mi: now.getMinutes() });

export function clampDate(date: Ymd, min?: Ymd, max?: Ymd): Ymd {
  if (min && formatDate(date) < formatDate(min)) return min;
  if (max && formatDate(date) > formatDate(max)) return max;
  return date;
}

/** 以周一为首列的月历，空位为 undefined。 */
export function monthGrid(y: number, m: number): (number | undefined)[][] {
  const lead = (weekday({ y, m, d: 1 }) + 6) % 7;
  const cells: (number | undefined)[] = [
    ...Array<undefined>(lead).fill(undefined),
    ...Array.from({ length: daysInMonth(y, m) }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(undefined);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

function offsetText(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const abs = Math.abs(offset);
  return `${offset < 0 ? "-" : "+"}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** 本机时区的 ISO 时间，带偏移。夏令时跳过的时刻会顺延到真实存在的时刻。 */
export function toLocalIso(date: Ymd, time: Hm): string {
  const local = new Date(2000, 0, 1, time.h, time.mi);
  local.setFullYear(date.y, date.m - 1, date.d);
  local.setHours(time.h, time.mi, 0, 0);
  return `${formatDate(today(local))}T${formatTime(nowTime(local))}:00${offsetText(local)}`;
}

/** 某个本机时刻的 UTC 偏移，例如 `UTC+08:00`。 */
export function utcOffsetLabel(date: Ymd, time: Hm): string {
  return `UTC${toLocalIso(date, time).slice(-6)}`;
}
