import { FieldValue } from 'firebase-admin/firestore';
import { decryptSecret, hashSecret } from './crypto.js';
import { adminDb, getUserSettings } from './firestore.js';

export interface CandidateKey {
  keyId: string;
  keyLabel: string;
  keyMasked: string;
  rawApiKey: string;
  accountId: string;
  accountName: string;
  accountEmail: string;
  accountTier: 'free' | 'paid';
  priority: number;
  status: string;
  cooldownUntil: number;
  totalRequests: number;
  lastUsedAt: number;
}

export interface VirtualKeyRecord {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  key_masked: string;
  routing_mode: 'pinned' | 'pool';
  routing_strategy: 'round_robin' | 'least_used' | 'priority';
  pinned_account_id: string | null;
  pinned_key_id: string | null;
  auto_failover: boolean;
  monthly_budget_usd: number;
  is_active: boolean;
}

export interface ResolvedAuth {
  ownerId: string | null;
  virtualKey: VirtualKeyRecord | null;
  passthroughApiKey: string | null;
  errorStatus?: number;
  errorMessage?: string;
}

let roundRobinCounter = 0;

export function extractBearerOrApiKey(headers: Headers, url: URL): string {
  const auth = headers.get('authorization');
  if (auth && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const googKey = headers.get('x-goog-api-key');
  if (googKey) return googKey.trim();

  const xApiKey = headers.get('x-api-key');
  if (xApiKey) return xApiKey.trim();

  const queryKey = url.searchParams.get('key');
  if (queryKey) return queryKey.trim();

  return '';
}

export async function resolveIncomingAuth(headers: Headers, url: URL): Promise<ResolvedAuth> {
  const token = extractBearerOrApiKey(headers, url);

  if (token.startsWith('gp_live_')) {
    const hash = hashSecret(token);
    const snap = await adminDb
      .collection('virtual_keys')
      .where('key_hash', '==', hash)
      .limit(1)
      .get();

    if (snap.empty) {
      return {
        ownerId: null,
        virtualKey: null,
        passthroughApiKey: null,
        errorStatus: 401,
        errorMessage: 'Virtual Key không hợp lệ hoặc không tồn tại.',
      };
    }

    const doc = snap.docs[0];
    const d = doc.data();
    const vk: VirtualKeyRecord = {
      id: doc.id,
      ownerId: String(d.ownerId || ''),
      name: String(d.name || 'Virtual Key'),
      description: String(d.description || ''),
      key_masked: String(d.key_masked || ''),
      routing_mode: d.routing_mode === 'pinned' ? 'pinned' : 'pool',
      routing_strategy:
        d.routing_strategy === 'least_used' || d.routing_strategy === 'priority'
          ? d.routing_strategy
          : 'round_robin',
      pinned_account_id: d.pinned_account_id || null,
      pinned_key_id: d.pinned_key_id || null,
      auto_failover: d.auto_failover !== false,
      monthly_budget_usd: Number(d.monthly_budget_usd || 0),
      is_active: d.is_active !== false,
    };

    if (!vk.is_active) {
      return {
        ownerId: vk.ownerId,
        virtualKey: null,
        passthroughApiKey: null,
        errorStatus: 403,
        errorMessage: `Virtual Key "${vk.name}" hiện đang bị vô hiệu hóa.`,
      };
    }

    if (vk.monthly_budget_usd > 0) {
      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);
      const logsSnap = await adminDb
        .collection('request_logs')
        .where('ownerId', '==', vk.ownerId)
        .where('virtual_key_id', '==', vk.id)
        .get();
      let spent = 0;
      for (const ldoc of logsSnap.docs) {
        const ld = ldoc.data();
        if (Number(ld.timestamp || 0) >= monthStart.getTime() && !ld.is_simulated) {
          spent += Number(ld.cost_usd || 0);
        }
      }
      if (spent >= vk.monthly_budget_usd) {
        return {
          ownerId: vk.ownerId,
          virtualKey: vk,
          passthroughApiKey: null,
          errorStatus: 429,
          errorMessage: `Virtual Key "${vk.name}" đã vượt ngân sách tháng ($${vk.monthly_budget_usd}).`,
        };
      }
    }

    return { ownerId: vk.ownerId, virtualKey: vk, passthroughApiKey: null };
  }

  if (token && token.startsWith('AIza')) {
    return { ownerId: null, virtualKey: null, passthroughApiKey: token };
  }

  return {
    ownerId: null,
    virtualKey: null,
    passthroughApiKey: null,
    errorStatus: 401,
    errorMessage: 'Proxy yêu cầu Virtual Key hợp lệ (gp_live_...) trong header Authorization hoặc x-goog-api-key.',
  };
}

