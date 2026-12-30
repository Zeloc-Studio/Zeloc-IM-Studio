# ![Zeloc I&M Studio](docs/images/zeloc.png)

<p align="center">
  <a href="docs/RELEASE-0.5.13.md"><img src="docs/images/version.png" height="19" alt="版本 v0.5.13"></a>
  <img src="docs/images/platform.png" height="19" alt="Windows x64">
  <a href="LICENSE"><img src="docs/images/license.png" height="19" alt="原创代码 MPL-2.0"></a>
</p>

<p align="center">
  <strong>载流子 · 仪器与测量工作台</strong><br>
  <a href="README_EN.md">English</a> ·
  <a href="docs/quickstart.md">快速入门</a> ·
  <a href="docs/RELEASE-0.5.13.md">发布</a> ·
  <a href="sdk/README.md">插件开发</a> ·
  <a href="http://zeloc-studio.com">官网</a>
</p>

**Zeloc I&M Studio 是一款跨品牌的仪器控制与自动化测试软件。** 在同一页查看多台仪器的读数和波形，用拖拽节点的方式搭建实验，也可以让本机 AI 助手操作工作台。没有仪器时，打开模拟环境就能试跑。

![模拟工作台上方显示万用表读数、电源电压和信号源频率，下方叠加四路示波器波形](docs/images/workbench.png)

*模拟工作台 · 同时观察万用表、电源、信号源和示波器。拖动控件调整布局，点「开始记录」保存一段测量数据。*

## 先跑一条 IV 曲线

