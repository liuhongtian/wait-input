import assert from "node:assert/strict";
import test from "node:test";
import { askWithDialogs } from "../fallback.ts";
import { normalizeFields, prepareArguments } from "../schema.ts";

/** 按顺序回答对话框；select 的回答用能匹配选项的正则表示。 */
function script(...answers: (RegExp | string | undefined)[]) {
  const titles: string[] = [];
  const next = (title: string) => {
    titles.push(title);
    assert.ok(answers.length > 0, `没有为对话框准备回答：${title}`);
    return answers.shift();
  };
  return {
    titles,
    rest: answers,
    ui: {
      async select(title: string, options: string[]) {
        const answer = next(title);
        assert.equal(new Set(options).size, options.length, "选项不能重名");
        if (!(answer instanceof RegExp)) return answer;
        const found = options.find((o) => answer.test(o));
        assert.ok(found, `${title}\n没有匹配 ${answer} 的选项：${options.join(" | ")}`);
        return found;
      },
      input: async (title: string) => next(title) as string | undefined,
      editor: async (title: string) => next(title) as string | undefined,
    },
  };
}

const ask = async (fields: unknown[], s: ReturnType<typeof script>) => {
  const result = await askWithDialogs(s.ui, "标题", normalizeFields(prepareArguments({ title: "标题", fields })));
  assert.equal(s.rest.length, 0, "还有未用到的回答");
  return result;
};

test("逐项询问各种类型", async () => {
  const s = script("", "主题", /^乙/, /^\[ \] 二/, /^完成/, /2027年1月/, /^1月3日 周日/, /^09 时/, /^09:30/, "x", "5", /^否/, "");
  const result = await ask([
    { id: "t", label: "主题", type: "text" },
    { id: "s", label: "单选", type: "select", options: ["甲", "乙"] },
    { id: "m", label: "多选", type: "multiselect", options: ["一", "二"] },
    { id: "d", label: "时间", type: "datetime", min: "2026-12-20T08:00", max: "2027-01-05T20:00", minuteStep: 30 },
    { id: "n", label: "数字", type: "number", max: 9 },
    { id: "b", label: "布尔", type: "boolean" },
    { id: "o", label: "备注", type: "multiline", required: false },
  ], s);
  assert.equal(result.status, "submitted");
  const values = result.status === "submitted" ? result.values : {};
  assert.match(String(values.d), /^2027-01-03T09:30:00/);
  assert.deepEqual({ ...values, d: 0 }, { t: "主题", s: "乙", m: ["二"], d: 0, n: 5, b: false, o: null });
  assert.match(s.titles[1], /此项必填/);
});

test("取消、跳过、默认值、重名选项", async () => {
  assert.deepEqual(await ask([{ id: "a", label: "a", type: "date" }], script(undefined)), { status: "cancelled" });
  assert.deepEqual(await ask([{ id: "a", label: "a", type: "date", required: false }], script(/跳过/)), { status: "submitted", values: { a: null } });
  assert.deepEqual(await ask([{ id: "a", label: "a", type: "number", default: 7 }], script("")), { status: "submitted", values: { a: 7 } });
  const same = [{ value: "1", label: "同名" }, { value: "2", label: "同名" }];
  assert.deepEqual(await ask([{ id: "a", label: "a", type: "select", options: same }], script(/\(2\)/)), { status: "submitted", values: { a: "2" } });
});

test("超出时间范围会说明原因并重新询问", async () => {
  const s = script(/^21 时/, /^21:00/, /^08 时/, /^08:00/);
  assert.deepEqual(await ask([{ id: "a", label: "a", type: "time", max: "20:00", minuteStep: 30 }], s), { status: "submitted", values: { a: "08:00" } });
  assert.match(s.titles[2], /不能晚于/);
});
