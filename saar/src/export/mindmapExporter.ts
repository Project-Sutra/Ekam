export interface MindmapNode {
  id: string;
  label: string;
  note?: string;
  side?: 'left' | 'right';
  children: MindmapNode[];
}

export interface SutramandalExportDoc {
  schema: 'sutramandal.mindmap';
  schemaVersion: '1.0';
  sourceApp: 'saar';
  exportedAtIso: string;
  title: string;
  stage: 'shruti' | 'smaran' | 'mannan';
  root: MindmapNode;
}

export function buildMindmapTree(
  title: string,
  markdown: string,
  stage: 'shruti' | 'smaran' | 'mannan'
): SutramandalExportDoc {
  let seq = 1;
  const nextId = () => `n_${seq++}`;

  const root: MindmapNode = {
    id: 'n_root',
    label: title.trim() || 'Saar Distillation',
    children: []
  };

  const lines = markdown.split(/\r?\n/);
  let currentH2: MindmapNode | null = null;
  let currentH3: MindmapNode | null = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (line.startsWith('## ')) {
      currentH2 = {
        id: nextId(),
        label: line.replace(/^##\s+/, '').trim(),
        children: []
      };
      root.children.push(currentH2);
      currentH3 = null;
    } else if (line.startsWith('### ')) {
      currentH3 = {
        id: nextId(),
        label: line.replace(/^###\s+/, '').trim(),
        children: []
      };
      (currentH2 ?? root).children.push(currentH3);
    } else if (/^([-*•]|\d+\.)\s+/.test(line)) {
      const label = line.replace(/^([-*•]|\d+\.)\s+/, '').trim();
      const parent = currentH3 ?? currentH2 ?? root;
      parent.children.push({ id: nextId(), label, children: [] });
    } else if (!line.startsWith('# ')) {
      const target = currentH3 ?? currentH2 ?? root;
      target.note = target.note ? `${target.note}\n${line}` : line;
    }
  }

  // Fallback for unstructured single-block transcripts: split sentences into child nodes
  if (root.children.length === 0 && root.note) {
    const sentences = root.note
      .split(/(?<=[.!?।])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (sentences.length > 1) {
      delete root.note;
      for (const s of sentences) {
        root.children.push({ id: nextId(), label: s, children: [] });
      }
    }
  }

  root.children.forEach((child, idx) => {
    child.side = idx % 2 === 0 ? 'right' : 'left';
  });

  return {
    schema: 'sutramandal.mindmap',
    schemaVersion: '1.0',
    sourceApp: 'saar',
    exportedAtIso: new Date().toISOString(),
    title: root.label,
    stage,
    root
  };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function renderFreeMindNode(node: MindmapNode, depth: number): string {
  const indent = '  '.repeat(depth);
  const posAttr = depth === 2 && node.side ? ` POSITION="${node.side}"` : '';
  const attrs = `ID="${escapeXml(node.id)}" TEXT="${escapeXml(node.label)}"${posAttr}`;

  if (node.children.length === 0 && !node.note) {
    return `${indent}<node ${attrs}/>`;
  }

  const inner: string[] = [];
  if (node.note) {
    inner.push(
      `${indent}  <richcontent TYPE="NOTE"><html><body><p>${escapeXml(
        node.note
      )}</p></body></html></richcontent>`
    );
  }
  for (const child of node.children) {
    inner.push(renderFreeMindNode(child, depth + 1));
  }
  return `${indent}<node ${attrs}>\n${inner.join('\n')}\n${indent}</node>`;
}

export function exportFreeMindMm(doc: SutramandalExportDoc): string {
  return `<map version="1.0.1">\n${renderFreeMindNode(doc.root, 1)}\n</map>\n`;
}

function renderOpmlNode(node: MindmapNode, depth: number): string {
  const indent = '  '.repeat(depth);
  const noteAttr = node.note ? ` _note="${escapeXml(node.note)}"` : '';
  const attrs = `text="${escapeXml(node.label)}"${noteAttr}`;
  if (node.children.length === 0) {
    return `${indent}<outline ${attrs}/>`;
  }
  const inner = node.children.map((c) => renderOpmlNode(c, depth + 1)).join('\n');
  return `${indent}<outline ${attrs}>\n${inner}\n${indent}</outline>`;
}

export function exportOpml(doc: SutramandalExportDoc): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${escapeXml(doc.title)}</title>`,
    `    <dateCreated>${escapeXml(doc.exportedAtIso)}</dateCreated>`,
    '  </head>',
    '  <body>',
    renderOpmlNode(doc.root, 2),
    '  </body>',
    '</opml>',
    ''
  ].join('\n');
}

export function exportSutramandalJson(doc: SutramandalExportDoc): string {
  return JSON.stringify(doc, null, 2);
}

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

/**
 * Saves and shares a mindmap file cleanly on Android Capacitor WebView
 * (using native Filesystem + Share plugins when available, falling back to Documents
 * or standard browser download on desktop/PWA).
 */
export async function saveAndShareMindmapFile(
  filename: string,
  content: string,
  mimeType: string
): Promise<string> {
  const safeName = filename
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'saar_mindmap.mm';

  const cap = (window as unknown as { Capacitor?: CapacitorRuntime }).Capacitor;
  const isNative = Boolean(cap?.isNativePlatform?.());
  const Filesystem = cap?.Plugins?.Filesystem;
  const Share = cap?.Plugins?.Share;

  if (isNative && Filesystem) {
    // 1. Write to Cache and trigger native Android Share / Save sheet
    if (Share?.share) {
      try {
        await Filesystem.writeFile({
          path: safeName,
          data: content,
          directory: 'CACHE',
          encoding: 'utf8'
        });
        const { uri } = await Filesystem.getUri({
          path: safeName,
          directory: 'CACHE'
        });
        await Share.share({
          title: safeName,
          url: uri,
          files: [uri],
          dialogTitle: `Export ${safeName}`
        });
        return `EXPORTED ${safeName}`;
      } catch (shareErr) {
        // If user cancelled share sheet, don't treat as fatal; otherwise fall through to Documents save
        const msg = shareErr instanceof Error ? shareErr.message.toLowerCase() : '';
        if (msg.includes('cancel')) {
          return `EXPORT CANCELLED (${safeName})`;
        }
      }
    }

    // 2. Fallback on Android: save directly to Documents/Saar/
    try {
      await Filesystem.writeFile({
        path: `Saar/${safeName}`,
        data: content,
        directory: 'DOCUMENTS',
        encoding: 'utf8',
        recursive: true
      });
      return `SAVED TO DOCUMENTS/SAAR/${safeName}`;
    } catch {
      // Fall through to Web Share / Blob fallback
    }
  }

  // 3. Web Share API with File (supported on modern mobile Chrome / Android WebView)
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([content], safeName, { type: mimeType });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ title: safeName, files: [file] });
        return `SHARED ${safeName}`;
      }
    } catch {
      // Fall through to anchor download
    }
  }

  // 4. Desktop / Browser Blob Download
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return `DOWNLOADED ${safeName}`;
}
