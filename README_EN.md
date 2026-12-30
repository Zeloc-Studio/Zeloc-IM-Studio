# ![Zeloc I&M Studio](docs/images/zeloc.png)

<p align="center">
  <a href="docs/RELEASE-0.5.12.md"><img src="docs/images/version.png" height="19" alt="Release v0.5.12"></a>
  <img src="docs/images/platform.png" height="19" alt="Windows x64">
  <a href="LICENSE"><img src="docs/images/license.png" height="19" alt="Original code under MPL-2.0"></a>
</p>

<p align="center">
  <strong>Instrument control and test automation</strong><br>
  <a href="README.md">简体中文</a> ·
  <a href="docs/quickstart-en.md">Quick&nbsp;start</a> ·
  <a href="docs/RELEASE-0.5.12.md">Release&nbsp;notes</a> ·
  <a href="sdk/README.md">Plugin&nbsp;SDK</a> ·
  <a href="http://zeloc-studio.com">Zeloc&nbsp;Studio</a>
</p>

**Zeloc I&M Studio brings instruments from different vendors onto one workbench.** Watch readings and traces side by side, connect nodes into a repeatable test, or give a local AI assistant access to the desktop app. Try a complete experiment in simulation without any hardware.

![Simulated workbench with a meter reading, supply voltage and generator frequency above four overlaid scope traces](docs/images/workbench-en.png)

*The simulated workbench shows a meter, supply, generator and scope together. Drag widgets to rearrange the layout and select **Start recording** to capture readings.*

## Run your first I–V sweep

