import { StringEnum } from "@earendil-works/pi-ai";
import { type Static, Type } from "typebox";
import {
  formatDate,
  formatTime,
  type Hm,
  parseDate,
  parseDateTime,
  parseTime,
  toLocalIso,
  WEEKDAYS_ZH,
  weekday,
  type Ymd,
} from "./dates.ts";

export const FIELD_TYPES = [
  "text",
  "multiline",
  "number",
  "boolean",
  "select",
  "multiselect",
  "date",
  "time",
  "datetime",
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

const OptionSchema = Type.Object({
  value: Type.String({ description: "选中后返回的值" }),
  label: Type.Optional(Type.String({ description: "显示文字，默认与 value 相同" })),
  description: Type.Optional(Type.String({ description: "选项的补充说明" })),
});

const FieldSchema = Type.Object({
  id: Type.String({ description: "字段标识，在本次表单内唯一，返回结果以它为键" }),
  label: Type.String({ description: "简短的字段名，例如“开始时间”" }),
  type: StringEnum(FIELD_TYPES, {
    description:
      "控件类型。取值范围已知时用 select（单选）或 multiselect（多选），不要用 text；日期用 date，时间用 time，日期加时间用 datetime",
  }),
  description: Type.Optional(Type.String({ description: "给用户看的填写说明" })),
  required: Type.Optional(Type.Boolean({ description: "是否必填，默认 true；为 false 时用户可以跳过" })),
  options: Type.Optional(Type.Array(OptionSchema, { description: "select / multiselect 的候选项，这两种类型必填" })),
  allowOther: Type.Optional(Type.Boolean({ description: "select / multiselect 是否允许用户手动输入列表之外的值，默认 false" })),
  default: Type.Optional(
    Type.String({
      description:
        "默认值，一律写成字符串：number 如 \"5\"，boolean 为 \"true\"/\"false\"，select 为选项的 value，date 为 YYYY-MM-DD，time 为 HH:MM，datetime 为 YYYY-MM-DDTHH:MM",
    }),
  ),
  defaults: Type.Optional(Type.Array(Type.String(), { description: "multiselect 默认选中的 value 列表" })),
  min: Type.Optional(Type.String({ description: "最小值，用于 number / date / time / datetime，格式同 default" })),
  max: Type.Optional(Type.String({ description: "最大值，用于 number / date / time / datetime，格式同 default" })),
  minuteStep: Type.Optional(Type.Integer({ minimum: 1, maximum: 30, description: "time / datetime 的分钟间隔，默认 1" })),
  placeholder: Type.Optional(Type.String({ description: "text / number 的占位提示" })),
});

export const ParamsSchema = Type.Object({
  title: Type.String({ description: "对话框标题，说明为什么需要这些信息" }),
  fields: Type.Array(FieldSchema, { minItems: 1, description: "需要用户依次填写的字段，一次列全" }),
});

export type Params = Static<typeof ParamsSchema>;

export interface Option {
  value: string;
  label: string;
  description?: string;
}

/** 校验并补全默认值之后的字段。 */
export interface Field {
  id: string;
  label: string;
  type: FieldType;
  description?: string;
  required: boolean;
  options: Option[];
  allowOther: boolean;
  default?: string;
  defaults: string[];
  min?: string;
  max?: string;
  minuteStep: number;
  placeholder?: string;
}

/** null 表示用户跳过了选填项。 */
export type Value = string | number | boolean | string[] | null;
export type Values = Record<string, Value>;

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

const scalarToString = (value: unknown): unknown =>
  typeof value === "number" || typeof value === "boolean" ? String(value) : value;

/** 容忍模型常见的写法偏差：数字/布尔默认值、字符串形式的选项、把多选默认值写进 default。 */
export function prepareArguments(args: unknown): Params {
  const root = asRecord(args);
  if (!root || !Array.isArray(root.fields)) return args as Params;
  const fields = root.fields.map((item) => {
    const field = asRecord(item);
    if (!field) return item;
    const next: Record<string, unknown> = { ...field };
    for (const key of ["default", "min", "max"]) {
      if (next[key] === null) delete next[key];
      else if (key in next) next[key] = scalarToString(next[key]);
    }
    if (Array.isArray(next.default)) {
      next.defaults ??= next.default;
      delete next.default;
    }
    if (Array.isArray(next.defaults)) next.defaults = next.defaults.map(scalarToString);
    if (Array.isArray(next.options)) {
      next.options = next.options.map((option) => {
        const record = asRecord(option);
        return record ? { ...record, value: scalarToString(record.value ?? record.label) } : { value: String(option) };
      });
    }
    return next;
  });
  return { ...root, fields } as Params;
}

/** 参数有误时抛错，错误信息会返回给模型以便它改正后重试。 */
export function normalizeFields(params: Params): Field[] {
  if (params.fields.length === 0) throw new Error("fields 不能为空");
  const seen = new Set<string>();
  return params.fields.map((raw) => {
    const fail = (message: string): never => {
      throw new Error(`字段 "${raw.id}"：${message}`);
    };
    if (!raw.id.trim()) throw new Error("字段 id 不能为空");
    if (seen.has(raw.id)) fail("id 重复");
    seen.add(raw.id);

    const field: Field = {
      id: raw.id,
      label: raw.label.trim() || raw.id,
      type: raw.type as FieldType,
      description: raw.description?.trim() || undefined,
      required: raw.required !== false,
      options: (raw.options ?? []).map((o) => ({ ...o, label: o.label?.trim() || o.value })),
      allowOther: raw.allowOther === true,
      default: raw.default === "" ? undefined : raw.default,
      defaults: raw.defaults ?? [],
      min: raw.min || undefined,
      max: raw.max || undefined,
      minuteStep: raw.minuteStep ?? 1,
      placeholder: raw.placeholder,
    };

    if (field.type === "select" || field.type === "multiselect") {
      if (field.options.length === 0) fail("select / multiselect 必须提供 options");
      const values = field.options.map((o) => o.value);
      if (new Set(values).size !== values.length) fail("options 的 value 有重复");
      if (field.type === "multiselect" && field.default !== undefined) {
        field.defaults = [...new Set([...field.defaults, field.default])];
        field.default = undefined;
      }
      const chosen = field.type === "select" ? (field.default === undefined ? [] : [field.default]) : field.defaults;
      const unknown = chosen.filter((v) => !values.includes(v));
      if (unknown.length > 0 && !field.allowOther) fail(`默认值 ${JSON.stringify(unknown)} 不在 options 中`);
    } else {
      for (const key of ["min", "max"] as const) {
        const value = field[key];
        if (value === undefined) continue;
        if (field.type === "text" || field.type === "multiline" || field.type === "boolean") {
          field[key] = undefined;
          continue;
        }
        const normalized = normalizeScalar(field.type, value);
        if (normalized === undefined) fail(`${key} 的值 ${JSON.stringify(value)} 格式不正确`);
        field[key] = normalized;
      }
      if (field.min !== undefined && field.max !== undefined && compare(field.type, field.min, field.max) > 0) {
        fail("min 大于 max");
      }
      if (field.default !== undefined) {
        const normalized = normalizeScalar(field.type, field.default);
        if (normalized === undefined) fail(`默认值 ${JSON.stringify(field.default)} 格式不正确`);
        field.default = normalized;
      }
    }
    return field;
  });
}

function normalizeScalar(type: FieldType, text: string): string | undefined {
  switch (type) {
    case "number":
      return parseNumber(text) === undefined ? undefined : text.trim();
    case "boolean":
      return text === "true" || text === "false" ? text : undefined;
    case "date": {
      const date = parseDate(text) ?? parseDateTime(text)?.date;
      return date && formatDate(date);
    }
    case "time": {
      const time = parseTime(text);
      return time && formatTime(time);
    }
    case "datetime": {
      const parsed = parseDateTime(text);
      if (parsed) return localKey(parsed.date, parsed.time);
      // 边界只写了日期时按当天 00:00 处理
      const date = parseDate(text);
      return date && localKey(date, { h: 0, mi: 0 });
    }
    default:
      return text;
  }
}

const localKey = (date: Ymd, time: Hm) => `${formatDate(date)}T${formatTime(time)}`;

function compare(type: FieldType, a: string, b: string): number {
  if (type === "number") return Number(a) - Number(b);
  return a < b ? -1 : a > b ? 1 : 0;
}

export function parseNumber(text: string): number | undefined {
  const trimmed = text.trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
}

export type Checked = { value: Value } | { error: string };

function rangeError(field: Field, key: string): string | undefined {
  const show = (text: string) => text.replace("T", " ");
  if (field.min !== undefined && compare(field.type, key, field.min) < 0) return `不能早于或小于 ${show(field.min)}`;
  if (field.max !== undefined && compare(field.type, key, field.max) > 0) return `不能晚于或大于 ${show(field.max)}`;
  return undefined;
}

/** 校验文本类输入（text / multiline / number）。 */
export function checkText(field: Field, text: string): Checked {
  const value = field.type === "multiline" ? text.replace(/\s+$/, "") : text.trim();
  if (!value.trim()) return field.required ? { error: "此项必填" } : { value: null };
  if (field.type !== "number") return { value };
  const number = parseNumber(value);
  if (number === undefined) return { error: "请输入有效的数字" };
  const error = rangeError(field, value);
  return error ? { error } : { value: number };
}

/** 校验日期时间类输入，只使用该类型需要的部分。 */
export function checkMoment(field: Field, date: Ymd, time: Hm): Checked {
  if (field.type !== "date" && time.mi % field.minuteStep !== 0) {
    return { error: `分钟必须是 ${field.minuteStep} 的倍数` };
  }
  const key = field.type === "date" ? formatDate(date) : field.type === "time" ? formatTime(time) : localKey(date, time);
  const error = rangeError(field, key);
  if (error) return { error };
  return { value: field.type === "datetime" ? toLocalIso(date, time) : key };
}

/** 给人看的取值文字。 */
export function displayValue(field: Field, value: Value | undefined): string {
  if (value === null || value === undefined) return "（未填）";
  if (typeof value === "boolean") return value ? "是" : "否";
  const labelOf = (v: string) => field.options.find((o) => o.value === v)?.label ?? v;
  if (Array.isArray(value)) return value.length ? value.map(labelOf).join("、") : "（未选）";
  if (field.type === "select") return labelOf(String(value));
  if (field.type === "date") {
    const date = parseDate(String(value));
    return date ? `${value} ${WEEKDAYS_ZH[weekday(date)]}` : String(value);
  }
  if (field.type === "datetime") {
    const date = parseDate(String(value).slice(0, 10));
    return `${String(value).slice(0, 10)}${date ? ` ${WEEKDAYS_ZH[weekday(date)]}` : ""} ${String(value).slice(11, 16)}`;
  }
  return String(value);
}
