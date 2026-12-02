import React, { useEffect, useMemo, useState } from 'react';
import type { FormFactor } from './useFormFactor';

export type FolioSheet = 'shruti' | 'smaran' | 'mannan';
export type ReadingMode = 'folio' | 'scroll';

export interface FolioRunItem {
  id: string;
  label: string;
  text: string;
  actions?: React.ReactNode;
}

interface FolioReaderProps {
  shrutiRuns: FolioRunItem[];
  smaranRuns: FolioRunItem[];
  mannanRuns: FolioRunItem[];
  activeSheet: FolioSheet;
  onChangeSheet: (sheet: FolioSheet) => void;
  formFactor: FormFactor;
}

const SHEET_ORDER: { id: FolioSheet; code: string; label: string }[] = [
  { id: 'shruti', code: '01', label: 'SHRUTI' },
  { id: 'smaran', code: '02', label: 'SMARAN' },
  { id: 'mannan', code: '03', label: 'MANNAN' }
];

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

export const FolioReader: React.FC<FolioReaderProps> = ({
  shrutiRuns,
  smaranRuns,
  mannanRuns,
  activeSheet,
  onChangeSheet,
  formFactor
}) => {
  const [readingMode, setReadingMode] = useState<ReadingMode>('folio');
  const [pageIndex, setPageIndex] = useState(0);
  const [selectedRunIdx, setSelectedRunIdx] = useState(0);

  const runs =
    activeSheet === 'shruti'
      ? shrutiRuns
      : activeSheet === 'smaran'
      ? smaranRuns
      : mannanRuns;

  useEffect(() => {
    setSelectedRunIdx(0);
    setPageIndex(0);
  }, [activeSheet, runs.length]);

  const activeRun = runs[Math.min(selectedRunIdx, Math.max(0, runs.length - 1))];
  const sheetText = activeRun?.text || '';

  const pages = useMemo(
    () => paginateText(sheetText, formFactor === 'console' ? 1450 : 950),
    [sheetText, formFactor]
  );

  const safePage = Math.min(pageIndex, Math.max(0, pages.length - 1));
  const sheetIdx = SHEET_ORDER.findIndex((s) => s.id === activeSheet);

  const selectSheet = (sheet: FolioSheet) => {
    onChangeSheet(sheet);
    setSelectedRunIdx(0);
    setPageIndex(0);
  };

  return (
    <section
      className={`saar-folio ${formFactor === 'console' ? 'saar-folio--console' : ''}`}
      aria-label="Distillation Folio"
    >
      <div className="saar-folio-bar">
        <div className="saar-folio-sheets" role="tablist">
          {SHEET_ORDER.map((s) => {
            const count =
              s.id === 'shruti'
                ? shrutiRuns.length
                : s.id === 'smaran'
                ? smaranRuns.length
                : mannanRuns.length;
            return (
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
                {count > 0 && <span className="saar-folio-badge">{count}</span>}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="saar-micro-toggle"
          onClick={() => setReadingMode((m) => (m === 'folio' ? 'scroll' : 'folio'))}
          title="Switch between Folio Pages and Continuous Scroll"
        >
          {readingMode === 'folio' ? 'FOLIO' : 'SCROLL'}
        </button>
      </div>

      {activeRun && (
        <div className="saar-folio-runbar">
          <div className="saar-folio-runpills">
            {runs.map((r, idx) => (
              <button
                key={r.id}
                type="button"
                className={`saar-tag ${idx === selectedRunIdx ? 'is-active' : ''}`}
                onClick={() => {
                  setSelectedRunIdx(idx);
                  setPageIndex(0);
                }}
              >
                {r.label}
              </button>
            ))}
          </div>
          {activeRun.actions && <div className="saar-run-actions">{activeRun.actions}</div>}
        </div>
      )}

      <div
        className={`saar-folio-page ${
          readingMode === 'scroll' ? 'is-scroll' : 'is-paged'
        }`}
      >
        {!activeRun ? (
          <p className="saar-folio-empty">
            {activeSheet === 'shruti'
              ? 'No Shruti transcript yet. Flip the lever to record or import, then tap Run Active Tape.'
              : activeSheet === 'smaran'
              ? 'No Smaran reflection yet. Turn the knob to SMR or use ⋯ → + Run Smaran on a transcript.'
              : 'No Mannan synthesis linked to this tape yet. Turn the knob to MNN or use Mixer.'}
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
            {SHEET_ORDER[sheetIdx].code} / 03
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
