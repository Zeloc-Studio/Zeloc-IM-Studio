import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { defaultDevices as devices } from '../src/defaultDevices';
import { outputLimits } from '../src/model';
import { bodeTemplate, createStabilityWorkflow, createWorkflow, ivTemplate, workflowIssue } from '../src/workflow';
import { executeWorkflow } from '../src/workflowRunner';
import { estimateCutoffHz } from '../src/workflowData';
import type { AiRun } from '../src/workflowData';
import type { AiRunItem } from '../src/aiConnection';

const frequency = z.number().min(1).max(outputLimits.generator.frequency * 1000);
export const workflows = [
  { id: 'voltage-stability', name: '电压稳定性', description: 'Sample simulated DC voltage, calculate mean and maximum deviation, and check stability.' },
  { id: 'iv-curve', name: ivTemplate, description: 'Sweep 0 to 5 V with a simulated supply and measure current through 100 ohms using a DMM.' },
  { id: 'rc-low-pass', name: bodeTemplate, description: 'Sweep frequency and measure gain and phase using a simulated generator and scope.' },
  { id: 'supply-voltage', name: '电源电压趋势', description: 'Apply simulated supply output and sample DC voltage with a simulated DMM.' },
] as const;

export const startInput = {
  workflowId: z.enum(['iv-curve', 'rc-low-pass', 'supply-voltage', 'voltage-stability']),
  sweep: z.strictObject({
    startHz: frequency.optional(),
    stopHz: frequency.optional(),
    points: z.number().int().min(2).max(200).optional(),
    cutoffHz: frequency.optional().describe('Simulated RC model parameter in Hz. The reported estimate comes from sampled gain.'),
  }).optional().describe('Optional settings for the RC low-pass template. Default sweep: 100 to 10000 Hz, 21 points.'),
};

type StartInput = z.infer<z.ZodObject<typeof startInput>>;
type Session = AiRun & { controller: AbortController };
const history = new Map<string, Session>();
const historyLimit = 20;
const serviceId = randomUUID();
let revision = 0;
let activeRun: Session | undefined;

export function runsEtag(selected: string | null) {
  // A restart also changes the cache tag, even if the new process reaches the same revision.
  return '"' + serviceId + ':' + revision + ':' + encodeURIComponent(selected ?? '') + '"';
}

function runItem({ runId, flow, result }: AiRun): AiRunItem {
  return { runId, template: flow.template, started: result.started, status: result.status };
}

export function runSummary(run: AiRun) {
  const { flow, result } = run;
  return {
    ...runItem(run),
    completedNodes: result.completed.length, totalNodes: flow.nodes.length, sampleCount: result.points.length,
    cutoffHz: estimateCutoffHz(result),
  };
}

export function listRuns() {
  return Array.from(history.values(), runSummary).reverse();
}

export function listRunItems() {
  return Array.from(history.values(), runItem).reverse();
}

export function readRun(runId: string): AiRun | undefined {
  const session = history.get(runId);
  if (session) {
    const { flow, result } = session;
    return { runId, flow, result };
  }
}

export function startRun({ workflowId, sweep }: StartInput) {
  if (activeRun) throw new Error('Simulation is busy with run ' + activeRun.runId + '. Query or stop that run before starting another.');
  if (workflowId !== 'rc-low-pass' && sweep) throw new Error('Sweep settings apply to rc-low-pass.');
  const flow = workflowId === 'voltage-stability' ? createStabilityWorkflow(devices) : createWorkflow(devices, workflowId === 'rc-low-pass' ? 'bode' : workflowId === 'iv-curve' ? 'iv' : 'voltage');
  if (sweep) {
    for (const { data } of flow.nodes) {
      if (data.kind === 'iterate') {
        data.start = sweep.startHz ?? data.start;
        data.stop = sweep.stopHz ?? data.stop;
        data.points = sweep.points ?? data.points;
        if (data.stop <= data.start) throw new Error('The stop frequency must be higher than the start frequency.');
      }
    }
    const model = flow.nodes.find(({ data }) => data.kind === 'math' && data.mode === 'transfer')?.data;
    if (sweep.cutoffHz !== undefined && model?.kind === 'math') model.parameters = 'fc = ' + sweep.cutoffHz;
  }
  if (workflowIssue(flow, devices)) throw new Error('Invalid workflow settings. The stop frequency must be higher than the start frequency.');

  const session: Session = {
    runId: randomUUID(), flow, controller: new AbortController(),
    result: { started: Date.now(), status: 'running', completed: [], failedChecks: [], points: [], log: [], saved: false },
  };
  activeRun = session;
  history.set(session.runId, session);
  if (history.size > historyLimit) history.delete(history.keys().next().value!);

  void executeWorkflow(flow, devices, session.controller.signal, (snapshot) => {
    session.result = snapshot;
    revision++;
  })
    .catch((error) => {
      session.result = { ...session.result, active: undefined, status: 'failed' };
      revision++;
      console.error(error);
    })
    .finally(() => { activeRun = undefined; });
  return runSummary(session);
}

export function stopRun(runId: string) {
  const session = history.get(runId);
  if (!session) throw new Error('Unknown run ID.');
  if (session.result.status === 'running') session.controller.abort();
  return { runId, status: session.result.status, stopRequested: session.controller.signal.aborted };
}
