import type { Theme } from "@earendil-works/pi-coding-agent";
import { KeybindingsManager, stripTerminalSequences, type TUI, TUI_KEYBINDINGS } from "@earendil-works/pi-tui";
import { type FormResult, WaitInputForm } from "../form.ts";
import { normalizeFields, type Params, prepareArguments } from "../schema.ts";

const plain = (_: string, text: string) => text;
const same = (text: string) => text;
export const theme = { fg: plain, bg: plain, bold: same, underline: same, inverse: same, getBgAnsi: () => "" } as unknown as Theme;

export const KEY = {
  enter: "\r", esc: "\x1b", tab: "\t", back: "\x1b[Z", up: "\x1b[A", down: "\x1b[B", right: "\x1b[C", left: "\x1b[D",
  pageUp: "\x1b[5~", pageDown: "\x1b[6~", home: "\x1b[H", end: "\x1b[F", skip: "\x13", ctrlC: "\x03",
};

/** 驱动表单。默认是 GUI 面板那样的无终端宿主，terminal 为 true 时是真实终端。 */
export function open(params: Params["fields"] | unknown[], { rows = 40, width = 72, terminal = false } = {}) {
  const results: FormResult[] = [];
  const tui = { terminal: { columns: width, rows, kittyProtocolActive: false }, requestRender() {}, ...(terminal ? { setFocus() {} } : {}) } as unknown as TUI;
  const args = prepareArguments({ title: "测试表单", fields: params });
  const form = new WaitInputForm(args.title, normalizeFields(args), tui, theme, new KeybindingsManager(TUI_KEYBINDINGS), (r) => results.push(r));
  const raw = () => form.render(width);
  const screen = () => raw().map((line) => stripTerminalSequences(line));
  return {
    form, raw, screen,
    text: () => screen().join("\n"),
    press: (...keys: string[]) => keys.forEach((key) => { raw(); form.handleInput(key); }),
    /** 点击屏幕上第一次出现的文字 */
    click(target: string, cellWidth: (text: string) => number) {
      const lines = screen();
      const y = lines.findIndex((line) => line.includes(target));
      if (y < 0) throw new Error(`屏幕上没有 ${target}\n${lines.join("\n")}`);
      const x = cellWidth(lines[y].slice(0, lines[y].indexOf(target)));
      const event = { button: "left", x, y, screenX: x, screenY: y, width, height: lines.length, shift: false, alt: false, ctrl: false } as const;
      form.handleMouse({ ...event, type: "press" });
      form.handleMouse({ ...event, type: "click" });
    },
    result: () => results.at(-1),
    values: () => { const r = results.at(-1); return r?.status === "submitted" ? r.values : undefined; },
  };
}
