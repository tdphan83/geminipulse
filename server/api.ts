import { Hono } from 'hono';
import { config } from './config.js';
import {
  decryptSecret,
  encryptSecret,
  generateId,
  generateVirtualKey,
  hashSecret,
  maskSecret,
} from './crypto.js';
import {
  adminDb,
  DEFAULT_SETTINGS,
  deleteUserPricingRule,
  getUserPricingRules,
  getUserSettings,
  saveUserSettings,
  upsertUserPricingRule,
  verifyRequestUser,
} from './firestore.js';
import { computeCost, DEFAULT_MODEL_PRICING, type ModelPricingRule } from './pricing.js';
import { markKeyFailure, markKeySuccess } from './router.js';
import {
  buildPublicShowcaseOverview,
  seedDemoWorkspaceForUser,
  simulateTrafficEventForUser,
} from './simulator.js';

export const apiRouter = new Hono();

function rangeToCutoff(range: string): number {
  const now = Date.now();
  if (range === '24h') return now - 24 * 3600_000;
  if (range === '7d') return now - 7 * 86400_000;
  if (range === '30d') return now - 30 * 86400_000;
  return 0;
}

function getMonthStartMs(): number {
  const d = new Date();
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function getDayStartMs(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

// ---------- PUBLIC PREVIEW & ESTIMATOR ----------
apiRouter.get('/public/preview', (c) => {
  return c.json({
    overview: buildPublicShowcaseOverview(),
    pricing: DEFAULT_MODEL_PRICING,
    settings: DEFAULT_SETTINGS,
  });
});

apiRouter.post('/estimate', async (c) => {
  const user = await verifyRequestUser(c);
  const body = (await c.req.json()) as Record<string, any>;
  const text = typeof body.text === 'string' ? body.text : '';
  const estimatedInputFromText = text ? Math.ceil(text.length / 3.6) : 0;

  const inputTokens =
    body.inputTokens !== undefined ? Math.max(0, Number(body.inputTokens)) : estimatedInputFromText;
  const outputTokens = Math.max(0, Number(body.outputTokens ?? 1000));
  const cachedTokens = Math.max(0, Number(body.cachedTokens ?? 0));
  const thinkingTokens = Math.max(0, Number(body.thinkingTokens ?? 0));
  const requestsPerDay = Math.max(1, Number(body.requestsPerDay ?? 100));

  const rules = user ? await getUserPricingRules(user.uid) : DEFAULT_MODEL_PRICING;
  const settings = user ? await getUserSettings(user.uid) : DEFAULT_SETTINGS;
  const vndRate = Number(settings.vnd_exchange_rate || 25450);

  const comparisons = rules.map((rule) => {
    const cost = computeCost(
      rule.model_pattern,
      { inputTokens, outputTokens, cachedTokens, thinkingTokens },
      rules,
      'paid'
    );
    const monthlyUsd = Math.round(cost.costUsd * requestsPerDay * 30 * 10000) / 10000;
    return {
      model: rule.model_pattern,
      displayName: rule.display_name,
      perRequestUsd: cost.costUsd,
      perRequestVnd: Math.round(cost.costUsd * vndRate),
      monthlyUsd,
      monthlyVnd: Math.round(monthlyUsd * vndRate),
      breakdown: cost,
    };
  });

  return c.json({
    inputTokens,
    outputTokens,
    cachedTokens,
    thinkingTokens,
    requestsPerDay,
    vndRate,
    comparisons: comparisons.sort((a, b) => a.perRequestUsd - b.perRequestUsd),
  });
});

// Helper to enforce verified Firebase Auth ID token
async function requireAuth(c: any) {
  const user = await verifyRequestUser(c);
  if (!user) {
    return null;
  }
  return user;
}

// ---------- OVERVIEW ANALYTICS ----------
apiRouter.get('/overview', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const range = c.req.query('range') || '7d';
  const accountIdFilter = c.req.query('accountId') || '';
  const modelFilter = c.req.query('model') || '';
  const includeSimulated = c.req.query('includeSimulated') !== 'false';

  // Auto-seed starter demo workspace once on a brand-new user's very first sign-in
  const settingsDoc = await adminDb.collection('user_settings').doc(user.uid).get();
  if (!settingsDoc.exists) {
    await seedDemoWorkspaceForUser(user.uid, user.email);
  }

  const [settings, accSnap, keySnap, logsSnap] = await Promise.all([
    getUserSettings(user.uid),
    adminDb.collection('google_accounts').where('ownerId', '==', user.uid).get(),
    adminDb.collection('api_keys').where('ownerId', '==', user.uid).get(),
    adminDb.collection('request_logs').where('ownerId', '==', user.uid).get(),
  ]);

  const cutoff = rangeToCutoff(range);
  const monthStart = getMonthStartMs();
  const now = Date.now();

  const accInfo = new Map<string, { name: string; tier: 'free' | 'paid'; budget: number; active: boolean }>();
  let activeAccounts = 0;
  for (const doc of accSnap.docs) {
    const d = doc.data();
    const isActive = d.is_active !== false;
    if (isActive) activeAccounts++;
    accInfo.set(doc.id, {
      name: String(d.name || 'Account'),
      tier: d.tier === 'free' ? 'free' : 'paid',
      budget: Number(d.monthly_budget_usd || 0),
      active: isActive,
    });
  }

  let totalKeys = 0;
  let healthyKeys = 0;
  let cooldownKeys = 0;
  let errorKeys = 0;
  for (const doc of keySnap.docs) {
    const k = doc.data();
    totalKeys++;
    if (k.is_active === false || k.status === 'disabled') continue;
    const status =
      k.status === 'cooldown' && Number(k.cooldown_until || 0) <= now
        ? 'healthy'
        : String(k.status || 'healthy');
    if (status === 'healthy') healthyKeys++;
    else if (status === 'cooldown') cooldownKeys++;
    else if (status === 'error') errorKeys++;
  }

  let totalRequests = 0;
  let successRequests = 0;
  let errorRequests = 0;
  let totalTokens = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cachedTokens = 0;
  let thinkingTokens = 0;
  let totalCostUsd = 0;
  let estimatedValueUsd = 0;
  let latencySum = 0;
  let latencyCount = 0;
  let tpsSum = 0;
  let tpsCount = 0;
  let failoverCount = 0;
  let simulatedCount = 0;
  let monthlySpendUsd = 0;

  const isHourly = range === '24h';
  const bucketMap = new Map<
    string,
    {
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
  >();

  if (isHourly) {
    for (let h = 23; h >= 0; h--) {
      const d = new Date(now - h * 3600_000);
      d.setMinutes(0, 0, 0);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:00`;
      const label = `${String(d.getHours()).padStart(2, '0')}:00`;
      bucketMap.set(key, { bucket: key, label, inputTokens: 0, outputTokens: 0, cachedTokens: 0, thinkingTokens: 0, totalTokens: 0, costUsd: 0, requests: 0 });
    }
  } else {
    const days = range === '7d' ? 7 : range === '30d' ? 30 : 14;
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now - i * 86400_000);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const label = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
      bucketMap.set(key, { bucket: key, label, inputTokens: 0, outputTokens: 0, cachedTokens: 0, thinkingTokens: 0, totalTokens: 0, costUsd: 0, requests: 0 });
    }
  }

  const modelMap = new Map<string, { requests: number; inputTokens: number; outputTokens: number; cachedTokens: number; thinkingTokens: number; totalTokens: number; costUsd: number; latSum: number }>();
  const accountAgg = new Map<string, { accountId: string; accountName: string; tier: 'free' | 'paid'; monthlyBudgetUsd: number; requests: number; totalTokens: number; costUsd: number; estimatedValueUsd: number }>();
  const vkAgg = new Map<string, { virtualKeyId: string; virtualKeyName: string; requests: number; totalTokens: number; costUsd: number }>();

  for (const doc of logsSnap.docs) {
    const r = doc.data();
    const ts = Number(r.timestamp || 0);
    const isSim = Boolean(r.is_simulated);
    if (!includeSimulated && isSim) continue;

    if (ts >= monthStart) {
      monthlySpendUsd += Number(r.cost_usd || 0);
    }

    if (ts < cutoff) continue;
    if (accountIdFilter && String(r.account_id || '') !== accountIdFilter) continue;
    if (modelFilter && String(r.model || '') !== modelFilter) continue;

    totalRequests++;
    const statusCode = Number(r.status_code || 200);
    if (statusCode >= 200 && statusCode < 300) successRequests++;
    else errorRequests++;

    const inTok = Number(r.input_tokens || 0);
    const outTok = Number(r.output_tokens || 0);
    const cTok = Number(r.cached_tokens || 0);
    const tTok = Number(r.thinking_tokens || 0);
    const totTok = Number(r.total_tokens || 0);
    const cUsd = Number(r.cost_usd || 0);
    const vUsd = Number(r.estimated_value_usd || 0);
    const lat = Number(r.latency_ms || 0);
    const tps = Number(r.tokens_per_sec || 0);

    inputTokens += inTok;
    outputTokens += outTok;
    cachedTokens += cTok;
    thinkingTokens += tTok;
    totalTokens += totTok;
    totalCostUsd += cUsd;
    estimatedValueUsd += vUsd;
    if (lat > 0) { latencySum += lat; latencyCount++; }
    if (tps > 0) { tpsSum += tps; tpsCount++; }
    if (Number(r.failover_attempts || 0) > 0) failoverCount++;
    if (isSim) simulatedCount++;

    // Bucket
    const d = new Date(ts);
    const bKey = isHourly
      ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:00`
      : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const bLabel = isHourly
      ? `${String(d.getHours()).padStart(2, '0')}:00`
      : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    const b = bucketMap.get(bKey) ?? { bucket: bKey, label: bLabel, inputTokens: 0, outputTokens: 0, cachedTokens: 0, thinkingTokens: 0, totalTokens: 0, costUsd: 0, requests: 0 };
    b.inputTokens += inTok;
    b.outputTokens += outTok;
    b.cachedTokens += cTok;
    b.thinkingTokens += tTok;
    b.totalTokens += totTok;
    b.costUsd = Math.round((b.costUsd + cUsd) * 1_000_000) / 1_000_000;
    b.requests += 1;
    bucketMap.set(bKey, b);

    // Model
    const mName = String(r.model || 'unknown');
    const m = modelMap.get(mName) ?? { requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, thinkingTokens: 0, totalTokens: 0, costUsd: 0, latSum: 0 };
    m.requests++;
    m.inputTokens += inTok;
    m.outputTokens += outTok;
    m.cachedTokens += cTok;
    m.thinkingTokens += tTok;
    m.totalTokens += totTok;
    m.costUsd += cUsd;
    m.latSum += lat;
    modelMap.set(mName, m);

    // Account
    const aId = String(r.account_id || 'direct');
    const info = accInfo.get(aId);
    const a = accountAgg.get(aId) ?? {
      accountId: aId,
      accountName: info?.name || String(r.account_name || 'Direct'),
      tier: info?.tier || 'paid',
      monthlyBudgetUsd: info?.budget || 0,
      requests: 0,
      totalTokens: 0,
      costUsd: 0,
      estimatedValueUsd: 0,
    };
    a.requests++;
    a.totalTokens += totTok;
    a.costUsd += cUsd;
    a.estimatedValueUsd += vUsd;
    accountAgg.set(aId, a);

    // Virtual Key
    const vkId = String(r.virtual_key_id || 'default');
    const v = vkAgg.get(vkId) ?? {
      virtualKeyId: vkId,
      virtualKeyName: String(r.virtual_key_name || 'Default Pool'),
      requests: 0,
      totalTokens: 0,
      costUsd: 0,
    };
    v.requests++;
    v.totalTokens += totTok;
    v.costUsd += cUsd;
    vkAgg.set(vkId, v);
  }

  const globalMonthlyBudgetUsd = Number(settings.global_monthly_budget_usd || 100);
  const alertThresholdPct = Number(settings.alert_threshold_pct || 80);
  const budgetUsedPct =
    globalMonthlyBudgetUsd > 0 ? Math.round((monthlySpendUsd / globalMonthlyBudgetUsd) * 1000) / 10 : 0;

  const alerts: Array<{ severity: 'warning' | 'danger' | 'info'; title: string; detail: string }> = [];
  if (globalMonthlyBudgetUsd > 0 && budgetUsedPct >= alertThresholdPct) {
    alerts.push({
      severity: budgetUsedPct >= 100 ? 'danger' : 'warning',
      title:
        budgetUsedPct >= 100
          ? `Đã vượt ngân sách tháng (${budgetUsedPct}%)`
          : `Sắp chạm ngưỡng ngân sách tháng (${budgetUsedPct}%)`,
      detail: `Chi phí tháng này đạt $${monthlySpendUsd.toFixed(2)} / $${globalMonthlyBudgetUsd.toFixed(2)}.`,
    });
  }
  if (cooldownKeys > 0) {
    alerts.push({
      severity: 'warning',
      title: `${cooldownKeys} API Key đang trong thời gian chờ (Cooldown 429)`,
      detail: 'Smart Router đã tự động chuyển lưu lượng sang các key khỏe mạnh khác trong Pool.',
    });
  }
  if (errorKeys > 0) {
    alerts.push({
      severity: 'danger',
      title: `${errorKeys} API Key báo lỗi xác thực (401/403)`,
      detail: 'Vui lòng kiểm tra lại API Key tại mục Tài khoản & Key Pool.',
    });
  }

  const byModel = Array.from(modelMap.entries())
    .map(([model, m]) => ({
      model,
      requests: m.requests,
      inputTokens: m.inputTokens,
      outputTokens: m.outputTokens,
      cachedTokens: m.cachedTokens,
      thinkingTokens: m.thinkingTokens,
      totalTokens: m.totalTokens,
      costUsd: Math.round(m.costUsd * 1_000_000) / 1_000_000,
      avgLatencyMs: m.requests > 0 ? Math.round(m.latSum / m.requests) : 0,
      sharePct: totalTokens > 0 ? Math.round((m.totalTokens / totalTokens) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  return c.json({
    summary: {
      totalRequests,
      successRequests,
      errorRequests,
      successRate: totalRequests > 0 ? Math.round((successRequests / totalRequests) * 1000) / 10 : 100,
      totalTokens,
      inputTokens,
      outputTokens,
      cachedTokens,
      thinkingTokens,
      totalCostUsd: Math.round(totalCostUsd * 1_000_000) / 1_000_000,
      estimatedValueUsd: Math.round(estimatedValueUsd * 1_000_000) / 1_000_000,
      freeSavingsUsd: Math.round(Math.max(0, estimatedValueUsd - totalCostUsd) * 1_000_000) / 1_000_000,
      avgLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : 0,
      avgTokensPerSec: tpsCount > 0 ? Math.round((tpsSum / tpsCount) * 10) / 10 : 0,
      failoverCount,
      simulatedCount,
      monthlySpendUsd: Math.round(monthlySpendUsd * 1_000_000) / 1_000_000,
      globalMonthlyBudgetUsd,
      budgetUsedPct,
      activeAccounts,
      totalKeys,
      healthyKeys,
      cooldownKeys,
      errorKeys,
    },
    timeseries: Array.from(bucketMap.values()).sort((a, b) => a.bucket.localeCompare(b.bucket)),
    byModel,
    byAccount: Array.from(accountAgg.values()).sort((a, b) => b.totalTokens - a.totalTokens),
    byVirtualKey: Array.from(vkAgg.values()).sort((a, b) => b.totalTokens - a.totalTokens),
    alerts,
  });
});

// ---------- GOOGLE ACCOUNTS & API KEYS ----------
apiRouter.get('/accounts', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const monthStart = getMonthStartMs();
  const dayStart = getDayStartMs();
  const now = Date.now();

  const [accSnap, keySnap, logsSnap] = await Promise.all([
    adminDb.collection('google_accounts').where('ownerId', '==', user.uid).get(),
    adminDb.collection('api_keys').where('ownerId', '==', user.uid).get(),
    adminDb.collection('request_logs').where('ownerId', '==', user.uid).get(),
  ]);

  const accStats = new Map<string, { mSpend: number; mVal: number; mTok: number; dTok: number; dReq: number }>();
  for (const doc of logsSnap.docs) {
    const l = doc.data();
    const aId = String(l.account_id || '');
    if (!aId) continue;
    const ts = Number(l.timestamp || 0);
    const st = accStats.get(aId) ?? { mSpend: 0, mVal: 0, mTok: 0, dTok: 0, dReq: 0 };
    if (ts >= monthStart) {
      st.mSpend += Number(l.cost_usd || 0);
      st.mVal += Number(l.estimated_value_usd || 0);
      st.mTok += Number(l.total_tokens || 0);
    }
    if (ts >= dayStart) {
      st.dTok += Number(l.total_tokens || 0);
      st.dReq += 1;
    }
    accStats.set(aId, st);
  }

  const keys = keySnap.docs
    .map((doc) => {
      const k = doc.data();
      const status =
        k.status === 'cooldown' && Number(k.cooldown_until || 0) <= now
          ? 'healthy'
          : String(k.status || 'healthy');
      return {
        id: doc.id,
        account_id: String(k.account_id || ''),
        label: String(k.label || 'API Key'),
        key_masked: String(k.key_masked || ''),
        is_active: k.is_active !== false,
        priority: Number(k.priority || 1),
        rpm_limit: Number(k.rpm_limit || 60),
        tpm_limit: Number(k.tpm_limit || 1_000_000),
        rpd_limit: Number(k.rpd_limit || 1500),
        status,
        cooldown_until: status === 'healthy' ? 0 : Number(k.cooldown_until || 0),
        last_error: String(k.last_error || ''),
        last_used_at: Number(k.last_used_at || 0),
        consecutive_errors: Number(k.consecutive_errors || 0),
        total_requests: Number(k.total_requests || 0),
        total_tokens: Number(k.total_tokens || 0),
        created_at: Number(k.created_at || 0),
      };
    })
    .sort((a, b) => a.priority - b.priority || a.created_at - b.created_at);

  const accounts = accSnap.docs
    .map((doc) => {
      const a = doc.data();
      const st = accStats.get(doc.id) ?? { mSpend: 0, mVal: 0, mTok: 0, dTok: 0, dReq: 0 };
      return {
        id: doc.id,
        name: String(a.name || ''),
        email: String(a.email || ''),
        tier: a.tier === 'free' ? 'free' : 'paid',
        monthly_budget_usd: Number(a.monthly_budget_usd || 0),
        daily_token_limit: Number(a.daily_token_limit || 0),
        notes: String(a.notes || ''),
        is_active: a.is_active !== false,
        created_at: Number(a.created_at || 0),
        monthly_spend_usd: Math.round(st.mSpend * 1_000_000) / 1_000_000,
        monthly_value_usd: Math.round(st.mVal * 1_000_000) / 1_000_000,
        monthly_tokens: st.mTok,
        daily_tokens: st.dTok,
        daily_requests: st.dReq,
        keys: keys.filter((k) => k.account_id === doc.id),
      };
    })
    .sort((a, b) => a.created_at - b.created_at);

  return c.json({ accounts });
});

apiRouter.post('/accounts', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const body = (await c.req.json()) as Record<string, any>;
  const name = String(body.name || '').trim();
  if (!name) return c.json({ error: 'Tên tài khoản không được để trống.' }, 400);

  const id = generateId('acc');
  const tier = body.tier === 'free' ? 'free' : 'paid';
  const now = Date.now();

  await adminDb.collection('google_accounts').doc(id).set({
    ownerId: user.uid,
    name: name.slice(0, 120),
    email: String(body.email || '').trim().slice(0, 160),
    tier,
    monthly_budget_usd: Math.max(0, Number(body.monthly_budget_usd) || 0),
    daily_token_limit: Math.max(0, Number(body.daily_token_limit) || 0),
    notes: String(body.notes || '').trim().slice(0, 500),
    is_active: true,
    created_at: now,
  });

  const initialKey = String(body.api_key || '').trim();
  if (initialKey) {
    await adminDb.collection('api_keys').doc(generateId('key')).set({
      ownerId: user.uid,
      account_id: id,
      label: String(body.key_label || 'Primary Key').trim().slice(0, 120),
      encrypted_key: await encryptSecret(initialKey),
      key_masked: maskSecret(initialKey),
      is_active: true,
      priority: 1,
      rpm_limit: tier === 'free' ? 15 : 1000,
      tpm_limit: tier === 'free' ? 1_000_000 : 4_000_000,
      rpd_limit: tier === 'free' ? 1500 : 50_000,
      status: 'healthy',
      cooldown_until: 0,
      last_error: '',
      last_used_at: 0,
      consecutive_errors: 0,
      total_requests: 0,
      total_tokens: 0,
      created_at: now,
    });
  }

  return c.json({ id }, 201);
});

apiRouter.patch('/accounts/:id', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const id = c.req.param('id');
  const ref = adminDb.collection('google_accounts').doc(id);
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.ownerId !== user.uid) {
    return c.json({ error: 'Không tìm thấy tài khoản.' }, 404);
  }

  const body = (await c.req.json()) as Record<string, any>;
  const updates: Record<string, unknown> = {};
  if (body.name !== undefined) updates.name = String(body.name).trim().slice(0, 120);
  if (body.email !== undefined) updates.email = String(body.email).trim().slice(0, 160);
  if (body.tier === 'free' || body.tier === 'paid') updates.tier = body.tier;
  if (body.monthly_budget_usd !== undefined)
    updates.monthly_budget_usd = Math.max(0, Number(body.monthly_budget_usd) || 0);
  if (body.daily_token_limit !== undefined)
    updates.daily_token_limit = Math.max(0, Number(body.daily_token_limit) || 0);
  if (body.notes !== undefined) updates.notes = String(body.notes).trim().slice(0, 500);
  if (body.is_active !== undefined) updates.is_active = Boolean(body.is_active);

  await ref.update(updates);
  return c.json({ ok: true });
});

apiRouter.delete('/accounts/:id', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const id = c.req.param('id');
  const ref = adminDb.collection('google_accounts').doc(id);
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.ownerId !== user.uid) {
    return c.json({ error: 'Không tìm thấy tài khoản.' }, 404);
  }

  const keysSnap = await adminDb
    .collection('api_keys')
    .where('ownerId', '==', user.uid)
    .where('account_id', '==', id)
    .get();
  const batch = adminDb.batch();
  batch.delete(ref);
  for (const kdoc of keysSnap.docs) batch.delete(kdoc.ref);
  await batch.commit();

  return c.json({ ok: true });
});

apiRouter.post('/accounts/:accountId/keys', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const accountId = c.req.param('accountId');
  const accSnap = await adminDb.collection('google_accounts').doc(accountId).get();
  if (!accSnap.exists || accSnap.data()?.ownerId !== user.uid) {
    return c.json({ error: 'Tài khoản không tồn tại.' }, 404);
  }

  const body = (await c.req.json()) as Record<string, any>;
  const rawKey = String(body.api_key || '').trim();
  const label = String(body.label || '').trim() || 'API Key';
  if (!rawKey) return c.json({ error: 'Vui lòng nhập Google API Key.' }, 400);

  const id = generateId('key');
  const masked = maskSecret(rawKey);
  await adminDb.collection('api_keys').doc(id).set({
    ownerId: user.uid,
    account_id: accountId,
    label: label.slice(0, 120),
    encrypted_key: await encryptSecret(rawKey),
    key_masked: masked,
    is_active: true,
    priority: Math.max(1, Number(body.priority) || 1),
    rpm_limit: Math.max(1, Number(body.rpm_limit) || 60),
    tpm_limit: Math.max(1000, Number(body.tpm_limit) || 1_000_000),
    rpd_limit: Math.max(1, Number(body.rpd_limit) || 1500),
    status: 'healthy',
    cooldown_until: 0,
    last_error: '',
    last_used_at: 0,
    consecutive_errors: 0,
    total_requests: 0,
    total_tokens: 0,
    created_at: Date.now(),
  });

  return c.json({ id, key_masked: masked }, 201);
});

