import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { FormFactor } from './useFormFactor';

export type FolioSheet = 'shruti' | 'smaran' | 'mannan';
export type ReadingMode = 'folio' | 'scroll';

export interface FolioRunItem {
  id: string;
  label: string;
  text: string;
  /** Optional resolved model badge (e.g. "<resolved-model> (OR)" on OpenRouter calls) */
  modelBadge?: string;
  isOpenRouter?: boolean;
  actions?: React.ReactNode;
  /** Optional linked-translation view bar or lineage badge rendered below the runbar */
  subBar?: React.ReactNode;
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

interface PaginatedResult {
  pages: string[];
  /** Starting character offset of each page in the cleaned text (used to keep place across Fold transitions) */
  offsets: number[];
}

function paginateText(text: string, charsPerPage: number): PaginatedResult {
  const cleaned = text.trim();
  if (!cleaned) return { pages: [''], offsets: [0] };
  if (cleaned.length <= charsPerPage) return { pages: [cleaned], offsets: [0] };

  const blocks = cleaned.split(/\n+/).map((b) => b.trim()).filter(Boolean);
  const pages: string[] = [];
  const offsets: number[] = [];
  let current = '';
  let consumedChars = 0;
  let currentStartOffset = 0;

  const flush = () => {
    if (current.trim()) {
      pages.push(current.trim());
      offsets.push(currentStartOffset);
      consumedChars += current.length;
      currentStartOffset = consumedChars;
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
  return pages.length > 0 ? { pages, offsets } : { pages: [''], offsets: [0] };
}


function renderInlineProse(line: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }
    const raw = match[0];
    if (raw.startsWith('**') && raw.endsWith('**')) {
      nodes.push(<strong key={`${keyPrefix}-b-${idx++}`}>{raw.slice(2, -2)}</strong>);
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      nodes.push(<em key={`${keyPrefix}-i-${idx++}`}>{raw.slice(1, -1)}</em>);
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      nodes.push(
        <code key={`${keyPrefix}-c-${idx++}`} className="saar-md-code">
          {raw.slice(1, -1)}
        </code>
      );
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }
  return nodes.length > 0 ? nodes : [line];
}

const FolioProseContent: React.FC<{ text: string }> = ({ text }) => {
  const blocks = useMemo(() => {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const out: React.ReactNode[] = [];
    let ulItems: React.ReactNode[] = [];
    let olItems: React.ReactNode[] = [];
    let keyIdx = 0;

    const flushLists = () => {
      if (ulItems.length > 0) {
        out.push(<ul key={`ul-${keyIdx++}`}>{ulItems}</ul>);
        ulItems = [];
      }
      if (olItems.length > 0) {
        out.push(<ol key={`ol-${keyIdx++}`}>{olItems}</ol>);
        olItems = [];
      }
    };

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        flushLists();
        continue;
      }

      if (/^[-*_]{3,}$/.test(trimmed)) {
        flushLists();
        out.push(<hr key={`hr-${keyIdx++}`} />);
        continue;
      }

      const speakerMatch = trimmed.match(/^\[([^\]]+)\]\s*(.*)$/);
      if (speakerMatch) {
        flushLists();
        out.push(
          <div key={`spk-${keyIdx++}`} className="saar-md-speaker-turn">
            <span className="saar-md-speaker-badge">{speakerMatch[1]}</span>
            <span>{renderInlineProse(speakerMatch[2], `sp-${keyIdx}`)}</span>
          </div>
        );
        continue;
      }

      const hMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
      if (hMatch) {
        flushLists();
        const level = hMatch[1].length;
        const content = renderInlineProse(hMatch[2], `h-${keyIdx}`);
        if (level === 1) out.push(<h2 key={`h2-${keyIdx++}`}>{content}</h2>);
        else if (level === 2) out.push(<h3 key={`h3-${keyIdx++}`}>{content}</h3>);
        else out.push(<h4 key={`h4-${keyIdx++}`}>{content}</h4>);
        continue;
      }

      const bqMatch = trimmed.match(/^>\s+(.*)$/);
      if (bqMatch) {
        flushLists();
        out.push(
          <blockquote key={`bq-${keyIdx++}`}>
            {renderInlineProse(bqMatch[1], `bq-${keyIdx}`)}
          </blockquote>
        );
        continue;
      }

      const ulMatch = trimmed.match(/^[-*•]\s+(.*)$/);
      if (ulMatch) {
        if (olItems.length > 0) flushLists();
        ulItems.push(
          <li key={`uli-${keyIdx++}`}>{renderInlineProse(ulMatch[1], `ul-${keyIdx}`)}</li>
        );
        continue;
      }

      const olMatch = trimmed.match(/^\d+\.\s+(.*)$/);
      if (olMatch) {
        if (ulItems.length > 0) flushLists();
        olItems.push(
          <li key={`oli-${keyIdx++}`}>{renderInlineProse(olMatch[1], `ol-${keyIdx}`)}</li>
        );
        continue;
      }

      flushLists();
      out.push(<p key={`p-${keyIdx++}`}>{renderInlineProse(trimmed, `p-${keyIdx}`)}</p>);
    }

    flushLists();
    return out;
  }, [text]);

  return <div className="saar-folio-body saar-folio-md">{blocks}</div>;
};

