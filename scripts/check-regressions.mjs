import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { randomUUID } from 'node:crypto';

const { outputFiles } = await build({
  stdin: {
    contents: `export * from './src/analysis.ts';
      export * from './src/spectrum.ts';
      export * from './src/iviControl.ts';
      export * from './src/workflow.ts';
      export * from './src/workflowLayout.ts';
      export * from './src/workflowMath.ts';
      export { readExtension, nodeFromExtension, mathNodeExtension, extensionExample, extensionContributions,
        extensionsFor, extensionProfiles, matchesExtensionPanel, restoreExtensions } from './src/extensions.ts';
      export * from './src/workflowData.ts';
      export * from './src/workflowRunner.ts';
      export * from './src/workflowDebug.ts';
      export * from './src/recordComparison.ts';
      export { visibleTimeWindow, zoomTimeWindow } from './src/chartWindow.ts';
      export * from './src/records.ts';
      export * from './src/recordDatasets.ts';
      export * from './src/recordDates.ts';
      export { decodeEventLog, eventLogChannel, eventLogLimit, eventLogRetentionDays, logErrorKind, normalizeLogLimit,
        persistLogEvent, shareableEvent } from './src/eventLog.ts';
      export * from './src/workbenchBindings.ts';
      export * from './src/mathOverlay.ts';
      export { waveformMathSeries } from './src/mathData.ts';
      export * from './src/configTransfer.ts';
      export { connectionAddress, connectionDraft, instrumentTarget, matchesIviBinding, validSerialPort } from './src/connection.ts';
      export { discoverInstrumentResources, lanResourceDraft, preferredVisaBackend, usbBackendStatus, usbResourceOptions, validLanHost, validUsbResource } from './src/instrumentResources.ts';
      export { instrumentIdentityDetails, instrumentWebUrl, validatedInstrumentWebUrl } from './src/instrumentIdentity.ts';
      export { isReadCommand, replyKey, terminalSuggestions, terminalTokens } from './src/terminalSyntax.ts';
      export { simulateQuery } from './src/engine.ts';
      export { executeTerminalScript, invalidPhysicalScriptLine, physicalCommandKind, scriptLines } from './src/terminalScriptModel.ts';
      export * from './src/scopeAcquisition.ts';
      export * from './src/scopeSettings.ts';
      export * from './src/scopeProfiles.ts';
      export * from './src/physicalSignals.ts';
      export * from './src/themes.ts';
      export * from './src/themeFiles.ts';
      export { changePanelSize, resolvePanelLayout } from './src/devicePanelLayout.ts';
      export { duplicateWidget, liveColumnKey, placeWidget, restoreBuiltInWidgets } from './src/workbench.ts';
      export { startRun, stopRun, readRun } from './server/aiRuns.ts';
      export { createAppBridge } from './server/appBridge.ts';
      export { createAiWorkspaceAdapter } from './src/aiWorkspaceAdapter.ts';
      export { appActionSchema, appReadSchema } from './src/aiWorkspaceProtocol.ts';
      export { createAppRevisions, staleRevision } from './src/aiWorkspaceState.ts';
      export { defaultAppearance, colorScheme, contrastText, workflowColor, resolveInstrumentAppearance, displayFor, traceFor, instrumentColor, readoutPalette } from './src/appearance.tsx';
      export { analysisSources, analysisTable, formatPhysicalMeterDisplay, meterDisplayRange, numericRange, physicalMeasurementMode, scalarSeries } from './src/widgetData.ts';
      export { defaultSetting, measurements } from './src/instrumentSettings.ts';
      export * from './src/physicalMeterControls.ts';
      export * from './src/localCatalog.ts';
      export { catalog, catalogSourceGroup, catalogModels, commandProfileFor, withProfileReplies, deviceCommandList,
        catalogCommandEntries, profileTemplate } from './src/catalog.ts';
      export { benchmeshReferenceFor, bundledReferences } from './src/modelReferences.ts';
      export { autoIviDmm6500, devices, iviClasses, iviClassesForKind, iviClassLabels } from './src/model.ts';`,
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true, platform: 'node', format: 'esm', write: false, loader: { '.png': 'dataurl', '.css': 'empty' },
});
const { iviPoints, iviParamDefaults, parseIviValue, scopeProfileForModel, readScopeGroup, readScopeConfig, scopeChanges, scopeCapture, scopeDisplay, generatorReadback, numericLabel, readSampleCsv, analysisUnit, processSamples, defaultAnalysis, spectrumSamples, createWorkflow, initialWorkflows, workflowCsv,
  workflowIssue, workflowConnectionIssue, workflowNodeIssues, executeWorkflow, estimateCutoffHz, devices, encodeRecords, decodeRecords, runRecord,
  tableRecord, recordTable, recordCsv, recordCount, restoreRecordEntries, workflowDatasets, decodeConfig, encodeConfig, restoreConfig, restoreCustomCatalog, defaultSetting, analysisTable,
  decodeEventLog, eventLogChannel, eventLogLimit, eventLogRetentionDays, logErrorKind, normalizeLogLimit, persistLogEvent, shareableEvent,
  autoIviDmm6500, iviClasses, iviClassesForKind, iviClassLabels, connectionAddress, connectionDraft, instrumentTarget, matchesIviBinding, validSerialPort,
  discoverInstrumentResources, lanResourceDraft, preferredVisaBackend, usbBackendStatus, usbResourceOptions, validLanHost, validUsbResource,
  instrumentIdentityDetails, instrumentWebUrl, validatedInstrumentWebUrl, isReadCommand, replyKey, simulateQuery, terminalSuggestions, terminalTokens,
  executeTerminalScript, invalidPhysicalScriptLine, physicalCommandKind, scriptLines,
  calendarMonthDays, countRecordsByDate, recordDensity, analysisSources, formatPhysicalMeterDisplay, meterDisplayRange, numericRange,
  physicalMeasurementMode, scalarSeries, setWorkbenchDeviceSelection, workbenchDeviceUsage,
  restoreAppearanceSettings, resolveAppearance, chooseTheme, appearancePalette, themePalette, encodeTheme, decodeTheme, uniqueThemeName,
  themeDirectory, openThemeFile, saveThemeFile,
  defaultAppearance, colorScheme, contrastText, workflowColor, resolveInstrumentAppearance, displayFor, traceFor, instrumentColor, readoutPalette,
  nodeDefaults, restoreWorkflow, iterationValues, startRun, stopRun, readRun,
  appendWorkflowNode, workflowPlacements, tidyWorkflow, routeWorkflowEdges, workflowRunIssue, compileMath, mathDefaults, readExtension, nodeFromExtension,
  mathNodeExtension, changePanelSize, resolvePanelLayout, duplicateWidget, liveColumnKey, placeWidget, restoreBuiltInWidgets, createWorkflowDebugger,
  extensionExample, extensionContributions, extensionsFor, extensionProfiles, matchesExtensionPanel, restoreExtensions,
  overlayData, overlayTable, waveformMathSeries,
  comparisonAxis, comparisonPoints, comparisonCsv, visibleTimeWindow, zoomTimeWindow, samplesAfter,
  createAppBridge, createAiWorkspaceAdapter, appActionSchema, appReadSchema, createAppRevisions, staleRevision,
  bundledCommandReferences, catalog, catalogSourceGroup, catalogModels, commandProfileFor, withProfileReplies, deviceCommandList,
  catalogCommandEntries, profileTemplate, isBundledCommandCopy, loadLocalReferences, readLocalReferenceFile, removeLocalReferences,
  benchmeshReferenceFor, bundledReferences,
  measurements, physicalMeterControlsSchema, resolvePhysicalMeterControls, meterSettingsFor, readConfiguredMeter, readMeterControls, writeMeterControl } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);

test('IVI fields retain integer precision, argument bounds and strict boolean values', () => {
  assert.equal(parseIviValue({ type: 'Int64' }, '9223372036854775807'), '9223372036854775807');
  assert.equal(parseIviValue({ type: 'Int64' }, '9223372036854775808'), undefined);
  assert.equal(parseIviValue({ type: 'integer', min: 1, max: 25000 }, '25001'), undefined);
  assert.equal(parseIviValue({ type: 'Real64' }, '1.25e-3'), 0.00125);
  for (const value of ['', '0xff', 'NaN', 'Infinity', '1e400']) assert.equal(parseIviValue({ type: 'Real64' }, value), undefined);
  assert.equal(parseIviValue({ type: 'Boolean' }, 'false'), false);
  assert.equal(parseIviValue({ type: 'Boolean' }, ''), undefined);
  assert.deepEqual(iviParamDefaults({ params: [{ key: 'MaxTime' }, { key: 'Channel' }] }), { MaxTime: '5000', Channel: '' });
});

test('IVI preview preserves peaks and the full waveform for export', () => {
  const values = new Array(131072).fill(1);
  values[73519] = 100;
  values[73520] = -10;
  const view = iviPoints({ values: [values, [2, 3]] });
  assert.equal(view.high, 100);
  assert.equal(view.low, -10);
  assert.equal(view.length, values.length);
  assert.equal(view.path.split(' ').length <= 1600, true);
  assert.equal(iviPoints({ values: [null, null] }), undefined);
});

test('catalog resolves exact vendor, model and kind while preserving explicit and legacy bindings', () => {
  const meter = { ...devices.find(({ id }) => id === 'keithley'), vendor: '吉时利', model: 'ＤＭＭ－６５００' };
  const otherMeter = { ...devices.find(({ id }) => id === 'agilent'), vendor: 'HEWLETT-PACKARD' };
  const extension = { ...catalog[1], id: 'extension:test.meter', source: 'extension', commands: [['VOLT?', 'Voltage']] };
  const custom = { ...extension, id: 'user:test.meter', source: 'user' };
  const profiles = [...catalog, extension, custom];
  const models = catalogModels(profiles);
  assert.equal(commandProfileFor(meter, profiles, models), custom);
  assert.equal(commandProfileFor(otherMeter, profiles, models).id, 'builtin:agilent');
  const withoutCustom = profiles.filter((entry) => entry !== custom);
  assert.equal(commandProfileFor(meter, withoutCustom, catalogModels(withoutCustom)), extension);
  assert.equal(commandProfileFor({ ...meter, catalogId: 'builtin:keithley' }, profiles, models).id, 'builtin:keithley');
  assert.equal(commandProfileFor({ ...meter, commandSet: { mode: 'catalog', profileId: 'builtin:keithley' } }, profiles, models).id, 'builtin:keithley');
  assert.equal(commandProfileFor({ ...meter, commandSet: { mode: 'catalog', profileId: 'absent' } }, profiles, models), undefined);
  assert.equal(commandProfileFor({ ...meter, model: 'DMM6500X', catalogId: custom.id }, profiles, models), undefined);
  assert.equal(commandProfileFor({ ...meter, commandSet: { mode: 'generic' } }, profiles, models), undefined);
  assert.equal(commandProfileFor({ ...meter, kind: 'supply' }, profiles, models), undefined);
  assert.equal(commandProfileFor({ ...meter, model: 'DMM6500X' }, profiles, models), undefined);
});

test('catalog derives usable profile labels from both full and model-only identities', () => {
  const reference = catalog.find(({ id }) => id === 'tc:LeoBodnar_LBE-1420');
  const template = profileTemplate(reference, 0);
  assert.equal(template.vendor, 'Leo Bodnar');
  assert.equal(template.model, 'LBE-1420');
  const meter = catalog.find(({ id }) => id === 'tc:Keithley_200X');
  assert.equal(profileTemplate(meter, 1).model, '2001M');
  assert.equal(profileTemplate(meter, 1).vendor, 'KEITHLEY INSTRUMENTS INC.');
  const shortIdentity = { ...reference, aliases: [['East Tester ET5301', 'ET5301']] };
  assert.equal(profileTemplate(shortIdentity, 0).vendor, 'East Tester');
  assert.equal(profileTemplate(shortIdentity, 0).model, 'ET5301');
});

test('catalog restores valid saved definitions and ignores damaged or duplicate entries', () => {
  const meter = { ...catalog[1], id: 'user:my-meter', source: 'user' };
  const legacy = { ...meter, id: 'user:existing-meter', vendor: undefined, model: undefined, replies: undefined,
    aliases: [['Keithley 2002', 'KEITHLEY INSTRUMENTS INC.,MODEL 2002,']] };
  assert.deepEqual(restoreCustomCatalog({ meter }), []);
  assert.deepEqual(restoreCustomCatalog([null, { ...meter, aliases: undefined }, meter, { ...meter, name: 'Duplicate' }, legacy]),
    [meter, legacy]);
});

test('catalog deduplicates exact command rows, retains separate descriptions, and preserves simulated reply priority', () => {
  const device = { ...devices[1], commands: [{ command: 'volt?', response: '3' }] };
  const profile = { ...catalog[1], source: 'extension',
    commands: [['*IDN?', 'Identity'], [':VOLT?', 'Read voltage', 45], ['volt?', 'Read voltage', 50], ['VOLT?', 'Range output', 54],
      ['SET "Test"', ''], ['SET "test"', '']],
    replies: [{ command: 'VOLT?', response: '9' }, { command: 'MODE?', response: 'DC' }, { command: 'mode?', response: 'AC' }] };
  const profiles = [profile];
  const models = catalogModels(profiles);
  assert.deepEqual(deviceCommandList(device, profile), ['*IDN?', '*OPC?', 'SYST:ERR?', 'volt?', 'SET "Test"', 'SET "test"']);
  assert.deepEqual(catalogCommandEntries([['VOLT?', ''], ...profile.commands.slice(1, 4)]),
    [[':VOLT?', 'Read voltage', 45], ['VOLT?', 'Range output', 54]]);
  const merged = withProfileReplies(device, profiles, models);
  assert.equal(simulateQuery(merged, 'MODE?').supported, false);
  assert.equal(simulateQuery(merged, ':VOLT?').response, '3');
  assert.equal(withProfileReplies(device, profiles, models), merged);
  assert.equal(withProfileReplies(device, [], []), device);
});

test('plugin bundles register separate contributions and preserve v2 catalog identifiers', () => {
  const v2 = readExtension(JSON.parse(extensionExample('instrument'))).manifest;
  const v3 = readExtension(JSON.parse(extensionExample('panel'))).manifest;
  assert.ok(v2 && v3);
  const entries = restoreExtensions([{ manifest: v2, enabled: true }, { manifest: v3, enabled: true }]);
  const parts = extensionContributions(v3);
  assert.deepEqual(parts.map(({ contribution }) => contribution.type), ['panel', 'widget', 'workflow']);
  assert.ok(parts.every(({ id, packageId }) => packageId === v3.id && id.startsWith(v3.id + ':')));
  assert.equal(extensionsFor(entries, 'widget')[0].id, parts[1].id);
  assert.equal(extensionsFor(entries, 'workflow')[0].name, parts[2].name);
  assert.equal(extensionProfiles(entries)[0].id, 'extension:' + v2.id);
  const instrumentPart = { id: 'demo-meter', name: v2.name, contribution: v2.contribution };
  const compound = readExtension({ ...v3, contributions: [...v3.contributions, instrumentPart] }).manifest;
  assert.ok(compound);
  assert.equal(extensionProfiles([{ manifest: compound, enabled: true }])[0].id, 'extension:' + v3.id + ':demo-meter');
  assert.deepEqual(extensionsFor([{ manifest: v3, enabled: false }], 'widget'), []);
  assert.deepEqual(extensionsFor([{ manifest: v3, enabled: false }], 'panel'), []);
});

test('plugin panels match by model and vendor and only accept a single SCPI command per action', () => {
  const data = JSON.parse(extensionExample('panel'));
  const { manifest } = readExtension(data);
  assert.ok(manifest);
  const [part] = extensionsFor([{ manifest, enabled: true }], 'panel');
  assert.equal(matchesExtensionPanel(part.contribution, { vendor: 'Keithley', model: 'DMM6500' }), true);
  assert.equal(matchesExtensionPanel(part.contribution, { vendor: '吉时利', model: 'dmm6500' }), true);
  assert.equal(matchesExtensionPanel(part.contribution, { vendor: 'Keithley', model: 'DMM7510' }), false);
  assert.equal(matchesExtensionPanel(part.contribution, { vendor: 'Other Vendor', model: 'DMM6500' }), false);
  const duplicate = { ...data, contributions: [...data.contributions, data.contributions[0]] };
  assert.equal(readExtension(duplicate).path, 'contributions');
  for (const command of ['*IDN?;*OPC?', '*IDN?\r\n*OPC?', '*IDN?\n', '3 *IDN?', ' :VOLTé?']) {
    const invalid = structuredClone(data);
    invalid.contributions[0].contribution.actions[0].command = command;
    assert.equal(readExtension(invalid).path, 'contributions.0.contribution.actions.0.command');
  }
});

test('workflow extensions use the editor defaults for explicit input and timed measurements', () => {
  const fixture = JSON.parse(extensionExample('workflow'));
  const check = { ...fixture, contribution: { type: 'workflow', node: { kind: 'check', min: 1, max: 2 } } };
  const parsedCheck = readExtension(check).manifest;
  assert.ok(parsedCheck);
  const checkNode = nodeFromExtension(parsedCheck.contribution, devices);
  assert.equal(checkNode.explicit, true);
  const flow = createWorkflow(devices);
  const added = appendWorkflowNode(flow, checkNode, undefined, flow.nodes[0].id);
  assert.equal(workflowRunIssue(added.flow, devices)?.reason, '请连接节点的数据输入。');

  const alternateDevices = [
    { ...devices.find(({ kind }) => kind === 'dmm'), id: 'fixture-meter' },
    ...devices.filter(({ kind }) => kind !== 'dmm'),
  ];
  const measurement = nodeFromExtension({ type: 'workflow', node: { kind: 'measure', seconds: 0.2, interval: 100 } }, alternateDevices);
  assert.deepEqual(measurement, { ...nodeDefaults('measure', alternateDevices), seconds: 0.2, interval: 100, single: false });
  assert.equal(measurement.device, 'fixture-meter');
  assert.equal(measurement.source, '');
});

test('BenchMesh combines four catalog classes and matches reference commands to their exact model', () => {
  const references = bundledReferences.filter(({ documentation }) => documentation.source === 'BenchMesh');
  assert.equal(references.length, 333);
  assert.equal(new Set(references.map(({ id }) => id)).size, references.length);
  assert.equal(new Set(references.filter(({ documentation }) => documentation.url.startsWith('https://benchmesh.online/'))
    .map(({ documentation }) => documentation.url)).size, 328);
  assert.ok(references.every(({ source }) => catalogSourceGroup(source) === 'builtin'));
  const lookup = (vendor, model, kind) => benchmeshReferenceFor({ vendor, model, kind });
  assert.ok(lookup('Keithley', 'DMM6500', 'dmm').commands.some(([command]) => command.toUpperCase() === 'READ?'));
  assert.ok(lookup('鼎阳', 'SDS1204X HD', 'scope').commands.length > 0);
  assert.ok(lookup('SIGLENT', 'SDG1062X', 'generator').commands.length > 0);
  assert.equal(lookup('Velleman', 'PS3005D', 'supply').file, 'devices/korad_ka.yaml');
  assert.equal(lookup('Kiprim', 'DC310S', 'supply').file, 'devices/owon_spe.yaml');
  assert.equal(lookup('OWON', 'DC310S', 'supply'), undefined);
  assert.deepEqual(lookup('Riden', 'RD6006', 'supply').commands, []);
  assert.equal(lookup('Keithley', 'DMM6500', 'scope'), undefined);
  assert.ok(references.flatMap(({ commands }) => commands).every(([command]) => !/[{};\r\n]/.test(command)));
});

