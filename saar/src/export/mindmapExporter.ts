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

export function triggerTextDownload(filename: string, content: string, mimeType: string): void {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]+/g, '_');
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
