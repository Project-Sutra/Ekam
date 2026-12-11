import { useEffect, useState } from 'react';

export type FormFactor = 'pocket' | 'console';

const CONSOLE_BREAKPOINT_PX = 600;

function readLogicalViewportWidth(): number {
  if (typeof window === 'undefined') return 0;
  const candidates = [
    window.innerWidth,
    document.documentElement?.clientWidth || 0,
    window.visualViewport?.width ? Math.round(window.visualViewport.width) : 0,
  ].filter((n) => Number.isFinite(n) && n > 0);
  // On Pixel Fold transitions, innerWidth and clientWidth settle cleanly even when
  // visualViewport momentarily reports a pinched/pre-fold scale.
  return candidates.length > 0 ? candidates[0] : 0;
}

function detectFormFactor(): FormFactor {
  const width = readLogicalViewportWidth();
  if (width >= CONSOLE_BREAKPOINT_PX) return 'console';
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    if (window.matchMedia(`(min-width: ${CONSOLE_BREAKPOINT_PX}px)`).matches) {
      return 'console';
    }
  }
  return 'pocket';
}

/**
 * Tracks Pixel Fold cover screen (pocket < 600px) ↔ inner unfolded display (console >= 600px),
 * with multi-frame settle re-checks so Android WebView layout & FolioReader pagination never stall
 * mid-hinge transition.
 */
export function useFormFactor(): FormFactor {
  const [formFactor, setFormFactor] = useState<FormFactor>(() =>
    typeof window !== 'undefined' ? detectFormFactor() : 'pocket'
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;

    let rafId = 0;
    const timers: number[] = [];

    const commit = () => {
      const next = detectFormFactor();
      setFormFactor((prev) => (prev === next ? prev : next));
    };

    const scheduleSettleCheck = () => {
      commit();
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(commit);
      while (timers.length > 0) {
        window.clearTimeout(timers.pop());
      }
      // Pixel Fold WebView updates visualViewport & clientWidth across 100–350ms after hinge change
      timers.push(window.setTimeout(commit, 120));
      timers.push(window.setTimeout(commit, 320));
    };

    scheduleSettleCheck();

    window.addEventListener('resize', scheduleSettleCheck);
    window.addEventListener('orientationchange', scheduleSettleCheck);
    window.visualViewport?.addEventListener('resize', scheduleSettleCheck);
    window.screen?.orientation?.addEventListener?.('change', scheduleSettleCheck);

    const mql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia(`(min-width: ${CONSOLE_BREAKPOINT_PX}px)`)
        : null;
    mql?.addEventListener?.('change', scheduleSettleCheck);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && document.documentElement) {
      ro = new ResizeObserver(() => scheduleSettleCheck());
      ro.observe(document.documentElement);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      while (timers.length > 0) {
        window.clearTimeout(timers.pop());
      }
      window.removeEventListener('resize', scheduleSettleCheck);
      window.removeEventListener('orientationchange', scheduleSettleCheck);
      window.visualViewport?.removeEventListener('resize', scheduleSettleCheck);
      window.screen?.orientation?.removeEventListener?.('change', scheduleSettleCheck);
      mql?.removeEventListener?.('change', scheduleSettleCheck);
      ro?.disconnect();
    };
  }, []);

  return formFactor;
}
