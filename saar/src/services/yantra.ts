import {
  YantraVault,
  LocalVaultAdapter,
  GoogleDriveVaultAdapter,
  OneDriveVaultAdapter,
  YantraKeyring,
  createSubqSavantPreset,
  buildSafeChatPayload,
  YantraTranslator,
  YANTRA_LANGUAGES,
  type KeyringModelProfile,
  type ChatCompletionInput,
  type TranslationResponse,
  type YantraResult,
} from '@project-yantra/yantra-sdk';

export const SAAR_PRODUCT_ID = 'saar';

export type SaarStage = '01_shruti' | '02_smaran' | '03_mannan' | 'manthan' | 'translation';

// Singleton instances for Saar
let activeVault = new YantraVault(new LocalVaultAdapter('saar_yantra_vault'), 'YantraVault');
export const saarKeyring = new YantraKeyring();
export const saarTranslator = new YantraTranslator();

export { YANTRA_LANGUAGES };

/**
 * Switch Saar's active vault between Local, Google Drive, and OneDrive.
 */
export function useLocalVault() {
  activeVault = new YantraVault(new LocalVaultAdapter('saar_yantra_vault'), 'YantraVault');
  return activeVault;
}

export function useGoogleDriveVault(getAccessToken: () => Promise<string>, folderName = 'YantraVault') {
  activeVault = new YantraVault(new GoogleDriveVaultAdapter(getAccessToken), folderName);
  return activeVault;
}

export function useOneDriveVault(getAccessToken: () => Promise<string>, folderName = 'YantraVault') {
  activeVault = new YantraVault(new OneDriveVaultAdapter(getAccessToken), folderName);
  return activeVault;
}

export function getActiveVault(): YantraVault {
  return activeVault;
}

/**
 * Load & decrypt the shared YantraKeyring from the active vault.
 */
export function unlockSaarKeyring(passphrase: string) {
  return saarKeyring.loadFromVault(activeVault, passphrase);
}

/**
 * Encrypt & sync the shared YantraKeyring back to the active vault.
 */
export function syncSaarKeyring(passphrase: string) {
  return saarKeyring.saveToVault(activeVault, passphrase);
}

/**
 * Pre-wires SubQ Savant (4M context) and assigns it to Saar's long-context stages
 * (03 · MANNAN and Manthan).
 */
export function configureSubqSavantForSaar(
  apiKey: string,
  modelId: 'subq-savant-1.4' | 'subq-savant-latest' = 'subq-savant-1.4'
): KeyringModelProfile {
  const profile = createSubqSavantPreset({ apiKey, modelId });
  saarKeyring.upsertProfile(profile);
  saarKeyring.assignModel(SAAR_PRODUCT_ID, '03_mannan', profile.id);
  saarKeyring.assignModel(SAAR_PRODUCT_ID, 'manthan', profile.id);
  return profile;
}

/**
 * Resolves the assigned model profile for a given Saar stage.
 */
export function getSaarModel(stage: SaarStage): KeyringModelProfile | undefined {
  return saarKeyring.resolveModel(SAAR_PRODUCT_ID, stage);
}

/**
 * Runs an OpenAI-compatible / SubQ Savant chat completion for a Saar stage
 * with all profile guardrails (temperature, max_tokens, store: false) enforced.
 */
export async function runSaarSynthesis(
  stage: '03_mannan' | 'manthan',
  input: ChatCompletionInput
): Promise<YantraResult<string>> {
  const profile = getSaarModel(stage);
  if (!profile) {
    return {
      ok: false,
      error: { code: 'MODEL_NOT_ASSIGNED', message: `No model assigned for Saar stage "${stage}".` },
    };
  }

  try {
    const base = profile.baseUrl.replace(/\/+$/, '');
    const payload = buildSafeChatPayload(profile, input);

    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${profile.apiKey}`,
      },
      body: JSON.stringify(payload),
    });

    const json = await res.json();
    if (!res.ok) {
      return {
        ok: false,
        error: {
          code: 'SYNTHESIS_FAILED',
          message: json.error?.message || `HTTP ${res.status}`,
          cause: json,
        },
      };
    }

    const content = json.choices?.[0]?.message?.content ?? '';
    return { ok: true, data: String(content) };
  } catch (cause) {
    return {
      ok: false,
      error: {
        code: 'SYNTHESIS_NETWORK_ERROR',
        message: cause instanceof Error ? cause.message : 'Synthesis request failed.',
        cause,
      },
    };
  }
}

/**
 * Translates Saar transcript or reflection text into the user's working language
 * using the model assigned to Saar's `translation` stage.
 */
export async function translateSaarText(
  text: string,
  targetLanguage: string,
  sourceLanguage?: string
): Promise<YantraResult<TranslationResponse>> {
  const profile = getSaarModel('translation');
  if (!profile) {
    return {
      ok: false,
      error: { code: 'TRANSLATION_MODEL_NOT_ASSIGNED', message: 'No model assigned for Saar translation.' },
    };
  }

  return saarTranslator.translate(profile, {
    text,
    targetLanguage,
    sourceLanguage,
    preserveFormatting: true,
    domainHint: 'spoken reflection transcript',
  });
}
