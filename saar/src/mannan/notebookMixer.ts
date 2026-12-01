import { CommonProviderClient } from '../common/providerClient';
import {
  AudioRecordItem,
  LadderTier,
  MannanSynthesis,
  ModelFamily,
  PdfSourceItem,
  ShrutiArtifact,
  SmaranArtifact
} from '../types/saar';

export interface NotebookMixInput {
  tier: LadderTier;
  targetMode: 'new' | 'existing';
  existingMannan?: MannanSynthesis;
  audios: AudioRecordItem[];
  shrutis: ShrutiArtifact[];
  smarans: SmaranArtifact[];
  pdfs: PdfSourceItem[];
  customTitle?: string;
  providerConfig?: {
    family: ModelFamily;
    modelId: string;
    apiKey?: string;
  };
}

function buildSourcePacket(input: NotebookMixInput): string {
  const sections: string[] = [];

  if (input.shrutis.length > 0) {
    sections.push(
      '=== SHRUTI TRANSCRIPTS ===\n' +
        input.shrutis
          .map((s, idx) => `[Shruti ${idx + 1} · ${s.engineUsed}]\n${s.transcript.trim()}`)
          .join('\n\n')
    );
  }

  if (input.smarans.length > 0) {
    sections.push(
      '=== SMARAN REFLECTIONS ===\n' +
        input.smarans
          .map((s, idx) => {
            const pts = s.keyPoints?.length ? `\nKey Points: ${s.keyPoints.join('; ')}` : '';
            return `[Smaran ${idx + 1} · ${s.title}]\n${s.summary.trim()}${pts}`;
          })
          .join('\n\n')
    );
  }

  if (input.pdfs.length > 0) {
    sections.push(
      '=== REFERENCE DOCUMENTS / PDFs ===\n' +
        input.pdfs
          .map(
            (p, idx) =>
              `[Doc ${idx + 1} · ${p.fileName}]\n${(p.extractedText || '').trim().slice(0, 14000)}`
          )
          .join('\n\n')
    );
  }

  return sections.join('\n\n').trim();
}

async function callSarvamMannan(apiKey: string, systemPrompt: string, userPrompt: string): Promise<string> {
  const res = await fetch('https://api.sarvam.ai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'api-subscription-key': apiKey
    },
    body: JSON.stringify({
      model: 'sarvam-105b',
      reasoning_effort: null,
      temperature: 0.4,
      max_tokens: 4096,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ]
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Sarvam Mannan error ${res.status}: ${errText.slice(0, 220)}`);
  }

  const data = await res.json();
  const content = String(data?.choices?.[0]?.message?.content || '').trim();
  if (!content) {
    throw new Error('Sarvam returned an empty synthesis. Please retry or switch to Gemini.');
  }
  return content;
}

async function callGeminiMannan(apiKey: string, systemPrompt: string, userPrompt: string): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.4,
        maxOutputTokens: 4096
      }
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini Mannan error ${res.status}: ${errText.slice(0, 220)}`);
  }

  const data = await res.json();
  const content =
    data?.candidates?.[0]?.content?.parts
      ?.map((p: { text?: string }) => p.text || '')
      .join('')
      .trim() || '';

  if (!content) {
    throw new Error('Gemini returned an empty synthesis. Please check your sources and retry.');
  }
  return content;
}

