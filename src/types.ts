export type CurrencyCode = 'VND' | 'USD';
export type TimeRange = '24h' | '7d' | '30d' | 'all';
export type NavTab = 'overview' | 'antigravity' | 'accounts' | 'virtual-keys' | 'logs' | 'playground' | 'settings';

export type AntigravityPlanId =
  | 'free'
  | 'ai_plus'
  | 'ai_pro_trial'
  | 'ai_pro'
  | 'ai_ultra_100'
  | 'ai_ultra_200'
  | 'team_standard'
  | 'team_premium'
  | 'workspace_payg'
  | 'gcp_payg'
  | 'gemini_enterprise';

export type ThinkingLevel = 'low' | 'medium' | 'high' | 'extra';

export interface AntigravityAccountItem {
  id: string;
  ownerId: string;
  label: string;
  email: string;
  plan: AntigravityPlanId;
  quota_5h_used_pct: number;
  quota_5h_reset_at: number;
  quota_weekly_used_pct: number;
  quota_weekly_reset_at: number;
  ai_credits_remaining_usd: number;
  ai_credits_overage_enabled: boolean;
  preferred_model: string;
  thinking_level: ThinkingLevel;
  cli_byok_linked: boolean;
  notes: string;
  created_at: number;
  updated_at: number;
}

export interface OverviewSummary {
  totalRequests: number;
  successRequests: number;
  errorRequests: number;
  successRate: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  thinkingTokens: number;
  totalCostUsd: number;
  estimatedValueUsd: number;
  freeSavingsUsd: number;
  avgLatencyMs: number;
  avgTokensPerSec: number;
  failoverCount: number;
  simulatedCount: number;
  monthlySpendUsd: number;
  globalMonthlyBudgetUsd: number;
  budgetUsedPct: number;
  activeAccounts: number;
  totalKeys: number;
  healthyKeys: number;
  cooldownKeys: number;
  errorKeys: number;
}

export interface TimeSeriesPoint {
  bucket: string;
  label: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  thinkingTokens: number;
  totalTokens: number;
  costUsd: number;
  requests: number;
}

export interface ModelBreakdown {
  model: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  thinkingTokens: number;
  totalTokens: number;
  costUsd: number;
  avgLatencyMs: number;
  sharePct: number;
}

export interface AccountBreakdown {
  accountId: string;
  accountName: string;
  tier: 'free' | 'paid';
  monthlyBudgetUsd: number;
  requests: number;
  totalTokens: number;
  costUsd: number;
  estimatedValueUsd: number;
}

export interface VirtualKeyBreakdown {
  virtualKeyId: string;
  virtualKeyName: string;
  requests: number;
  totalTokens: number;
  costUsd: number;
}

export interface AlertItem {
  severity: 'warning' | 'danger' | 'info';
  title: string;
  detail: string;
}

export interface OverviewResponse {
  summary: OverviewSummary;
  timeseries: TimeSeriesPoint[];
  byModel: ModelBreakdown[];
  byAccount: AccountBreakdown[];
  byVirtualKey: VirtualKeyBreakdown[];
  alerts: AlertItem[];
}

export interface ApiKeyItem {
  id: string;
  account_id: string;
  label: string;
  key_masked: string;
  is_active: boolean;
  priority: number;
  rpm_limit: number;
  tpm_limit: number;
  rpd_limit: number;
  status: 'healthy' | 'cooldown' | 'error' | 'disabled';
  cooldown_until: number;
  last_error: string;
  last_used_at: number;
  consecutive_errors: number;
  total_requests: number;
  total_tokens: number;
  created_at: number;
}

export interface GoogleAccountItem {
  id: string;
  name: string;
  email: string;
  tier: 'free' | 'paid';
  monthly_budget_usd: number;
  daily_token_limit: number;
  notes: string;
  is_active: boolean;
  created_at: number;
  monthly_spend_usd: number;
  monthly_value_usd: number;
  monthly_tokens: number;
  daily_tokens: number;
  daily_requests: number;
  keys: ApiKeyItem[];
}

export interface VirtualKeyItem {
  id: string;
  name: string;
  description: string;
  key_masked: string;
  raw_key: string;
  routing_mode: 'pinned' | 'pool';
  routing_strategy: 'round_robin' | 'least_used' | 'priority';
  pinned_account_id: string | null;
  pinned_account_name: string | null;
  pinned_key_id: string | null;
  pinned_key_label: string | null;
  auto_failover: boolean;
  monthly_budget_usd: number;
  is_active: boolean;
  last_used_at: number;
  created_at: number;
  monthly_requests: number;
  monthly_tokens: number;
  monthly_cost_usd: number;
}

export interface FailoverEntry {
  accountName: string;
  keyLabel: string;
  statusCode: number;
  reason: string;
}

export interface RequestLogItem {
  id: string;
  timestamp: number;
  protocol: 'gemini' | 'openai';
  endpoint: string;
  model: string;
  account_id: string | null;
  account_name: string;
  api_key_id: string | null;
  api_key_label: string;
  virtual_key_id: string | null;
  virtual_key_name: string;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  thinking_tokens: number;
  total_tokens: number;
  cost_usd: number;
  estimated_value_usd: number;
  latency_ms: number;
  tokens_per_sec: number;
  status_code: number;
  is_streaming: boolean;
  failover_attempts: number;
  failover_chain: FailoverEntry[];
  error_message: string;
  is_simulated: boolean;
}

export interface ModelPricingItem {
  model_pattern: string;
  display_name: string;
  context_threshold: number;
  input_price_low: number;
  input_price_high: number;
  output_price_low: number;
  output_price_high: number;
  cached_price_low: number;
  cached_price_high: number;
  thinking_price_multiplier: number;
  updated_at?: number;
}

export interface AppSettings {
  vnd_exchange_rate: string;
  default_currency: string;
  global_monthly_budget_usd: string;
  cooldown_seconds: string;
  alert_threshold_pct: string;
  require_virtual_key: string;
}

export interface EstimateComparison {
  model: string;
  displayName: string;
  perRequestUsd: number;
  perRequestVnd: number;
  monthlyUsd: number;
  monthlyVnd: number;
}

export interface EstimateResponse {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  thinkingTokens: number;
  requestsPerDay: number;
  vndRate: number;
  comparisons: EstimateComparison[];
}
