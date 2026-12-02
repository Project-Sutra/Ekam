import { PostureMode } from '../types/saar';

export type PostureSelection = 'auto' | PostureMode;

export interface PostureDetectionResult {
  posture: PostureMode;
  confidence: 'high' | 'medium' | 'low';
  reason: string;
}

function inferFromTitleHint(title?: string): PostureMode | null {
  if (!title) return null;
  const lower = title.toLowerCase();
  if (/(samwad|meeting|call|sync|interview|discussion|chat|1on1|standup)/.test(lower)) {
    return 'samwad';
  }
  if (/(vyakhya|lecture|talk|keynote|podcast|webinar|sermon|class|speech)/.test(lower)) {
    return 'vyakhya';
  }
  if (/(swayam|memo|note|journal|diary|thought|idea|reminder)/.test(lower)) {
    return 'swayam';
  }
  return null;
}

/**
 * Classifies an AudioBuffer into Swayam (personal memo), Samwad (multi-speaker dialogue),
 * or Vyakhya (long-form discourse/lecture) using pause cadence, turn alternation,
 * and sustained vocal density.
 */
export function classifyAudioBufferPosture(
  buffer: AudioBuffer,
  titleHint?: string
): PostureDetectionResult {
  const nameMatch = inferFromTitleHint(titleHint);
  const sampleRate = buffer.sampleRate;
  const channel = buffer.getChannelData(0);
  const durationSec = buffer.duration;
  const frameSize = Math.floor(sampleRate * 0.05); // 50ms analysis frames
  const totalFrames = Math.floor(channel.length / frameSize);

  if (totalFrames < 10) {
    return {
      posture: nameMatch ?? 'swayam',
      confidence: 'low',
      reason: 'Short voice note defaulted to Swayam.'
    };
  }

  let voicedFrames = 0;
  let transitions = 0;
  let wasVoiced = false;
  let currentBurstFrames = 0;
  const burstLengthsSec: number[] = [];
  const burstEnergies: number[] = [];
  let burstEnergyAcc = 0;

  for (let f = 0; f < totalFrames; f++) {
    const start = f * frameSize;
    let sumSq = 0;
    for (let i = 0; i < frameSize; i++) {
      const v = channel[start + i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / frameSize);
    const isVoiced = rms > 0.014;

    if (isVoiced) {
      voicedFrames++;
      currentBurstFrames++;
      burstEnergyAcc += rms;
    } else if (wasVoiced && currentBurstFrames > 0) {
      const burstSec = (currentBurstFrames * frameSize) / sampleRate;
      if (burstSec >= 0.25) {
        burstLengthsSec.push(burstSec);
        burstEnergies.push(burstEnergyAcc / currentBurstFrames);
      }
      currentBurstFrames = 0;
      burstEnergyAcc = 0;
    }

    if (isVoiced !== wasVoiced) {
      transitions++;
      wasVoiced = isVoiced;
    }
  }

  if (wasVoiced && currentBurstFrames > 0) {
    const burstSec = (currentBurstFrames * frameSize) / sampleRate;
    if (burstSec >= 0.25) {
      burstLengthsSec.push(burstSec);
      burstEnergies.push(burstEnergyAcc / currentBurstFrames);
    }
  }

  const voicedRatio = voicedFrames / totalFrames;
  const turnsPerMin = (transitions / 2) / Math.max(0.25, durationSec / 60);
  const avgBurstSec =
    burstLengthsSec.length > 0
      ? burstLengthsSec.reduce((a, b) => a + b, 0) / burstLengthsSec.length
      : durationSec;

  // Measure energy variance across distinct speech bursts (different speakers often sit at different mic distances)
  let energySpread = 0;
  if (burstEnergies.length >= 3) {
    const meanE = burstEnergies.reduce((a, b) => a + b, 0) / burstEnergies.length;
    const stdE = Math.sqrt(
      burstEnergies.reduce((acc, e) => acc + (e - meanE) ** 2, 0) / burstEnergies.length
    );
    energySpread = stdE / (meanE || 1e-5);
  }

  if (nameMatch) {
    return {
      posture: nameMatch,
      confidence: 'high',
      reason: `Matched "${nameMatch}" from clip context.`
    };
  }

  // Multi-speaker dialogue: frequent back-and-forth turns + distinct speaker energy shifts
  if (
    durationSec >= 12 &&
    burstLengthsSec.length >= 4 &&
    turnsPerMin >= 11 &&
    (energySpread >= 0.28 || avgBurstSec < 4.2)
  ) {
    return {
      posture: 'samwad',
      confidence: energySpread >= 0.34 ? 'high' : 'medium',
      reason: `Detected conversational turn-taking (${Math.round(turnsPerMin)} turns/min).`
    };
  }

  // Sustained long-form talk / lecture: longer continuous speech blocks and sustained duration
  if (durationSec >= 75 && voicedRatio >= 0.58 && avgBurstSec >= 5.5) {
    return {
      posture: 'vyakhya',
      confidence: 'medium',
      reason: `Detected sustained monologue cadence (${avgBurstSec.toFixed(1)}s avg phrase).`
    };
  }

  return {
    posture: 'swayam',
    confidence: durationSec < 45 ? 'high' : 'medium',
    reason: 'Detected solo voice reflection cadence.'
  };
}

/**
 * Decodes a File or Blob briefly to classify its posture before import/processing.
 */
export async function detectPostureFromBlob(
  blob: Blob,
  titleHint?: string
): Promise<PostureDetectionResult> {
  const hint = inferFromTitleHint(titleHint);
  let audioCtx: AudioContext | null = null;
  try {
    const AudioContextCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    audioCtx = new AudioContextCtor();
    const buf = await blob.arrayBuffer();
    const decoded = await audioCtx.decodeAudioData(buf.slice(0));
    return classifyAudioBufferPosture(decoded, titleHint);
  } catch {
    return {
      posture: hint ?? 'swayam',
      confidence: 'low',
      reason: 'Defaulted to Swayam.'
    };
  } finally {
    if (audioCtx && audioCtx.state !== 'closed') {
      await audioCtx.close().catch(() => {});
    }
  }
}
