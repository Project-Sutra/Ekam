import { AudioRecordItem, AudioSourceKind, PdfSourceItem, PostureMode } from '../types/saar';

export async function ingestUploadedAudioFile(
  file: File,
  options: {
    posture: PostureMode;
    sourceKind?: Extract<AudioSourceKind, 'upload' | 'backup'>;
    transcriptHint?: string;
  }
): Promise<AudioRecordItem> {
  const dataUrlOrBlobUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error(`Failed to read audio file ${file.name}`));
    reader.readAsDataURL(file);
  });

  return {
    id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: file.name,
    sourceKind: options.sourceKind ?? 'upload',
    posture: options.posture,
    createdAtIso: new Date().toISOString(),
    mimeType: file.type || 'audio/mpeg',
    sizeBytes: file.size,
    dataUrlOrBlobUrl,
    transcriptHint: options.transcriptHint
  };
}

export async function ingestPdfOrTextFile(file: File, manualNoteExcerpt?: string): Promise<PdfSourceItem> {
  const rawText = await file.text().catch(() => '');
  const cleaned = (manualNoteExcerpt || rawText || `PDF/Document reference: ${file.name} (${file.size} bytes)`)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2000);

  return {
    id: `pdf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: file.name.replace(/\.pdf$/i, ''),
    fileName: file.name,
    sizeBytes: file.size,
    extractedText: cleaned,
    addedAtIso: new Date().toISOString()
  };
}
