import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';
import type { MathInput, MathSeries } from './mathData';

type Outputs = Readonly<Record<string, MathSeries>>;
export type MathColumn = { label: string; channel: string; legacyChannel?: string };

export function createMathSources() {
  const values = new Map<string, Outputs>();
  const columns = new Map<string, MathColumn[]>();
  let catalog: ReadonlyMap<string, MathColumn[]> = columns;
  const listeners = new Set<() => void>();
  return {
    get: (id: string, channel?: string) => values.get(id)?.[channel ?? ''],
    catalog: () => catalog,
    setColumns(id: string, names?: MathColumn[]) {
      if (names) columns.set(id, names);
      else columns.delete(id);
      catalog = new Map(columns);
      for (const listener of listeners) listener();
    },
    set(id: string, output?: Outputs) {
      if (output) values.set(id, output);
      else values.delete(id);
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

const empty = createMathSources();
export const MathSourcesContext = createContext(empty);

export function usePublishedMathSource(id: string | undefined, output: Outputs) {
  const sources = useContext(MathSourcesContext);
  useEffect(() => { if (id) sources.set(id, output); }, [sources, id, output]);
  useEffect(() => () => { if (id) sources.set(id); }, [sources, id]);
}

export function useMathSource(input?: MathInput) {
  const sources = useContext(MathSourcesContext);
  return useSyncExternalStore(sources.subscribe, () =>
    input && 'widgetId' in input ? sources.get(input.widgetId, input.channel) : undefined);
}

export function usePublishedMathColumns(id: string | undefined, names: MathColumn[]) {
  const sources = useContext(MathSourcesContext);
  const encoded = JSON.stringify(names);
  useEffect(() => {
    if (!id) return;
    sources.setColumns(id, JSON.parse(encoded) as MathColumn[]);
    return () => sources.setColumns(id);
  }, [sources, id, encoded]);
}

export function useMathColumns() {
  const sources = useContext(MathSourcesContext);
  return useSyncExternalStore(sources.subscribe, sources.catalog);
}
