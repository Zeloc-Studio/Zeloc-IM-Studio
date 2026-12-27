import { randomUUID } from 'node:crypto';
import type { AppBridgeResponse, AppBridgeTick, AppJob, AppReply, AppRequest } from '../src/aiWorkspaceProtocol';
import { appError } from '../src/aiWorkspaceProtocol';

const leaseMs = 8_000;
const jobMs = 10_000;
type Pending = { job: AppJob; delivered: boolean; finish: (reply: AppReply) => void };

export function createAppBridge() {
  let owner: { client: string; lastSeen: number; simulation: boolean } | undefined;
  let pending: Pending | undefined;

  function expire() {
    if (owner && Date.now() - owner.lastSeen >= leaseMs) {
      owner = undefined;
      pending?.finish(pending.delivered
        ? appError('unconfirmed', 'The tab disconnected after delivery. Read back the current state before retrying.')
        : appError('disconnected', 'The app tab disconnected before delivery.'));
    }
  }

  function tick(input: AppBridgeTick): AppBridgeResponse {
    expire();
    if (owner?.client === input.client && pending?.job.id === input.receipt?.id && input.receipt) {
      pending?.finish(input.receipt.reply);
    }
    if (!input.enabled) {
      if (owner?.client === input.client) {
        owner = undefined;
        pending?.finish(pending.delivered
          ? appError('unconfirmed', 'The tab released access after delivery. Read back the current state before retrying.')
          : appError('paused', 'App access was paused in the interface.'));
      }
      return { state: 'off' };
    }
    if (owner && owner.client !== input.client) return { state: 'occupied' };
    owner = { client: input.client, lastSeen: Date.now(), simulation: input.simulation };
    if (!input.simulation) {
      pending?.finish(pending.delivered
        ? appError('unconfirmed', 'Simulation stopped after delivery. Read back the current state before retrying.')
        : appError('simulation_off', 'Turn on simulation in the interface to use app tools.'));
      return { state: 'suspended' };
    }
    if (!pending || pending.delivered) return { state: 'ready' };
    pending.delivered = true;
    return { state: 'ready', job: pending.job };
  }

  function submit(request: AppRequest, signal?: AbortSignal): Promise<AppReply> {
    expire();
    if (!owner) return Promise.resolve(appError('no_app', 'Open the AI preview and enable AI app access in MCP / Skill / CLI.'));
    if (!owner.simulation) return Promise.resolve(appError('simulation_off', 'Turn on simulation in the interface.'));
    if (pending) return Promise.resolve(appError('busy', 'The app is handling another request. Wait for it and read back the affected state.'));
    if (signal?.aborted) return Promise.resolve(appError('cancelled', 'The request was cancelled before delivery.'));
    return new Promise((resolve) => {
      const job: AppJob = { id: randomUUID(), deadline: Date.now() + jobMs, request };
      const finish = (reply: AppReply) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        pending = undefined;
        resolve(reply);
      };
      const cancel = () => {
        // A delivered action must finish before another action can be queued for the same tab.
        if (!pending?.delivered) finish(appError('cancelled', 'The request was cancelled before delivery.'));
      };
      const timer = setTimeout(() => {
        const delivered = pending?.delivered;
        if (delivered) owner = undefined;
        finish(delivered ? appError('unconfirmed', 'Delivery timed out. Read back the current state before retrying.')
          : appError('timeout', 'The app did not receive this request before its deadline.'));
      }, jobMs);
      pending = { job, delivered: false, finish };
      signal?.addEventListener('abort', cancel, { once: true });
    });
  }

  return { tick, submit };
}
