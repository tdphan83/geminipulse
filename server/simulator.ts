import { FieldValue } from 'firebase-admin/firestore';
import { encryptSecret, generateId, generateVirtualKey, hashSecret, maskSecret } from './crypto.js';
import { adminDb, DEFAULT_SETTINGS, getUserPricingRules } from './firestore.js';
import { computeCost, DEFAULT_MODEL_PRICING } from './pricing.js';

function randInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pickWeighted<T>(items: Array<{ item: T; weight: number }>): T {
  const total = items.reduce((s, x) => s + x.weight, 0);
  let r = Math.random() * total;
  for (const entry of items) {
    r -= entry.weight;
    if (r <= 0) return entry.item;
  }
  return items[items.length - 1].item;
}

export async function seedDemoWorkspaceForUser(
  ownerId: string,
  userEmail?: string
): Promise<{ accounts: number; keys: number; virtualKeys: number; logs: number }> {
  const now = Date.now();
  const pricingRules = await getUserPricingRules(ownerId);
  const batch = adminDb.batch();

  const accMainId = generateId('acc');
  const accFreeId = generateId('acc');
  const accBackupId = generateId('acc');

  const accountsData = [
    {
      id: accMainId,
      name: 'Workspace Chính (Paid)',
      email: userEmail || 'main.workspace@gmail.com',
      tier: 'paid' as const,
      monthly_budget_usd: 60,
      daily_token_limit: 15_000_000,
      notes: 'Tài khoản Google AI Studio chính có gắn Billing',
      created_at: now - 14 * 86400_000,
    },
    {
      id: accFreeId,
      name: 'AI Studio Nghiên Cứu (Free)',
      email: 'lab.studio@gmail.com',
      tier: 'free' as const,
      monthly_budget_usd: 0,
      daily_token_limit: 4_000_000,
      notes: 'Gói Free Tier dùng cho dev & test hàng ngày',
      created_at: now - 12 * 86400_000,
    },
    {
      id: accBackupId,
      name: 'Tài Khoản Dự Phòng (Paid)',
      email: 'backup.ops@gmail.com',
      tier: 'paid' as const,
      monthly_budget_usd: 40,
      daily_token_limit: 10_000_000,
      notes: 'Tự động gánh tải khi tài khoản chính dính 429',
      created_at: now - 10 * 86400_000,
    },
  ];

  for (const acc of accountsData) {
    batch.set(adminDb.collection('google_accounts').doc(acc.id), {
      ownerId,
      name: acc.name,
      email: acc.email,
      tier: acc.tier,
      monthly_budget_usd: acc.monthly_budget_usd,
      daily_token_limit: acc.daily_token_limit,
      notes: acc.notes,
      is_active: true,
      created_at: acc.created_at,
    });
  }

  const keysMeta = [
    { id: generateId('key'), accountId: accMainId, accountName: 'Workspace Chính (Paid)', tier: 'paid' as const, label: 'Prod-Primary-01', raw: 'AIzaSyDemoPrimaryKey984210aBcDeFgH', priority: 1, rpm: 1000, tpm: 4_000_000, rpd: 50_000 },
    { id: generateId('key'), accountId: accMainId, accountName: 'Workspace Chính (Paid)', tier: 'paid' as const, label: 'Prod-Coding-02', raw: 'AIzaSyDemoCodingKey741258xYzWvUtSr', priority: 2, rpm: 1000, tpm: 4_000_000, rpd: 50_000 },
    { id: generateId('key'), accountId: accFreeId, accountName: 'AI Studio Nghiên Cứu (Free)', tier: 'free' as const, label: 'Free-Lab-KeyA', raw: 'AIzaSyDemoFreeTierA123456qWeRtYuIo', priority: 1, rpm: 15, tpm: 1_000_000, rpd: 1500 },
    { id: generateId('key'), accountId: accFreeId, accountName: 'AI Studio Nghiên Cứu (Free)', tier: 'free' as const, label: 'Free-Lab-KeyB', raw: 'AIzaSyDemoFreeTierB654321pAsDfGhJk', priority: 2, rpm: 15, tpm: 1_000_000, rpd: 1500 },
    { id: generateId('key'), accountId: accBackupId, accountName: 'Tài Khoản Dự Phòng (Paid)', tier: 'paid' as const, label: 'Backup-Failover-01', raw: 'AIzaSyDemoBackupKey552211mNbVcXzLk', priority: 3, rpm: 500, tpm: 2_000_000, rpd: 20_000 },
  ];

  const vkeys = [
    { id: generateId('vk'), name: 'Cursor / Cline IDE', desc: 'OpenAI-compatible pool tự xoay vòng + failover 429', raw: generateVirtualKey(), mode: 'pool' as const, strategy: 'round_robin' as const, pinnedAcc: '', pinnedKey: '', failover: true, budget: 45 },
    { id: generateId('vk'), name: 'Automation & n8n Bot', desc: 'Ưu tiên key ít dùng nhất, fallback khi chạm trần', raw: generateVirtualKey(), mode: 'pool' as const, strategy: 'least_used' as const, pinnedAcc: '', pinnedKey: '', failover: true, budget: 25 },
    { id: generateId('vk'), name: 'Lab Experiment (Pinned Free)', desc: 'Gắn cố định tài khoản Free Tier để test prompt', raw: generateVirtualKey(), mode: 'pinned' as const, strategy: 'priority' as const, pinnedAcc: accFreeId, pinnedKey: keysMeta[2].id, failover: false, budget: 0 },
  ];

  for (const vk of vkeys) {
    batch.set(adminDb.collection('virtual_keys').doc(vk.id), {
      ownerId,
      name: vk.name,
      description: vk.desc,
      encrypted_key: await encryptSecret(vk.raw),
      key_hash: hashSecret(vk.raw),
      key_masked: maskSecret(vk.raw),
      routing_mode: vk.mode,
      routing_strategy: vk.strategy,
      pinned_account_id: vk.pinnedAcc,
      pinned_key_id: vk.pinnedKey,
      auto_failover: vk.failover,
      monthly_budget_usd: vk.budget,
      is_active: true,
      last_used_at: now - randInt(120_000, 1800_000),
      created_at: now - 10 * 86400_000,
    });
  }

  // Ensure default user_settings doc exists
  batch.set(
    adminDb.collection('user_settings').doc(ownerId),
    { ownerId, ...DEFAULT_SETTINGS, updated_at: now },
    { merge: true }
  );

  // Seed sample Antigravity tracker records
  const agy1Id = generateId('agy');
  const agy2Id = generateId('agy');
  batch.set(adminDb.collection('antigravity_accounts').doc(agy1Id), {
    ownerId,
    label: 'Antigravity Cá nhân (AI Pro)',
    email: userEmail || 'main.workspace@gmail.com',
    plan: 'ai_pro',
    quota_5h_used_pct: 42,
    quota_5h_reset_at: now + 2 * 3600_000 + 35 * 60_000,
    quota_weekly_used_pct: 28,
    quota_weekly_reset_at: now + 4 * 86400_000 + 6 * 3600_000,
    ai_credits_remaining_usd: 25,
    ai_credits_overage_enabled: true,
    preferred_model: 'Gemini 4 Neon',
    thinking_level: 'high',
    cli_byok_linked: true,
    notes: 'Dùng chính trên Antigravity App & CLI cho coding hàng ngày',
    created_at: now - 5 * 86400_000,
    updated_at: now,
  });
  batch.set(adminDb.collection('antigravity_accounts').doc(agy2Id), {
    ownerId,
    label: 'Antigravity Phụ (Free Tier)',
    email: 'lab.studio@gmail.com',
    plan: 'free',
    quota_5h_used_pct: 0,
    quota_5h_reset_at: 0,
    quota_weekly_used_pct: 64,
    quota_weekly_reset_at: now + 2 * 86400_000 + 14 * 3600_000,
    ai_credits_remaining_usd: 0,
    ai_credits_overage_enabled: false,
    preferred_model: 'Gemini Helium',
    thinking_level: 'medium',
    cli_byok_linked: false,
    notes: 'Tài khoản phụ chạy tác vụ nhỏ và thử nghiệm',
    created_at: now - 3 * 86400_000,
    updated_at: now,
  });

  // Seed default model pricing rules in user's Firestore scope
  for (const rule of DEFAULT_MODEL_PRICING) {
    const docId = `${ownerId}__${rule.model_pattern.replace(/[^a-z0-9._-]/g, '_')}`;
    batch.set(adminDb.collection('model_pricing').doc(docId), {
      ownerId,
      ...rule,
      updated_at: now,
    });
  }

  const models = [
    { item: 'gemini-2.5-flash', weight: 42 },
    { item: 'gemini-2.5-pro', weight: 26 },
    { item: 'gemini-2.5-flash-lite', weight: 16 },
    { item: 'gemini-2.0-flash', weight: 12 },
    { item: 'gemini-embedding-001', weight: 4 },
  ];

  const keyTotals = new Map<string, { reqs: number; tokens: number; lastTs: number }>();
  const totalLogs = 64;

  for (let i = 0; i < totalLogs; i++) {
    const isRecent = i < 24;
    const ageMs = isRecent
      ? randInt(60_000, 36 * 3600_000)
      : randInt(36 * 3600_000, 14 * 86400_000);
    const ts = now - ageMs;
    const model = pickWeighted(models);
    const vk = pickWeighted([
      { item: vkeys[0], weight: 52 },
      { item: vkeys[1], weight: 30 },
      { item: vkeys[2], weight: 18 },
    ]);
    const keyChoice =
      vk.id === vkeys[2].id
        ? keysMeta[randInt(2, 3)]
        : pickWeighted([
            { item: keysMeta[0], weight: 34 },
            { item: keysMeta[1], weight: 24 },
            { item: keysMeta[2], weight: 16 },
            { item: keysMeta[3], weight: 10 },
            { item: keysMeta[4], weight: 16 },
          ]);

    const protocol: 'gemini' | 'openai' =
      vk.id === vkeys[0].id ? 'openai' : Math.random() > 0.45 ? 'gemini' : 'openai';
    const isStreaming = model !== 'gemini-embedding-001' && Math.random() > 0.25;
    const endpoint =
      protocol === 'openai'
        ? '/v1/chat/completions'
        : `/v1beta/models/${model}:${isStreaming ? 'streamGenerateContent' : 'generateContent'}`;

    const isError = Math.random() < 0.04;
    const hadFailover = !isError && vk.failover && Math.random() < 0.14;
    const failoverChain = hadFailover
      ? [
          {
            accountName: 'AI Studio Nghiên Cứu (Free)',
            keyLabel: 'Free-Lab-KeyA',
            statusCode: 429,
            reason: 'Resource has been exhausted (RPM/TPM quota)',
          },
        ]
      : [];

    const isPro = model.includes('pro');
    const isEmbed = model.includes('embedding');
    const inputTokens = isError
      ? 0
      : isPro
        ? randInt(4_500, 68_000)
        : isEmbed
          ? randInt(600, 5_000)
          : randInt(1_200, 28_000);
    const cachedTokens =
      !isError && !isEmbed && Math.random() < 0.42
        ? Math.floor(inputTokens * (0.25 + Math.random() * 0.45))
        : 0;
    const outputTokens = isError || isEmbed ? 0 : isPro ? randInt(800, 6_500) : randInt(350, 3_400);
    const thinkingTokens =
      !isError && model.startsWith('gemini-2.5') && Math.random() < 0.65
        ? randInt(300, isPro ? 4_200 : 1_800)
        : 0;
    const totalTokens = inputTokens + outputTokens + thinkingTokens;

    const cost = computeCost(
      model,
      { inputTokens, outputTokens, cachedTokens, thinkingTokens },
      pricingRules,
      keyChoice.tier
    );
    const latencyMs = isError
      ? randInt(180, 650)
      : isEmbed
        ? randInt(120, 420)
        : isPro
          ? randInt(1_600, 7_400)
          : randInt(480, 2_900);
    const genTokens = outputTokens + thinkingTokens;
    const tps =
      latencyMs > 0 && genTokens > 0 ? Math.round((genTokens / (latencyMs / 1000)) * 10) / 10 : 0;

    batch.set(adminDb.collection('request_logs').doc(generateId('req')), {
      ownerId,
      timestamp: ts,
      protocol,
      endpoint,
      model,
      account_id: keyChoice.accountId,
      account_name: keyChoice.accountName,
      api_key_id: keyChoice.id,
      api_key_label: keyChoice.label,
      virtual_key_id: vk.id,
      virtual_key_name: vk.name,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cached_tokens: cachedTokens,
      thinking_tokens: thinkingTokens,
      total_tokens: totalTokens,
      cost_usd: cost.costUsd,
      estimated_value_usd: cost.estimatedValueUsd,
      latency_ms: latencyMs,
      tokens_per_sec: tps,
      status_code: isError ? 429 : 200,
      is_streaming: isStreaming,
      failover_attempts: failoverChain.length,
      failover_chain: failoverChain,
      error_message: isError ? 'Quota exceeded: 429 Too Many Requests' : '',
      is_simulated: true,
    });

    const prev = keyTotals.get(keyChoice.id) ?? { reqs: 0, tokens: 0, lastTs: 0 };
    keyTotals.set(keyChoice.id, {
      reqs: prev.reqs + 1,
      tokens: prev.tokens + totalTokens,
      lastTs: Math.max(prev.lastTs, ts),
    });
  }

  for (const k of keysMeta) {
    const st = keyTotals.get(k.id) ?? { reqs: 0, tokens: 0, lastTs: now - 3600_000 };
    batch.set(adminDb.collection('api_keys').doc(k.id), {
      ownerId,
      account_id: k.accountId,
      label: k.label,
      encrypted_key: await encryptSecret(k.raw),
      key_masked: maskSecret(k.raw),
      is_active: true,
      priority: k.priority,
      rpm_limit: k.rpm,
      tpm_limit: k.tpm,
      rpd_limit: k.rpd,
      status: 'healthy',
      cooldown_until: 0,
      last_error: '',
      last_used_at: st.lastTs,
      consecutive_errors: 0,
      total_requests: st.reqs,
      total_tokens: st.tokens,
      created_at: now - 10 * 86400_000,
    });
  }

  await batch.commit();
  return { accounts: 3, keys: keysMeta.length, virtualKeys: vkeys.length, logs: totalLogs };
}

