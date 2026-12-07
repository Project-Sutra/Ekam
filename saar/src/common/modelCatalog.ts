import { runSmaran } from '../smaran/smaranEngine';
import {
  EffortTier,
  LadderTier,
  ModelFamily,
  PostureMode,
  ShrutiArtifact,
  SmaranArtifact
} from '../types/saar';
import { ByokKeys } from './localStore';
import { CommonProviderClient } from './providerClient';

export const YANTRA_KOSH_CATALOG_URL =
  'https://project-yantra.github.io/yantra-kosh/catalog.json';

const KOSH_CACHE_KEY = 'yantra_kosh_catalog_cache_v1';
const STAGE_CONFIG_STORAGE_KEY = 'saar_stage_model_config_v2';
const DYNAMIC_KEYS_STORAGE_KEY = 'saar_dynamic_provider_keys_v1';

export type DistillationStage = 'shruti' | 'smaran' | 'mannan';

export interface KoshModel {
  id: string;
  name: string;
  family?: string;
  capabilities?: string[];
  tiers?: EffortTier[];
  active?: boolean;
}

export interface KoshProvider {
  id: string;
  name: string;
  baseUrl: string;
  authHeader?: string;
  authPrefix?: string;
  notes?: string;
  models: KoshModel[];
}

export interface KoshCatalog {
  schemaVersion: string;
  updatedAt: string | null;
  providers: KoshProvider[];
  categories?: Record<string, unknown>;
}

export interface CatalogModelEntry {
  id: string;
  label: string;
  family: ModelFamily;
  providerName: string;
  baseUrl: string;
  authHeader: string;
  authPrefix: string;
  stages: DistillationStage[];
  tiers: EffortTier[];
  note: string;
}

export interface StageModelSlot {
  family: ModelFamily;
  modelId: string;
  effortTier?: EffortTier;
}

export interface StageModelAssignment {
  mode: 'deck' | 'override';
  family: ModelFamily;
  modelId: string;
  customModelId: string;
  effortTier?: EffortTier;
  /** Up to 3 peer models configured for this stage */
  slots?: StageModelSlot[];
}

export interface PerStageModelConfig {
  shruti: StageModelAssignment;
  smaran: StageModelAssignment;
  mannan: StageModelAssignment;
}

/** Populated dynamically from Yantra Kosh — zero hardcoded models */
export const MODEL_CATALOG: CatalogModelEntry[] = [];

const EMPTY_CATALOG: KoshCatalog = {
  schemaVersion: '1.0.0',
  updatedAt: null,
  providers: [],
  categories: {}
};

function mapCapabilitiesToStages(caps: string[] = []): DistillationStage[] {
  const stages = new Set<DistillationStage>();
  if (caps.includes('audio') || caps.includes('transcription')) {
    stages.add('shruti');
  }
  if (caps.includes('chat') || caps.includes('reasoning') || caps.length === 0) {
    stages.add('smaran');
    stages.add('mannan');
  }
  return Array.from(stages);
}

function hydrateModelCatalogArray(catalog: KoshCatalog): void {
  MODEL_CATALOG.length = 0;
  for (const prov of catalog.providers || []) {
    for (const m of prov.models || []) {
      if (m.active === false) continue;
      MODEL_CATALOG.push({
        id: m.id,
        label: `${prov.name} · ${m.name}`,
        family: prov.id,
        providerName: prov.name,
        baseUrl: prov.baseUrl,
        authHeader: prov.authHeader || 'Authorization',
        authPrefix: prov.authPrefix ?? 'Bearer',
        stages: mapCapabilitiesToStages(m.capabilities),
        tiers: m.tiers || [],
        note: m.family ? `${m.family} · ${(m.capabilities || []).join(', ')}` : (m.capabilities || []).join(', ')
      });
    }
  }
}

export function getCachedKoshCatalog(): KoshCatalog {
  try {
    const raw = window.localStorage.getItem(KOSH_CACHE_KEY);
    if (!raw) return EMPTY_CATALOG;
    const parsed = JSON.parse(raw) as KoshCatalog;
    if (Array.isArray(parsed.providers)) {
      hydrateModelCatalogArray(parsed);
      return parsed;
    }
  } catch {
    // ignore corrupt cache
  }
  return EMPTY_CATALOG;
}

export async function fetchYantraKoshCatalog(forceRefresh = false): Promise<KoshCatalog> {
  const url = forceRefresh
    ? `${YANTRA_KOSH_CATALOG_URL}?t=${Date.now()}`
    : YANTRA_KOSH_CATALOG_URL;

  try {
    const res = await fetch(url, { cache: forceRefresh ? 'no-store' : 'default' });
    if (!res.ok) {
      throw new Error(`Yantra Kosh fetch failed (${res.status})`);
    }
    const catalog = (await res.json()) as KoshCatalog;
    if (!Array.isArray(catalog.providers)) {
      throw new Error('Invalid Yantra Kosh catalog format');
    }
    window.localStorage.setItem(KOSH_CACHE_KEY, JSON.stringify(catalog));
    hydrateModelCatalogArray(catalog);
    return catalog;
  } catch (err) {
    const cached = getCachedKoshCatalog();
    if (cached.providers.length > 0) {
      return cached;
    }
    throw err;
  }
}

