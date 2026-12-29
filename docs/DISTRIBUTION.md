# 源码与 Windows 客户端分发说明

Zeloc 原创代码采用 [MPL-2.0](../LICENSE)。源代码仓库、配套源码包和客户端包含仪器命令资料与厂商图片。第三方文件按各自许可和使用条件分发。本文中的相对链接以同版本项目源码为准。

## 默认发行内容

- GPIB 交由 Windows 系统 VISA 和用户安装的控制器驱动处理。旧档案中的 PyVISA-py GPIB 请求也按系统 VISA 处理。Python 引擎不包含 `gpib-ctypes` 或 `pyvisa_py.gpib`，以避免在同一引擎中组合该 GPLv2 依赖与 Apache-2.0 组件。PyInstaller 自身的许可证例外与所用库的许可证分别适用。
- 引擎在运行时加载独立目录 `engine-libs` 下的 zeroconf 源文件及 libusb 动态库。允许用户修改这些库，替换为兼容实现，并允许为调试这些修改所需的逆向工程。启动不要求修改版与原始文件摘要一致。请保留原许可、署名、源码和构建说明。详见[配套源码和替换步骤](../lgpl-source/README.md)及 [LGPL 2.1 第 6 节](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.en.html)。安装后相同说明位于 `licenses/lgpl-source/README.md`。
- 默认安装包不分发手册索引、PDF、IVI 组件和 USBTMC 助手。可在「设置 → 驱动管理」查看检测结果和官方下载入口。安装包附带原版 WebView2 运行时。详见[原厂软件核查](DRIVER-LICENSES.md)。`--with-ivi` 构建不属于默认发行范围。
- 对外发布时，随同每个二进制版本提供可对应的源代码压缩包及其构建说明，向接收者说明获取方式，保留 MPL 文件通知。见 [MPL 第 3 节](https://www.mozilla.org/en-US/MPL/2.0/)。

## 来源与授权范围

仪器厂商公开命令语法与第三方对命令的整理、编排涉及不同的授权范围。TestController、DMM PC-TOOL、NSF、TestFlow 的整批标签、参数表和编排，以及 21 张品牌图，尚缺覆盖全部文件的公开再分发许可证明。分发时请核对并留存适用的厂商说明、品牌指南或授权记录。详见[资料来源与许可](ASSETS.md)。本文不代表厂商审核或法律意见。

- 项目保留适用的 MIT、BSD、Apache、OFL 等许可和署名。主要上游项目的声明见[第三方声明](../THIRD_PARTY_NOTICES.txt)。
- [依赖清单](../licenses/inventory.json)和[许可原文](../licenses/DEPENDENCIES.txt)包含构建工具。按版本补录的许可及其摘要见[补充来源](../licenses/supplement/sources.json)。标注 `SEE UPSTREAM` 的条目涉及未安装的可选平台包或开发工具，跨平台构建时需重新核对。
- 同版源码包的 [licenses/mpl-source](../licenses/mpl-source) 目录包含六个 MPL Rust 依赖的源码。

## 致仪器厂商和上游维护者

载流子 Zeloc 感谢各厂商和开源社区为仪器互操作提供的资料。产品名称及商标归各自权利人所有，仅用于识别兼容设备，未表示获得厂商认证、赞助或背书。我们尊重各方权利。若发现署名、来源或授权问题，请通过项目 Issues 或[工作室官网](http://zeloc-studio.com)联系，注明涉及版本和文件。我们将尽快核查，必要时先行下架、修订或删除。请勿公开上传未授权手册、密钥或客户记录。

本项目以技术交流为目的。非商业用途、署名和事后删除承诺不能替代必要授权，也不额外限制 MPL 已授予的权利。