**Windows 用户**在本仓库的 [**Releases → v0.5.13**](https://github.com/Zeloc-Studio/Zeloc-IM-Studio/releases/tag/v0.5.13) 下载 [`Zeloc-IM-Studio_0.5.13_x64-setup.exe`](https://github.com/Zeloc-Studio/Zeloc-IM-Studio/releases/download/v0.5.13/Zeloc-IM-Studio_0.5.13_x64-setup.exe)。安装程序未签名，请用同版 [`SHA256SUMS.txt`](https://github.com/Zeloc-Studio/Zeloc-IM-Studio/releases/download/v0.5.13/SHA256SUMS.txt) 核对文件。模拟实验无需仪器、驱动或 AI 账号。

1. 打开客户端，确认左下角 **模拟环境** 已开启。进入「工作流」，选择 **IV 曲线（万用表 + 电源）**。
2. 点「运行工作流」，核对弹窗显示「模拟环境」，保留默认参数并点「确认运行」。
3. 打开「运行结果」。模拟电源从 0 V 扫到 5 V，万用表应记录 **21 个点**。模拟负载为 100 Ω，终点电流约 **50 mA**。可导出 CSV 或 HTML 报告。

想测频率响应？换成 **波特图（示波器 + 信号源）** 模板，在模拟环境中从 100 Hz 扫到 10 kHz。也可以在「设备 → 快照与录制」中录制支持的面板操作，生成可编辑的工作流草稿。

| IV 曲线工作流 | 示波器面板 |
| :---: | :---: |
| [![模拟 IV 流程，逐点配置电源、等待读数、结束后关闭输出并保存结果](docs/images/workflow.png)](docs/images/workflow.png) | [![模拟示波器的四通道波形、时基与游标工具](docs/images/scope.png)](docs/images/scope.png) |
| 用节点组织扫描、读数和收尾操作 | 对比多路波形，查看游标、频谱与历史帧 |

<details>
<summary><strong>从源码体验网页模拟版</strong></summary>

安装 Node.js 24，在包含 `package.json` 的仓库根目录打开 PowerShell。首次安装依赖需要联网。

```powershell
npm.cmd ci
npm.cmd run dev
```

打开 [本机预览](http://127.0.0.1:4173/)，按上面的步骤运行实验。按 `Ctrl+C` 停止服务。macOS 和 Linux 可将 `npm.cmd` 换成 `npm`。

网页预览与桌面端分别保存数据。实机通讯与桌面 AI 接入需要 Windows x64 客户端。详见[构建指南](docs/BUILD.md)。

</details>

## 接入你的仪器

同类仪器共用一套面板，底层适配器负责把操作转换为相应型号的指令并解析应答。模拟环境沿用这些面板，便于先熟悉操作，再连接实机。

| 仪器 | 模拟示例 | 可以尝试 |
| --- | --- | --- |
| 数字万用表 | DMM6500 | 观察趋势，捕捉超限前后的读数，分析 ppm / ppb 稳定性 |
| 可编程电源 | 2231A-30-3 | 编排多通道序列，观察负载变化，统计 Wh 和 Ah |
| 数字示波器 | SDS1204X HD | 叠加波形、回看历史帧、分析 FFT 多峰和瀑布图、解码 UART / I²C / SPI |
| 信号源 | SDG1062X Plus | 设置扫频，用公式或 CSV 生成自定义波形 |

**第一次连接**请在 Windows 客户端的「设置 → 驱动管理」检查所需驱动。按仪器手册确认接线、限值和输出状态。保持输出关闭，关闭模拟环境，在「管理 → 发现与驱动」核对目标地址。保存档案并完成连接诊断后，回到设备面板点「连接仪器」。

- **USB / LAN / RS-232 / GPIB** 的地址与参数见[实机接入步骤](docs/quickstart.md)。GPIB 使用系统 VISA。NI MAX、IVI 和 USBTMC 驱动可按需另装。
- **管理 → 仪器命令库** 可按型号查指令，也可用指令反查型号，对照参数和预期应答。v0.5.13 内置索引含 **2,806 个型号或别名、119 个系列**。部分条目仅供查询，面板能读写哪些参数取决于型号、固件、接口和驱动。

## 用 AI 操作工作台

以下步骤适用于 V0.5.13 及以上版本。V0.5.12 用户请参考[原版接入说明](https://github.com/Zeloc-Studio/Zeloc-IM-Studio/blob/v0.5.12/docs/quickstart.md)。

在 Windows 桌面端开启「模拟环境」，从左下角打开 **AI 接入**。软件会检测 Node.js 22 或更高版本。保留默认的「本机自动接入」，开启「允许 AI 访问」，点击「测试连接」进行只读自检。

按[快速入门](docs/quickstart.md)选择一种方式。支持本地 **MCP** 的客户端可直接复制对应配置，保存后让助手调用 `desktop_inspect` 验证。能运行命令的助手可通过 **CLI** 使用「复制连接命令」得到的 PowerShell 命令。[Skill](docs/desktop-skill/SKILL.md) 提供操作指引。首次连接后，试着让助手列出模拟设备。

> 先确认当前是模拟环境。如果是，列出设备型号、档案 ID 和连接状态，并告诉我哪两台可以用来做波特图。如果是实机环境就停止。不要修改配置、发送仪器命令或运行工作流。

**本机自动接入期间，同一 Windows 账户下的其他本机程序也能执行已开放的操作，包括改变实机输出。** 只在可信环境下授权。授权最长 24 小时，重新授权后可复用原 MCP 配置。关闭「界面响应 AI 操作」仅停止界面跟随，撤销授权请关闭「允许 AI 访问」。

## 扩展与贡献

- **开发插件** · 用 [SDK 示例](sdk/README.md)创建仪器定义、设备面板、工作台控件、工作流节点或分析算法。在「插件 → 插件管理」检查权限和差异后再安装。
- **适配新型号** · 界面和工作流位于 [src](src/)，桌面宿主位于 [src-tauri](src-tauri/)，仪器通讯位于 [engine](engine/)，AI 连接工具位于 [server](server/)。提交适配时请附手册依据和脱敏的应答样例。
- **反馈问题** · 打开右下角「日志 → 生成问题报告」，脱敏后按[贡献指南](CONTRIBUTING.md)提交。涉及凭据或安全问题，请参阅[私密报告说明](SECURITY.md)。

各版本已发布的功能见[版本记录](CHANGELOG.md)。

## 开发者与 AI 协作

[载流子工作室](http://zeloc-studio.com) 负责产品设计、仪器实测与版本发布。开发过程中使用了 Codex 和 DeepSeek 辅助编程。

<table>
  <tr>
    <td align="center" width="160">
      <a href="https://github.com/Zeloc-Studio"><img src="https://avatars.githubusercontent.com/u/131243743?s=128" width="64" height="64" alt="载流子 Zeloc"><br><strong>载流子 Zeloc</strong></a><br>
      <sub>项目维护者</sub>
    </td>
    <td align="center" width="160">
      <a href="https://github.com/codex"><img src="https://avatars.githubusercontent.com/u/267193182?s=128" width="64" height="64" alt="Codex"><br><strong>Codex</strong></a><br>
      <sub>AI 辅助开发</sub>
    </td>
    <td align="center" width="160">
      <a href="https://github.com/deepseek-ai"><img src="https://avatars.githubusercontent.com/u/148330874?s=128" width="64" height="64" alt="DeepSeek"><br><strong>DeepSeek</strong></a><br>
      <sub>AI 辅助开发</sub>
    </td>
  </tr>
</table>

## 许可与致谢

[载流子 Zeloc](http://zeloc-studio.com) 的项目原创代码采用 [MPL-2.0](LICENSE)。感谢 Tauri、React、React Flow、PyVISA、PyVISA-py 等开源项目及仪器资料贡献者。第三方组件、字体、资料和标识各自适用其授权条款。

[社区行为准则](CODE_OF_CONDUCT.md) · [第三方声明](THIRD_PARTY_NOTICES.txt) · [仪器资料与标识](docs/ASSETS.md) · [配套源码与替换外置库](lgpl-source/README.md) · [分发说明](docs/DISTRIBUTION.md)
