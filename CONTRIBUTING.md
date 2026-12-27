# 参与 Zeloc I&M Studio 开发

[社区行为准则](CODE_OF_CONDUCT.md) · [快速入门](docs/quickstart.md) · [构建环境](docs/BUILD.md) · [English quick start](docs/quickstart-en.md)

## 报告问题

先检查是否有相同反馈。在项目使用的问题追踪渠道提交最小复现步骤，中文或英文均可。涉及授权或敏感信息时请按[私密报告说明](SECURITY.md)处理。

```text
版本与平台（设置 → 关于、系统版本、显示缩放）
环境（模拟或实机，网页或桌面）
设备与驱动（品牌、型号、固件、接口、后端及驱动版本）
最小复现步骤
预期结果和实际结果
出现时间和频率
脱敏日志、截图或模拟样例
```

右下角「日志」可按设备、时间和日志类别过滤，再用「生成问题报告 → 导出问题报告」。先预览并删除连接串、真实序列号、内部地址、个人路径和未获准共享的数据。报告由用户自行提交。

## 增加型号适配

1. 先确认现象属于驱动枚举、连接诊断、命令解析、面板显示还是工作流执行。注明会影响哪个仪器类别，列出按手册确认的通道、单位、量程和固件条件。
2. 查询 `src/adapterRegistry.ts`、`src/adapters/` 和同类适配。尽可能复用已有驱动和会话，不在界面按单个型号固定地址或通道。插件示例见 [SDK](sdk/README.md)。
3. 给出可公开的手册来源、版本、页码和自行编写的最小应答样例。补充合法应答、异常输入、单位换算和错误型号测试。通用功能至少覆盖两个不同档案。
4. 区分离线测试、模拟执行和真实仪器验收。未实测时直接注明，无需为提交改动专门操作实机。真实仪器测试需要记录测试条件、实际变更和结束状态，默认测试不得访问设备。

## 提交变更

在独立分支上只提交与目标有关的改动。界面文案同时维护简体中文和英文。避免引入仅在某台电脑上存在的文件、绝对路径、私人缓存、安装程序或整份厂商手册。涉及第三方内容请附来源和许可，参阅[分发说明](docs/DISTRIBUTION.md)。

在仓库根目录运行相关检查。前端使用安装依赖后的环境，Python 与 Rust 测试需按构建指南准备相应依赖。

```powershell
npm.cmd test
npm.cmd run build
py -3 -m unittest discover -s engine
cargo test --manifest-path src-tauri/Cargo.toml
```

在合并请求中写明问题、改动范围、验证命令、结果和仍待验证的环境。界面改动建议附中文和英文截图，新动作需注明是否影响实机、状态回读和异常收尾。

## Contributing in English

English reports and pull requests are welcome. See the [community guidelines](CODE_OF_CONDUCT.md#english). Include the version, OS, simulation or hardware mode, model, firmware, interface, driver, minimal steps, expected result and observed result. Use **Log → Prepare problem report → Export problem report** and redact identifiers and sensitive data. See [private reporting](SECURITY.md) for sensitive issues.

Use a focused branch, update both UI languages, and report which checks above you ran. Keep automated tests offline. For device support, include a manual reference, original sample responses and parser tests. Distinguish simulation from verification on hardware. Document provenance and terms for third-party changes.
