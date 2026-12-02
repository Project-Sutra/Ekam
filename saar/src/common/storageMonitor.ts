import { SaarVaultState } from '../types/saar';
import { deleteAudioFileFromDisk } from './localStore';

export type RagLevel = 'green' | 'amber' | 'red';

export interface StorageRagStatus {
  level: RagLevel;
  usedBytes: number;
  limitBytes: number;
  percent: number;
  label: string;
  reclaimableAudioBytes: number;
  reclaimableTapeCount: number;
}

const VAULT_CAP_STORAGE_KEY = 'saar_vault_soft_cap_mb_v1';
export const DEFAULT_VAULT_CAP_MB = 500;
export const KSHAN_USABLE_FLASH_BYTES = 13 * 1024 * 1024; // 13.0 MB usable LittleFS on 16 MB SPI NOR

export function loadVaultCapMb(): number {
  try {
    const raw = window.localStorage.getItem(VAULT_CAP_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= 50 && parsed <= 10000) {
      return Math.round(parsed);
    }
  } catch {
    // ignore
  }
  return DEFAULT_VAULT_CAP_MB;
}

export function saveVaultCapMb(capMb: number): number {
  const clamped = Math.max(50, Math.min(10000, Math.round(capMb || DEFAULT_VAULT_CAP_MB)));
  try {
    window.localStorage.setItem(VAULT_CAP_STORAGE_KEY, String(clamped));
  } catch {
    // ignore
  }
  return clamped;
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function computeRagLevel(
  usedBytes: number,
  limitBytes: number,
  amberThreshold = 0.7,
  redThreshold = 0.85
): RagLevel {
  if (limitBytes <= 0) return 'green';
  const ratio = usedBytes / limitBytes;
  if (ratio >= redThreshold) return 'red';
  if (ratio >= amberThreshold) return 'amber';
  return 'green';
}

export async function evaluateVaultStorageRag(
  vault: SaarVaultState,
  capMb: number
): Promise<StorageRagStatus> {
  const audioBytes = vault.audios.reduce((sum, a) => sum + (a.sizeBytes || 0), 0);
  const textBytes =
    vault.shrutis.reduce((sum, s) => sum + (s.transcript?.length || 0) * 2, 0) +
    vault.smarans.reduce((sum, s) => sum + (s.summary?.length || 0) * 2, 0) +
    vault.mannans.reduce((sum, m) => sum + (m.bodyMarkdown?.length || 0) * 2, 0) +
    vault.pdfs.reduce((sum, p) => sum + (p.extractedText?.length || 0) * 2, 0);

  let usedBytes = audioBytes + textBytes;
  const limitBytes = capMb * 1024 * 1024;

  // Check OS storage pressure if available
  let osTight = false;
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number' && est.usage > usedBytes) {
        // Include WebView cache / Whisper weights in total footprint awareness
        usedBytes = Math.max(usedBytes, est.usage);
      }
      if (typeof est.quota === 'number' && typeof est.usage === 'number' && est.quota > 0) {
        if (est.usage / est.quota > 0.9) osTight = true;
      }
    } catch {
      // ignore
    }
  }

  const distilledAudioIds = new Set<string>([
    ...vault.shrutis.map((s) => s.audioId),
    ...vault.smarans.map((s) => s.audioId)
  ]);

  let reclaimableAudioBytes = 0;
  let reclaimableTapeCount = 0;
  for (const audio of vault.audios) {
    if (audio.sizeBytes > 0 && distilledAudioIds.has(audio.id)) {
      reclaimableAudioBytes += audio.sizeBytes;
      reclaimableTapeCount++;
    }
  }

  const percent = Math.min(100, Math.round((usedBytes / Math.max(1, limitBytes)) * 100));
  const level: RagLevel = osTight ? 'red' : computeRagLevel(usedBytes, limitBytes, 0.7, 0.85);

  return {
    level,
    usedBytes,
    limitBytes,
    percent,
    label: `${formatBytesCompact(usedBytes)} / ${capMb} MB`,
    reclaimableAudioBytes,
    reclaimableTapeCount
  };
}

export function evaluateKshanStorageRag(
  usedBytes: number,
  usableBytes = KSHAN_USABLE_FLASH_BYTES
): StorageRagStatus {
  const percent = Math.min(100, Math.round((usedBytes / Math.max(1, usableBytes)) * 100));
  const level = computeRagLevel(usedBytes, usableBytes, 0.7, 0.88);
  return {
    level,
    usedBytes,
    limitBytes: usableBytes,
    percent,
    label: `${formatBytesCompact(usedBytes)} / ${formatBytesCompact(usableBytes)}`,
    reclaimableAudioBytes: 0,
    reclaimableTapeCount: 0
  };
}

/**
 * Deletes raw audio files from disk for tapes that already have Shruti or Smaran output,
 * keeping all transcripts, reflections, and Mannan syntheses 100% intact.
 */
export async function purgeDistilledTapeAudio(
  vault: SaarVaultState
): Promise<{ nextVault: SaarVaultState; freedBytes: number; purgedCount: number }> {
  const distilledAudioIds = new Set<string>([
    ...vault.shrutis.map((s) => s.audioId),
    ...vault.smarans.map((s) => s.audioId)
  ]);

  let freedBytes = 0;
  let purgedCount = 0;

  const updatedAudios = await Promise.all(
    vault.audios.map(async (audio) => {
      if (audio.sizeBytes > 0 && distilledAudioIds.has(audio.id)) {
        await deleteAudioFileFromDisk(audio.storagePath).catch(() => {});
        freedBytes += audio.sizeBytes;
        purgedCount++;
        return {
          ...audio,
          sizeBytes: 0,
          storagePath: '',
          title: audio.title.includes('(Text Only)') ? audio.title : `${audio.title} (Text Only)`
        };
      }
      return audio;
    })
  );

  return {
    nextVault: {
      ...vault,
      audios: updatedAudios
    },
    freedBytes,
    purgedCount
  };
}
