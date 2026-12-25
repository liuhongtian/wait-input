// 标准 RPC 客户端只有 select / input / editor 对话框，画不了自定义界面，这里逐项询问。

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  addMonths,
  clampDate,
  daysInMonth,
  formatDate,
  formatTime,
  type Hm,
  parseDate,
  parseDateTime,
  parseTime,
  today,
  WEEKDAYS_ZH,
  weekday,
  type Ymd,
} from "./dates.ts";
import type { FormResult } from "./form.ts";
import { type Checked, checkMoment, checkText, type Field, type Value, type Values } from "./schema.ts";

type UI = Pick<ExtensionContext["ui"], "select" | "input" | "editor">;

const CANCELLED = Symbol("cancelled");
type Answer = Value | typeof CANCELLED;

const SKIP = "跳过此项";
const OTHER = "其他（手动输入）…";

export async function askWithDialogs(ui: UI, title: string, fields: Field[], signal?: AbortSignal): Promise<FormResult> {
  const values: Values = {};
  for (const [index, field] of fields.entries()) {
    const heading = [
      fields.length > 1 ? `${title}（${index + 1}/${fields.length}）` : title,
      `${field.label}${field.required ? "" : "（选填）"}`,
      ...(field.description ? [field.description] : []),
    ].join("\n");
    const answer = await askField(ui, heading, field, signal);
    if (signal?.aborted) return { status: "aborted" };
    if (answer === CANCELLED) return { status: "cancelled" };
    values[field.id] = answer;
  }
  return { status: "submitted", values };
}

function askField(ui: UI, heading: string, field: Field, signal?: AbortSignal): Promise<Answer> {
  switch (field.type) {
    case "text":
    case "number":
    case "multiline":
      return askText(ui, heading, field, signal);
    case "boolean":
    case "select":
      return askSelect(ui, heading, field, signal);
    case "multiselect":
      return askMultiselect(ui, heading, field, signal);
    default:
      return askMoment(ui, heading, field, signal);
  }
}

/** 选项以显示文字作为返回值，重名时加序号区分。 */
async function pick<T>(
  ui: UI,
  heading: string,
  choices: { label: string; value: T }[],
  signal?: AbortSignal,
): Promise<T | typeof CANCELLED> {
  const seen = new Map<string, T>();
  for (const { label, value } of choices) {
    let unique = label;
    for (let n = 2; seen.has(unique); n++) unique = `${label} (${n})`;
    seen.set(unique, value);
  }
  const chosen = await ui.select(heading, [...seen.keys()], { signal });
  return chosen === undefined || !seen.has(chosen) ? CANCELLED : (seen.get(chosen) as T);
}

async function askText(ui: UI, heading: string, field: Field, signal?: AbortSignal): Promise<Answer> {
  let error = "";
  while (true) {
    const lines = [heading];
    if (field.type !== "multiline" && field.default !== undefined) lines.push(`留空则使用默认值：${field.default}`);
    else if (!field.required) lines.push("留空则跳过");
    if (error) lines.push(`! ${error}`);
    const text =
      field.type === "multiline"
        ? await ui.editor(lines.join("\n"), field.default)
        : await ui.input(lines.join("\n"), field.placeholder ?? field.default, { signal });
    if (text === undefined) return CANCELLED;
    const checked = checkText(field, field.type !== "multiline" && !text.trim() ? (field.default ?? "") : text);
    if ("value" in checked) return checked.value;
    error = checked.error;
  }
}

async function askOther(ui: UI, heading: string, signal?: AbortSignal): Promise<string | undefined> {
  return (await ui.input(`${heading}\n请手动输入`, undefined, { signal }))?.trim() || undefined;
}

