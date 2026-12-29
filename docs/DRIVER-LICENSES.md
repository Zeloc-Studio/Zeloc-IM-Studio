# Windows 原厂组件与许可

仓库提供构建脚本、组件清单、校验摘要和下载逻辑。原厂共享组件、USB 驱动、规范正文与 WebView2 运行时适用各自的许可条款。本文中的相对链接以同版本项目源码为准。

## 默认安装包

- 默认构建和 `--without-ivi` 均排除 IVI 规范 PDF、共享组件安装文件、USBTMC 助手及其驱动。用户可在「设置 → 驱动管理」查看检测结果、错误代码、规范索引及官方下载链接。
- 安装包包含微软原版 WebView2 离线安装程序。`--cached-webview` 可复用缓存的安装程序。构建脚本拒绝使用 `--wrap-only` 重新封装旧包。
- `--with-ivi` 仅用于自行核对授权后的本地构建。公开版的检查脚本会检查安装器资源和安装内容，并拒绝包含上述离线 IVI 资源的构建。
- 升级可能替换旧安装目录内的助手及安装文件。旧版助手通过 Windows 的 `SetupCopyOEMInfW` 登记驱动，应用安装逻辑不删除已登记的系统驱动。升级后可在驱动管理中检查 USB 驱动和 VISA 状态。

## 组件及分发条件

下表涵盖默认安装包使用的运行时和旧版完整离线包中的可选资源。旧版文件的摘要来自 V0.5.9 Windows x64 安装包，仅用于识别对应版本。

| 项目 | 授权依据 | 分发注意事项 |
| --- | --- | --- |
| IVI 三个共享组件 | 基金会对软件提供有条件的分发许可 | 核对接收者同意机制、原件、版权和版本，不单独收取组件许可费 |
| USBTMC / USB488 | 标准驱动来自使用 IVI 许可的独立 NI 软件包 | 限定到已识别的驱动文件和配套许可，不扩大到其他 NI 组件 |
| 46 份离线资料 | SCPI-99 文内有整份复制许可。另 45 份的批量再分发依据尚未确认 | 公开制品可只保留索引与原厂链接，或取得适用授权后再随包提供 |
| WebView2 Evergreen x64 | 微软官方文档列出离线安装程序内嵌方案 | 采用原版安装程序并复核下载时许可及告知条件，或让用户通过微软获取 |

### IVI 共享组件

[基金会许可说明](https://github.com/IviFoundation/ivifoundation.github.io/blob/db395f90ea2f39c4179ed05b3346a6c4ee9f2c49/site/Shared-Components/IviEula.md)将共享软件指向[许可原件](https://github.com/IviFoundation/ivifoundation.github.io/blob/db395f90ea2f39c4179ed05b3346a6c4ee9f2c49/site/assets/docs/EULA.rtf)。旧版完整包中的 IVI Shared Components 3.0.3、IVI.NET Shared Components 3.1.1、IVI Driver Core Shared Component 1.1.0 和配套 EULA.rtf 的记录见[版本与 SHA-256](../src-tauri/ivi-components.json)。

- 许可含有条件的复制和分发授权。保留权利人版权通知，确保每位接收者接受配套协议。非会员授权范围限目标代码和使用目标代码所需的头文件。不能就该知识产权单独收取再许可费用。另有修改标注、免责声明、商标和进出口等条件。尽量使用未经改动的原厂文件。
- 旧完整包的外层许可窗口读取的是 **USBTMC 的 RTF**。共享组件随附的 RTF 和它并非同一文件。若同时分发，要核对两份许可的覆盖范围和取得同意的时机。仅在用户选择安装某个组件时弹窗，无法证明所有已经获取离线副本的人均同意了对应条款。
- [基金会的共享组件说明](https://github.com/IviFoundation/ivifoundation.github.io/blob/db395f90ea2f39c4179ed05b3346a6c4ee9f2c49/site/Shared-Components/default.md)另列由 VISA 厂商交付的组件。这里的授权核对仅适用于列出的文件。

### USBTMC

NI Package Manager 的 `ni-visa-shared-components 8.0.2.49155-0+f3` 软件包在控制元数据中标注 `Eula` 为 `eula-ivi`。其 visasc64.cab 中的 ausbtmc.inf、ausbtmc.cat 和 amd64/ausbtmc.sys 构成所用 x64 驱动，INF 中标明 IVI Foundation, Inc. 2010，驱动版本为 16.3.17614.0。[来源及各文件摘要](../scripts/prepare-usbtmc.py)固定了原包、驱动、配套的 IVI 许可包和许可文件。该 RTF 的 SHA-256 为 23c3d86b4339cb467a7b6634eefa4d190d0458774e04471b0424d0e73bc86de8。

配套许可同样有分发及接收者同意等条件。原有助手保留微软签名的驱动文件和 IVI 许可，另设安装前同意框。若拟单独再打包这些组件，应核对上游渠道对提取、再包装及分发的约定，保留整个签名文件集与对应许可。此项不能作为分发完整 NI-VISA、USB Passport、NI 软件包管理器或仪器专用驱动的授权证明。也可以提供 [NI-VISA 官方获取入口](https://www.ni.com/en/support/downloads/drivers/download.ni-visa.html)。

### 规范与文档

旧版完整包中的 46 份 PDF 对应[IVI 资料索引](../src/iviStandards.json)中的文件摘要。规范原文见[基金会规范下载页](https://github.com/IviFoundation/ivifoundation.github.io/blob/db395f90ea2f39c4179ed05b3346a6c4ee9f2c49/site/specifications/default.md)。

- [SCPI-99 原文](https://github.com/IviFoundation/ivifoundation.github.io/blob/db395f90ea2f39c4179ed05b3346a6c4ee9f2c49/site/downloads/SCPI/scpi-99.pdf)中的授权允许整份复制，需在每份中保留醒目的通知、意图说明及复制授权。摘录另有用途条件。
- 其他 45 份中有保留所有权利的声明，例如 IVI-4.12、IVI-4.8、IVI-6.1 和 IVI-6.3。未找到一份明确覆盖所有这些 PDF 的批量再分发授权。文本检索无法证明授权不存在。不要将软件 EULA、官网可供下载或文件校验通过当作所有文档的再分发依据。

### WebView2

[微软运行时部署指南](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)列出了内嵌 Evergreen Standalone Installer 的离线部署流程。旧版完整包中 `MicrosoftEdgeWebView2RuntimeInstallerX64.exe` 的 Authenticode 签名在检查时有效，签名者为 Microsoft Corporation，SHA-256 为 3676000d661ef2532b384d985c4e508862f3f7c0426a9e7c66895c28d9f0c8ac。这个摘要仅识别已核验文件，新下载版本通常会变化。

[微软官方下载页](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)的运行时许可应随实际获取版本归档。旧版离线安装程序缺少下载时接受许可的完整凭据。SDK 的源代码许可不能替代运行时许可。可选择用户自行获取，或在核对原厂条款后携带原始运行时安装程序。后一种方式应核实数字签名，先检查系统是否已有运行时，并保留适用的条款及用户告知。

## 发布前复核

1. 对最终源码归档与二进制包分别列出文件。检查安装器的嵌入资源、NSIS 临时目录和安装后的文件，检查旧产物复用可能带入的外部程序。
2. 核对实际保留的第三方文件版本、许可证原件、署名、接收者同意路径以及下载渠道。不附带驱动时确认设置页仍提供适用的原厂获取方式。
3. 重新验证 Windows 安装和升级。不要把旧版摘要、未安装的测试或源码审查结果当作新版安装包已验证的证据。
