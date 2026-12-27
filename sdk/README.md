# Zeloc I&M Studio 扩展工具

## 离线试用

使用 Node.js 22 或 24。打开包含 `sdk/` 和 `server/` 目录的项目根目录。源码仓库需先执行 `npm.cmd ci`，独立工具包已包含校验规则和依赖许可。

```powershell
node sdk/plugin.mjs check sdk/plugin-example/panel.json
node sdk/plugin.mjs test sdk/plugin-example/analysis.json ema "[1,2,3]"
node sdk/plugin.mjs create widget my-widget.json
```

第一条命令检查示例清单，结果应含 `"valid": true`。第二条命令只用给定样本试算，结果应为 `[0.5, 1.25, 2.125]`。第三条命令创建一个工作台控件模板，目标文件须不存在。

`create` 还接受 `panel`、`workflow`、`instrument` 和 `analysis`。编辑清单后重新运行 `check`，在客户端的「插件 → 插件管理」预览差异和权限。插件复用客户端支持的控件、节点、公式及命令动作。模板值仅供演示，离线检查通过不代表实机支持命令。

## 桌面联调

1. 确认桌面客户端左下角「模拟环境」已开启，点击「AI 接入 → 允许 AI 访问 → CLI · 快速接入」。
2. 点击「复制连接命令」，在可信的 PowerShell 终端执行。出现 `ZELOC_DESKTOP` 提示后，点击「复制临时连接串」，粘贴到提示处，回车。看见 `profiles` 即连接成功。不要把连接串贴进聊天或写入文件。
3. 当前会话可在同一终端执行 `node server/zeloc-desktop.mjs inspect` 检查设备。MCP 和 CLI 的插件工具示例见 `docs/desktop-skill/SKILL.md`。模拟环境中的插件安装、删除和配置修改仍会保存。
4. 结束后关闭「允许 AI 访问」并关闭终端。授权最长 24 小时，切换环境、退出客户端也会使其失效。切到实机后重新授权可让 AI 直接发送仪器命令、改变输出，且不会逐次确认。

驱动示例 `src/driverExamples/utg1022x-sweep.json` 只适用于对应型号，提交前须核对手册、页面和实际应答。插件与驱动的具体约束见 `docs/0.4.11-插件SDK.md` 和 `docs/0.4.11-驱动包.md`。旧文档中的授权流程以当前客户端为准。