test('instrument headers show reported identity fields and use a dedicated browser address', () => {
  assert.deepEqual(instrumentIdentityDetails('KEITHLEY INSTRUMENTS,MODEL DMM6500,04562310,1.7.18a'), { serial: '04562310', firmware: '1.7.18a' });
  assert.deepEqual(instrumentIdentityDetails('Keithley Instruments, Inc.,2231A-30-3,ABC,1.10'), { serial: 'ABC', firmware: '1.10' });
  assert.deepEqual(instrumentIdentityDetails('Keithley,DMM6500,,1.7'), { serial: undefined, firmware: '1.7' });
  assert.deepEqual(instrumentIdentityDetails('HP,34401A,0,0'), { serial: undefined, firmware: undefined });
  assert.deepEqual(instrumentIdentityDetails('Keithley DMM6500'), {});
  const meter = { vendor: '优利德', model: 'UT8805E' };
  assert.deepEqual(instrumentIdentityDetails('UNI-T UT8805E, SN123, V0.01.0000', meter), { serial: 'SN123', firmware: 'V0.01.0000' });
  assert.deepEqual(instrumentIdentityDetails('UNI-T UT8806E, SN123, V0.01.0000', meter), {});
  assert.deepEqual(instrumentIdentityDetails('UNI-T,UT8805E,SN123', meter), { serial: 'SN123', firmware: undefined });
  assert.deepEqual(instrumentIdentityDetails('UNI-T,UT8805E,SN123,V0.01.0000,R1', meter), {});
  for (const suffix of ['', ',', ',N/A', ',unknown', ',0', ',--', ',\uFFFD']) {
    assert.deepEqual(instrumentIdentityDetails('KEITHLEY INSTRUMENTS,MODEL DMM6500,04562310' + suffix),
      { serial: '04562310', firmware: undefined });
    assert.deepEqual(instrumentIdentityDetails('Keithley Instruments, Inc.,2231A-30-3,ABC' + suffix),
      { serial: 'ABC', firmware: undefined });
  }
  assert.deepEqual(instrumentIdentityDetails('Keithley Instruments, Inc.,2231A-30-3'), { serial: undefined, firmware: undefined });
  assert.deepEqual(instrumentIdentityDetails('Keithley,DMM6500,N/A,1.7'), { serial: undefined, firmware: '1.7' });
  const lan = { ...devices.find(({ id }) => id === 'scope'), address: '192.0.2.50:5025' };
  const usb = devices.find(({ id }) => id === 'keithley');
  assert.equal(instrumentWebUrl(lan), 'http://192.0.2.50/');
  assert.equal(instrumentWebUrl({ ...lan, address: '[2001:db8::2]:5025' }), 'http://[2001:db8::2]/');
  assert.equal(instrumentWebUrl(usb), undefined);
  const explicit = { ...usb, webUiUrl: 'https://instrument.local:8443/control' };
  assert.equal(instrumentWebUrl(explicit), explicit.webUiUrl);
  assert.equal(validatedInstrumentWebUrl('https://instrument.local/' + '测'.repeat(300)), undefined);
  assert.equal(decodeConfig(encodeConfig({ kind: 'device', devices: [{ device: explicit }] }), 'device').devices[0].device.webUiUrl, explicit.webUiUrl);
  for (const address of ['file:///device', 'javascript:alert(1)', 'https://user@instrument.local/', 'http:///instrument.local', 'https://host \\']) {
    assert.equal(validatedInstrumentWebUrl(address), undefined, address);
  }
});

test('terminal completion keeps the best description and highlights quoted arguments verbatim', () => {
  assert.deepEqual(terminalSuggestions(':meas', [{ value: ':MEAS?' }, { value: 'MEAS?', description: 'Read' }, { value: 'OUTP?' }]),
    [{ value: 'MEAS?', description: 'Read' }]);
  const options = Array.from({ length: 12 }, (_, index) => ({ value: 'MEAS:ITEM' + index + '?' }));
  options.push({ value: ':meas:item0?', description: 'Late description' });
  const limited = terminalSuggestions('MEAS', options);
  assert.equal(limited.length, 10);
  assert.equal(limited[0].description, 'Late description');
  assert.deepEqual(terminalSuggestions('MMEM:LOAD', [
    { value: ':MMEM:LOAD "Cal.csv"' }, { value: 'mmem:load "cal.csv"' },
  ]).map(({ value }) => value), [':MMEM:LOAD "Cal.csv"', 'mmem:load "cal.csv"']);
  const text = 'VOLT 1.23e-4;:DISP:TEXT "A;?";READ?';
  const tokens = terminalTokens(text);
  assert.equal(tokens.map(({ text }) => text).join(''), text);
  assert.deepEqual(tokens.filter(({ kind }) => ['number', 'query', 'string'].includes(kind)), [
    { text: '1.23e-4', kind: 'number' }, { text: '"A;?"', kind: 'string' }, { text: '?', kind: 'query' },
  ]);
});

test('simulated replies distinguish quoted file names and keep the device override', () => {
  assert.equal(replyKey(' :outp on '), 'OUTP ON');
  assert.equal(replyKey("load 'My''File',auto"), "LOAD 'My''File',AUTO");
  assert.equal(replyKey('load "My""File",auto'), 'LOAD "My""File",AUTO');
  const device = { ...devices[1], commands: [{ command: ':file? "Test"', response: 'local' }] };
  const profiles = [{ ...catalog[1], source: 'extension', replies: [
    { command: 'FILE? "Test"', response: 'overridden' }, { command: 'FILE? "test"', response: 'other' },
  ] }];
  const merged = withProfileReplies(device, profiles, catalogModels(profiles));
  assert.deepEqual(merged.commands, [...device.commands, profiles[0].replies[1]]);
  assert.equal(simulateQuery(merged, 'FILE? "Test"').response, 'local');
  assert.equal(simulateQuery(merged, ':file? "test"').response, 'other');
  assert.equal(simulateQuery(merged, 'FILE? "TEST"').supported, false);
  const commands = [{ command: ':SYST:ERR?', response: 'error' }, { command: 'syst:err?', response: 'ok' }];
  assert.equal(simulateQuery({ ...device, commands }, 'SYST:ERR?').supported, false);
});

test('physical terminal and scripts reject unresolved source templates before sending', () => {
  for (const value of ['VOLT <value>', 'VOLT {value}', 'VOLT #V', 'FREQ (formatSI(value))', 'OUTP ON|OFF',
    'DISP:TEXT "#"', 'DISP:TEXT "<text>"', 'VOLT (value)', 'INST OUT(selectedChannel)', 'OUTP [ON]',
    'VOLT %0.4f', 'VOLT? <channel>', 'CURR #,(@1)', 'DISP:TEXT ("\\""+value+"\\"")']) {
    assert.equal(physicalCommandKind(value), undefined, value);
    assert.equal(invalidPhysicalScriptLine(scriptLines('READ?\n' + value)).line, 2);
  }
  for (const value of ['VOLT 0.01,(@1:4)', 'OUTP ON', 'DISP:TEXT "A#1 | [ok]"', 'DATA #HFF,#B01,#Q12',
    'SOUR:DATA #14ABCD', ':CHANnel1:PROBe VALue,1.00E+00', 'C1:BSWV WVTP,SINE,FRQ,1E3HZ']) {
    assert.equal(physicalCommandKind(value), 'write', value);
  }
});

test('single physical commands use the same read and write classification in the terminal and scripts', () => {
  assert.equal(physicalCommandKind(' :DATA? 1 '), 'query');
  assert.equal(physicalCommandKind('DISP:TEXT "A?"'), 'write');
  assert.equal(isReadCommand('DISP:TEXT "A?"'), false);
  assert.equal(isReadCommand('READ?;*OPC?'), true);
  assert.equal(isReadCommand('READ?;OUTP ON'), false);
  for (const value of ['READ?;*OPC?', 'READ??', 'READ?\t1', 'READ?\n', 'DISP:TEXT "中文"', 'OUTP: ON', 'CAL:INT:']) {
    assert.equal(physicalCommandKind(value), undefined, value);
  }
});

test('terminal scripts preserve source line numbers and stop sending on a failure or cancellation', async () => {
  const lines = scriptLines('\uFEFF*IDN?\r\n\r\nREAD?\r\nVOLT 1');
  assert.deepEqual(lines.map(({ line }) => line), [1, 3, 4]);
  assert.equal(invalidPhysicalScriptLine(lines), undefined);
  assert.equal(invalidPhysicalScriptLine(scriptLines('READ?;*RST')).line, 1);
  const sent = [];
  const ok = { supported: true, response: 'OK' };
  const controller = new AbortController();
  const failed = await executeTerminalScript(lines, async (command) => {
    sent.push(command);
    return command === 'READ?' ? { supported: false, response: 'Invalid response' } : ok;
  }, controller.signal, () => {});
  assert.deepEqual(failed, { status: 'failed', count: 1, line: 3, response: 'Invalid response' });
  assert.deepEqual(sent, ['*IDN?', 'READ?']);
  sent.length = 0;
  const stopped = await executeTerminalScript(lines, async (command) => {
    sent.push(command);
    controller.abort();
    return ok;
  }, controller.signal, () => {});
  assert.deepEqual(stopped, { status: 'stopped', count: 1 });
  assert.deepEqual(sent, ['*IDN?']);
});

test('instrument entry accepts explicit addresses and falls back to the detected VISA backend', () => {
  assert.ok(validLanHost('192.168.1.20'));
  assert.ok(validLanHost('[fe80::20]'));
  assert.ok(validLanHost('instrument.local'));
  for (const host of ['192.168.1.300', '192.168.1', 'http://192.168.1.20', '192.168.1.20:5025', 'instrument..local']) {
    assert.equal(validLanHost(host), false, host);
  }
  assert.equal(lanResourceDraft('TCPIP0::instrument.local::5500::SOCKET').port, 5500);
  assert.equal(lanResourceDraft('TCPIP0::instrument.local::hislip0,4880::INSTR').protocol, 'hislip');
  assert.equal(lanResourceDraft('TCPIP0::instrument.local::0::SOCKET'), undefined);
  assert.ok(validSerialPort('COM014'));
  assert.equal(validSerialPort('COM0'), false);
  assert.equal(validSerialPort('COM4294967296'), false);
  const resource = 'USB0::0x05E6::0x6500::DMM1::INSTR';
  assert.ok(validUsbResource(resource, 'usbtmc'));
  assert.equal(validUsbResource(resource, 'raw'), false);
  assert.ok(validUsbResource(resource.replace('INSTR', 'RAW'), 'raw'));
  assert.equal(validUsbResource('USB0', 'usbtmc'), false);
  const config = { transport: 'USB', protocol: 'usbtmc', resource };
  const withVisa = (system, pyvisa) => ({ visa: { system: { available: system }, 'pyvisa-py': { available: pyvisa } } });
  assert.equal(preferredVisaBackend(config, withVisa(false, true)), 'pyvisa-py');
  assert.equal(preferredVisaBackend(config, withVisa(true, true)), 'system');
  assert.equal(preferredVisaBackend(config, withVisa(false, false)), 'system');
  assert.equal(preferredVisaBackend(connectionDraft('LAN'), withVisa(false, true)), undefined);
});

