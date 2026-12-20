export interface ModelPricingRule {
  model_pattern: string;
  display_name: string;
  context_threshold: number;
  input_price_low: number;   // USD per 1M input tokens (<= threshold)
  input_price_high: number;  // USD per 1M input tokens (> threshold)
  output_price_low: number;  // USD per 1M output tokens (<= threshold)
  output_price_high: number; // USD per 1M output tokens (> threshold)
  cached_price_low: number;  // USD per 1M cached input tokens (<= threshold)
  cached_price_high: number; // USD per 1M cached input tokens (> threshold)
  thinking_price_multiplier: number; // Multiplier on output rate (usually 1.0)
  updated_at?: number;
}

export const DEFAULT_MODEL_PRICING: ModelPricingRule[] = [
  {
    model_pattern: 'gemini-2.5-pro',
    display_name: 'Gemini 2.5 Pro',
    context_threshold: 200_000,
    input_price_low: 1.25,
    input_price_high: 2.50,
    output_price_low: 10.00,
    output_price_high: 15.00,
    cached_price_low: 0.125,
    cached_price_high: 0.25,
    thinking_price_multiplier: 1.0,
  },
  {
    model_pattern: 'gemini-2.5-flash-lite',
    display_name: 'Gemini 2.5 Flash-Lite',
    context_threshold: 200_000,
    input_price_low: 0.10,
    input_price_high: 0.10,
    output_price_low: 0.40,
    output_price_high: 0.40,
    cached_price_low: 0.01,
    cached_price_high: 0.01,
    thinking_price_multiplier: 1.0,
  },
  {
    model_pattern: 'gemini-2.5-flash',
    display_name: 'Gemini 2.5 Flash',
    context_threshold: 200_000,
    input_price_low: 0.30,
    input_price_high: 0.30,
    output_price_low: 2.50,
    output_price_high: 2.50,
    cached_price_low: 0.03,
    cached_price_high: 0.03,
    thinking_price_multiplier: 1.0,
  },
  {
    model_pattern: 'gemini-2.0-flash-lite',
    display_name: 'Gemini 2.0 Flash-Lite',
    context_threshold: 200_000,
    input_price_low: 0.075,
    input_price_high: 0.075,
    output_price_low: 0.30,
    output_price_high: 0.30,
    cached_price_low: 0.01875,
    cached_price_high: 0.01875,
    thinking_price_multiplier: 1.0,
  },
  {
    model_pattern: 'gemini-2.0-flash',
    display_name: 'Gemini 2.0 Flash',
    context_threshold: 200_000,
    input_price_low: 0.10,
    input_price_high: 0.10,
    output_price_low: 0.40,
    output_price_high: 0.40,
    cached_price_low: 0.025,
    cached_price_high: 0.025,
    thinking_price_multiplier: 1.0,
  },
  {
    model_pattern: 'gemini-1.5-pro',
    display_name: 'Gemini 1.5 Pro',
    context_threshold: 128_000,
    input_price_low: 1.25,
    input_price_high: 2.50,
    output_price_low: 5.00,
    output_price_high: 10.00,
    cached_price_low: 0.3125,
    cached_price_high: 0.625,
    thinking_price_multiplier: 1.0,
  },
  {
    model_pattern: 'gemini-1.5-flash',
    display_name: 'Gemini 1.5 Flash',
    context_threshold: 128_000,
    input_price_low: 0.075,
    input_price_high: 0.15,
    output_price_low: 0.30,
    output_price_high: 0.60,
    cached_price_low: 0.01875,
    cached_price_high: 0.0375,
    thinking_price_multiplier: 1.0,
  },
  {
    model_pattern: 'gemini-embedding-001',
    display_name: 'Gemini Embedding 001',
    context_threshold: 200_000,
    input_price_low: 0.15,
    input_price_high: 0.15,
    output_price_low: 0.0,
    output_price_high: 0.0,
    cached_price_low: 0.0,
    cached_price_high: 0.0,
    thinking_price_multiplier: 1.0,
  },
];

export function normalizeModelName(rawModel: string): string {
  return rawModel
    .trim()
    .replace(/^models\//i, '')
    .replace(/^google\//i, '')
    .toLowerCase();
}

export function matchPricingRule(
  rawModel: string,
  rules: ModelPricingRule[]
): ModelPricingRule | undefined {
  const normalized = normalizeModelName(rawModel);
  // Sort by longest pattern first so "gemini-2.5-flash-lite" matches before "gemini-2.5-flash"
  const sorted = [...rules].sort((a, b) => b.model_pattern.length - a.model_pattern.length);

  for (const rule of sorted) {
    const pattern = rule.model_pattern.toLowerCase();
    if (normalized === pattern || normalized.startsWith(pattern)) {
      return rule;
    }
  }
  for (const rule of sorted) {
    if (normalized.includes(rule.model_pattern.toLowerCase())) {
      return rule;
    }
  }
  return undefined;
}

export interface TokenUsageInput {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  thinkingTokens: number;
}

export interface CostBreakdown {
  costUsd: number;
  estimatedValueUsd: number;
  inputCostUsd: number;
  outputCostUsd: number;
  cachedCostUsd: number;
  thinkingCostUsd: number;
  matchedRule: string;
}

export function computeCost(
  rawModel: string,
  usage: TokenUsageInput,
  rules: ModelPricingRule[],
  accountTier: 'free' | 'paid'
): CostBreakdown {
  const rule = matchPricingRule(rawModel, rules) ?? DEFAULT_MODEL_PRICING[2];
  const totalPrompt = Math.max(0, usage.inputTokens);
  const cached = Math.min(Math.max(0, usage.cachedTokens), totalPrompt);
  const nonCachedInput = Math.max(0, totalPrompt - cached);
  const output = Math.max(0, usage.outputTokens);
  const thinking = Math.max(0, usage.thinkingTokens);

  const isHighTier = rule.context_threshold > 0 && totalPrompt > rule.context_threshold;
  const inputRate = isHighTier ? rule.input_price_high : rule.input_price_low;
  const outputRate = isHighTier ? rule.output_price_high : rule.output_price_low;
  const cachedRate = isHighTier ? rule.cached_price_high : rule.cached_price_low;
  const thinkingRate = outputRate * (rule.thinking_price_multiplier || 1.0);

  const inputCostUsd = (nonCachedInput / 1_000_000) * inputRate;
  const cachedCostUsd = (cached / 1_000_000) * cachedRate;
  const outputCostUsd = (output / 1_000_000) * outputRate;
  const thinkingCostUsd = (thinking / 1_000_000) * thinkingRate;

  const estimatedValueUsd = roundUsd(inputCostUsd + cachedCostUsd + outputCostUsd + thinkingCostUsd);
  const costUsd = accountTier === 'free' ? 0 : estimatedValueUsd;

  return {
    costUsd,
    estimatedValueUsd,
    inputCostUsd: roundUsd(inputCostUsd),
    outputCostUsd: roundUsd(outputCostUsd),
    cachedCostUsd: roundUsd(cachedCostUsd),
    thinkingCostUsd: roundUsd(thinkingCostUsd),
    matchedRule: rule.model_pattern,
  };
}

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}
