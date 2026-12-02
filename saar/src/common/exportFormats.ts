export type ExportFormat = 'txt' | 'docx' | 'pdf' | 'md';

interface CapacitorRuntime {
  isNativePlatform?: () => boolean;
  Plugins?: {
    Filesystem?: {
      writeFile: (opts: {
        path: string;
        data: string;
        directory: string;
        encoding?: string;
        recursive?: boolean;
      }) => Promise<{ uri?: string }>;
      getUri: (opts: { path: string; directory: string }) => Promise<{ uri: string }>;
    };
    Share?: {
      share: (opts: {
        title?: string;
        text?: string;
        url?: string;
        files?: string[];
        dialogTitle?: string;
      }) => Promise<unknown>;
    };
  };
}

function sanitizeFileName(raw: string, ext: string): string {
  const base = raw
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 72);
  return `${base || 'saar_export'}.${ext}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildWordCompatibleDocHtml(title: string, body: string): string {
  const paragraphs = body
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return '<p>&nbsp;</p>';
      if (trimmed.startsWith('## ')) {
        return `<h2>${escapeHtml(trimmed.replace(/^##\s+/, ''))}</h2>`;
      }
      if (trimmed.startsWith('### ')) {
        return `<h3>${escapeHtml(trimmed.replace(/^###\s+/, ''))}</h3>`;
      }
      return `<p>${escapeHtml(trimmed)}</p>`;
    })
    .join('\n');

  return [
    '<html xmlns:o="urn:schemas-microsoft-com:office:office"',
    ' xmlns:w="urn:schemas-microsoft-com:office:word"',
    ' xmlns="http://www.w3.org/TR/REC-html40">',
    '<head><meta charset="utf-8"><title>' + escapeHtml(title) + '</title>',
    '<style>body{font-family:Georgia,serif;line-height:1.6;color:#1E1D1B;}h1{font-size:20pt;}h2{font-size:14pt;margin-top:14pt;}p{font-size:11pt;margin:6pt 0;}</style>',
    '</head><body>',
    `<h1>${escapeHtml(title)}</h1>`,
    paragraphs,
    '</body></html>'
  ].join('\n');
}

/**
 * Builds a valid, self-contained multi-page PDF 1.4 binary (no external CDN dependencies).
 */
