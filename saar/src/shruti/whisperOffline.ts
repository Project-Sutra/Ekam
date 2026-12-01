let workerInstance: Worker | null = null;
let jobCounter = 0;

function getWhisperWorker(): Worker {
  if (!workerInstance) {
    workerInstance = new Worker(new URL('./whisperWorker.ts', import.meta.url), {
      type: 'module'
    });
  }
  return workerInstance;
}

async function decodeBase64To16kMono(base64: string): Promise<Float32Array> {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is unavailable on this device.');
  }

  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
    const numChannels = decoded.numberOfChannels;
    const length = decoded.length;
    const mono = new Float32Array(length);

    for (let ch = 0; ch < numChannels; ch++) {
      const data = decoded.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        mono[i] += data[i] / numChannels;
      }
    }

    const targetRate = 16000;
    const srcRate = decoded.sampleRate;
    if (srcRate === targetRate) return mono;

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
  } finally {
    await ctx.close().catch(() => {});
  }
}

export async function transcribeWithOfflineWhisper(
  base64: string,
  languageHint: string,
  onProgress?: (message: string) => void
): Promise<string> {
  onProgress?.('1/3 Shruti (Whisper): Decoding audio to 16 kHz...');
  const pcm16k = await decodeBase64To16kMono(base64);
  const worker = getWhisperWorker();
  const id = ++jobCounter;

  return new Promise<string>((resolve, reject) => {
    const handleMessage = (event: MessageEvent) => {
      const data = event.data;
      if (data.type === 'progress') {
        onProgress?.(data.message);
        return;
      }
      if (data.id !== id) return;

      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);

      if (data.type === 'result') {
        resolve(data.transcript);
      } else {
        reject(new Error(data.error || 'Offline Whisper transcription failed'));
      }
    };

    const handleError = (err: ErrorEvent) => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      reject(new Error(err.message || 'Whisper worker crashed'));
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);

    // Transfer Float32Array buffer zero-copy to the Web Worker
    worker.postMessage({ id, audio: pcm16k, languageHint }, [pcm16k.buffer]);
  });
}
