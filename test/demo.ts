// 手动体验用，不随扩展加载：
//   pi -e ./test/demo.ts
// 然后输入 /wait-input-demo，不经过模型直接弹出包含全部控件的表单。

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { collect } from "../index.ts";
import { normalizeFields, type Params } from "../schema.ts";

export const demoParams: Params = {
  title: "安排一次会议",
  fields: [
    { id: "topic", label: "会议主题", type: "text", placeholder: "例如：季度复盘" },
    {
      id: "room",
      label: "会议室",
      type: "select",
      options: [
        { value: "a", label: "A 会议室", description: "10 人，有投影" },
        { value: "b", label: "B 会议室", description: "4 人" },
        { value: "online", label: "线上" },
      ],
      allowOther: true,
    },
    { id: "start", label: "开始时间", type: "datetime", description: "请选择会议开始时间", minuteStep: 5 },
    { id: "deadline", label: "报名截止日", type: "date", required: false },
    {
      id: "people",
      label: "参会人",
      type: "multiselect",
      options: ["张三", "李四", "王五", "赵六", "钱七", "孙八", "周九", "吴十", "郑十一"].map((value) => ({ value })),
    },
    { id: "count", label: "预计人数", type: "number", min: "1", max: "50", default: "8" },
    { id: "record", label: "是否录制", type: "boolean", default: "false" },
    { id: "note", label: "备注", type: "multiline", required: false },
  ],
};

export default function demo(pi: ExtensionAPI) {
  pi.registerCommand("wait-input-demo", {
    description: "演示 wait_input 的全部控件",
    handler: async (_args, ctx) => {
      const result = await collect(ctx, demoParams.title, normalizeFields(demoParams));
      ctx.ui.notify(`wait-input: ${JSON.stringify(result)}`, "info");
    },
  });
}
