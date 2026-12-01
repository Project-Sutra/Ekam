import { Capacitor } from '@capacitor/core';
import { saveAudioFileToDisk } from '../common/localStore';
import { AudioRecordItem, AudioSourceKind, PdfSourceItem, PostureMode } from '../types/saar';

function fileToBase64Payload(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Failed to read audio file ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export async function ingestUploadedAudioFile(
  file: File,
  options: {
    posture: PostureMode;
    sourceKind?: Extract<AudioSourceKind, 'upload' | 'backup'>;
    transcriptHint?: string;
  }
): Promise<AudioRecordItem> {
  const id = `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  let storagePath: string | undefined;
  let playbackUrl: string | undefined;

  if (Capacitor.isNativePlatform()) {
    const base64Payload = await fileToBase64Payload(file);
    storagePath = await saveAudioFileToDisk(id, file.name, base64Payload);
  } else {
    playbackUrl = URL.createObjectURL(file);
  }

  return {
    id,
    title: file.name,
    sourceKind: options.sourceKind ?? 'upload',
    posture: options.posture,
    createdAtIso: new Date().toISOString(),
    mimeType: file.type || 'audio/mpeg',
    sizeBytes: file.size,
    storagePath,
    dataUrlOrBlobUrl: playbackUrl,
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
