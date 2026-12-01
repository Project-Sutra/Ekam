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

export async function runLiveNotebookMix(
  input: NotebookMixInput,
  providerClient: CommonProviderClient
): Promise<MannanSynthesis> {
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

  // Build separate SmaranArtifact items for each selected source so PDFs and transcripts are equally weighted
  const itemsToSynthesize: SmaranArtifact[] = [];

  for (const sh of input.shrutis) {
    itemsToSynthesize.push({
      id: `mix_shr_${sh.id}`,
      audioId: sh.audioId,
      shrutiId: sh.id,
      tier: input.tier,
      posture: 'samwad',
      title: `Shruti Transcript (${sh.engineUsed})`,
      summary: sh.transcript,
      keyPoints: [],
      wikiLinks: [],
      createdAtIso: nowIso
    });
  }

  for (const sm of input.smarans) {
    itemsToSynthesize.push(sm);
  }

  for (const pdf of input.pdfs) {
    const body = pdf.extractedText?.trim()
      ? pdf.extractedText.slice(0, 12000)
      : '(Document had no extractable text)';
    itemsToSynthesize.push({
      id: `mix_pdf_${pdf.id}`,
      audioId: sourceAudioIds[0] || 'document',
      shrutiId: pdf.id,
      tier: input.tier,
      posture: 'vyakhya',
      title: `Document: ${pdf.fileName}`,
      summary: body,
      keyPoints: [],
      wikiLinks: [],
      createdAtIso: nowIso
    });
  }

  const result = await runMannanSynthesis(
    itemsToSynthesize,
    {
      tier: input.tier,
      intent: 'digest',
      providerConfig: input.providerConfig ?? { family: 'local_llama', modelId: 'default' }
    },
    providerClient
  );

  const isAppend = input.targetMode === 'existing' && Boolean(input.existingMannan);
  const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  // Never destroy existing Mannan text on append — preserve original and append the new synthesis cleanly
  const combinedBody =
    isAppend && input.existingMannan
      ? `${input.existingMannan.bodyMarkdown}\n\n---\n### Added Synthesis (${stamp})\n${result.bodyMarkdown}`
      : result.bodyMarkdown;

  const defaultTitle =
    input.customTitle?.trim() ||
    (isAppend && input.existingMannan
      ? input.existingMannan.title
      : `Mannan Mix (${stamp})`);

  return {
    ...result,
    id: isAppend && input.existingMannan ? input.existingMannan.id : result.id,
    title: defaultTitle,
    bodyMarkdown: combinedBody,
    sourceAudioIds,
    sourceSmaranIds,
    sourcePdfIds
  };
}
