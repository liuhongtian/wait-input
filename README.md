# wait-input

pi 扩展。pi 处理任务的过程中缺少必须由用户提供的信息时，会调用 `wait_input` 工具弹出分步表单，用户依次填写并确认后，pi 继续执行。

## 支持的输入项

| 类型 | 界面 |
| ---- | ---- |
| `text`、`multiline`、`number` | 输入框，带长度、范围、格式校验 |
| `boolean`、`select` | 列表单选 |
| `multiselect` | 列表多选 |
| `date`、`time`、`datetime` | 日历和时间选择，可限制范围 |

超过 8 个选项时可以筛选；`select` 和 `multiselect` 可以允许用户手动输入列表以外的值。选填项可以跳过；有多项时，最后会汇总，提交前可以返回修改。

## 在不同界面下的表现

| 界面 | 表现 |
| ---- | ---- |
| pi 终端（默认的全屏模式） | 弹出标题为"待输入"的表单，键盘和鼠标都可用，配色跟随 pi 主题 |
| pi 终端（`"tuiMode": "regular"`） | 弹出表单，只能用键盘 |
| Digient 桌面版和网页版 | 在面板里显示同一个表单，键盘和鼠标都可用。面板标题由 Digient 决定，1.0.1 及更早版本显示"扩展面板" |
| 其他通过 `pi --mode rpc` 接入的客户端 | 逐项弹出客户端自带的对话框，日期按年月、日依次选择 |
| `pi -p`、`--mode json` | 无法弹窗，pi 会改用文字列出需要补充的信息 |

## 安装

```bash
pi install npm:wait-input
```

然后在 pi 里执行 `/reload`。只想临时试用：

```bash
pi -e npm:wait-input
```

## 按键

| 按键 | 作用 |
| ---- | ---- |
| Enter | 确认当前项 |
| Shift+Tab | 返回上一项 |
| Ctrl+S | 跳过选填项 |
| Esc | 取消（在筛选框或手动输入里先退回列表） |
| 方向键 | 移动选项或日期 |
| PgUp / PgDn、`<` / `>` | 日历翻月、翻年 |
| T | 日历回到今天 |

## 注意

输入内容会写入会话记录，不要用它填写密码或密钥。

## 开发

```bash
npm install --ignore-scripts
npm run typecheck
npm test
```

在源码目录运行下面的命令，再输入 `/wait-input-demo`，会直接弹出包含全部控件的表单，不经过模型：

```bash
pi -e ./index.ts -e ./test/demo.ts
```

## 许可证

[MIT](./LICENSE)
