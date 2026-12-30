import {
  decodePrintableKey,
  Editor,
  Input,
  type KeybindingsManager,
  Key,
  matchesKey,
  truncateToWidth,
  type TUI,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import {
  addDays,
  addMonths,
  clampDate,
  daysInMonth,
  formatDate,
  type Hm,
  monthGrid,
  nowTime,
  parseDate,
  parseDateTime,
  parseTime,
  today,
  utcOffsetLabel,
  WEEKDAYS_ZH,
  weekday,
  type Ymd,
} from "./dates.ts";
import { type Checked, checkMoment, checkText, type Field, type Option, type Value } from "./schema.ts";
import type { Style } from "./style.ts";

/** 一行内容，以及这一行里可以点击的列范围 [from, to)。 */
export interface Row {
  text: string;
  hits?: { from: number; to: number; run: () => void }[];
}

export interface Env {
  tui: TUI;
  style: Style;
  keybindings: KeybindingsManager;
  /** 提交当前字段并前进；由表单调用 check()。 */
  submit: () => void;
  /** 列表最多显示多少行 */
  listRows: () => number;
}

export interface Control {
  /** invalid 为 true 时，刚才的内容没有通过校验 */
  render(width: number, invalid?: boolean): Row[];
  handleInput(data: string): void;
  check(): Checked;
  /** 控件内部有上一级可退时退一级并返回 true，否则 Esc 会取消整个表单。 */
  back?(): boolean;
  hint: string;
  setFocused?(focused: boolean): void;
}

/** 占满一行、整行可点的选项；光标所在行带底色。 */
export function optionRow(style: Style, text: string, width: number, active: boolean, run: () => void): Row {
  const line = truncateToWidth(`${active ? style.accent("›") : " "} ${text}`, width);
  const padded = line + " ".repeat(Math.max(0, width - visibleWidth(line)));
  return { text: active ? style.row(padded) : line, hits: [{ from: 0, to: width, run }] };
}

/** 输入框：一行文字，下面一条横线。 */
function inputRows(input: Input, style: Style, width: number, invalid = false): Row[] {
  const line = "─".repeat(width);
  return [...input.render(width).map((text) => ({ text })), { text: invalid ? style.error(line) : style.accent(line) }];
}

/** 居中到指定列宽 */
function center(text: string, width: number): string {
  const space = Math.max(0, width - visibleWidth(text));
  const left = Math.floor(space / 2);
  return " ".repeat(left) + text + " ".repeat(space - left);
}

// ---------------------------------------------------------------- 文本

class TextControl implements Control {
  readonly hint = "Enter 下一项";
  private readonly input: Input;
  private readonly field: Field;
  private readonly style: Style;

  constructor(field: Field, env: Env) {
    this.field = field;
    this.style = env.style;
    this.input = new Input({
      prompt: "",
      placeholder: field.placeholder ?? (field.type === "number" ? "请输入数字" : "请输入"),
      placeholderStyle: env.style.dim,
    });
    if (field.default !== undefined) this.input.setValue(field.default);
    this.input.onSubmit = () => env.submit();
  }

  setFocused(focused: boolean): void {
    this.input.focused = focused;
  }
  render(width: number, invalid?: boolean): Row[] {
    return inputRows(this.input, this.style, width, invalid);
  }
  handleInput(data: string): void {
    this.input.handleInput(data);
  }
  check(): Checked {
    return checkText(this.field, this.input.getValue());
  }
}

class MultilineControl implements Control {
  readonly hint = "Shift+Enter 或 Ctrl+J 换行 · Enter 下一项";
  private readonly editor: Editor;
  private readonly field: Field;
  private readonly submit: () => void;
  private readonly keybindings: KeybindingsManager;
  private invalid = false;

  constructor(field: Field, env: Env) {
    this.field = field;
    const { style } = env;
    this.editor = new Editor(env.tui, {
      borderColor: (s) => (this.invalid ? style.error(s) : style.accent(s)),
      selectList: {
        selectedPrefix: style.accent,
        selectedText: style.accent,
        description: style.muted,
        scrollInfo: style.dim,
        noMatch: style.warning,
      },
    });
    // 编辑器提交后会清空内容，而返回上一项时需要保留，所以由表单自己处理 Enter。
    this.editor.disableSubmit = true;
    if (field.default !== undefined) this.editor.setText(field.default);
    this.submit = env.submit;
    this.keybindings = env.keybindings;
  }

  setFocused(focused: boolean): void {
    this.editor.focused = focused;
  }
  render(width: number, invalid = false): Row[] {
    this.invalid = invalid;
    return this.editor.render(width).map((text) => ({ text }));
  }
  handleInput(data: string): void {
    // "\n" 是 Ctrl+J，也是 GUI 里 Shift+Enter 发来的内容；旧式终端下 matchesKey 会把它当成 Enter。
    if (data !== "\n" && this.keybindings.matches(data, "tui.input.submit")) this.submit();
    else this.editor.handleInput(data);
  }
  check(): Checked {
    return checkText(this.field, this.editor.getExpandedText());
  }
}

// ---------------------------------------------------------------- 列表

const OTHER = Symbol("other");
type Item = { key: string | typeof OTHER; label: string; description?: string };

/** 单选、多选、是/否共用。选项超过一屏时显示筛选框。 */
class ListControl implements Control {
  private readonly field: Field;
  private readonly env: Env;
  private readonly options: Option[];
  private readonly multi: boolean;
  private readonly filter?: Input;
  private readonly other: Input;
  private typingOther = false;
  private cursor = 0;
  private picked: string[] = [];
  /** 用户手动输入的值 */
  private custom?: string;

  constructor(field: Field, env: Env) {
    this.field = field;
    this.env = env;
    this.multi = field.type === "multiselect";
    this.options =
      field.type === "boolean"
        ? [
            { value: "true", label: "是" },
            { value: "false", label: "否" },
          ]
        : field.options;
    if (this.options.length > 8) {
      this.filter = new Input({
        prompt: "筛选  ",
        placeholder: "输入文字缩小范围",
        placeholderStyle: env.style.dim,
      });
    }
    this.other = new Input({ prompt: "", placeholder: "请输入", placeholderStyle: env.style.dim });
    this.other.onSubmit = (text) => this.finishOther(text);

    const initial = this.multi ? field.defaults : field.default === undefined ? [] : [field.default];
    const known = new Set(this.options.map((o) => o.value));
    this.picked = initial.filter((v) => known.has(v));
    this.custom = initial.find((v) => !known.has(v));
    const first = this.custom !== undefined ? OTHER : this.picked[0];
    this.cursor = Math.max(0, this.items().findIndex((item) => item.key === first));
  }

  get hint(): string {
    if (this.typingOther) return "Enter 确定 · Esc 返回列表";
    return this.multi ? "↑↓ 移动 · 空格 勾选 · Enter 下一项" : "↑↓ 移动 · Enter 选择";
  }

  setFocused(focused: boolean): void {
    if (this.filter) this.filter.focused = focused && !this.typingOther;
    this.other.focused = focused && this.typingOther;
  }

  private items(): Item[] {
    const query = this.filter?.getValue().trim().toLowerCase() ?? "";
    const matches = this.options.filter((o) =>
      [o.label, o.value, o.description ?? ""].some((text) => text.toLowerCase().includes(query)),
    );
    const items: Item[] = matches.map((o) => ({ key: o.value, label: o.label, description: o.description }));
    if (this.field.allowOther) {
      items.push({ key: OTHER, label: this.custom === undefined ? "其他（手动输入）…" : `其他：${this.custom}` });
    }
    return items;
  }

  render(width: number): Row[] {
    const { style } = this.env;
    if (this.typingOther) return [{ text: style.muted("手动输入") }, ...inputRows(this.other, style, width)];
    const rows: Row[] = [];
    if (this.filter) rows.push(...inputRows(this.filter, style, width));

    const items = this.items();
    if (items.length === 0) return [...rows, { text: style.warning("没有匹配的选项") }];
    this.cursor = Math.min(this.cursor, items.length - 1);

    const size = Math.max(3, this.env.listRows());
    const start = Math.max(0, Math.min(this.cursor - Math.floor(size / 2), items.length - size));
    const shown = items.slice(start, start + size);
    // 说明文字对齐成一列；个别特别长的选项不参与对齐
    const labelWidth = Math.max(...shown.map((item) => visibleWidth(item.label)).filter((w) => w <= width * 0.4), 0);
    for (const [offset, item] of shown.entries()) {
      const index = start + offset;
      const active = index === this.cursor;
      const chosen = this.isChosen(item);
      const symbol = this.multi ? (chosen ? "■" : "□") : chosen ? "●" : "○";
      const mark = chosen ? style.accent(symbol) : style.dim(symbol);
      const label = active ? style.bold(style.accent(item.label)) : chosen ? style.accent(item.label) : style.text(item.label);
      const gap = " ".repeat(Math.max(0, labelWidth - visibleWidth(item.label)) + 3);
      const description = item.description ? gap + style.muted(item.description.replace(/\s+/g, " ")) : "";
      rows.push(
        optionRow(style, `${mark} ${label}${description}`, width, active, () => {
          this.cursor = index;
          this.activate(item);
        }),
      );
    }
    if (items.length > size) rows.push({ text: style.dim(`  第 ${this.cursor + 1} / ${items.length} 项`) });
    // 截断的说明在这里完整显示
    const current = items[this.cursor];
    const used = 4 + Math.max(labelWidth, visibleWidth(current.label)) + 3;
    if (current.description && used + visibleWidth(current.description) > width) {
      rows.push({ text: "" }, ...wrapTextWithAnsi(style.muted(current.description), width).map((text) => ({ text })));
    }
    return rows;
  }

  private isChosen(item: Item): boolean {
    if (item.key === OTHER) return this.custom !== undefined;
    return this.picked.includes(item.key);
  }

  /** 单选：选中并前进；多选：切换勾选。 */
  private activate(item: Item): void {
    if (item.key === OTHER) {
      if (this.multi && this.custom !== undefined) {
        this.custom = undefined; // 再次点击即取消勾选
        return;
      }
      this.typingOther = true;
      this.other.setValue(this.custom ?? "");
      return;
    }
    const { key } = item;
    if (this.multi) {
      this.picked = this.picked.includes(key) ? this.picked.filter((v) => v !== key) : [...this.picked, key];
      return;
    }
    this.picked = [key];
    this.custom = undefined;
    this.env.submit();
  }

  private finishOther(text: string): void {
    const value = text.trim();
    this.typingOther = false;
    this.custom = value || undefined;
    if (!value || this.multi) return;
    this.picked = [];
    this.env.submit();
  }

  back(): boolean {
    if (this.typingOther) {
      this.typingOther = false;
      return true;
    }
    if (this.filter?.getValue()) {
      this.filter.setValue("");
      return true;
    }
    return false;
  }

  handleInput(data: string): void {
    if (this.typingOther) {
      this.other.handleInput(data);
      return;
    }
    const { keybindings } = this.env;
    const items = this.items();
    const last = items.length - 1;
    if (keybindings.matches(data, "tui.select.up")) this.cursor = this.cursor <= 0 ? last : this.cursor - 1;
    else if (keybindings.matches(data, "tui.select.down")) this.cursor = this.cursor >= last ? 0 : this.cursor + 1;
    else if (keybindings.matches(data, "tui.select.pageUp")) this.cursor = Math.max(0, this.cursor - this.env.listRows());
    else if (keybindings.matches(data, "tui.select.pageDown")) this.cursor = Math.min(last, this.cursor + this.env.listRows());
    else if (keybindings.matches(data, "tui.select.confirm")) {
      const item = items[this.cursor];
      if (this.multi) this.env.submit();
      else if (item) this.activate(item);
    } else if (this.multi && matchesKey(data, Key.space)) {
      const item = items[this.cursor];
      if (item) this.activate(item);
    } else if (this.filter) {
      const before = this.filter.getValue();
      this.filter.handleInput(data);
      if (this.filter.getValue() !== before) this.cursor = 0;
    }
    this.cursor = Math.max(0, this.cursor);
  }

  check(): Checked {
    if (this.multi) {
      // 按选项顺序返回，与勾选先后无关
      const value = this.options.map((o) => o.value).filter((v) => this.picked.includes(v));
      if (this.custom !== undefined) value.push(this.custom);
      return value.length === 0 && this.field.required ? { error: "请至少选择一项" } : { value };
    }
    const value: Value | undefined = this.custom ?? this.picked[0];
    if (value === undefined) return this.field.required ? { error: "请选择一项" } : { value: null };
    return { value: this.field.type === "boolean" ? value === "true" : value };
  }
}

// ---------------------------------------------------------------- 日期时间

type Part = "date" | "hour" | "minute";

/** 日历每格的列宽 */
const DAY = 4;
/** 时间区离左边的列数：日历 28 列，再留 6 列间距 */
const TIME_LEFT = 34;
/** 时、分各占的列数，以及分钟的起始列 */
const TIME_CELL = 6;
const MINUTE_LEFT = 9;

/** 日历和时间。 */
class MomentControl implements Control {
  private readonly field: Field;
  private readonly env: Env;
  private readonly parts: Part[];
  private readonly minDate?: Ymd;
  private readonly maxDate?: Ymd;
  private part: Part;
  private date: Ymd;
  private time: Hm;
  /** 正在输入的两位数字的第一位 */
  private digit = "";

  constructor(field: Field, env: Env) {
    this.field = field;
    this.env = env;
    this.parts = field.type === "date" ? ["date"] : field.type === "time" ? ["hour", "minute"] : ["date", "hour", "minute"];
    this.part = this.parts[0];

    const bound = (text?: string) => (text && field.type !== "time" ? parseDate(text.slice(0, 10)) : undefined);
    this.minDate = bound(field.min);
    this.maxDate = bound(field.max);

    const now = nowTime();
    let date = today();
    let time: Hm = { h: now.h, mi: now.mi - (now.mi % field.minuteStep) };
    if (field.default) {
      const parsed = field.type === "datetime" ? parseDateTime(field.default) : undefined;
      date = parsed?.date ?? parseDate(field.default) ?? date;
      time = parsed?.time ?? parseTime(field.default) ?? time;
    } else if (field.min || field.max) {
      // 没有默认值时，从允许范围内最接近现在的时刻开始
      const key = `${formatDate(date)}T${String(time.h).padStart(2, "0")}:${String(time.mi).padStart(2, "0")}`;
      const current = field.type === "time" ? key.slice(11) : field.type === "datetime" ? key : undefined;
      const edge =
        current === undefined
          ? undefined
          : field.min !== undefined && current < field.min
            ? field.min
            : field.max !== undefined && current > field.max
              ? field.max
              : undefined;
      if (edge) time = parseTime(edge.slice(-5)) ?? time;
    }
    this.date = clampDate(date, this.minDate, this.maxDate);
    this.time = time;
  }

  get hint(): string {
    if (this.part === "date") {
      const next = this.parts.length > 1 ? "Enter/Tab 选时间" : "Enter 下一项";
      return `方向键 选日期 · PgUp/PgDn 翻月 · < > 翻年 · T 今天 · ${next}`;
    }
    const next = this.part === "hour" ? "Enter/Tab 选分钟" : "Enter 下一项";
    return `↑↓ 或数字键 调整 · ←→ 切换时分 · ${next}`;
  }

  private setDate(date: Ymd): void {
    if (date.y < 1 || date.y > 9999) return;
    this.date = clampDate(date, this.minDate, this.maxDate);
  }

  private focusPart(part: Part): void {
    this.part = part;
    this.digit = "";
  }

  private step(part: "hour" | "minute", delta: number): void {
    this.focusPart(part);
    if (part === "hour") {
      this.time = { ...this.time, h: (this.time.h + delta + 24) % 24 };
      return;
    }
    const step = this.field.minuteStep;
    const slots = Math.ceil(60 / step);
    // 从不在间隔上的分钟出发时，先对齐到相邻的一格
    const slot = delta > 0 ? Math.floor(this.time.mi / step) + delta : Math.ceil(this.time.mi / step) + delta;
    this.time = { ...this.time, mi: (((slot % slots) + slots) % slots) * step };
  }

  render(width: number): Row[] {
    let rows: Row[] = [];
    if (this.parts.includes("date")) rows = this.renderCalendar();
    if (this.parts.includes("hour")) {
      const time = this.renderTime();
      const left = TIME_LEFT;
      if (rows.length === 0) rows = time;
      else if (width >= left + MINUTE_LEFT + TIME_CELL) {
        for (const [i, row] of time.entries()) {
          const base = rows[i + 1];
          rows[i + 1] = {
            text: base.text + " ".repeat(left - visibleWidth(base.text)) + row.text,
            hits: [...(base.hits ?? []), ...(row.hits ?? []).map((h) => ({ ...h, from: h.from + left, to: h.to + left }))],
          };
        }
      } else rows.push({ text: "" }, ...time);
    }
    const { style } = this.env;
    rows.push({ text: "" }, { text: truncateToWidth(style.muted("已选：") + style.bold(this.summary()), width) });
    return rows;
  }

  private summary(): string {
    const time = `${String(this.time.h).padStart(2, "0")}:${String(this.time.mi).padStart(2, "0")}`;
    if (this.field.type === "time") return time;
    const date = `${formatDate(this.date)} ${WEEKDAYS_ZH[weekday(this.date)]}`;
    return this.field.type === "date" ? date : `${date} ${time}（${utcOffsetLabel(this.date, this.time)}）`;
  }

  private renderCalendar(): Row[] {
    const { style } = this.env;
    const { y, m, d } = this.date;
    const now = today();
    const focused = this.part === "date";
    const go = (date: Ymd) => () => {
      this.focusPart("date");
      this.setDate(date);
    };
    const title = center(`${y} 年 ${m} 月`, DAY * 3);
    const head: Row = {
      text: [style.accent(" «   ‹  "), style.bold(title), style.accent("  ›   » ")].join(""),
      hits: [
        { from: 0, to: DAY, run: go(addMonths(this.date, -12)) },
        { from: DAY, to: DAY * 2, run: go(addMonths(this.date, -1)) },
        { from: DAY * 5, to: DAY * 6, run: go(addMonths(this.date, 1)) },
        { from: DAY * 6, to: DAY * 7, run: go(addMonths(this.date, 12)) },
      ],
    };
    // 网页字体里中文不足两列宽，七个累加起来会和日期错位，所以 GUI 里用英文缩写
    const weekdays = style.headless ? " Mo  Tu  We  Th  Fr  Sa  Su " : " 一  二  三  四  五  六  日 ";
    const rows: Row[] = [head, { text: style.muted(weekdays) }];
    for (const week of monthGrid(y, m)) {
      const hits: NonNullable<Row["hits"]> = [];
      const text = week
        .map((day, column) => {
          if (day === undefined) return " ".repeat(DAY);
          const cell = { y, m, d: day };
          const key = formatDate(cell);
          const allowed =
            !(this.minDate && key < formatDate(this.minDate)) && !(this.maxDate && key > formatDate(this.maxDate));
          if (allowed) hits.push({ from: column * DAY, to: (column + 1) * DAY, run: go(cell) });
          const number = String(day).padStart(2);
          if (day === d) return focused ? style.solid(` ${number} `) : style.soft(` ${number} `);
          if (!allowed) return style.dim(` ${number} `);
          const isToday = y === now.y && m === now.m && day === now.d;
          return isToday ? ` ${style.success(style.underline(number))} ` : ` ${number} `;
        })
        .join("");
      rows.push({ text, hits });
    }
    // 固定为 6 周的高度，翻月时对话框不跳动
    while (rows.length < 8) rows.push({ text: "" });
    return rows;
  }

  private renderTime(): Row[] {
    const { style } = this.env;
    const line = (hour: string, minute: string, between: string, onHour?: () => void, onMinute?: () => void): Row => ({
      text: hour + center(between, MINUTE_LEFT - TIME_CELL) + minute,
      hits: [
        ...(onHour ? [{ from: 0, to: TIME_CELL, run: onHour }] : []),
        ...(onMinute ? [{ from: MINUTE_LEFT, to: MINUTE_LEFT + TIME_CELL, run: onMinute }] : []),
      ],
    });
    // 用全角加减号，才能和两位数字居中对齐
    const button = (sign: string, delta: number) => {
      const text = style.accent(center(sign, TIME_CELL));
      return line(text, text, "", () => this.step("hour", delta), () => this.step("minute", delta));
    };
    const cell = (part: Part, value: number) => {
      const text = center(String(value).padStart(2, "0"), TIME_CELL);
      return this.part === part ? style.solid(text) : style.soft(text);
    };
    return [
      line(style.muted(center("时", TIME_CELL)), style.muted(center("分", TIME_CELL)), ""),
      button("＋", 1),
      line(cell("hour", this.time.h), cell("minute", this.time.mi), ":", () => this.focusPart("hour"), () => this.focusPart("minute")),
      button("－", -1),
    ];
  }

  handleInput(data: string): void {
    const { keybindings } = this.env;
    const index = this.parts.indexOf(this.part);
    const isConfirm = keybindings.matches(data, "tui.select.confirm");
    if (isConfirm || matchesKey(data, Key.tab)) {
      const next = this.parts[index + 1];
      if (next) this.focusPart(next);
      else if (isConfirm) this.env.submit();
      else this.focusPart(this.parts[0]);
      return;
    }
    if (this.part === "date") this.handleDateKey(data);
    else this.handleTimeKey(data, this.part);
  }

  private handleDateKey(data: string): void {
    const { keybindings } = this.env;
    const char = decodePrintableKey(data) ?? data;
    if (matchesKey(data, Key.left)) this.setDate(addDays(this.date, -1));
    else if (matchesKey(data, Key.right)) this.setDate(addDays(this.date, 1));
    else if (keybindings.matches(data, "tui.select.up")) this.setDate(addDays(this.date, -7));
    else if (keybindings.matches(data, "tui.select.down")) this.setDate(addDays(this.date, 7));
    else if (keybindings.matches(data, "tui.select.pageUp")) this.setDate(addMonths(this.date, -1));
    else if (keybindings.matches(data, "tui.select.pageDown")) this.setDate(addMonths(this.date, 1));
    else if (matchesKey(data, Key.home)) this.setDate({ ...this.date, d: 1 });
    else if (matchesKey(data, Key.end)) this.setDate({ ...this.date, d: daysInMonth(this.date.y, this.date.m) });
    else if (char === "<" || char === ",") this.setDate(addMonths(this.date, -12));
    else if (char === ">" || char === ".") this.setDate(addMonths(this.date, 12));
    else if (char === "t" || char === "T") this.setDate(today());
  }

  private handleTimeKey(data: string, part: "hour" | "minute"): void {
    const { keybindings } = this.env;
    if (matchesKey(data, Key.left) || matchesKey(data, Key.right)) {
      this.focusPart(part === "hour" ? "minute" : "hour");
      return;
    }
    if (keybindings.matches(data, "tui.select.up")) return this.step(part, 1);
    if (keybindings.matches(data, "tui.select.down")) return this.step(part, -1);
    const char = decodePrintableKey(data) ?? data;
    if (!/^\d$/.test(char)) return;

    const max = part === "hour" ? 23 : 59;
    const typed = Number(this.digit + char) <= max ? this.digit + char : char;
    this.time = part === "hour" ? { ...this.time, h: Number(typed) } : { ...this.time, mi: Number(typed) };
    // 两位输完，或首位已不可能再接一位（如小时输入 7）
    const complete = typed.length === 2 || Number(typed) * 10 > max;
    this.digit = complete ? "" : typed;
    if (complete && part === "hour") this.focusPart("minute");
  }

  check(): Checked {
    return checkMoment(this.field, this.date, this.time);
  }
}

export function createControl(field: Field, env: Env): Control {
  switch (field.type) {
    case "text":
    case "number":
      return new TextControl(field, env);
    case "multiline":
      return new MultilineControl(field, env);
    case "boolean":
    case "select":
    case "multiselect":
      return new ListControl(field, env);
    case "date":
    case "time":
    case "datetime":
      return new MomentControl(field, env);
  }
}
