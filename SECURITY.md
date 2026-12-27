# 授权、数据与私密反馈

## 使用本机 AI

- 使用信任的本机 AI 助手和工具。首次体验请开启模拟环境。模拟环境仍会保存工作区、插件等改动。
- 「允许 AI 访问」给予当前环境最长 24 小时的访问权限。已开放操作无需逐次确认，实机模式包括改变输出和运行工作流。「界面响应 AI 操作」只控制界面跟随。
- 仅在预期的终端提示处输入临时连接串。不要将其粘贴到聊天、日志、仓库、截图或共享配置。分享报告前核对记录、实验数据、序列号和地址。
- 若连接串误发，先关闭「允许 AI 访问」，退出相关工具和终端，查看仪器与工作流日志，核对实际输出和配置。撤销访问无法撤回已经发出的命令。

## 私密报告

如发现可能涉及未经授权的操作、敏感数据暴露或设备异常输出的问题，请避免在公开 Issue 或合并请求中上传详细材料。仓库启用 GitHub 私密报告时，可从 **Security → Report a vulnerability** 联系维护者。若该入口不可用，请通过[载流子 Zeloc 官网](https://zeloc-studio.com)公布的联系方式向维护者确认私密渠道，或仅在公开渠道请求私下联系。

请提供版本、操作系统、环境、问题影响及脱敏的最小复现信息。优先使用模拟样例。不要发送有效连接串或未授权数据，不必在真实设备上重新触发问题。

## English

Grant access only to trusted local tools. An AI grant lasts up to 24 hours in the current environment. Supported actions can run without individual prompts, including hardware output changes. Simulation still saves workspace and plugin edits. Turning off UI following does not revoke access.

Keep the temporary connection string private. If exposed, disable **Allow AI access**, close connected tools and terminals, review logs and check actual output and configuration. Revocation cannot undo commands already sent.

Use **Security → Report a vulnerability** if private reporting is enabled. Otherwise, confirm a private channel with the maintainer via contact information published on the [studio website](https://zeloc-studio.com), or request private contact without disclosing details. Include version, OS, mode, impact and minimal redacted information. Do not share live credentials or repeat potentially harmful operations on hardware.
