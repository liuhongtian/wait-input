import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { askWithDialogs } from "./fallback.ts";
import { type FormResult, showForm } from "./form.ts";
import { displayValue, type Field, normalizeFields, ParamsSchema, prepareArguments, type Values } from "./schema.ts";

interface Details {
  status: FormResult["status"];
  /** 字段名和取值的显示文字，用于会话里的结果展示 */
  answers: { label: string; value: string }[];
  values?: Values;
}

/** TUI 和能渲染自定义界面的 GUI 用表单，其余有对话框能力的客户端逐项询问。 */
export async function collect(
  ctx: ExtensionContext,
  title: string,
  fields: Field[],
  signal?: AbortSignal,
): Promise<FormResult> {
  if (ctx.mode === "tui") {
    const result = await showForm(ctx, title, fields, signal);
    if (result) return result;
    if (signal?.aborted) return { status: "aborted" };
  }
  return askWithDialogs(ctx.ui, title, fields, signal);
}

export default function waitInput(pi: ExtensionAPI) {
  pi.registerTool({
    name: "wait_input",
    label: "等待输入",
    description:
      "弹出对话框，让用户依次填写继续任务所需的信息，并返回结构化结果。支持文本、数字、是/否、单选、多选、日期、时间。" +
      "返回 JSON：values 以字段 id 为键；date 为 YYYY-MM-DD，time 为 HH:MM，datetime 为带时区偏移的 ISO 8601；用户跳过的选填项为 null。",
    promptSnippet: "弹出对话框，向用户收集缺少的信息（文本、选项、日期时间等）",
    promptGuidelines: [
      "任务缺少必须由用户提供或决定的信息时，调用 wait_input 收集，不要用普通文字提问，也不要自行猜测。",
      "调用 wait_input 时把需要的字段一次列全；取值范围已知的用 select 或 multiselect，日期和时间用 date、time 或 datetime。",
      "能从上下文、文件或工具得到的信息不要用 wait_input 询问；不要用 wait_input 收集密码、密钥等敏感信息，输入内容会写入会话记录。",
    ],
    parameters: ParamsSchema,
    prepareArguments,
    executionMode: "sequential",

    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const fields = normalizeFields(params);
      if (!ctx.hasUI) {
        throw new Error("当前运行模式无法弹出对话框。请在回复中用文字列出需要用户补充的信息，然后结束本轮。");
      }
      const result = await collect(ctx, params.title.trim() || "请补充信息", fields, signal);

      if (result.status !== "submitted") {
        const details: Details = { status: result.status, answers: [] };
        const text =
          result.status === "aborted"
            ? "输入已中止，没有得到用户的回答。"
            : "用户取消了输入，没有提供任何信息。不要猜测或使用默认值代替，也不要立即再次弹出同样的对话框；请说明缺少什么，并询问用户希望如何继续。";
        return { content: [{ type: "text", text }], details };
      }

      const details: Details = {
        status: "submitted",
        answers: fields.map((field) => ({ label: field.label, value: displayValue(field, result.values[field.id]) })),
        values: result.values,
      };
      return { content: [{ type: "text", text: JSON.stringify({ values: result.values }, null, 2) }], details };
    },

    renderCall(args, theme) {
      const labels = Array.isArray(args.fields) ? args.fields.map((f) => f?.label ?? f?.id).filter(Boolean) : [];
      const title = theme.fg("toolTitle", theme.bold("等待输入 ")) + theme.fg("accent", args.title ?? "");
      return new Text(labels.length > 0 ? `${title}\n${theme.fg("dim", labels.join("、"))}` : title, 0, 0);
    },

    renderResult(result, _options, theme) {
      const details = result.details as Details | undefined;
      if (!details?.status) {
        const first = result.content[0];
        return new Text(theme.fg("error", first?.type === "text" ? first.text : ""), 0, 0);
      }
      if (details.status !== "submitted") {
        return new Text(theme.fg("warning", details.status === "aborted" ? "已中止" : "用户已取消"), 0, 0);
      }
      const lines = details.answers.map(
        ({ label, value }) => `${theme.fg("success", "✓")} ${theme.fg("muted", `${label}：`)}${theme.fg("text", value)}`,
      );
      return new Text(lines.join("\n"), 0, 0);
    },
  });
}