test('instrument discovery shares pending requests and refreshes after success or failure', async () => {
  const requests = [];
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { __TAURI_INTERNALS__: {
    invoke(command, { discoverLan }) {
      return new Promise((resolve, reject) => requests.push({ command, discoverLan, resolve, reject }));
    },
  } } });
  try {
    const local = discoverInstrumentResources(false);
    assert.strictEqual(discoverInstrumentResources(false), local);
    const lan = discoverInstrumentResources(true);
    assert.notStrictEqual(lan, local);
    assert.deepEqual(requests.map(({ command, discoverLan }) => [command, discoverLan]), [
      ['discover_instrument_resources', false], ['discover_instrument_resources', true],
    ]);
    requests[0].resolve({ serial: [] });
    requests[1].reject(new Error('Discovery interrupted'));
    assert.deepEqual(await local, { serial: [] });
    await assert.rejects(lan, /interrupted/);
    const freshLocal = discoverInstrumentResources(false);
    const freshLan = discoverInstrumentResources(true);
    assert.equal(requests.length, 4);
    requests[2].resolve({});
    requests[3].resolve({});
    await Promise.all([freshLocal, freshLan]);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('USB discovery distinguishes actual backend visibility, saved IVI entries and failed enumeration', () => {
  const meter = 'USB0::0x05E6::0x6500::04710001::INSTR';
  const second = 'USB0::0x0957::0x1234::SN-0001::INSTR';
  const system = { available: true, resources: [meter, second], usbResources: [meter] };
  const py = { available: true, resources: ['USB::2391::4660::sn-0001::0::instr'] };
  assert.equal(usbBackendStatus(meter, system), 'detected');
  assert.equal(usbBackendStatus(meter, py), 'missing');
  assert.equal(usbBackendStatus(second, system), 'missing');
  assert.equal(usbBackendStatus(second, py), 'detected');
  assert.equal(usbBackendStatus(meter.replace('0471', '471'), system), 'missing');
  assert.equal(usbBackendStatus('USB::1510::25856::04710001::0::instr', system), 'detected');
  assert.equal(usbBackendStatus(meter, { ...py, usbEnumerationFailed: true }), 'failed');
  assert.equal(usbBackendStatus(meter, { ...py, available: false }), undefined);
  assert.equal(usbBackendStatus('USB0', system), undefined);
});

test('detected USB options display a resource once and keep meaningful device names', () => {
  const address = 'USB0::0x05E6::0x6500::00000101::INSTR';
  const alias = 'USB::1510::25856::00000101::0::instr';
  const second = 'USB0::0x05E6::0x6500::DEMO-102::INSTR';
  const raw = second.replace('INSTR', 'RAW');
  const devices = [{ name: address, resource: address }, { name: alias, resource: alias },
    { name: 'Keithley DMM6500', resource: second }, { name: 'RAW device', resource: raw }];
  assert.deepEqual(usbResourceOptions('usbtmc', [address, alias, second], devices), [
    { id: address, label: address }, { id: second, label: 'Keithley DMM6500 · ' + second },
  ]);
  assert.deepEqual(usbResourceOptions('raw', [second], devices), [{ id: raw, label: 'RAW device · ' + raw }]);
});

test('DMM6500 controls need actual matching identity and read back the resulting settings', async () => {
  const device = devices.find(({ id }) => id === 'keithley');
  const profile = resolvePhysicalMeterControls(device, 'KEITHLEY INSTRUMENTS,MODEL DMM6500,TEST,1.7');
  assert.ok(profile);
  assert.equal(resolvePhysicalMeterControls(device, 'Other manufacturer,MODEL DMM6500,TEST,1.7'), undefined);
  assert.equal(resolvePhysicalMeterControls(device, 'KEITHLEY INSTRUMENTS,MODEL 2000,TEST,1.7'), undefined);
  const dc = profile.mode.options.find(({ mode }) => mode === '直流电压');
  const ac = profile.mode.options.find(({ mode }) => mode === '交流电压');
  const continuity = profile.mode.options.find(({ mode }) => mode === '通断');
  assert.deepEqual(new Set(profile.mode.options.map(({ mode }) => mode)), new Set(Object.keys(measurements)));
  const dcSettings = meterSettingsFor(profile, dc.mode);
  const acSettings = meterSettingsFor(profile, ac.mode);
  assert.ok(dcSettings?.range && dcSettings.nplc && dcSettings.autoZero);
  assert.ok(acSettings?.range);
  let current = dc;
  const exchanges = [];
  const exchange = async (command, query) => {
    exchanges.push({ command, query });
    if (!query) {
      if (command === ac.write) current = ac;
      if (command === ':SENS:FUNC:ON "CONT"') current = continuity;
      return '';
    }
    if (command === profile.mode.query) return '"' + current.response + '"';
    const settings = meterSettingsFor(profile, current.mode);
    const replies = {
      ...(settings.range && { [settings.range.autoQuery]: current === dc ? '0' : 'ON',
        [settings.range.rangeQuery]: '+1.0000E+01' }),
      ...(settings.nplc && { [settings.nplc.query]: '+5.000E+00' }),
      ...(settings.autoZero && { [settings.autoZero.query]: '1' }),
      ...(settings.inputImpedance && { [settings.inputImpedance.query]: 'AUTO' }),
    };
    assert.ok(command in replies, command);
    return replies[command];
  };
  const actual = { mode: '直流电压', range: 10, nplc: 5, autoZero: true, inputImpedance: 'auto' };
  assert.deepEqual(await readMeterControls(profile, exchange), actual);
  assert.ok(exchanges.every(({ query }) => query));

  // The instrument may return a different range from the requested value.
  exchanges.length = 0;
  assert.deepEqual(await writeMeterControl(profile, { field: 'range', value: 1 }, exchange), actual);
  assert.deepEqual(exchanges.slice(0, 2), [{ command: profile.mode.query, query: true },
    { command: dcSettings.range.manualWrite.replace('{value}', '1'), query: false }]);

  exchanges.length = 0;
  await assert.rejects(writeMeterControl(profile, { field: 'nplc', value: 1000 }, exchange), /Unsupported/);
  assert.ok(exchanges.every(({ query }) => query));
  const acState = await writeMeterControl(profile, { field: 'mode', value: '交流电压' }, exchange);
  assert.equal(acState.mode, '交流电压');
  assert.equal(acState.range, 'auto');
  assert.ok(exchanges.some(({ query, command }) => !query && command === ac.write));
  assert.ok(exchanges.some(({ query, command }) => query && command === acSettings.range.autoQuery));
  exchanges.length = 0;
  await assert.rejects(writeMeterControl(profile, { field: 'range', value: 0 }, exchange), /Unsupported/);
  assert.deepEqual(exchanges, [{ command: profile.mode.query, query: true }]);

  exchanges.length = 0;
  const expectedContinuity = { mode: '通断', range: 1000, nplc: 0.006, autoZero: false };
  assert.deepEqual(await writeMeterControl(profile, { field: 'mode', value: '通断' }, exchange), expectedContinuity);
  assert.deepEqual(exchanges, [{ command: ':SENS:FUNC:ON "CONT"', query: false }, { command: profile.mode.query, query: true }]);
  await assert.rejects(writeMeterControl(profile, { field: 'range', value: 1000 }, exchange), /Unsupported/);
});

test('a transferred mapping can use a second dialect without changing the control engine', async () => {
  const profile = {
    identity: { manufacturer: 'Example Instruments', model: 'Meter 52' },
    mode: { query: 'MODE?', options: [{ mode: '直流电压', response: 'DV', write: 'MODE DV' }] },
    settings: { mode: '直流电压',
      nplc: { query: 'INTEGRATE?', write: 'INTEGRATE {value}', values: [1, 2] },
      autoZero: { query: 'ZERO?', onWrite: 'ZERO ON', offWrite: 'ZERO OFF' },
    },
  };
  const device = { ...devices.find(({ id }) => id === 'keithley'), model: 'Meter 52', vendor: 'Example Instruments', meterControls: profile };
  const bundle = decodeConfig(encodeConfig({ kind: 'device', devices: [{ device }] }), 'device');
  const imported = restoreConfig(bundle, [], 1).devices[0].device;
  const sameInstrument = 'example instruments,meter 52,SERIAL,2.0';
  assert.deepEqual(resolvePhysicalMeterControls(imported, sameInstrument), profile);
  assert.equal(resolvePhysicalMeterControls(imported, 'Example Instruments,Meter 53,SERIAL,2.0'), undefined);

  let cycles = '1';
  const writes = [];
  const exchange = async (command, query) => {
    if (!query) {
      writes.push(command);
      cycles = command.split(' ')[1];
      return '';
    }
    return { 'MODE?': 'DV', 'INTEGRATE?': cycles, 'ZERO?': 'OFF' }[command];
  };
  const resolved = physicalMeterControlsSchema.parse(profile);
  assert.deepEqual(await readMeterControls(resolved, exchange), { mode: '直流电压', nplc: 1, autoZero: false });
  assert.deepEqual(writes, []);
  assert.deepEqual(await writeMeterControl(resolved, { field: 'nplc', value: 2 }, exchange),
    { mode: '直流电压', nplc: 2, autoZero: false });
  assert.deepEqual(writes, ['INTEGRATE 2']);
  for (const query of ['MODE?;*RST', 'MODE?\n', 'MODE? 1', 'MODE DV']) {
    assert.equal(physicalMeterControlsSchema.safeParse({ ...profile, mode: { ...profile.mode, query } }).success, false);
  }
  const malformed = async (command) => ({ 'MODE?': 'DV', 'INTEGRATE?': '2 cycles', 'ZERO?': 'undefined' }[command]);
  assert.deepEqual(await readMeterControls(resolved, malformed), { mode: '直流电压', nplc: undefined, autoZero: undefined });
});

test('an imported meter profile samples its own dialect and feeds the original workbench data', async () => {
  const guide = (await readFile(new URL('../docs/万用表型号配置与验证.md', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const meterControls = JSON.parse(guide.split('\n```json\n')[1].split('\n```')[0]);
  const device = { ...devices.find(({ id }) => id === 'keithley'), model: 'Meter-X', vendor: 'Fixture Instruments', meterControls };
  const bundle = decodeConfig(encodeConfig({ kind: 'device', devices: [{ device }] }), 'device');
  const imported = restoreConfig(bundle, [], 1).devices[0].device;
  assert.equal(resolvePhysicalMeterControls(imported, 'Other,MODEL DMM6500,A,1.0'), undefined);
  const profile = resolvePhysicalMeterControls(imported, 'Fixture Instruments,Meter-X,A,1.0');
  assert.ok(profile);
  let mode = '"VOLT +1.00E+01,+1E-06"';
  let dc = '42,+1.23456E-03';
  let resistance = '+1.001E+03';
  const history = [];
  const exchange = async (command, query, measurement) => {
    history.push([command, query, measurement]);
    if (command === 'CONF:RES' && !query) { mode = '"RES +1E+03"'; return ''; }
    return { 'CONF?': mode, 'READ?': dc, 'FETC?': resistance, 'DC:RANG?': '10' }[command];
  };
  const read = (includeRange) => readConfiguredMeter(profile, exchange, includeRange);
  const voltage = await read(true);
  assert.deepEqual(voltage, { function: 'VOLT:DC', value: 0.00123456, unit: 'V', quality: 'ok', range: 10 });
  assert.deepEqual(history, [['CONF?', true, undefined], ['READ?', true, true], ['DC:RANG?', true, undefined]]);
  dc = '42, ol';
  assert.equal((await read(false)).quality, 'overload');
  dc = '42';
  assert.equal((await read(false)).quality, 'unavailable');
  assert.deepEqual(await writeMeterControl(profile, { field: 'mode', value: '电阻' }, exchange), { mode: '电阻' });
  const ohms = await read(false);
  assert.deepEqual(ohms, { function: 'RES', value: 1001, unit: 'Ω', quality: 'ok' });
  resistance = '-9.91E+37';
  assert.equal((await read(false)).quality, 'overload');
  mode = 'UNKNOWN';
  history.length = 0;
  assert.equal((await read(true)).quality, 'unavailable');
  assert.deepEqual(history, [['CONF?', true, undefined]]);
  const samples = [voltage, ohms].map((reading, index) => ({
    reading: { time: index * 1000 }, settings: {}, scopes: {}, physical: { [imported.id]: reading },
  }));
  const table = analysisTable('Fixture capture', [imported], samples, (key) => key, true);
  assert.deepEqual(table.units, ['V', 'Ω']);
  assert.deepEqual(table.rows, [[voltage.value, null], [null, ohms.value]]);
  const invalid = structuredClone(meterControls);
  invalid.mode.options[0].sampling.query = 'READ?;*RST';
  assert.equal(physicalMeterControlsSchema.safeParse(invalid).success, false);
});

test('meter mappings keep distinct setting dictionaries for separate measurement modes', async () => {
  const dc = { mode: '直流电压', nplc: { query: 'DCCYCLES?', write: 'DCCYCLES {value}', values: [1, 5] } };
  const resistance = { mode: '电阻', nplc: { query: 'OHCYCLES?', write: 'OHCYCLES {value}', values: [2, 10] } };
  const profile = {
    identity: { manufacturer: 'Example Instruments', model: 'Meter 52' },
    mode: { query: 'MODE?', options: [{ mode: dc.mode, response: 'DV', write: 'MODE DV' },
      { mode: resistance.mode, response: 'OHM', write: 'MODE OHM' }] },
    settings: [dc, resistance],
  };
  const parsed = physicalMeterControlsSchema.parse(profile);
  assert.deepEqual(meterSettingsFor(parsed, dc.mode), dc);
  assert.deepEqual(meterSettingsFor(parsed, resistance.mode), resistance);
  assert.equal(physicalMeterControlsSchema.safeParse({ ...profile, settings: [dc, dc] }).success, false);
  assert.equal(physicalMeterControlsSchema.safeParse({ ...profile, settings: [{ ...dc, mode: '温度' }] }).success, false);

  let mode = 'DV';
  let cycles = '2';
  const writes = [];
  const exchange = async (command, query) => {
    if (query) {
      if (command === 'MODE?') return mode;
      assert.equal(command, 'OHCYCLES?');
      return cycles;
    }
    writes.push(command);
    if (command === 'MODE OHM') mode = 'OHM';
    if (command === 'OHCYCLES 10') cycles = '10';
    return '';
  };
  assert.deepEqual(await writeMeterControl(parsed, { field: 'mode', value: '电阻' }, exchange), { mode: '电阻', nplc: 2 });
  await assert.rejects(writeMeterControl(parsed, { field: 'nplc', value: 5 }, exchange), /Unsupported/);
  assert.deepEqual(await writeMeterControl(parsed, { field: 'nplc', value: 10 }, exchange), { mode: '电阻', nplc: 10 });
  assert.deepEqual(writes, ['MODE OHM', 'OHCYCLES 10']);
});

test('the app bridge delivers a request once to one enabled tab and waits for its receipt', async () => {
  const bridge = createAppBridge();
  const client = randomUUID();
  const otherTab = randomUUID();
  const tick = (overrides = {}) => bridge.tick({ client, enabled: true, simulation: true, ...overrides });
  const request = { read: appReadSchema.parse({}) };
  assert.equal((await bridge.submit(request)).code, 'no_app');
  assert.equal(tick().state, 'ready');
  const pending = bridge.submit(request);
  assert.equal((await bridge.submit(request)).code, 'busy');
  assert.equal(tick({ client: otherTab }).state, 'occupied');
  const { job } = tick();
  assert.deepEqual(job.request, request);
  assert.equal(tick().job, undefined);
  const receipt = { id: job.id, reply: { ok: true, data: { page: 'devices' } } };
  tick({ client: otherTab, receipt });
  tick({ receipt });
  assert.deepEqual(await pending, receipt.reply);

  const next = bridge.submit(request);
  tick({ simulation: false });
  assert.equal((await next).code, 'simulation_off');
  tick({ enabled: false });
  assert.equal((await bridge.submit(request)).code, 'no_app');
  assert.equal(tick({ client: otherTab }).state, 'ready');
});

test('closing a connected tab after delivery reports an unconfirmed result', async () => {
  const bridge = createAppBridge();
  const client = randomUUID();
  bridge.tick({ client, enabled: true, simulation: true });
  const action = appActionSchema.parse({ type: 'workbench.add', name: 'Supply test' });
  const pending = bridge.submit({ action });
  assert.ok(bridge.tick({ client, enabled: true, simulation: true }).job);
  bridge.tick({ client, enabled: false, simulation: true });
  assert.equal((await pending).code, 'unconfirmed');
});

test('a revision for a changed device cannot overwrite a human edit or a fresh app session', () => {
  const revision = createAppRevisions();
  const supply = 'device:supply';
  const previous = revision(supply, { voltage: 5, limit: 0.5 });
  const patch = appActionSchema.parse({ type: 'device.setting', id: 'supply', revision: previous, patch: { limit: 1 } });
  revision('bench:default', { name: 'My bench' });
  assert.equal(revision(supply, { voltage: 5, limit: 0.5 }), previous);
  const latest = revision(supply, { voltage: 8, limit: 0.5 });
  assert.equal(staleRevision(patch.revision, latest).code, 'stale');
  assert.equal(staleRevision(latest, latest), undefined);
  assert.equal(staleRevision(latest, createAppRevisions()(supply, { voltage: 8, limit: 0.5 })).code, 'stale');
});

const siglentScope = scopeProfileForModel('SDS1204X HD');
function scopeSessionFixture(active = [1, 2, 3, 4], initial = 'Arm', mode = 'AUTO') {
  const writes = [];
  let state = initial;
  let source = 'C3';
  const send = async (command, query) => {
    if (query) {
      if (command.endsWith('SWITch?')) return active.includes(Number(command.match(/\d/)[0])) ? 'ON' : 'OFF';
      if (command === ':WAVeform:SOURce?') return source;
      if (command === ':TRIGger:STATus?') return state;
      if (command === ':TRIGger:MODE?') return mode;
      throw Error(command);
    }
    writes.push(command);
    if (command === ':TRIGger:STOP') state = 'Stop';
    else if (command === ':TRIGger:RUN') state = 'Ready';
    else if (command.startsWith(':WAVeform:SOURce ')) source = command.split(' ')[1];
    else throw Error(command);
    return '';
  };
  const read = async () => ({ channel: Number(source[1]), trigger: state, interval: 0.00001, secondsPerDiv: 0.01,
    rate: 1e7, points: 1000000, offset: 0.001, samples: [0, 0.001], scale: 0.002, stats: { peakToPeak: 0.001 } });
  return { send, read, writes };
}

test('示波器自动识别已开通道，四路只冻结一次并恢复，单通道不暂停', async () => {
  const single = scopeSessionFixture([3]);
  const one = scopeCapture(await readScopeGroup(siglentScope, single.send, single.read));
  assert.deepEqual(single.writes, []);
  assert.deepEqual(one.settings.channels, [false, false, true, false]);
  const { send, read, writes } = scopeSessionFixture();
  const frames = await readScopeGroup(siglentScope, send, read);
  assert.deepEqual(frames.map(f => f.channel), [1, 2, 3, 4]);
  assert.ok(frames.every(f => f.trigger === 'Stop'));
  assert.deepEqual(writes, [':TRIGger:STOP', ':WAVeform:SOURce C1', ':WAVeform:SOURce C2',
    ':WAVeform:SOURce C3', ':WAVeform:SOURce C4', ':WAVeform:SOURce C3', ':TRIGger:RUN']);
  assert.deepEqual(scopeCapture(frames).offsets, [0.001, 0.001, 0.001, 0.001]);
  assert.throws(() => scopeCapture([frames[0], { ...frames[1], interval: 1 }]), /TIMEBASE/);
});

test('示波器不重启已停止设备，不抢占单次触发，不拼接运行中的帧', async () => {
  const stopped = scopeSessionFixture([2, 4], 'Stop', 'SINGle');
  const frames = await readScopeGroup(siglentScope, stopped.send, stopped.read);
  assert.deepEqual(scopeCapture(frames).settings.channels, [false, true, false, true]);
  assert.ok(stopped.writes.every(command => command.startsWith(':WAVeform:')));
  const single = scopeSessionFixture([1, 3], 'Ready', 'SINGle');
  await assert.rejects(readScopeGroup(siglentScope, single.send, single.read), /WAIT_FOR_STOP/);
  assert.deepEqual(single.writes, []);
  const none = scopeSessionFixture([]);
  await assert.rejects(readScopeGroup(siglentScope, none.send, none.read), /NO_ACTIVE_CHANNEL/);
  assert.deepEqual(none.writes, []);
  const { send, read, writes } = scopeSessionFixture();
  await assert.rejects(readScopeGroup(siglentScope, send, async () => ({ ...await read(), trigger: 'Arm' })), /CAPTURE_RESUMED/);
  assert.equal(writes.at(-1), ':TRIGger:RUN');
});

test('读帧异常或断开时独立恢复波形源和运行状态，恢复失败必须上报', async () => {
  for (const reason of ['invalid frame', 'SESSION_LOST']) {
    const { send, writes } = scopeSessionFixture();
    await assert.rejects(readScopeGroup(siglentScope, send, async () => { throw Error(reason); }, send), new RegExp(reason));
    assert.deepEqual(writes.slice(-2), [':WAVeform:SOURce C3', ':TRIGger:RUN']);
  }
  const { send, read, writes } = scopeSessionFixture();
  await assert.rejects(readScopeGroup(siglentScope, send, read, async (cmd, query) => {
    if (cmd.startsWith(':WAVeform')) throw Error('dropped');
    return send(cmd, query);
  }), /RESTORE_SOURCE/);
  assert.equal(writes.at(-1), ':TRIGger:RUN');
  await assert.rejects(readScopeGroup(siglentScope, send, read, async (cmd, query) => {
    if (cmd === ':TRIGger:RUN') throw Error('dropped');
    return send(cmd, query);
  }), /RESTORE_RUN/);
});

test('示波器初始化只读，修改通道时只下发被改动的设置并校验枚举', async () => {
  const config = await readScopeConfig(siglentScope, async (cmd, query) => {
    assert.equal(query, true);
    if (cmd.endsWith('SWITch?')) return cmd.includes('1') ? 'ON' : 'OFF';
    if (cmd.endsWith('MODE?')) return 'SINGle';
    if (cmd.endsWith('SOURce?')) return 'C1';
    if (cmd.endsWith('SLOPe?')) return 'RISing';
    if (cmd.endsWith('IMPedance?')) return 'ONEMeg';
    if (cmd.endsWith('COUPling?')) return 'DC';
    if (cmd.endsWith('BWLimit?')) return 'FULL';
    if (cmd.endsWith('INVert?')) return 'OFF';
    if (cmd.endsWith('PROBe?')) return '1.00E+00';
    return cmd.includes('TIMebase') ? '1E-2' : '0.002';
  });
  assert.deepEqual(scopeChanges(siglentScope, config, config), []);
  assert.equal(config.channels[0].impedance, 'ONEMEG');
  for (const [key, value, expected] of [['on',true,'SWITch ON'],['volts',0.005,'SCALe 0.005'],
    ['coupling','AC','COUPling AC'],['bandwidth','20M','BWLimit 20M'],['impedance','FIFTY','IMPedance FIFTY'],
    ['invert','ON','INVert ON'],['probe',10,'PROBe VALue,1.00E+1']]) {
    const edited = structuredClone(config);
    edited.channels[1][key] = value;
    assert.deepEqual(scopeChanges(siglentScope, config, edited), [':CHANnel2:' + expected]);
  }
  assert.throws(() => scopeChanges(siglentScope, config, { ...config, mode: 'UNKNOWN' }));
  assert.throws(() => scopeChanges(siglentScope, config, { ...config, timebase: NaN }));
  const edited = structuredClone(config);
  edited.channels[0].impedance = '100';
  assert.throws(() => scopeChanges(siglentScope, config, edited), /IMPedance/);
});

test('physical scope uses the returned channel and decimated sample interval', () => {
  const frame = { channel: 3, scale: 0.002, offset: 0, secondsPerDiv: 0.01, rate: 1e7, interval: 1e-5,
    points: 1000000, samples: [0.001, -0.001, 0.002], stats: { peakToPeak: 0.003 } };
  const display = scopeDisplay(frame);
  assert.deepEqual(display.channels, [false, false, true, false]);
  assert.deepEqual([...display.traces[2].samples], frame.samples);
  assert.equal(display.scale, 0.002);
  assert.equal(numericLabel(frame.rate, 'Sa/s'), '10 MSa/s');
  assert.equal(numericLabel(frame.scale, 'V/div'), '2 mV/div');
  assert.throws(() => scopeDisplay({ ...frame, interval: 0 }));
  assert.throws(() => scopeDisplay({ ...frame, channel: 0 }));
});

test('generator readback keeps missing parameters empty and rejects the wrong channel', () => {
  const basic = 'C1:BSWV WVTP,SINE,OFST,-0.2V,AMP,1.2V,FRQ,1.5E3HZ';
  assert.deepEqual(generatorReadback(1, basic, 'C1:OUTP OFF,LOAD,HZ'),
    { wave: 'SINE', offset: -0.2, amplitude: 1.2, frequency: 1500, phase: undefined, output: false,
      load: 'HZ', polarity: undefined, duty: undefined, symmetry: undefined, period: undefined, width: undefined,
      high: undefined, low: undefined, maxOutputAmplitude: undefined });
  assert.throws(() => generatorReadback(1, basic, 'C2:OUTP ON'));
  assert.equal(generatorReadback(2, 'C2:BSWV WVTP,DC,OFST,1V', 'C2:OUTP ON').frequency, undefined);
});

test('desktop theme file dialogs honor cancellation, paths and portable theme names', async () => {
  const previous = { window: globalThis.window, isTauri: globalThis.isTauri };
  const calls = [];
  try {
    globalThis.isTauri = true;
    globalThis.window = { __TAURI_INTERNALS__: { invoke: async (command, args) => {
      calls.push([command, args]);
      if (command === 'theme_directory') return 'app/themes';
      if (command === 'open_theme_file') return null;
      return calls.length === 3 ? null : 'other/copy.json';
    } } };
    assert.equal(await themeDirectory(), 'app/themes');
    assert.equal(await openThemeFile(), null);
    const name = uniqueThemeName('台架/蓝', [{ name: '台架/蓝' }]);
    assert.equal(name, '台架/蓝 (2)');
    const contents = encodeTheme({ name, palette: themePalette(defaultAppearance) });
    assert.equal(await saveThemeFile(name, contents), null);
    assert.equal(await saveThemeFile(name, contents), 'other/copy.json');
    assert.deepEqual(calls[2], ['save_theme_file', { filename: 'Zeloc-台架-蓝 (2).json', contents }]);
    assert.equal(decodeTheme(contents).name, name);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

test('themes keep separate appearances and import both complete and legacy palettes', () => {
  const legacy = {
    theme: 'dark', language: 'zh-CN', accent: '#ffffff', background: '#222222',
    cornerShape: 'rounded', fontsByCorner: { rounded: { latinFont: 'Arial' } }, headerWaveform: 'static',
    builtInPalettes: { dark: { accent: '#448899', background: '#dddddd',
      workbench: { layout: { canvas: '#111111' } }, instruments: { dmm: { display: 'nixie' } }, workflow: { trace: '#224466' },
    } },
  };
  const partial = restoreAppearanceSettings({ theme: 'dark', language: 'en' });
  assert.equal(partial.language, 'en');
  assert.equal(partial.background, defaultAppearance.background);
  assert.equal(restoreAppearanceSettings({ themeSettingsVersion: 4 }).accent, defaultAppearance.accent);
  const settings = restoreAppearanceSettings(legacy);
  const dark = resolveAppearance(settings);
  assert.equal(dark.meterReadoutFormat, 'engineering');
  const editedDark = appearancePalette({ ...dark, cornerShape: 'square', headerWaveform: 'cycle' });
  const edited = { ...settings, meterReadoutFormat: 'range', builtInPalettes: { ...settings.builtInPalettes, dark: editedDark } };
  const light = resolveAppearance({ ...edited, theme: 'light' });
  assert.equal(light.cornerShape, 'rounded');
  assert.equal(light.headerWaveform, 'static');
  assert.equal(light.workbench, undefined);
  assert.equal(light.meterReadoutFormat, 'range');
  assert.equal(restoreAppearanceSettings(edited).builtInPalettes.dark.cornerShape, 'square');

  const palette = themePalette(resolveAppearance(edited));
  assert.equal(Object.hasOwn(palette, 'meterReadoutFormat'), false);
  const imported = decodeTheme(encodeTheme({ name: 'Bench', palette }));
  assert.deepEqual(imported.palette, JSON.parse(JSON.stringify(palette)));
  const restored = resolveAppearance({
    ...edited, savedThemes: [{ ...imported, id: 'saved' }], activeThemeId: 'saved',
  });
  assert.equal(colorScheme(restored), 'dark');
  assert.equal(workflowColor(restored, 'trace'), '#224466');
  assert.equal(restored.workbench.layout.canvas, '#111111');
  assert.equal(restored.instruments.dmm.display, 'nixie');
  assert.equal(restored.cornerShape, 'square');
  assert.equal(restored.fontsByCorner.rounded.latinFont, 'Arial');
  assert.equal(restored.meterReadoutFormat, 'range');

  const oldFile = JSON.stringify({ format: 'labdeck.theme', version: 1, name: 'Old',
    palette: { accent: '#aabbcc', background: '#112233' },
  });
  assert.equal(decodeTheme(oldFile, light).palette.cornerShape, 'rounded');
});

test('theme action foreground stays readable on dark, light and middle tone fills', () => {
  assert.equal(contrastText('#682139'), '#ffffff');
  assert.equal(contrastText('#f7e3e5'), '#11232d');
  assert.equal(contrastText('#777777'), '#000000');
});

test('studio themes retain their visual style and scheme when saved, edited or imported', () => {
  const legacy = { theme: 'dark', language: 'zh-CN', accent: '#a6d3ed', background: '#24282c' };
  const settings = restoreAppearanceSettings(legacy);
  assert.equal(settings.studioStyle, 'studio');
  assert.equal(resolveAppearance(settings).themeStyle, 'studio-dark');
  for (const [id, name, scheme, background] of [
    ['studio-dark', 'Deep Black', 'dark', '#08090b'],
    ['studio-light', 'Cool White', 'light', '#e9f1f8'],
  ]) {
    assert.equal(appActionSchema.parse({ type: 'settings.update', revision: 'appearance-fixture', theme: id }).theme, id);
    const preset = resolveAppearance({ ...settings, theme: id });
    assert.equal(preset.background, background);
    assert.equal(preset.themeStyle, id);
    assert.equal(colorScheme(preset), scheme);
    assert.equal(instrumentColor(preset, 'scope', 'screen-bg'), scheme === 'light' ? '#f8fbfd' : '#050608');
    if (scheme === 'dark') assert.equal(preset.workbench.charts.analysis.colors.b, '#ff7a80');
    const edit = appearancePalette({ ...preset, background: '#123456', monoFont: 'Consolas', fontsByCorner: { rounded: { monoFont: 'Cascadia Mono' } } });
    const edited = resolveAppearance({ ...settings, theme: id, builtInPalettes: { ...settings.builtInPalettes, [id]: edit } });
    assert.equal(edited.background, '#123456');
    assert.equal(edited.themeStyle, scheme === 'light' ? 'studio-light' : 'studio-dark');
    const exported = encodeTheme({ name, palette: themePalette(edited) });
    const imported = decodeTheme(exported);
    assert.equal(Object.hasOwn(imported.palette, 'themeStyle'), false);
    assert.equal(imported.palette.baseScheme, scheme);
    const saved = resolveAppearance({ ...settings, savedThemes: [{ ...imported, id: 'saved' }], activeThemeId: 'saved' });
    assert.equal(saved.theme, 'custom');
    assert.equal(saved.themeStyle, id);
    assert.equal(colorScheme(saved), scheme);
    assert.equal(saved.background, '#123456');
    assert.equal(saved.monoFont, 'Consolas');
    assert.equal(saved.fontsByCorner.rounded.monoFont, 'Cascadia Mono');
  }

  assert.throws(() => decodeTheme(encodeTheme({ name: 'Invalid',
    palette: { accent: '#123456', background: '#123456', themeStyle: 'unknown' },
  })), /Invalid Zeloc/);
});

test('default theme matches the supplied v2 palette and retired presets cannot be selected via AI', async () => {
  const file = await readFile(new URL('../src/defaultTheme.json', import.meta.url), 'utf8');
  const settings = restoreAppearanceSettings(defaultAppearance);
  const fresh = resolveAppearance(settings);
  assert.equal(fresh.theme, 'default');
  assert.equal(fresh.background, '#08090b');
  assert.equal(fresh.accent, '#a6d3ed');
  assert.equal(fresh.themeStyle, 'studio-dark');
  assert.equal(fresh.cornerShape, 'rounded');
  assert.equal(fresh.instruments.supply.display, 'matrix');
  assert.equal(fresh.instruments.dmm.readouts.vfd.digits, '#00ffee');
  assert.deepEqual(JSON.parse(encodeTheme({ name: '默认', palette: themePalette(fresh) })), JSON.parse(file));
  assert.equal(decodeTheme(file).palette.fontsByCorner.rounded.chineseFont, 'Maple Mono NF CN');
  const update = theme => appActionSchema.parse({ type: 'settings.update', revision: 'appearance-fixture', theme });
  assert.equal(update('default').theme, 'default');
  for (const theme of ['deepseek', 'claude', 'openai']) {
    assert.throws(() => update(theme));
    assert.equal(restoreAppearanceSettings({ ...settings, theme }).theme, 'default');
    const edited = restoreAppearanceSettings({ ...settings, theme, builtInPalettes: { [theme]: { accent: '#448899', background: '#eeeeee' } } });
    assert.equal(edited.theme, 'custom');
    assert.equal(edited.accent, '#448899');
    assert.deepEqual(edited.builtInPalettes, {});
  }
});

test('custom theme starts from the visible preset or saved copy without modifying its source', () => {
  const settings = restoreAppearanceSettings(defaultAppearance);
  for (const theme of ['light', 'dark', 'studio-light', 'studio-dark', 'default']) {
    const before = chooseTheme(settings, theme);
    const custom = chooseTheme(before, 'custom');
    assert.deepEqual(themePalette(resolveAppearance(custom)), themePalette(resolveAppearance(before)));
    assert.equal(custom.theme, 'custom');
    if (custom.colors) assert.notEqual(custom.colors, resolveAppearance(before).colors);
  }
  const saved = { id: 'x', name: 'x', palette: { background: '#ababab', accent: '#132435', baseScheme: 'light' } };
  const copy = chooseTheme({ ...settings, activeThemeId: 'x', savedThemes: [saved] }, 'custom');
  assert.equal(copy.activeThemeId, undefined);
  assert.equal(copy.accent, saved.palette.accent);
  assert.equal(copy.instruments, undefined);
  assert.equal(resolveAppearance(copy).themeStyle, 'studio-light');
});

test('cool white migration drops copied dark defaults only once and preserves custom colors', () => {
  const old = { ...defaultAppearance, theme: 'studio-light', themeSettingsVersion: 3, studioStyle: 'classic',
    builtInPalettes: { 'studio-light': { accent: '#987654', background: '#ffffff',
      instruments: { dmm: { colors: { 'screen-bg': '#050608', ch1: '#166999' }, readouts: { vfd: { background: '#050608' } } } },
      workbench: { charts: { analysis: { colors: { 'screen-bg': '#050608', a: '#111111' }, trace: { mask: true } } } } } } };
  const migrated = restoreAppearanceSettings(old);
  const active = resolveAppearance(migrated);
  assert.equal(active.theme, 'studio-light');
  assert.equal(active.themeStyle, undefined);
  assert.equal(active.accent, '#987654');
  assert.equal(instrumentColor(active, 'dmm', 'ch1'), '#166999');
  assert.equal(instrumentColor(active, 'dmm', 'screen-bg'), '#f8fbfd');
  assert.notEqual(readoutPalette(active, 'dmm', 'vfd').background, '#050608');
  assert.deepEqual(active.workbench.charts.analysis, { colors: { a: '#111111' }, trace: { mask: true } });
  assert.equal(restoreAppearanceSettings(migrated), migrated);
  assert.equal(old.builtInPalettes['studio-light'].instruments.dmm.colors['screen-bg'], '#050608');
});

test('interface styling stays independent from built-in color themes and saved palettes', () => {
  const legacy = restoreAppearanceSettings({ theme: 'dark', language: 'zh-CN', accent: '#a6d3ed', background: '#24282c',
    savedThemes: [{ id:'saved', name:'Old theme', palette:{themeStyle:'studio-dark',accent:'#abcdef',background:'#111111'} }] });
  for (const [theme, style] of [
    ['light','studio-light'], ['dark','studio-dark'], ['studio-light','studio-light'], ['studio-dark','studio-dark'],
  ]) {
    const selected = resolveAppearance({ ...legacy, theme });
    assert.equal(selected.themeStyle, style);
    const classic = resolveAppearance({ ...legacy, studioStyle:'classic', theme });
    assert.equal(classic.themeStyle, undefined);
    assert.equal(classic.background, selected.background);
  }
  const saved = resolveAppearance({ ...legacy, theme:'dark', activeThemeId:'saved' });
  assert.equal(saved.themeStyle, 'studio-dark');
  assert.equal(saved.background, '#111111');
  assert.equal(Object.hasOwn(legacy.savedThemes[0].palette, 'themeStyle'), false);
});

test('device panel overrides inherit theme fields and survive configuration transfer', () => {
  const dmm = devices.find(({ kind }) => kind === 'dmm');
  const defaults = { theme: 'dark', language: 'zh-CN', accent: '#445566', background: '#112233',
    cursors: { trend: { color: '#78aabb', line: 'dotted' } }, instruments: {
    dmm: { display: 'vfd', colors: { ch1: '#00ff00', 'screen-bg': '#123456' },
      readouts: { nixie: { digits: '#ff5555', unit: '#ff9999' } } },
  } };
  const panelAppearance = { display: 'nixie', trace: 'dots', colors: { ch1: '#00aa00', 'screen-cursor': '#f0e025' },
    readouts: { nixie: { digits: '#ff6600' } } };
  const resolved = resolveInstrumentAppearance(defaults, 'dmm', panelAppearance);
  assert.equal(displayFor(defaults, 'dmm'), 'vfd');
  assert.equal(displayFor(resolved, 'dmm'), 'nixie');
  assert.equal(traceFor(resolved, 'dmm'), 'dots');
  assert.equal(instrumentColor(resolved, 'dmm', 'ch1'), '#00aa00');
  assert.equal(instrumentColor(resolved, 'dmm', 'screen-bg'), '#123456');
  assert.equal(readoutPalette(resolved, 'dmm', 'nixie').unit, '#ff9999');
  assert.equal(readoutPalette(resolved, 'dmm', 'nixie').digits, '#ff6600');
  assert.deepEqual(resolved.cursors.trend, { color: '#f0e025', line: 'dotted' });
  assert.equal(defaults.cursors.trend.color, '#78aabb');
  const changedTheme = resolveInstrumentAppearance({ ...defaults, instruments: { dmm: { display: 'oled' } } }, 'dmm', panelAppearance);
  assert.equal(displayFor(changedTheme, 'dmm'), 'nixie');
  assert.equal(instrumentColor(changedTheme, 'dmm', 'screen-bg'), '#0b1012');

  const panelLayout = { order: ['trend', 'meter', 'terminal'], hidden: ['terminal'], compact: true };
  const config = { kind: 'device', devices: [{ device: { ...dmm, panelAppearance, panelLayout } }] };
  const restored = restoreConfig(decodeConfig(encodeConfig(config), 'device'), [{ device: dmm }], 1);
  assert.notEqual(restored.devices[0].device.id, dmm.id);
  assert.deepEqual(restored.devices[0].device.panelAppearance, panelAppearance);
  assert.deepEqual(restored.devices[0].device.panelLayout, panelLayout);
  assert.deepEqual(resolvePanelLayout('dmm', { ...panelLayout, order: ['trend', 'waveform', 'trend'] }), panelLayout);
  assert.deepEqual(resolvePanelLayout('scope').order, ['waveform', 'acquisition', 'measurements', 'terminal']);
  const invalid = { kind: 'device', devices: [{ device: { ...dmm, panelAppearance: { colors: { ch1: 'invalid' } } } }] };
  assert.throws(() => decodeConfig(encodeConfig(invalid), 'device'));
});

test('instrument panel sizes persist across migrations and sanitize device-specific sections', () => {
  const device = devices.find(({ kind }) => kind === 'scope');
  const defaultLayout = resolvePanelLayout('scope');
  const sized = changePanelSize(defaultLayout, 'waveform', { width: 7, height: 620 });
  assert.deepEqual(sized.sizes, { waveform: { width: 7, height: 620 } });
  const config = { kind: 'device', devices: [{ device: { ...device, panelLayout: sized } }] };
  const decoded = decodeConfig(encodeConfig(config), 'device');
  const restored = restoreConfig(decoded, [{ device }], 1);
  assert.deepEqual(restored.devices[0].device.panelLayout, sized);
  const unsupported = resolvePanelLayout('dmm', { ...sized, sizes: {
    ...sized.sizes, trend: { width: 0, height: 5000 }, meter: { width: 12, height: Number.NaN },
  } });
  assert.deepEqual(unsupported.sizes, { trend: { width: 3, height: 1200 } });
  assert.deepEqual(changePanelSize(sized, 'waveform'), defaultLayout);
});

test('duplicating a widget preserves dimensions and bindings without displacing the original', () => {
  const source = { id: 'curve', type: 'trend', rect: { x: 0, y: 0, width: 8, height: 6 },
    source: { deviceId: 'keithley', field: 'measurement' }, title: 'Voltage' };
  const copy = duplicateWidget(source, 'copy', [source]);
  assert.deepEqual(copy.rect, { x: 0, y: 6, width: 8, height: 6 });
  assert.deepEqual(copy.source, source.source);
  assert.equal(copy.title, source.title);
  const widgets = [source, copy];
  assert.equal(placeWidget(widgets, copy.id, copy.rect), widgets);
  assert.deepEqual(source.rect, { x: 0, y: 0, width: 8, height: 6 });
});

test('math overlay aligns live traces by their own timestamps, retains missing cells and clears locally', () => {
  const settings = { operation: 'overlay' };
  const a = { unit: 'V', timestamps: [1000, 2000, 2500], points: [3, 5, 6].map((value, i) => ({ value, index: i + 1, x: i })) };
  const b = { ...a, timestamps: [1500, 2000, 2000], unit: 'A' };
  const result = overlayData([a, undefined, b], settings);
  assert.equal(result.alignment, 'clock');
  assert.equal(result.origin, 1000);
  assert.equal(result.unit, 'V');
  assert.equal(result.rightAxisUnit, 'A');
  assert.equal(result.traces[1].label, 'C');
  assert.equal(result.traces[1].axis, 'right');
  assert.deepEqual(result.traces[1].points.map((p) => p.x), [0.5, 1, 1]);
  const table = overlayTable(result, ['DMM', '', 'PSU'], 'Readings');
  assert.deepEqual(table.timestamps, [1000, 1500, 2000, 2000, 2500]);
  assert.deepEqual(table.rows, [[3, null], [null, 3], [5, 5], [null, 6], [6, null]]);
  assert.equal(overlayData([a, b], { ...settings, hiddenChannels: [0] }).traces[0].label, 'B');
  assert.equal(overlayData([a, b], settings, 2000).traces[0].points.length, 1);
  assert.equal(a.points.length, 3);
  const record = { ...b, archived: true, timestamps: [4500, 5000, 5500] };
  assert.equal(overlayData([a, record], settings).alignment, 'elapsed');
  assert.equal(overlayData([a, record], settings, 2500, true).traces.length, 0);
  assert.equal(overlayData([a, record], settings, 2500).traces.length, 1);
});

test('math overlay preserves trigger offsets, units, raw readings and partial sources', () => {
  const a = waveformMathSeries(new Float64Array([1, 3, 5]), 1, 2000);
  const b = waveformMathSeries(new Float64Array([2, 3, 4]), 2, 2100);
  const settings = { operation: 'overlay' };
  const data = overlayData([a, b], settings);
  assert.equal(data.alignment, 'trigger');
  assert.deepEqual(data.traces[0].points.map((p) => p.x), [-0.005, 0, 0.005]);
  assert.deepEqual(data.traces[1].points.map((p) => p.x), [-0.01, 0, 0.01]);
  assert.equal(overlayData([a, b], settings, 2000).traces.length, 1);
  const c = { ...b, unit: 'A' };
  const d = { ...b, unit: 'Hz' };
  const scaled = overlayData([a, b, c, d], { ...settings, alignment: 'elapsed' });
  assert.equal(scaled.independent, true);
  assert.deepEqual(scaled.traces[0].points.map((p) => p.value), [0, 50, 100]);
  assert.deepEqual(scaled.traces[0].samples.map((p) => p.value), [1, 3, 5]);
  const table = overlayTable(scaled, ['A', 'B', 'C', 'D'], 'Traces');
  assert.deepEqual(table.offsetsSeconds, [0, 0.005, 0.01, 0.02]);
  assert.deepEqual(table.rows[0], [1, 2, 2, 2]);
  assert.deepEqual(table.units, ['V', 'V', 'A', 'Hz']);
  const indexed = overlayData([a, { ...b, intervalSeconds: undefined }], settings);
  assert.equal(indexed.alignment, 'index');
  assert.deepEqual(overlayTable(indexed, ['A', 'B'], 'Traces').rows, [[1, 2, 1], [3, 3, 2], [5, 4, 3]]);
});

test('math overlay settings, fourth source and record binding survive workbench transfer', () => {
  const device = devices.find(({ kind }) => kind === 'supply');
  const math = { operation: 'overlay', first: { recordId: 'capture', column: 1 },
    second: { widgetId: 'wave', channel: 'CH1' }, third: { widgetId: 'wave', channel: 'CH2' },
    fourth: { device: { deviceId: device.id, field: 'voltage', channel: 'CH1' } },
    hiddenChannels: [1], alignment: 'index', independentScale: true };
  const widget = { id: 'math', type: 'math', rect: { x: 0, y: 0, width: 12, height: 8 }, math };
  const workbench = { id: 'bench', number: 1, widgets: [widget] };
  const config = { kind: 'workbench', devices: [{ device }], workbench };
  const decoded = decodeConfig(encodeConfig(config), 'workbench');
  assert.deepEqual(decoded.workbench.widgets[0].math, math);
  const restored = restoreConfig(decoded, [{ device: { ...device, model: 'Other' } }], 2);
  const copy = restored.workbench.widgets[0].math;
  assert.deepEqual(copy.first, math.first);
  assert.notEqual(copy.fourth.device.deviceId, device.id);
  assert.equal(copy.fourth.device.deviceId, restored.devices[0].device.id);
  assert.deepEqual([...workbenchDeviceUsage(workbench, devices, []).used], [device.id]);
});

test('workbench indicators recognize legacy math inputs and respect the device scope', () => {
  const dmm = devices.find(({ id }) => id === 'keithley');
  const supply = devices.find(({ kind }) => kind === 'supply');
  const legacyColumn = analysisSources(devices).findIndex(({ deviceId }) => deviceId === supply.id);
  const workbench = { id: 'scope-test', number: 1, deviceIds: [dmm.id, supply.id], widgets: [
    { id: 'curve', type: 'analysis', source: { deviceId: dmm.id, field: 'measurement' } },
    { id: 'math', type: 'math', math: { operation: 'mean', first: { widgetId: 'curve', channel: 'column:' + legacyColumn } } },
  ] };
  const usage = workbenchDeviceUsage(workbench, devices, []);
  assert.deepEqual(usage.selected.map(({ id }) => id), workbench.deviceIds);
  assert.deepEqual([...usage.used], workbench.deviceIds);
  assert.deepEqual([...workbenchDeviceUsage({ ...workbench, deviceIds: [dmm.id] }, devices, []).used], [dmm.id]);
  assert.equal(workbenchDeviceUsage({ ...workbench, deviceIds: [] }, devices, []).used.size, 0);
  const savedCurve = { ...workbench, widgets: [{ ...workbench.widgets[0], analysis: { ...defaultAnalysis, source: 'saved:capture' } }, workbench.widgets[1]] };
  assert.equal(workbenchDeviceUsage(savedCurve, devices, [{ id: 'capture', name: 'Capture', columns: ['V'], rows: [[1]] }]).used.size, 0);
});

test('live curve dependencies follow stable comparison, pair and temperature bindings', () => {
  const columns = analysisSources(devices);
  const source = (id) => columns.find(({ deviceId }) => deviceId === id);
  const analysis = { ...defaultAnalysis, view: 'difference', filter: 'temperature',
    comparisonColumns: [liveColumnKey(source('scope'))],
    temperatureColumn: columns.indexOf(source('generator')), temperatureSourceKey: liveColumnKey(source('supply')) };
  const curve = { id: 'curve', type: 'analysis', source: source('keithley'), secondarySource: source('agilent'), analysis };
  const workbench = { id: 'curve-bindings', number: 1, widgets: [curve] };
  assert.deepEqual([...workbenchDeviceUsage(workbench, [...devices].reverse(), []).used],
    ['keithley', 'agilent', 'scope', 'supply']);
  assert.deepEqual([...workbenchDeviceUsage({ ...workbench, deviceIds: ['keithley', 'agilent', 'generator'] }, devices, []).used],
    ['keithley', 'agilent']);
  const ratio = { ...curve, analysis: { ...analysis, view: 'trend', operation: 'ratio' } };
  assert.ok(workbenchDeviceUsage({ ...workbench, widgets: [ratio] }, devices, []).used.has('agilent'));
  const saved = { ...curve, analysis: { ...analysis, source: 'saved:capture', comparisonColumns: ['column:1'] } };
  assert.equal(workbenchDeviceUsage({ ...workbench, widgets: [saved] }, devices,
    [{ id: 'capture', name: 'Capture', columns: ['V', 'B'], rows: [[1, 2]] }]).used.size, 0);
  const legacy = { ...curve, analysis: { ...analysis, temperatureSourceKey: undefined } };
  const changed = setWorkbenchDeviceSelection({ ...workbench, widgets: [legacy] }, devices, ['generator', 'keithley']);
  assert.equal(changed.widgets[0].analysis.temperatureSourceKey, liveColumnKey(source('generator')));
  assert.deepEqual([...workbenchDeviceUsage(changed, [...devices].reverse(), []).used], ['keithley', 'generator']);
});

test('support logs strip free text, device identifiers and unapproved parameters', () => {
  const sample = { id: 'fixture-23', deviceId: 'meter-42', time: 1700000000000, level: 'command', transport: 'LAN',
    source: '192.168.0.1:5025', message: ':SYST:PASS secret-token  →  User replied' };
  const shared = shareableEvent(sample);
  assert.deepEqual(shared, { time: sample.time, level: 'command', transport: 'LAN', source: { key: '仪器', values: undefined },
    message: { key: '命令应答', values: undefined }, channel: 'instrument', context: undefined });
  assert.equal(shareableEvent({ ...sample, transport: 'LAN user@example.com' }).transport, undefined);
  const saved = decodeEventLog(JSON.stringify({ events: [sample] }), sample.time).events[0];
  assert.equal(saved.deviceId, 'meter-42');
  assert.equal(saved.transport, 'LAN');
  assert.doesNotMatch(JSON.stringify(saved), /192\.168|secret-token|User replied|SYST/);
  const structured = shareableEvent({ ...sample, level: 'ok', message: { key: '已加载 {count} 台仪器档案',
    values: { count: 7, other: 'C:\\Users\\foo', extra: 391 } } });
  assert.deepEqual(structured.message.values, { count: 7 });
  assert.doesNotMatch(JSON.stringify(structured), /Users|391/);
});

test('report log metadata is restricted to known channels, actions and bounded diagnostic values', () => {
  const sample = { id: 'event', time: 1800000000000, level: 'error', source: { key: '系统' }, message: { key: '界面异常' } };
  assert.equal(eventLogChannel(sample), 'ui');
  assert.equal(eventLogChannel({ ...sample, source: { key: '工作流' }, message: { key: '节点执行失败。' } }), 'workflow');
  assert.equal(eventLogChannel({ ...sample, channel: 'app' }), 'app');
  assert.equal(logErrorKind(new TypeError('secret-text')), 'TypeError');
  const unsafe = { ...sample, context: { mode: 'physical', operation: 'query', page: 'secret-path',
    elapsedMs: 202.1443, reason: 'timeout', errorKind: 'secret-kind', info: '*IDN?' }, channel: 'instrument' };
  assert.equal(shareableEvent(unsafe).channel, 'instrument');
  assert.deepEqual(JSON.parse(JSON.stringify(shareableEvent(unsafe).context)),
    { mode: 'physical', operation: 'query', elapsedMs: 202.1, reason: 'timeout' });
  assert.equal(shareableEvent({ ...unsafe, source: 'dmm6500' }).context.modelHint, 'DMM6500');
  assert.equal(shareableEvent({ ...unsafe, source: 'DMM6500 serial 42' }).context.modelHint, undefined);
  assert.equal(shareableEvent({ ...sample, context: { elapsedMs: Infinity } }).context, undefined);
  const reopened = decodeEventLog(JSON.stringify({ events: [unsafe] }), sample.time).events[0];
  assert.equal(reopened.channel, 'instrument');
  assert.deepEqual(reopened.context, shareableEvent(unsafe).context);
});

test('persisted logs tolerate damaged data, deduplicate, and discard old or cleared events', () => {
  const now = 1800000000000;
  const stale = now - eventLogRetentionDays * 86400000 - 1;
  const entry = (id, time = now) => ({ id, time, level: 'warning', source: { key: '系统' }, message: { key: '实机通讯失败' } });
  assert.deepEqual(decodeEventLog('{bad json', now).events, []);
  assert.deepEqual(decodeEventLog('null', now).events, []);
  assert.deepEqual(decodeEventLog(JSON.stringify({ clearedAt: now - 10, events: [
    entry('previous-session', stale), entry('cleared', now - 11), entry('new'), entry('new'),
    entry('future', now + 3600000), { ...entry('fake'), source: 25 }, { ...entry('bogus-level'), level: 'unknown' },
    { ...entry('private-device', now - 5), deviceId: 'tcp://user:password@remote.test' },
  ] }), now).events.map(({ id, deviceId }) => [id, deviceId]), [['new', undefined], ['private-device', undefined]]);
  const overflow = Array.from({ length: eventLogLimit + 1 }, (_, i) => entry('id-' + i, now - i));
  assert.equal(decodeEventLog(JSON.stringify({ events: overflow }), now).events.length, eventLogLimit);
  assert.equal(decodeEventLog(JSON.stringify({ events: overflow }), now, 2100).events.length, overflow.length);
  assert.equal(decodeEventLog(JSON.stringify({ events: overflow }), now, 111).events.length, 111);
  assert.equal(normalizeLogLimit(100000), 20000);
  assert.equal(normalizeLogLimit(undefined), eventLogLimit);
});

test('journal protects recent failures from command bursts, including with low disk quota', () => {
  const time = Date.now() - 100;
  const sample = { time, source: { key: '系统' }, message: { key: '实机通讯失败' } };
  const warning = { ...sample, id: 'earlier-trouble', time: time - 2500, level: 'warning' };
  const command = { ...sample, id: 'latest-command', level: 'command', time: time + 1 };
  const logs = Array.from({ length: eventLogLimit - 1 }, (_, index) =>
    ({ ...command, id: 'command-' + index, time: time - index })).concat(warning);
  let contents = JSON.stringify({ clearedAt: 0, events: logs });
  let capacity = eventLogLimit;
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: () => contents,
    setItem: (_key, value) => {
      if (JSON.parse(value).events.length > capacity) throw new DOMException('Storage full', 'QuotaExceededError');
      contents = value;
    },
  } });
  try {
    assert.ok(persistLogEvent(command));
    let saved = decodeEventLog(contents).events;
    assert.equal(saved.length, eventLogLimit);
    assert.equal(saved[0].id, command.id);
    assert.equal(saved.at(-1).id, warning.id);
    capacity = 200;
    assert.ok(persistLogEvent({ ...command, id: 'another-command', time: time + 2 }));
    saved = decodeEventLog(contents).events;
    assert.equal(saved.length, capacity);
    assert.equal(saved[0].id, 'another-command');
    assert.equal(saved.at(-1).id, warning.id);
    contents = JSON.stringify({ clearedAt: time, events: [] });
    assert.ok(persistLogEvent({ ...command, id: 'after-clear-in-same-ms', time }));
    assert.deepEqual(decodeEventLog(contents).events.map(({ id }) => id), ['after-clear-in-same-ms']);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  }
});

test('record calendar groups entries by local day and hour across midnight', () => {
  const times = [new Date(2025, 11, 31, 23, 59), new Date(2026, 0, 1, 0, 0), new Date(2026, 0, 1, 0, 1), new Date(2026, 0, 1, 14)];
  const counts = countRecordsByDate(times.map((date) => ({ started: date.getTime() })));
  assert.equal(counts.get('2025-12-31').hours[23], 1);
  assert.equal(counts.get('2026-01-01').total, 3);
  assert.equal(counts.get('2026-01-01').hours[0], 2);
  assert.equal(counts.get('2026-01-01').hours[14], 1);
  const days = calendarMonthDays('2026-01');
  assert.equal(days.length, 31);
  assert.equal(days[0].day, '2026-01-01');
  assert.equal(days.at(-1).day, '2026-01-31');
  assert.equal(calendarMonthDays('2024-02').at(-1).day, '2024-02-29');
  assert.equal(calendarMonthDays('2026-02').at(-1).day, '2026-02-28');
  assert.equal(recordDensity(0, 3), 0);
  assert.ok(recordDensity(3, 3) > recordDensity(1, 3));
});

test('LabDeck curve CSV retains units, timing, and gaps', () => {
  const table = readSampleCsv('curve.csv', '\uFEFF"sample","time_s","value (V)"\r\n1,0,1\r\n2,0.1,2\r\n3,0.2,\r\n4,0.3,4\r\n');
  assert.deepEqual(table.columns, ['value (V)']);
  assert.deepEqual(table.timestamps, [0, 100, 200, 300]);
  assert.deepEqual(table.rows, [[1], [2], [null], [4]]);
  assert.equal(analysisUnit(table, 'trend', 0, 0), 'V');
  const raw = processSamples(table, defaultAnalysis);
  assert.deepEqual(raw.map(({ index }) => index), [1, 2, 4]);
  assert.equal(spectrumSamples(raw, table.timestamps), undefined);
  const averaged = processSamples(table, { ...defaultAnalysis, filter: 'average', windowSize: 4 });
  assert.deepEqual(averaged.map(({ value }) => value), [1, 1.5, 4]);
});

test('CSV import handles quoted delimiters and the recorder timestamp format', () => {
  const table = readSampleCsv('record.csv', 'timestamp;"voltage,V\n(V)";current_A\r2026-01-01T00:00:00Z;5;0.2\r2026-01-01T00:00:01Z;6;0.3');
  assert.deepEqual(table.columns, ['voltage,V\n(V)', 'current_A', 'timestamp (d)']);
  assert.equal(table.timestamps[1] - table.timestamps[0], 1000);
  assert.equal(analysisUnit(table, 'trend', 1, 0), 'A');
  assert.equal(readSampleCsv('bad.csv', '"unclosed;value\n1;2'), null);
});

test('default workflows migrate clean presets and preserve edited or previously run graphs', () => {
  const fresh = initialWorkflows(devices, [], {});
  assert.deepEqual(fresh.map(flow => flow.template), ['IV 曲线（万用表 + 电源）', '波特图（示波器 + 信号源）']);
  assert.equal(initialWorkflows(devices, fresh, {}), fresh);
  const old = JSON.parse(JSON.stringify([createWorkflow(devices, 'voltage'), { ...createWorkflow(devices, 'bode'), template: 'RC 低通波特图' }]));
  const migrated = initialWorkflows(devices, old, {});
  assert.deepEqual(migrated.map(flow => flow.template), fresh.map(flow => flow.template));
  assert.equal(migrated[1].id, old[1].id);
  const replacement = devices.map(device => ({ ...device, id: 'new-' + device.id }));
  const rebound = initialWorkflows(replacement, old, {});
  assert.equal(rebound.length, 2);
  assert.equal(initialWorkflows(replacement, old, { [old[1].id]: {} })[2], old[1]);
  for (const flow of rebound) assert.equal(workflowIssue(flow, replacement), undefined);
  assert.equal(initialWorkflows(devices, old, { [old[0].id]: {} })[2], old[0]);
  old[0].name = 'my custom setup';
  old[1].nodes[1].data.points = 42;
  const edited = initialWorkflows(devices, old, {});
  assert.deepEqual(edited.slice(2), old);
  assert.equal(initialWorkflows(devices, edited, {}), edited);
  const custom = [createWorkflow(devices)];
  assert.equal(initialWorkflows(devices, custom, {}), custom);
});

test('IV workflow uses supply and meter, plots paired volts/amps, limits current and round-trips records', async () => {
  const action = appActionSchema.parse({ type: 'workflow.add', template: 'iv' });
  const flow = createWorkflow(devices, action.template);
  assert.equal(workflowIssue(flow, devices), undefined);
  for (const missing of ['dmm', 'supply']) assert.ok(workflowIssue(flow, devices.filter(({ kind }) => kind !== missing)));
  const restored = decodeConfig(encodeConfig({ kind: 'workflow', devices: [], workflow: flow }), 'workflow').workflow;
  assert.deepEqual(restored, JSON.parse(JSON.stringify(flow)));
  const node = kind => restored.nodes.find(({ data }) => data.kind === kind).data;
  node('wait').ms = 0;
  const run = await executeWorkflow(restored, devices, new AbortController().signal, () => {});
  assert.equal(run.status, 'completed');
  assert.ok(run.saved);
  assert.equal(run.points.length, 21);
  run.points.forEach((point, i) => {
    assert.equal(point.kind, 'iv');
    assert.equal(point.voltage, i / 4);
    assert.equal(point.current, point.voltage / 100);
  });
  const [record] = decodeRecords(encodeRecords([runRecord(flow.id, 'IV', run)]));
  assert.deepEqual(record.run.points, run.points);
  const table = workflowDatasets(record.run, key => key)[0].read();
  assert.equal(table.xColumn, 0);
  assert.deepEqual(table.units, ['V', 'A']);
  assert.deepEqual(table.rows.at(-1), [5, 0.05]);
  const rows = workflowCsv(run).split('\n').map(line => line.split(',').map(field => field.slice(1, -1)));
  assert.equal(rows.at(-1)[rows[0].indexOf('voltage_V')], '5');
  assert.equal(rows.at(-1)[rows[0].indexOf('current_A')], '0.05');
  node('measure').loadOhms = 0;
  assert.ok(workflowIssue(restored, devices));
  node('measure').loadOhms = 10;
  node('iterate').points = 2;
  const limited = await executeWorkflow(restored, devices, new AbortController().signal, () => {});
  assert.equal(limited.points[1].voltage, 1);
  assert.equal(limited.points[1].current, 0.1);
});

test('RC workflow validates device bindings and produces the expected cutoff', async () => {
  const flow = createWorkflow(devices, 'bode');
  assert.equal(workflowIssue(flow, devices), undefined);
  assert.ok(workflowIssue(flow, devices.filter(({ kind }) => kind !== 'scope')));
  const targetsByEdge = new Map(flow.edges.map(({ id, target }) => [id, target]));
  const traversed = new Set();
  const run = await executeWorkflow(flow, devices, new AbortController().signal, ({ active, incomingEdge }) => {
    if (incomingEdge) {
      assert.equal(targetsByEdge.get(incomingEdge), active);
      traversed.add(incomingEdge);
    }
  });
  assert.equal(run.status, 'completed');
  assert.equal(run.incomingEdge, undefined);
  for (const edge of flow.edges.filter(({ sourceHandle }) => sourceHandle === 'each' || sourceHandle === 'done')) {
    assert.ok(traversed.has(edge.id));
  }
  assert.equal(run.points.length, 21);
  assert.equal(Object.keys(run.captures).length, 21);
  for (const point of run.points) {
    const frame = run.captures[point.captureId];
    assert.equal(frame.frequency, point.frequency);
    assert.equal(frame.reference.length, frame.response.length);
    assert.ok(frame.intervalSeconds > 0);
  }
  assert.ok(run.timings[run.points[0].node].count === 21);
  assert.ok(Math.abs(estimateCutoffHz(run) - 1000) < 5);
  const record = runRecord(flow.id, 'RC', run);
  assert.deepEqual(decodeRecords(encodeRecords([record]))[0], JSON.parse(JSON.stringify(record)));
});

test('typed waveform links preserve control order and power the workflow FFT', async () => {
  const flow = createWorkflow(devices, 'bode');
  const capture = flow.nodes.find(({ data }) => data.kind === 'capture');
  const response = flow.nodes.find(({ data }) => data.kind === 'response');
  assert.ok(workflowConnectionIssue(flow, { source: response.id, target: capture.id }));
  assert.ok(workflowConnectionIssue(flow, { source: capture.id, target: response.id, sourceHandle: 'waveform' }));
  const control = flow.edges.find((edge) => edge.source === capture.id && edge.target === response.id && !edge.sourceHandle);
  const fft = { id: 'fft', position: { x: 650, y: 280 }, data: { kind: 'fft', channel: 'response' } };
  const invalid = { ...flow, edges: flow.edges.filter((edge) => edge.id !== control.id) };
  assert.ok(workflowNodeIssues(invalid, devices).has(capture.id));
  flow.nodes.push(fft);
  flow.nodes.find(({ data }) => data.kind === 'iterate').data.points = 2;
  flow.edges = [...flow.edges.filter((edge) => edge.id !== control.id), { ...control, target: fft.id },
    { id: 'fft-next', source: fft.id, target: response.id },
    { id: 'fft-data', source: capture.id, target: fft.id, sourceHandle: 'waveform', targetHandle: 'waveform' }];
  assert.equal(workflowIssue(flow, devices), undefined);
  const run = await executeWorkflow(flow, devices, new AbortController().signal, () => {});
  assert.equal(run.status, 'completed');
  const spectrum = run.spectra[fft.id];
  assert.equal(spectrum.captureId, run.points.at(-1).captureId);
  const peak = spectrum.bins.reduce((best, bin) => bin.value > best.value ? bin : best);
  assert.equal(peak.x, run.captures[spectrum.captureId].frequency);
  const datasets = workflowDatasets(run, (key) => key);
  const frame = datasets.find(({ id }) => id === 'frame:' + spectrum.captureId).read();
  assert.equal(frame.offsetsSeconds[1], run.captures[spectrum.captureId].intervalSeconds);
  assert.deepEqual(frame.rows[1], [run.captures[spectrum.captureId].reference[1], run.captures[spectrum.captureId].response[1]]);
  const fftRecord = tableRecord('workflow', datasets.find(({ id }) => id === 'fft:' + fft.id).read());
  const [restored] = decodeRecords(encodeRecords([fftRecord]));
  assert.equal(restored.table.xColumn, 0);
  assert.deepEqual(restored.table.rows[1], [spectrum.bins[1].x, spectrum.bins[1].value]);
});

test('generic sequences, explicit sample binding and range results survive export', async () => {
  const flow = createWorkflow(devices, 'voltage');
  const measure = flow.nodes.find(({ data }) => data.kind === 'measure');
  const check = flow.nodes.find(({ data }) => data.kind === 'check');
  const stats = { id: 'stats', position: { x: 0, y: 0 }, data: nodeDefaults('statistics', devices) };
  const work = flow.edges.find(({ source, target, sourceHandle }) => source === measure.id && target === check.id && !sourceHandle);
  measure.data = { ...measure.data, single: true, mode: '电阻' };
  check.data = { ...check.data, min: 995, max: 999 };
  flow.nodes.find(({ data }) => data.kind === 'wait').data.ms = 0;
  flow.nodes.push(stats);
  flow.edges = [...flow.edges.filter(({ target }) => target !== check.id),
    { ...work, target: stats.id },
    { id: 'stats-next', source: stats.id, target: check.id },
    { id: 'samples', source: measure.id, target: stats.id, sourceHandle: 'samples', targetHandle: 'samples' },
    { id: 'limit', source: stats.id, target: check.id, sourceHandle: 'number', targetHandle: 'number' }];
  assert.equal(workflowIssue(flow, devices), undefined);
  const missingSource = { ...flow, edges: flow.edges.filter(({ id }) => id !== 'limit') };
  assert.ok(workflowNodeIssues(missingSource, devices).has(check.id));
  const config = decodeConfig(encodeConfig({ kind: 'workflow', devices: [], workflow: flow }), 'workflow');
  assert.deepEqual(config.workflow, JSON.parse(JSON.stringify(flow)));
  const run = await executeWorkflow(config.workflow, devices, new AbortController().signal, () => {});
  assert.equal(run.status, 'completed');
  assert.equal(run.points[0].unit, 'Ω');
  assert.deepEqual(decodeRecords(encodeRecords([runRecord(flow.id, 'Resistance', run)]))[0].run.points, run.points);
  assert.equal(workflowDatasets(run, (key) => key)[0].read().units[0], 'Ω');
  assert.deepEqual(iterationValues({ ...nodeDefaults('iterate', devices), sequence: 'list', list: '2，4  1' }), [2, 4, 1]);
  assert.deepEqual(iterationValues(nodeDefaults('iterate', devices)), [1, 2, 3]);
});

test('workflow palette only wires nodes when an execution step is selected', () => {
  const flow = createWorkflow(devices);
  const [start, end] = flow.nodes;
  const id = appendWorkflowNode(flow, { kind: 'wait', ms: 10 });
  assert.equal(id.flow.edges, flow.edges);
  assert.deepEqual(workflowRunIssue(id.flow, devices), { node: id.id, reason: '此节点未接入执行路径。' });
  const inserted = appendWorkflowNode(flow, { kind: 'wait', ms: 10 }, undefined, start.id);
  assert.deepEqual(inserted.flow.edges.map(({ source, target }) => [source, target]), [[start.id, inserted.id], [inserted.id, end.id]]);
  assert.equal(workflowRunIssue(inserted.flow, devices), undefined);
  assert.equal(appendWorkflowNode(flow, { kind: 'nextPoint' }, undefined, start.id).flow.edges, flow.edges);
  const bode = createWorkflow(devices, 'bode');
  const loop = bode.nodes.find(({ data }) => data.kind === 'iterate');
  const broken = { ...bode, edges: bode.edges.filter(({ source, sourceHandle }) => source !== loop.id || sourceHandle !== 'each') };
  assert.equal(workflowRunIssue(broken, devices).node, loop.id);
});

test('opening workflow arranges both templates without writing saved positions or reverting edits', () => {
  for (const template of ['iv', 'bode']) {
    const saved = createWorkflow(devices, template);
    saved.nodes.forEach(node => { node.position = { x: -470, y: 220 }; node.reverse = true; });
    const original = structuredClone(saved);
    const placements = workflowPlacements(saved);
    const view = tidyWorkflow(saved, placements);
    assert.deepEqual(saved, original);
    assert.deepEqual(view, tidyWorkflow(saved));
    assert.equal(new Set(view.nodes.map(({ position }) => JSON.stringify(position))).size, saved.nodes.length);
    assert.equal(workflowRunIssue(view, devices), undefined);
    const edited = appendWorkflowNode(saved, { kind: 'wait', ms: 40 }).flow;
    edited.nodes[0] = { ...edited.nodes[0], group: 'custom', breakpoint: true };
    const refreshed = tidyWorkflow(edited, placements);
    assert.deepEqual(refreshed.nodes[0], { ...view.nodes[0], group: 'custom', breakpoint: true });
    assert.deepEqual(refreshed.nodes.at(-1), edited.nodes.at(-1));
    assert.deepEqual(refreshed.edges, edited.edges);
  }
});

test('auto layout preserves execution and routes shared ports without coinciding segments', () => {
  const flow = tidyWorkflow(createWorkflow(devices, 'bode'));
  assert.equal(workflowRunIssue(flow, devices), undefined);
  assert.deepEqual(tidyWorkflow(flow), flow);
  const input = flow.nodes.find(({ data }) => data.kind === 'end');
  const source = flow.nodes.find(({ data }) => data.kind === 'iterate');
  flow.edges.push(
    { id: 'extra-fan-out', source: source.id, sourceHandle: 'done', target: input.id },
    { id: 'extra-fan-in', source: flow.nodes[0].id, target: input.id },
  );
  const routes = routeWorkflowEdges(flow, new Map());
  assert.equal(routes.size, flow.edges.length);
  const spans = [];
  for (const [id, points] of routes) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      if (a.x === b.x && a.y === b.y) continue;
      for (const { id: other, c, d } of spans) {
        if (id === other) continue;
        const cross = (p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
        if (Math.abs(cross(c)) > 1e-6 || Math.abs(cross(d)) > 1e-6) continue;
        const axis = a.x === b.x ? 'y' : 'x';
        assert.ok(Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis])) <=
          Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis])) + 1e-6, `Overlapping edges ${id}, ${other}`);
      }
      spans.push({ id, c: a, d: b });
    }
  }
});