export async function simulateTrafficEventForUser(
  ownerId: string,
  options?: {
    model?: string;
    protocol?: 'gemini' | 'openai';
    virtualKeyId?: string;
    forceFailover?: boolean;
  }
) {
  const [pricingRules, accSnap, keySnap, vkSnap] = await Promise.all([
    getUserPricingRules(ownerId),
    adminDb.collection('google_accounts').where('ownerId', '==', ownerId).get(),
    adminDb.collection('api_keys').where('ownerId', '==', ownerId).get(),
    adminDb.collection('virtual_keys').where('ownerId', '==', ownerId).get(),
  ]);

  const accMap = new Map<string, { name: string; tier: 'free' | 'paid'; active: boolean }>();
  for (const d of accSnap.docs) {
    const data = d.data();
    accMap.set(d.id, {
      name: String(data.name || 'Account'),
      tier: data.tier === 'free' ? 'free' : 'paid',
      active: data.is_active !== false,
    });
  }

  const activeKeys = keySnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((k: Record<string, any>) => k.is_active !== false && accMap.get(k.account_id)?.active);

  const chosenKey: Record<string, any> | null =
    activeKeys.length > 0 ? activeKeys[randInt(0, activeKeys.length - 1)] : null;
  const chosenAcc = chosenKey ? accMap.get(chosenKey.account_id) : null;

  const vkeys = vkSnap.docs.map((d) => ({ id: d.id, name: String(d.data().name || 'Pool') }));
  const chosenVk = options?.virtualKeyId
    ? vkeys.find((v) => v.id === options.virtualKeyId)
    : vkeys[0];

  const model =
    options?.model ||
    pickWeighted([
      { item: 'gemini-2.5-flash', weight: 45 },
      { item: 'gemini-2.5-pro', weight: 30 },
      { item: 'gemini-2.5-flash-lite', weight: 15 },
      { item: 'gemini-2.0-flash', weight: 10 },
    ]);
  const protocol = options?.protocol || (Math.random() > 0.5 ? 'openai' : 'gemini');
  const inputTokens = randInt(1_500, 24_000);
  const cachedTokens = Math.random() < 0.5 ? Math.floor(inputTokens * 0.4) : 0;
  const outputTokens = randInt(400, 3_200);
  const thinkingTokens = model.startsWith('gemini-2.5') ? randInt(250, 1_900) : 0;
  const totalTokens = inputTokens + outputTokens + thinkingTokens;
  const tier = chosenAcc?.tier ?? 'paid';
  const cost = computeCost(
    model,
    { inputTokens, outputTokens, cachedTokens, thinkingTokens },
    pricingRules,
    tier
  );
  const latencyMs = randInt(520, 3_200);
  const tps = Math.round(((outputTokens + thinkingTokens) / (latencyMs / 1000)) * 10) / 10;

  const failoverChain = options?.forceFailover
    ? [
        {
          accountName: chosenAcc?.name ?? 'Free Tier Pool',
          keyLabel: chosenKey?.label ?? 'Key-Primary',
          statusCode: 429,
          reason: 'Simulated 429 Rate Limit -> Auto-Failover succeeded',
        },
      ]
    : [];

  const id = generateId('req');
  const now = Date.now();
  await adminDb
    .collection('request_logs')
    .doc(id)
    .set({
      ownerId,
      timestamp: now,
      protocol,
      endpoint:
        protocol === 'openai'
          ? '/v1/chat/completions'
          : `/v1beta/models/${model}:streamGenerateContent`,
      model,
      account_id: chosenKey?.account_id ?? '',
      account_name: chosenAcc?.name ?? 'Simulated Account',
      api_key_id: chosenKey?.id ?? '',
      api_key_label: chosenKey?.label ?? 'Simulated Key',
      virtual_key_id: chosenVk?.id ?? '',
      virtual_key_name: chosenVk?.name ?? 'Simulator',
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cached_tokens: cachedTokens,
      thinking_tokens: thinkingTokens,
      total_tokens: totalTokens,
      cost_usd: cost.costUsd,
      estimated_value_usd: cost.estimatedValueUsd,
      latency_ms: latencyMs,
      tokens_per_sec: tps,
      status_code: 200,
      is_streaming: true,
      failover_attempts: failoverChain.length,
      failover_chain: failoverChain,
      error_message: '',
      is_simulated: true,
    });

  if (chosenKey) {
    await adminDb
      .collection('api_keys')
      .doc(chosenKey.id)
      .update({
        total_requests: FieldValue.increment(1),
        total_tokens: FieldValue.increment(totalTokens),
        last_used_at: now,
      })
      .catch(() => undefined);
  }

  return {
    id,
    model,
    protocol,
    accountName: chosenAcc?.name ?? 'Simulated Account',
    keyLabel: chosenKey?.label ?? 'Simulated Key',
    inputTokens,
    outputTokens,
    cachedTokens,
    thinkingTokens,
    totalTokens,
    costUsd: cost.costUsd,
    estimatedValueUsd: cost.estimatedValueUsd,
    latencyMs,
    tokensPerSec: tps,
    failoverAttempts: failoverChain.length,
  };
}

