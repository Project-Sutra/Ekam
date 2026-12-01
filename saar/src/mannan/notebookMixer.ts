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
          .map(
            (s, idx) =>
              `[Shruti ${idx + 1} · ${s.engineUsed}]\n${s.transcript}`
          )
          .join('\n\n')
    );
  }

  if (input.smarans.length > 0) {
    sections.push(
      '=== SMARAN REFLECTIONS ===\n' +
        input.smarans
          .map((s, idx) => `[Smaran ${idx + 1} · ${s.title}]\n${s.summary}`)
          .join('\n\n')
    );
  }

  if (input.pdfs.length > 0) {
    sections.push(
      '=== DOCUMENTS / PDFs ===\n' +
        input.pdfs
          .map((p, idx) => `[Doc ${idx + 1} · ${p.fileName}]\n${p.extractedText.slice(0, 8000)}`)
          .join('\n\n')
    );
  }

  if (sections.length === 0 && input.audios.length > 0) {
    sections.push(
      '=== AUDIO METADATA ===\n' +
        input.audios.map((a) => `- ${a.title} (${a.posture})`).join('\n')
    );
  }

  return sections.join('\n\n');
}

function buildOfflineMixBody(input: NotebookMixInput, sourcePacket: string): string {
  const header = `Offline Mannan Mix (${input.shrutis.length} Shrutis, ${input.smarans.length} Smarans, ${input.pdfs.length} Docs)`;
  return `${header}\n\n${sourcePacket}`;
}

export async function runLiveNotebookMix(
  input: NotebookMixInput,
  providerClient: CommonProviderClient
): Promise<MannanSynthesis> {
  const sourcePacket = buildSourcePacket(input);
  const nowIso = new Date().toISOString();

  const sourceAudioIds = Array.from(
    new Set([
      ...(input.targetMode === 'existing' && input.existingMannan
        ? input.existingMannan.sourceAudioIds
        : []),
      ...input.audios.map((a) => a.id),
      ...input.shrutis.map((s) => s.audioId),
      ...input.smarans.map((s) => s.audioId)
    ])
  );

  const sourceSmaranIds = Array.from(
    new Set([
      ...(input.targetMode === 'existing' && input.existingMannan
        ? input.existingMannan.sourceSmaranIds
        : []),
      ...input.smarans.map((s) => s.id)
    ])
  );

  const sourcePdfIds = Array.from(
    new Set([
      ...(input.targetMode === 'existing' && input.existingMannan
        ? input.existingMannan.sourcePdfIds
        : []),
      ...input.pdfs.map((p) => p.id)
    ])
  );

  let synthesizedBody = '';

  const canRunLiveAi =
    input.tier === 2 &&
    input.providerConfig &&
    input.providerConfig.family !== 'local_llama' &&
    Boolean(input.providerConfig.apiKey?.trim());

  if (canRunLiveAi && input.providerConfig) {
    const existingContext =
      input.targetMode === 'existing' && input.existingMannan
        ? `\n\n=== EXISTING MANNAN TO UPDATE ===\n${input.existingMannan.bodyMarkdown}`
        : '';

    const systemPrompt =
      'You are Saar Mannan, a sharp cross-source synthesis engine. ' +
      'When given multiple transcripts (including different AI models transcribing the same audio), Smaran reflections, or reference PDFs, ' +
      'reconcile nuances, resolve transcription discrepancies, and produce one clear, structured synthesis with: ' +
      '1) Executive Essence, 2) Key Points & Reconciled Nuances, 3) Decisions / Action Items, and 4) Open Questions. ' +
      'Preserve Hinglish/Indic terms naturally where helpful.';

    const userPrompt = `Synthesize the following sources into a cohesive Mannan note.${existingContext}\n\n${sourcePacket}`;

    synthesizedBody = await providerClient.complete(
      input.providerConfig,
      systemPrompt,
      userPrompt
    );
  } else {
    const offlineText = buildOfflineMixBody(input, sourcePacket);
    synthesizedBody =
      input.targetMode === 'existing' && input.existingMannan
        ? `${input.existingMannan.bodyMarkdown}\n\n---\n${offlineText}`
        : offlineText;
  }

  const defaultTitle =
    input.customTitle?.trim() ||
    (input.targetMode === 'existing' && input.existingMannan
      ? input.existingMannan.title
      : `Mannan Mix (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`);

  return {
    id:
      input.targetMode === 'existing' && input.existingMannan
        ? input.existingMannan.id
        : `man_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: defaultTitle,
    bodyMarkdown: synthesizedBody,
    sourceAudioIds,
    sourceSmaranIds,
    sourcePdfIds,
    createdAtIso: nowIso
  };
}
