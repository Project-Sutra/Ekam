import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export type ExportFormat = 'txt' | 'docx' | 'pdf' | 'sutramandal';

function sanitizeFileBase(title: string): string {
  return (title || 'saar_export')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'saar_export';
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...Array.from(sub));
  }
  return btoa(binary);
}

function xmlEscape(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// --- Pure-TS Store-Mode ZIP builder for valid .docx files ---
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBytes(entries: Array<{ name: string; content: string }>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = encoder.encode(entry.content);
    const crc = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0, true);
    lv.setUint16(8, 0, true); // store (no compression)
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of localParts) {
    out.set(p, pos);
    pos += p.length;
  }
  for (const p of centralParts) {
    out.set(p, pos);
    pos += p.length;
  }
  out.set(eocd, pos);
  return out;
}

function buildDocxBytes(title: string, bodyText: string): Uint8Array {
  const lines = bodyText.replace(/\r\n/g, '\n').split('\n');
  const paragraphs: string[] = [];

  // Title paragraph
  paragraphs.push(
    `<w:p><w:pPr><w:spacing w:after="200"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="36"/><w:color w:val="1E1D1B"/></w:rPr><w:t>${xmlEscape(title)}</w:t></w:r></w:p>`
  );
  paragraphs.push(
    `<w:p><w:pPr><w:spacing w:after="240"/></w:pPr><w:r><w:rPr><w:i/><w:sz w:val="18"/><w:color w:val="6B655B"/></w:rPr><w:t>Exported from Saar · Project Sutra (${new Date().toLocaleDateString()})</w:t></w:r></w:p>`
  );

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      paragraphs.push('<w:p/>');
      continue;
    }
    if (trimmed.startsWith('### ') || trimmed.startsWith('## ') || trimmed.startsWith('# ')) {
      const heading = trimmed.replace(/^#+\s*/, '').replace(/\*\*/g, '');
      paragraphs.push(
        `<w:p><w:pPr><w:spacing w:before="200" w:after="100"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="26"/><w:color w:val="C2593F"/></w:rPr><w:t>${xmlEscape(heading)}</w:t></w:r></w:p>`
      );
    } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      const bullet = trimmed.replace(/^[-*]\s+/, '').replace(/\*\*/g, '');
      paragraphs.push(
        `<w:p><w:pPr><w:ind w:left="360"/><w:spacing w:after="80"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">• ${xmlEscape(bullet)}</w:t></w:r></w:p>`
      );
    } else {
      const clean = trimmed.replace(/\*\*/g, '');
      paragraphs.push(
        `<w:p><w:pPr><w:spacing w:after="120"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${xmlEscape(clean)}</w:t></w:r></w:p>`
      );
    }
  }

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphs.join('\n    ')}
    <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body>
</w:document>`;

  return buildZipBytes([
    { name: '[Content_Types].xml', content: contentTypes },
    { name: '_rels/.rels', content: rels },
    { name: 'word/document.xml', content: documentXml }
  ]);
}

// --- Pure-TS Multi-Page PDF 1.4 Generator ---
function pdfSafeAscii(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '*')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapText(text: string, maxChars: number): string[] {
  const out: string[] = [];
  for (const para of text.replace(/\r\n/g, '\n').split('\n')) {
    const clean = para.replace(/\*\*/g, '').trim();
    if (!clean) {
      out.push('');
      continue;
    }
    const words = clean.split(/\s+/);
    let line = '';
    for (const w of words) {
      if ((line + ' ' + w).trim().length > maxChars) {
        if (line) out.push(line);
        line = w;
      } else {
        line = line ? `${line} ${w}` : w;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

function buildPdfBytes(title: string, bodyText: string): Uint8Array {
  const headerLines = [title, `Exported from Saar · Project Sutra (${new Date().toLocaleDateString()})`, ''];
  const allLines = [...headerLines, ...wrapText(bodyText, 82)];
  const linesPerPage = 46;
  const pages: string[][] = [];
  for (let i = 0; i < allLines.length; i += linesPerPage) {
    pages.push(allLines.slice(i, i + linesPerPage));
  }
  if (pages.length === 0) pages.push([title]);

  const objects: string[] = [];
  const addObj = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  const fontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const boldFontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const pageIds: number[] = [];

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const lines = pages[pIdx];
    const cmds: string[] = ['BT'];
    let y = 760;
    for (let lIdx = 0; lIdx < lines.length; lIdx++) {
      const line = lines[lIdx];
      const isTitle = pIdx === 0 && lIdx === 0;
      const isHeading = line.startsWith('#') || (pIdx === 0 && lIdx === 0);
      const fontRef = isHeading ? '/F2' : '/F1';
      const fontSize = isTitle ? 16 : line.startsWith('#') ? 12 : 10;
      const display = pdfSafeAscii(line.replace(/^#+\s*/, ''));
      cmds.push(`${fontRef} ${fontSize} Tf 1 0 0 1 54 ${y} Tm (${display}) Tj`);
      y -= isTitle ? 22 : 15;
    }
    cmds.push('ET');
    const stream = cmds.join('\n');
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent PAGES_REF /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R /F2 ${boldFontId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  const pagesId = addObj(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`
  );
  for (const pid of pageIds) {
    objects[pid - 1] = objects[pid - 1].replace('PAGES_REF', `${pagesId} 0 R`);
  }
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;

  return new TextEncoder().encode(pdf);
}

