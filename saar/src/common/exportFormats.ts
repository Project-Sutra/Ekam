export type ExportFormat = 'txt' | 'docx' | 'pdf';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatInlineMarkdown(line: string): string {
  let out = escapeHtml(line);
  // Bold **text**
  out = out.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  // Italic *text*
  out = out.replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '<em>$1</em>');
  // Inline code `text`
  out = out.replace(/`([^`]+)`/g, '<code style="font-family:monospace;background:#f3efe6;padding:1px 4px;border-radius:3px;">$1</code>');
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

    // Speaker turn: [Speaker 1] text or [Name] text
    const speakerMatch = trimmed.match(/^\[([^\]]+)\]\s*(.*)$/);
    if (speakerMatch) {
      closeList();
      const speaker = escapeHtml(speakerMatch[1]);
      const spoken = formatInlineMarkdown(speakerMatch[2]);
      htmlParts.push(
        `<p class="speaker-turn"><span class="speaker-badge">${speaker}</span> ${spoken}</p>`
      );
      continue;
    }

    // Headings
    const hMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
    if (hMatch) {
      closeList();
      const level = Math.min(3, hMatch[1].length);
      const tag = level === 1 ? 'h2' : level === 2 ? 'h3' : 'h4';
      htmlParts.push(`<${tag}>${formatInlineMarkdown(hMatch[2])}</${tag}>`);
      continue;
    }

    // Bullet points
    const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
    if (bulletMatch) {
      if (!inList) {
        htmlParts.push('<ul>');
        inList = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdown(bulletMatch[1])}</li>`);
      continue;
    }

    // Numbered list
    const numMatch = trimmed.match(/^\d+\.\s+(.*)$/);
    if (numMatch) {
      if (!inList) {
        htmlParts.push('<ul>');
        inList = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdown(numMatch[1])}</li>`);
      continue;
    }

    closeList();
    htmlParts.push(`<p>${formatInlineMarkdown(trimmed)}</p>`);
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
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="en">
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

function sanitizeFileName(title: string): string {
  return title
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80) || 'saar_export';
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

  const html = buildStyledDocumentHtml(title, text);

  if (format === 'docx') {
    const blob = new Blob(['\ufeff', html], {
      type: 'application/msword;charset=utf-8',
    });
    triggerBlobDownload(blob, `${safeName}.doc`);
    return `Exported formatted Word document (${safeName}.doc)`;
  }

  // Formatted PDF via dedicated print window (preserves Garamond typography, speaker badges, and headings)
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

  // Fallback if popup blocked: download formatted HTML
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  triggerBlobDownload(blob, `${safeName}.html`);
  return `Popup blocked — downloaded formatted ${safeName}.html (open & Print to PDF)`;
}
