# Zeloc I&M Studio V0.5.13

## Windows 桌面 AI 接入

新增 Node.js 环境检测、本机连接自检及分客户端配置。自动接入模式下，MCP 工具可在重新授权后继续使用，连接配置不需要保存临时连接串。支持中文、空格和 & 所在的安装路径。

## 下载

- Windows x64 用户请下载 [Zeloc-IM-Studio_0.5.13_x64-setup.exe](https://github.com/Zeloc-Studio/Zeloc-IM-Studio/releases/download/v0.5.13/Zeloc-IM-Studio_0.5.13_x64-setup.exe)。安装程序未签名，请使用同版 [SHA256SUMS.txt](https://github.com/Zeloc-Studio/Zeloc-IM-Studio/releases/download/v0.5.13/SHA256SUMS.txt) 核对文件。
- 开发者可下载[配套源码包](https://github.com/Zeloc-Studio/Zeloc-IM-Studio/releases/download/v0.5.13/Zeloc-IM-Studio_0.5.13_source.zip)，其中包含构建说明、许可文件和可替换库的源码。

## 从 V0.5.12 升级

1. 安装 Windows x64 客户端和 [Node.js 22 或更高版本](https://nodejs.org/en/download)。保持「模拟环境」开启。
2. 进入左下角「AI 接入」，检查 Node.js 版本和接入脚本。使用可信的 Windows 账户，保留「本机自动接入」，打开「允许 AI 访问」，点击「测试连接」。
3. 在「MCP · 工具接入」选择对应客户端，复制配置，替换原来的 Zeloc 条目。删除旧条目内的 `ZELOC_DESKTOP`，保留其他工具。保存并重新加载 MCP。使用 CLI 时可直接在 PowerShell 执行「复制连接命令」得到的内容。
4. 让助手调用 `desktop_inspect`，只读查询环境和设备。应看到 `simulation: true` 和当前设备列表。未经核对请勿启动实机工作流。

**授权期间，同一 Windows 账户下的其他本机程序也可以调用自动接入通道，包括修改配置和控制输出。** 若只希望允许持有临时连接串的程序接入，请在授权前关闭「本机自动接入」。授权最长 24 小时。关闭访问、退出应用或切换环境后需重新授权。已发出的仪器命令不能撤回，结果不明时先核对设备状态。

客户端需要能在上位机所在的 Windows 账户下运行本地工具。更换账户、移动安装目录或改变 Node.js 路径后，请重新复制配置。详见[接入指南及排查方法](https://github.com/Zeloc-Studio/Zeloc-IM-Studio/blob/v0.5.13/docs/0.4.11-桌面通道.md)。