On **Windows x64**, open [**Releases → v0.5.12**](https://github.com/Zeloc-Studio/Zeloc-IM-Studio/releases/tag/v0.5.12) in this repository and download [`Zeloc-IM-Studio_0.5.12_x64-setup.exe`](https://github.com/Zeloc-Studio/Zeloc-IM-Studio/releases/download/v0.5.12/Zeloc-IM-Studio_0.5.12_x64-setup.exe). The installer is unsigned. Compare its SHA-256 digest with [`SHA256SUMS.txt`](https://github.com/Zeloc-Studio/Zeloc-IM-Studio/releases/download/v0.5.12/SHA256SUMS.txt) from the same release. Simulation requires no instruments, drivers or AI account.

1. To switch languages, go to **设置 → 常规设置 → 界面语言 → English**. Check that **Simulation** is on at the bottom left. Open **Workflows** and select **I–V curve (DMM + supply)**.
2. Select **Run workflow**, check that the dialog says **Simulation**, keep the defaults and click **Confirm run**.
3. Open **Run results**. The simulated supply sweeps from 0 to 5 V. Expect **21 points** and a final reading of about **50 mA** across the simulated 100 Ω load. Export the data as CSV or save an HTML report.

For a frequency response measurement, try **Bode plot (scope + generator)** in simulation. It sweeps from 100 Hz to 10 kHz. To build a workflow from your own steps, use **Devices → Snapshots & recorder → Panel recorder** to capture supported actions as an editable draft.

| I–V workflow | Oscilloscope panel |
| :---: | :---: |
| [![Simulated I–V sweep with supply control, readings, output shutdown and result storage](docs/images/workflow-en.png)](docs/images/workflow-en.png) | [![Simulated four-channel oscilloscope with timebase and cursor controls](docs/images/scope-en.png)](docs/images/scope-en.png) |
| Arrange the sweep, readings and cleanup | Compare traces, spectra and earlier frames |

<details>
<summary><strong>Try the browser simulator from source</strong></summary>

Install Node.js 24 and open PowerShell in the repository root containing `package.json`. The first dependency install needs internet access.

```powershell
npm.cmd ci
npm.cmd run dev
```

Open the [local preview](http://127.0.0.1:4173/) and follow the steps above. Press `Ctrl+C` to stop the server. On macOS or Linux, use `npm` in place of `npm.cmd`.

The web preview and desktop app store their data separately. Hardware communication and desktop AI access require the Windows x64 app. See the [build guide](docs/BUILD.md).

</details>

## Connect your instruments

Each instrument class shares a panel. Model adapters translate actions into instrument commands and parse the replies. Simulation uses the same panels so you can learn the controls before connecting hardware.

| Instrument | Simulated profile | What to try |
| --- | --- | --- |
| Digital multimeter | DMM6500 | Plot trends, capture readings around a limit crossing and analyze stability in ppm or ppb |
| Programmable supply | 2231A-30-3 | Sequence channels, inspect load response and track Wh and Ah |
| Oscilloscope | SDS1204X HD | Overlay traces, recall frames, inspect FFT peaks and waterfalls, and decode UART, I²C or SPI |
| Signal generator | SDG1062X Plus | Sweep frequencies or generate custom waveforms from formulas or CSV files |

**For your first connection**, check **Settings → Driver management** in the Windows app. Check wiring, limits and output states against the instrument manual. Keep outputs off, turn off Simulation and verify the address under **Manage → Discovery & drivers**. Save the profile, run connection diagnostics and click **Connect instrument** on the device panel.

- **USB, LAN, RS-232 and GPIB** setup instructions are in the [quick start](docs/quickstart-en.md). GPIB uses system VISA. Install NI MAX, IVI components or USBTMC drivers separately if needed.
- **Instrument command library** lets you look up commands by model, find models by command and compare parameters with expected replies. The v0.5.12 index lists **2,806 models or aliases and 119 series**. Some entries are for reference only. Available controls depend on the model, firmware, interface and driver.

## Work with an AI assistant

These instructions apply to v0.5.13 and later. For v0.5.12, see the [previous guide](https://github.com/Zeloc-Studio/Zeloc-IM-Studio/blob/v0.5.12/docs/quickstart-en.md).

Turn on **Simulation** in the Windows app and open **AI access** at the bottom left. The app checks for Node.js 22 or later. Leave **Automatic local access** selected, turn on **Allow AI access**, then click **Test connection** for a read-only check.

Choose a method in the [quick start](docs/quickstart-en.md). For local **MCP**, copy the configuration for your client, save it and ask the assistant to call `desktop_inspect` to verify access. For **CLI**, use **Copy command** to get the PowerShell command for an assistant that can run local commands. The [Skill](docs/desktop-skill/SKILL.md) explains the operations. Try this prompt in simulation.

> Check that simulation is on. If it is, list the instrument models, profile IDs and connection states. Which two instruments could I use for a Bode plot? Stop if hardware mode is active. Do not edit settings, send instrument commands or run a workflow.

**While automatic local access is authorized, other local programs running under the same Windows account can also act without confirmation, including changing hardware outputs.** Use it only in a trusted environment. Access lasts up to 24 hours. You can reuse your MCP configuration after granting access again. Turning off **Follow AI actions in the interface** only stops page navigation. Turn off **Allow AI access** to revoke access.

## Extend and contribute

- **Build a plugin.** Start with the [SDK examples](sdk/README.md) for instrument definitions, panels, workbench widgets, workflow nodes and analysis algorithms. Review permissions and changes in the Plugins page before installation.
- **Add a model.** Browse the [UI and workflows](src/), [desktop host](src-tauri/), [instrument engine](engine/) and [AI connectors](server/). Include a manual reference and anonymized sample replies with your adapter.
- **Report a problem.** Open **Log → Prepare problem report**, redact sensitive information and follow the [contribution guide](CONTRIBUTING.md). For credentials or security concerns, read the [private reporting guide](SECURITY.md).

See the [changelog](CHANGELOG.md) for features included in each release.

## Developer and AI tools

[Zeloc Studio](http://zeloc-studio.com) leads product design, hardware testing and releases. Codex and DeepSeek assisted with software development.

<table>
  <tr>
    <td align="center" width="160">
      <a href="https://github.com/Zeloc-Studio"><img src="https://avatars.githubusercontent.com/u/131243743?s=128" width="64" height="64" alt="Zeloc Studio"><br><strong>Zeloc Studio</strong></a><br>
      <sub>Maintainer</sub>
    </td>
    <td align="center" width="160">
      <a href="https://github.com/codex"><img src="https://avatars.githubusercontent.com/u/267193182?s=128" width="64" height="64" alt="Codex"><br><strong>Codex</strong></a><br>
      <sub>AI tool</sub>
    </td>
    <td align="center" width="160">
      <a href="https://github.com/deepseek-ai"><img src="https://avatars.githubusercontent.com/u/148330874?s=128" width="64" height="64" alt="DeepSeek"><br><strong>DeepSeek</strong></a><br>
      <sub>AI tool</sub>
    </td>
  </tr>
</table>

## License and acknowledgments

[Zeloc Studio](http://zeloc-studio.com) licenses original project code under [MPL-2.0](LICENSE). Thanks to the contributors to Tauri, React, React Flow, PyVISA, PyVISA-py and the instrument data projects. Third-party components, fonts, data and marks retain their own terms.

[Community guidelines](CODE_OF_CONDUCT.md#english) · [Third-party notices](THIRD_PARTY_NOTICES.txt) · [Instrument data and marks](docs/ASSETS.md) · [Library sources and replacement](lgpl-source/README.md) · [Distribution notes](docs/DISTRIBUTION.md)