apiRouter.patch('/keys/:id', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const id = c.req.param('id');
  const ref = adminDb.collection('api_keys').doc(id);
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.ownerId !== user.uid) {
    return c.json({ error: 'Không tìm thấy API Key.' }, 404);
  }

  const existing = snap.data()!;
  const body = (await c.req.json()) as Record<string, any>;
  const resetHealth = body.reset_health === true;
  const newIsActive = body.is_active !== undefined ? Boolean(body.is_active) : existing.is_active !== false;
  const nextStatus = resetHealth
    ? 'healthy'
    : !newIsActive
      ? 'disabled'
      : existing.status === 'disabled'
        ? 'healthy'
        : existing.status;

  await ref.update({
    label: body.label !== undefined ? String(body.label).trim().slice(0, 120) : existing.label,
    priority: body.priority !== undefined ? Math.max(1, Number(body.priority) || 1) : existing.priority,
    rpm_limit: body.rpm_limit !== undefined ? Math.max(1, Number(body.rpm_limit) || 60) : existing.rpm_limit,
    tpm_limit: body.tpm_limit !== undefined ? Math.max(1000, Number(body.tpm_limit) || 1_000_000) : existing.tpm_limit,
    rpd_limit: body.rpd_limit !== undefined ? Math.max(1, Number(body.rpd_limit) || 1500) : existing.rpd_limit,
    is_active: newIsActive,
    status: nextStatus,
    cooldown_until: resetHealth ? 0 : existing.cooldown_until,
    consecutive_errors: resetHealth ? 0 : existing.consecutive_errors,
    last_error: resetHealth ? '' : existing.last_error,
  });

  return c.json({ ok: true });
});

