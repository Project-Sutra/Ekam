import { readAudioAsBase64 } from '../common/localStore';
import { inferAudioMimeType } from '../ingest/mediaIngestor';
import { AudioRecordItem, LadderTier, ModelFamily, ShrutiArtifact } from '../types/saar';
import { splitBase64AudioForSarvam } from './audioChunker';
import { transcribeWithOfflineWhisper } from './whisperOffline';

export interface ShrutiRunOptions {
  tier: LadderTier;
  family?: ModelFamily;
  apiKey?: string;
  languageHint?: string;
  customTranscript?: string;
  engineLabel?: string;
  onProgress?: (message: string) => void;
}

async function transcribeWithGemini(
  base64: string,
  mimeType: string,
  apiKey: string,
  languageHint: string,
  posture: string
): Promise<string> {
  const prompt =
    posture === 'samwad'
      ? `Transcribe this multi-speaker conversation accurately. Preserve Hinglish/Indic words naturally. Label speakers clearly (e.g., Speaker 1, Speaker 2, or by name if mentioned). Language hint: ${languageHint}. Return only the transcript.`
      : `Transcribe this audio accurately with clean punctuation. Preserve Hinglish/Indic words naturally. Language hint: ${languageHint}. Return only the transcript.`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inline_data: {
                mime_type: mimeType,
                data: base64
              }
            }
          ]
        }
      ]
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini STT error ${res.status}: ${errText.slice(0, 220)}`);
  }

  const data = await res.json();
  const text =
    data?.candidates?.[0]?.content?.parts
      ?.map((p: { text?: string }) => p.text || '')
      .join('')
      .trim() || '';

  return text || '(Gemini returned an empty transcript)';
}

async function transcribeSingleSarvamChunk(
  blob: Blob,
  fileName: string,
  apiKey: string,
  languageHint: string
): Promise<string> {
  const form = new FormData();
  form.append('file', blob, fileName);
  form.append('model', 'saaras:v4');
  form.append('mode', languageHint === 'auto' ? 'codemix' : 'transcribe');
  form.append('language_code', languageHint === 'auto' ? 'unknown' : languageHint);

  const res = await fetch('https://api.sarvam.ai/speech-to-text', {
    method: 'POST',
    headers: {
      'api-subscription-key': apiKey
    },
    body: form
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Sarvam STT error ${res.status}: ${errText.slice(0, 220)}`);
  }

  const data = await res.json();
  return String(data?.transcript || '').trim();
}

async function transcribeWithSarvam(
  base64: string,
  mimeType: string,
  fileName: string,
  apiKey: string,
  languageHint: string,
  onProgress?: (msg: string) => void
): Promise<{ transcript: string; chunkCount: number }> {
  onProgress?.('1/3 Shruti: Preparing audio for Sarvam...');
  const { chunks } = await splitBase64AudioForSarvam(base64, mimeType, 28);
  const parts: string[] = [];

  for (let i = 0; i < chunks.length; i++) {
    if (chunks.length > 1) {
      onProgress?.(`1/3 Shruti: Transcribing chunk ${i + 1} of ${chunks.length} via Sarvam...`);
    } else {
      onProgress?.('1/3 Shruti: Transcribing via Sarvam...');
    }
    const chunkName = chunks.length > 1 ? `chunk_${i + 1}.wav` : fileName || 'audio.wav';
    const text = await transcribeSingleSarvamChunk(chunks[i], chunkName, apiKey, languageHint);
    if (text) {
      parts.push(text);
      const preview = text.length > 72 ? `…${text.slice(-72)}` : text;
      onProgress?.(`LIVE [${i + 1}/${chunks.length}]: "${preview}"`);
    }
  }

  return {
    transcript: parts.join(' ').trim() || '(Sarvam returned an empty transcript)',
    chunkCount: chunks.length
  };
}

export async function runShruti(
  audio: AudioRecordItem,
  opts: ShrutiRunOptions
): Promise<ShrutiArtifact> {
  const lang = opts.languageHint || 'auto';

  if (opts.family === 'local_llama') {
    const audioData = await readAudioAsBase64(audio);
    if (!audioData) {
      throw new Error('Could not read audio bytes from device storage. Please re-upload or re-record.');
    }
    const transcript = await transcribeWithOfflineWhisper(
      audioData.base64,
      lang,
      opts.onProgress
    );
    return {
      id: `shr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      audioId: audio.id,
      tier: 1,
      engineUsed: 'whisper-tiny-offline-wasm',
      languageHint: lang,
      transcript,
      createdAtIso: new Date().toISOString()
    };
  }

  if (opts.tier === 2 && opts.apiKey?.trim()) {
    const audioData = await readAudioAsBase64(audio);
    if (!audioData) {
      throw new Error('Could not read audio bytes from device storage. Please re-upload the file.');
    }

    const safeMime = inferAudioMimeType(audio.title, audioData.mimeType);

    if (opts.family === 'sarvam') {
      const { transcript, chunkCount } = await transcribeWithSarvam(
        audioData.base64,
        safeMime,
        audio.title,
        opts.apiKey.trim(),
        lang,
        opts.onProgress
      );
      return {
        id: `shr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        audioId: audio.id,
        tier: 2,
        engineUsed: chunkCount > 1 ? `sarvam-saaras-v4 (${chunkCount} chunks)` : 'sarvam-saaras-v4',
        languageHint: lang,
        transcript,
        createdAtIso: new Date().toISOString()
      };
    }

    opts.onProgress?.(`1/3 Shruti: Transcribing "${audio.title}" via Gemini...`);
    const transcript = await transcribeWithGemini(
      audioData.base64,
      safeMime,
      opts.apiKey.trim(),
      lang,
      audio.posture
    );
    return {
      id: `shr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      audioId: audio.id,
      tier: 2,
      engineUsed: 'gemini-2.5-flash-stt',
      languageHint: lang,
      transcript,
      createdAtIso: new Date().toISOString()
    };
  }

  const baseText =
    opts.customTranscript?.trim() ||
    audio.transcriptHint?.trim() ||
    `Recorded ${audio.posture} audio "${audio.title}" (${Math.round(audio.sizeBytes / 1024)} KB) ready for reflection.`;

  return {
    id: `shr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    audioId: audio.id,
    tier: opts.tier,
    engineUsed: opts.tier === 1 ? 'shruti-tier1-local' : 'shruti-tier2-no-key-fallback',
    languageHint: lang,
    transcript: baseText,
    createdAtIso: new Date().toISOString()
  };
}
