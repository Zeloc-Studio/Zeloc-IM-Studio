# 版本记录

## V0.5.12 · 开发中

- 仪器命令库增加功能分组、命令类型筛选和参数与应答对照。保留内置、自定义、扩展分类。
- 驱动管理与默认安装包行为沿用 V0.5.11。

## V0.5.11 · 发布调整

- 保留原命令库和厂商图片，删除手册索引与检索页，默认通过官网提供驱动与规范。
- GPIB 使用系统 VISA。引擎不含 gpib-ctypes。zeroconf 与 libusb 可独立替换，安装包内附对应源码和构建材料。
- 详见[分发说明](docs/DISTRIBUTION.md)和[重建与替换](lgpl-source/README.md)。

## V0.5.10 · 开源准备预览版

- 整理独立的源码仓库、[构建步骤](docs/BUILD.md)和[第三方分发说明](docs/DISTRIBUTION.md)。
- 新增[中文快速入门](docs/quickstart.md)与[英文快速入门](docs/quickstart-en.md)。从模拟 IV 曲线开始，逐步体验工作台、记录、实机接入和 AI。
- 补充[贡献指南](CONTRIBUTING.md)、[私密报告说明](SECURITY.md)和插件联调说明。桌面 AI 使用当前「AI 接入」入口。
- 本轮不包含新一轮实机长时间测试。请分别核对具体型号、固件、通讯方式和所需操作的实测范围。

## V0.5.7 至 V0.5.9 · 功能基线

- 支持对选定资源进行身份识别，核对同型号多台设备及已有档案的地址变更。
- 增加四类面板工具、设置快照与手动操作录制。常用操作可生成可编辑的工作流草稿。
- 增加参数同步、断线身份核对、重连退避和本地配置恢复。

## V0.5.11 · 发布调整

- 保留原命令库和厂商图片，删除手册索引与检索页，默认通过官网提供驱动与规范。
- GPIB 使用系统 VISA。引擎不含 gpib-ctypes。zeroconf 与 libusb 可独立替换，安装包内附对应源码和构建材料。
- 详见[分发说明](docs/DISTRIBUTION.md)和[重建与替换](lgpl-source/README.md)。

## V0.5.10 in English

This preview prepares the source repository, build and distribution notes, bilingual tutorials and contribution guidance. It retains the earlier instrument discovery, panel tools, snapshot, workflow recording and session recovery features. Extended hardware testing is outside this release preparation.
