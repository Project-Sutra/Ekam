import { CommonProviderClient, ProviderConfig } from '../common/providerClient';
import { LadderTier, PostureMode, ShrutiArtifact, SmaranArtifact } from '../types/saar';

export interface SmaranRunOptions {
  tier: LadderTier;
  posture: PostureMode;
  providerConfig: ProviderConfig;
}

function extractWikiLinks(text: string): string[] {
  const words = text
    .split(/[^\p{L}\p{N}_-]+/u)
    .filter((w) => w.length >= 5)
    .slice(0, 3);
  return words.map((w) => `[[${w}]]`);
}

/**
 * Step-laddered Smaran:
 * Tier 1: Fast deterministic structuring from transcript.
 * Tier 2: Multi-family BYOK / local model structuring + posture framing + wiki-links.
 */
export async function runSmaran(
  shruti: ShrutiArtifact,
  opts: SmaranRunOptions,
  providerClient = new CommonProviderClient()
): Promise<SmaranArtifact> {
  const sentences = shruti.transcript
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const summary = sentences[0] || shruti.transcript.slice(0, 140);
  const keyPoints = sentences.length > 0 ? sentences.slice(0, 3) : [shruti.transcript];
  const wikiLinks = extractWikiLinks(shruti.transcript);

  let finalSummary = summary;
  if (opts.tier === 2) {
    const res = await providerClient.complete({
      config: opts.providerConfig,
      systemPrompt: `Structure a ${opts.posture} note clearly with key points and entities.`,
      userPrompt: shruti.transcript
    });
    finalSummary = res.text;
  }

  return {
    id: `smr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    audioId: shruti.audioId,
    shrutiId: shruti.id,
    tier: opts.tier,
    posture: opts.posture,
    title: `${opts.posture.toUpperCase()} Note — ${shruti.transcript.slice(0, 36)}`,
    summary: finalSummary,
    keyPoints,
    wikiLinks,
    createdAtIso: new Date().toISOString()
  };
}
