# Your first experiment in Zeloc I&M Studio

[简体中文](quickstart.md) · [Home](../README_EN.md)

Use the simulator to produce a plot, a CSV file and a saved recording. Connecting instruments and connecting an AI assistant are independent, optional steps.

## 1. Open the simulator

- **Windows x64 client** — Launch the application. A new profile starts in simulation. Updates keep existing settings.
- **Source checkout** — Install Node.js 24. Open PowerShell at the repository root and run the following commands. The first dependency install needs internet access. For the browser preview on macOS or Linux, replace `npm.cmd` with `npm`.

```powershell
npm.cmd ci
npm.cmd run dev
```

Open [http://127.0.0.1:4173/](http://127.0.0.1:4173/). Keep the terminal open and press `Ctrl+C` when done. To switch languages, go to **设置 → 常规设置 → 界面语言 → English**. The web preview and desktop client store data separately. The web preview has no hardware access. See the [build instructions](BUILD.md) for desktop development.

**Check that Simulation is on at the bottom left.** In a new profile, open **Devices** and choose the DMM6500 to see live simulated readings. The other three examples are a 2231A-30-3 supply, SDG1062X Plus generator and SDS1204X HD scope. If an update preserved your own devices, use a fresh browser profile to try the defaults without clearing saved data.

## 2. Run an I–V sweep

The supply changes the simulated voltage in steps. The meter records current at each step.

1. Open **Workflows**. In the top selector, choose **I–V curve (DMM + supply)**. If missing, create it from **New workflow**.
2. Click **Run workflow**. Check that the dialog shows **Simulation**. If you see **Hardware run**, cancel and check the switch at the bottom left.
3. Keep the defaults and click **Confirm run**. The example sweeps 0 to 5 V in 21 points across a simulated 100 Ω load. **These values are for the simulator only.**
4. Once the run finishes, open **Run results**. Current should increase with voltage, reaching about 50 mA at 5 V. Click **Export CSV** to save the data or **Export HTML report** for a report with plots.

To explore frequency response, stay in simulation and choose **Bode plot (scope + generator)**. The example uses 21 frequencies from 100 Hz to 10 kHz.

## 3. Record readings on the workbench

**Devices** controls one instrument at a time. **Workbench** displays several instruments together. **Workflows** executes an experiment step by step.

1. In **Workbench → Select devices**, check that the DMM6500 is selected. The default workbench shows the meter, CH1 supply voltage and CH1 generator frequency above the scope traces.
2. Click **Add widget → Chart**. If **Widget properties** is hidden, click the sliders on the new widget. Set **Data source** to **Live readings** and select the DMM6500 reading under **Data item**. After the I–V example, look for **DMM6500 · DC current (A)**.
3. Use **Edit layout** to move or resize the widget, then click **Done**.
4. Wait for readings. Click **Start recording**, wait about ten seconds, then click **Stop recording**. Open **Records** to find the capture. Apply filters if needed. **Export records as JSON** exports the records shown.

**Devices → Snapshots & recorder → Panel recorder** turns supported manual operations into an editable workflow draft. To collect a time series, use **Start recording** on the workbench.

## 4. Connect a physical instrument (optional)

Use the Windows x64 client. Confirm the instrument is idle and check wiring and limits against its manual. For the first connection, keep outputs off, leave auto-connect off and focus on identification and readings. Replace example USB serial numbers, COM ports and IP addresses with values for your instrument.

1. Check any previously saved auto-connect preferences. Turn **Simulation** off, then open **Manage → Discovery & drivers → Refresh local resources**. For LAN devices you can also enter the address from the instrument's network settings manually.
2. Locate the target. To keep existing workbench and workflow bindings, select the old profile under **Use discovered address for**. Verify the connection details.

| Interface | Check before connecting |
| --- | --- |
| USB | USB Device port on the instrument, model identifiers and serial in the VISA address. If only a USB name appears, check VISA and USBTMC under **Settings → Driver management** |
| LAN | Instrument IP address and VXI-11, HiSLIP or TCP Socket settings. For a socket, verify the port in the manual |
| RS-232 | COM port, baud rate, data bits, parity, stop bits, flow control and line ending |
| GPIB | Controller board number, primary address, optional secondary address, system VISA and controller driver. GPIB does not use PyVISA-py |

3. If the manual supports the standard identity query, click **Identify** on the selected row. This sends one `*IDN?` query. Verify the manufacturer, model and serial. Choose **Review and add** or **Review address change**, verify settings and click **Save profile**. For nonstandard queries, special handshakes or unmatched devices, use **Manage → Add instrument** manually.
4. In **Manage**, find the profile and select **Open panel → Connection diagnostics → Test connection**. Diagnostics closes its temporary session. Return to the device panel and click **Connect instrument**.
5. Check identity and live readings again. If the workbench still shows the instrument offline, check **Select devices** and the widget's **Source device**. A different profile may have the same model.

An identity response confirms that query worked. Available panel actions depend on the model and driver. A catalog entry alone does not establish hardware compatibility. A hardware workflow may change meter function or enable outputs. Review **Bind instruments**, channels, wiring, current limits and the load first. If communication fails, verify output state at the instrument.

## 5. Ask AI to list the simulated devices (optional)

Use an AI client that supports local commands or MCP over stdio. A browser-only chat cannot start local tools directly. Turn on **Simulation** in the Windows app. **With Automatic local access enabled, other programs running under the same Windows account can also control the app while access is granted.** Only grant access in a trusted environment. Settings and plugin changes persist in simulation. Hardware mode permits direct output changes.

1. Open **AI access** at the bottom left. The app detects Node.js automatically. If it is missing or older than version 22, install Node.js 22 or later and restart the app.
2. Leave **Automatic local access** selected, turn on **Allow AI access**, then click **Test connection**. This runs a read-only check in the app. Verify your external AI client separately in the next step.
3. Choose one method. Neither requires a port or token in automatic mode.
   - **MCP · Tools**. Select Codex, Claude Desktop, Claude Code, Cursor, VS Code or the generic configuration. Click **Copy MCP configuration**. Merge it into the client's local MCP settings, keeping your other servers. Save, reload the tools and send the prompt below.
   - **CLI · Quick start**. Click **Copy command** and run the complete command in PowerShell. Check for `simulation` set to `true` and a `profiles` field. An assistant with local shell access can run the same `inspect` command.

> Use desktop_inspect to list models, profile IDs and connection status in simulation only. If simulation is off, stop immediately. Do not change configuration, send instrument commands or run a workflow.

The [Skill](desktop-skill/SKILL.md) provides instructions and needs no separate connection. **Follow AI actions in the interface** only affects navigation. When done, turn off **Allow AI access**. Access expires after at most 24 hours or when switching modes or exiting the desktop app. Revocation cannot undo commands already sent. After granting access again, reuse your MCP configuration and call `desktop_inspect` to check the mode. If a write has an uncertain outcome, verify the instrument state before attempting it again.

To restrict access to processes with a temporary connection string, turn off **Automatic local access** before authorizing and follow the instructions for `ZELOC_DESKTOP`. Keep the string out of chats and configuration files.

## Troubleshooting

| Symptom | First check |
| --- | --- |
| Flat scope trace with default profiles | In simulation, turn on the SDG1062X Plus CH1 output. It starts off |
| Start recording is unavailable | Select a device providing recordable readings and wait for the first sample |
| Diagnostics worked but readings are missing | Click **Connect instrument**, then check function, acquisition state and model support |
| Serial identification failed | Close other software using the port and verify serial settings and remote-mode requirements |
| The self-test passes but the assistant cannot connect | Check that your AI client can start a local tool on the same PC under the same Windows account. Replace the Zeloc entry with the configuration generated by this installation and reload the tools |
| Tools appear but no devices can be listed | Verify **Allow AI access**, **Automatic local access** and the active mode, then call `desktop_inspect` again |

For persistent problems, open **Log** at the bottom right. Filter by time and device, then click **Prepare problem report → Export problem report**. Review and redact it before sharing. See [reporting guidelines](../CONTRIBUTING.md) and [private reporting](../SECURITY.md).
