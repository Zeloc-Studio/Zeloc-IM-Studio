# V0.5.11 仪器资料、图片与字体审查

## 范围与计划

从 V0.5.9 的归档源码（提交 `5b51787`）核对文件、构建输入和内置索引，再查上游许可及内容来源，最后逐项标记授权状态。原始项目、厂商程序和设备均未运行。以下数字来自归档基线，描述源文件中的行或分组，不能作为新版本实机适配数量。

本轮计划从本地留存的原始数据恢复 21 张品牌图和全部命令分组，移除手册索引、检索页与生成脚本。核对品牌图摘要、命令量和界面展示，保留关于页面、许可文件和内部来源记录，最后回归命令检索及模板填充。

Zeloc 原创文件采用仓库根目录的 [MPL-2.0](../LICENSE)。第三方项目保留原有许可、版权和署名。下表的分发范围仅指本次核对的版本与文件。来源一致与语法正确各自独立，也不能据此判断某台设备支持对应功能。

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

已将使用的 TC-Drivers、BenchMesh、scopehal-apps、scopehal-docs 许可与各自固定提交的上游文本比对。BenchMesh 目录与源码数量差异来自仅见于本地 YAML 的四个型号。SDK 中的调用例程与原始驱动包不随索引分发。

## Python 来源和可复查证据

已读取本机对应 wheel 的 METADATA、版权信息和许可文件，并将下列六个发行文件的 SHA-256 与 PyPI 同版本 JSON 中同名文件的摘要逐一比对，全部一致。链接指向该版本元数据，文件名均为包名小写、连字符、版本号和 `-py3-none-any.whl`。没有运行下载文件。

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
- 六个 wheel 均未找到独立 NOTICE。后续更新依赖时应检查新发行物及其声明，不能沿用这次的结论。

## 图形、字体与其他附件

- `src/assets/zeloc-logo.png`、`src-tauri/icons/` 与安装器的 header.bmp、sidebar.bmp 属于 Zeloc 项目标识。两张安装器位图已检查，均为网格背景和项目图标。建议在其他发行版本中明确标注发布主体，避免用户误认为工作室官方版本。
- [Maple Mono NF CN v7.6](https://github.com/subframe7536/maple-font/blob/v7.6/OFL.txt) 随附 Bold 字重的 WOFF2，实测 SHA-256 为 `7b19494252f02e21bf289750ec834bc484aeb24ca4b905222c0de8f756b32718`。与[原字体转换记录](0.5.5-字体.md)吻合，保留[上游 OFL 1.1](../src/licenses/Maple-Mono.txt)。本次核对的是该发布字体，没有独立复盘每个第三方图标字形的历史。
- [Inter Variable](../src/licenses/Inter.txt) 与 [IBM Plex Mono](../src/licenses/IBM-Plex-Mono.txt) 均来自 Fontsource 5.3.0，许可与本次安装依赖中的 LICENSE 逐字节一致。微软雅黑仅调用系统字体，没有复制该字体文件。
- [HarmonicDemo.csv](HarmonicDemo.csv) 含 512 个归一化谐波样点。未在归档源码发现仪器实物照片、原始手册 PDF、厂商驱动二进制文件、旧项目压缩包或 SDK 安装包。源码内的 `src/iviStandards.json` 记录规范 URL、版本、哈希与页数等索引信息。安装构建可能另取外部资料，实际二进制包需另行核对。

## 已恢复的资料与分发待核项

下表列出的资料已进入本地 Git 仓库。厂商图标及生成的命令表会随前端引入客户端。没有查到覆盖这些文件的统一再分发证明，也没有逐条判定命令的权利归属。仓库根目录的 MPL-2.0 仅适用于项目有权以此许可发布的文件。

| 本轮恢复内容 | 复查结果 |
| --- | --- |
| `src/catalog.generated.json` | TestController 261 份档案、12,032 项命令，DMM PC-TOOL 60 份档案、1,771 项命令。含原标签、连接参数及命令序列。`catalogChains.json` 中的 `reference` 段同步恢复 96 个键。 |
| `src/reviewed.generated.json` 的 `NSF` 与 `TestFlow` | NSF 765 组、43,612 行，TestFlow 327 组、26,934 行。含语法、标签、参数等批量提取内容。审查使用已有结构化结果，未访问受保护容器。 |
| `src/assets/brands/` 的 21 张厂商 PNG 原图 | [原图 SHA-256](../licenses/brand-originals.json) 配合 [加载代码](../src/instrumentBrands.ts) 复查。其中部分图有来源链接，仍待核对图形使用条款。品牌名称用于识别设备，不代表厂商背书。 |

## 修订结果

- 将 21 张原图以及三份命令 JSON 与本地留存文件逐字节核对。基础档案与命令参考合计 30,637 项，另有 NSF、TestFlow、Python 共 1,118 组、77,838 行。各表有重叠，未将其相加作为独立命令总数。
- 已从源码和界面移除旧手册索引、检索组件及配套脚本。仪器命令库保留命令检索和厂商 Python 库，本地命令资料可在检索页展开导入。内置命令按当前型号下的资料编号对照参数和应答。原始出处仍保留在资料文件、桌面查询接口和许可文档中。
- 运行 `node --test scripts/check-command-audit.mjs scripts/check-reviewed-417.mjs scripts/check-model-capabilities.mjs scripts/check-brands-505.mjs`，16 项测试通过。未连接实机。

## 发布前检查

1. 授权未明的材料可申请书面授权，也可在另建的公开副本中改用文字品牌标识，改为用户本地导入有权使用的资料，或依据获许可的材料独立整理。若决定排除这些文件，公开副本应从整理后的干净快照开始。仅删除工作区文件会保留以往提交中的资源。
2. 在选定的分发版本执行 `py -3 scripts/check-source.py`，核对资料分组与品牌图摘要。若分发范围调整，同步更新清单、测试及声明。此脚本只检查文件和数量。
3. 复查源码 ZIP、演示 HTML、可执行文件和安装包是否包含上表资料及相应声明。新增资料时记录来源、版本、发行条件、适用范围和核对日期，避免将个人目录、用户图片、设备记录或私有资料作为公开示例。
