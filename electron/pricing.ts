export type UsagePayload = {
  model: string;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
  completion_tokens_details?: {
    reasoning_tokens?: number;
  };
};

type PriceTableEntry = {
  inputCacheHitUsdPerMillion: number;
  inputCacheMissUsdPerMillion: number;
  outputUsdPerMillion: number;
};

const PRICES: Record<string, PriceTableEntry> = {
  "deepseek-chat": {
    inputCacheHitUsdPerMillion: 0.07,
    inputCacheMissUsdPerMillion: 0.27,
    outputUsdPerMillion: 1.1
  },
  "deepseek-reasoner": {
    inputCacheHitUsdPerMillion: 0.14,
    inputCacheMissUsdPerMillion: 0.55,
    outputUsdPerMillion: 2.19
  },
  "deepseek-v4-flash": {
    inputCacheHitUsdPerMillion: 0.07,
    inputCacheMissUsdPerMillion: 0.27,
    outputUsdPerMillion: 1.1
  }
};

const DEFAULT_MODEL = "deepseek-chat";

export function estimateCostUsd(usage: UsagePayload): number {
  const prices = PRICES[usage.model] ?? PRICES[DEFAULT_MODEL];
  const promptTokens = usage.prompt_tokens ?? 0;
  const cacheHit = usage.prompt_cache_hit_tokens ?? 0;
  const cacheMiss = usage.prompt_cache_miss_tokens ?? Math.max(promptTokens - cacheHit, 0);
  const output = usage.completion_tokens ?? 0;

  const cost =
    (cacheHit / 1_000_000) * prices.inputCacheHitUsdPerMillion +
    (cacheMiss / 1_000_000) * prices.inputCacheMissUsdPerMillion +
    (output / 1_000_000) * prices.outputUsdPerMillion;

  return Number(cost.toFixed(8));
}

export function getKnownPrices() {
  return PRICES;
}
