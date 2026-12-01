import { readAudioAsBase64 } from '../common/localStore';
import { inferAudioMimeType } from '../ingest/mediaIngestor';
import { AudioRecordItem, LadderTier, ModelFamily, ShrutiArtifact } from '../types/saar';

export interface ShrutiRunOptions {
  tier: LadderTier;
  family?: ModelFamily;
  apiKey?: string;
  languageHint?: string;
  customTranscript?: string;
  engineLabel?: string;
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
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

async function transcribeWithSarvam(
  base64: string,
  mimeType: string,
  fileName: string,
  apiKey: string,
  languageHint: string
): Promise<string> {
  const blob = base64ToBlob(base64, mimeType);
  const form = new FormData();
  form.append('file', blob, fileName || 'audio.wav');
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
    if (res.status === 400 && errText.toLowerCase().includes('30')) {
      throw new Error(
        'Sarvam REST API is limited to 30 seconds per clip. Switch Provider to Google Gemini for 1+ min files (or use a <=30s clip on Sarvam).'
      );
    }
    throw new Error(`Sarvam STT error ${res.status}: ${errText.slice(0, 220)}`);
  }

  const data = await res.json();
  return String(data?.transcript || '').trim() || '(Sarvam returned an empty transcript)';
}

export async function runShruti(
  audio: AudioRecordItem,
  opts: ShrutiRunOptions
): Promise<ShrutiArtifact> {
  const lang = opts.languageHint || 'auto';

  if (opts.tier === 2 && opts.apiKey?.trim()) {
    const audioData = await readAudioAsBase64(audio);
    if (!audioData) {
      throw new Error('Could not read audio bytes from device storage. Please re-upload the file.');
    }

    const safeMime = inferAudioMimeType(audio.title, audioData.mimeType);

    if (opts.family === 'sarvam') {
      const transcript = await transcribeWithSarvam(
        audioData.base64,
        safeMime,
        audio.title,
        opts.apiKey.trim(),
        lang
      );
      return {
        id: `shr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        audioId: audio.id,
        tier: 2,
        engineUsed: 'sarvam-saaras-v4',
        languageHint: lang,
        transcript,
        createdAtIso: new Date().toISOString()
      };
    }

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
