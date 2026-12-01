/**
 * Decodes any browser-supported audio (WAV, MP3, M4A, OGG, etc.) via Web Audio API,
 * downsamples to 16 kHz mono 16-bit PCM WAV (recommended by Sarvam AI),
 * and splits into <= 28-second chunks so multi-minute recordings work seamlessly
 * with Sarvam's 30-second synchronous REST API.
 */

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

export async function splitBase64AudioForSarvam(
  base64: string,
  mimeType: string,
  chunkDurationSec = 28
): Promise<{ chunks: Blob[]; totalDurationSec: number }> {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    return {
      chunks: [new Blob([bytes], { type: mimeType })],
      totalDurationSec: 0
    };
  }

  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
    const totalDurationSec = decoded.duration;

    // If already <= 29s, send as-is without re-encoding
    if (totalDurationSec <= 29) {
      return {
        chunks: [new Blob([bytes], { type: mimeType })],
        totalDurationSec
      };
    }

    const targetRate = 16000;
    const mono16k = mixToMonoAndDownsample(decoded, targetRate);
    const samplesPerChunk = chunkDurationSec * targetRate;
    const chunks: Blob[] = [];

    for (let start = 0; start < mono16k.length; start += samplesPerChunk) {
      const slice = mono16k.subarray(start, Math.min(start + samplesPerChunk, mono16k.length));
      // Skip tiny trailing silence (< 0.25s)
      if (slice.length < targetRate * 0.25 && chunks.length > 0) break;
      chunks.push(encodeMonoPcmWav(slice, targetRate));
    }

    return { chunks, totalDurationSec };
  } finally {
    await ctx.close().catch(() => {});
  }
}