test('workflow validation catches wrong units, loop scope and bypassed data producers', () => {
  const flow = createWorkflow(devices, 'bode');
  const loop = flow.nodes.find(({ data }) => data.kind === 'iterate');
  const generator = flow.nodes.find(({ data }) => data.kind === 'generator');
  loop.data.unit = 'V';
  assert.equal(workflowNodeIssues(flow, devices).get(generator.id), '输入数据的单位与参数不匹配。');
  loop.data.unit = 'Hz';
  const after = flow.edges.find(({ sourceHandle }) => sourceHandle === 'done').target;
  const output = { id: 'voltage', position: { x: 0, y: 0 }, data: { ...nodeDefaults('output', devices), useInput: true } };
  const outLink = { id: 'out-of-scope', source: loop.id, target: output.id, sourceHandle: 'number', targetHandle: 'number' };
  assert.equal(workflowNodeIssues({ ...flow, nodes: [...flow.nodes, output], edges: [...flow.edges, outLink,
    { id: 'after-loop', source: after, target: output.id }] }, devices).get(output.id), '遍历值只能在每轮执行路径中使用。');

  const voltage = createWorkflow(devices, 'voltage');
  const check = voltage.nodes.find(({ data }) => data.kind === 'check');
  voltage.edges.push({ id: 'bypass', source: voltage.nodes[0].id, target: check.id });
  assert.equal(workflowNodeIssues(voltage, devices).get(check.id), '数据来源必须在每条到达路径上先执行。');
});

