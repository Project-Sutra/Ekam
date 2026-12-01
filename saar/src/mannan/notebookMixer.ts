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
import { runMannanSynthesis } from './mannanEngine';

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
      '=== SHRUTI TRANSCRIPTS (reconcile nuances & discrepancies across models) ===\n' +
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

export async function runLiveNotebookMix(
  input: NotebookMixInput,
  providerClient: CommonProviderClient
): Promise<MannanSynthesis> {
  const sourcePacket = buildSourcePacket(input);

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

  const existingContext =
    input.targetMode === 'existing' && input.existingMannan
      ? `=== EXISTING MANNAN TO UPDATE ===\n${input.existingMannan.bodyMarkdown}\n\n`
      : '';

  const syntheticSmaran: SmaranArtifact = {
    id: `mix_input_${Date.now()}`,
    audioId: sourceAudioIds[0] || 'mixed',
    shrutiId: input.shrutis[0]?.id || 'mixed',
    tier: input.tier,
    posture: 'samwad',
    title: 'Multi-Source Mannan Mix',
    summary: `${existingContext}${sourcePacket}`,
    keyPoints: [],
    wikiLinks: [],
    createdAtIso: new Date().toISOString()
  };

  const result = await runMannanSynthesis(
    [syntheticSmaran],
    {
      tier: input.tier,
      intent: 'digest',
      providerConfig: input.providerConfig ?? { family: 'local_llama', modelId: 'default' }
    },
    providerClient
  );

  const defaultTitle =
    input.customTitle?.trim() ||
    (input.targetMode === 'existing' && input.existingMannan
      ? input.existingMannan.title
      : `Mannan Mix (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`);

  return {
    ...result,
    id:
      input.targetMode === 'existing' && input.existingMannan
        ? input.existingMannan.id
        : result.id,
    title: defaultTitle,
    sourceAudioIds,
    sourceSmaranIds,
    sourcePdfIds
  };
}
