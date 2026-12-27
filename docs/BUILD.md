# 构建与复核

首次使用先读[模拟入门](quickstart.md)。这里的命令从仓库根目录在 PowerShell 中运行。本版含完整命令与原厂标识，默认排除手册和离线驱动。见[分发核对](DISTRIBUTION.md)。

## 前端和测试

本次验证使用 Windows x64、Node.js 24、Python 3.14。安装 Git，确保 py 启动器可用。开发机首次安装依赖需要联网。无需连接实机。

```powershell
npm.cmd ci
py -3 scripts/check-source.py
npm.cmd test
npm.cmd run build
```

前端生成 dist/index.html。启动交互式预览请用 npm.cmd run dev。检查脚本校验了特定资料的范围与摘要，不能自动判定新增资料的版权。

## Windows x64 桌面

需要 Rust 稳定版 MSVC 工具链、Visual Studio C++ 桌面生成工具、Windows SDK、WebView2、.NET Framework 编译器和系统 curl。打包脚本将创建独立的 .venv-packaging 环境。首次构建需下载 Python 和 Rust 依赖。

```powershell
rustup target add x86_64-pc-windows-msvc
npm.cmd run build:engine
py -3 lgpl-source/verify.py --check-libs src-tauri/binaries/engine-libs
& src-tauri/binaries/labdeck-engine-x86_64-pc-windows-msvc.exe --library-info
.venv-packaging/Scripts/python.exe -m unittest discover -s engine
cargo test --release --locked --target x86_64-pc-windows-msvc --manifest-path src-tauri/Cargo.toml
npm.cmd run tauri -- dev
```

开发窗口关闭后再打包。依赖更新时，在本机构建引擎和下载 Cargo 依赖后重建清单。清单反映生成时环境，间接依赖随构建环境可能改变，复核差异后再提交。

```powershell
.venv-packaging/Scripts/python.exe -X utf8 scripts/build-notices.py
.venv-packaging/Scripts/python.exe -X utf8 scripts/inventory.py
```

## 本地生成测试安装包

```powershell
npm.cmd run package:windows -- --without-ivi
```

默认构建和 --without-ivi 等效。无内置 GPIB Python 后端，GPIB 需要系统 VISA。外置库及其源码随客户端分发，替换方法见 [lgpl-source](../lgpl-source/README.md)。测试安装包未签名。已缓存指定版本 WebView2 时可以使用 --cached-webview。构建会拒绝覆盖同名安装程序。

解出对应 NSIS 内容后，用解包目录替换下列命令中的路径。安装程序仍需位于项目根目录。

    powershell.exe -NoProfile -STA -File scripts/check-windows-release.ps1 -PayloadRoot .labdeck-ai/payload
    .venv-packaging/Scripts/python.exe scripts/check-engine-libs.py .labdeck-ai/payload/labdeck-engine.exe

### 验证库替换

在 [LGPL 源码目录](../lgpl-source/README.md) 按说明解包重建。Visual Studio 2026 配合 MSVC 14.50 时，使用 /p:PlatformToolset=v145。本次使用该工具链重新编译了 libusb。给检查脚本添加 --replacement 参数和重建 DLL 的完整路径，脚本会在临时副本里测试 DLL 替换、zeroconf 修改、缺失文件和虚拟仪器回读。用户替换后的文件无需与原版哈希相同。

## 源码归档

从干净的 Git 提交运行 `py -3 scripts/package-source.py`。归档位于 release 目录，ZIP 注释记录提交号。请检查摘要、提交历史和实际分发文件。打包脚本不上传内容，不负责代码签名。