async function askSelect(ui: UI, heading: string, field: Field, signal?: AbortSignal): Promise<Answer> {
  const options =
    field.type === "boolean"
      ? [
          { value: "true", label: "是" },
          { value: "false", label: "否" },
        ]
      : field.options;
  // 默认项排在最前，直接回车即可选中
  const sorted = [...options].sort((a, b) => Number(b.value === field.default) - Number(a.value === field.default));
  type Choice = { value: string } | "skip" | "other";
  const choices: { label: string; value: Choice }[] = sorted.map((o) => ({
    label: "description" in o && o.description ? `${o.label} - ${o.description}` : o.label,
    value: { value: o.value },
  }));
  if (field.allowOther) choices.push({ label: OTHER, value: "other" });
  if (!field.required) choices.push({ label: SKIP, value: "skip" });

  while (true) {
    const chosen = await pick(ui, heading, choices, signal);
    if (chosen === CANCELLED) return CANCELLED;
    if (chosen === "skip") return null;
    if (chosen !== "other") return field.type === "boolean" ? chosen.value === "true" : chosen.value;
    const text = await askOther(ui, heading, signal);
    if (text) return text;
    if (signal?.aborted) return CANCELLED;
  }
}

async function askMultiselect(ui: UI, heading: string, field: Field, signal?: AbortSignal): Promise<Answer> {
  const known = field.options.map((o) => o.value);
  const picked = new Set(field.defaults);
  let error = "";
  while (true) {
    const custom = [...picked].filter((v) => !known.includes(v));
    const choices = [
      { label: `完成（已选 ${picked.size} 项）`, value: "done" as const },
      ...[...field.options, ...custom.map((v) => ({ value: v, label: v }))].map((o) => ({
        label: `${picked.has(o.value) ? "[x]" : "[ ]"} ${o.label}`,
        value: { toggle: o.value },
      })),
      ...(field.allowOther ? [{ label: OTHER, value: "other" as const }] : []),
      ...(field.required ? [] : [{ label: SKIP, value: "skip" as const }]),
    ];
    const chosen = await pick<"done" | "other" | "skip" | { toggle: string }>(ui, `${heading}\n可多选，选好后点“完成”${error ? `\n! ${error}` : ""}`, choices, signal);
    error = "";
    if (chosen === CANCELLED) return CANCELLED;
    if (chosen === "skip") return null;
    if (chosen === "done") {
      if (picked.size > 0 || !field.required) return [...known.filter((v) => picked.has(v)), ...custom];
      error = "请至少选择一项";
    } else if (chosen === "other") {
      const text = await askOther(ui, heading, signal);
      if (text) picked.add(text);
      else if (signal?.aborted) return CANCELLED;
    } else if (!picked.delete(chosen.toggle)) picked.add(chosen.toggle);
  }
}

async function askMoment(ui: UI, heading: string, field: Field, signal?: AbortSignal): Promise<Answer> {
  let error = "";
  while (true) {
    const text = error ? `${heading}\n! ${error}` : heading;
    let date = today();
    if (field.type !== "time") {
      const chosen = await askDate(ui, text, field, signal);
      if (chosen === CANCELLED || chosen === null) return chosen;
      date = chosen;
    }
    let time: Hm = { h: 0, mi: 0 };
    if (field.type !== "date") {
      const prefix = field.type === "datetime" ? `${text}\n日期：${formatDate(date)}` : text;
      const chosen = await askTime(ui, prefix, field, signal);
      if (chosen === CANCELLED || chosen === null) return chosen;
      time = chosen;
    }
    const checked: Checked = checkMoment(field, date, time);
    if ("value" in checked) return checked.value;
    error = checked.error;
  }
}

