import assert from "node:assert/strict";
import test from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { normalizeFields, prepareArguments } from "../schema.ts";
import { demoParams } from "./demo.ts";
import { KEY, open } from "./helpers.ts";

const field = (type: string, extra = {}) => ({ id: "f", label: "字段", type, ...extra });

test("依次填写、汇总确认、返回修改", () => {
  const f = open([
    { id: "name", label: "姓名", type: "text" },
    { id: "city", label: "城市", type: "select", options: ["北京", "上海"] },
    { id: "day", label: "日期", type: "date", default: "2026-12-25" },
  ]);
  f.press(KEY.enter);
  assert.match(f.text(), /此项必填/);
  f.press("张三", KEY.enter);
  assert.match(f.text(), /测试表单 +2 \/ 3/);
  f.press(KEY.down, KEY.enter, KEY.right, KEY.enter);
  assert.match(f.text(), /请确认以下内容/);
  assert.match(f.text(), /2026-12-26 周六/);
  assert.equal(f.result(), undefined);

  f.press(KEY.up, KEY.up, KEY.enter); // 修改城市
  f.press(KEY.up, KEY.enter);
  assert.match(f.text(), /城市 +北京/);
  f.press(KEY.enter);
  assert.deepEqual(f.values(), { name: "张三", city: "北京", day: "2026-12-26" });
});

test("返回上一项保留已填内容", () => {
  const f = open([{ id: "a", label: "甲", type: "text" }, { id: "b", label: "乙", type: "multiline" }, { id: "c", label: "丙", type: "text" }]);
  f.press("一", KEY.enter, "二", "\n", "三", KEY.enter, KEY.back);
  assert.match(f.text(), /二 *│\n.*三/);
  f.press(KEY.back);
  assert.match(f.text(), /一/);
  f.press(KEY.enter, KEY.enter, "四", KEY.enter, KEY.enter);
  assert.deepEqual(f.values(), { a: "一", b: "二\n三", c: "四" });
});

test("单个字段直接提交；选填可跳过，必填不可", () => {
  const optional = open([field("date", { required: false })]);
  optional.press(KEY.skip);
  assert.deepEqual(optional.values(), { f: null });
  const required = open([field("date")]);
  required.press(KEY.skip);
  assert.equal(required.result(), undefined);
  assert.match(required.text(), /不能跳过/);
});

test("Esc 与 Ctrl+C 取消", () => {
  for (const key of [KEY.esc, KEY.ctrlC]) {
    const f = open([field("text")]);
    f.press("x", key);
    assert.deepEqual(f.result(), { status: "cancelled" });
  }
});

test("日历按键导航并受范围限制", () => {
  const f = open([field("date", { default: "2026-01-31", min: "2026-01-10", max: "2026-03-05" })]);
  f.press(KEY.pageDown);
  assert.match(f.text(), /2026-02-28/);
  f.press(KEY.pageDown, KEY.pageDown);
  assert.match(f.text(), /已选：2026-03-05/);
  f.press(KEY.home, KEY.up, KEY.left);
  assert.match(f.text(), /已选：2026-02-21/);
  f.press("<");
  assert.match(f.text(), /已选：2026-01-10/);
  f.press(KEY.enter);
  assert.deepEqual(f.values(), { f: "2026-01-10" });
});

test("日期时间：依次选日期、小时、分钟", () => {
  const f = open([field("datetime", { default: "2026-12-25T14:00", minuteStep: 15 })]);
  f.press(KEY.down, KEY.enter);
  assert.equal(f.result(), undefined);
  f.press("0", "9");
  f.press(KEY.up, KEY.up);
  f.press(KEY.enter);
  assert.match(String(f.values()?.f), /^2027-01-01T09:30:00[+-]\d{2}:\d{2}$/);
});

test("时间：数字输入、循环、间隔与范围校验", () => {
  const f = open([field("time", { default: "23:55", minuteStep: 5, max: "20:00" })]);
  f.press(KEY.up);
  assert.match(f.text(), /已选：00:55/);
  f.press("7"); // 7x 点不存在，直接跳到分钟
  f.press("1", "3", KEY.enter);
  assert.match(f.text(), /5 的倍数/);
  f.press("1", "0", KEY.left, "2", "1", KEY.enter);
  assert.match(f.text(), /不能晚于或大于 20:00/);
  f.press(KEY.left, "0", "8", KEY.enter);
  assert.deepEqual(f.values(), { f: "08:10" });
});

test("长列表可筛选；Esc 先清空筛选", () => {
  const options = Array.from({ length: 30 }, (_, i) => ({ value: `v${i + 1}`, label: `选项 ${i + 1}` }));
  const f = open([field("select", { options })]);
  assert.match(f.text(), /第 1 \/ 30 项/);
  f.press("27");
  assert.match(f.text(), /› ○ 选项 27/);
  assert.doesNotMatch(f.text(), /选项 1\s/);
  f.press(KEY.esc);
  assert.equal(f.result(), undefined);
  assert.match(f.text(), /第 1 \/ 30 项/);
  f.press("27", KEY.enter);
  assert.deepEqual(f.values(), { f: "v27" });
});

test("多选：勾选、手动输入、至少一项", () => {
  const f = open([field("multiselect", { options: ["甲", "乙", "丙"], allowOther: true })]);
  f.press(KEY.enter);
  assert.match(f.text(), /至少选择一项/);
  f.press(KEY.down, KEY.down, " ", KEY.up, KEY.up, " ");
  f.press(KEY.up, " ", "丁", KEY.enter);
  assert.match(f.text(), /■ 其他：丁/);
  f.press(KEY.enter);
  assert.deepEqual(f.values(), { f: ["甲", "丙", "丁"] });
});