apiRouter.delete('/keys/:id', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const ref = adminDb.collection('api_keys').doc(c.req.param('id'));
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.ownerId !== user.uid) {
    return c.json({ error: 'Không tìm thấy API Key.' }, 404);
  }
  await ref.delete();
  return c.json({ ok: true });
});

apiRouter.post('/keys/:id/test', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const id = c.req.param('id');
  const snap = await adminDb.collection('api_keys').doc(id).get();
  if (!snap.exists || snap.data()?.ownerId !== user.uid) {
    return c.json({ error: 'Không tìm thấy API Key.' }, 404);
  }

  const rawKey = await decryptSecret(String(snap.data()!.encrypted_key));
  const start = performance.now();
  try {
    const res = await fetch(
      `${config.geminiUpstreamBase}/v1beta/models?key=${encodeURIComponent(rawKey)}`,
      { signal: AbortSignal.timeout(10_000) }
    );
    const latencyMs = Math.round(performance.now() - start);
    if (res.ok) {
      const data = (await res.json()) as { models?: unknown[] };
      await markKeySuccess(id, 0);
      return c.json({
        ok: true,
        status: res.status,
        latencyMs,
        modelCount: Array.isArray(data.models) ? data.models.length : 0,
        message: `Kết nối thành công (${latencyMs}ms, khả dụng ${Array.isArray(data.models) ? data.models.length : 0} model).`,
      });
    }
    const errText = await res.text();
    let msg = `HTTP ${res.status}`;
    try {
      msg = JSON.parse(errText)?.error?.message || msg;
    } catch {
      // keep raw
    }
    await markKeyFailure(user.uid, id, res.status, msg);
    return c.json({ ok: false, status: res.status, latencyMs, message: msg });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Không thể kết nối tới Google API';
    return c.json({ ok: false, status: 0, latencyMs: Math.round(performance.now() - start), message: msg });
  }
});