test('workflow list separators do not create iterations and decision outputs retain legacy aliases', () => {
  const sequence = { ...nodeDefaults('iterate', devices), sequence: 'list', list: '， 12, 0，-4, ' };
  assert.deepEqual(iterationValues(sequence), [12, 0, -4]);
  assert.deepEqual(iterationValues({ ...sequence, list: ', ， ' }), []);

  const flow = createWorkflow(devices, 'voltage');
  const check = flow.nodes.find(({ data }) => data.kind === 'check');
  const success = flow.edges.find(({ source }) => source === check.id);
  success.sourceHandle = null;
  assert.equal(workflowRunIssue(flow, devices), undefined);
  flow.edges.push({ ...success, id: 'duplicate-success', sourceHandle: 'next' });
  assert.deepEqual(workflowRunIssue(flow, devices), { reason: '每个执行输出只能连接一条执行线。', node: check.id });
});

test('a stopped run retains partial data and switches off its simulated outputs', async () => {
  const flow = createWorkflow(devices, 'voltage');
  flow.nodes.find(({ data }) => data.kind === 'wait').data.ms = 0;
  const controller = new AbortController();
  const run = await executeWorkflow(flow, devices, controller.signal, (state) => {
    if (state.points.length) controller.abort();
  });
  assert.equal(run.status, 'stopped');
  assert.equal(run.points.length, 1);
  assert.equal(run.log.at(-1).text.key, '输出关闭');
});

