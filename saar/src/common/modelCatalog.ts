import { runSmaran } from '../smaran/smaranEngine';
import {
  LadderTier,
  ModelFamily,
  PostureMode,
  ShrutiArtifact,
  SmaranArtifact
} from '../types/saar';
import { ByokKeys } from './localStore';
import { CommonProviderClient } from './providerClient';

export type DistillationStage = 'shruti' | 'smaran' | 'mannan';

export interface CatalogModelEntry {
  id: string;
  label: string;
  family: ModelFamily;
  stages: DistillationStage[];
  note: string;
}

export interface StageModelAssignment {
  /** 'deck' follows the active rocker on the deck; otherwise overrides for this stage */
  mode: 'deck' | 'override';
  family: ModelFamily;
  modelId: string;
  customModelId: string;
}

export interface PerStageModelConfig {
  shruti: StageModelAssignment;
  smaran: StageModelAssignment;
  mannan: StageModelAssignment;
}

export const MODEL_CATALOG: CatalogModelEntry[] = [
  {
    id: 'default',
    label: 'Provider Default (Auto)',
    family: 'sarvam',
    stages: ['shruti', 'smaran', 'mannan'],
    note: 'Uses the engine default endpoint'
  },
  {
    id: 'saarika:v2.5',
    label: 'Sarvam Saarika v2.5 (Indic STT)',
    family: 'sarvam',
    stages: ['shruti'],
    note: 'Fast multilingual Indic & Hinglish transcription'
  },
  {
    id: 'saaras:v4',
    label: 'Sarvam Saaras v4 (Speech-to-Text)',
    family: 'sarvam',
    stages: ['shruti'],
    note: 'Next-gen Sarvam speech model'
  },
  {
    id: 'sarvam-m',
    label: 'Sarvam-M (Indic Reasoning)',
    family: 'sarvam',
    stages: ['smaran', 'mannan'],
    note: 'Indic-tuned synthesis & structured notes'
  },
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash (Balanced)',
    family: 'google',
    stages: ['shruti', 'smaran', 'mannan'],
    note: 'Fast multimodal audio + structured synthesis'
  },
  {
    id: 'gemini-2.5-pro',
    label: 'Gemini 2.5 Pro (Deep Synthesis)',
    family: 'google',
    stages: ['shruti', 'smaran', 'mannan'],
    note: 'Highest depth for complex Samwad & Mannan'
  },
  {
    id: 'gemini-2.5-flash-lite',
    label: 'Gemini 2.5 Flash-Lite (Ultra-Fast)',
    family: 'google',
    stages: ['smaran', 'mannan'],
    note: 'Low-latency structuring'
  },
  {
    id: 'whisper-base',
    label: 'Whisper Base (Offline Fast)',
    family: 'local_llama',
    stages: ['shruti'],
    note: 'On-device offline transcription'
  },
  {
    id: 'whisper-small',
    label: 'Whisper Small (Offline Hinglish)',
    family: 'local_llama',
    stages: ['shruti'],
    note: 'Higher offline accuracy for Hinglish'
  }
];

const STAGE_CONFIG_STORAGE_KEY = 'saar_stage_model_config_v1';

const DEFAULT_STAGE_ASSIGNMENT: StageModelAssignment = {
  mode: 'deck',
  family: 'google',
  modelId: 'default',
  customModelId: ''
};

export const DEFAULT_PER_STAGE_CONFIG: PerStageModelConfig = {
  shruti: { ...DEFAULT_STAGE_ASSIGNMENT, family: 'sarvam', modelId: 'saarika:v2.5' },
  smaran: { ...DEFAULT_STAGE_ASSIGNMENT, family: 'google', modelId: 'gemini-2.5-flash' },
  mannan: { ...DEFAULT_STAGE_ASSIGNMENT, family: 'google', modelId: 'gemini-2.5-pro' }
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
} {
  const assignment = stageConfig[stage];
  const effectiveFamily: ModelFamily =
    assignment.mode === 'override' ? assignment.family : deckFamily;

  const isOffline = effectiveFamily === 'local_llama';
  const effectiveTier: LadderTier = isOffline ? 1 : deckTier;
  const apiKey =
    effectiveFamily === 'sarvam'
      ? keys.sarvamApiKey.trim()
      : effectiveFamily === 'google'
      ? keys.googleApiKey.trim()
      : '';

  const chosenModel =
    assignment.customModelId.trim() ||
    (assignment.mode === 'override' ? assignment.modelId : 'default') ||
    'default';

  return {
    family: effectiveFamily,
    tier: effectiveTier,
    modelId: chosenModel,
    apiKey
  };
}

/**
 * Resilient Smaran runner:
 * 1. Runs with the resolved stage model & retry on transient errors.
 * 2. If Sarvam fails and a Google Gemini key is configured, automatically fails over to Gemini.
 * 3. Guarantees a structured fallback reflection if all cloud calls fail so transcripts are never lost.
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
  },
  providerClient: CommonProviderClient
): Promise<SmaranArtifact> {
  const { tier, posture, family, modelId, apiKey, keys } = opts;

  try {
    return await runSmaran(
      shruti,
      {
        tier,
        posture,
        providerConfig: { family, modelId, apiKey }
      },
      providerClient
    );
  } catch (primaryErr) {
    // Retry once with 'default' modelId if a specific model ID rejected the request
    if (modelId !== 'default' && apiKey) {
      try {
        return await runSmaran(
          shruti,
          {
            tier,
            posture,
            providerConfig: { family, modelId: 'default', apiKey }
          },
          providerClient
        );
      } catch {
        // continue to cross-provider failover
      }
    }

    // Failover to Gemini if Sarvam failed and user has a Google key saved
    const googleKey = keys.googleApiKey.trim();
    if (family === 'sarvam' && googleKey) {
      try {
        return await runSmaran(
          shruti,
          {
            tier: 2,
            posture,
            providerConfig: { family: 'google', modelId: 'default', apiKey: googleKey }
          },
          providerClient
        );
      } catch {
        // fall through to offline/deterministic fallback
      }
    }

    // Final safety net: offline tier-1 structured distillation so Smaran never silently drops
    try {
      return await runSmaran(
        shruti,
        {
          tier: 1,
          posture,
          providerConfig: { family: 'local_llama', modelId: 'default', apiKey: '' }
        },
        providerClient
      );
    } catch {
      throw primaryErr;
    }
  }
}
