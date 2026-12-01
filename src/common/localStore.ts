import { Preferences } from '@capacitor/preferences';
import { SaarVaultState } from '../types/saar';

const VAULT_KEY = 'sutra_saar_vault_v1';

export const EMPTY_VAULT_STATE: SaarVaultState = {
  audios: [],
  pdfs: [],
  shrutis: [],
  smarans: [],
  mannans: []
};

export async function loadVaultState(): Promise<SaarVaultState> {
  try {
    const { value } = await Preferences.get({ key: VAULT_KEY });
    if (!value) return { ...EMPTY_VAULT_STATE };
    const parsed = JSON.parse(value) as Partial<SaarVaultState>;
    return {
      audios: parsed.audios ?? [],
      pdfs: parsed.pdfs ?? [],
      shrutis: parsed.shrutis ?? [],
      smarans: parsed.smarans ?? [],
      mannans: parsed.mannans ?? []
    };
  } catch {
    return { ...EMPTY_VAULT_STATE };
  }
}

export async function saveVaultState(state: SaarVaultState): Promise<void> {
  await Preferences.set({
    key: VAULT_KEY,
    value: JSON.stringify(state)
  });
}

export async function clearVaultState(): Promise<void> {
  await Preferences.remove({ key: VAULT_KEY });
}
