export interface AudioChunk {
  index: number;
  total: number;
  startSec: number;
  endSec: number;
  wavBlob: Blob;
}

export interface PreparedAudioPlan {
  durationSec: number;
  isShortClip: boolean;
  chunks: AudioChunk[];
}

const TARGET_SAMPLE_RATE = 16000;
const SHORT_CLIP_MAX_SEC = 28;
const CHUNK_DURATION_SEC = 25;
const CHUNK_OVERLAP_SEC = 0.8;

/**
 * Downmixes an AudioBuffer to 16 kHz mono and encodes a 16-bit PCM WAV Blob.
 * Reduces upload size by ~65-75% and ensures uniform Sarvam / Whisper input.
 */
export async function encodeSegmentTo16kMonoWav(
  sourceBuffer: AudioBuffer,
  startSec = 0,
  endSec = sourceBuffer.duration
): Promise<Blob> {
  const clampedStart = Math.max(0, startSec);
  const clampedEnd = Math.min(sourceBuffer.duration, endSec);
  const segDuration = Math.max(0.05, clampedEnd - clampedStart);
  const targetLength = Math.max(1, Math.ceil(segDuration * TARGET_SAMPLE_RATE));

  const offlineCtx = new OfflineAudioContext(1, targetLength, TARGET_SAMPLE_RATE);
  const src = offlineCtx.createBufferSource();
  src.buffer = sourceBuffer;
  src.connect(offlineCtx.destination);
  src.start(0, clampedStart, segDuration);

  const rendered = await offlineCtx.startRendering();
  const pcm = rendered.getChannelData(0);
  return pcmFloat32ToWavBlob(pcm, TARGET_SAMPLE_RATE);
}

function pcmFloat32ToWavBlob(samples: Float32Array, sampleRate: number): Blob {
  const byteLength = samples.length * 2;
  const buffer = new ArrayBuffer(44 + byteLength);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + byteLength, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(view, 36, 'data');
  view.setUint32(40, byteLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function writeAscii(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

/**
 * Decodes an audio Blob once and prepares either:
 * - Short-clip fast path (<= 28s): single 16 kHz mono WAV chunk, zero slicing overhead
 * - Long-clip parallel plan (> 28s): 25s overlapping windows ready for parallel dispatch
 */
export async function prepareAudioChunks(
  audioBlob: Blob,
  onProgress?: (msg: string) => void
): Promise<PreparedAudioPlan> {
  const AudioContextCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  const ctx = new AudioContextCtor();
  try {
    onProgress?.('AUDIO: Decoding & normalizing to 16 kHz mono...');
    const arrayBuf = await audioBlob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    const durationSec = decoded.duration;

    if (durationSec <= SHORT_CLIP_MAX_SEC) {
      const wavBlob = await encodeSegmentTo16kMonoWav(decoded, 0, durationSec);
      return {
        durationSec,
        isShortClip: true,
        chunks: [
          {
            index: 0,
            total: 1,
            startSec: 0,
            endSec: durationSec,
            wavBlob
          }
        ]
      };
    }

    const windows: { startSec: number; endSec: number }[] = [];
    let cursor = 0;
    const step = CHUNK_DURATION_SEC - CHUNK_OVERLAP_SEC;

    while (cursor < durationSec) {
      const end = Math.min(durationSec, cursor + CHUNK_DURATION_SEC);
      windows.push({ startSec: cursor, endSec: end });
      if (end >= durationSec) break;
      cursor += step;
    }

    const chunks: AudioChunk[] = [];
    for (let i = 0; i < windows.length; i++) {
      const w = windows[i];
      const wavBlob = await encodeSegmentTo16kMonoWav(decoded, w.startSec, w.endSec);
      chunks.push({
        index: i,
        total: windows.length,
        startSec: w.startSec,
        endSec: w.endSec,
        wavBlob
      });
    }

    return {
      durationSec,
      isShortClip: false,
      chunks
    };
  } finally {
    if (ctx.state !== 'closed') {
      await ctx.close().catch(() => {});
    }
  }
}

/**
 * Extracts 16 kHz mono Float32Array PCM directly for local Whisper inference.
 */
export async function decodeTo16kMonoFloat32(audioBlob: Blob): Promise<Float32Array> {
  const AudioContextCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  const ctx = new AudioContextCtor();
  try {
    const arrayBuf = await audioBlob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    const targetLength = Math.max(1, Math.ceil(decoded.duration * TARGET_SAMPLE_RATE));
    const offlineCtx = new OfflineAudioContext(1, targetLength, TARGET_SAMPLE_RATE);
    const src = offlineCtx.createBufferSource();
    src.buffer = decoded;
    src.connect(offlineCtx.destination);
    src.start(0);
    const rendered = await offlineCtx.startRendering();
    return rendered.getChannelData(0);
  } finally {
    if (ctx.state !== 'closed') {
      await ctx.close().catch(() => {});
    }
  }
}