// ---------- VIRTUAL KEYS ----------
apiRouter.get('/virtual-keys', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const monthStart = getMonthStartMs();
  const [vkSnap, accSnap, keySnap, logsSnap] = await Promise.all([
    adminDb.collection('virtual_keys').where('ownerId', '==', user.uid).get(),
    adminDb.collection('google_accounts').where('ownerId', '==', user.uid).get(),
    adminDb.collection('api_keys').where('ownerId', '==', user.uid).get(),
    adminDb.collection('request_logs').where('ownerId', '==', user.uid).get(),
  ]);

  const accNames = new Map(accSnap.docs.map((d) => [d.id, String(d.data().name || '')]));
  const keyLabels = new Map(keySnap.docs.map((d) => [d.id, String(d.data().label || '')]));
  const vkStats = new Map<string, { reqs: number; tokens: number; cost: number }>();

  for (const doc of logsSnap.docs) {
    const l = doc.data();
    if (Number(l.timestamp || 0) < monthStart) continue;
    const vkId = String(l.virtual_key_id || '');
    if (!vkId) continue;
    const st = vkStats.get(vkId) ?? { reqs: 0, tokens: 0, cost: 0 };
    st.reqs++;
    st.tokens += Number(l.total_tokens || 0);
    st.cost += Number(l.cost_usd || 0);
    vkStats.set(vkId, st);
  }

  const virtualKeys = await Promise.all(
    vkSnap.docs.map(async (doc) => {
      const r = doc.data();
      const st = vkStats.get(doc.id) ?? { reqs: 0, tokens: 0, cost: 0 };
      let secret = String(r.key_masked || '');
      try {
        secret = await decryptSecret(String(r.encrypted_key || ''));
      } catch {
        // fallback masked
      }
      return {
        id: doc.id,
        name: String(r.name || ''),
        description: String(r.description || ''),
        key_masked: String(r.key_masked || ''),
        raw_key: secret,
        routing_mode: r.routing_mode === 'pinned' ? 'pinned' : 'pool',
        routing_strategy: r.routing_strategy || 'round_robin',
        pinned_account_id: r.pinned_account_id || null,
        pinned_account_name: r.pinned_account_id ? accNames.get(r.pinned_account_id) || null : null,
        pinned_key_id: r.pinned_key_id || null,
        pinned_key_label: r.pinned_key_id ? keyLabels.get(r.pinned_key_id) || null : null,
        auto_failover: r.auto_failover !== false,
        monthly_budget_usd: Number(r.monthly_budget_usd || 0),
        is_active: r.is_active !== false,
        last_used_at: Number(r.last_used_at || 0),
        created_at: Number(r.created_at || 0),
        monthly_requests: st.reqs,
        monthly_tokens: st.tokens,
        monthly_cost_usd: Math.round(st.cost * 1_000_000) / 1_000_000,
      };
    })
  );

  virtualKeys.sort((a, b) => b.created_at - a.created_at);
  return c.json({ virtualKeys });
});

