import { AudioRecordItem, PostureMode } from '../types/saar';
import { KSHAN_USABLE_FLASH_BYTES } from '../common/storageMonitor';

export type KshanLinkState = 'connected' | 'simulated' | 'disconnected';

export interface KshanClipMeta {
  clipId: string;
  fileName: string;
  title: string;
  recordedAtIso: string;
  durationSec: number;
  sizeBytes: number;
  mimeType: string;
  devicePostureTag?: PostureMode;
  downloadUrl?: string;
  /** Optional raw File/Blob when Kshan pushes directly into Saar */
  pushedBlob?: Blob;
}

export interface KshanManifest {
  deviceName: string;
  firmwareVersion: string;
  linkState: KshanLinkState;
  endpointUrl?: string;
  flashTotalBytes: number;
  flashUsableBytes: number;
  flashUsedBytes: number;
  clips: KshanClipMeta[];
}

export type KshanDuplicateStatus = 'new' | 'in_vault' | 'invalid';

export interface KshanSyncRow extends KshanClipMeta {
  duplicateStatus: KshanDuplicateStatus;
  detectedPosture: PostureMode;
  postureConfidence: 'high' | 'medium' | 'low';
  selected: boolean;
}

// Zero-config local endpoints used by ESP32-S3 Kshan firmware (mDNS + SoftAP default)
const KSHAN_CANDIDATE_ENDPOINTS = ['http://kshan.local', 'http://192.168.4.1'];

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const id = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(id);
  }
}

/**
 * Generates a realistic 16 kHz mono PCM WAV voice-cadence sample for Simulated Kshan testing.
 */
function synthesizeSampleVoiceWav(durationSec: number, mode: PostureMode): Blob {
  const sampleRate = 16000;
  const numSamples = Math.floor(sampleRate * durationSec);
  const byteLength = numSamples * 2;
  const buffer = new ArrayBuffer(44 + byteLength);
  const view = new DataView(buffer);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + byteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, byteLength, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    // Simulate natural speech bursts & pauses matching Swayam / Samwad / Vyakhya
    const cycle = mode === 'samwad' ? 2.6 : mode === 'vyakhya' ? 6.5 : 3.8;
    const phase = t % cycle;
    const isSpeaking =
      mode === 'samwad'
        ? phase < 1.05 || (phase > 1.35 && phase < 2.3)
        : mode === 'vyakhya'
        ? phase < 5.6
        : phase < 2.7;

    let sample = 0;
    if (isSpeaking) {
      const pitch = mode === 'samwad' && phase > 1.3 ? 195 : 138;
      const syllableEnv = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4.2 * t);
      sample =
        syllableEnv *
        0.24 *
        (Math.sin(2 * Math.PI * pitch * t) +
          0.45 * Math.sin(2 * Math.PI * pitch * 2 * t) +
          0.2 * Math.sin(2 * Math.PI * pitch * 3 * t));
    }
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function buildSimulatedKshanManifest(): KshanManifest {
  const now = Date.now();
  const clips: KshanClipMeta[] = [
    {
      clipId: 'ksh_0142',
      fileName: 'KSH_0142_morning_memo.wav',
      title: 'KSH_0142_morning_memo.wav',
      recordedAtIso: new Date(now - 18 * 60 * 1000).toISOString(),
      durationSec: 16,
      sizeBytes: 512 * 1024,
      mimeType: 'audio/wav',
      devicePostureTag: 'swayam'
    },
    {
      clipId: 'ksh_0143',
      fileName: 'KSH_0143_architecture_sync.wav',
      title: 'KSH_0143_architecture_sync.wav',
      recordedAtIso: new Date(now - 52 * 60 * 1000).toISOString(),
      durationSec: 24,
      sizeBytes: 768 * 1024,
      mimeType: 'audio/wav',
      devicePostureTag: 'samwad'
    },
    {
      clipId: 'ksh_0144',
      fileName: 'KSH_0144_keynote_notes.wav',
      title: 'KSH_0144_keynote_notes.wav',
      recordedAtIso: new Date(now - 3 * 3600 * 1000).toISOString(),
      durationSec: 22,
      sizeBytes: 704 * 1024,
      mimeType: 'audio/wav',
      devicePostureTag: 'vyakhya'
    }
  ];

  // Show realistic ~74% flash usage so Amber RAG indicator can be inspected right away
  const flashUsedBytes = Math.round(KSHAN_USABLE_FLASH_BYTES * 0.74);

  return {
    deviceName: 'Kshan Field Unit (Simulated)',
    firmwareVersion: 'v0.9.4-littlefs',
    linkState: 'simulated',
    flashTotalBytes: 16 * 1024 * 1024,
    flashUsableBytes: KSHAN_USABLE_FLASH_BYTES,
    flashUsedBytes,
    clips
  };
}

/**
 * Zero-config discovery of Kshan device on local link (kshan.local / 192.168.4.1).
 * Never prompts the user for Wi-Fi IPs or credentials.
 */
