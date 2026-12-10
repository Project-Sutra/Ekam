import {
  createYantraEnvelope,
  RegistryModel,
  StorageLocation,
  YantraEnvelope,
  YantraModelAPI,
} from '@project-yantra/yantra-sdk';
import { saarAuth, saarStorage, saarVault } from './saarSdkClient';

export const SAAR_APP_ID = 'saar';

export type SaarStageId = '01_shruti' | '02_smaran' | '03_mannan' | '04_translation';

export const SAAR_STAGES: { id: SaarStageId; label: string }[] = [
  { id: '01_shruti', label: '01 · Shruti (Audio / Transcription)' },
  { id: '02_smaran', label: '02 · Smaran (Reflection)' },
  { id: '03_mannan', label: '03 · Mannan / Manthan (Synthesis)' },
  { id: '04_translation', label: '04 · Translation' },
];

const STORAGE_LOC_KEY = 'saar_yantra_storage_loc_v2';

// Unified singletons shared across SaarApp, YantraKeyringPanel, and CollaborationBar
export const yantraAuth = saarAuth;
export const yantraStorage = saarStorage;
export const yantraRegistry = saarVault;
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
 * Returns ONLY runnable models for a Saar stage: strict intersection of
 * (Selected in this Workspace) ∩ (Has saved API key in unlocked Key Vault, or Local).
 * Never falls back to unkeyed or unselected catalog models.
 */
export function getModelsForSaarStage(stageId: SaarStageId): RegistryModel[] {
  return yantraRegistry.getFunctionModels(SAAR_APP_ID, stageId);
}

export function getSaarProviderKeys(): { sarvamApiKey: string; googleApiKey: string } {
  return {
    sarvamApiKey: yantraRegistry.getProviderKey('sarvam'),
    googleApiKey: yantraRegistry.getProviderKey('google') || yantraRegistry.getProviderKey('gemini'),
  };
}

export async function runSaarTranscribe(
  modelCatalogId: string,
  audioBlob: Blob,
  fileName?: string,
  languageCode?: string,
  signal?: AbortSignal
): Promise<string> {
  const check = yantraRegistry.isModelRunnable(modelCatalogId);
  if (!check.ok) {
    throw new Error(check.message || `Model "${modelCatalogId}" is not runnable.`);
  }
  return yantraModelApi.transcribe({ modelCatalogId, audioBlob, fileName, languageCode, signal });
}

export async function runSaarGenerate(
  modelCatalogId: string,
  systemPrompt: string,
  userPrompt: string,
  signal?: AbortSignal
): Promise<string> {
  const check = yantraRegistry.isModelRunnable(modelCatalogId);
  if (!check.ok) {
    throw new Error(check.message || `Model "${modelCatalogId}" is not runnable.`);
  }
  return yantraModelApi.generate({ modelCatalogId, systemPrompt, userPrompt, signal });
}

export async function translateSaarText(
  text: string,
  targetLanguage: string,
  preferredModelId?: string,
  signal?: AbortSignal
): Promise<string> {
  const candidates = getModelsForSaarStage('04_translation');
  const modelId = preferredModelId || candidates[0]?.id || '';
  if (!modelId) {
    throw new Error('No keyed translation model is selected. Open Keys to select a model and add its API key.');
  }
  const check = yantraRegistry.isModelRunnable(modelId);
  if (!check.ok) {
    throw new Error(check.message || `Translation model "${modelId}" is not runnable.`);
  }
  return yantraModelApi.translate({ modelCatalogId: modelId, text, targetLanguage, signal });
}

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
