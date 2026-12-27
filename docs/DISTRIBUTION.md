# V0.5.12 分发核对

原创代码继续采用 [MPL-2.0](../LICENSE)。项目维护者选择保留命令资料和厂商图片，移除手册与离线 IVI 资料。当前 Git 和源码压缩包本身就包含命令和图片。请不要直接上传本机工作目录、缓存、安装日志和私人配置。

## 交付边界

- GPIB 交由 Windows 系统 VISA 和用户安装的控制器驱动处理。旧档案中的 PyVISA-py GPIB 请求也按系统 VISA 处理。Python 引擎不再打包 gpib-ctypes 或 pyvisa_py.gpib。此前 gpib-ctypes 的 GPLv2 与 Apache-2.0 包在同一引擎中的组合风险已经针对这条依赖解决。PyInstaller 自身的许可证例外与所用库的许可证分别适用。
- 引擎在运行时加载独立目录 engine-libs 下的 zeroconf 源文件及 libusb 动态库。允许用户修改这些库，替换为兼容实现，并允许为调试这些修改所需的逆向工程。启动不要求修改版与原始文件摘要一致。请保留原许可、署名、源码和构建说明。详见[配套源码和替换步骤](../lgpl-source/README.md)及 [LGPL 2.1 第 6 节](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.en.html)。安装后相同说明位于 licenses/lgpl-source/README.md。
- 默认安装包不分发手册索引、PDF、IVI 组件和 USBTMC 助手。用户在设置的驱动管理里查看检测结果和官网下载方式。保留 WebView2 原版运行时。详见[原厂软件核查](DRIVER-LICENSES.md)。开发用 --with-ivi 构建不在本次分发范围内。
- 对外发布时，随同每个二进制版本提供可对应的源代码压缩包及其构建说明，向接收者说明获取方式，保留 MPL 文件通知。见 [MPL 第 3 节](https://www.mozilla.org/en-US/MPL/2.0/)。

## 仍需注意的来源和授权

维护者确认命令可用，按此选择收录。厂商发布命令语法不必然授权转载第三方的整套整理成果。对 TestController、DMM PC-TOOL、NSF、TestFlow 的整批标签、参数表和编排，以及 21 张品牌图的公开再分发范围，本次未独立取得覆盖文件的许可证明。建议维护者留存原厂公开依据、品牌指南或授权记录。具体见[资料审查](ASSETS.md)。本文件不代表厂商审核或法律意见。

保留适用的 MIT、BSD、Apache、OFL 等声明。主要上游项目的版权与许可集中在[第三方声明](../THIRD_PARTY_NOTICES.txt)。无需在每条仪器命令旁附加项目名。依赖版本与原文见 [inventory.json](../licenses/inventory.json) 和 [DEPENDENCIES.txt](../licenses/DEPENDENCIES.txt)。清单包含开发工具。发行包中缺少的许可原文已按版本补录，来源与摘要见同版源码内 licenses/supplement/sources.json。SEE UPSTREAM 用于未安装的可选平台包或开发工具，换平台构建时应重新核对。安装程序配套的同版源码 ZIP 中，licenses/mpl-source 目录包含六个 MPL Rust 依赖的源码。

## 致仪器厂商和上游维护者

载流子 Zeloc 感谢各厂商和开源社区为仪器互操作提供的资料。产品名称及商标归各自权利人所有，仅用于识别兼容设备，未表示获得厂商认证、赞助或背书。我们尊重各方权利。若发现署名、来源或授权问题，请通过项目 Issues 或[工作室官网](https://zeloc-studio.com)联系，注明涉及版本和文件。我们将尽快核查，必要时先行下架、修订或删除。请勿公开上传未授权手册、密钥或客户记录。

本项目以技术交流为目的。非商业用途、署名和事后删除承诺不能替代必要授权，也不额外限制 MPL 已授予的权利。