async function askDate(ui: UI, heading: string, field: Field, signal?: AbortSignal): Promise<Ymd | null | typeof CANCELLED> {
  const bound = (text?: string) => (text ? parseDate(text.slice(0, 10)) : undefined);
  const [min, max] = [bound(field.min), bound(field.max)];
  const initial = clampDate(bound(field.default) ?? today(), min, max);
  const monthKey = (date: Ymd) => formatDate(date).slice(0, 7);
  const inRange = (date: Ymd) => formatDate(clampDate(date, min, max)) === formatDate(date);
  const monthInRange = (date: Ymd) =>
    !(min && monthKey(date) < monthKey(min)) && !(max && monthKey(date) > monthKey(max)) && date.y >= 1 && date.y <= 9999;

  let start: Ymd = { ...initial, d: 1 };
  while (true) {
    const months = Array.from({ length: 12 }, (_, i) => addMonths(start, i)).filter(monthInRange);
    const month = await pick<Ymd | { pick: Ymd } | "earlier" | "later" | "skip">(
      ui,
      `${heading}\n请选择月份`,
      [
        {
          label: `${field.default ? "默认" : formatDate(initial) === formatDate(today()) ? "今天" : "最近可选"}：${formatDate(initial)} ${WEEKDAYS_ZH[weekday(initial)]}`,
          value: { pick: initial },
        },
        ...months.map((m) => ({ label: `${m.y}年${m.m}月`, value: m })),
        ...(monthInRange(addMonths(start, 12)) ? [{ label: "更晚的月份 →", value: "later" as const }] : []),
        ...(monthInRange(addMonths(start, -1)) ? [{ label: "← 更早的月份", value: "earlier" as const }] : []),
        ...(field.required ? [] : [{ label: SKIP, value: "skip" as const }]),
      ],
      signal,
    );
    if (month === CANCELLED) return CANCELLED;
    if (month === "skip") return null;
    if (typeof month === "object" && "pick" in month) return month.pick;
    if (month === "later" || month === "earlier") {
      start = addMonths(start, month === "later" ? 12 : -12);
      if (min && monthKey(start) < monthKey(min)) start = { ...min, d: 1 };
      continue;
    }

    const days = Array.from({ length: daysInMonth(month.y, month.m) }, (_, i) => ({ ...month, d: i + 1 })).filter(inRange);
    const day = await pick<Ymd | "back">(
      ui,
      `${heading}\n请选择日期（${month.y}年${month.m}月）`,
      [
        ...days.map((d) => ({ label: `${d.m}月${d.d}日 ${WEEKDAYS_ZH[weekday(d)]}`, value: d })),
        { label: "← 重新选择月份", value: "back" as const },
      ],
      signal,
    );
    if (day === CANCELLED) return CANCELLED;
    if (day !== "back") return day;
  }
}

async function askTime(ui: UI, heading: string, field: Field, signal?: AbortSignal): Promise<Hm | null | typeof CANCELLED> {
  const initial = field.default ? (parseDateTime(field.default)?.time ?? parseTime(field.default)) : undefined;
  if (initial && initial.mi % field.minuteStep === 0) {
    const use = await pick(
      ui,
      `${heading}\n请选择时间`,
      [
        { label: `使用默认时间 ${formatTime(initial)}`, value: "use" as const },
        { label: "选择其他时间", value: "choose" as const },
      ],
      signal,
    );
    if (use === CANCELLED) return CANCELLED;
    if (use === "use") return initial;
  }
  const hour = await pick<number | "skip">(
    ui,
    `${heading}\n请选择小时`,
    [
      ...Array.from({ length: 24 }, (_, h) => ({ label: `${String(h).padStart(2, "0")} 时`, value: h })),
      ...(field.required || field.type === "datetime" ? [] : [{ label: SKIP, value: "skip" as const }]),
    ],
    signal,
  );
  if (hour === CANCELLED) return CANCELLED;
  if (hour === "skip") return null;
  const minute = await pick(
    ui,
    `${heading}\n请选择分钟（${String(hour).padStart(2, "0")} 时）`,
    Array.from({ length: Math.ceil(60 / field.minuteStep) }, (_, i) => i * field.minuteStep).map((mi) => ({
      label: `${String(hour).padStart(2, "0")}:${String(mi).padStart(2, "0")}`,
      value: mi,
    })),
    signal,
  );
  return minute === CANCELLED ? CANCELLED : { h: hour, mi: minute };
}