apiRouter.post('/virtual-keys', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const body = (await c.req.json()) as Record<string, any>;
  const name = String(body.name || '').trim();
  if (!name) return c.json({ error: 'Tên Virtual Key không được để trống.' }, 400);

  const rawKey = generateVirtualKey();
  const id = generateId('vk');
  const masked = maskSecret(rawKey);
  await adminDb.collection('virtual_keys').doc(id).set({
    ownerId: user.uid,
    name: name.slice(0, 120),
    description: String(body.description || '').trim().slice(0, 300),
    encrypted_key: await encryptSecret(rawKey),
    key_hash: hashSecret(rawKey),
    key_masked: masked,
    routing_mode: body.routing_mode === 'pinned' ? 'pinned' : 'pool',
    routing_strategy:
      body.routing_strategy === 'least_used' || body.routing_strategy === 'priority'
        ? body.routing_strategy
        : 'round_robin',
    pinned_account_id: body.pinned_account_id || '',
    pinned_key_id: body.pinned_key_id || '',
    auto_failover: body.auto_failover !== false,
    monthly_budget_usd: Math.max(0, Number(body.monthly_budget_usd) || 0),
    is_active: true,
    last_used_at: 0,
    created_at: Date.now(),
  });

  return c.json({ id, raw_key: rawKey, key_masked: masked }, 201);
});