export async function probeKshanDevice(allowSimulatedFallback = false): Promise<KshanManifest> {
  for (const base of KSHAN_CANDIDATE_ENDPOINTS) {
    try {
      const res = await fetchWithTimeout(`${base}/manifest.json`, { method: 'GET' }, 1400);
      if (!res.ok) continue;
      const raw = (await res.json()) as {
        deviceName?: string;
        firmwareVersion?: string;
        flashTotalBytes?: number;
        flashUsableBytes?: number;
        flashUsedBytes?: number;
        clips?: Array<{
          id?: string;
          clipId?: string;
          fileName?: string;
          title?: string;
          recordedAtIso?: string;
          durationSec?: number;
          sizeBytes?: number;
          mimeType?: string;
          posture?: PostureMode;
        }>;
      };

      const clips: KshanClipMeta[] = (raw.clips || []).map((c, idx) => {
        const clipId = c.clipId || c.id || `ksh_${idx + 1}`;
        const fileName = c.fileName || c.title || `${clipId}.wav`;
        return {
          clipId,
          fileName,
          title: c.title || fileName,
          recordedAtIso: c.recordedAtIso || new Date().toISOString(),
          durationSec: c.durationSec || 0,
          sizeBytes: c.sizeBytes || 0,
          mimeType: c.mimeType || 'audio/wav',
          devicePostureTag: c.posture,
          downloadUrl: `${base}/clips/${encodeURIComponent(fileName)}`
        };
      });

      const computedUsed =
        typeof raw.flashUsedBytes === 'number'
          ? raw.flashUsedBytes
          : clips.reduce((acc, c) => acc + c.sizeBytes, 0);

      return {
        deviceName: raw.deviceName || 'Kshan Hardware',
        firmwareVersion: raw.firmwareVersion || 'v1.0',
        linkState: 'connected',
        endpointUrl: base,
        flashTotalBytes: raw.flashTotalBytes || 16 * 1024 * 1024,
        flashUsableBytes: raw.flashUsableBytes || KSHAN_USABLE_FLASH_BYTES,
        flashUsedBytes: computedUsed,
        clips
      };
    } catch {
      // Try next candidate silently
    }
  }

  if (allowSimulatedFallback) {
    return buildSimulatedKshanManifest();
  }

  return {
    deviceName: 'Kshan Offline',
    firmwareVersion: '—',
    linkState: 'disconnected',
    flashTotalBytes: 16 * 1024 * 1024,
    flashUsableBytes: KSHAN_USABLE_FLASH_BYTES,
    flashUsedBytes: 0,
    clips: []
  };
}

/**
 * Checks whether a Kshan clip already exists in Saar Vault to prevent duplicates.
 */
export function checkKshanClipDuplicate(
  clip: KshanClipMeta,
  vaultAudios: AudioRecordItem[]
): KshanDuplicateStatus {
  if (!clip.sizeBytes || clip.sizeBytes <= 44) return 'invalid';
  const ext = clip.fileName.toLowerCase().split('.').pop() || '';
  if (!['wav', 'm4a', 'aac', 'ogg', 'webm', 'flac'].includes(ext)) {
    return 'invalid';
  }

  const normalizedName = clip.fileName.toLowerCase().replace(/\s*\(text only\)/g, '').trim();
  const isDup = vaultAudios.some((existing) => {
    if (existing.id.includes(clip.clipId)) return true;
    const existingName = existing.title.toLowerCase().replace(/\s*\(text only\)/g, '').trim();
    if (existingName === normalizedName) return true;
    const existingDuration = (existing as AudioRecordItem & { durationSec?: number }).durationSec;
    if (
      existing.sizeBytes > 0 &&
      existing.sizeBytes === clip.sizeBytes &&
      (typeof existingDuration !== 'number' || Math.abs(existingDuration - clip.durationSec) <= 1)
    ) {
      return true;
    }
    return false;
  });

  return isDup ? 'in_vault' : 'new';
}

/**
 * Pulls a single clip File from Kshan hardware, pushed payload, or simulator.
 */
export async function fetchKshanClipFile(
  clip: KshanClipMeta,
  posture: PostureMode
): Promise<File> {
  if (clip.pushedBlob) {
    return new File([clip.pushedBlob], clip.fileName, {
      type: clip.mimeType || 'audio/wav'
    });
  }

  if (clip.downloadUrl) {
    const res = await fetchWithTimeout(clip.downloadUrl, { method: 'GET' }, 15000);
    if (!res.ok) {
      throw new Error(`Kshan transfer failed for ${clip.fileName} (${res.status})`);
    }
    const blob = await res.blob();
    return new File([blob], clip.fileName, {
      type: clip.mimeType || blob.type || 'audio/wav'
    });
  }

  // Simulated device clip
  const simBlob = synthesizeSampleVoiceWav(Math.max(4, Math.min(24, clip.durationSec || 12)), posture);
  return new File([simBlob], clip.fileName, { type: 'audio/wav' });
}

/**
 * Sends verified import ACK to Kshan so LittleFS ring buffer can reclaim space (only when user opts in).
 */
export async function acknowledgeKshanImportedClips(
  endpointUrl: string | undefined,
  clipIds: string[]
): Promise<boolean> {
  if (!endpointUrl || clipIds.length === 0) return false;
  try {
    const res = await fetchWithTimeout(
      `${endpointUrl}/ack`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clipIds, deleteImported: true })
      },
      3000
    );
    return res.ok;
  } catch {
    return false;
  }
}
