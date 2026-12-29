# 仪器资料、图片与字体的来源和许可

Zeloc 原创文件采用仓库根目录的 [MPL-2.0](../LICENSE)。第三方项目保留原有许可、版权和署名。本文中的相对链接以同版本项目源码为准。

下表按源文件中的记录或分组计数，同一命令可能出现在多份资料中。命令收录数量不能用于推算已适配的仪器数量。具体设备能否执行某条命令，取决于型号、固件、接口和当前设置。

## 已核对出处的主要资料

| 内容与位置 | 来源和范围 | 随附声明 |
| --- | --- | --- |
| `src/catalog.licensed.json` 与 `catalogChains.json` 的 `mit` 段 | [Cyclotronic/TC-Drivers 固定版本](https://github.com/Cyclotronic/TC-Drivers/tree/e54f8759cd7f59bea2043bb18d370ab4d20833a5)。从 10 份驱动提取 680 项命令。部分命令与 TestController 有重合，按有独立出处的文件收录。 | [MIT，保留 Cyclotron 和 KungFuJosh 署名](../licenses/assets/TC-Drivers-LICENSE.txt) |
| `src/benchmesh.commands.json`、`benchmesh.channels.json`、`benchmesh.connections.json` | [BenchMesh 的设备定义](https://github.com/BenchMesh/benchmesh/tree/8261cb84f96b29165c24b21abdc5e6b30c24a427/devices)。从 YAML 展开、限制通道并提取 333 个分类条目、16,111 项参考命令。 | [BenchMesh Team 的 MIT 声明](../licenses/assets/BenchMesh-LICENSE.txt) |
| `src/benchmesh.models.json` | [BenchMesh 仪器目录](https://benchmesh.online/instruments)的 329 个索引项。仅有品牌、型号、类别、详情链接，另有源码定义可交叉核对。没有打包网页、截图或说明正文。 | 网站内容的许可需单独核对，不能将仓库 MIT 声明延伸至整个网站。 |
| [scopehal 型号表](scopehal-models-0.3.json) | 43 个具体型号、69 个系列。逐项记录固定提交、上游文件和行号，附本地说明。 | [scopehal-docs](scopehal-docs-LICENSE.txt) 和 [scopehal-apps](scopehal-apps-LICENSE.txt) 各自的 BSD-3-Clause 声明 |
| `src/reviewed.generated.json` 的 `Python` 分组 | 五个 Python 包的型号与查询指令。提取、过滤、去重后生成本地短标签和分组，未包含驱动原程序。26 个分组共 7,292 行，部分为系列型号。 | 详见下面的 Python 来源表。 |
| `src/vendorSdk.generated.json` | 44 个 SDK 的名称、版本、依赖、适用范围和文档链接等资料。描述的是资料索引，使用厂商完整 SDK 另查对应条款。 | 除下述 RsInstrument 模块外，该资料索引未将这批 SDK 的 wheel、示例或代码库作为附件。 |
| `engine/rs_scpi/` | RsInstrument 的 Conversions、Properties、ScpiEnums、Utilities 和 InstrumentErrors 模块。已逐字节匹配原 wheel 内五份源码及原许可，另有 Zeloc 编写的模块入口。 | [上游 MIT](../engine/rs_scpi/LICENSE) |

TC-Drivers、BenchMesh、scopehal-apps、scopehal-docs 的许可文本对应各自固定的上游提交。BenchMesh 源码中的 YAML 比仪器目录多列出四个型号。SDK 中的调用例程与原始驱动包不随索引分发。

## Python 来源和可复查证据

下列六个 wheel 的 SHA-256 与 PyPI 对应版本元数据中的摘要一致。项目链接指向版本元数据，文件名由小写包名、连字符、版本号和 `-py3-none-any.whl` 组成。

| 项目版本 | 索引或复制范围 | SHA-256 |
| --- | --- | --- |
| [RsInstrument 1.132.0](https://pypi.org/pypi/rsinstrument/1.132.0/json) | 5 个模块及许可原文 | `d3c4e0b25a0d31ce5c2ccb21b3d9bc347ee031eae91b46de3d7fb565739a1fc2` |
| [tm_devices 3.8.0](https://pypi.org/pypi/tm_devices/3.8.0/json) | 7,014 项查询 | `ce4eac1d449429e326807cab81417399073ce11673d09f007b5569c07a30ab38` |
| [rsmxo 2.11.0](https://pypi.org/pypi/rsmxo/2.11.0/json) | 107 项查询 | `4e35686c0356385f0bd339290ba428f054846dd1fcd28034b7b6674c5c86d5af` |
| [rsrtx 5.60.1](https://pypi.org/pypi/rsrtx/5.60.1/json) | 3 项查询 | `23a0a1cd9a47e1b6ed066aa820c8d3efa772736573252a56784ce5d9b024879f` |
| [RsSmw 5.50.43](https://pypi.org/pypi/rssmw/5.50.43/json) | 106 项查询 | `059553c1241084ddfe466b1c2715b60a9906f1d274458f98f8b3420ded468fc4` |
| [RsSmbv 5.30.50](https://pypi.org/pypi/rssmbv/5.30.50/json) | 62 项查询 | `1772e6528c8a665671209ccd53ed1ed7af3cf962cb63824d0e49f4f297e98475` |

- [RsInstrument 许可副本](../licenses/assets/RsInstrument-1.132.0-LICENSE.txt)与其 wheel 的 LICENSE 一致。
- [tm_devices 许可](../licenses/assets/tm_devices-3.8.0-LICENSE.md)保留原发行包中的 Apache-2.0 全文及 Tektronix 2022 年版权信息。变更仅涉及整理命令索引，包括提取查询、生成标签、分组和去重。
- 其余四个 Rohde & Schwarz 包的 METADATA 均声明 MIT，各自包入口 `__init__.py` 均注明 2025 年版权归属和 MIT。所查 wheel 和对应源码归档中未找到独立 LICENSE。[R&S 查询资料声明](../licenses/assets/Rohde-Schwarz-Queries-MIT.txt)标明了补录过程，使用各自版权信息与同一厂商 RsInstrument 中的标准 MIT 正文。该补录不代表上游提供过同名文件或另行出具授权。
- 上述六个 wheel 中均未找到独立的 NOTICE 文件。更新依赖时需核对新版发行物及其声明。

## 图形、字体与其他附件

- `src/assets/zeloc-logo.png`、`src-tauri/icons/` 与安装器的 header.bmp、sidebar.bmp 属于 Zeloc 项目标识。两张安装器位图均为网格背景和项目图标。其他发行版本请明确标注发布主体。
- [Maple Mono NF CN v7.6](https://github.com/subframe7536/maple-font/blob/v7.6/OFL.txt) 随附 Bold 字重的 WOFF2，实测 SHA-256 为 `7b19494252f02e21bf289750ec834bc484aeb24ca4b905222c0de8f756b32718`。与[字体转换说明](0.5.5-字体.md)吻合，保留[上游 OFL 1.1](../src/licenses/Maple-Mono.txt)。上述摘要仅对应随附字体，第三方图标字形的来源未逐一核实。
- [Inter Variable](../src/licenses/Inter.txt) 与 [IBM Plex Mono](../src/licenses/IBM-Plex-Mono.txt) 均来自 Fontsource 5.3.0，所附许可与对应依赖中的 LICENSE 逐字节一致。微软雅黑仅调用系统字体，没有复制该字体文件。
- [HarmonicDemo.csv](HarmonicDemo.csv) 含 512 个归一化谐波样点。源码包不含仪器实物照片、原始手册 PDF、厂商驱动二进制文件或 SDK 安装包。源码内的 `src/iviStandards.json` 记录规范 URL、版本、哈希与页数等索引信息。安装构建可能另取外部资料，实际二进制包需另行核对。

## 再分发范围待确认的资料

以下资料包含在源码中，前端也会加载厂商图标及生成的命令表。尚未找到覆盖这些文件的统一再分发证明，单条命令的权利归属也未逐项确认。MPL-2.0 仅适用于项目有权以此许可发布的文件。

| 资料 | 范围与说明 |
| --- | --- |
| `src/catalog.generated.json` | TestController 261 份档案、12,032 项命令，DMM PC-TOOL 60 份档案、1,771 项命令。含原标签、连接参数及命令序列。`catalogChains.json` 中的 `reference` 段包含 96 个键。 |
| `src/reviewed.generated.json` 的 `NSF` 与 `TestFlow` | NSF 765 组、43,612 行，TestFlow 327 组、26,934 行。含语法、标签、参数等批量提取内容。统计依据为结构化数据。 |
| `src/assets/brands/` 的 21 张厂商 PNG 原图 | [原图 SHA-256](../licenses/brand-originals.json) 配合 [加载代码](../src/instrumentBrands.ts) 复查。其中部分图有来源链接，仍待核对图形使用条款。品牌名称用于识别设备，不代表厂商背书。 |

## 统计与复核

基础档案与命令参考合计 30,637 项，另有 NSF、TestFlow、Python 共 1,118 组、77,838 行。各表有重叠，不能相加作为独立命令总数。命令库支持按功能、类型检索及对照参数和应答，来源信息见资料文件、桌面查询接口和许可文档。

在仓库根目录执行以下命令，核对资料分组、品牌图摘要、命令检索和型号映射。

```powershell
py -3 scripts/check-source.py
node --test scripts/check-command-audit.mjs scripts/check-reviewed-417.mjs scripts/check-model-capabilities.mjs scripts/check-brands-505.mjs
```

自动化检查不验证实机行为或再分发授权。发布前需核对源码包、演示 HTML 和安装包中的实际资料及对应声明。对于授权范围未明的材料，可取得书面许可、改用文字标识、改由用户导入有权使用的资料，或根据许可明确的来源独立整理。变更分发范围时应同步更新清单、测试和声明。
