# 可替换的 LGPL 依赖

## 核对计划

1. 确认 Windows x64 打包环境实际使用的库、版本及文件摘要。
2. 从 PyPI 官方发布记录核对源码归档与 wheel 的 SHA-256，再比对 wheel 和安装文件。
3. 检查源码内的上游许可、构建脚本及实际 libusb 版本。归档保留原样，补充可离线执行的完整性检查及重建说明。

## 来源和证据

- [zeroconf 0.154.1](https://pypi.org/project/zeroconf/0.154.1/) 采用 LGPL-2.1-or-later。保留 PyPI 原始源码归档。纯 Python 部署取 src/zeroconf，不依赖 Cython 扩展。版权说明和协议全文见 [zeroconf-COPYING.txt](zeroconf-COPYING.txt)。
- [libusb-package 1.0.30.1](https://pypi.org/project/libusb-package/1.0.30.1/) 的包装代码采用 Apache-2.0，见 [libusb-package-LICENSE.txt](libusb-package-LICENSE.txt)。此版本的 PyPI 仅提供 wheel。Windows x64 wheel 的 _version.py 记录了 g09711f405，已取得[对应提交](https://github.com/pyocd/libusb-package/tree/09711f4056efd55f5591ecfad1826c83b411c7c2)的原始源码及构建脚本。
- 上述提交的 [Git 树](https://api.github.com/repos/pyocd/libusb-package/git/trees/09711f4056efd55f5591ecfad1826c83b411c7c2?recursive=1)将 src/libusb 固定在 [87a55632db62c9bdc58cd31d3ccfa673f1bb017f](https://github.com/libusb/libusb/tree/87a55632db62c9bdc58cd31d3ccfa673f1bb017f)。这是 libusb 1.0.30 的源代码，采用 LGPL-2.1-or-later，见 [libusb-COPYING.txt](libusb-COPYING.txt)。子模块单独附在 libusb-1.0.30.tar.gz。两个 GitHub 归档只更改外部文件名，内部文件未重写。
- [sources.json](sources.json) 记录三个归档、两个官方 wheel 和 x64 DLL 的 SHA-256。核对使用了 PyPI 的[包装库元数据](https://pypi.org/pypi/libusb-package/1.0.30.1/json)及[发现库元数据](https://pypi.org/pypi/zeroconf/0.154.1/json)。GitHub 归档使用固定提交和本次下载摘要。若上游重新生成压缩包导致摘要变化，请人工核对提交、文件和差异后再更新，勿直接跳过校验。

## 离线核查与重建

请在本目录打开 PowerShell，使用 Python 3.11 及以上。以下命令会创建一个新临时目录，不改动当前安装。若只想核对源码，单独运行 `py -3 verify.py`。可选 `--download` 会联网核验源码与 Windows x64 wheel，只补充缺失的归档。脚本不执行下载的代码。

```powershell
$work = Join-Path $env:TEMP ("zeloc-source-" + [guid]::NewGuid().ToString("N"))
py -3 verify.py --prepare "$work"
```

- **zeroconf** 纯 Python 版无需编译。可在 `$work\zeroconf-src\src\zeroconf` 中编辑代码。需自行构建 wheel 时，源码中包含 pyproject.toml、build_ext.py 及构建依赖要求。可设置 `$env:SKIP_CYTHON = "1"` 后执行 `py -3 -m pip wheel --no-deps "$work\zeroconf-src" -w "$work\wheels"`。构建 wheel 需要可用的构建依赖，首次可能联网。
- **libusb** 准备 Visual Studio 2022 的 C++ 桌面工具、MSVC v143 和 Windows SDK。在已加载 x64 MSVC 环境的 PowerShell 中，沿用上一步的 $work，执行下列命令。该命令对应 pyOCD 的 setup.py 所用工程与平台配置，手动指定输出目录。原始包装项目位于 `$work\libusb-package`，已补入正确的 src/libusb 子模块。

```powershell
$project = Join-Path $work "libusb-package\src\libusb\msvc\libusb_dll.vcxproj"
msbuild "$project" /p:Configuration=Release /p:Platform=x64 /p:PlatformToolset=v143 "/p:OutDir=$work\dll/"
Get-Item "$work\dll\libusb-1.0.dll"
```

## 更换与还原

用户可以修改、自用、替换上述 LGPL 库，也可以为调试相关修改进行必要的逆向工程。请在关闭上位机与引擎并备份原文件后操作。替换库会在当前用户权限下运行，只使用可信来源。无需修改主程序或重新封装引擎。

1. 从安装目录 `licenses\lgpl-source` 出发，`py -3 verify.py --check-libs ..\..\engine-libs` 可核对出厂版本。这是可选的出厂一致性检查，自行修改后摘要不同属正常情况。
2. libusb 使用与原始版本 ABI 兼容的 Windows x64 DLL，放到安装目录 `engine-libs\libusb_package\libusb-1.0.dll`。保留旁边的 Python 包装模块。
3. zeroconf 使用与引擎及 ifaddr 兼容的完整纯 Python 包，放到 `engine-libs\zeroconf`。该目录下应直接包含 __init__.py 及其子目录。更换整目录，避免混入上次安装的缓存或旧的 .pyd。
4. 在安装根目录执行 `.\labdeck-engine.exe --library-info` 检查库的实际加载位置和版本。出现错误时，关闭程序并还原备份，重新检查。升级软件前请另存自定义版本。

## 核对结果

已比对 PyPI 原始文件摘要、两份 GitHub 源码提交及子模块关联。Windows x64 wheel 与本次打包环境中的 DLL 逐字节相符，其版本 1.0.30.12037 与源码 version.h 和 version_nano.h 一致。zeroconf 的 33 个 Python 文件在统一换行符后与源码和官方 CPython 3.14 x64 wheel 一致。已离线检查归档及许可文件，验证解出的源码树与原始库样本。未运行上游构建脚本，未宣称不同工具链重新编译后 DLL 逐字节一致。
