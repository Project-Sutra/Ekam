import React, { useEffect, useMemo, useRef, useState } from 'react';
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

/**
 * Splits even single-paragraph transcripts cleanly into folio pages
 * at paragraph, sentence, or word boundaries so page-flip always works.
 */
function paginateText(text: string, charsPerPage: number): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [''];
  if (cleaned.length <= charsPerPage) return [cleaned];

  const blocks = cleaned.split(/\n+/).map((b) => b.trim()).filter(Boolean);
  const pages: string[] = [];
  let current = '';

  const flush = () => {
    if (current.trim()) {
      pages.push(current.trim());
      current = '';
    }
  };

  const appendUnit = (unit: string, sep: string) => {
    if (!current) {
      current = unit;
      return;
    }
    if (current.length + sep.length + unit.length <= charsPerPage) {
      current += sep + unit;
    } else {
      flush();
      current = unit;
    }
  };

  for (const block of blocks) {
    if (block.length <= charsPerPage) {
      appendUnit(block, '\n\n');
      continue;
    }

    // Break oversized paragraph by sentences first
    const sentences = block.split(/(?<=[.!?।])\s+/);
    for (const sentence of sentences) {
      if (sentence.length <= charsPerPage) {
        appendUnit(sentence, current.endsWith('\n') ? '' : ' ');
        continue;
      }

      // Break oversized sentence by words
      const words = sentence.split(/\s+/);
      for (const word of words) {
        appendUnit(word, ' ');
      }
    }
    // Keep paragraph separation for next block
    if (current.length > charsPerPage * 0.78) {
      flush();
    }
  }

  flush();
  return pages.length > 0 ? pages : [''];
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
  const [flipKey, setFlipKey] = useState(0);
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);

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

  // Tuned page budget so long transcripts break into readable pages on both Fold & Pocket
  const charsPerPage = formFactor === 'console' ? 900 : 580;

  const pages = useMemo(
    () => paginateText(sheetText, charsPerPage),
    [sheetText, charsPerPage]
  );

  const safePage = Math.min(pageIndex, Math.max(0, pages.length - 1));
  const sheetIdx = SHEET_ORDER.findIndex((s) => s.id === activeSheet);

  const selectSheet = (sheet: FolioSheet) => {
    onChangeSheet(sheet);
    setSelectedRunIdx(0);
    setPageIndex(0);
    setFlipKey((k) => k + 1);
  };

  const goToPage = (nextPage: number) => {
    const clamped = Math.max(0, Math.min(pages.length - 1, nextPage));
    if (clamped !== safePage) {
      setPageIndex(clamped);
      setFlipKey((k) => k + 1);
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (readingMode !== 'folio' || pages.length <= 1) return;
    const t = e.touches[0];
    touchStartX.current = t.clientX;
    touchStartY.current = t.clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (readingMode !== 'folio' || pages.length <= 1) return;
    if (touchStartX.current === null || touchStartY.current === null) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStartX.current;
    const dy = t.clientY - touchStartY.current;
    touchStartX.current = null;
    touchStartY.current = null;

    // Horizontal swipe threshold (ignore vertical scrolling)
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      if (dx < 0) {
        goToPage(safePage + 1);
      } else {
        goToPage(safePage - 1);
      }
    }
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
                  setFlipKey((k) => k + 1);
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
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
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
          <div key={`${activeSheet}-${selectedRunIdx}-${safePage}-${flipKey}`} className="saar-folio-body saar-page-turn">
            {pages[safePage]}
          </div>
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

        {readingMode === 'folio' && activeRun && (
          <div className="saar-folio-nav-group">
            <button
              type="button"
              className="saar-step-btn"
              disabled={safePage === 0}
              onClick={() => goToPage(safePage - 1)}
              aria-label="Previous page"
            >
              ‹ Prev
            </button>
            <span className="saar-folio-meta">
              PAGE {safePage + 1} / {pages.length}
            </span>
            <button
              type="button"
              className="saar-step-btn"
              disabled={safePage >= pages.length - 1}
              onClick={() => goToPage(safePage + 1)}
              aria-label="Next page"
            >
              Next ›
            </button>
          </div>
        )}
      </footer>
    </section>
  );
};
