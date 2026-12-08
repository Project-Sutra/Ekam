export type ExportFormat = 'txt' | 'docx' | 'pdf';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatInlineMarkdownHtml(line: string): string {
  let out = escapeHtml(line);
  out = out.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '<em>$1</em>');
  out = out.replace(
    /`([^`]+)`/g,
    '<code style="font-family:monospace;background:#f3efe6;padding:1px 4px;border-radius:3px;">$1</code>'
  );
  return out;
}

function markdownToFormattedHtml(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const htmlParts: string[] = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      htmlParts.push('</ul>');
      inList = false;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      closeList();
      continue;
    }

    const speakerMatch = trimmed.match(/^\[([^\]]+)\]\s*(.*)$/);
    if (speakerMatch) {
      closeList();
      const speaker = escapeHtml(speakerMatch[1]);
      const spoken = formatInlineMarkdownHtml(speakerMatch[2]);
      htmlParts.push(
        `<p class="speaker-turn"><span class="speaker-badge">${speaker}</span> ${spoken}</p>`
      );
      continue;
    }

    const hMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
    if (hMatch) {
      closeList();
      const level = Math.min(3, hMatch[1].length);
      const tag = level === 1 ? 'h2' : level === 2 ? 'h3' : 'h4';
      htmlParts.push(`<${tag}>${formatInlineMarkdownHtml(hMatch[2])}</${tag}>`);
      continue;
    }

    const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
    if (bulletMatch) {
      if (!inList) {
        htmlParts.push('<ul>');
        inList = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdownHtml(bulletMatch[1])}</li>`);
      continue;
    }

    const numMatch = trimmed.match(/^\d+\.\s+(.*)$/);
    if (numMatch) {
      if (!inList) {
        htmlParts.push('<ul>');
        inList = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdownHtml(numMatch[1])}</li>`);
      continue;
    }

    closeList();
    htmlParts.push(`<p>${formatInlineMarkdownHtml(trimmed)}</p>`);
  }

  closeList();
  return htmlParts.join('\n');
}

function buildStyledDocumentHtml(title: string, text: string): string {
  const cleanTitle = title.replace(/_/g, ' ').trim();
  const dateStr = new Date().toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const bodyHtml = markdownToFormattedHtml(text);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(cleanTitle)}</title>
<style>
  @page { margin: 22mm 20mm; }
  body {
    font-family: Garamond, "EB Garamond", Georgia, serif;
    color: #26211D;
    background: #FFFFFF;
    line-height: 1.62;
    font-size: 12pt;
    max-width: 740px;
    margin: 0 auto;
    padding: 24px;
  }
  .doc-header {
    border-bottom: 2px solid #B85D3B;
    padding-bottom: 12px;
    margin-bottom: 20px;
  }
  .doc-brand {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: 9pt;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: #B85D3B;
    margin-bottom: 4px;
  }
  h1 {
    font-size: 20pt;
    margin: 0 0 6px 0;
    color: #1F1B18;
    font-weight: 600;
  }
  .doc-meta {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: 9pt;
    color: #6B6258;
  }
  h2 { font-size: 15pt; color: #2B2622; margin: 18px 0 6px; border-bottom: 1px solid #E5DED2; padding-bottom: 3px; }
  h3 { font-size: 13pt; color: #3A332C; margin: 14px 0 4px; }
  h4 { font-size: 11.5pt; color: #4A423A; margin: 12px 0 4px; }
  p { margin: 0 0 10px 0; }
  ul { margin: 4px 0 12px 20px; padding: 0; }
  li { margin-bottom: 5px; }
  .speaker-turn {
    margin: 10px 0;
    padding: 8px 12px;
    background: #FAF7F0;
    border-left: 3px solid #B85D3B;
  }
  .speaker-badge {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: 9.5pt;
    font-weight: 700;
    color: #8E3E22;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    margin-right: 6px;
  }
  .doc-footer {
    margin-top: 28px;
    padding-top: 10px;
    border-top: 1px solid #E5DED2;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: 8.5pt;
    color: #8A8075;
  }
</style>
</head>
<body>
  <div class="doc-header">
    <div class="doc-brand">SAAR · SUTRA LABS</div>
    <h1>${escapeHtml(cleanTitle)}</h1>
    <div class="doc-meta">Exported ${escapeHtml(dateStr)}</div>
  </div>
  <div class="doc-body">
    ${bodyHtml}
  </div>
  <div class="doc-footer">Generated by Saar · Shruti · Smaran · Mannan</div>
</body>
</html>`;
}