test('debugging stops before a node, steps once, resumes to a breakpoint and aborts while paused', async () => {
  const blank = createWorkflow(devices);
  const start = blank.nodes[0].id;
  const math = appendWorkflowNode(blank, { ...mathDefaults(), expression: '2 + 3', unit: 'V' }, undefined, start);
  const next = appendWorkflowNode(math.flow, { kind: 'wait', ms: 0 }, undefined, math.id);
  next.flow.nodes.find(({ id }) => id === next.id).breakpoint = true;
  const restored = decodeConfig(encodeConfig({ kind: 'workflow', workflow: next.flow, devices: [] }), 'workflow').workflow;
  assert.equal(restored.nodes.find(({ id }) => id === next.id).breakpoint, true);

  const debug = createWorkflowDebugger([next.id]);
  const controller = new AbortController();
  const pauses = [];
  const run = await executeWorkflow(restored, devices, controller.signal, (state) => {
    if (!state.paused) return;
    pauses.push(state.active);
    if (state.active === start) debug.resume(true);
    else if (state.active === math.id) debug.resume(false);
    else controller.abort();
  }, debug);
  assert.deepEqual(pauses, [start, math.id, next.id]);
  assert.equal(run.status, 'stopped');
  assert.equal(run.paused, undefined);
  assert.equal(run.timings[next.id], undefined);
  assert.equal(run.nodeDetails[math.id].output, '5 V');
  assert.deepEqual(decodeRecords(encodeRecords([runRecord(restored.id, 'Debug', run)]))[0].run.nodeDetails,
    JSON.parse(JSON.stringify(run.nodeDetails)));
});

test('record comparison retains gaps and aligns both elapsed and acquisition time', () => {
  const first = { name: 'A', columns: ['V'], rows: [[1], [null], [3]], timestamps: [10000, 11000, 12000] };
  const second = { ...first, name: 'B', timestamps: [11000, 12000, 13000] };
  assert.equal(comparisonAxis(first).unit, 's');
  assert.deepEqual(comparisonPoints(first, 0).map(({ x, index }) => [x, index]), [[0, 1], [2, 3]]);
  const points = comparisonPoints(second, 0, 10000);
  assert.deepEqual(points.map(({ x }) => x), [1, 3]);
  assert.match(comparisonCsv([{ label: 'B', points }], 's', 'V', 10000), /"B","1","1","1970-01-01T00:00:11\.000Z"/);
  assert.deepEqual(zoomTimeWindow({ min: -1, max: 1 }, { min: -2, max: 2 }, 0.5, 0.5), { min: -0.5, max: 0.5 });
});

test('old workbenches keep their widgets when retired cross-chart preferences are removed', () => {
  const entry = { id: 'old', number: 1, analysisWidgetsMigrated: true, statisticsWidgetMigrated: true,
    commandWidgetMigrated: true, mathWidgetsMigrated: true, widgets: [{ id: 'scope', type: 'waveform' }] };
  for (const linkCharts of [false, true]) {
    assert.deepEqual(restoreBuiltInWidgets([{ ...entry, linkCharts }], []), [entry]);
  }
});

test('single-chart zoom respects data bounds and resumes live updates at full scale', () => {
  const window = { min: 10, max: 20 };
  const full = { min: 5, max: 25 };
  assert.equal(visibleTimeWindow(window, 11, 12), window);
  assert.equal(visibleTimeWindow(window, 2, 7), undefined);
  assert.equal(visibleTimeWindow(window, 30, 32), undefined);
  assert.equal(visibleTimeWindow(undefined, 1, 8), undefined);
  assert.deepEqual(zoomTimeWindow(window, full, 0.5, 1.5), { min: 7.5, max: 22.5 });
  assert.equal(zoomTimeWindow(window, full, 0.5, 2), undefined);
  assert.equal(zoomTimeWindow(full, full, 0.5, 1.25), undefined);
});

test('clearing a trend keeps its live source intact and excludes old samples from analysis and exports', () => {
  const original = { name: 'Test', columns: ['V'], rows: [[1], [2], [null], [4]], timestamps: [1000, 2000, 3000, 4000] };
  const cleared = samplesAfter(original, 4000);
  assert.deepEqual([cleared.rows, cleared.timestamps], [[], []]);
  const visible = samplesAfter(original, 2000);
  assert.deepEqual(visible.rows, [[null], [4]]);
  assert.deepEqual(visible.timestamps, [3000, 4000]);
  assert.deepEqual(processSamples(visible, defaultAnalysis), [{ value: 4, x: 2, index: 2 }]);
  assert.equal(samplesAfter(visible, 2000), visible);
  assert.deepEqual(original.rows, [[1], [2], [null], [4]]);
});

test('legacy sweep graphs and MCP sweep overrides remain executable', async () => {
  const legacy = createWorkflow(devices);
  const generator = nodeDefaults('generator', devices).device;
  const scope = nodeDefaults('capture', devices).device;
  legacy.nodes.push({ id: 'sweep', position: { x: 0, y: 0 }, data: {
    kind: 'sweep', device: scope, generator, channel: 'CH1', input: 'CH1', output: 'CH2',
    start: 100, stop: 1000, points: 2, cutoff: 500, amplitude: 2, settle: 0,
  } });
  legacy.edges = [{ id: 'a', source: 'step-0', target: 'sweep' }, { id: 'b', source: 'sweep', target: 'step-1' }];
  const restored = restoreWorkflow(legacy);
  assert.equal(workflowIssue(restored, devices), undefined);
  const legacyRun = await executeWorkflow(restored, devices, new AbortController().signal, () => {});
  assert.equal(legacyRun.points.length, 2);
  assert.ok(legacyRun.points[0].gain < 0);

  const previousTemplate = createWorkflow(devices, 'bode');
  const model = previousTemplate.nodes.find(({ data }) => data.kind === 'math');
  const capture = previousTemplate.nodes.find(({ data }) => data.kind === 'capture');
  previousTemplate.nodes = previousTemplate.nodes.filter(({ id }) => id !== model.id);
  previousTemplate.edges = previousTemplate.edges.filter(({ source }) => source !== model.id)
    .map((edge) => edge.target === model.id ? { ...edge, target: capture.id } : edge);
  previousTemplate.nodes.find(({ data }) => data.kind === 'iterate').data.points = 2;
  previousTemplate.simulation = { rcCutoffHz: 200 };
  const migrated = decodeConfig(encodeConfig({ kind: 'workflow', workflow: previousTemplate, devices: [] }), 'workflow').workflow;
  assert.deepEqual(JSON.parse(JSON.stringify(migrated)), JSON.parse(JSON.stringify(restoreWorkflow(previousTemplate))));
  assert.equal(workflowIssue(migrated, devices), undefined);
  const migratedRun = await executeWorkflow(migrated, devices, new AbortController().signal, () => {});
  assert.ok(Math.abs(migratedRun.points[0].gain + 10 * Math.log10(1.25)) < 1e-10);

  const { runId } = startRun({ workflowId: 'rc-low-pass', sweep: { startHz: 125, stopHz: 2000, points: 3, cutoffHz: 600 } });
  const { flow } = readRun(runId);
  const { data } = flow.nodes.find(({ data }) => data.kind === 'iterate');
  const transfer = flow.nodes.find(({ data }) => data.kind === 'math').data;
  assert.deepEqual([data.start, data.stop, data.points, transfer.parameters], [125, 2000, 3, 'fc = 600']);
  stopRun(runId);
});

test('math expressions calculate reusable numeric values and diagnose invalid formulas', async () => {
  const blank = createWorkflow(devices);
  const numeric = { ...mathDefaults(), expression: 'sqrt(9) + k^2', parameters: 'k = 2', unit: 'V' };
  const example = mathNodeExtension('Setpoint', numeric);
  assert.deepEqual(nodeFromExtension(readExtension(example).manifest.contribution, devices), numeric);
  const first = appendWorkflowNode(blank, numeric, 'Setpoint', blank.nodes[0].id);
  const second = appendWorkflowNode(first.flow, { ...mathDefaults(), expression: 'x * 3' }, undefined, first.id);
  second.flow.edges.push({ id: 'math-data', source: first.id, target: second.id, sourceHandle: 'number', targetHandle: 'number' });
  const flow = decodeConfig(encodeConfig({ kind: 'workflow', workflow: second.flow, devices: [] }), 'workflow').workflow;
  assert.equal(workflowIssue(flow, devices), undefined);
  const run = await executeWorkflow(flow, devices, new AbortController().signal, () => {});
  assert.deepEqual(run.points.map(({ value, unit }) => [value, unit]), [[7, 'V'], [21, 'V']]);
  assert.equal(compileMath({ ...numeric, expression: '-2^2 + 2^3^2' }).evaluate({}), 508);
  assert.throws(() => compileMath({ ...numeric, expression: 'Math.random()' }), /expression/);
  assert.throws(() => compileMath({ ...numeric, expression: 'sqrt(-1)' }).evaluate({}), /math-result/);
  const changed = flow.nodes.find(({ id }) => id === second.id);
  changed.data.expression = 'x + ';
  assert.deepEqual(workflowRunIssue(flow, devices), { node: second.id, reason: '请检查数学表达式。' });
});

test('waveform formulas preserve the reference channel and feed subsequent analysis', async () => {
  const flow = createWorkflow(devices, 'bode');
  flow.nodes.find(({ data }) => data.kind === 'iterate').data.points = 2;
  const source = flow.nodes.find(({ data }) => data.kind === 'capture');
  const response = flow.nodes.find(({ data }) => data.kind === 'response');
  const { flow: updated, id } = appendWorkflowNode(flow, { ...mathDefaults('waveform'), expression: 'x * 0.5' }, undefined, source.id);
  updated.edges = updated.edges.filter(({ targetHandle, target }) => target !== response.id || targetHandle !== 'waveform');
  updated.edges.push(
    { id: 'math-input', source: source.id, target: id, sourceHandle: 'waveform', targetHandle: 'waveform' },
    { id: 'math-output', source: id, target: response.id, sourceHandle: 'waveform', targetHandle: 'waveform' },
  );
  assert.equal(workflowIssue(updated, devices), undefined);
  const run = await executeWorkflow(updated, devices, new AbortController().signal, () => {});
  assert.equal(run.status, 'completed');
  const frame = run.captures[run.points[0].captureId];
  assert.equal(frame.node, id);
  assert.deepEqual(frame.reference, run.captures['1'].reference);
  assert.deepEqual(frame.response, run.captures['1'].response.map((value) => value * 0.5));
});

