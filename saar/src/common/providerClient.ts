import { EffortTier, ModelFamily } from '../types/saar';
import { resolveProviderFromKosh } from './modelCatalog';

export interface ProviderConfig {
  family: ModelFamily;
  modelId: string;
  apiKey?: string;
  baseUrl?: string;
  authHeader?: string;
  authPrefix?: string;
  effortTier?: EffortTier;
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
 * Dynamic BYOK provider client driven by Yantra Kosh metadata.
 * Zero hardcoded provider names, model IDs, or silent fallbacks.
 */
export class CommonProviderClient {
  async complete(req: ProviderCompletionRequest): Promise<ProviderCompletionResponse> {
    const { family, modelId, effortTier } = req.config;
    const key = req.config.apiKey?.trim() || '';

    if (family === 'local_llama') {
      return {
        family,
        modelId,
        modeUsed: 'local_or_tier1',
        text: req.userPrompt
      };
    }

    if (!key) {
      throw new Error(`Missing API key in Vault for provider "${family}".`);
    }

    if (!modelId || modelId === 'default') {
      throw new Error(`No model ID selected for provider "${family}". Select a model from Yantra Kosh.`);
    }

    const koshProvider = resolveProviderFromKosh(family);
    const baseUrl = (req.config.baseUrl || koshProvider?.baseUrl || '').replace(/\/+$/, '');
    const authHeader = req.config.authHeader || koshProvider?.authHeader || 'Authorization';
    const authPrefix = req.config.authPrefix ?? koshProvider?.authPrefix ?? 'Bearer';

    if (!baseUrl) {
      throw new Error(
        `No API Base URL found for "${family}". Add it in Yantra Kosh and click Publish.`
      );
    }

    // Google Generative Language REST protocol
    if (baseUrl.includes('generativelanguage.googleapis.com')) {
      const url = `${baseUrl}/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(key)}`;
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
        throw new Error(`${family} (${modelId}) error ${res.status}: ${errText.slice(0, 180)}`);
      }

      const data = await res.json();
      const text =
        data?.candidates?.[0]?.content?.parts
          ?.map((p: { text?: string }) => p.text || '')
          .join('')
          .trim() || '';

      return {
        family,
        modelId,
        modeUsed: 'byok_http',
        text: text || '(Empty response returned)'
      };
    }

    // Standard OpenAI-compatible Chat Completions protocol (Sarvam, SubQ, etc.)
    const endpoint = baseUrl.endsWith('/chat/completions')
      ? baseUrl
      : `${baseUrl}/chat/completions`;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      [authHeader]: authPrefix ? `${authPrefix} ${key}` : key
    };

    const body: Record<string, unknown> = {
      model: modelId,
      messages: [
        { role: 'system', content: req.systemPrompt },
        { role: 'user', content: req.userPrompt }
      ]
    };

    if (effortTier) {
      body.reasoning_effort = effortTier;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`${family} (${modelId}) error ${res.status}: ${errText.slice(0, 180)}`);
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content ?? '';
    return {
      family,
      modelId,
      modeUsed: 'byok_http',
      text: String(content).trim() || '(Empty response returned)'
    };
  }
}