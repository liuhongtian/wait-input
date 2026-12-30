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
import { type Control, createControl, type Env, optionRow, type Row } from "./controls.ts";
import { displayValue, type Field, type Value, type Values } from "./schema.ts";
import { createStyle, type Style } from "./style.ts";

export type FormResult = { status: "submitted"; values: Values } | { status: "cancelled" } | { status: "aborted" };

const FORM_WIDTH = 72;
const DIALOG_TITLE = "待输入";

/** 分步表单：每次一项，最后汇总确认。同一个组件供终端和 GUI 面板使用。 */
export class WaitInputForm implements Component, Focusable {
  private readonly title: string;
  private readonly fields: Field[];
  private readonly tui: TUI;
  private readonly style: Style;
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
    this.keybindings = keybindings;
    this.done = done;
    this.headless = typeof (tui as Partial<TUI>).setFocus !== "function";
    this.style = createStyle(theme, this.headless);
    this.reviewCursor = fields.length;
    this.env = {
      tui,
      style: this.style,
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
    const { style } = this;
    const padding = width >= 60 ? 2 : 1;
    const inner = Math.max(10, width - 2 - padding * 2);
    let body: Row[] = [
      { text: "" },
      ...this.renderHeader(inner),
      ...(this.field ? this.renderField(inner) : this.renderReview(inner)),
      { text: "" },
    ];
    // 终端较矮时去掉空行，保证底部的按钮可见
    let excess = body.length + 2 - this.tui.terminal.rows;
    if (excess > 0) body = body.filter((row) => row.text !== "" || excess-- <= 0);

    const side = style.accent("│");
    const space = " ".repeat(padding);
    const framed = body.map((row): Row => {
      const text = truncateToWidth(row.text, inner);
      return {
        text: side + space + text + " ".repeat(Math.max(0, inner - visibleWidth(text))) + space + side,
        hits: row.hits?.map((hit) => ({ ...hit, from: hit.from + padding + 1, to: hit.to + padding + 1 })),
      };
    });
    const line = "─".repeat(width - 2);
    // GUI 面板有自己的标题栏，并且只会去掉纯横线的边框行，所以标题只写在终端的边框上
    const title = this.headless ? "" : ` ${DIALOG_TITLE} `;
    const top = title
      ? style.accent("╭─") + style.accent(style.bold(title)) + style.accent(`${line.slice(visibleWidth(title) + 1)}╮`)
      : style.accent(`╭${line}╮`);
    this.rows = [{ text: top }, ...framed, { text: style.accent(`╰${line}╯`) }];
    return this.rows.map((row) => (this.headless ? showCursor(row.text) : row.text));
  }

  private wrap(text: string, width: number): Row[] {
    return wrapTextWithAnsi(text, width).map((line) => ({ text: line }));
  }

  private renderHeader(width: number): Row[] {
    const { style } = this;
    const count = this.fields.length;
    if (count === 1) return [...this.wrap(style.bold(this.title), width), { text: "" }];

    const position = this.field ? `${this.index + 1} / ${count}` : "确认";
    const titleRows = this.wrap(style.bold(this.title), width - visibleWidth(position) - 2);
    const gap = " ".repeat(Math.max(2, width - visibleWidth(titleRows[0].text) - visibleWidth(position)));
    titleRows[0] = { text: titleRows[0].text + gap + style.muted(position) };

    // 每一项一段，填满整行；项数太多放不下时连成一条
    const spaced = count * 3 <= width;
    const track = width - (spaced ? count - 1 : 0);
    const bar = this.fields.map((_, i) => {
      const length = Math.floor((track * (i + 1)) / count) - Math.floor((track * i) / count);
      return (i <= this.index ? style.accent : style.track)("━".repeat(length));
    });
    return [...titleRows, { text: bar.join(spaced ? " " : "") }, { text: "" }];
  }

  private renderField(width: number): Row[] {
    const { style, field, control } = this;
    if (!field || !control) return [];
    const canGoBack = this.index > 0 || this.editing;
    return [
      ...this.wrap(style.bold(field.label) + (field.required ? style.error(" *") : style.dim("  选填")), width),
      ...(field.description ? this.wrap(style.muted(field.description), width) : []),
      { text: "" },
      ...control.render(width, this.error !== undefined),
      ...(this.error ? this.wrap(style.error(`! ${this.error}`), width) : []),
      { text: "" },
      this.buttons([
        [this.fields.length === 1 ? "提交" : this.editing ? "完成" : "下一项", () => this.next()],
        canGoBack ? [this.editing ? "返回" : "上一项", () => this.previous()] : undefined,
        field.required ? undefined : ["跳过", () => this.skip()],
        ["取消", () => this.cancel()],
      ]),
      { text: "" },
      ...this.hint(
        [control.hint, canGoBack ? "Shift+Tab 返回" : "", field.required ? "" : "Ctrl+S 跳过", "Esc 取消"],
        width,
      ),
    ];
  }

  private renderReview(width: number): Row[] {
    const { style } = this;
    const labelWidth = Math.max(...this.fields.map((f) => visibleWidth(f.label)).filter((w) => w <= width * 0.4), 0);
    const rows = this.fields.map((field, i): Row => {
      const active = i === this.reviewCursor;
      const answer = this.answers.get(field.id);
      const empty = answer === null || answer === undefined;
      const value = empty ? "未填" : displayValue(field, answer).replace(/\s*\n\s*/g, " ⏎ ");
      const gap = " ".repeat(Math.max(0, labelWidth - visibleWidth(field.label)) + 3);
      const label = active ? style.accent(field.label) : style.muted(field.label);
      return optionRow(style, label + gap + (empty ? style.dim : style.text)(value), width, active, () => this.edit(i));
    });
    const active = this.reviewCursor === this.fields.length;
    return [
      { text: style.bold("请确认以下内容") },
      { text: "" },
      ...rows,
      { text: "" },
      this.buttons(
        [
          ["提交", () => this.submitAll()],
          ["取消", () => this.cancel()],
        ],
        active,
      ),
      { text: "" },
      ...this.hint(["↑↓ 移动", active ? "Enter 提交" : "Enter 修改此项", "Esc 取消"], width),
    ];
  }

  /** 第一个是主按钮，位置固定，便于连续点击。primary 为 false 时 Enter 不作用在它上面。 */
  private buttons(items: ([label: string, run: () => void] | undefined)[], primary = true): Row {
    let text = "";
    const hits: NonNullable<Row["hits"]> = [];
    for (const [i, [label, run]] of items.filter((item) => item !== undefined).entries()) {
      if (i > 0) text += "  ";
      const button = `  ${label}  `;
      const from = visibleWidth(text);
      hits.push({ from, to: from + visibleWidth(button), run });
      text += i === 0 && primary ? this.style.solid(button) : this.style.soft(button);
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
    return lines.flatMap((line) => this.wrap(this.style.dim(line), width));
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