apiRouter.patch('/virtual-keys/:id', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const ref = adminDb.collection('virtual_keys').doc(c.req.param('id'));
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.ownerId !== user.uid) {
    return c.json({ error: 'Không tìm thấy Virtual Key.' }, 404);
  }

  const body = (await c.req.json()) as Record<string, any>;
  const updates: Record<string, unknown> = {};
  if (body.name !== undefined) updates.name = String(body.name).trim().slice(0, 120);
  if (body.description !== undefined) updates.description = String(body.description).trim().slice(0, 300);
  if (body.routing_mode === 'pinned' || body.routing_mode === 'pool') updates.routing_mode = body.routing_mode;
  if (body.routing_strategy === 'round_robin' || body.routing_strategy === 'least_used' || body.routing_strategy === 'priority')
    updates.routing_strategy = body.routing_strategy;
  if (body.pinned_account_id !== undefined) updates.pinned_account_id = body.pinned_account_id || '';
  if (body.pinned_key_id !== undefined) updates.pinned_key_id = body.pinned_key_id || '';
  if (body.auto_failover !== undefined) updates.auto_failover = Boolean(body.auto_failover);
  if (body.monthly_budget_usd !== undefined)
    updates.monthly_budget_usd = Math.max(0, Number(body.monthly_budget_usd) || 0);
  if (body.is_active !== undefined) updates.is_active = Boolean(body.is_active);

  await ref.update(updates);
  return c.json({ ok: true });
});

