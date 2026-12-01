import { ModelFamily } from '../types/saar';

export interface ProviderConfig {
  family: ModelFamily;
  modelId: string;
  apiKey?: string;
  baseUrl?: string;
}

export interface ProviderCompletionRequest {
  config: ProviderConfig;
  systemPrompt: string;
  userPrompt: string;
}

export interface ProviderCompletionResponse {
  family: ModelFamily;
  modelId: string;
  modeUsed: 'local_or_tier1' | 'byok_http';
  text: string;
}

/**
 * Common BYOK / local model wrapper shared across Smaran and Mannan.
 * Wired for Google Gemini REST API and Sarvam AI Chat API, plus generic OpenAI-compatible endpoints.
 */
export class CommonProviderClient {
  async complete(req: ProviderCompletionRequest): Promise<ProviderCompletionResponse> {
    const key = req.config.apiKey?.trim();
    if (!key || req.config.family === 'local_llama') {
      return {
        family: req.config.family,
        modelId: req.config.modelId,
        modeUsed: 'local_or_tier1',
        text: `[Tier-1 / No API Key for ${req.config.family}] ${req.userPrompt}`
      };
    }

    // 1. Google Gemini REST API
    if (req.config.family === 'google') {
      const model = req.config.modelId && req.config.modelId !== 'default'
        ? req.config.modelId
        : 'gemini-2.5-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: req.systemPrompt }] },
          contents: [{ parts: [{ text: req.userPrompt }] }]
        })
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Gemini error ${res.status}: ${errText.slice(0, 160)}`);
      }
      const data = await res.json();
      const text =
        data?.candidates?.[0]?.content?.parts
          ?.map((p: { text?: string }) => p.text || '')
          .join('')
          .trim() || '';
      return {
        family: 'google',
        modelId: model,
        modeUsed: 'byok_http',
        text: text || '(No text returned by Gemini)'
      };
    }

    // 2. Sarvam AI Chat Completions API
    if (req.config.family === 'sarvam') {
      const model = req.config.modelId && req.config.modelId !== 'default'
        ? req.config.modelId
        : 'sarvam-105b';
      const res = await fetch('https://api.sarvam.ai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'api-subscription-key': key
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: req.systemPrompt },
            { role: 'user', content: req.userPrompt }
          ]
        })
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Sarvam error ${res.status}: ${errText.slice(0, 160)}`);
      }
      const data = await res.json();
      const content = data?.choices?.[0]?.message?.content ?? '';
      return {
        family: 'sarvam',
        modelId: model,
        modeUsed: 'byok_http',
        text: String(content).trim() || '(No text returned by Sarvam)'
      };
    }

    // 3. Generic OpenAI-compatible endpoint
    if (req.config.baseUrl) {
      const res = await fetch(`${req.config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`
        },
        body: JSON.stringify({
          model: req.config.modelId,
          messages: [
            { role: 'system', content: req.systemPrompt },
            { role: 'user', content: req.userPrompt }
          ]
        })
      });
      if (!res.ok) {
        throw new Error(`Provider ${req.config.family} error: ${res.status}`);
      }
      const data = await res.json();
      const content = data?.choices?.[0]?.message?.content ?? '';
      return {
        family: req.config.family,
        modelId: req.config.modelId,
        modeUsed: 'byok_http',
        text: String(content)
      };
    }

    return {
      family: req.config.family,
      modelId: req.config.modelId,
      modeUsed: 'local_or_tier1',
      text: `[BYOK endpoint not yet configured for ${req.config.family}] ${req.userPrompt}`
    };
  }
}