type TurnAnimState = 'idle' | 'turning-next' | 'turning-prev' | 'snap-back';

const TURN_COMMIT_MS = 280;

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
  const [turnAnim, setTurnAnim] = useState<TurnAnimState>('idle');
  const [dragProgress, setDragProgress] = useState(0); // -1 (dragging next/left) .. 0 .. +1 (dragging prev/right)
  const [isDragging, setIsDragging] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);
  const touchStartTime = useRef<number>(0);
  const dragAxisLocked = useRef<'x' | 'y' | null>(null);
  const commitTimerRef = useRef<number | null>(null);
  const prevFormFactorRef = useRef<FormFactor>(formFactor);
  const anchorCharOffsetRef = useRef<number>(0);

  const runs = singleSheetLabel
    ? mannanRuns
    : activeSheet === 'shruti'
    ? shrutiRuns
    : activeSheet === 'smaran'
    ? smaranRuns
    : mannanRuns;

  const activeRun = runs[Math.min(selectedRunIdx, Math.max(0, runs.length - 1))];
  const sheetText = activeRun?.text || '';

  const charsPerPage = formFactor === 'console' ? 880 : 540;

  const { pages, offsets } = useMemo(
    () => paginateText(sheetText, charsPerPage),
    [sheetText, charsPerPage]
  );

  const safePage = Math.min(pageIndex, Math.max(0, pages.length - 1));
  const sheetIdx = SHEET_ORDER.findIndex((s) => s.id === activeSheet);

  // Keep character anchor updated whenever user is settled on a page
  useEffect(() => {
    anchorCharOffsetRef.current = offsets[safePage] ?? 0;
  }, [offsets, safePage]);

  // Preserve reading position proportionally when Pixel Fold folds/unfolds between pocket <-> console
  useEffect(() => {
    if (prevFormFactorRef.current === formFactor) return;
    prevFormFactorRef.current = formFactor;

    if (commitTimerRef.current) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    setIsDragging(false);
    setDragProgress(0);
    setTurnAnim('idle');

    const targetChar = anchorCharOffsetRef.current;
    let bestPage = 0;
    for (let i = 0; i < offsets.length; i++) {
      if (offsets[i] <= targetChar) bestPage = i;
      else break;
    }
    setPageIndex(bestPage);
  }, [formFactor, offsets]);

  // Reset cleanly on sheet or run list change
  useEffect(() => {
    if (commitTimerRef.current) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    setSelectedRunIdx(0);
    setPageIndex(0);
    anchorCharOffsetRef.current = 0;
    setDragProgress(0);
    setIsDragging(false);
    setTurnAnim('idle');
  }, [activeSheet, runs.length]);

  useEffect(() => {
    return () => {
      if (commitTimerRef.current) window.clearTimeout(commitTimerRef.current);
    };
  }, []);

  const selectSheet = (sheet: FolioSheet) => {
    onChangeSheet(sheet);
    setSelectedRunIdx(0);
    setPageIndex(0);
    anchorCharOffsetRef.current = 0;
    setDragProgress(0);
    setIsDragging(false);
    setTurnAnim('idle');
  };

  const triggerPageTurn = (direction: 'next' | 'prev') => {
    const nextIdx = direction === 'next' ? safePage + 1 : safePage - 1;
    if (nextIdx < 0 || nextIdx >= pages.length) {
      setDragProgress(0);
      setIsDragging(false);
      setTurnAnim('idle');
      return;
    }
    if (commitTimerRef.current) {
      window.clearTimeout(commitTimerRef.current);
    }
    setIsDragging(false);
    setTurnAnim(direction === 'next' ? 'turning-next' : 'turning-prev');
    setDragProgress(direction === 'next' ? -1 : 1);

    commitTimerRef.current = window.setTimeout(() => {
      commitTimerRef.current = null;
      setPageIndex(nextIdx);
      setDragProgress(0);
      setTurnAnim('idle');
    }, TURN_COMMIT_MS);
  };

  const resetDragSnapBack = () => {
    setIsDragging(false);
    if (Math.abs(dragProgress) > 0.01) {
      setTurnAnim('snap-back');
      setDragProgress(0);
      if (commitTimerRef.current) window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = window.setTimeout(() => {
        commitTimerRef.current = null;
        setTurnAnim('idle');
      }, 220);
    } else {
      setDragProgress(0);
      setTurnAnim('idle');
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (readingMode !== 'folio' || pages.length <= 1 || turnAnim === 'turning-next' || turnAnim === 'turning-prev') {
      return;
    }
    const t = e.touches[0];
    touchStartX.current = t.clientX;
    touchStartY.current = t.clientY;
    touchStartTime.current = performance.now();
    dragAxisLocked.current = null;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (readingMode !== 'folio' || pages.length <= 1) return;
    if (touchStartX.current === null || touchStartY.current === null) return;
    const t = e.touches[0];
    const dx = t.clientX - touchStartX.current;
    const dy = t.clientY - touchStartY.current;

    if (!dragAxisLocked.current) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      dragAxisLocked.current = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y';
    }
    if (dragAxisLocked.current !== 'x') return;

    // Boundary resistance when dragging past first or last page
    const canGoNext = safePage < pages.length - 1;
    const canGoPrev = safePage > 0;
    const stageWidth = Math.max(220, stageRef.current?.clientWidth || 320);
    let progress = dx / (stageWidth * 0.72);
    if (progress < 0 && !canGoNext) progress *= 0.18;
    if (progress > 0 && !canGoPrev) progress *= 0.18;
    progress = Math.max(-1, Math.min(1, progress));

    setIsDragging(true);
    setTurnAnim('idle');
    setDragProgress(progress);
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (touchStartX.current === null || touchStartY.current === null) {
      resetDragSnapBack();
      return;
    }
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStartX.current;
    const dt = Math.max(16, performance.now() - touchStartTime.current);
    const velocity = Math.abs(dx) / dt; // px/ms
    const wasHorizontal = dragAxisLocked.current === 'x';

    touchStartX.current = null;
    touchStartY.current = null;
    dragAxisLocked.current = null;

    if (!wasHorizontal || readingMode !== 'folio' || pages.length <= 1) {
      resetDragSnapBack();
      return;
    }

    const shouldTurn = Math.abs(dragProgress) >= 0.22 || (velocity >= 0.42 && Math.abs(dx) >= 34);
    if (shouldTurn && dx < 0 && safePage < pages.length - 1) {
      triggerPageTurn('next');
    } else if (shouldTurn && dx > 0 && safePage > 0) {
      triggerPageTurn('prev');
    } else {
      resetDragSnapBack();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (readingMode !== 'folio' || pages.length <= 1) return;
    if (e.key === 'ArrowRight' && safePage < pages.length - 1) {
      e.preventDefault();
      triggerPageTurn('next');
    } else if (e.key === 'ArrowLeft' && safePage > 0) {
      e.preventDefault();
      triggerPageTurn('prev');
    }
  };

  // Compute live 3D spine-hinged book leaf transform and peeking under-leaf
  const isNextGesture = dragProgress < 0 || turnAnim === 'turning-next';
  const isPrevGesture = dragProgress > 0 || turnAnim === 'turning-prev';
  const absP = Math.min(1, Math.abs(dragProgress));

  const peekingPageIndex = isNextGesture
    ? Math.min(pages.length - 1, safePage + 1)
    : isPrevGesture
    ? Math.max(0, safePage - 1)
    : safePage;

  const showUnderLeaf =
    readingMode === 'folio' &&
    pages.length > 1 &&
    (isDragging || turnAnim === 'turning-next' || turnAnim === 'turning-prev') &&
    peekingPageIndex !== safePage;

  // Next page peels forward around left spine (0 -> -108deg); Prev page folds in from left (-96deg -> 0)
  const leafRotateY = isNextGesture
    ? -absP * 108
    : isPrevGesture
    ? -(1 - absP) * 96
    : 0;

  const leafShadowOpacity = isNextGesture || isPrevGesture ? Math.min(0.28, absP * 0.28) : 0;
  const topLeafContent = isPrevGesture && showUnderLeaf ? pages[peekingPageIndex] : pages[safePage];
  const underLeafContent = isPrevGesture && showUnderLeaf ? pages[safePage] : pages[peekingPageIndex];

  return (
    <section
      className={`saar-folio ${
        formFactor === 'console' ? 'saar-folio--console' : 'saar-folio--pocket'
      }`}
      data-form-factor={formFactor}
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
                  anchorCharOffsetRef.current = 0;
                  setDragProgress(0);
                  setTurnAnim('idle');
                }}
              >
                {r.label}
              </button>
            ))}
            {activeRun.modelBadge && (
              <span
                className={`saar-folio-model-pill ${activeRun.isOpenRouter ? 'is-openrouter' : ''}`}
                title={
                  activeRun.isOpenRouter
                    ? `Resolved via OpenRouter: ${activeRun.modelBadge}`
                    : `Model: ${activeRun.modelBadge}`
                }
              >
                {activeRun.modelBadge}
              </span>
            )}
          </div>
          {activeRun.actions && <div className="saar-run-actions">{activeRun.actions}</div>}
        </div>
      )}

      {activeRun?.subBar}
      {activeRun?.speakerRoster}

      <div
        ref={stageRef}
        tabIndex={readingMode === 'folio' ? 0 : -1}
        onKeyDown={handleKeyDown}
        className={`saar-folio-page saar-folio-stage ${
          readingMode === 'scroll' ? 'is-scroll' : 'is-paged'
        }`}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={resetDragSnapBack}
      >
        {!activeRun ? (
          <p className="saar-folio-empty">
            {emptyPlaceholder ||
              (activeSheet === 'shruti'
                ? 'No Shruti transcript yet. Flip the lever to record or import, then tap Run Tape.'
                : activeSheet === 'smaran'
                ? 'No Smaran reflection yet. Run Tape with SHR+SMR or tap ⋯ → + Run Smaran.'
                : 'No Mannan synthesis linked to this tape yet. Turn the knob to MNN or open Manthan.')}
          </p>
        ) : readingMode === 'scroll' ? (
          <FolioProseContent text={sheetText} />
        ) : (
          <div className="saar-book-spread">
            {showUnderLeaf && (
              <div
                className="saar-folio-underleaf"
                aria-hidden="true"
                style={{
                  opacity: isPrevGesture ? 1 - absP * 0.25 : 0.72 + absP * 0.28,
                }}
              >
                <FolioProseContent text={underLeafContent} />
                <div
                  className="saar-underleaf-shade"
                  style={{
                    opacity: isPrevGesture ? absP * 0.26 : (1 - absP) * 0.26,
                  }}
                />
              </div>
            )}

            <div
              className={`saar-folio-topleaf ${
                isDragging ? 'is-dragging' : ''
              } ${turnAnim !== 'idle' ? `is-${turnAnim}` : ''}`}
              style={{
                transform: `rotateY(${leafRotateY.toFixed(2)}deg)`,
                boxShadow:
                  leafShadowOpacity > 0.01
                    ? `${isNextGesture ? 14 : -14}px 8px 28px rgba(28, 30, 33, ${leafShadowOpacity.toFixed(2)})`
                    : 'none',
              }}
            >
              <FolioProseContent text={topLeafContent} />
              {leafShadowOpacity > 0.01 && (
                <div
                  className="saar-leaf-sheen"
                  aria-hidden="true"
                  style={{ opacity: Math.min(0.45, absP * 0.45) }}
                />
              )}
            </div>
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
              disabled={safePage === 0 || turnAnim !== 'idle'}
              onClick={() => triggerPageTurn('prev')}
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
              disabled={safePage >= pages.length - 1 || turnAnim !== 'idle'}
              onClick={() => triggerPageTurn('next')}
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