apiRouter.delete('/virtual-keys/:id', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const ref = adminDb.collection('virtual_keys').doc(c.req.param('id'));
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.ownerId !== user.uid) {
    return c.json({ error: 'Không tìm thấy Virtual Key.' }, 404);
  }
  await ref.delete();
  return c.json({ ok: true });
});

// ---------- REQUEST LOGS & EXPORT ----------
apiRouter.get('/logs', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const limit = Math.min(200, Math.max(1, Number(c.req.query('limit') || 80)));
  const offset = Math.max(0, Number(c.req.query('offset') || 0));
  const search = (c.req.query('search') || '').trim().toLowerCase();
  const model = (c.req.query('model') || '').trim();
  const accountId = (c.req.query('accountId') || '').trim();
  const protocol = (c.req.query('protocol') || '').trim();
  const status = (c.req.query('status') || '').trim();

  const snap = await adminDb
    .collection('request_logs')
    .where('ownerId', '==', user.uid)
    .get();

  let logs = snap.docs
    .map((doc) => {
      const r = doc.data();
      return {
        id: doc.id,
        timestamp: Number(r.timestamp || 0),
        protocol: r.protocol === 'openai' ? 'openai' : 'gemini',
        endpoint: String(r.endpoint || ''),
        model: String(r.model || ''),
        account_id: r.account_id || null,
        account_name: String(r.account_name || ''),
        api_key_id: r.api_key_id || null,
        api_key_label: String(r.api_key_label || ''),
        virtual_key_id: r.virtual_key_id || null,
        virtual_key_name: String(r.virtual_key_name || ''),
        input_tokens: Number(r.input_tokens || 0),
        output_tokens: Number(r.output_tokens || 0),
        cached_tokens: Number(r.cached_tokens || 0),
        thinking_tokens: Number(r.thinking_tokens || 0),
        total_tokens: Number(r.total_tokens || 0),
        cost_usd: Number(r.cost_usd || 0),
        estimated_value_usd: Number(r.estimated_value_usd || 0),
        latency_ms: Number(r.latency_ms || 0),
        tokens_per_sec: Number(r.tokens_per_sec || 0),
        status_code: Number(r.status_code || 200),
        is_streaming: Boolean(r.is_streaming),
        failover_attempts: Number(r.failover_attempts || 0),
        failover_chain: Array.isArray(r.failover_chain) ? r.failover_chain : [],
        error_message: String(r.error_message || ''),
        is_simulated: Boolean(r.is_simulated),
      };
    })
    .sort((a, b) => b.timestamp - a.timestamp);

  if (search) {
    logs = logs.filter(
      (l) =>
        l.model.toLowerCase().includes(search) ||
        l.account_name.toLowerCase().includes(search) ||
        l.virtual_key_name.toLowerCase().includes(search) ||
        l.endpoint.toLowerCase().includes(search) ||
        l.error_message.toLowerCase().includes(search)
    );
  }
  if (model) logs = logs.filter((l) => l.model === model);
  if (accountId) logs = logs.filter((l) => l.account_id === accountId);
  if (protocol === 'gemini' || protocol === 'openai') logs = logs.filter((l) => l.protocol === protocol);
  if (status === 'ok') logs = logs.filter((l) => l.status_code >= 200 && l.status_code < 300);
  else if (status === 'error') logs = logs.filter((l) => l.status_code < 200 || l.status_code >= 300);
  else if (status === 'failover') logs = logs.filter((l) => l.failover_attempts > 0);

  const total = logs.length;
  return c.json({ total, logs: logs.slice(offset, offset + limit) });
});