function buildMinimalPdfBytes(title: string, body: string): Uint8Array {
  const cleanAscii = (s: string) =>
    s
      .normalize('NFKD')
      .replace(/[^\x20-\x7E\n]/g, ' ')
      .replace(/\\/g, '\\')
      .replace(/\(/g, '\(')
      .replace(/\)/g, '\)');

  const wrappedLines: string[] = [];
  const rawParagraphs = `${title}\n${'='.repeat(Math.min(48, Math.max(8, title.length)))}\n\n${body}`.split(
    /\r?\n/
  );
  for (const para of rawParagraphs) {
    const ascii = cleanAscii(para);
    if (!ascii.trim()) {
      wrappedLines.push('');
      continue;
    }
    const words = ascii.split(/\s+/);
    let current = '';
    for (const w of words) {
      if (!current) {
        current = w;
      } else if (current.length + 1 + w.length <= 82) {
        current += ' ' + w;
      } else {
        wrappedLines.push(current);
        current = w;
      }
    }
    if (current) wrappedLines.push(current);
  }

  const linesPerPage = 44;
  const pageChunks: string[][] = [];
  for (let i = 0; i < wrappedLines.length; i += linesPerPage) {
    pageChunks.push(wrappedLines.slice(i, i + linesPerPage));
  }
  if (pageChunks.length === 0) pageChunks.push(['Saar Export']);

  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Font
  objects.push('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj');

  const pageObjIds: number[] = [];
  let nextObjId = 4;
  const pageObjects: string[] = [];

  for (const lines of pageChunks) {
    const pageId = nextObjId++;
    const contentId = nextObjId++;
    pageObjIds.push(pageId);

    const streamOps: string[] = ['BT', '/F1 11 Tf', '14.5 TL', '54 742 Td'];
    for (let idx = 0; idx < lines.length; idx++) {
      if (idx > 0) streamOps.push('T*');
      streamOps.push(`(${lines[idx]}) Tj`);
    }
    streamOps.push('ET');
    const streamData = streamOps.join('\n');

    pageObjects.push(
      `${pageId} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >> endobj`
    );
    pageObjects.push(
      `${contentId} 0 obj << /Length ${streamData.length} >> stream\n${streamData}\nendstream endobj`
    );
  }

  objects.push(
    `2 0 obj << /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${
      pageObjIds.length
    } >> endobj`
  );
  objects.push('3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj');
  objects.push(...pageObjects);

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj + '\n';
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  const out = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) {
    out[i] = pdf.charCodeAt(i) & 0xff;
  }
  return out;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function deliverBinaryOrTextFile(
  fileName: string,
  payload: { text?: string; bytes?: Uint8Array },
  mimeType: string
): Promise<string> {
  const cap = (window as unknown as { Capacitor?: CapacitorRuntime }).Capacitor;
  const isNative = Boolean(cap?.isNativePlatform?.());
  const Filesystem = cap?.Plugins?.Filesystem;
  const Share = cap?.Plugins?.Share;

  if (isNative && Filesystem) {
    const dataToWrite = payload.bytes ? uint8ToBase64(payload.bytes) : payload.text || '';
    const writeOpts = payload.bytes
      ? { path: fileName, data: dataToWrite, directory: 'CACHE' }
      : { path: fileName, data: dataToWrite, directory: 'CACHE', encoding: 'utf8' };

    if (Share?.share) {
      try {
        await Filesystem.writeFile(writeOpts);
        const { uri } = await Filesystem.getUri({ path: fileName, directory: 'CACHE' });
        await Share.share({
          title: fileName,
          url: uri,
          files: [uri],
          dialogTitle: `Export ${fileName}`
        });
        return `EXPORTED ${fileName}`;
      } catch (err) {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('cancel')) {
          return `EXPORT CANCELLED (${fileName})`;
        }
      }
    }

    try {
      const docOpts = payload.bytes
        ? { path: `Saar/${fileName}`, data: dataToWrite, directory: 'DOCUMENTS', recursive: true }
        : {
            path: `Saar/${fileName}`,
            data: dataToWrite,
            directory: 'DOCUMENTS',
            encoding: 'utf8',
            recursive: true
          };
      await Filesystem.writeFile(docOpts);
      return `SAVED TO DOCUMENTS/SAAR/${fileName}`;
    } catch {
      // fall through to Web Share / Blob
    }
  }

  const blob = payload.bytes
    ? new Blob([payload.bytes as unknown as BlobPart], { type: mimeType })
    : new Blob([payload.text || ''], { type: mimeType });

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], fileName, { type: mimeType });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ title: fileName, files: [file] });
        return `SHARED ${fileName}`;
      }
    } catch {
      // fall through to anchor download
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return `DOWNLOADED ${fileName}`;
}

export async function exportArtifactFormatted(
  title: string,
  text: string,
  format: ExportFormat
): Promise<string> {
  if (format === 'txt') {
    const fileName = sanitizeFileName(title, 'txt');
    return deliverBinaryOrTextFile(fileName, { text: `${title}\n\n${text}` }, 'text/plain;charset=utf-8');
  }
  if (format === 'md') {
    const fileName = sanitizeFileName(title, 'md');
    return deliverBinaryOrTextFile(fileName, { text: `# ${title}\n\n${text}` }, 'text/markdown;charset=utf-8');
  }
  if (format === 'docx') {
    const fileName = sanitizeFileName(title, 'doc');
    const html = buildWordCompatibleDocHtml(title, text);
    return deliverBinaryOrTextFile(fileName, { text: html }, 'application/msword');
  }
  const fileName = sanitizeFileName(title, 'pdf');
  const pdfBytes = buildMinimalPdfBytes(title, text);
  return deliverBinaryOrTextFile(fileName, { bytes: pdfBytes }, 'application/pdf');
}