// --- Sutramandal Hierarchical Mindmap (.json) Builder ---
interface MindmapNode {
  id: string;
  text: string;
  children: MindmapNode[];
}

function buildSutramandalJson(title: string, bodyText: string): string {
  const root: MindmapNode = { id: 'root', text: title, children: [] };
  let currentBranch: MindmapNode | null = null;
  let counter = 1;

  for (const raw of bodyText.replace(/\r\n/g, '\n').split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === '---') continue;

    if (trimmed.startsWith('#') || /^\d+\)\s+/.test(trimmed) || /^\*\*[^*]+\*\*:?$/.test(trimmed)) {
      const label = trimmed.replace(/^#+\s*/, '').replace(/^\d+\)\s*/, '').replace(/\*\*/g, '').replace(/:$/, '').trim();
      if (!label) continue;
      currentBranch = { id: `n_${counter++}`, text: label, children: [] };
      root.children.push(currentBranch);
    } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ') || trimmed.startsWith('• ')) {
      const item = trimmed.replace(/^[-*•]\s+/, '').replace(/\*\*/g, '').trim();
      if (!item) continue;
      const node: MindmapNode = { id: `n_${counter++}`, text: item, children: [] };
      if (currentBranch) {
        currentBranch.children.push(node);
      } else {
        root.children.push(node);
      }
    } else {
      const clean = trimmed.replace(/\*\*/g, '');
      const node: MindmapNode = { id: `n_${counter++}`, text: clean, children: [] };
      if (currentBranch) {
        currentBranch.children.push(node);
      } else {
        currentBranch = { id: `n_${counter++}`, text: 'Key Notes', children: [node] };
        root.children.push(currentBranch);
      }
    }
  }

  return JSON.stringify(
    {
      app: 'Sutramandal',
      format: 'sutramandal-mindmap-v1',
      exportedFrom: 'Saar',
      exportedAtIso: new Date().toISOString(),
      title,
      root
    },
    null,
    2
  );
}

export async function exportArtifactFormatted(
  title: string,
  bodyText: string,
  format: ExportFormat
): Promise<string> {
  const base = sanitizeFileBase(title);
  let fileName = `${base}.txt`;
  let mime = 'text/plain;charset=utf-8';
  let textPayload: string | null = null;
  let binaryPayload: Uint8Array | null = null;

  if (format === 'txt') {
    fileName = `${base}.txt`;
    mime = 'text/plain;charset=utf-8';
    textPayload = `${title}\n${'='.repeat(Math.min(title.length, 48))}\n\n${bodyText}`;
  } else if (format === 'docx') {
    fileName = `${base}.docx`;
    mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    binaryPayload = buildDocxBytes(title, bodyText);
  } else if (format === 'pdf') {
    fileName = `${base}.pdf`;
    mime = 'application/pdf';
    binaryPayload = buildPdfBytes(title, bodyText);
  } else if (format === 'sutramandal') {
    fileName = `${base}_sutramandal.json`;
    mime = 'application/json;charset=utf-8';
    textPayload = buildSutramandalJson(title, bodyText);
  }

  if (Capacitor.isNativePlatform()) {
    const path = `exports/${fileName}`;
    if (binaryPayload) {
      await Filesystem.writeFile({
        path,
        data: uint8ToBase64(binaryPayload),
        directory: Directory.Cache,
        recursive: true
      });
    } else {
      await Filesystem.writeFile({
        path,
        data: textPayload || '',
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
        recursive: true
      });
    }
    const uriRes = await Filesystem.getUri({ path, directory: Directory.Cache });
    await Share.share({
      title: fileName,
      url: uriRes.uri,
      dialogTitle: `Export ${fileName}`
    });
    return `Exported ${fileName}`;
  }

  const blob = binaryPayload
    ? new Blob([binaryPayload.buffer as ArrayBuffer], { type: mime })
    : new Blob([textPayload || ''], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return `Downloaded ${fileName}`;
}
