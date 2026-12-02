export interface AudioGuardResult {
  ok: boolean;
  reason?: string;
  code?:
    | 'EMPTY_FILE'
    | 'UNSUPPORTED_FORMAT'
    | 'DECODE_FAILED'
    | 'SILENT_AUDIO'
    | 'NON_VOICE_AUDIO';
  durationSec?: number;
}

// Strict compliant voice formats only (hard-blocks .mp3, .off, etc.)
const ALLOWED_EXTENSIONS = new Set(['wav', 'm4a', 'aac', 'ogg', 'webm', 'flac']);

function getExtension(filename: string): string {
  const parts = filename.toLowerCase().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

export async function validateAudioFile(file: File): Promise<AudioGuardResult> {
  if (!file || file.size === 0) {
    return {
      ok: false,
      code: 'EMPTY_FILE',
      reason: 'File is empty (0 bytes) and cannot be imported.'
    };
  }

  const ext = getExtension(file.name);
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_FORMAT',
      reason: `Blocked unsupported format (.${ext || 'unknown'}). Use WAV, M4A, AAC, OGG, WEBM, or FLAC voice audio.`
    };
  }

  let audioCtx: AudioContext | null = null;
  try {
    const AudioContextCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    audioCtx = new AudioContextCtor();

    const rawBuffer = await file.arrayBuffer();
    const decoded = await audioCtx.decodeAudioData(rawBuffer.slice(0));

    if (!decoded || decoded.duration < 0.35) {
      return {
        ok: false,
        code: 'SILENT_AUDIO',
        reason: 'Audio clip is too short (< 0.35s) to contain spoken voice.'
      };
    }

    const voiceCheck = analyzeSpeechLikelihood(decoded);
    if (!voiceCheck.isLikelyVoice) {
      return {
        ok: false,
        code: voiceCheck.isSilent ? 'SILENT_AUDIO' : 'NON_VOICE_AUDIO',
        reason: voiceCheck.reason,
        durationSec: decoded.duration
      };
    }

    return { ok: true, durationSec: decoded.duration };
  } catch {
    return {
      ok: false,
      code: 'DECODE_FAILED',
      reason: `Could not decode "${file.name}". File may be corrupted or non-compliant.`
    };
  } finally {
    if (audioCtx && audioCtx.state !== 'closed') {
      await audioCtx.close().catch(() => {});
    }
  }
}

function analyzeSpeechLikelihood(buffer: AudioBuffer): {
  isLikelyVoice: boolean;
  isSilent: boolean;
  reason?: string;
} {
  const sampleRate = buffer.sampleRate;
  const channel = buffer.getChannelData(0);
  const maxSamples = Math.min(channel.length, sampleRate * 25);
  const frameSize = Math.floor(sampleRate * 0.04); // 40ms frames
  const frameCount = Math.floor(maxSamples / frameSize);

  if (frameCount < 5) {
    return { isLikelyVoice: true, isSilent: false };
  }

  let activeFrames = 0;
  let highEnergyFrames = 0;
  let totalRms = 0;
  let totalZcr = 0;
  const rmsValues: number[] = [];

  for (let f = 0; f < frameCount; f++) {
    const start = f * frameSize;
    let sumSq = 0;
    let crossings = 0;
    for (let i = 1; i < frameSize; i++) {
      const prev = channel[start + i - 1];
      const curr = channel[start + i];
      sumSq += curr * curr;
      if ((prev >= 0 && curr < 0) || (prev < 0 && curr >= 0)) crossings++;
    }
    const rms = Math.sqrt(sumSq / frameSize);
    const zcr = crossings / frameSize;
    rmsValues.push(rms);
    totalRms += rms;
    totalZcr += zcr;

    if (rms > 0.012) activeFrames++;
    if (rms > 0.08) highEnergyFrames++;
  }

  const meanRms = totalRms / frameCount;
  const meanZcr = totalZcr / frameCount;
  const activeRatio = activeFrames / frameCount;

  if (meanRms < 0.004 || activeRatio < 0.04) {
    return {
      isLikelyVoice: false,
      isSilent: true,
      reason: 'Blocked: No audible speech detected (recording is silent).'
    };
  }

  const variance =
    rmsValues.reduce((acc, v) => acc + (v - meanRms) ** 2, 0) / frameCount;
  const cv = Math.sqrt(variance) / (meanRms || 1e-6);

  if (meanZcr > 0.32 && cv < 0.35) {
    return {
      isLikelyVoice: false,
      isSilent: false,
      reason: 'Blocked: Continuous non-voice noise detected instead of speech.'
    };
  }

  const denseLoudRatio = highEnergyFrames / frameCount;
  if (activeRatio > 0.96 && denseLoudRatio > 0.72 && cv < 0.32) {
    return {
      isLikelyVoice: false,
      isSilent: false,
      reason: 'Blocked: Audio appears to be music or non-voice sound.'
    };
  }

  return { isLikelyVoice: true, isSilent: false };
}
