import { resolveAudioPlaybackUrl } from '../common/localStore';
import { decodeTo16kMonoFloat32, prepareAudioChunks } from '../ingest/audioOptimizer';
import { AudioRecordItem, LadderTier, ModelFamily, ShrutiArtifact } from '../types/saar';
import { splitAudioBlobForSarvam } from './audioChunker';
import {
  formatSpeakerTurns,
  normalizeSpeakerLabel,
  SpeakerSegment,
  stitchTranscriptChunks
} from './speakerUtils';

export type WhisperModelSize = 'base' | 'small';

export interface RunShrutiOptions {
  tier: LadderTier;
  family: ModelFamily;
  apiKey: string;
  languageHint?: string;
  whisperModel?: WhisperModelSize;
  enableDiarization?: boolean;
  onProgress?: (msg: string) => void;
}

export type DiarizedShrutiArtifact = ShrutiArtifact & {
  speakerMap?: Record<string, string>;
};

const SARVAM_STT_URL = 'https://api.sarvam.ai/speech-to-text';
const SARVAM_CONCURRENCY = 3;
const SARVAM_CHUNK_SEC = 25;
const SARVAM_OVERLAP_SEC = 1.5;

async function fetchAudioBlob(audio: AudioRecordItem): Promise<Blob> {
  const url = await resolveAudioPlaybackUrl(audio);
  if (!url) {
    throw new Error(`Audio source "${audio.title}" could not be loaded from vault.`);
  }
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to read audio stream (${res.status}).`);
  }
  return res.blob();
}

function mapSarvamLanguage(hint?: string): string {
  if (!hint || hint === 'auto') return 'unknown';
  return hint;
}

interface SarvamChunkResult {
  text: string;
  segments?: SpeakerSegment[];
}

async function callSarvamSingleChunk(
  wavBlob: Blob,
  apiKey: string,
  languageCode: string,
  diarize: boolean,
  attempt = 1
): Promise<SarvamChunkResult> {
  const form = new FormData();
  form.append('file', wavBlob, 'chunk.wav');
  form.append('model', 'saarika:v2.5');
  form.append('language_code', languageCode);
  if (diarize) {
    form.append('with_diarization', 'true');
  }

  const res = await fetch(SARVAM_STT_URL, {
    method: 'POST',
    headers: {
      'api-subscription-key': apiKey
    },
    body: form
  });

  if ((res.status === 429 || res.status >= 500) && attempt < 3) {
    await new Promise((r) => setTimeout(r, 600 * attempt));
    return callSarvamSingleChunk(wavBlob, apiKey, languageCode, diarize, attempt + 1);
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    // Fallback if endpoint rejects with_diarization on older plan/model
    if (diarize && res.status === 400 && errText.toLowerCase().includes('diariz')) {
      return callSarvamSingleChunk(wavBlob, apiKey, languageCode, false, attempt);
    }
    throw new Error(`Sarvam API error (${res.status}): ${errText.slice(0, 140) || res.statusText}`);
  }

  const data = (await res.json()) as {
    transcript?: string;
    diarized_transcript?: {
      entries?: Array<{ speaker_id?: string; transcript?: string }>;
    };
  };

  const entries = data.diarized_transcript?.entries;
  if (diarize && Array.isArray(entries) && entries.length > 0) {
    const segments: SpeakerSegment[] = entries
      .filter((e) => e.transcript && e.transcript.trim())
      .map((e, idx) => ({
        speakerId: normalizeSpeakerLabel(e.speaker_id ?? idx),
        text: (e.transcript || '').trim()
      }));
    if (segments.length > 0) {
      return {
        text: formatSpeakerTurns(segments),
        segments
      };
    }
  }

  return { text: (data.transcript || '').trim() };
}

async function runSarvamParallel(
  audioBlob: Blob,
  apiKey: string,
  languageHint: string | undefined,
  diarize: boolean,
  onProgress?: (msg: string) => void
): Promise<{ transcript: string; label: string }> {
  const plan = await splitAudioBlobForSarvam(
    audioBlob,
    SARVAM_CHUNK_SEC,
    SARVAM_OVERLAP_SEC,
    onProgress
  );
  const langCode = mapSarvamLanguage(languageHint);
  const total = plan.chunks.length;

  if (plan.isShortClip) {
    onProgress?.(
      `SARVAM: Fast-path (${Math.round(plan.totalDurationSec)}s)${diarize ? ' · Samwad speakers' : ''}...`
    );
    const single = await callSarvamSingleChunk(plan.chunks[0].wavBlob, apiKey, langCode, diarize);
    return {
      transcript: single.text,
      label: `Sarvam 2.5${diarize ? ' · Samwad' : ''}`
    };
  }

  // Bounded 3-worker parallel execution for long recordings (<= 25s chunks)
  const results = new Array<SarvamChunkResult>(total);
  let nextIdx = 0;
  let completed = 0;

  onProgress?.(`SARVAM: Dispatching ${total} chunks (${SARVAM_CONCURRENCY}x parallel, 25s)...`);

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= total) break;
      const chunk = plan.chunks[idx];
      results[idx] = await callSarvamSingleChunk(chunk.wavBlob, apiKey, langCode, diarize);
      completed++;
      onProgress?.(`SARVAM: ${completed}/${total} chunks complete...`);
    }
  }

  const workers = Array.from({ length: Math.min(SARVAM_CONCURRENCY, total) }, () => worker());
  await Promise.all(workers);

  // If diarized segments returned across chunks, merge turns cleanly
  const allSegments: SpeakerSegment[] = [];
  let hasDiarized = false;
  for (const r of results) {
    if (r.segments && r.segments.length > 0) {
      hasDiarized = true;
      allSegments.push(...r.segments);
    }
  }

  const transcript = hasDiarized
    ? formatSpeakerTurns(allSegments)
    : stitchTranscriptChunks(results.map((r) => r.text));

  return {
    transcript,
    label: `Sarvam 2.5 · ${total}x Parallel${diarize ? ' · Samwad' : ''}`
  };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function runGeminiAudio(
  audioBlob: Blob,
  apiKey: string,
  languageHint: string | undefined,
  diarize: boolean,
  onProgress?: (msg: string) => void
): Promise<{ transcript: string; label: string }> {
  onProgress?.(
    `GEMINI: Transcribing audio${diarize ? ' with Samwad speaker turns' : ''}...`
  );
  const plan = await prepareAudioChunks(audioBlob, onProgress);
  // Combine into single 16 kHz mono WAV if short, or send original blob for long Gemini 1M context
  const uploadBlob = plan.isShortClip ? plan.chunks[0].wavBlob : audioBlob;
  const mimeType = uploadBlob.type || 'audio/wav';
  const base64 = arrayBufferToBase64(await uploadBlob.arrayBuffer());

  const langInstruction =
    languageHint && languageHint !== 'auto'
      ? `Primary language hint: ${languageHint}.`
      : 'Transcribe faithfully in the spoken language(s), preserving natural Hinglish or code-switching without translating.';

  const speakerInstruction = diarize
    ? 'Identify distinct speakers and format every speaker turn strictly as "[Speaker 1] <spoken text>" and "[Speaker 2] <spoken text>" separated by a blank line. Do not invent speaker names.'
    : 'Output clean, accurate verbatim prose paragraphs without timestamps or speaker prefixes.';

  const prompt = `You are Shruti, a precision audio transcription engine. ${langInstruction} ${speakerInstruction} Return only the transcript text.`;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
    apiKey
  )}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            { inlineData: { mimeType, data: base64 } }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.1
      }
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini Audio error (${res.status}): ${errText.slice(0, 140) || res.statusText}`);
  }

  const json = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const transcript = (json.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
  if (!transcript) {
    throw new Error('Gemini returned an empty transcript.');
  }

  return {
    transcript,
    label: `Gemini 2.5 Flash${diarize ? ' · Samwad' : ''}`
  };
}

