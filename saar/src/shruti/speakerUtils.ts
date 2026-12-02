export interface SpeakerSegment {
  speakerId: string; // e.g., "Speaker 1"
  text: string;
}

/**
 * Normalizes raw diarization IDs ("SPEAKER_00", "speaker_1", "0") into "Speaker 1", "Speaker 2", etc.
 */
export function normalizeSpeakerLabel(rawId: string | number | undefined): string {
  const str = String(rawId ?? '').trim();
  if (!str) return 'Speaker 1';
  const match = str.match(/(\d+)$/);
  if (match) {
    const num = parseInt(match[1], 10);
    // Zero-indexed SPEAKER_00 -> Speaker 1; 1-indexed Speaker 1 -> Speaker 1
    const displayNum = str.toLowerCase().includes('speaker_') && num === 0 ? 1 : num === 0 ? 1 : num + (str.startsWith('SPEAKER_0') ? 1 : 0);
    return `Speaker ${displayNum}`;
  }
  return str;
}

/**
 * Formats structured speaker segments into clean, readable Samwad turns:
 * [Speaker 1] Hello everyone...
 *
 * [Speaker 2] Thanks for joining...
 */
export function formatSpeakerTurns(segments: SpeakerSegment[]): string {
  const merged: SpeakerSegment[] = [];
  for (const seg of segments) {
    const cleanText = seg.text.trim();
    if (!cleanText) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.speakerId === seg.speakerId) {
      prev.text = `${prev.text} ${cleanText}`;
    } else {
      merged.push({ speakerId: seg.speakerId, text: cleanText });
    }
  }

  return merged.map((m) => `[${m.speakerId}] ${m.text}`).join('\n\n');
}

/**
 * Extracts unique canonical speaker labels ("[Speaker 1]", "[Speaker 2]") in order of appearance.
 */
export function extractSpeakersFromTranscript(transcript: string): string[] {
  const found: string[] = [];
  const regex = /\[(Speaker\s+\d+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(transcript)) !== null) {
    const label = match[1];
    if (!found.includes(label)) {
      found.push(label);
    }
  }
  return found;
}

/**
 * Applies user-assigned speaker names (e.g. { "Speaker 1": "Arvind" }) across a transcript
 * for display, downstream Smaran/Mannan synthesis, and exports.
 */
export function applySpeakerMap(
  transcript: string,
  speakerMap?: Record<string, string>
): string {
  if (!speakerMap || Object.keys(speakerMap).length === 0) return transcript;
  return transcript.replace(/\[(Speaker\s+\d+)\]/g, (full, rawSpeaker: string) => {
    const custom = speakerMap[rawSpeaker]?.trim();
    return custom ? `[${custom}]` : full;
  });
}

/**
 * Deduplicates overlapping boundary words when stitching parallel audio chunks.
 */
export function stitchTranscriptChunks(chunks: string[]): string {
  let combined = '';
  for (const raw of chunks) {
    const part = raw.trim();
    if (!part) continue;
    if (!combined) {
      combined = part;
      continue;
    }

    const prevWords = combined.split(/\s+/);
    const nextWords = part.split(/\s+/);
    const maxOverlap = Math.min(8, prevWords.length, nextWords.length);
    let overlapCount = 0;

    for (let k = maxOverlap; k >= 1; k--) {
      const tail = prevWords
        .slice(-k)
        .map((w) => w.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]/gi, ''))
        .join(' ');
      const head = nextWords
        .slice(0, k)
        .map((w) => w.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]/gi, ''))
        .join(' ');
      if (tail && tail === head) {
        overlapCount = k;
        break;
      }
    }

    const remainder = nextWords.slice(overlapCount).join(' ');
    if (remainder) {
      combined = `${combined} ${remainder}`;
    }
  }
  return combined.trim();
}
