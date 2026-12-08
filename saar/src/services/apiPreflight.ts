export interface PreflightResult {
  ok: boolean;
  status: 'valid' | 'invalid_key' | 'network_or_cors' | 'missing_key';
  message: string;
}

export function normalizeProviderId(rawId?: string, rawName?: string): string {
  const token = `${rawId || ''} ${rawName || ''}`.toLowerCase();
  if (token.includes('sarvam')) return 'sarvam';
  if (token.includes('gemini') || token.includes('google')) return 'google';
  if (token.includes('anthropic') || token.includes('claude')) return 'anthropic';
  if (token.includes('openai')) return 'openai';
  if (token.includes('openrouter')) return 'openrouter';
  return (rawId || rawName || 'custom').trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-');
}

export async function testProviderKeyLive(
  providerId: string,
  apiKey: string,
  baseUrl?: string
): Promise<PreflightResult> {
  const cleanKey = (apiKey || '').trim();
  if (!cleanKey) {
    return { ok: false, status: 'missing_key', message: 'No API key saved for this provider.' };
  }

  const normalized = normalizeProviderId(providerId);

  try {
    if (normalized === 'google') {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cleanKey)}`
      );
      if (res.ok) return { ok: true, status: 'valid', message: 'Google Gemini API key verified.' };
      return { ok: false, status: 'invalid_key', message: `Google rejected key (HTTP ${res.status}).` };
    }

    if (normalized === 'sarvam') {
      const endpoint = (baseUrl || 'https://api.sarvam.ai').replace(/\/+$/, '');
      const res = await fetch(`${endpoint}/speech-to-text-translate`, {
        method: 'OPTIONS',
        headers: { 'api-subscription-key': cleanKey },
      }).catch(() => null);

      // Fallback lightweight auth probe if OPTIONS is not supported
      const probe = res ?? (await fetch(`${endpoint}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'api-subscription-key': cleanKey,
        },
        body: JSON.stringify({ model: 'sarvam-105b', messages: [{ role: 'user', content: 'ping' }], max_tokens: 1 }),
      }));

      if (probe.status === 401 || probe.status === 403) {
        return { ok: false, status: 'invalid_key', message: `Sarvam rejected key (HTTP ${probe.status}).` };
      }
      return { ok: true, status: 'valid', message: 'Sarvam API key reached endpoint cleanly.' };
    }

    const target = `${(baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')}/models`;
    const res = await fetch(target, {
      headers: { Authorization: `Bearer ${cleanKey}` },
    });
    if (res.ok) return { ok: true, status: 'valid', message: 'Provider endpoint & key verified.' };
    if (res.status === 401 || res.status === 403) {
      return { ok: false, status: 'invalid_key', message: `Unauthorized (HTTP ${res.status}).` };
    }
    return { ok: false, status: 'network_or_cors', message: `Endpoint returned HTTP ${res.status}.` };
  } catch (err) {
    return {
      ok: false,
      status: 'network_or_cors',
      message: err instanceof Error ? `Network/CORS check note: ${err.message}` : 'Unable to reach endpoint.',
    };
  }
}