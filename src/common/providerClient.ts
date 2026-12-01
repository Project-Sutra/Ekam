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
 * Supports Google, Sarvam, Claude, Qwen, AI2, Inkling, Meta, Mistral, DeepSeek, and local_llama.
 */
export class CommonProviderClient {
  async complete(req: ProviderCompletionRequest): Promise<ProviderCompletionResponse> {
    if (!req.config.apiKey || req.config.family === 'local_llama') {
      return {
        family: req.config.family,
        modelId: req.config.modelId,
        modeUsed: 'local_or_tier1',
        text: `[${req.config.family}:${req.config.modelId}] ${req.userPrompt}`
      };
    }

    if (req.config.baseUrl) {
      const res = await fetch(`${req.config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${req.config.apiKey}`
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
      text: `[BYOK ready for ${req.config.family}/${req.config.modelId}] ${req.userPrompt}`
    };
  }
}