export async function selectCandidateKeys(
  ownerId: string | null,
  virtualKey: VirtualKeyRecord | null,
  overrideAccountId?: string | null
): Promise<CandidateKey[]> {
  if (!ownerId) return [];

  const now = Date.now();
  const [accSnap, keySnap] = await Promise.all([
    adminDb.collection('google_accounts').where('ownerId', '==', ownerId).get(),
    adminDb.collection('api_keys').where('ownerId', '==', ownerId).get(),
  ]);

  const accountMap = new Map<
    string,
    { name: string; email: string; tier: 'free' | 'paid'; is_active: boolean }
  >();
  for (const doc of accSnap.docs) {
    const d = doc.data();
    accountMap.set(doc.id, {
      name: String(d.name || 'Account'),
      email: String(d.email || ''),
      tier: d.tier === 'free' ? 'free' : 'paid',
      is_active: d.is_active !== false,
    });
  }

  const decoded: CandidateKey[] = [];
  const recoverUpdates: Promise<unknown>[] = [];

  for (const doc of keySnap.docs) {
    const k = doc.data();
    if (k.is_active === false || k.status === 'disabled') continue;
    const acc = accountMap.get(String(k.account_id || ''));
    if (!acc || !acc.is_active) continue;

    let status = String(k.status || 'healthy');
    let cooldownUntil = Number(k.cooldown_until || 0);
    if (status === 'cooldown' && cooldownUntil > 0 && cooldownUntil <= now) {
      status = 'healthy';
      cooldownUntil = 0;
      recoverUpdates.push(
        doc.ref.update({ status: 'healthy', cooldown_until: 0 }).catch(() => undefined)
      );
    }

    try {
      const rawApiKey = await decryptSecret(String(k.encrypted_key || ''));
      decoded.push({
        keyId: doc.id,
        keyLabel: String(k.label || 'API Key'),
        keyMasked: String(k.key_masked || ''),
        rawApiKey,
        accountId: String(k.account_id),
        accountName: acc.name,
        accountEmail: acc.email,
        accountTier: acc.tier,
        priority: Number(k.priority || 1),
        status,
        cooldownUntil,
        totalRequests: Number(k.total_requests || 0),
        lastUsedAt: Number(k.last_used_at || 0),
      });
    } catch {
      // Skip unreadable key
    }
  }

  if (recoverUpdates.length > 0) {
    await Promise.all(recoverUpdates);
  }
  if (decoded.length === 0) return [];

  const strategy = virtualKey?.routing_strategy ?? 'round_robin';
  const autoFailover = virtualKey ? virtualKey.auto_failover : true;

  const sortPool = (list: CandidateKey[]): CandidateKey[] => {
    const healthy = list.filter((k) => k.status === 'healthy');
    const degraded = list.filter((k) => k.status !== 'healthy');

    const sortHealthy = (arr: CandidateKey[]) => {
      if (strategy === 'least_used') {
        return [...arr].sort(
          (a, b) => a.totalRequests - b.totalRequests || a.lastUsedAt - b.lastUsedAt
        );
      }
      if (strategy === 'priority') {
        return [...arr].sort((a, b) => a.priority - b.priority || a.lastUsedAt - b.lastUsedAt);
      }
      const ordered = [...arr].sort((a, b) => a.keyId.localeCompare(b.keyId));
      if (ordered.length <= 1) return ordered;
      const offset = roundRobinCounter++ % ordered.length;
      return [...ordered.slice(offset), ...ordered.slice(0, offset)];
    };

    const sortedDegraded = [...degraded].sort((a, b) => a.cooldownUntil - b.cooldownUntil);
    return [...sortHealthy(healthy), ...sortedDegraded];
  };

  if (overrideAccountId) {
    const primary = decoded.filter((k) => k.accountId === overrideAccountId);
    const backup = decoded.filter((k) => k.accountId !== overrideAccountId);
    return autoFailover ? [...sortPool(primary), ...sortPool(backup)] : sortPool(primary);
  }

  if (virtualKey?.routing_mode === 'pinned') {
    let primary: CandidateKey[] = [];
    if (virtualKey.pinned_key_id) {
      primary = decoded.filter((k) => k.keyId === virtualKey.pinned_key_id);
    } else if (virtualKey.pinned_account_id) {
      primary = decoded.filter((k) => k.accountId === virtualKey.pinned_account_id);
    }
    const primaryIds = new Set(primary.map((k) => k.keyId));
    const backup = decoded.filter((k) => !primaryIds.has(k.keyId));
    return autoFailover ? [...sortPool(primary), ...sortPool(backup)] : sortPool(primary);
  }

  return sortPool(decoded);
}

