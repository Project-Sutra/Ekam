import { AudioRecordItem, LadderTier, ShrutiArtifact } from '../types/saar';

export interface ShrutiRunOptions {
  tier: LadderTier;
  languageHint?: string;
  customTranscript?: string;
  engineLabel?: string;
}

/**
 * Step-laddered Shruti:
 * Tier 1: Immediate local/stubbed or user-provided transcript so pipeline & UI work offline/fast.
 * Tier 2: Whisper / regional ASR hook (pluggable whisper.cpp or Sarvam/BYOK transcription).
 */
export function runShruti(audio: AudioRecordItem, opts: ShrutiRunOptions): ShrutiArtifact {
  const baseText =
    opts.customTranscript?.trim() ||
    audio.transcriptHint?.trim() ||
    `Recorded ${audio.posture} audio "${audio.title}" (${Math.round(audio.sizeBytes / 1024)} KB) ready for reflection.`;

  const transcript =
    opts.tier === 1
      ? baseText
      : `[Tier-2 ${opts.engineLabel || 'whisper.cpp-local'}] ${baseText}`;

  return {
    id: `shr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    audioId: audio.id,
    tier: opts.tier,
    engineUsed: opts.tier === 1 ? 'shruti-tier1-local' : (opts.engineLabel || 'whisper.cpp-local'),
    languageHint: opts.languageHint || 'en-hi-regional',
    transcript,
    createdAtIso: new Date().toISOString()
  };
}