test('chained sample formulas retain timestamps and survive result archival', async () => {
  const blank = createWorkflow(devices);
  const measurement = appendWorkflowNode(blank,
    { ...nodeDefaults('measure', devices), single: false, seconds: 0.4, interval: 100 }, undefined, blank.nodes[0].id);
  const scaled = appendWorkflowNode(measurement.flow,
    { ...mathDefaults('samples'), expression: 'x * 2', unit: 'mV' }, 'Scaled', measurement.id);
  const summed = appendWorkflowNode(scaled.flow,
    { ...mathDefaults('samples'), expression: 'prev + x' }, 'Sum', scaled.id);
  summed.flow.edges.push(
    { id: 'raw-samples', source: measurement.id, target: scaled.id, sourceHandle: 'samples', targetHandle: 'samples' },
    { id: 'scaled-samples', source: scaled.id, target: summed.id, sourceHandle: 'samples', targetHandle: 'samples' },
  );
  const run = await executeWorkflow(summed.flow, devices, new AbortController().signal, () => {});
  assert.equal(run.status, 'completed');
  const source = run.points.filter(({ node }) => node === measurement.id);
  const output = run.points.filter(({ node }) => node === scaled.id);
  const cumulative = run.points.filter(({ node }) => node === summed.id);
  assert.equal(source.length, 4);
  assert.deepEqual(output.map(({ seconds }) => seconds), source.map(({ seconds }) => seconds));
  assert.deepEqual(output.map(({ value }) => value), source.map(({ voltage }) => voltage * 2));
  let total = 0;
  assert.deepEqual(cumulative.map(({ value }) => value), output.map(({ value }) => total += value));
  assert.ok(cumulative.every(({ unit }) => unit === 'mV'));
  const [record] = decodeRecords(encodeRecords([runRecord(summed.flow.id, 'Sample math', run)]));
  assert.deepEqual(record.run.points, run.points);
  assert.equal(workflowDatasets(record.run, (key) => key).length, 3);

  summed.flow.nodes.find(({ id }) => id === scaled.id).data.expression = '1 / (i - 1)';
  const failed = await executeWorkflow(summed.flow, devices, new AbortController().signal, () => {});
  assert.equal(failed.status, 'failed');
  assert.equal(failed.points.some(({ node }) => node === scaled.id), false);
  assert.doesNotThrow(() => decodeRecords(encodeRecords([runRecord(summed.flow.id, 'Failed math', failed)])));
});

test('zero-amplitude response fails with an archivable diagnostic', async () => {
  const flow = createWorkflow(devices, 'bode');
  flow.nodes.find(({ data }) => data.kind === 'iterate').data.points = 2;
  flow.nodes.find(({ data }) => data.kind === 'math').data.expression = '0';
  const run = await executeWorkflow(flow, devices, new AbortController().signal, () => {});
  assert.equal(run.status, 'failed');
  assert.equal(run.points.length, 0);
  assert.ok(run.log.some(({ text }) => text.key === '幅相计算需要非零的参考和响应幅值。'));
  assert.doesNotThrow(() => decodeRecords(encodeRecords([runRecord(flow.id, 'Zero amplitude', run)])));
});

test('archive preserves waveform timing, units, gaps, and command replies', () => {
  const waveform = tableRecord('device', { name: 'CH1 samples', columns: ['CH1'], units: ['V'],
    rows: [[1], [null], [3]], offsetsSeconds: [0, 0.0001, 0.0002], waveformScale: 0.02,
    markers: [{ at: 0.5, label: 'Edge' }], capturedAt: 1000 }, 1000);
  const commands = { id: 'scpi', kind: 'commands', source: 'device', name: 'SCPI', started: 1000,
    entries: [{ id: 'one', device: 'demo', time: 1000, command: '*IDN?', reply: { response: 'Acme,1', supported: true } }] };
  const [table, log] = decodeRecords(encodeRecords([waveform, commands]));
  assert.deepEqual(table.table.markers, waveform.table.markers);
  assert.equal(table.table.waveformScale, waveform.table.waveformScale);
  assert.deepEqual(recordTable(table).timestamps, [0, 0.1, 0.2]);
  const csv = readSampleCsv('wave.csv', recordCsv(table));
  assert.deepEqual(csv.rows, [[1], [null], [3]]);
  assert.deepEqual(csv.offsetsSeconds, [0, 0.0001, 0.0002]);
  assert.match(recordCsv(tableRecord('imported', csv)), /"time_s"/);
  assert.match(recordCsv(log), /"Acme,1"/);
  assert.deepEqual(log, commands);
  assert.throws(() => decodeRecords(encodeRecords([{ ...waveform, table: { ...waveform.table, rows: [[1, 2]] } }])));
});

test('waveform-only workflow archives keep every capture and its actual sampling interval', () => {
  const wave = { device: 'scope', frequency: 1000, input: 'CH1', output: 'CH2', reference: [1, 2, 3], response: [4, 5, 6] };
  const run = { started: 1000, status: 'completed', completed: [], failedChecks: [], saved: true, points: [], log: [],
    waveforms: { node: wave }, captures: {
      '1': { ...wave, node: 'node', at: 1200, intervalSeconds: 0.000125 },
      '2': { ...wave, node: 'node', at: 1400, intervalSeconds: 0.00025, response: [4, 5, 6, 7] },
    } };
  const record = runRecord('test', 'Two captures', run);
  assert.equal(recordCount(record), 7);
  assert.deepEqual(workflowDatasets(run, (key) => key).map((item) => item.read().offsetsSeconds),
    [[0, 0.000125, 0.00025], [0, 0.00025, 0.0005, 0.00075]]);
  const lines = recordCsv(record).split('\n');
  assert.match(lines[0], /"capture"$/);
  assert.equal(lines.length, 8);
  assert.equal(lines[2], '"node","scope","0.000125","2","5","1"');
  assert.equal(lines[7], '"node","scope","0.00075","","7","2"');
  const legacy = runRecord('test', 'Legacy waveform', { ...run, captures: undefined });
  assert.equal(recordCount(legacy), 3);
  assert.match(recordCsv(legacy).split('\n')[2], /0\.0006666666666666666/);
  assert.doesNotMatch(recordCsv(legacy).split('\n')[0], /"capture"/);

  const imported = readSampleCsv('capture.csv', 'time_s,CH1_V,CH2_V\n0,1,4\n0.000125,,5\n0.00025,3,6');
  assert.deepEqual(imported.columns, ['CH1_V', 'CH2_V']);
  assert.deepEqual(imported.rows, [[1, 4], [null, 5], [3, 6]]);
  assert.deepEqual(imported.offsetsSeconds, [0, 0.000125, 0.00025]);
});

test('browser archive recovery preserves valid records beside damaged entries', () => {
  const saved = JSON.parse(JSON.stringify(tableRecord('device', { name: 'Good reading', columns: ['value'], rows: [[1.25]] }, 1000)));
  assert.deepEqual(restoreRecordEntries([null, { ...saved, table: { ...saved.table, rows: [[1, 2]] } }, saved]),
    [saved]);
  assert.deepEqual(restoreRecordEntries({ invalid: true }), []);
});

test('workbench recording keeps separate columns across DMM function changes', () => {
  const meter = devices.find(({ kind }) => kind === 'dmm');
  const readings = [1, 2].map((time) => ({ time, reference: 5, voltage: 5, current: 0.01, frequency: 1 }));
  const samples = readings.map((reading, index) => ({ reading, scopes: {}, settings: { [meter.id]: {
    CH1: { ...defaultSetting, mode: index ? '直流电流' : '直流电压' },
  } } }));
  const table = analysisTable('bench', [meter], samples, (key) => key, true);
  assert.deepEqual(table.units, ['V', 'A']);
  assert.equal(table.rows[0][1], null);
  assert.equal(table.rows[1][0], null);
  assert.ok(table.rows.every((row) => row.some(Number.isFinite)));
});

test('physical DMM samples feed their bound dashboard and record columns without simulated fallbacks', () => {
  const realMeter = { ...devices.find(({ model }) => model === 'DMM6500'), id: 'physical-meter' };
  const otherMeter = { ...realMeter, id: 'other-meter' };
  const supply = devices.find(({ kind }) => kind === 'supply');
  const settings = { [realMeter.id]: { CH1: { ...defaultSetting, mode: '交流电压' } } };
  function physicalSample(time, physical) {
    return { reading: { time }, settings, scopes: {}, physical };
  }
  function measuredSample(time, functionCode, value, unit, quality = 'ok') {
    return physicalSample(time, { [realMeter.id]: { function: functionCode, value, unit, quality } });
  }
  const samples = [
    measuredSample(1000, 'VOLT:DC', 0.0000123456, 'V'),
    physicalSample(2000, {}),
    measuredSample(3000, 'VOLT:AC', 12, 'V'),
    measuredSample(4000, 'VOLT:AC', -32, 'dBm'),
    measuredSample(5000, 'TEMP', 21, '°C'),
    measuredSample(6000, 'TEMP', 70, '°F'),
    measuredSample(7000, 'TEMP', null, undefined, 'unavailable'),
    measuredSample(8000, 'TEMP', 71, '°F'),
    measuredSample(9000, 'TEMP', null, '°F', 'overload'),
    physicalSample(10000, {}),
    measuredSample(11000, 'TEMP', 295, 'K'),
  ];
  const measurement = { deviceId: realMeter.id, field: 'measurement' };
  const realSeries = scalarSeries(measurement, samples.slice(0, 2));
  assert.equal(realSeries.label, '直流电压');
  assert.equal(realSeries.unit, 'V');
  assert.equal(realSeries.quality, 'unavailable');
  assert.deepEqual(realSeries.points.map(({ value }) => value), [0.0000123456, null]);
  const acSeries = scalarSeries(measurement, samples.slice(0, 4));
  assert.equal(acSeries.label, '交流电压');
  assert.equal(acSeries.unit, 'dBm');
  assert.deepEqual(acSeries.points, [{ time: 4000, value: -32 }]);
  const gapSeries = scalarSeries(measurement, samples.slice(0, 8));
  assert.equal(gapSeries.unit, '°F');
  assert.deepEqual(gapSeries.points.map(({ value }) => value), [70, null, 71]);
  assert.equal(scalarSeries(measurement, samples.slice(0, 9)).quality, 'overload');
  assert.equal(scalarSeries(measurement, samples.slice(0, 10)).quality, 'unavailable');
  const kelvinSeries = scalarSeries(measurement, samples);
  assert.equal(kelvinSeries.label, '温度');
  assert.equal(kelvinSeries.unit, 'K');
  assert.deepEqual(kelvinSeries.points, [{ time: 10000, value: null }, { time: 11000, value: 295 }]);
  assert.ok(scalarSeries({ ...measurement, deviceId: otherMeter.id }, samples).points.every(({ value }) => value === null));
  assert.ok(scalarSeries({ deviceId: supply.id, field: 'voltage', channel: 'CH1' }, samples).points.every(({ value }) => value === null));
  const table = analysisTable('USB capture', [realMeter, otherMeter, supply], samples, (key) => key, true);
  assert.deepEqual(table.sources, Array.from({ length: 6 }, () => ({ ...measurement, channel: undefined })));
  assert.deepEqual(table.units, ['V', 'V', 'dBm', '°C', '°F', 'K']);
  assert.deepEqual(table.rows.map((row) => row.filter((value) => value !== null)),
    [[0.0000123456], [], [12], [-32], [21], [70], [], [71], [], [], [295]]);
  assert.equal(table.rows[5][4], 70);
  assert.equal(table.rows[10][5], 295);
});

test('the scalar workbench recognizes all DMM functions and ignores unrecognized codes', () => {
  const functions = [
    'VOLT:DC', 'VOLT:AC', 'CURR:DC', 'CURR:AC', 'RES', 'FRES', 'FREQ', 'PER', 'DIOD', 'CONT', 'VOLT:DC:RAT', 'TEMP', 'CAP',
  ];
  assert.deepEqual(new Set(functions.map(physicalMeasurementMode)), new Set(Object.keys(measurements)));
  assert.equal(physicalMeasurementMode(' "curr:dc" '), '直流电流');
  assert.equal(physicalMeasurementMode('UNKNOWN'), undefined);
});

test('the workbench uses the meter-reported range while preserving unavailable and simulated ranges', () => {
  const meter = devices.find(({ model }) => model === 'DMM6500');
  const otherMeter = devices.find(({ model }) => model === '34401A');
  const source = { deviceId: meter.id, field: 'measurement' };
  const current = { function: 'CURR:DC', value: 0.00000001, unit: 'A', range: 0.00001, quality: 'ok' };
  const voltage = { function: 'VOLT:DC', value: 0.0000001, unit: 'V', range: 0.1, quality: 'ok' };
  const sample = { reading: { time: 1 }, settings: {}, scopes: {}, physical: { [meter.id]: current, [otherMeter.id]: voltage } };
  const series = scalarSeries(source, [sample]);
  assert.equal(series.unit, 'A');
  assert.deepEqual(numericRange(source, meter, sample, current.value), { label: '量程', limit: current.range });
  assert.deepEqual(numericRange({ ...source, deviceId: otherMeter.id }, otherMeter, sample, voltage.value), { label: '量程', limit: voltage.range });
  assert.equal(meterDisplayRange(meter, sample, current.value), current.range);
  assert.equal(formatPhysicalMeterDisplay(current.value, series.unit, series.precision).unit, 'nA');
  assert.equal(formatPhysicalMeterDisplay(current.value, series.unit, series.precision, current.range, true).unit, 'µA');
  const withReading = (reading) => ({ ...sample, physical: { [meter.id]: reading } });
  for (const range of [undefined, 0, -1, Infinity, NaN]) {
    assert.equal(numericRange(source, meter, withReading({ ...current, range }), current.value), undefined);
  }
  const overload = withReading({ ...current, value: null, range: undefined, quality: 'overload' });
  assert.equal(scalarSeries(source, [sample, overload]).quality, 'overload');
  assert.equal(numericRange(source, meter, overload, null), undefined);
  assert.equal(meterDisplayRange(meter, { ...sample, physical: {} }, null), undefined);
  const simulated = { ...sample, physical: undefined, settings: { [meter.id]: { CH1: { ...defaultSetting, range: 'auto' } } } };
  assert.deepEqual(numericRange(source, meter, simulated, 0.01), { label: '模拟自动量程', limit: 0.1 });
  const continuity = { ...simulated, reading: { time: 1, voltage: 5.00284 },
    settings: { [meter.id]: { CH1: { ...defaultSetting, mode: '通断', range: 0.01 } } } };
  const continuitySeries = scalarSeries(source, [continuity]);
  assert.equal(continuitySeries.unit, 'Ω');
  assert.deepEqual(continuitySeries.points, [{ time: 1, value: 0.24 }]);
  assert.deepEqual(numericRange(source, meter, continuity, 0.24), { label: '量程', limit: 1000 });
});

test('physical trends and recordings keep each reply once and preserve small values on screen', () => {
  const meter = devices.find(({ model }) => model === 'DMM6500');
  const reading = { function: 'CURR:DC', value: -4.847818e-11, unit: 'A', quality: 'ok' };
  const samples = [reading, reading, { ...reading }].map((value, index) => ({
    reading: { time: index * 1000 }, settings: {}, scopes: {}, physical: { [meter.id]: value },
  }));
  const series = scalarSeries({ deviceId: meter.id, field: 'measurement' }, samples);
  assert.deepEqual(series.points.map(({ time }) => time), [0, 2000]);
  assert.deepEqual(analysisTable('USB capture', [meter], samples, (key) => key, true).rows,
    [[reading.value], [null], [reading.value]]);
  assert.deepEqual(formatPhysicalMeterDisplay(reading.value, 'A', series.precision), { value: '-48.47818', unit: 'pA' });
  for (const [value, unit, expected, expectedUnit] of [
    [1.234e-9, 'F', '1.234', 'nF'], [1.234e-6, 's', '1.234', 'µs'], [0.001234, 'V', '1.234', 'mV'],
    [1000, 'Ω', '1', 'kΩ'], [2.5e6, 'Ω', '2.5', 'MΩ'], [1.5e9, 'Hz', '1.5', 'GHz'],
    [0, 'A', '0', 'A'], [0.001, 'V/V', '0.001', 'V/V'], [-12.5, 'dBm', '-12.5', 'dBm'],
    [0.001, '°C', '0.001', '°C'], [1e30, 'Ω', '---', 'GΩ'],
  ]) {
    assert.deepEqual(formatPhysicalMeterDisplay(value, unit, 9), { value: expected, unit: expectedUnit });
  }
  assert.deepEqual(formatPhysicalMeterDisplay(0.000002, 'V', 9, 0.003), { value: '0.002', unit: 'mV' });
  assert.deepEqual(formatPhysicalMeterDisplay(0.00123456, 'V', 9, 10, true), { value: '0.00123456', unit: 'V' });
  assert.deepEqual(formatPhysicalMeterDisplay(-12.123456789, 'V', 9, 10, true), { value: '-12.12345679', unit: 'V' });
  assert.deepEqual(formatPhysicalMeterDisplay(0.00123456, 'V', 9, 0.1, true), { value: '1.2345600', unit: 'mV' });
  assert.deepEqual(formatPhysicalMeterDisplay(9.9999999999, 'V', 9, 1, true), { value: '10.00000000', unit: 'V' });
  assert.deepEqual(formatPhysicalMeterDisplay(0.000054321, 'V', 12, 0, true), { value: '0.000054321', unit: 'V' });
});

test('a physical supply keeps channel values and original units in workbench recordings', () => {
  const supply = devices.find(({ id }) => id === 'supply');
  const meter = devices.find(({ id }) => id === 'keithley');
  const reply = { output: true, channels: { CH1: { voltage: 4.25, current: 0.25, setVoltage: 5, currentLimit: 0.5 },
    CH2: { voltage: 1.2, current: null } } };
  const samples = [reply, undefined].map((reading, index) => ({
    reading: { time: index }, settings: {}, scopes: {}, physical: reading ? { [supply.id]: reading } : {},
  }));
  const which = { deviceId: supply.id, channel: 'CH1' };
  assert.deepEqual(scalarSeries({ ...which, field: 'voltage' }, samples).points.map((point) => point.value), [4.25, null]);
  assert.deepEqual(scalarSeries({ ...which, field: 'power' }, samples).points.map((point) => point.value), [1.0625, null]);
  assert.deepEqual(scalarSeries({ ...which, channel: 'CH2', field: 'current' }, samples).points.map((point) => point.value), [null, null]);
  const table = analysisTable('Serial supply', [supply, meter], samples, (key) => key, true);
  assert.equal(table.sources.length, 6);
  assert.deepEqual(table.units, ['V', 'V', 'A', 'A', 'W', 'W']);
  assert.deepEqual(table.rows, [[4.25, 1.2, 0.25, null, 1.0625, null], [null, null, null, null, null, null]]);
});

test('instrument profiles preserve custom or disabled identity queries in transfers', () => {
  const device = devices.find(({ id }) => id === 'keithley');
  const config = (identityQuery) => ({ kind: 'device', devices: [{ device: { ...device, identityQuery } }] });
  for (const query of [undefined, null, ':SYST:ID?']) {
    const restored = decodeConfig(encodeConfig(config(query)), 'device');
    assert.equal(restored.devices[0].device.identityQuery, query);
  }
  for (const query of ['*RST', '*IDN?;*RST', '*IDN? 1', '*IDN?\nREAD?']) {
    assert.throws(() => decodeConfig(encodeConfig(config(query)), 'device'));
  }
});