export async function markKeySuccess(
  keyId: string,
  tokensUsed: number,
  virtualKeyId?: string | null
): Promise<void> {
  const now = Date.now();
  await adminDb
    .collection('api_keys')
    .doc(keyId)
    .update({
      status: 'healthy',
      cooldown_until: 0,
      consecutive_errors: 0,
      last_error: '',
      last_used_at: now,
      total_requests: FieldValue.increment(1),
      total_tokens: FieldValue.increment(Math.max(0, tokensUsed)),
    })
    .catch(() => undefined);

  if (virtualKeyId) {
    await adminDb
      .collection('virtual_keys')
      .doc(virtualKeyId)
      .update({ last_used_at: now })
      .catch(() => undefined);
  }
}

export async function markKeyFailure(
  ownerId: string | null,
  keyId: string,
  statusCode: number,
  errorMessage: string
): Promise<void> {
  const now = Date.now();
  const settings = ownerId ? await getUserSettings(ownerId) : { cooldown_seconds: '60' };
  const baseCooldownSec = Math.max(10, Number(settings.cooldown_seconds) || 60);

  const keyRef = adminDb.collection('api_keys').doc(keyId);
  const snap = await keyRef.get();
  const nextErrors = Number(snap.data()?.consecutive_errors || 0) + 1;

  const isAuthError = statusCode === 401 || statusCode === 403;
  const isRateOrTransient = statusCode === 429 || statusCode === 503 || statusCode >= 500;

  if (isAuthError) {
    await keyRef
      .update({
        status: 'error',
        consecutive_errors: nextErrors,
        last_error: errorMessage.slice(0, 400),
        last_used_at: now,
      })
      .catch(() => undefined);
    return;
  }

  if (isRateOrTransient) {
    const backoffFactor = Math.min(5, nextErrors);
    const cooldownMs = baseCooldownSec * backoffFactor * 1000;
    await keyRef
      .update({
        status: 'cooldown',
        cooldown_until: now + cooldownMs,
        consecutive_errors: nextErrors,
        last_error: errorMessage.slice(0, 400),
        last_used_at: now,
      })
      .catch(() => undefined);
    return;
  }

  await keyRef
    .update({
      last_error: errorMessage.slice(0, 400),
      last_used_at: now,
    })
    .catch(() => undefined);
}