apiRouter.get('/logs/export', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const format = c.req.query('format') || 'csv';
  const snap = await adminDb
    .collection('request_logs')
    .where('ownerId', '==', user.uid)
    .get();

  const rows = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a: any, b: any) => Number(b.timestamp || 0) - Number(a.timestamp || 0));

  if (format === 'json') {
    return new Response(JSON.stringify(rows, null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="geminipulse-logs.json"',
      },
    });
  }

  const headers = [
    'id', 'timestamp_iso', 'protocol', 'model', 'account_name', 'api_key_label',
    'virtual_key_name', 'input_tokens', 'output_tokens', 'cached_tokens',
    'thinking_tokens', 'total_tokens', 'cost_usd', 'estimated_value_usd',
    'latency_ms', 'tokens_per_sec', 'status_code', 'failover_attempts', 'is_simulated',
  ];
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    headers.join(','),
    ...rows.map((r: any) =>
      [
        r.id, new Date(Number(r.timestamp || 0)).toISOString(), r.protocol, r.model,
        r.account_name, r.api_key_label, r.virtual_key_name, r.input_tokens,
        r.output_tokens, r.cached_tokens, r.thinking_tokens, r.total_tokens,
        r.cost_usd, r.estimated_value_usd, r.latency_ms, r.tokens_per_sec,
        r.status_code, r.failover_attempts, r.is_simulated,
      ]
        .map(esc)
        .join(',')
    ),
  ];

  return new Response(lines.join('\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="geminipulse-logs.csv"',
    },
  });
});

apiRouter.delete('/logs/simulated', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const fullReset = c.req.query('resetDemo') === 'true';
  const logsSnap = await adminDb
    .collection('request_logs')
    .where('ownerId', '==', user.uid)
    .get();

  const refs: FirebaseFirestore.DocumentReference[] = [];
  for (const d of logsSnap.docs) {
    if (d.data().is_simulated) refs.push(d.ref);
  }

  if (fullReset) {
    const [keySnap, accSnap] = await Promise.all([
      adminDb.collection('api_keys').where('ownerId', '==', user.uid).get(),
      adminDb.collection('google_accounts').where('ownerId', '==', user.uid).get(),
    ]);
    for (const d of keySnap.docs) {
      if (String(d.data().key_masked || '').startsWith('AIzaSyDe')) refs.push(d.ref);
    }
    for (const d of accSnap.docs) {
      const notes = String(d.data().notes || '');
      if (
        notes.includes('Gói Free Tier dùng cho dev') ||
        notes.includes('Tài khoản Google AI Studio chính') ||
        notes.includes('Tự động gánh tải khi tài khoản chính')
      ) {
        refs.push(d.ref);
      }
    }
  }

  for (let i = 0; i < refs.length; i += 400) {
    const batch = adminDb.batch();
    for (const ref of refs.slice(i, i + 400)) batch.delete(ref);
    await batch.commit();
  }

  return c.json({ ok: true });
});

// ---------- SIMULATOR ----------
apiRouter.post('/simulator/seed', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const result = await seedDemoWorkspaceForUser(user.uid, user.email);
  return c.json({ ok: true, ...result });
});

apiRouter.post('/simulator/event', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
  const ev = await simulateTrafficEventForUser(user.uid, {
    model: body.model,
    protocol: body.protocol,
    virtualKeyId: body.virtualKeyId,
    forceFailover: Boolean(body.forceFailover),
  });
  return c.json({ ok: true, event: ev });
});

// ---------- PRICING & SETTINGS ----------
apiRouter.get('/pricing', async (c) => {
  const user = await verifyRequestUser(c);
  const pricing = user ? await getUserPricingRules(user.uid) : DEFAULT_MODEL_PRICING;
  return c.json({ pricing });
});

apiRouter.put('/pricing', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const body = (await c.req.json()) as Partial<ModelPricingRule>;
  if (!body.model_pattern || !body.display_name) {
    return c.json({ error: 'Cần nhập model_pattern và display_name.' }, 400);
  }
  const pricing = await upsertUserPricingRule(user.uid, {
    model_pattern: body.model_pattern,
    display_name: body.display_name,
    context_threshold: Number(body.context_threshold) || 200_000,
    input_price_low: Number(body.input_price_low) || 0,
    input_price_high: Number(body.input_price_high) || 0,
    output_price_low: Number(body.output_price_low) || 0,
    output_price_high: Number(body.output_price_high) || 0,
    cached_price_low: Number(body.cached_price_low) || 0,
    cached_price_high: Number(body.cached_price_high) || 0,
    thinking_price_multiplier: Number(body.thinking_price_multiplier) || 1.0,
  });
  return c.json({ ok: true, pricing });
});

apiRouter.delete('/pricing/:pattern', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  await deleteUserPricingRule(user.uid, c.req.param('pattern'));
  return c.json({ ok: true });
});

apiRouter.get('/settings', async (c) => {
  const user = await verifyRequestUser(c);
  const settings = user ? await getUserSettings(user.uid) : DEFAULT_SETTINGS;
  return c.json({ settings });
});

apiRouter.put('/settings', async (c) => {
  const user = await requireAuth(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập với Google.' }, 401);

  const body = (await c.req.json()) as Record<string, string | number | boolean>;
  const allowedKeys = [
    'vnd_exchange_rate',
    'default_currency',
    'global_monthly_budget_usd',
    'cooldown_seconds',
    'alert_threshold_pct',
    'require_virtual_key',
  ];
  const updates: Record<string, string> = {};
  for (const key of allowedKeys) {
    if (body[key] !== undefined) updates[key] = String(body[key]);
  }
  const settings = await saveUserSettings(user.uid, updates);
  return c.json({ ok: true, settings });
});
