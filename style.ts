import type { Theme } from "@earendil-works/pi-coding-agent";

type Paint = (text: string) => string;

/** 表单用到的全部外观。控件只说"这是主按钮"，不关心终端和 GUI 各自怎么画。 */
export interface Style {
  headless: boolean;
  accent: Paint;
  success: Paint;
  warning: Paint;
  error: Paint;
  text: Paint;
  muted: Paint;
  dim: Paint;
  /** 进度线上还没做到的部分 */
  track: Paint;
  bold: Paint;
  underline: Paint;
  /** 实色块：主按钮、选中的日期和时间 */
  solid: Paint;
  /** 浅色块：次要按钮 */
  soft: Paint;
  /** 光标所在的整行 */
  row: Paint;
}

const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(";");
const color = (hex: string): Paint => (text) => `\x1b[38;2;${rgb(hex)}m${text}\x1b[39m`;
/** GUI 会裁掉行尾空格，连带底色的也裁；末尾放一个零宽字符，色块右侧的留白才能保住。 */
const block = (hex: string): Paint => (text) => `\x1b[38;2;255;255;255;48;2;${rgb(hex)}m${text}\u200b\x1b[39;49m`;

export function createStyle(theme: Theme, headless: boolean): Style {
  const fg = (name: Parameters<Theme["fg"]>[0]): Paint => (text) => theme.fg(name, text);
  const bg = (name: Parameters<Theme["bg"]>[0]): Paint => (text) =>
    // 截断文字时会插入全部重置，之后要重新打开背景色
    theme.bg(name, text.replaceAll("\x1b[0m", `\x1b[0m${theme.getBgAnsi(name)}`));
  const shared = {
    headless,
    text: fg("text"),
    muted: fg("muted"),
    dim: fg("dim"),
    bold: (text: string) => theme.bold(text),
    underline: (text: string) => theme.underline(text),
  };
  if (!headless) {
    return {
      ...shared,
      accent: fg("accent"),
      success: fg("success"),
      warning: fg("warning"),
      error: fg("error"),
      track: fg("dim"),
      solid: (text) => theme.inverse(theme.fg("accent", theme.bold(text))),
      soft: bg("toolPendingBg"),
      row: bg("selectedBg"),
    };
  }
  // GUI 给的主题没有背景色，页面也不支持反显，而且不告诉扩展当前是亮色还是暗色，
  // 所以这里用一组在两种背景上都清楚的固定颜色。
  return {
    ...shared,
    accent: color("#3b82f6"),
    success: color("#16a34a"),
    warning: color("#d97706"),
    error: color("#ef4444"),
    track: color("#6b7280"),
    solid: (text) => theme.bold(block("#2563eb")(text)),
    soft: block("#6b7280"),
    row: (text) => text,
  };
}
