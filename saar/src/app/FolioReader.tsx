import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { FormFactor } from './useFormFactor';

export type FolioSheet = 'shruti' | 'smaran' | 'mannan';
export type ReadingMode = 'folio' | 'scroll';

export interface FolioRunItem {
  id: string;
  label: string;
  text: string;
  actions?: React.ReactNode;
  speakerRoster?: React.ReactNode;
}

interface FolioReaderProps {
  shrutiRuns: FolioRunItem[];
  smaranRuns: FolioRunItem[];
  mannanRuns: FolioRunItem[];
  activeSheet: FolioSheet;
  onChangeSheet: (sheet: FolioSheet) => void;
  formFactor: FormFactor;
  /** Optional single-sheet mode (e.g., Manthan Mannan synthesis reader) */
  singleSheetLabel?: string;
  emptyPlaceholder?: string;
}

const SHEET_ORDER: { id: FolioSheet; code: string; label: string }[] = [
  { id: 'shruti', code: '01', label: 'SHRUTI' },
  { id: 'smaran', code: '02', label: 'SMARAN' },
  { id: 'mannan', code: '03', label: 'MANNAN' }
];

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

    const sentences = block.split(/(?<=[.!?।])\s+/);
    for (const sentence of sentences) {
      if (sentence.length <= charsPerPage) {
        appendUnit(sentence, current.endsWith('\n') ? '' : ' ');
        continue;
      }

      const words = sentence.split(/\s+/);
      for (const word of words) {
        appendUnit(word, ' ');
      }
    }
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
  formFactor,
  singleSheetLabel,
  emptyPlaceholder
}) => {
  const [readingMode, setReadingMode] = useState<ReadingMode>('folio');
  const [pageIndex, setPageIndex] = useState(0);
  const [selectedRunIdx, setSelectedRunIdx] = useState(0);
  const [turnDir, setTurnDir] = useState<'forward' | 'backward'>('forward');
  const [flipKey, setFlipKey] = useState(0);
  const [dragTiltDeg, setDragTiltDeg] = useState(0);
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);

  const runs = singleSheetLabel
    ? mannanRuns
    : activeSheet === 'shruti'
    ? shrutiRuns
    : activeSheet === 'smaran'
    ? smaranRuns
    : mannanRuns;

  useEffect(() => {
    setSelectedRunIdx(0);
    setPageIndex(0);
    setDragTiltDeg(0);
  }, [activeSheet, runs.length]);

  const activeRun = runs[Math.min(selectedRunIdx, Math.max(0, runs.length - 1))];
  const sheetText = activeRun?.text || '';

  const charsPerPage = formFactor === 'console' ? 880 : 560;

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
    setTurnDir('forward');
    setFlipKey((k) => k + 1);
  };

  const goToPage = (nextPage: number) => {
    const clamped = Math.max(0, Math.min(pages.length - 1, nextPage));
    if (clamped !== safePage) {
      setTurnDir(clamped > safePage ? 'forward' : 'backward');
      setPageIndex(clamped);
      setFlipKey((k) => k + 1);
    }
    setDragTiltDeg(0);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (readingMode !== 'folio' || pages.length <= 1) return;
    const t = e.touches[0];
    touchStartX.current = t.clientX;
    touchStartY.current = t.clientY;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (readingMode !== 'folio' || pages.length <= 1) return;
    if (touchStartX.current === null || touchStartY.current === null) return;
    const t = e.touches[0];
    const dx = t.clientX - touchStartX.current;
    const dy = t.clientY - touchStartY.current;
    if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) {
      // Interactive live page-fold tilt following finger drag
      const normalized = Math.max(-1, Math.min(1, dx / 180));
      setDragTiltDeg(normalized * 24);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (readingMode !== 'folio' || pages.length <= 1) {
      setDragTiltDeg(0);
      return;
    }
    if (touchStartX.current === null || touchStartY.current === null) {
      setDragTiltDeg(0);
      return;
    }
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStartX.current;
    const dy = t.clientY - touchStartY.current;
    touchStartX.current = null;
    touchStartY.current = null;

    if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) {
        goToPage(safePage + 1);
      } else {
        goToPage(safePage - 1);
      }
    } else {
      setDragTiltDeg(0);
    }
  };

  return (
    <section
      className={`saar-folio ${formFactor === 'console' ? 'saar-folio--console' : ''}`}
      aria-label="Distillation Folio"
    >
      <div className="saar-folio-bar">
        {singleSheetLabel ? (
          <div className="saar-folio-sheets">
            <span className="saar-folio-tab is-active">
              <span className="saar-folio-num">03</span>
              <span>{singleSheetLabel}</span>
              {runs.length > 0 && <span className="saar-folio-badge">{runs.length}</span>}
            </span>
          </div>
        ) : (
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
        )}

        <button
          type="button"
          className="saar-micro-toggle"
          onClick={() => setReadingMode((m) => (m === 'folio' ? 'scroll' : 'folio'))}
          title="Switch between Book Folio Pages and Continuous Scroll"
        >
          {readingMode === 'folio' ? 'BOOK FOLIO' : 'SCROLL'}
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
                  setTurnDir('forward');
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

      {activeRun?.speakerRoster}

      <div
        className={`saar-folio-page ${
          readingMode === 'scroll' ? 'is-scroll' : 'is-paged'
        }`}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        {!activeRun ? (
          <p className="saar-folio-empty">
            {emptyPlaceholder ||
              (activeSheet === 'shruti'
                ? 'No Shruti transcript yet. Flip the lever to record or import, then tap Run Active Tape.'
                : activeSheet === 'smaran'
                ? 'No Smaran reflection yet. Run Active Tape with SHR+SMR or tap ⋯ → + Run Smaran.'
                : 'No Mannan synthesis linked to this tape yet. Turn the knob to MNN or open Manthan.')}
          </p>
        ) : readingMode === 'scroll' ? (
          <div className="saar-folio-body">{sheetText}</div>
        ) : (
          <div
            key={`${activeSheet}-${selectedRunIdx}-${safePage}-${flipKey}`}
            className={`saar-folio-body saar-book-leaf is-${turnDir}`}
            style={
              dragTiltDeg !== 0
                ? {
                    transform: `perspective(1400px) rotateY(${dragTiltDeg}deg)`,
                    boxShadow:
                      dragTiltDeg < 0
                        ? '-14px 4px 24px rgba(24, 20, 16, 0.14)'
                        : '14px 4px 24px rgba(24, 20, 16, 0.14)'
                  }
                : undefined
            }
          >
            {pages[safePage]}
          </div>
        )}
      </div>

      <footer className="saar-folio-footer">
        {!singleSheetLabel ? (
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
        ) : (
          <span className="saar-folio-meta">MANTHAN FOLIO</span>
        )}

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