export function resolveProviderFromKosh(providerId: string): KoshProvider | undefined {
  const catalog = getCachedKoshCatalog();
  const target = providerId.toLowerCase().trim();
  return catalog.providers.find(
    (p) => p.id.toLowerCase() === target || p.name.toLowerCase() === target
  );
}

// Hydrate synchronously from cache on module load, then refresh in background
if (typeof window !== 'undefined') {
  getCachedKoshCatalog();
  fetchYantraKoshCatalog(false).catch(() => {});
}

const EMPTY_STAGE_ASSIGNMENT: StageModelAssignment = {
  mode: 'override',
  family: '',
  modelId: '',
  customModelId: '',
  slots: []
};

export const DEFAULT_PER_STAGE_CONFIG: PerStageModelConfig = {
  shruti: { ...EMPTY_STAGE_ASSIGNMENT, slots: [] },
  smaran: { ...EMPTY_STAGE_ASSIGNMENT, slots: [] },
  mannan: { ...EMPTY_STAGE_ASSIGNMENT, slots: [] }
};

export function loadPerStageModelConfig(): PerStageModelConfig {
  try {
    const raw = window.localStorage.getItem(STAGE_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_PER_STAGE_CONFIG;
    const parsed = JSON.parse(raw) as Partial<PerStageModelConfig>;
    return {
      shruti: { ...DEFAULT_PER_STAGE_CONFIG.shruti, ...(parsed.shruti || {}) },
      smaran: { ...DEFAULT_PER_STAGE_CONFIG.smaran, ...(parsed.smaran || {}) },
      mannan: { ...DEFAULT_PER_STAGE_CONFIG.mannan, ...(parsed.mannan || {}) }
    };
  } catch {
    return DEFAULT_PER_STAGE_CONFIG;
  }
}

export function savePerStageModelConfig(cfg: PerStageModelConfig): void {
  try {
    window.localStorage.setItem(STAGE_CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

export function loadDynamicProviderKeys(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(DYNAMIC_KEYS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveDynamicProviderKey(providerId: string, apiKey: string): void {
  const all = loadDynamicProviderKeys();
  if (apiKey.trim()) {
    all[providerId] = apiKey.trim();
  } else {
    delete all[providerId];
  }
  window.localStorage.setItem(DYNAMIC_KEYS_STORAGE_KEY, JSON.stringify(all));
}

function resolveApiKeyForProvider(providerId: string, keys: ByokKeys): string {
  const dynamic = loadDynamicProviderKeys();
  if (dynamic[providerId]?.trim()) return dynamic[providerId].trim();

  const lower = providerId.toLowerCase();
  if (lower === 'sarvam' && keys.sarvamApiKey?.trim()) return keys.sarvamApiKey.trim();
  if (lower === 'google' && keys.googleApiKey?.trim()) return keys.googleApiKey.trim();
  return '';
}

export function resolveStageExecution(
  stage: DistillationStage,
  deckFamily: ModelFamily,
  deckTier: LadderTier,
  keys: ByokKeys,
  stageConfig: PerStageModelConfig
): {
  family: ModelFamily;
  tier: LadderTier;
  modelId: string;
  apiKey: string;
  baseUrl?: string;
  authHeader?: string;
  authPrefix?: string;
  effortTier?: EffortTier;
} {
  const assignment = stageConfig[stage];
  const effectiveFamily: ModelFamily =
    assignment.mode === 'override' && assignment.family ? assignment.family : deckFamily;

  const isOffline = effectiveFamily === 'local_llama';
  const effectiveTier: LadderTier = isOffline ? 1 : deckTier;
  const apiKey = isOffline ? '' : resolveApiKeyForProvider(effectiveFamily, keys);

  const chosenModel = (
    assignment.customModelId?.trim() ||
    assignment.modelId?.trim() ||
    ''
  );

  const provider = resolveProviderFromKosh(effectiveFamily);

  return {
    family: effectiveFamily,
    tier: effectiveTier,
    modelId: chosenModel,
    apiKey,
    baseUrl: provider?.baseUrl,
    authHeader: provider?.authHeader,
    authPrefix: provider?.authPrefix,
    effortTier: assignment.effortTier
  };
}

/**
 * Direct Smaran runner — executes the exact selected model with zero silent fallbacks.
 */
export async function runSmaranResilient(
  shruti: ShrutiArtifact,
  opts: {
    tier: LadderTier;
    posture: PostureMode;
    family: ModelFamily;
    modelId: string;
    apiKey: string;
    keys: ByokKeys;
    baseUrl?: string;
    authHeader?: string;
    authPrefix?: string;
    effortTier?: EffortTier;
  },
  providerClient: CommonProviderClient
): Promise<SmaranArtifact> {
  const { tier, posture, family, modelId, apiKey, baseUrl, authHeader, authPrefix, effortTier } = opts;

  if (tier === 2) {
    if (!family || !modelId || modelId === 'default') {
      throw new Error('No model selected for Smaran. Choose a model from Yantra Kosh in Settings.');
    }
    if (!apiKey.trim()) {
      throw new Error(`No API key saved in Vault for provider "${family}".`);
    }
  }

  return runSmaran(
    shruti,
    {
      tier,
      posture,
      providerConfig: {
        family,
        modelId,
        apiKey,
        baseUrl,
        authHeader,
        authPrefix,
        effortTier
      }
    },
    providerClient
  );
}