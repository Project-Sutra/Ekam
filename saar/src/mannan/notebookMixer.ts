import {
  AudioRecordItem,
  LadderTier,
  MannanSynthesis,
  PdfSourceItem,
  SmaranArtifact
} from '../types/saar';

export interface MixSourcesInput {
  tier: LadderTier;
  targetMode: 'new' | 'existing';
  existingMannan?: MannanSynthesis;
  title?: string;
  audios: AudioRecordItem[];
  smarans: SmaranArtifact[];
  pdfs: PdfSourceItem[];
}

/**
 * Combines multiple audios, Smaran notes, and PDFs into a new or existing Mannan (notebook-style).
 */
export function mixSourcesIntoMannan(input: MixSourcesInput): MannanSynthesis {
  const audioLines = input.audios.map((a) => `- Audio [${a.sourceKind}/${a.posture}]: ${a.title}`);
  const smaranLines = input.smarans.map((s) => `- Smaran (${s.posture}): ${s.summary}`);
  const pdfLines = input.pdfs.map((p) => `- PDF (${p.fileName}): ${p.extractedText.slice(0, 180)}`);

  const sectionBlock = [
    `#### Mix Batch (${new Date().toLocaleTimeString()})`,
    audioLines.length ? `**Audios:**\n${audioLines.join('\n')}` : '',
    smaranLines.length ? `**Smaran Notes:**\n${smaranLines.join('\n')}` : '',
    pdfLines.length ? `**PDFs / Docs:**\n${pdfLines.join('\n')}` : ''
  ]
    .filter(Boolean)
    .join('\n\n');

  if (input.targetMode === 'existing' && input.existingMannan) {
    return {
      ...input.existingMannan,
      sourceAudioIds: Array.from(new Set([...input.existingMannan.sourceAudioIds, ...input.audios.map((a) => a.id)])),
      sourceSmaranIds: Array.from(new Set([...input.existingMannan.sourceSmaranIds, ...input.smarans.map((s) => s.id)])),
      sourcePdfIds: Array.from(new Set([...input.existingMannan.sourcePdfIds, ...input.pdfs.map((p) => p.id)])),
      bodyMarkdown: `${input.existingMannan.bodyMarkdown}\n\n---\n\n${sectionBlock}`,
      updatedAtIso: new Date().toISOString()
    };
  }

  return {
    id: `mnn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: input.title?.trim() || `Notebook Mannan (${input.audios.length}A · ${input.smarans.length}S · ${input.pdfs.length}P)`,
    tier: input.tier,
    sourceAudioIds: input.audios.map((a) => a.id),
    sourceSmaranIds: input.smarans.map((s) => s.id),
    sourcePdfIds: input.pdfs.map((p) => p.id),
    bodyMarkdown: `### Notebook Synthesis\n\n${sectionBlock}`,
    updatedAtIso: new Date().toISOString()
  };
}
