import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Preferences } from '@capacitor/preferences';
import { Share } from '@capacitor/share';
import { AudioRecordItem, SaarVaultState } from '../types/saar';

const VAULT_KEY = 'sutra_saar_vault_v2';
const LEGACY_VAULT_KEY = 'sutra_saar_vault_v1';
const AUDIO_DIR = 'saar_audio';

export const EMPTY_VAULT_STATE: SaarVaultState = {
  audios: [],
  pdfs: [],
  shrutis: [],
  smarans: [],
  mannans: []
};

function sanitizeForPreferences(state: SaarVaultState): SaarVaultState {
  return {
    ...state,
    audios: state.audios.map((a) => ({
      ...a,
      dataUrlOrBlobUrl: a.sourceKind === 'sim' ? a.dataUrlOrBlobUrl : undefined
    }))
  };
}

export async function loadVaultState(): Promise<SaarVaultState> {
  try {
    await Preferences.remove({ key: LEGACY_VAULT_KEY }).catch(() => {});
    const { value } = await Preferences.get({ key: VAULT_KEY });
    if (!value) return { ...EMPTY_VAULT_STATE };
    const parsed = JSON.parse(value) as Partial<SaarVaultState>;
    return {
      audios: Array.isArray(parsed.audios) ? parsed.audios : [],
      pdfs: Array.isArray(parsed.pdfs) ? parsed.pdfs : [],
      shrutis: Array.isArray(parsed.shrutis) ? parsed.shrutis : [],
      smarans: Array.isArray(parsed.smarans) ? parsed.smarans : [],
      mannans: Array.isArray(parsed.mannans) ? parsed.mannans : []
    };
  } catch {
    return { ...EMPTY_VAULT_STATE };
  }
}

export async function saveVaultState(state: SaarVaultState): Promise<void> {
  const safeState = sanitizeForPreferences(state);
  await Preferences.set({
    key: VAULT_KEY,
    value: JSON.stringify(safeState)
  });
}

export async function saveAudioFileToDisk(
  audioId: string,
  fileName: string,
  base64Data: string
): Promise<string | undefined> {
  if (!Capacitor.isNativePlatform()) {
    return undefined;
  }
  const safeExt = (fileName.split('.').pop() || 'bin').replace(/[^a-zA-Z0-9]/g, '').slice(0, 6);
  const path = `${AUDIO_DIR}/${audioId}.${safeExt}`;
  await Filesystem.writeFile({
    path,
    data: base64Data,
    directory: Directory.Data,
    recursive: true
  });
  return path;
}

export async function resolveAudioPlaybackUrl(audio: AudioRecordItem): Promise<string | null> {
  if (audio.dataUrlOrBlobUrl) {
    return audio.dataUrlOrBlobUrl;
  }
  if (audio.storagePath && Capacitor.isNativePlatform()) {
    try {
      const { uri } = await Filesystem.getUri({
        path: audio.storagePath,
        directory: Directory.Data
      });
      return Capacitor.convertFileSrc(uri);
    } catch {
      return null;
    }
  }
  return null;
}

export async function deleteAudioFileFromDisk(storagePath?: string): Promise<void> {
  if (!storagePath || !Capacitor.isNativePlatform()) return;
  await Filesystem.deleteFile({
    path: storagePath,
    directory: Directory.Data
  }).catch(() => {});
}

export async function clearVaultState(): Promise<void> {
  await Preferences.remove({ key: VAULT_KEY }).catch(() => {});
  await Preferences.remove({ key: LEGACY_VAULT_KEY }).catch(() => {});
  if (Capacitor.isNativePlatform()) {
    await Filesystem.rmdir({
      path: AUDIO_DIR,
      directory: Directory.Data,
      recursive: true
    }).catch(() => {});
  }
}

/**
 * Exports Markdown via Android/iOS native Share sheet (writes to Directory.Cache,
 * which needs zero storage permissions and works on Android 11–16).
 * Falls back to standard file download in desktop/mobile browsers.
 */
export async function exportMarkdownFile(fileName: string, content: string): Promise<string> {
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');

  if (Capacitor.isNativePlatform()) {
    await Filesystem.writeFile({
      path: safeName,
      data: content,
      directory: Directory.Cache,
      encoding: Encoding.UTF8
    });
    const { uri } = await Filesystem.getUri({
      path: safeName,
      directory: Directory.Cache
    });
    await Share.share({
      title: safeName,
      files: [uri],
      dialogTitle: 'Save or Share Saar Output'
    });
    return `Opened share/save sheet for ${safeName}`;
  }

  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return `Downloaded ${safeName}`;
}