test('VISA profiles preserve the backend and resource through configuration transfer', () => {
  const profiles = [
    { device: devices.find(({ id }) => id === 'keithley'),
      connection: { transport: 'USB', protocol: 'usbtmc', resource: 'USB0::0x05E6::0x6500::04710001::INSTR', visaBackend: 'pyvisa-ivi' },
      resource: 'USB0::0x05E6::0x6500::04710001::INSTR' },
    { device: devices.find(({ id }) => id === 'agilent'),
      connection: { transport: 'GPIB', board: 1, primary: 22, secondary: 0, visaBackend: 'system' },
      resource: 'GPIB1::22::0::INSTR' },
    { device: devices.find(({ id }) => id === 'scope'),
      connection: { transport: 'LAN', protocol: 'hislip', host: 'scope.lab', instrument: 'hislip1,4881', port: 5025,
        visaBoard: 2, visaBackend: 'pyvisa-py' }, resource: 'TCPIP2::scope.lab::hislip1,4881::INSTR' },
  ];
  for (const { device, connection, resource } of profiles) {
    const config = { kind: 'device', devices: [{ device: { ...device, transport: connection.transport, connection } }] };
    const imported = restoreConfig(decodeConfig(encodeConfig(config), 'device'), [], 1).devices[0].device;
    assert.deepEqual(imported.connection, connection);
    assert.equal(imported.address, resource);
    assert.deepEqual(instrumentTarget(imported.connection, true).endpoint,
      { mode: 'visa', resource, backend: connection.visaBackend });
  }
});

test('IVI-C device categories partition the thirteen classes and match their settings labels', () => {
  assert.equal(iviClasses.length, 13);
  assert.equal(iviClassesForKind.generic.length, 9);
  assert.deepEqual(Object.values(iviClassesForKind).flat().sort(), [...iviClasses].sort());
  assert.deepEqual(Object.keys(iviClassLabels).sort(), [...iviClasses].sort());
});

test('IVI logical names match normalized USB, GPIB and LAN addresses without crossing endpoints', () => {
  for (const [transport, address, equivalent, other] of [
    ['USB', 'USB0::0x05E6::0x6500::0001::INSTR', 'USB::1510::25856::0001::0::INSTR', 'USB::1510::25856::0001::1::INSTR'],
    ['GPIB', 'GPIB1::2::INSTR', 'GPIB1::2', 'GPIB1::2::3::INSTR'],
    ['LAN', 'TCPIP::Meter.::INSTR', 'TCPIP0::meter::inst0::INSTR', 'TCPIP0::meter::inst1::INSTR'],
    ['LAN', 'TCPIP0::Scope::hislip0::INSTR', 'TCPIP::scope::hislip0,4880::INSTR', 'TCPIP::scope::hislip0,4881::INSTR'],
  ]) {
    const config = connectionDraft(transport, { transport, address });
    assert.equal(matchesIviBinding(config, equivalent), true);
    assert.equal(matchesIviBinding(config, other), false);
    assert.equal(matchesIviBinding(config, 'GPIB0::13::INSTR'), false);
    assert.equal(matchesIviBinding(config, undefined), true);
  }
});

test('AI changes to IVI profiles do not reuse the previous USB address or class on another instrument', async () => {
  const address = 'USB0::1510::25856::OLD::INSTR';
  const device = { id: 'counter', model: 'X', vendor: 'Lab', kind: 'generic', transport: 'USB',
    address, identity: 'Lab,X,OLD,1', commands: [] };
  const original = { ...device, iviClass: 'IviCounter', iviLogicalName: 'oldCounter',
    connection: connectionDraft('USB', device) };
  const saved = [];
  const adapter = createAiWorkspaceAdapter({
    workflowSession: {}, appearanceSettings: {}, chartStyles: {}, devices: [original], profiles: [], models: [],
    deviceSettings: {}, scopeSettings: {}, selectedChannels: {}, samples: [], simulationEnabled: true,
    deviceErrors: new Set(), revisionFor: () => 'v1',
  }, { saveDevice: next => saved.push(next) });
  const other = 'USB0::1510::25856::NEW::INSTR';
  for (const override of [{}, { address: other }, { connection: { ...original.connection, resource: other } },
    { address: other, iviClass: 'IviDigitizer', iviLogicalName: 'newDigi' }]) {
    const result = await adapter.apply(appActionSchema.parse({
      type: 'device.profile', id: device.id, revision: 'v1', profile: { ...device, ...override },
    }), false);
    assert.equal(result.ok, true);
    const next = saved.at(-1);
    const target = override.connection?.resource ?? override.address ?? address;
    assert.equal(connectionAddress(connectionDraft(next.transport, next)), target);
    assert.equal(next.address, target);
    assert.equal(next.iviClass, target === address ? original.iviClass : override.iviClass);
    assert.equal(next.iviLogicalName, target === address ? original.iviLogicalName : override.iviLogicalName);
  }
});

test('IVI profile transfers preserve valid drivers and reject incompatible combinations', () => {
  const meter = { ...devices.find(({ id }) => id === 'keithley'), address: 'USB0::1510::25856::SN::INSTR' };
  const connection = connectionDraft('USB', meter);
  const config = (device) => encodeConfig({ kind: 'device', devices: [{ device }] });
  for (const device of [
    ...Object.entries(iviClassesForKind).flatMap(([kind, classes]) => classes.map(iviClass =>
      ({ ...meter, kind, iviClass, iviLogicalName: 'An IVI logical name' }))),
    { ...meter, iviLogicalName: autoIviDmm6500 },
    { ...meter, model: '34401A', transport: 'GPIB', address: 'GPIB0::12::INSTR', iviLogicalName: 'Bench meter' },
  ]) {
    const imported = restoreConfig(decodeConfig(config(device), 'device'), [], 1).devices[0].device;
    assert.equal(imported.iviLogicalName, device.iviLogicalName);
    assert.equal(imported.iviClass, device.iviClass);
  }
  for (const device of [
    { ...meter, address: 'USB0::0x05E6::0x6510::SN::INSTR', iviLogicalName: autoIviDmm6500 },
    { ...meter, model: 'DAQ6510', iviLogicalName: autoIviDmm6500 },
    { ...meter, connection: { ...connection, visaBackend: 'pyvisa-py' }, iviLogicalName: 'Bench meter' },
    { ...meter, kind: 'supply', iviLogicalName: 'Bench meter' },
    { ...meter, kind: 'scope', iviLogicalName: 'Scope', iviClass: 'IviFgen' },
    { ...meter, kind: 'generic', iviLogicalName: 'Legacy' },
    { ...meter, kind: 'generic', iviLogicalName: 'Scope', iviClass: 'IviScope' },
    { ...meter, kind: 'generic', iviLogicalName: 'Unknown', iviClass: 'IviUnknown' },
    { ...meter, kind: 'generic', iviLogicalName: autoIviDmm6500, iviClass: 'IviDigitizer' },
    { ...meter, kind: 'generic', iviLogicalName: 'Other', iviClass: 'IviDigitizer', connection: { ...connection, visaBackend: 'pyvisa-ivi' } },
    { ...meter, iviClass: 'IviDmm' },
  ]) assert.throws(() => decodeConfig(config(device), 'device'));
});

test('instrument targets preserve legacy USB and normalize equivalent VISA endpoints', () => {
  const resource = 'USB0::0x05E6::0x6500::00000101::INSTR';
  const legacy = connectionDraft('USB', { transport: 'USB', address: resource });
  assert.deepEqual(instrumentTarget(legacy, true).endpoint, { mode: 'usb', resource });
  const alternate = instrumentTarget({ ...legacy, visaBackend: 'pyvisa-py' }, true);
  assert.deepEqual(alternate.endpoint, { mode: 'visa', resource, backend: 'pyvisa-py' });
  assert.equal(alternate.key, instrumentTarget(legacy, true).key);
  const viaSystem = { ...legacy, visaBackend: 'pyvisa-ivi' };
  assert.equal(instrumentTarget(viaSystem, true).key, alternate.key);
  assert.equal(instrumentTarget(viaSystem, false), undefined);
  assert.equal(instrumentTarget({ transport: 'GPIB', board: 0, primary: 7, visaBackend: 'pyvisa-ivi' }, true), undefined);

  const lan = connectionDraft('LAN', { transport: 'LAN', address: 'TCPIP3::Scope.Lab.::INSTR' });
  assert.equal(connectionAddress(lan), 'TCPIP3::Scope.Lab.::inst0::INSTR');
  assert.equal(instrumentTarget(lan, true).key, 'TCPIP3::scope.lab::inst0::INSTR');
  const gateway = { ...lan, instrument: 'gpib0,1' };
  assert.equal(instrumentTarget(gateway, true).key, 'TCPIP3::scope.lab::gpib0,1::INSTR');
  const hislip = { ...lan, protocol: 'hislip', instrument: 'HiSLIP1' };
  assert.equal(instrumentTarget(hislip, true).key,
    instrumentTarget({ ...hislip, host: 'scope.lab', instrument: 'hislip1,4880' }, true).key);
  assert.equal(instrumentTarget({ ...hislip, instrument: 'hislip1,65536' }, true), undefined);
  assert.equal(instrumentTarget(connectionDraft('GPIB', { transport: 'GPIB', address: 'simulation' }), true), undefined);

  const raw = connectionDraft('LAN', { transport: 'LAN', address: 'TCPIP0::[::1]::5025::SOCKET' });
  assert.deepEqual(instrumentTarget(raw, true).endpoint, { mode: 'tcp', host: '::1', port: 5025 });
});

test('configuration transfer keeps references and settings when IDs collide', () => {
  const device = devices.find(({ kind }) => kind === 'supply');
  const commandProfile = { id: 'user:supply', source: 'user', kind: 'supply', name: 'Supply commands',
    aliases: [], connection: {}, commands: [['READ?', 'Read output']], replies: [{ command: 'READ?', response: '7' }] };
  const item = { device: { ...device, commandSet: { mode: 'catalog', profileId: commandProfile.id } },
    channels: { CH1: { ...defaultSetting, voltage: 7 } }, selectedChannel: 'CH1' };
  const source = { deviceId: device.id, channel: 'CH1', field: 'voltage' };
  const widget = { id: 'm1', type: 'math', rect: { x: 0, y: 0, width: 2, height: 2 },
    math: { operation: 'difference', first: { device: source },
      second: { widgetId: 'w1', channel: 'live:' + JSON.stringify([device.id, 'voltage', 'CH1']) } } };
  const layout = { id: 'bench', number: 1, name: '电源联调', linkCharts: true, deviceIds: [device.id], widgets: [widget, { ...widget, id: 'w1', source, secondarySource: source }] };
  const config = { kind: 'workbench', workbench: layout, devices: [item], commandProfiles: [commandProfile], styles: { 'widget:bench:w1': { mask: true } } };
  const parser = decodeConfig(encodeConfig(config), 'workbench');
  const copy = restoreConfig(parser, [{ device }], 2, [{ ...commandProfile, commands: [['OUTP?', 'State']] }]);
  const newId = copy.devices[0].device.id;
  assert.notEqual(newId, device.id);
  assert.equal(copy.devices[0].device.commandSet.profileId, copy.commandProfiles[0].id);
  assert.notEqual(copy.commandProfiles[0].id, commandProfile.id);
  assert.equal(copy.devices[0].channels.CH1.voltage, 7);
  assert.equal(Object.hasOwn(copy.workbench, 'linkCharts'), false);
  assert.equal(copy.workbench.widgets[0].math.first.device.deviceId, newId);
  assert.equal(copy.workbench.widgets[0].math.second.widgetId, 'w1');
  assert.equal(copy.workbench.widgets[0].math.second.channel, 'live:' + JSON.stringify([newId, 'voltage', 'CH1']));
  assert.equal(copy.workbench.widgets[1].source.deviceId, newId);
  assert.equal(copy.workbench.widgets[1].secondarySource.deviceId, newId);
  assert.equal(copy.workbench.name, layout.name);
  assert.deepEqual(copy.workbench.deviceIds, [newId]);
  for (const deviceIds of [undefined, []]) {
    const legacy = decodeConfig(encodeConfig({ ...config, workbench: { ...layout, name: undefined, deviceIds } }), 'workbench');
    const legacyWorkbench = restoreConfig(legacy, [item], 2).workbench;
    assert.equal(legacyWorkbench.name, undefined);
    assert.deepEqual(legacyWorkbench.deviceIds, deviceIds);
  }
  assert.deepEqual(copy.styles[`widget:${copy.workbench.id}:w1`], { mask: true });
  assert.equal(restoreConfig(parser, [item], 2, [commandProfile]).devices.length, 0);
  assert.throws(() => decodeConfig(encodeConfig(config), 'device'));
  assert.throws(() => decodeConfig(encodeConfig({ ...config, workbench: { ...layout, widgets: [widget, widget] } }), 'workbench'));
  const flow = createWorkflow(devices, 'voltage');
  const workflow = decodeConfig(encodeConfig({ ...config, kind: 'workflow', workflow: flow }), 'workflow');
  const restoredFlow = restoreConfig(workflow, [{ device }], 2).workflow;
  assert.notEqual(restoredFlow.id, flow.id);
  assert.deepEqual(JSON.parse(JSON.stringify(restoredFlow.edges)), JSON.parse(JSON.stringify(flow.edges)));
  assert.notEqual(restoredFlow.nodes.find(({ data }) => data.kind === 'output').data.device, device.id);
  assert.equal(restoredFlow.nodes.find(({ data }) => data.kind === 'measure').data.source,
    restoredFlow.nodes.find(({ data }) => data.kind === 'output').data.device);
});

test('curve settings survive configuration transfer and remap live column keys', () => {
  const device = devices.find(({ kind }) => kind === 'supply');
  const source = analysisSources([device])[0];
  const rect = { x: 0, y: 0, width: 6, height: 5 };
  const fft = { size: 1024, window: 'hamming', removeDc: false, maximumHz: '1400' };
  const analysis = { ...defaultAnalysis, fft, filter: 'temperature',
    comparisonColumns: [liveColumnKey(source)], temperatureSourceKey: liveColumnKey(source) };
  const saved = { ...defaultAnalysis, source: 'saved:1', comparisonColumns: ['column:2'] };
  const widgets = [{ id: 'live', rect, type: 'analysis', analysis }, { id: 'saved', rect, type: 'analysis', analysis: saved }];
  const config = { kind: 'workbench', devices: [{ device }], workbench: { id: 'curves', number: 1, widgets } };
  const parsed = decodeConfig(encodeConfig(config), 'workbench');
  assert.deepEqual(parsed.workbench.widgets[0].analysis, analysis);
  const restored = restoreConfig(parsed, [{ device: { ...device, model: 'Other' } }], 2);
  const ids = restored.devices.map(({ device }) => device.id);
  assert.equal(ids.length, 1);
  assert.notEqual(ids[0], device.id);
  const mappedKey = liveColumnKey({ ...source, deviceId: ids[0] });
  const [live, recorded] = restored.workbench.widgets;
  assert.deepEqual(live.analysis.comparisonColumns, [mappedKey]);
  assert.equal(live.analysis.temperatureSourceKey, mappedKey);
  assert.deepEqual(live.analysis.fft, fft);
  assert.deepEqual(recorded.analysis.comparisonColumns, ['column:2']);
  widgets[0].analysis = { ...analysis, comparisonColumns: ['column:0', 'column:1', 'column:2', 'column:3'] };
  assert.throws(() => decodeConfig(encodeConfig(config), 'workbench'));
});

test('local reference imports persist as read-only catalog entries and failures preserve the prior index', async () => {
  const storage = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let writable = true;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => {
      if (!writable) throw new Error('quota');
      storage.set(key, value);
    },
    removeItem: (key) => storage.delete(key),
  } });
  try {
    const index = await readFile(new URL('../src/catalog.generated.json', import.meta.url));
    const builtIn = JSON.parse(index);
    const incoming = builtIn.length ? builtIn : [{
      id: 'tc:Demo', source: 'tc', name: 'Demo', file: 'Demo.txt', kind: 'dmm',
      vendor: 'Demo', model: 'M1', aliases: [['Demo M1', 'DEMO,M1,']], connection: {},
      commands: [['READ?', 'Read', 1]],
    }];
    assert.equal(bundledCommandReferences.length, builtIn.length);
    assert.deepEqual(bundledCommandReferences.map(({ commands }) => commands), builtIn.map(({ commands }) => commands));
    assert.ok(bundledCommandReferences.every(({ source, id }) => catalogSourceGroup(source) === 'builtin' && id.startsWith('reference:')));
    assert.equal(catalogSourceGroup('mit'), 'builtin');
    assert.equal(catalogSourceGroup('user'), 'user');
    assert.equal(catalogSourceGroup('extension'), 'extension');
    assert.deepEqual(loadLocalReferences(), []);
    const sample = incoming.find(({ aliases, commands }) => aliases.length && commands.length);
    const fixture = new File([JSON.stringify([{ ...sample, replies: [{ command: '*IDN?', response: 'mock reply' }] }])], 'sample.json');
    const one = await readLocalReferenceFile(fixture);
    assert.equal(one.result, 'imported');
    assert.equal(one.references.length, 1);
    assert.equal(one.references[0].replies, undefined);
    const imported = await readLocalReferenceFile(new File([JSON.stringify(incoming)], 'catalog.generated.json'));
    assert.equal(imported.result, 'imported');
    assert.equal(imported.references.length, incoming.length);
    assert.ok(imported.references.every(({ source, id }) => source === 'local' && id.startsWith('local:')));
    assert.equal(imported.references.every(isBundledCommandCopy), Boolean(builtIn.length));
    const changed = { ...imported.references[0], commands: [...imported.references[0].commands, ['SPECIAL?', 'Modified']] };
    assert.equal(isBundledCommandCopy(changed), false);
    assert.deepEqual(loadLocalReferences(), imported.references);
    const scopeReference = {
      id: 'scopehal:1', source: 'scopehal', kind: 'scope', name: 'Agilent MSO6034A',
      vendor: 'Agilent', model: 'MSO6034A', aliases: [], connection: { listing: ['exact'] }, commands: [],
    };
    const mixed = await readLocalReferenceFile(new File([JSON.stringify([...incoming, scopeReference])], 'combined.json'));
    assert.equal(mixed.result, 'imported');
    assert.deepEqual(loadLocalReferences().at(-1), {
      ...scopeReference, id: 'local:scopehal:1', source: 'local', referenceSource: 'scopehal',
    });
    assert.equal((await readLocalReferenceFile(new File(['broken'], 'broken.json'))).result, 'invalid');
    assert.equal((await readLocalReferenceFile({ size: 2 * 1024 * 1024 + 1 })).result, 'tooLarge');
    assert.equal((await readLocalReferenceFile(new File([JSON.stringify([sample, sample])], 'duplicate.json'))).result, 'invalid');
    writable = false;
    assert.equal((await readLocalReferenceFile(fixture)).result, 'storage');
    assert.deepEqual(loadLocalReferences(), mixed.references);
    assert.equal(removeLocalReferences(), true);
    assert.deepEqual(loadLocalReferences(), []);
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
});

test('light screens keep axes, waveforms and every readout legible across instrument types', () => {
  const luminance = (hex) => hex.slice(1).match(/../g).reduce((sum, byte, index) => {
    const c = parseInt(byte, 16) / 255;
    return sum + [0.2126, 0.7152, 0.0722][index] * (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  }, 0);
  function checkLightBackground(background, inks) {
    const light = luminance(background);
    assert.ok(light > .75, background);
    for (const ink of inks) assert.ok((light + .05) / (luminance(ink) + .05) >= 4.5, ink + ' on ' + background);
  }
  for (const theme of ['light', 'studio-light']) {
    const appearance = resolveAppearance({ theme, language: 'zh-CN' });
    for (const kind of ['dmm', 'supply', 'scope', 'generator']) {
      const color = (key) => instrumentColor(appearance, kind, key);
      const channels = ['ch1', 'ch2', 'ch3', 'ch4'].map(color);
      assert.equal(new Set(channels).size, 4);
      checkLightBackground(color('screen-bg'), [color('screen-text'), color('screen-muted'), color('screen-cursor'), ...channels]);
      for (const display of ['vfd', 'matrix', 'oled', 'nixie']) {
        const palette = readoutPalette(appearance, kind, display);
        checkLightBackground(palette.background, [palette.digits, palette.unit]);
      }
    }
  }
});
