import React, { useMemo, useState } from 'react';
import type { FormFactor } from './useFormFactor';

export type FolioSheet = 'shruti' | 'smaran' | 'mannan';
export type ReadingMode = 'folio' | 'scroll';

interface FolioReaderProps {
  shrutiText: string;
  smaranText: string;
  mannanText: string;
  activeSheet: FolioSheet;
  onChangeSheet: (sheet: FolioSheet) => void;
  formFactor: FormFactor;
  headerActions?: React.ReactNode;
}

const CHARS_PER_PAGE = 1250;

function paginateText(text: string, charsPerPage: number): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [''];
  const paragraphs = cleaned.split(/\n{2,}/);
  const pages: string[] = [];
  let current = '';

  for (const para of paragraphs) {
    if (current.length + para.length + 2 > charsPerPage && current.length > 0) {
      pages.push(current.trim());
      current = para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }
  if (current.trim()) pages.push(current.trim());
  return pages;
}

const SHEET_ORDER: { id: FolioSheet; code: string; label: string }[] = [
  { id: 'shruti', code: '01', label: 'SHRUTI' },
  { id: 'smaran', code: '02', label: 'SMARAN' },
  { id: 'mannan', code: '03', label: 'MANNAN' }
];

export const FolioReader: React.FC<FolioReaderProps> = ({
  shrutiText,
  smaranText,
  mannanText,
  activeSheet,
  onChangeSheet,
  formFactor,
  headerActions
}) => {
  const [readingMode, setReadingMode] = useState<ReadingMode>('folio');
  const [pageIndex, setPageIndex] = useState(0);

  const sheetText =
    activeSheet === 'shruti'
      ? shrutiText
      : activeSheet === 'smaran'
      ? smaranText
      : mannanText;

  const pages = useMemo(
    () => paginateText(sheetText, formFactor === 'console' ? 1600 : CHARS_PER_PAGE),
    [sheetText, formFactor]
  );

  const safePage = Math.min(pageIndex, Math.max(0, pages.length - 1));
  const sheetIdx = SHEET_ORDER.findIndex((s) => s.id === activeSheet);

  const selectSheet = (sheet: FolioSheet) => {
    onChangeSheet(sheet);
    setPageIndex(0);
  };

  return (
    <section
      className={`saar-folio ${formFactor === 'console' ? 'saar-folio--console' : ''}`}
      aria-label="Distillation Folio"
    >
      <div className="saar-folio-bar">
        <div className="saar-folio-sheets" role="tablist">
          {SHEET_ORDER.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={activeSheet === s.id}
              className={`saar-folio-tab ${activeSheet === s.id ? 'is-active' : ''}`}
              onClick={() => selectSheet(s.id)}
            >
              <span className="saar-folio-num">{s.code}</span>
              <span>{s.label}</span>
            </button>
          ))}
        </div>

        <div className="saar-folio-controls">
          <button
            type="button"
            className="saar-micro-toggle"
            onClick={() =>
              setReadingMode((m) => (m === 'folio' ? 'scroll' : 'folio'))
            }
            title="Switch between Folio Pages and Continuous Scroll"
          >
            {readingMode === 'folio' ? 'FOLIO' : 'SCROLL'}
          </button>
          {headerActions}
        </div>
      </div>

      <div
        className={`saar-folio-page ${
          readingMode === 'scroll' ? 'is-scroll' : 'is-paged'
        }`}
      >
        {!sheetText.trim() ? (
          <p className="saar-folio-empty">
            No {activeSheet} output yet. Select a tape and run the active stage.
          </p>
        ) : readingMode === 'scroll' ? (
          <div className="saar-folio-body">{sheetText}</div>
        ) : (
          <div className="saar-folio-body">{pages[safePage]}</div>
        )}
      </div>

      <footer className="saar-folio-footer">
        <div className="saar-folio-nav-group">
          <button
            type="button"
            className="saar-step-btn"
            disabled={sheetIdx === 0}
            onClick={() => selectSheet(SHEET_ORDER[sheetIdx - 1].id)}
          >
            ‹ Sheet
          </button>
          <span className="saar-folio-meta">
            SHEET {SHEET_ORDER[sheetIdx].code} / 03
          </span>
          <button
            type="button"
            className="saar-step-btn"
            disabled={sheetIdx === SHEET_ORDER.length - 1}
            onClick={() => selectSheet(SHEET_ORDER[sheetIdx + 1].id)}
          >
            Sheet ›
          </button>
        </div>

        {readingMode === 'folio' && pages.length > 1 && (
          <div className="saar-folio-nav-group">
            <button
              type="button"
              className="saar-step-btn"
              disabled={safePage === 0}
              onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
            >
              ‹
            </button>
            <span className="saar-folio-meta">
              PAGE {safePage + 1} / {pages.length}
            </span>
            <button
              type="button"
              className="saar-step-btn"
              disabled={safePage >= pages.length - 1}
              onClick={() => setPageIndex((p) => Math.min(pages.length - 1, p + 1))}
            >
              ›
            </button>
          </div>
        )}
      </footer>
    </section>
  );
};
