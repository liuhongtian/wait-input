import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type Focusable,
  type KeybindingsManager,
  Key,
  matchesKey,
  truncateToWidth,
  type TUI,
  type TuiMouseEvent,
  type TuiMouseEventResult,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { type Control, createControl, type Env, type Row } from "./controls.ts";
import { displayValue, type Field, type Value, type Values } from "./schema.ts";

export type FormResult = { status: "submitted"; values: Values } | { status: "cancelled" } | { status: "aborted" };

const FORM_WIDTH = 72;

/** 分步表单：每次一项，最后汇总确认。同一个组件供终端和 GUI 面板使用。 */
export class WaitInputForm implements Component, Focusable {
  private readonly title: string;
  private readonly fields: Field[];
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly keybindings: KeybindingsManager;
  private readonly done: (result: FormResult) => void;
  private readonly env: Env;
  /** 宿主只画文本行、没有真正的终端（GUI 面板）。它不设置焦点，也不解析光标标记。 */
  private readonly headless: boolean;

  private readonly controls = new Map<string, Control>();
  private readonly answers = new Map<string, Value>();
  /** 等于 fields.length 时是汇总页 */
  private index = 0;
  /** 从汇总页返回修改某一项，改完直接回到汇总页 */
  private editing = false;
  private reviewCursor: number;
  private error?: string;
  private rows: Row[] = [];
  private isFocused = false;

  constructor(
    title: string,
    fields: Field[],
    tui: TUI,
    theme: Theme,
    keybindings: KeybindingsManager,
    done: (result: FormResult) => void,
  ) {
    this.title = title;
    this.fields = fields;
    this.tui = tui;
    this.theme = theme;
    this.keybindings = keybindings;
    this.done = done;
    this.headless = typeof (tui as Partial<TUI>).setFocus !== "function";
    this.reviewCursor = fields.length;
    this.env = {
      tui,
      theme,
      keybindings,
      submit: () => this.next(),
      listRows: () => Math.max(3, Math.min(10, tui.terminal.rows - 16)),
    };
    this.focused = this.headless;
  }

  get focused(): boolean {
    return this.isFocused;
  }
  set focused(value: boolean) {
    this.isFocused = value;
    this.control?.setFocused?.(value);
  }

  private get field(): Field | undefined {
    return this.fields[this.index];
  }

  private get control(): Control | undefined {
    const field = this.field;
    if (!field) return undefined;
    let control = this.controls.get(field.id);
    if (!control) {
      control = createControl(field, this.env);
      this.controls.set(field.id, control);
    }
    return control;
  }

  // ------------------------------------------------------------ 流程

  private goTo(index: number): void {
    this.index = index;
    this.error = undefined;
    this.control?.setFocused?.(this.isFocused);
  }

  private record(value: Value): void {
    const field = this.field;
    if (!field) return;
    this.answers.set(field.id, value);
    if (this.fields.length === 1) {
      this.submitAll();
      return;
    }
    this.goTo(this.editing ? this.fields.length : this.index + 1);
    this.editing = false;
    if (!this.field) this.reviewCursor = this.fields.length;
  }

  private next(): void {
    const checked = this.control?.check();
    if (!checked) return;
    if ("error" in checked) this.error = checked.error;
    else this.record(checked.value);
  }

  private skip(): void {
    if (this.field && !this.field.required) this.record(null);
    else if (this.field) this.error = "此项必填，不能跳过";
  }

  private previous(): void {
    if (this.editing) {
      this.editing = false;
      this.goTo(this.fields.length);
    } else if (this.index > 0) this.goTo(this.index - 1);
  }

  private edit(index: number): void {
    this.editing = true;
    this.goTo(index);
  }

  private submitAll(): void {
    const values = Object.fromEntries(this.fields.map((f) => [f.id, this.answers.get(f.id) ?? null]));
    this.done({ status: "submitted", values });
  }

  private cancel(): void {
    this.done({ status: "cancelled" });
  }

  // ------------------------------------------------------------ 输入