/**
 * Read-only showcase snapshot shown to visitors before Google Sign-In
 * so the dashboard renders richly without a hard login wall.
 */
export function buildPublicShowcaseOverview() {
  const now = Date.now();
  const timeseries = Array.from({ length: 7 }, (_, idx) => {
    const d = new Date(now - (6 - idx) * 86400_000);
    const label = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    const base = [165_000, 210_000, 185_000, 290_000, 245_000, 340_000, 275_000][idx];
    const cached = Math.round(base * 0.24);
    const output = Math.round(base * 0.14);
    const thinking = Math.round(base * 0.06);
    return {
      bucket: label,
      label,
      inputTokens: base,
      outputTokens: output,
      cachedTokens: cached,
      thinkingTokens: thinking,
      totalTokens: base + output + thinking,
      costUsd: Math.round((base / 1e6) * 0.88 * 10000) / 10000,
      requests: Math.round(base / 18_000),
    };
  });

  return {
    summary: {
      totalRequests: 96,
      successRequests: 94,
      errorRequests: 2,
      successRate: 97.9,
      totalTokens: 2_052_000,
      inputTokens: 1_710_000,
      outputTokens: 239_400,
      cachedTokens: 410_400,
      thinkingTokens: 102_600,
      totalCostUsd: 1.482,
      estimatedValueUsd: 2.345,
      freeSavingsUsd: 0.863,
      avgLatencyMs: 1840,
      avgTokensPerSec: 124.5,
      failoverCount: 6,
      simulatedCount: 0,
      monthlySpendUsd: 2.41,
      globalMonthlyBudgetUsd: 100,
      budgetUsedPct: 2.4,
      activeAccounts: 3,
      totalKeys: 5,
      healthyKeys: 5,
      cooldownKeys: 0,
      errorKeys: 0,
    },
    timeseries,
    byModel: [
      { model: 'gemini-2.5-flash', requests: 44, inputTokens: 780_000, outputTokens: 112_000, cachedTokens: 210_000, thinkingTokens: 42_000, totalTokens: 934_000, costUsd: 0.44, avgLatencyMs: 1420, sharePct: 45.5 },
      { model: 'gemini-2.5-pro', requests: 25, inputTokens: 520_000, outputTokens: 76_000, cachedTokens: 130_000, thinkingTokens: 48_000, totalTokens: 644_000, costUsd: 0.92, avgLatencyMs: 3150, sharePct: 31.4 },
      { model: 'gemini-2.5-flash-lite', requests: 18, inputTokens: 280_000, outputTokens: 34_400, cachedTokens: 45_400, thinkingTokens: 12_600, totalTokens: 327_000, costUsd: 0.08, avgLatencyMs: 890, sharePct: 15.9 },
      { model: 'gemini-2.0-flash', requests: 9, inputTokens: 130_000, outputTokens: 17_000, cachedTokens: 25_000, thinkingTokens: 0, totalTokens: 147_000, costUsd: 0.042, avgLatencyMs: 1050, sharePct: 7.2 },
    ],
    byAccount: [
      { accountId: 'demo-1', accountName: 'Workspace Chính (Paid)', tier: 'paid', monthlyBudgetUsd: 60, requests: 44, totalTokens: 940_000, costUsd: 1.12, estimatedValueUsd: 1.12 },
      { accountId: 'demo-2', accountName: 'AI Studio Nghiên Cứu (Free)', tier: 'free', monthlyBudgetUsd: 0, requests: 30, totalTokens: 660_000, costUsd: 0, estimatedValueUsd: 0.863 },
      { accountId: 'demo-3', accountName: 'Tài Khoản Dự Phòng (Paid)', tier: 'paid', monthlyBudgetUsd: 40, requests: 22, totalTokens: 452_000, costUsd: 0.362, estimatedValueUsd: 0.362 },
    ],
    byVirtualKey: [
      { virtualKeyId: 'vk-1', virtualKeyName: 'Cursor / Cline IDE', requests: 52, totalTokens: 1_120_000, costUsd: 0.94 },
      { virtualKeyId: 'vk-2', virtualKeyName: 'Automation & n8n Bot', requests: 26, totalTokens: 540_000, costUsd: 0.542 },
      { virtualKeyId: 'vk-3', virtualKeyName: 'Lab Experiment (Free)', requests: 18, totalTokens: 392_000, costUsd: 0 },
    ],
    alerts: [],
  };
}
