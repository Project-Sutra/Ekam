import { AudioRecordItem, KshanaClipMeta, KshanaIdentity, PostureMode } from '../types/saar';

function makeTinySilentWavDataUrl(seconds = 1.5, sampleRate = 16000): string {
  const samples = Math.floor(seconds * sampleRate);
  const dataBytes = samples * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeAscii = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let binary = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return `data:audio/wav;base64,${btoa(binary)}`;
}

export interface SimulatedClipSeed {
  meta: KshanaClipMeta;
  title: string;
  transcriptHint: string;
  dataUrl: string;
}

export class MockKshanaClipSource {
  private readonly identity: KshanaIdentity = {
    deviceId: 'KSH-SIM-01',
    firmwareVersion: 'sim-0.1.0',
    flashTotalBytes: 16 * 1024 * 1024,
    flashUsedBytes: 192000,
    clipCount: 3
  };

  private seeds: SimulatedClipSeed[] = [
    {
      meta: {
        clipId: 'sim_clip_01.wav',
        posture: 'swayam',
        durationMs: 3000,
        sizeBytes: 96044,
        sha256: 'sim-hash-001'
      },
      title: 'Simulated Swayam — Evening Reflection (Hinglish)',
      transcriptHint: 'Aaj shaam ko Saar ke core modules test karne hain aur calm workflow rakhna hai.',
      dataUrl: makeTinySilentWavDataUrl(1.5)
    },
    {
      meta: {
        clipId: 'sim_clip_02.wav',
        posture: 'samwad',
        durationMs: 4000,
        sizeBytes: 128044,
        sha256: 'sim-hash-002'
      },
      title: 'Simulated Samwad — Field Notes Check (Marathi/EN)',
      transcriptHint: 'Audio upload, playback ani notebook synthesis step-by-step verify karaycha ahe.',
      dataUrl: makeTinySilentWavDataUrl(2.0)
    },
    {
      meta: {
        clipId: 'sim_clip_03.wav',
        posture: 'vyakhya',
        durationMs: 5000,
        sizeBytes: 160044,
        sha256: 'sim-hash-003'
      },
      title: 'Simulated Vyakhya — Local-First Architecture Note',
      transcriptHint: 'Keep local vault plain-text first, support flexible model families, and avoid bloat.',
      dataUrl: makeTinySilentWavDataUrl(2.5)
    }
  ];

  getIdentity(): KshanaIdentity {
    return { ...this.identity, clipCount: this.seeds.length };
  }

  getClips(): KshanaClipMeta[] {
    return this.seeds.map((s) => s.meta);
  }

  importClipAsAudioRecord(clipId: string, overridePosture?: PostureMode): AudioRecordItem | null {
    const found = this.seeds.find((s) => s.meta.clipId === clipId);
    if (!found) return null;
    return {
      id: `aud_sim_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: found.title,
      sourceKind: 'sim',
      posture: overridePosture ?? found.meta.posture,
      createdAtIso: new Date().toISOString(),
      mimeType: 'audio/wav',
      sizeBytes: found.meta.sizeBytes,
      dataUrlOrBlobUrl: found.dataUrl,
      transcriptHint: found.transcriptHint
    };
  }
}
