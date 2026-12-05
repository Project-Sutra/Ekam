import {
  CatalogModel,
  createYantraEnvelope,
  ModelCapability,
  StorageLocation,
  YantraAuth,
  YantraEnvelope,
  YantraModelAPI,
  YantraRegistry,
  YantraStorage,
} from '@project-yantra/yantra-sdk';

export const SAAR_APP_ID = 'saar';

export interface SaarStageDef {
  id: '01_shruti' | '02_smaran' | '03_mannan' | '04_translation';
  label: string;
  capability: ModelCapability;
}

export const SAAR_STAGES: SaarStageDef[] = [
  { id: '01_shruti', label: '01 · Shruti (Transcription)', capability: 'transcription' },
  { id: '02_smaran', label: '02 · Smaran (Reflection)', capability: 'reflection' },
  { id: '03_mannan', label: '03 · Mannan / Manthan (Synthesis)', capability: 'synthesis' },
  { id: '04_translation', label: '04 · Translation', capability: 'translation' },
];

const STORAGE_LOC_KEY = 'saar_yantra_storage_loc_v1';

export const yantraAuth = new YantraAuth();
export const yantraStorage = new YantraStorage(yantraAuth);
export const yantraRegistry = new YantraRegistry();
export const yantraModelApi = new YantraModelAPI(yantraRegistry);

export function loadStorageLocation(): StorageLocation {
  try {
    const raw = localStorage.getItem(STORAGE_LOC_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StorageLocation;
      if (parsed.target && parsed.folderName) return parsed;
    }
  } catch {
    // ignore storage read error
  }
  return { target: 'local', folderName: 'YantraVault' };
}

export function saveStorageLocation(loc: StorageLocation): void {
  localStorage.setItem(
    STORAGE_LOC_KEY,
    JSON.stringify({
      target: loc.target,
      folderName: loc.folderName.trim() || 'YantraVault',
    })
  );
}

/**
 * Returns the provider keys currently unlocked in YantraRegistry
 * so Saar's Shruti, Smaran, and Mannan pipelines use them automatically.
 */
export function getSaarProviderKeys(): { sarvamApiKey: string; googleApiKey: string } {
  return {
    sarvamApiKey: yantraRegistry.getProviderKey('sarvam'),
    googleApiKey: yantraRegistry.getProviderKey('gemini'),
  };
}

/**
 * Returns all models enabled by the user for a given Saar stage.
 */
export function getEnabledModelsForStage(stageId: SaarStageDef['id']): CatalogModel[] {
  return yantraRegistry.getFunctionModels(SAAR_APP_ID, stageId);
}

/**
 * Unified text translation via YantraModelAPI.
 */
export async function translateSaarText(
  text: string,
  targetLanguage: string,
  preferredModelId?: string
): Promise<string> {
  const enabled = getEnabledModelsForStage('04_translation');
  const modelId = preferredModelId || enabled[0]?.id || 'sarvam-translate';
  return yantraModelApi.translate({
    modelCatalogId: modelId,
    text,
    targetLanguage,
  });
}

/**
 * Wraps any Saar artifact in a standardized YantraEnvelope for cross-app handoff (e.g., Sutramandal).
 */
export function createSaarEnvelope<T>(
  title: string,
  kind: 'transcript' | 'reflection' | 'synthesis' | 'mindmap',
  payload: T,
  targetApp = 'sutramandal'
): YantraEnvelope<T> {
  return createYantraEnvelope({
    sourceApp: SAAR_APP_ID,
    targetApp,
    kind,
    title,
    payload,
  });
}
