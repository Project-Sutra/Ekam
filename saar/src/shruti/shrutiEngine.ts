import { resolveAudioPlaybackUrl } from '../common/localStore';
import { resolveProviderFromKosh } from '../common/modelCatalog';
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
  modelId?: string;
  baseUrl?: string;
  authHeader?: string;
  authPrefix?: string;
  apiKey: string;
  languageHint?: string;
  whisperModel?: WhisperModelSize;
  enableDiarization?: boolean;
  signal?: AbortSignal;
  onProgress?: (msg: string) => void;
}

export type DiarizedShrutiArtifact = ShrutiArtifact & {
  speakerMap?: Record<string, string>;
};

interface ShrutiRunOutput {
  transcript: string;
  label: string;
  requestedModelId: string;
  resolvedModel?: string;
  isOpenRouter: boolean;
  modelDisplayLabel: string;
}

const STT_CONCURRENCY = 3;
const STT_CHUNK_SEC = 25;
const STT_OVERLAP_SEC = 1.5;

function detectOpenRouter(family: string, baseUrl: string, modelId: string): boolean {
  const f = (family || '').toLowerCase();
  const u = (baseUrl || '').toLowerCase();
  const m = (modelId || '').toLowerCase();
  return f.includes('openrouter') || u.includes('openrouter.ai') || m.startsWith('openrouter/');
}

function formatShrutiModelLabel(
  requestedModelId: string,
  resolvedModel: string | undefined,
  isOpenRouter: boolean
): string {
  const effective = (resolvedModel || requestedModelId || '').trim();
  if (!effective) return '';
  if (isOpenRouter) {
    return effective.endsWith('(OR)') ? effective : `${effective} (OR)`;
  }
  return effective;
}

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

function mapLanguageCode(hint?: string): string {
  if (!hint || hint === 'auto') return 'unknown';
  return hint;
}

interface MultipartChunkResult {
  text: string;
  segments?: SpeakerSegment[];
  resolvedModel?: string;
}

async function callMultipartSttChunk(
  endpoint: string,
  modelId: string,
  authHeader: string,
  authPrefix: string,
  wavBlob: Blob,
  apiKey: string,
  languageCode: string,
  diarize: boolean,
  signal?: AbortSignal,
  attempt = 1
): Promise<MultipartChunkResult> {
  const isSarvamDictate = modelId.toLowerCase().startsWith('dictate') && endpoint.includes('/v2/dictate');
  const form = new FormData();
  form.append('file', wavBlob, 'chunk.wav');
  if (!isSarvamDictate) {
    form.append('model', modelId);
  }
  if (languageCode && languageCode !== 'unknown') {
    form.append('language_code', languageCode);
  } else if (!endpoint.includes('/audio/transcriptions')) {
    form.append('language_code', 'unknown');
  }
  if (diarize && !isSarvamDictate) {
    form.append('with_diarization', 'true');
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    signal,
    headers: {
      [authHeader]: authPrefix ? `${authPrefix} ${apiKey}` : apiKey
    },
    body: form
  });

  if ((res.status === 429 || res.status >= 500) && attempt < 3) {
    await new Promise((r) => setTimeout(r, 600 * attempt));
    return callMultipartSttChunk(
      endpoint,
      modelId,
      authHeader,
      authPrefix,
      wavBlob,
      apiKey,
      languageCode,
      diarize,
      signal,
      attempt + 1
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (diarize && res.status === 400 && errText.toLowerCase().includes('diariz')) {
      return callMultipartSttChunk(
        endpoint,
        modelId,
        authHeader,
        authPrefix,
        wavBlob,
        apiKey,
        languageCode,
        false,
        signal,
        attempt
      );
    }
    throw new Error(`STT API error (${res.status}): ${errText.slice(0, 160) || res.statusText}`);
  }

  const data = (await res.json()) as {
    model?: string;
    transcript?: string;
    text?: string;
    diarized_transcript?: {
      entries?: Array<{ speaker_id?: string; transcript?: string }>;
    };
  };

  const resolvedModel =
    typeof data.model === 'string' && data.model.trim() ? data.model.trim() : undefined;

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
        segments,
        resolvedModel
      };
    }
  }

  return { text: (data.transcript || data.text || '').trim(), resolvedModel };
}

