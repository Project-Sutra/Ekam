export interface PwaEnvironmentInfo {
  isIos: boolean;
  isSafari: boolean;
  isStandalone: boolean;
  isNativeCapacitor: boolean;
  preferredAudioMime: string;
}

export function detectPwaEnvironment(): PwaEnvironmentInfo {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      isIos: false,
      isSafari: false,
      isStandalone: false,
      isNativeCapacitor: false,
      preferredAudioMime: 'audio/webm'
    };
  }

  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isSafari = /Safari/.test(ua) && !/Chrome|CriOS|FxiOS|EdgiOS/.test(ua);
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as unknown as { standalone?: boolean }).standalone === true;

  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } })
    .Capacitor;
  const isNativeCapacitor = Boolean(cap?.isNativePlatform?.());

  return {
    isIos,
    isSafari,
    isStandalone,
    isNativeCapacitor,
    preferredAudioMime: getBestSafariSafeAudioMime()
  };
}

/**
 * Selects the safest recording MIME type across iOS Safari (audio/mp4 / audio/aac)
 * and Android/Desktop WebView (audio/webm;codecs=opus).
 */
export function getBestSafariSafeAudioMime(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'audio/mp4';
  }
  const candidates = [
    'audio/mp4',
    'audio/aac',
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus'
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // continue
    }
  }
  return '';
}

/**
 * Unlocks iOS Safari Web Audio on user tap so decodeAudioData & playback never stall.
 */
export async function unlockIosWebAudio(): Promise<void> {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(0);
    osc.stop(0.001);
    window.setTimeout(() => ctx.close().catch(() => {}), 50);
  } catch {
    // ignore
  }
}

/**
 * Registers the offline-first PWA service worker when hosted over HTTP(S)
 * (skips inside native Capacitor Android/iOS shells).
 */
export function registerSaarPwaServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  const env = detectPwaEnvironment();
  if (env.isNativeCapacitor) return;
  if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost') {
    return;
  }
  navigator.serviceWorker.register('/sw.js').catch(() => {
    // silent fallback if hosted without sw.js at root
  });
}