// --- Minimal Zero-Dependency OpenXML (.docx) Builder ---

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBlob(files: Array<{ name: string; content: string }>): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes = encoder.encode(file.content);
    const crc = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // Store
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
    cv.setUint16(8, 0x0800, true);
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

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.length;

  const endRecord = new Uint8Array(22);
  const ev = new DataView(endRecord.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const zipParts: BlobPart[] = [
    ...localParts.map((p) => new Uint8Array(p)),
    ...centralParts.map((p) => new Uint8Array(p)),
    new Uint8Array(endRecord),
  ];
  return new Blob(zipParts, {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

function inlineMarkdownToWordRuns(line: string): string {
  const tokens: Array<{ text: string; bold?: boolean; italic?: boolean }> = [];
  const regex = /(\*{2}[^*]+\*{2}|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ text: line.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push({ text: raw.slice(2, -2), bold: true });
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push({ text: raw.slice(1, -1), italic: true });
    }
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < line.length) {
    tokens.push({ text: line.slice(lastIndex) });
  }
  if (tokens.length === 0) tokens.push({ text: line });

  return tokens
    .map((t) => {
      const rPrParts: string[] = [
        '<w:rFonts w:ascii="Garamond" w:hAnsi="Garamond" w:cs="Garamond"/>',
        '<w:sz w:val="24"/><w:szCs w:val="24"/>',
      ];
      if (t.bold) rPrParts.push('<w:b/>');
      if (t.italic) rPrParts.push('<w:i/>');
      return `<w:r><w:rPr>${rPrParts.join('')}</w:rPr><w:t xml:space="preserve">${escapeXml(t.text)}</w:t></w:r>`;
    })
    .join('');
}

function buildDocxBlob(title: string, text: string): Blob {
  const cleanTitle = title.replace(/_/g, ' ').trim();
  const dateStr = new Date().toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const paragraphs: string[] = [];

  // Brand Eyebrow
  paragraphs.push(
    `<w:p><w:pPr><w:spacing w:after="60"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:b/><w:color w:val="B85D3B"/><w:sz w:val="18"/></w:rPr><w:t>SAAR · SUTRA LABS</w:t></w:r></w:p>`
  );

  // Title
  paragraphs.push(
    `<w:p><w:pPr><w:spacing w:after="80"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Garamond" w:hAnsi="Garamond"/><w:b/><w:color w:val="1F1B18"/><w:sz w:val="40"/></w:rPr><w:t>${escapeXml(cleanTitle)}</w:t></w:r></w:p>`
  );

  // Exported Date + Terracotta bottom rule
  paragraphs.push(
    `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="12" w:space="6" w:color="B85D3B"/></w:pBdr><w:spacing w:after="240"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:color w:val="6B6258"/><w:sz w:val="18"/></w:rPr><w:t>Exported ${escapeXml(dateStr)}</w:t></w:r></w:p>`
  );

  const lines = text.replace(/\r\n/g, '\n').split('\n');
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Speaker turn: [Speaker 1] ...
    const speakerMatch = trimmed.match(/^\[([^\]]+)\]\s*(.*)$/);
    if (speakerMatch) {
      const speaker = escapeXml(speakerMatch[1].toUpperCase());
      const spokenRuns = inlineMarkdownToWordRuns(speakerMatch[2]);
      paragraphs.push(
        `<w:p><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="B85D3B"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="FAF7F0"/><w:ind w:left="160"/><w:spacing w:before="80" w:after="120" w:line="310" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:b/><w:color w:val="8E3E22"/><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">${speaker}  </w:t></w:r>${spokenRuns}</w:p>`
      );
      continue;
    }

    // Markdown headings
    const hMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const sz = level === 1 ? '30' : level === 2 ? '26' : '24';
      paragraphs.push(
        `<w:p><w:pPr><w:spacing w:before="220" w:after="80"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Garamond" w:hAnsi="Garamond"/><w:b/><w:color w:val="2B2622"/><w:sz w:val="${sz}"/></w:rPr><w:t>${escapeXml(hMatch[2])}</w:t></w:r></w:p>`
      );
      continue;
    }

    // Bullet / numbered list
    const bulletMatch = trimmed.match(/^(?:[-*•]|\d+\.)\s+(.*)$/);
    if (bulletMatch) {
      const runs = inlineMarkdownToWordRuns(bulletMatch[1]);
      paragraphs.push(
        `<w:p><w:pPr><w:ind w:left="360" w:hanging="180"/><w:spacing w:after="80" w:line="300" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Garamond" w:hAnsi="Garamond"/><w:color w:val="B85D3B"/><w:sz w:val="24"/></w:rPr><w:t xml:space="preserve">•  </w:t></w:r>${runs}</w:p>`
      );
      continue;
    }

    // Standard paragraph
    paragraphs.push(
      `<w:p><w:pPr><w:spacing w:after="140" w:line="320" w:lineRule="auto"/></w:pPr>${inlineMarkdownToWordRuns(trimmed)}</w:p>`
    );
  }

  // Footer
  paragraphs.push(
    `<w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="6" w:space="6" w:color="E5DED2"/></w:pBdr><w:spacing w:before="280"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:color w:val="8A8075"/><w:sz w:val="17"/></w:rPr><w:t>Generated by Saar · Shruti · Smaran · Mannan</w:t></w:r></w:p>`
  );

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphs.join('\n    ')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1260" w:right="1152" w:bottom="1260" w:left="1152"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  return buildZipBlob([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: relsXml },
    { name: 'word/document.xml', content: documentXml },
  ]);
}

function sanitizeFileName(title: string): string {
  return (
    title
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 80) || 'saar_export'
  );
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function exportArtifactFormatted(
  title: string,
  text: string,
  format: ExportFormat
): Promise<string> {
  const safeName = sanitizeFileName(title);

  if (format === 'txt') {
    const cleanTitle = title.replace(/_/g, ' ').trim();
    const header = `${cleanTitle}\n${'='.repeat(Math.min(60, cleanTitle.length))}\nExported: ${new Date().toLocaleString()}\n\n`;
    const blob = new Blob([header + text], { type: 'text/plain;charset=utf-8' });
    triggerBlobDownload(blob, `${safeName}.txt`);
    return `Exported ${safeName}.txt`;
  }

  if (format === 'docx') {
    const blob = buildDocxBlob(title, text);
    triggerBlobDownload(blob, `${safeName}.docx`);
    return `Exported formatted Word document (${safeName}.docx)`;
  }

  const html = buildStyledDocumentHtml(title, text);
  const printWin = window.open('', '_blank', 'width=840,height=960');
  if (printWin) {
    printWin.document.open();
    printWin.document.write(html);
    printWin.document.close();
    printWin.focus();
    setTimeout(() => {
      printWin.print();
    }, 250);
    return `Opened formatted PDF print view for ${safeName}`;
  }

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  triggerBlobDownload(blob, `${safeName}.html`);
  return `Popup blocked — downloaded formatted ${safeName}.html (open & Print to PDF)`;
}
