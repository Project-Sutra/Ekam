import { CommonProviderClient, ProviderConfig } from '../common/providerClient';
import { LadderTier, MannanSynthesis, SmaranArtifact } from '../types/saar';

export type MannanIntent = 'digest' | 'weave' | 'distill' | 'mirror';

export interface MannanRunOptions {
  tier: LadderTier;
  intent: MannanIntent;
  title?: string;
  providerConfig: ProviderConfig;
}

export async function runMannanSynthesis(
  smarans: SmaranArtifact[],
  opts: MannanRunOptions,
  providerClient = new CommonProviderClient()
): Promise<MannanSynthesis> {
  const joinedSummaries = smarans.map((s, idx) => `${idx + 1}. [${s.posture}] ${s.summary}`).join('\n');
  let bodyMarkdown = `### Mannan (${opts.intent})\n\n${joinedSummaries || 'No Smaran notes selected yet.'}`;

  if (opts.tier === 2) {
    const out = await providerClient.complete({
      config: opts.providerConfig,
      systemPrompt: `Perform a ${opts.intent} synthesis across the provided reflections calmly and concisely.`,
      userPrompt: joinedSummaries
    });
    bodyMarkdown = `### Mannan (${opts.intent} · ${opts.tier === 2 ? opts.providerConfig.family : 'tier1'})\n\n${out.text}`;
  }

  return {
    id: `mnn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: opts.title?.trim() || `Mannan ${opts.intent.toUpperCase()} — ${new Date().toLocaleDateString()}`,
    tier: opts.tier,
    sourceAudioIds: Array.from(new Set(smarans.map((s) => s.audioId))),
    sourceSmaranIds: smarans.map((s) => s.id),
    sourcePdfIds: [],
    bodyMarkdown,
    updatedAtIso: new Date().toISOString()
  };
}