test("单选手动输入：Esc 返回列表而不是取消", () => {
  const f = open([field("select", { options: ["甲"], allowOther: true })]);
  f.press(KEY.down, KEY.enter, KEY.esc);
  assert.equal(f.result(), undefined);
  f.press(KEY.enter, "别的", KEY.enter);
  assert.deepEqual(f.values(), { f: "别的" });
});

test("数字校验与布尔默认值", () => {
  const n = open([field("number", { min: 1, max: 10 })]);
  n.press("abc", KEY.enter);
  assert.match(n.text(), /有效的数字/);
  n.press("\x15", "99", KEY.enter);
  assert.match(n.text(), /不能晚于或大于 10/);
  n.press("\x15", "2.5", KEY.enter);
  assert.deepEqual(n.values(), { f: 2.5 });
  const b = open([field("boolean", { default: false })]);
  b.press(KEY.enter);
  assert.deepEqual(b.values(), { f: false });
});

test("鼠标：点日期、翻月、调时间、点按钮", () => {
  const f = open([field("datetime", { default: "2026-12-25T14:00" })]);
  f.click(" 16 ", visibleWidth);
  assert.match(f.text(), /已选：2026-12-16/);
  f.click("»", visibleWidth);
  assert.match(f.text(), /已选：2027-12-16/);
  f.click("«", visibleWidth);
  f.click("›", visibleWidth);
  f.click("‹", visibleWidth);
  assert.match(f.text(), /已选：2026-12-16/);
  f.click("＋", visibleWidth);
  assert.match(f.text(), /15:00/);
  f.click("提交", visibleWidth);
  assert.match(String(f.values()?.f), /^2026-12-16T15:00/);
});

test("鼠标：点击选项即选中，汇总页点击可修改", () => {
  const f = open([{ id: "a", label: "甲", type: "select", options: ["红色", "绿色"] }, { id: "b", label: "乙", type: "text", default: "x" }]);
  f.click("绿色", visibleWidth);
  f.click("下一项", visibleWidth);
  f.click("绿色", visibleWidth);
  f.click("红色", visibleWidth);
  f.press(KEY.enter);
  assert.deepEqual(f.values(), { a: "红色", b: "x" });
});

test("GUI 面板里能看到光标；按键提示不会从中间断开", () => {
  const f = open([field("text")]);
  f.press("甲乙");
  assert.match(f.text(), /甲乙▏/);
  f.press(KEY.left);
  assert.match(f.raw().join("\n"), /\x1b\[4m乙\x1b\[24m/);

  const hints = open([field("datetime", { required: false })], { width: 50 }).screen().slice(-6, -1).join("\n");
  assert.match(hints, /Enter\/Tab 选时间/);
  assert.match(hints, /Ctrl\+S 跳过/);
});

test("各种宽高下每行都不超宽，且 24 行终端能看到按钮", () => {
  for (const terminal of [false, true]) for (const [width, rows] of [[72, 40], [72, 24], [40, 24], [30, 20]]) {
    const f = open(demoParams.fields, { width, rows, terminal });
    const inputs = [["主题"], [], [KEY.enter, KEY.enter], [], [" "], [], [], []];
    for (const keys of inputs) {
      const lines = f.raw();
      for (const line of lines) assert.equal(visibleWidth(line), width, JSON.stringify(line));
      if (width === 72) assert.ok(lines.length <= rows, `${rows} 行终端里高 ${lines.length} 行\n${f.text()}`);
      if (!terminal) assert.doesNotMatch(lines.join(""), /pi:\/?fc/);
      f.press(...keys, KEY.enter);
    }
    assert.match(f.text(), /请确认以下内容/);
  }
});

test("终端边框上写着待输入；GUI 面板保持纯边框，由面板去掉", () => {
  assert.match(open([field("text")], { terminal: true }).screen()[0], /^╭─ 待输入 ─+╮$/);
  assert.match(open([field("text")]).screen()[0], /^╭─+╮$/);
});

test("GUI 裁掉行尾空格后，色块右侧仍有留白", () => {
  const line = open([field("text")]).screen().find((text) => text.includes("取消"))!;
  assert.ok(line.replace(/│$/, "").trimEnd().endsWith("  取消  \u200b"));
});

test("容忍模型的常见写法，并指出真正的错误", () => {
  const fields = normalizeFields(prepareArguments({
    title: "t",
    fields: [field("multiselect", { options: ["a", 2], default: ["a"] }), { id: "n", label: "n", type: "number", default: 3, min: null }],
  }));
  assert.deepEqual(fields[0].defaults, ["a"]);
  assert.equal(fields[0].options[1].value, "2");
  assert.equal(fields[1].default, "3");

  const bad = (item: object, pattern: RegExp) =>
    assert.throws(() => normalizeFields(prepareArguments({ title: "t", fields: [item] })), pattern);
  bad(field("select"), /必须提供 options/);
  bad(field("select", { options: ["a"], default: "b" }), /不在 options 中/);
  bad(field("date", { default: "明天" }), /格式不正确/);
  bad(field("date", { min: "2026-02-01", max: "2026-01-01" }), /min 大于 max/);
  assert.throws(() => normalizeFields({ title: "t", fields: [field("text"), field("text")] } as never), /id 重复/);
});