  handleInput(data: string): void {
    this.error = undefined;
    if (matchesKey(data, Key.ctrl("c"))) return this.cancel();
    if (this.keybindings.matches(data, "tui.select.cancel")) {
      if (!this.control?.back?.()) return this.cancel();
    } else if (matchesKey(data, Key.shift("tab"))) this.previous();
    else if (matchesKey(data, Key.ctrl("s"))) this.skip();
    else if (this.control) this.control.handleInput(data);
    else this.handleReviewKey(data);
    this.refresh();
  }

  private handleReviewKey(data: string): void {
    const count = this.fields.length + 1;
    if (this.keybindings.matches(data, "tui.select.up")) this.reviewCursor = (this.reviewCursor - 1 + count) % count;
    else if (this.keybindings.matches(data, "tui.select.down")) this.reviewCursor = (this.reviewCursor + 1) % count;
    else if (this.keybindings.matches(data, "tui.select.confirm")) {
      if (this.reviewCursor < this.fields.length) this.edit(this.reviewCursor);
      else this.submitAll();
    }
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.button !== "left") return undefined;
    // 先接住按下，终端才会把随后的点击派发到这里
    if (event.type === "press") return { handled: true, focus: true };
    if (event.type !== "click") return undefined;
    const hit = this.rows[event.y]?.hits?.find(({ from, to }) => event.x >= from && event.x < to);
    if (!hit) return { handled: true, render: false };
    this.error = undefined;
    hit.run();
    this.refresh();
    return { handled: true };
  }

  private refresh(): void {
    // 子控件的焦点可能随状态变化（例如从列表切到手动输入）
    this.control?.setFocused?.(this.isFocused);
    this.tui.requestRender();
  }

  // ------------------------------------------------------------ 渲染

  invalidate(): void {}

  render(width: number): string[] {
    const inner = Math.max(10, width - 4);
    let body = [...this.renderHeader(inner), ...(this.field ? this.renderField(inner) : this.renderReview(inner))];
    // 终端较矮时去掉空行，保证底部的按钮可见
    let excess = body.length + 2 - this.tui.terminal.rows;
    if (excess > 0) body = body.filter((row) => row.text !== "" || excess-- <= 0);

    const border = (text: string) => this.theme.fg("borderAccent", text);
    const framed = body.map((row): Row => {
      const text = truncateToWidth(row.text, inner);
      return {
        text: `${border("│")} ${text}${" ".repeat(Math.max(0, inner - visibleWidth(text)))} ${border("│")}`,
        hits: row.hits?.map((hit) => ({ ...hit, from: hit.from + 2, to: hit.to + 2 })),
      };
    });
    const line = "─".repeat(inner + 2);
    this.rows = [{ text: border(`╭${line}╮`) }, ...framed, { text: border(`╰${line}╯`) }];
    return this.rows.map((row) => (this.headless ? showCursor(row.text) : row.text));
  }

  private wrap(text: string, width: number): Row[] {
    return wrapTextWithAnsi(text, width).map((line) => ({ text: line }));
  }

  private renderHeader(width: number): Row[] {
    const { theme } = this;
    const rows = this.wrap(theme.fg("accent", theme.bold(this.title)), width);
    if (this.fields.length > 1) {
      const steps = this.fields.map((field, i) => {
        if (i === this.index) return theme.fg("accent", theme.bold(`● ${field.label}`));
        return this.answers.has(field.id) ? theme.fg("success", `✓ ${field.label}`) : theme.fg("dim", `○ ${field.label}`);
      });
      const position = this.field ? `${this.index + 1}/${this.fields.length}` : "确认";
      rows.push(...this.wrap(`${theme.fg("muted", position)}   ${steps.join("   ")}`, width));
    }
    rows.push({ text: "" });
    return rows;
  }

  private renderField(width: number): Row[] {
    const { theme, field, control } = this;
    if (!field || !control) return [];
    const mark = field.required ? theme.fg("error", " *") : theme.fg("dim", "（选填）");
    const last = this.fields.length === 1;
    return [
      ...this.wrap(theme.bold(field.label) + mark, width),
      ...(field.description ? this.wrap(theme.fg("muted", field.description), width) : []),
      { text: "" },
      ...control.render(width),
      ...(this.error ? this.wrap(theme.fg("error", `! ${this.error}`), width) : []),
      { text: "" },
      this.buttons([
        this.index > 0 || this.editing ? [this.editing ? "返回" : "上一项", () => this.previous()] : undefined,
        field.required ? undefined : ["跳过", () => this.skip()],
        [last ? "提交" : this.editing ? "完成" : "下一项", () => this.next()],
        ["取消", () => this.cancel()],
      ]),
      ...this.hint(
        [
          control.hint,
          this.index > 0 || this.editing ? "Shift+Tab 返回" : "",
          field.required ? "" : "Ctrl+S 跳过",
          "Esc 取消",
        ],
        width,
      ),
    ];
  }

  private renderReview(width: number): Row[] {
    const { theme } = this;
    const rows: Row[] = this.fields.flatMap((field, i): Row[] => {
      const active = i === this.reviewCursor;
      const value = displayValue(field, this.answers.get(field.id)).replace(/\s*\n\s*/g, " ⏎ ");
      const label = theme.fg(active ? "accent" : "muted", `${active ? "> " : "  "}${field.label}：`);
      return [
        {
          text: truncateToWidth(label + theme.fg("text", value), width),
          hits: [{ from: 0, to: width, run: () => this.edit(i) }],
        },
      ];
    });
    const active = this.reviewCursor === this.fields.length;
    return [
      { text: theme.bold("请确认以下内容") },
      { text: "" },
      ...rows,
      { text: "" },
      this.buttons(
        [
          ["提交", () => this.submitAll()],
          ["取消", () => this.cancel()],
        ],
        active ? 0 : -1,
      ),
      ...this.hint(["↑↓ 移动", active ? "Enter 提交" : "Enter 修改此项", "Esc 取消"], width),
    ];
  }

  private buttons(items: ([label: string, run: () => void] | undefined)[], active = -1): Row {
    let text = "";
    const hits: NonNullable<Row["hits"]> = [];
    for (const [i, [label, run]] of items.filter((item) => item !== undefined).entries()) {
      const button = `[ ${label} ]`;
      const from = visibleWidth(text);
      hits.push({ from, to: from + visibleWidth(button), run });
      text += `${this.theme.fg("accent", i === active ? this.theme.bold(`>${button.slice(1, -1)}<`) : button)}  `;
    }
    return { text, hits };
  }

  private hint(parts: string[], width: number): Row[] {
    // 只在各段之间换行，不把一个按键说明拆成两半
    const lines: string[] = [];
    for (const part of parts.flatMap((text) => text.split(" · ")).filter(Boolean)) {
      const joined = lines.length > 0 ? `${lines.at(-1)} · ${part}` : part;
      if (lines.length > 0 && visibleWidth(joined) <= width) lines[lines.length - 1] = joined;
      else lines.push(part);
    }
    return lines.flatMap((line) => this.wrap(this.theme.fg("dim", line), width));
  }
}

