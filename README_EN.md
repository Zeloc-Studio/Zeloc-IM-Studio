# Zeloc I&M Studio

[简体中文](README.md) · **V0.5.12** · [Zeloc Studio](https://zeloc-studio.com)

Watch several instruments on one workbench. Build visual workflows for sweeps, measurements and reports. An optional local AI connection lets your assistant inspect devices, edit workflows and use supported instrument operations.

## Windows x64 installation

Download Zeloc-IM-Studio_0.5.12_x64-setup.exe from release v0.5.12. This installer is unsigned. Compare its SHA-256 digest with SHA256SUMS.txt. Simulation requires no instrument drivers. Install the appropriate drivers separately for hardware and check them in Settings → Driver management.

## Try a simulated experiment

No hardware, drivers or AI account required. With Node.js 24 installed, open PowerShell in the repository root containing `package.json`.

```powershell
npm.cmd ci
npm.cmd run dev
```

The initial dependency install needs internet access. Open the [local preview](http://127.0.0.1:4173/). To switch to English, open **设置 → 常规设置 → 界面语言** and select **English**.

Check that **Simulation** is on at the bottom left. Under **Workflows**, select **I–V curve (DMM + supply)**. Choose **Run workflow → Confirm run**. Open **Run results** and check for 21 simulated points. Press `Ctrl+C` to stop the development server.

Already using the desktop client? Start directly in **Simulation**. Hardware communications and desktop AI require the Windows x64 client. The browser preview and desktop client have separate local storage.

**[Quick start](docs/quickstart-en.md)** · [Build instructions](docs/BUILD.md) · [Changes](CHANGELOG.md)

## Where to start

| Task | Entry point |
| --- | --- |
| Measure with a DMM, sequence a supply, inspect a scope trace or sweep a generator | Devices → select a profile |
| Identify a physical instrument or change its address | Manage → Discovery & drivers |
| Build a dashboard and record readings | Workbench → Select devices → Add widget |
| Run an I–V curve, Bode plot or custom test | Workflows → New workflow |
| Ask an assistant to inspect devices or build an experiment | Desktop → AI access · [Tool instructions](docs/desktop-skill/SKILL.md) |
| Test formulas and build declarative extensions | Plugins · [SDK](sdk/README.md) |

Some catalog entries provide reference material only. Available controls depend on model, firmware, interface and driver. Check the instrument's identity and address before use. Simulation cannot validate wiring or output limits.

**Authorized AI tools can change hardware outputs directly.** Only grant access to trusted local tools. Keep the temporary connection string private. Turning off **Follow AI actions in the interface** only stops page navigation. Turn off **Allow AI access** to revoke access.

## Development and feedback

- `src/` contains the UI, analysis, device mappings and workflows. `src-tauri/` hosts the desktop app. `engine/` handles instrument communications.
- `server/` contains AI connectors. `sdk/` includes extension examples. `scripts/` contains builds and tests.
- [Report a problem or contribute](CONTRIBUTING.md) · [Private reports and authorization](SECURITY.md)

## License

Original project code uses the [Mozilla Public License 2.0](LICENSE). Third-party code, data, fonts, marks and runtime components retain their own terms. Review [distribution notes](docs/DISTRIBUTION.md) and [third-party notices](THIRD_PARTY_NOTICES.txt) before distributing source or binaries.

GPIB uses system VISA. The default package includes the complete command collection and brand images, with no offline manuals or IVI installers. See [replaceable libraries](lgpl-source/README.md) and [distribution review](docs/DISTRIBUTION.md).
