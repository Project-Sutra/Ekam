import { env, pipeline } from '@huggingface/transformers';

// Cache model files in browser Cache Storage so subsequent runs work 100% offline
env.allowLocalModels = false;
env.useBrowserCache = true;

const MODEL_ID = 'onnx-community/whisper-tiny';

type AsrPipeline = (
  audio: Float32Array,
  options?: Record<string, unknown>
) => Promise<{ text?: string } | Array<{ text?: string }>>;

let transcriberPromise: Promise<AsrPipeline> | null = null;

function mapLanguageCode(hint: string): string | undefined {
  if (!hint || hint === 'auto') return undefined;
  const prefix = hint.split('-')[0].toLowerCase();
  const map: Record<string, string> = {
    en: 'english',
    hi: 'hindi',
    mr: 'marathi',
    ta: 'tamil',
    te: 'telugu',
    bn: 'bengali'
  };
  return map[prefix];
}

async function getTranscriber(): Promise<AsrPipeline> {
  if (!transcriberPromise) {
    transcriberPromise = pipeline('automatic-speech-recognition', MODEL_ID, {
      dtype: {
        encoder_model: 'fp32',
        decoder_model_merged: 'q4'
      },
      device: 'wasm',
      progress_callback: (info: { status?: string; progress?: number; file?: string }) => {
        if (info.status === 'progress' && typeof info.progress === 'number') {
          self.postMessage({
            type: 'progress',
            message: `1/3 Shruti (Whisper): Downloading model (${Math.round(info.progress)}%)...`
          });
        } else if (info.status === 'initiate') {
          self.postMessage({
            type: 'progress',
            message: '1/3 Shruti (Whisper): Loading offline model...'
          });
        }
      }
    }) as unknown as Promise<AsrPipeline>;
  }
  return transcriberPromise;
}

self.onmessage = async (event: MessageEvent) => {
  const { id, audio, languageHint } = event.data as {
    id: number;
    audio: Float32Array;
    languageHint: string;
  };

  try {
    const asr = await getTranscriber();
    self.postMessage({
      type: 'progress',
      message: '1/3 Shruti (Whisper): Transcribing on-device...'
    });

    const language = mapLanguageCode(languageHint);
    const options: Record<string, unknown> = {
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: false
    };
    if (language) {
      options.language = language;
      options.task = 'transcribe';
    }

    const result = await asr(audio, options);
    const text = Array.isArray(result)
      ? result.map((r) => r.text || '').join(' ').trim()
      : String(result?.text || '').trim();

    self.postMessage({
      type: 'result',
      id,
      transcript: text || '(Whisper returned an empty transcript)'
    });
  } catch (err) {
    self.postMessage({
      type: 'error',
      id,
      error: err instanceof Error ? err.message : 'Offline Whisper failed'
    });
  }
};
