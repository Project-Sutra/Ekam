/**
 * Decodes any browser-supported audio (WAV, MP3, M4A, OGG, WebM, etc.) via Web Audio API,
 * downsamples to 16 kHz mono 16-bit PCM WAV (recommended by Sarvam AI),
 * and splits into <= 25-second overlapping chunks so multi-minute recordings work seamlessly
 * with Sarvam's 30-second synchronous REST API.
 */

export interface SarvamAudioChunk {
  wavBlob: Blob;
  startSec: number;
  endSec: number;
}

export interface SarvamChunkPlan {
  chunks: SarvamAudioChunk[];
  totalDurationSec: number;
  isShortClip: boolean;
}

function writeAscii(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function encodeMonoPcmWav(samples: Float32Array, sampleRate: number): Blob {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true);  // PCM format
  view.setUint16(22, 1, true);  // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true);  // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(view, 36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function mixToMonoAndDownsample(audioBuffer: AudioBuffer, targetRate: number): Float32Array {
  const numChannels = audioBuffer.numberOfChannels;
  const length = audioBuffer.length;
  const mono = new Float32Array(length);

  for (let ch = 0; ch < numChannels; ch++) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      mono[i] += data[i] / numChannels;
    }
  }

  const srcRate = audioBuffer.sampleRate;
  if (srcRate === targetRate) {
    return mono;
  }

  const ratio = srcRate / targetRate;
  const outLength = Math.max(1, Math.floor(length / ratio));
  const out = new Float32Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const a = mono[idx] ?? 0;
    const b = mono[Math.min(idx + 1, length - 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }

  return out;
}

export async function splitAudioBlobForSarvam(
  audioBlob: Blob,
  chunkDurationSec = 25,
  overlapSec = 1.5,
  onProgress?: (msg: string) => void
): Promise<SarvamChunkPlan> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  if (!AudioCtx) {
    return {
      chunks: [{ wavBlob: audioBlob, startSec: 0, endSec: 0 }],
      totalDurationSec: 0,
      isShortClip: true
    };
  }

  onProgress?.('SARVAM: Decoding audio for 25s chunking...');
  const arrayBuffer = await audioBlob.arrayBuffer();
  const ctx = new AudioCtx();

  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const totalDurationSec = decoded.duration;
    const targetRate = 16000;
    const mono16k = mixToMonoAndDownsample(decoded, targetRate);

    if (totalDurationSec <= chunkDurationSec) {
      return {
        chunks: [
          {
            wavBlob: encodeMonoPcmWav(mono16k, targetRate),
            startSec: 0,
            endSec: totalDurationSec
          }
        ],
        totalDurationSec,
        isShortClip: true
      };
    }

    const safeChunkSec = Math.max(5, Math.min(chunkDurationSec, 28));
    const safeOverlapSec = Math.max(0, Math.min(overlapSec, safeChunkSec / 3));
    const stepSamples = Math.floor((safeChunkSec - safeOverlapSec) * targetRate);
    const windowSamples = Math.floor(safeChunkSec * targetRate);
    const minTailSamples = Math.floor(0.35 * targetRate);

    const chunks: SarvamAudioChunk[] = [];
    for (let start = 0; start < mono16k.length; start += stepSamples) {
      const end = Math.min(start + windowSamples, mono16k.length);
      const slice = mono16k.subarray(start, end);

      if (slice.length < minTailSamples && chunks.length > 0) {
        break;
      }

      chunks.push({
        wavBlob: encodeMonoPcmWav(slice, targetRate),
        startSec: start / targetRate,
        endSec: end / targetRate
      });

      if (end >= mono16k.length) {
        break;
      }
    }

    return {
      chunks,
      totalDurationSec,
      isShortClip: chunks.length <= 1
    };
  } catch {
    // Fallback if browser cannot decode a non-standard container
    return {
      chunks: [{ wavBlob: audioBlob, startSec: 0, endSec: 0 }],
      totalDurationSec: 0,
      isShortClip: true
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

export async function splitBase64AudioForSarvam(
  base64: string,
  mimeType: string,
  chunkDurationSec = 25
): Promise<{ chunks: Blob[]; totalDurationSec: number }> {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  const plan = await splitAudioBlobForSarvam(
    new Blob([bytes], { type: mimeType }),
    chunkDurationSec,
    1.5
  );

  return {
    chunks: plan.chunks.map((c) => c.wavBlob),
    totalDurationSec: plan.totalDurationSec
  };
}