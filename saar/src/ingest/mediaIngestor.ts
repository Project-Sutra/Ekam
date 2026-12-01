import { Capacitor } from '@capacitor/core';
import * as pdfjsLib from 'pdfjs-dist';
import { saveAudioFileToDisk } from '../common/localStore';
import { AudioRecordItem, AudioSourceKind, PdfSourceItem, PostureMode } from '../types/saar';

export function inferAudioMimeType(fileName: string, fallbackMime?: string): string {
  if (fallbackMime && fallbackMime.startsWith('audio/')) {
    return fallbackMime;
  }
  const lower = (fileName || '').toLowerCase();
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.m4a') || lower.endsWith('.mp4')) return 'audio/mp4';
  if (lower.endsWith('.aac')) return 'audio/aac';
  if (lower.endsWith('.ogg') || lower.endsWith('.opus')) return 'audio/ogg';
  if (lower.endsWith('.webm')) return 'audio/webm';
  if (lower.endsWith('.flac')) return 'audio/flac';
  return 'audio/wav';
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Failed to read file as base64.'));
    reader.readAsDataURL(file);
  });
}

export async function ingestUploadedAudioFile(
  file: File,
  opts: { posture: PostureMode; sourceKind: AudioSourceKind }
): Promise<AudioRecordItem> {
  const id = `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const mimeType = inferAudioMimeType(file.name, file.type);

  let storagePath: string | undefined;
  let playbackUrl: string | undefined;

  if (Capacitor.isNativePlatform()) {
    const base64 = await fileToBase64(file);
    storagePath = await saveAudioFileToDisk(id, file.name, base64);
  } else {
    playbackUrl = URL.createObjectURL(file);
  }

  return {
    id,
    title: file.name,
    sourceKind: opts.sourceKind,
    posture: opts.posture,
    createdAtIso: new Date().toISOString(),
    mimeType,
    sizeBytes: file.size,
    storagePath,
    dataUrlOrBlobUrl: playbackUrl
  };
}

async function extractTextFromPdfFile(file: File): Promise<string> {
  // Import worker module directly so pdfjs-dist runs reliably inside Android WebView
  if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
    try {
      // @ts-ignore — pdf.worker.min.mjs has no TypeScript declaration file
      await import('pdfjs-dist/build/pdf.worker.min.mjs');
    } catch {
      // Fallback to URL if direct import is unavailable
      pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url
      ).toString();
    }
  }

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
    useSystemFonts: true
  });
  const pdf = await loadingTask.promise;
  const pageTexts: string[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const strings = content.items
      .map((item) => ('str' in item ? String(item.str) : ''))
      .filter(Boolean);
    if (strings.length > 0) {
      pageTexts.push(`[Page ${pageNum}]\n${strings.join(' ')}`);
    }
  }

  return pageTexts.join('\n\n').trim();
}

export async function ingestPdfOrTextFile(file: File): Promise<PdfSourceItem> {
  const lower = file.name.toLowerCase();
  let extractedText = '';

  if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
    extractedText = await extractTextFromPdfFile(file);
  } else {
    extractedText = (await file.text()).trim();
  }

  return {
    id: `pdf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: file.name,
    fileName: file.name,
    sizeBytes: file.size,
    extractedText: extractedText.slice(0, 40000),
    addedAtIso: new Date().toISOString()
  };
}
