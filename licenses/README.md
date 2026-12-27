# 第三方许可资料

原创文件的许可见根目录 [LICENSE](../LICENSE)。第三方内容保留各自条款。下列清单记录了选定构建环境及来源，版本变化后请重新生成并复核。

- [主要项目声明](../THIRD_PARTY_NOTICES.txt) 随桌面安装包交付，在「设置 → 关于」查看。
- [依赖清单](inventory.json) 记录 npm 锁文件、Windows x64 Rust 依赖树及打包环境中的 Python 发行包。开发工具和运行时分别记录。完整引擎的归档模块按构建结果另行核验。
- [原始许可文本索引](DEPENDENCIES.txt) 对可定位的发行包许可和版权声明保留文本并按内容合并。缺件项用上游地址标明，不视为自动完成了分发审查。
- [仪器资料与字体](../docs/ASSETS.md) 与 [原厂组件](../docs/DRIVER-LICENSES.md) 分开审查。相关声明见 assets 子目录。
- [分发说明](../docs/DISTRIBUTION.md) 列出公开发行前仍需处理的事项。

- [外置 LGPL 组件](../lgpl-source/README.md) 包括源代码、来源清单、许可证、重建与替换说明。外置库在清单中标为 external。

## 桌面依赖源码

[mpl-source](mpl-source/) 保存 Windows x64 构建清单中六个使用 MPL-2.0 的 Rust 包。每个 .crate 是 crates.io 原始源码压缩档，格式为 tar.gz，可用 tar -xf 解压。文件名标明包名与版本。摘要由 scripts/check-source.py 对照 inventory.json 检查，原始下载摘要可查 src-tauri/Cargo.lock。更新依赖时同步更新源码与清单。

部分发行包未附带上游仓库的许可原文，补充文件及各版本来源和摘要见 [supplement/sources.json](supplement/sources.json)。
