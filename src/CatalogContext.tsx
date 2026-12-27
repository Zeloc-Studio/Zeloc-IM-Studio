import { createContext, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { catalog, catalogModels } from './catalog';
import type { CatalogProfile } from './catalog';
import { extensionProfiles } from './extensions';
import type { InstalledExtension } from './extensions';
import { loadLocalReferences, readLocalReferenceFile, removeLocalReferences } from './localCatalog';
import type { LocalCatalogImportResult, LocalCatalogProfile } from './localCatalog';

const CatalogContext = createContext<{
  profiles: CatalogProfile[];
  models: ReturnType<typeof catalogModels>;
  save: (profile: CatalogProfile) => void;
  localReferences: LocalCatalogProfile[];
  importLocalReferences: (file: File) => Promise<LocalCatalogImportResult>;
  clearLocalReferences: () => boolean;
}>({
  profiles: catalog,
  models: catalogModels(catalog),
  save: (_profile: CatalogProfile) => {},
  localReferences: [],
  importLocalReferences: async () => 'storage',
  clearLocalReferences: () => false,
});

export function CatalogProvider({ custom, extensions, save, children }: {
  custom: CatalogProfile[]; extensions: InstalledExtension[]; save: (profile: CatalogProfile) => void; children: ReactNode;
}) {
  const profiles = useMemo(() => [...custom, ...catalog, ...extensionProfiles(extensions)], [custom, extensions]);
  const models = useMemo(() => catalogModels(profiles), [profiles]);
  const [localReferences, setLocalReferences] = useState(loadLocalReferences);
  async function importLocalReferences(file: File) {
    const imported = await readLocalReferenceFile(file);
    if (imported.result === 'imported') setLocalReferences(imported.references);
    return imported.result;
  }
  function clearLocalReferences() {
    if (!removeLocalReferences()) return false;
    setLocalReferences([]);
    return true;
  }
  return <CatalogContext.Provider value={{ profiles, models, save, localReferences, importLocalReferences, clearLocalReferences }}>{children}</CatalogContext.Provider>;
}

export const useCatalog = () => useContext(CatalogContext);