/**
 * 自己画出光标：终端由 pi 处理光标标记，GUI 面板不认识它们，也不支持反显，还会裁掉行尾空格。
 * 因此空白处画竖线，字符上画下划线；都是一格换一格，不影响列宽。
 */
function showCursor(line: string): string {
  return line.replace(/\x1b_pi:fc\x07(.*?)\x1b_pi:\/fc\x07/g, (_match, cell: string) =>
    cell.replace(/\x1b\[[\d;]*m/g, "").trim() === "" ? "▏" : `\x1b[4m${cell}\x1b[24m`,
  );
}

/** 返回 undefined 表示宿主不支持自定义界面，应改用普通对话框。 */
export async function showForm(
  ctx: ExtensionContext,
  title: string,
  fields: Field[],
  signal?: AbortSignal,
): Promise<FormResult | undefined> {
  let stopListening = () => {};
  try {
    return await ctx.ui.custom<FormResult | undefined>(
      (tui, theme, keybindings, done) => {
        const abort = () => done({ status: "aborted" });
        if (signal?.aborted) abort();
        signal?.addEventListener("abort", abort, { once: true });
        stopListening = () => signal?.removeEventListener("abort", abort);
        return new WaitInputForm(title, fields, tui, theme, keybindings, done);
      },
      {
        overlay: true,
        overlayOptions: { anchor: "center", width: FORM_WIDTH, maxHeight: "100%" },
        blocked: { kind: "question", message: title },
      },
    );
  } finally {
    stopListening();
  }
}