export async function runLiveNotebookMix(
  input: NotebookMixInput,
  _providerClient: CommonProviderClient
): Promise<MannanSynthesis> {
  const sourcePacket = buildSourcePacket(input);
  if (!sourcePacket) {
    throw new Error('Selected sources contained no text to synthesize.');
  }

  const isMerge = input.targetMode === 'existing' && Boolean(input.existingMannan);

  const sourceAudioIds = Array.from(
    new Set([
      ...(isMerge && input.existingMannan ? input.existingMannan.sourceAudioIds : []),
      ...input.audios.map((a) => a.id),
      ...input.shrutis.map((s) => s.audioId),
      ...input.smarans.map((s) => s.audioId)
    ])
  );

  const sourceSmaranIds = Array.from(
    new Set([
      ...(isMerge && input.existingMannan ? input.existingMannan.sourceSmaranIds : []),
      ...input.smarans.map((s) => s.id)
    ])
  );

  const sourcePdfIds = Array.from(
    new Set([
      ...(isMerge && input.existingMannan ? input.existingMannan.sourcePdfIds : []),
      ...input.pdfs.map((p) => p.id)
    ])
  );

  const canRunLiveAi =
    input.tier === 2 &&
    input.providerConfig &&
    input.providerConfig.family !== 'local_llama' &&
    Boolean(input.providerConfig.apiKey?.trim());

  let bodyMarkdown = '';

  if (canRunLiveAi && input.providerConfig && input.providerConfig.apiKey) {
    const systemPrompt = isMerge
      ? 'You are Saar Mannan, a precision cross-source synthesis engine. ' +
        'You are updating an EXISTING Mannan synthesis with newly added sources (transcripts, Smaran notes, or PDF documents). ' +
        'CRITICAL RULE: Preserve all substantive insights, details, and decisions from the Existing Mannan — NEVER drop or shrink existing content. ' +
        'Weave the new information seamlessly into the structure, highlight reconciled nuances or contradictions, and output clean Markdown with sections: ' +
        '## Executive Essence, ## Integrated Insights & Nuances, ## Decisions & Actions, and ## Open Questions.'
      : 'You are Saar Mannan, a precision cross-source synthesis engine. ' +
        'When given multiple transcripts (including different AI models transcribing the same audio), Smaran reflections, or reference PDFs, ' +
        'reconcile nuances, resolve transcription discrepancies, and synthesize them into one cohesive Markdown note with sections: ' +
        '## Executive Essence, ## Key Points & Reconciled Nuances, ## Decisions & Actions, and ## Open Questions. ' +
        'Preserve Hinglish/Indic terms naturally where helpful.';

    const userPrompt =
      isMerge && input.existingMannan
        ? `=== EXISTING MANNAN SYNTHESIS (PRESERVE ALL KEY CONTENT) ===\n${input.existingMannan.bodyMarkdown}\n\n=== NEW SOURCES TO WEAVE IN ===\n${sourcePacket}`
        : `Synthesize the following sources into a cohesive Mannan note:\n\n${sourcePacket}`;

    if (input.providerConfig.family === 'sarvam') {
      bodyMarkdown = await callSarvamMannan(
        input.providerConfig.apiKey.trim(),
        systemPrompt,
        userPrompt
      );
    } else {
      bodyMarkdown = await callGeminiMannan(
        input.providerConfig.apiKey.trim(),
        systemPrompt,
        userPrompt
      );
    }
  } else {
    const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const offlineNote = `## Offline Source Bundle (${stamp})\n\n${sourcePacket}`;
    bodyMarkdown =
      isMerge && input.existingMannan
        ? `${input.existingMannan.bodyMarkdown}\n\n---\n${offlineNote}`
        : offlineNote;
  }

  const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const providerTag =
    canRunLiveAi && input.providerConfig
      ? input.providerConfig.family === 'sarvam'
        ? 'Sarvam'
        : 'Gemini'
      : 'Offline';

  const defaultTitle =
    input.customTitle?.trim() ||
    (isMerge && input.existingMannan
      ? input.existingMannan.title
      : `Mannan · ${providerTag} (${stamp})`);

  return {
    id:
      isMerge && input.existingMannan
        ? input.existingMannan.id
        : `man_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    tier: input.tier,
    title: defaultTitle,
    bodyMarkdown,
    sourceAudioIds,
    sourceSmaranIds,
    sourcePdfIds,
    updatedAtIso: new Date().toISOString()
  };
}