// Cached offline Whisper pipeline instance
let cachedWhisperModelId = '';
let cachedWhisperPipeline: ((audio: Float32Array, opts?: Record<string, unknown>) => Promise<{ text?: string }>) | null = null;

async function runOfflineWhisper(
  audioBlob: Blob,
  modelSize: WhisperModelSize,
  languageHint: string | undefined,
  onProgress?: (msg: string) => void
): Promise<{ transcript: string; label: string }> {
  const modelId = modelSize === 'small' ? 'Xenova/whisper-small' : 'Xenova/whisper-base';

  // Dynamic import so builds never fail if @huggingface/transformers isn't bundled
  const dynamicImport = new Function('m', 'return import(m)') as (
    mod: string
  ) => Promise<{
    pipeline?: (
      task: string,
      model: string,
      opts?: Record<string, unknown>
    ) => Promise<(audio: Float32Array, opts?: Record<string, unknown>) => Promise<{ text?: string }>>;
  }>;

  let transformersMod;
  try {
    transformersMod = await dynamicImport('@huggingface/transformers');
  } catch {
    throw new Error(
      'Offline Whisper runtime (@huggingface/transformers) is not installed in this build. Switch to Sarvam or Gemini, or bundle @huggingface/transformers.'
    );
  }

  if (!transformersMod?.pipeline) {
    throw new Error('Offline Whisper pipeline unavailable.');
  }

  if (!cachedWhisperPipeline || cachedWhisperModelId !== modelId) {
    onProgress?.(
      `WHISPER (${modelSize.toUpperCase()}): Loading on-device weights (cached after 1st run)...`
    );
    cachedWhisperPipeline = await transformersMod.pipeline(
      'automatic-speech-recognition',
      modelId,
      {
        dtype: 'q8',
        progress_callback: (info: { status?: string; progress?: number }) => {
          if (info?.status === 'progress' && typeof info.progress === 'number') {
            onProgress?.(
              `WHISPER (${modelSize.toUpperCase()}): Caching ${Math.round(info.progress)}%...`
            );
          }
        }
      }
    );
    cachedWhisperModelId = modelId;
  }

  onProgress?.(`WHISPER (${modelSize.toUpperCase()}): Decoding 16 kHz audio locally...`);
  const pcm16k = await decodeTo16kMonoFloat32(audioBlob);

  // Map Indian language hints to Whisper language codes; default to English/Hinglish Latin-friendly mode
  const whisperLang =
    languageHint && languageHint.startsWith('hi')
      ? 'hindi'
      : languageHint && languageHint.startsWith('mr')
      ? 'marathi'
      : languageHint && languageHint.startsWith('ta')
      ? 'tamil'
      : languageHint && languageHint.startsWith('te')
      ? 'telugu'
      : languageHint && languageHint.startsWith('bn')
      ? 'bengali'
      : 'english';

  const output = await cachedWhisperPipeline(pcm16k, {
    chunk_length_s: 25,
    stride_length_s: 4,
    language: whisperLang,
    task: 'transcribe'
  });

  const transcript = (output?.text || '').trim();
  if (!transcript) {
    throw new Error('Offline Whisper produced an empty transcript.');
  }

  return {
    transcript,
    label: `Whisper ${modelSize === 'small' ? 'Small (Hinglish)' : 'Base (Offline)'}`
  };
}

export async function runShruti(
  audio: AudioRecordItem,
  options: RunShrutiOptions
): Promise<DiarizedShrutiArtifact> {
  const {
    tier,
    family,
    apiKey,
    languageHint,
    whisperModel = 'base',
    enableDiarization = audio.posture === 'samwad',
    onProgress
  } = options;

  const audioBlob = await fetchAudioBlob(audio);
  let result: { transcript: string; label: string };

  if (tier === 1 || family === 'local_llama') {
    result = await runOfflineWhisper(audioBlob, whisperModel, languageHint, onProgress);
  } else if (family === 'sarvam') {
    result = await runSarvamParallel(
      audioBlob,
      apiKey,
      languageHint,
      enableDiarization,
      onProgress
    );
  } else {
    result = await runGeminiAudio(
      audioBlob,
      apiKey,
      languageHint,
      enableDiarization,
      onProgress
    );
  }

  return {
    id: `shr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    audioId: audio.id,
    engineUsed: result.label,
    transcript: result.transcript,
    createdAtIso: new Date().toISOString(),
    speakerMap: {}
  } as DiarizedShrutiArtifact;
}