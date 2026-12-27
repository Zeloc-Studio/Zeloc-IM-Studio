---
name: labdeck-sim
description: Use LabDeck MCP to share the live Zeloc I&M Studio simulation interface, operate instruments and workbenches, run or debug workflows, and inspect records. Also supports standalone simulated template runs.
---

# LabDeck simulated tests

Use the LabDeck MCP tools. Treat returned values as simulated bench data and label them accordingly.

## Work in the user's preview

- Start with `app_read` using the `overview` scope. Use the IDs in its response when the user refers to an open page, a saved workflow, or a specific device. If the app reports `no_app`, ask the user to enable AI access under **MCP / Skill / CLI** in the AI preview for actions that must appear in their interface.
- Read the affected resource with `app_read` before changing it with `app_apply`. Send the returned revision and the smallest useful patch. For workflow start, include the workflow's `runRevision`. For recording start, include the workbench's `recordingRevision`. Control an existing run or recording only with its current revision and matching ID.
- If the app returns `stale`, read the affected resource again and base the next action on the current values. If it returns `human_editing`, wait for the user to finish and read again. If it returns `unconfirmed`, inspect the resulting state before deciding whether to retry. If the user pauses access, wait for them to resume it.
- Use `workflow.start` for a saved flow, then read the `workflowRun` scope. Report the failing node and reason when validation fails. When `overview.followAiActions` is true, use `navigate` to open the requested workflow results or record. With interface response disabled, continue the requested work in the background and report where the result is saved.
- Read the `record` and `workflowRun` scopes with `offset` and `limit`. Use a returned `datasetId` to access waveform or spectrum rows. Use the device scope to discover channel settings, modes and available commands.

## Build and review workflows

- Read the active simulation with `app_read` scope `workflowCatalog` to discover preset IDs, parameter defaults, data ports and enabled extensions. Without a shared preview, `list_workflow_nodes` uses only the built-in profiles. The CLI equivalent is `nodes [presetId]`.
- Use `app_read` with `{"scope":"workflowDraft","draft":{"steps":[{"preset":"measure-timed"},{"preset":"statistics"},{"preset":"check"},{"preset":"save"}]}}` for an unsaved draft. Alternatively start with `draft.template` set to `stability`, `iv`, `bode` or `voltage`. For an existing workflow pass the saved ID alongside `scope` and use `draft.edits` with `nodeId` and `parameters`. Supply `after` on the first new step when extending a populated flow. Review the returned `issues` and `ports` before saving. For an offline draft use `draft_workflow` or CLI `draft @file.json` directly with the draft object.
- Saving requires `app_apply` with `workflow.add` and the returned `workflow` for a new copy, or `workflow.update` with the same ID and original revision for an edit. Drafts never save or start automatically. Re-read after saving. All AI execution is simulated, including nodes with local desktop support.
- Replaying saved data requires the `replayId` from the table or dataset read and a zero-based column. Set `recordId` to that exact identifier. Node summaries in `workflowRun` include the last output and failure. Check `failedChecks` as well as run status.

## Prepare a plug-in

- Use a `labdeck.extension/v3` JSON manifest to combine instrument panels, workbench widgets, workflow nodes, and command library entries. See `docs/扩展清单.md` for fields and examples.
- For a workflow contribution choose a catalog preset with `pluginAllowed`. Declare `node.kind` as `preset`, set `node.preset` and copy the applicable `inputs`, `outputs` and `scope`. Add overrides in `node.parameters`. No executable code or direct hardware bindings are accepted. See `docs/0.4.7-AI与插件.md`.
- Call `validate_extension` with the manifest and fix any reported field path. Validation checks the manifest format. Test simulated behavior separately and ask the user to verify the commands against the instrument manual before hardware use.
- Give the user the validated JSON to install from the Plug-ins page in the application where they want to use it.

## Standalone simulated templates

- For a DC voltage request, find the instrument with `list_instruments` and pass its ID to `read_dc_voltage`. Report the value and unit from the tool. The default multimeter is `keithley` (DMM6500).
- For a test, use `list_workflows` to match the requested template. Use `voltage-stability` for a stability check, `rc-low-pass` for an RC Bode sweep and `supply-voltage` for a power-supply voltage trend. Pass `sweep` settings only for an RC sweep and only when requested. `sweep.cutoffHz` changes the simulated circuit. The returned estimate is calculated from the sampled gain.
- After `start_workflow`, retain the `runId` and poll `get_workflow_run` at roughly one-second intervals until it reports `completed`, `failed`, or `stopped`. Use the existing run ID if the user asks about progress or results. Use `list_workflow_runs` to locate it when needed.
- For a completed RC sweep, report `cutoffHz` in Hz and the sample count. A null estimate means the sweep did not bracket the half-power crossing. Ask for `includePoints` only when individual readings, gain, or phase are needed.
- To stop a run on request, call `stop_workflow_run` for that ID and verify the final status. Use `export_workflow_csv` when the user requests data. Its response includes CSV text and a suggested filename. LabDeck shows the matching run under **Workflow → AI run history**.

If the tools are unavailable, point to the project's AI setup guide in `docs/AI 接入.md`.
