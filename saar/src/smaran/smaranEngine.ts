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
    .slice(0, 4);
  return Array.from(new Set(words)).map((w) => `[[${w}]]`);
}

function buildPosturePrompt(posture: PostureMode): string {
  if (posture === 'samwad') {
    return (
      'You are Saar (Smaran engine) in Samwad (group discussion) mode. ' +
      'Identify the participants clearly, summarize the discussion concisely, list key decisions and action items with owners, ' +
      'and end with 3-5 [[Wiki-Links]] for main topics.'
    );
  }
  if (posture === 'vyakhya') {
    return (
      'You are Saar (Smaran engine) in Vyakhya (lecture/talk) mode. ' +
      'Produce a calm, structured summary with core concepts, key takeaways, and 3-5 [[Wiki-Links]].'
    );
  }
  return (
    'You are Saar (Smaran engine) in Swayam (solo reflection) mode. ' +
    'Produce a calm, concise summary capturing the core intent, key thoughts, and 3-5 [[Wiki-Links]].'
  );
}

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
  if (opts.tier === 2 && opts.providerConfig.apiKey?.trim()) {
    const res = await providerClient.complete({
      config: opts.providerConfig,
      systemPrompt: buildPosturePrompt(opts.posture),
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