async function runMultipartSttParallel(
  audioBlob: Blob,
  family: string,
  baseUrl: string,
  modelId: string,
  authHeader: string,
  authPrefix: string,
  apiKey: string,
  languageHint: string | undefined,
  diarize: boolean,
  signal?: AbortSignal,
  onProgress?: (msg: string) => void
): Promise<ShrutiRunOutput> {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const isSarvam = cleanBase.includes('sarvam.ai');
  const isDictate = isSarvam && modelId.toLowerCase().startsWith('dictate');
  const isOpenRouter = detectOpenRouter(family, cleanBase, modelId);

  if (isOpenRouter) {
    throw new Error(
      `OpenRouter (${modelId}) does not expose an /audio/transcriptions STT endpoint for Shruti. Select a speech-to-text model such as Sarvam (saaras:v4 / dictate-v1), Google Gemini (gemini-transcribe-1), or Whisper.`
    );
  }

  const endpoint =
    cleanBase.endsWith('/speech-to-text') ||
    cleanBase.endsWith('/v2/dictate') ||
    cleanBase.endsWith('/audio/transcriptions')
      ? cleanBase
      : isDictate
      ? `${cleanBase.replace(/\/v1$/, '')}/v2/dictate`
      : isSarvam
      ? `${cleanBase.replace(/\/v1$/, '')}/speech-to-text`
      : `${cleanBase}/audio/transcriptions`;

  const plan = await splitAudioBlobForSarvam(
    audioBlob,
    STT_CHUNK_SEC,
    STT_OVERLAP_SEC,
    onProgress
  );
  const langCode = mapLanguageCode(languageHint);
  const total = plan.chunks.length;

  if (plan.isShortClip) {
    onProgress?.(
      `${modelId}: Transcribing (${Math.round(plan.totalDurationSec)}s)${diarize ? ' · Samwad' : ''}...`
    );
    const single = await callMultipartSttChunk(
      endpoint,
      modelId,
      authHeader,
      authPrefix,
      plan.chunks[0].wavBlob,
      apiKey,
      langCode,
      diarize,
      signal
    );
    const resolvedModel = single.resolvedModel || modelId;
    const modelDisplayLabel = formatShrutiModelLabel(modelId, resolvedModel, isOpenRouter);
    return {
      transcript: single.text,
      label: `${modelDisplayLabel}${diarize ? ' · Samwad' : ''}`,
      requestedModelId: modelId,
      resolvedModel,
      isOpenRouter,
      modelDisplayLabel
    };
  }

  const results = new Array<MultipartChunkResult>(total);
  let nextIdx = 0;
  let completed = 0;

  onProgress?.(`${modelId}: Dispatching ${total} chunks (${STT_CONCURRENCY}x parallel)...`);

  async function worker() {
    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Operation aborted by user.', 'AbortError');
      }
      const idx = nextIdx++;
      if (idx >= total) break;
      const chunk = plan.chunks[idx];
      results[idx] = await callMultipartSttChunk(
        endpoint,
        modelId,
        authHeader,
        authPrefix,
        chunk.wavBlob,
        apiKey,
        langCode,
        diarize,
        signal
      );
      completed++;
      onProgress?.(`${modelId}: ${completed}/${total} chunks complete...`);
    }
  }

  const workers = Array.from({ length: Math.min(STT_CONCURRENCY, total) }, () => worker());
  await Promise.all(workers);

  const allSegments: SpeakerSegment[] = [];
  let hasDiarized = false;
  let capturedResolvedModel: string | undefined;
  for (const r of results) {
    if (!capturedResolvedModel && r.resolvedModel) {
      capturedResolvedModel = r.resolvedModel;
    }
    if (r.segments && r.segments.length > 0) {
      hasDiarized = true;
      allSegments.push(...r.segments);
    }
  }

  const transcript = hasDiarized
    ? formatSpeakerTurns(allSegments)
    : stitchTranscriptChunks(results.map((r) => r.text));

  const resolvedModel = capturedResolvedModel || modelId;
  const modelDisplayLabel = formatShrutiModelLabel(modelId, resolvedModel, isOpenRouter);

  return {
    transcript,
    label: `${modelDisplayLabel} · ${total}x Parallel${diarize ? ' · Samwad' : ''}`,
    requestedModelId: modelId,
    resolvedModel,
    isOpenRouter,
    modelDisplayLabel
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

async function runGoogleAudio(
  audioBlob: Blob,
  baseUrl: string,
  modelId: string,
  apiKey: string,
  languageHint: string | undefined,
  diarize: boolean,
  signal?: AbortSignal,
  onProgress?: (msg: string) => void
): Promise<ShrutiRunOutput> {
  onProgress?.(`${modelId}: Transcribing audio${diarize ? ' with Samwad speaker turns' : ''}...`);
  const plan = await prepareAudioChunks(audioBlob, onProgress);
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

  const cleanBase = baseUrl.replace(/\/+$/, '');
  const endpoint = `${cleanBase}/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    signal,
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
    throw new Error(`Audio API error (${res.status}): ${errText.slice(0, 160) || res.statusText}`);
  }

  const json = (await res.json()) as {
    modelVersion?: string;
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const transcript = (json.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
  if (!transcript) {
    throw new Error(`${modelId} returned an empty transcript.`);
  }

  const resolvedModel =
    typeof json.modelVersion === 'string' && json.modelVersion.trim()
      ? json.modelVersion.trim()
      : modelId;

  return {
    transcript,
    label: `${modelId}${diarize ? ' · Samwad' : ''}`,
    requestedModelId: modelId,
    resolvedModel,
    isOpenRouter: false,
    modelDisplayLabel: resolvedModel
  };
}

let cachedWhisperModelId = '';
let cachedWhisperPipeline: ((audio: Float32Array, opts?: Record<string, unknown>) => Promise<{ text?: string }>) | null = null;

async function runOfflineWhisper(
  audioBlob: Blob,
  modelSize: WhisperModelSize,
  languageHint: string | undefined,
  onProgress?: (msg: string) => void
): Promise<ShrutiRunOutput> {
  const modelId = modelSize === 'small' ? 'Xenova/whisper-small' : 'Xenova/whisper-base';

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
      'Offline Whisper runtime (@huggingface/transformers) is not installed in this build.'
    );
  }

  if (!transformersMod?.pipeline) {
    throw new Error('Offline Whisper pipeline unavailable.');
  }

  if (!cachedWhisperPipeline || cachedWhisperModelId !== modelId) {
    onProgress?.(`WHISPER (${modelSize.toUpperCase()}): Loading on-device weights...`);
    cachedWhisperPipeline = await transformersMod.pipeline(
      'automatic-speech-recognition',
      modelId,
      {
        dtype: 'q8',
        progress_callback: (info: { status?: string; progress?: number }) => {
          if (info?.status === 'progress' && typeof info.progress === 'number') {
            onProgress?.(`WHISPER (${modelSize.toUpperCase()}): Caching ${Math.round(info.progress)}%...`);
          }
        }
      }
    );
    cachedWhisperModelId = modelId;
  }

  onProgress?.(`WHISPER (${modelSize.toUpperCase()}): Decoding 16 kHz audio locally...`);
  const pcm16k = await decodeTo16kMonoFloat32(audioBlob);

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

  const label = `Whisper ${modelSize === 'small' ? 'Small (Offline)' : 'Base (Offline)'}`;
  return {
    transcript,
    label,
    requestedModelId: modelId,
    resolvedModel: modelId,
    isOpenRouter: false,
    modelDisplayLabel: label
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
    signal,
    onProgress
  } = options;

  const audioBlob = await fetchAudioBlob(audio);
  let result: ShrutiRunOutput;

  if (tier === 1 || family === 'local_llama') {
    result = await runOfflineWhisper(audioBlob, whisperModel, languageHint, onProgress);
  } else {
    const koshProvider = resolveProviderFromKosh(family);
    const baseUrl = options.baseUrl || koshProvider?.baseUrl || '';
    const modelId = options.modelId && options.modelId !== 'default' ? options.modelId : '';
    const authHeader = options.authHeader || koshProvider?.authHeader || 'Authorization';
    const authPrefix = options.authPrefix ?? koshProvider?.authPrefix ?? 'Bearer';

    if (!apiKey.trim()) {
      throw new Error(`No API key saved in Vault for provider "${family}".`);
    }
    if (!baseUrl) {
      throw new Error(`No API Base URL found in Yantra Kosh for provider "${family}".`);
    }
    if (!modelId) {
      throw new Error(`No Shruti model selected for provider "${family}". Pick a model in Settings.`);
    }

    if (baseUrl.includes('generativelanguage.googleapis.com')) {
      result = await runGoogleAudio(
        audioBlob,
        baseUrl,
        modelId,
        apiKey,
        languageHint,
        enableDiarization,
        signal,
        onProgress
      );
    } else {
      result = await runMultipartSttParallel(
        audioBlob,
        family,
        baseUrl,
        modelId,
        authHeader,
        authPrefix,
        apiKey,
        languageHint,
        enableDiarization,
        signal,
        onProgress
      );
    }
  }

  return {
    id: `shr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    audioId: audio.id,
    tier,
    engineUsed: result.label,
    requestedModelId: result.requestedModelId,
    resolvedModel: result.resolvedModel,
    isOpenRouter: result.isOpenRouter,
    modelDisplayLabel: result.modelDisplayLabel,
    languageHint: languageHint || 'auto',
    transcript: result.transcript,
    createdAtIso: new Date().toISOString(),
    speakerMap: {}
  };
}
