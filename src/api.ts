import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import type {
  AppSettings,
  EstimateResponse,
  GoogleAccountItem,
  ModelPricingItem,
  OverviewResponse,
  RequestLogItem,
  TimeRange,
  VirtualKeyItem,
} from './types';

async function authHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const user = auth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = await authHeaders();
  const res = await fetch(path, {
    ...init,
    headers: { ...headers, ...(init?.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || data?.error?.message || `HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  getPublicPreview: () =>
    request<{
      overview: OverviewResponse;
      pricing: ModelPricingItem[];
      settings: AppSettings;
    }>('/api/public/preview'),

  getOverview: (params: {
    range: TimeRange;
    accountId?: string;
    model?: string;
    includeSimulated?: boolean;
  }) => {
    const qs = new URLSearchParams({ range: params.range });
    if (params.accountId) qs.set('accountId', params.accountId);
    if (params.model) qs.set('model', params.model);
    if (params.includeSimulated === false) qs.set('includeSimulated', 'false');
    return request<OverviewResponse>(`/api/overview?${qs.toString()}`);
  },

  getAccounts: () => request<{ accounts: GoogleAccountItem[] }>('/api/accounts'),

  createAccount: (payload: {
    name: string;
    email: string;
    tier: 'free' | 'paid';
    monthly_budget_usd: number;
    daily_token_limit: number;
    notes: string;
    api_key?: string;
    key_label?: string;
  }) => request<{ id: string }>('/api/accounts', { method: 'POST', body: JSON.stringify(payload) }),

  updateAccount: (id: string, payload: Partial<GoogleAccountItem>) =>
    request<{ ok: boolean }>(`/api/accounts/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  deleteAccount: (id: string) =>
    request<{ ok: boolean }>(`/api/accounts/${id}`, { method: 'DELETE' }),

  addApiKey: (
    accountId: string,
    payload: {
      label: string;
      api_key: string;
      priority: number;
      rpm_limit: number;
      tpm_limit: number;
      rpd_limit: number;
    }
  ) =>
    request<{ id: string; key_masked: string }>(`/api/accounts/${accountId}/keys`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateApiKey: (
    keyId: string,
    payload: Partial<{
      label: string;
      priority: number;
      rpm_limit: number;
      tpm_limit: number;
      rpd_limit: number;
      is_active: boolean;
      reset_health: boolean;
    }>
  ) => request<{ ok: boolean }>(`/api/keys/${keyId}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  deleteApiKey: (keyId: string) =>
    request<{ ok: boolean }>(`/api/keys/${keyId}`, { method: 'DELETE' }),

  testApiKey: (keyId: string) =>
    request<{ ok: boolean; status: number; latencyMs: number; modelCount?: number; message: string }>(
      `/api/keys/${keyId}/test`,
      { method: 'POST' }
    ),

  getVirtualKeys: () => request<{ virtualKeys: VirtualKeyItem[] }>('/api/virtual-keys'),

  createVirtualKey: (payload: {
    name: string;
    description: string;
    routing_mode: 'pinned' | 'pool';
    routing_strategy: 'round_robin' | 'least_used' | 'priority';
    pinned_account_id?: string | null;
    pinned_key_id?: string | null;
    auto_failover: boolean;
    monthly_budget_usd: number;
  }) =>
    request<{ id: string; raw_key: string; key_masked: string }>('/api/virtual-keys', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateVirtualKey: (id: string, payload: Record<string, unknown>) =>
    request<{ ok: boolean }>(`/api/virtual-keys/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteVirtualKey: (id: string) =>
    request<{ ok: boolean }>(`/api/virtual-keys/${id}`, { method: 'DELETE' }),

  getLogs: (params: {
    search?: string;
    model?: string;
    accountId?: string;
    protocol?: string;
    status?: string;
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.model) qs.set('model', params.model);
    if (params.accountId) qs.set('accountId', params.accountId);
    if (params.protocol) qs.set('protocol', params.protocol);
    if (params.status) qs.set('status', params.status);
    qs.set('limit', String(params.limit ?? 60));
    qs.set('offset', String(params.offset ?? 0));
    return request<{ total: number; logs: RequestLogItem[] }>(`/api/logs?${qs.toString()}`);
  },

  downloadLogsExport: async (format: 'csv' | 'json') => {
    const headers = await authHeaders();
    const res = await fetch(`/api/logs/export?format=${format}`, { headers });
    if (!res.ok) throw new Error('Vui lòng đăng nhập để xuất báo cáo.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `geminipulse-logs.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  },

  clearSimulated: (resetDemo = false) =>
    request<{ ok: boolean }>(`/api/logs/simulated?resetDemo=${resetDemo ? 'true' : 'false'}`, {
      method: 'DELETE',
    }),

  seedDemo: () =>
    request<{ ok: boolean; accounts: number; keys: number; virtualKeys: number; logs: number }>(
      '/api/simulator/seed',
      { method: 'POST' }
    ),

  simulateEvent: (payload?: {
    model?: string;
    protocol?: 'gemini' | 'openai';
    virtualKeyId?: string;
    forceFailover?: boolean;
  }) =>
    request<{ ok: boolean; event: Record<string, unknown> }>('/api/simulator/event', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),

  estimateCost: (payload: {
    text?: string;
    inputTokens?: number;
    outputTokens: number;
    cachedTokens: number;
    thinkingTokens: number;
    requestsPerDay: number;
  }) =>
    request<EstimateResponse>('/api/estimate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getPricing: () => request<{ pricing: ModelPricingItem[] }>('/api/pricing'),

  upsertPricing: async (rule: ModelPricingItem) => {
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Vui lòng đăng nhập với Google để lưu bảng giá.');
    const pattern = rule.model_pattern.trim().toLowerCase();
    const docId = `${uid}__${pattern.replace(/[^a-z0-9._-]/g, '_')}`;
    try {
      await setDoc(doc(db, 'model_pricing', docId), {
        ownerId: uid,
        model_pattern: pattern,
        display_name: rule.display_name.trim(),
        context_threshold: Number(rule.context_threshold) || 200_000,
        input_price_low: Number(rule.input_price_low) || 0,
        input_price_high: Number(rule.input_price_high) || 0,
        output_price_low: Number(rule.output_price_low) || 0,
        output_price_high: Number(rule.output_price_high) || 0,
        cached_price_low: Number(rule.cached_price_low) || 0,
        cached_price_high: Number(rule.cached_price_high) || 0,
        thinking_price_multiplier: Number(rule.thinking_price_multiplier) || 1.0,
        updated_at: Date.now(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `model_pricing/${docId}`);
    }
    return { ok: true };
  },

  deletePricing: async (pattern: string) => {
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Vui lòng đăng nhập với Google.');
    const clean = pattern.trim().toLowerCase();
    const docId = `${uid}__${clean.replace(/[^a-z0-9._-]/g, '_')}`;
    try {
      await deleteDoc(doc(db, 'model_pricing', docId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `model_pricing/${docId}`);
    }
    return { ok: true };
  },

  getSettings: () => request<{ settings: AppSettings }>('/api/settings'),

  updateSettings: async (payload: Partial<AppSettings>) => {
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Vui lòng đăng nhập với Google để lưu cài đặt.');
    try {
      await setDoc(
        doc(db, 'user_settings', uid),
        {
          ownerId: uid,
          ...payload,
          updated_at: Date.now(),
        },
        { merge: true }
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `user_settings/${uid}`);
    }
    return { ok: true };
  },

  subscribeUserSettings: (uid: string, onUpdate: (s: AppSettings) => void): Unsubscribe => {
    const ref = doc(db, 'user_settings', uid);
    return onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          onUpdate({
            vnd_exchange_rate: String(d.vnd_exchange_rate || '25450'),
            default_currency: String(d.default_currency || 'VND'),
            global_monthly_budget_usd: String(d.global_monthly_budget_usd || '100'),
            cooldown_seconds: String(d.cooldown_seconds || '60'),
            alert_threshold_pct: String(d.alert_threshold_pct || '80'),
            require_virtual_key: String(d.require_virtual_key || 'true'),
          });
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `user_settings/${uid}`)
    );
  },

  subscribeUserPricing: (
    uid: string,
    onUpdate: (rules: ModelPricingItem[]) => void
  ): Unsubscribe => {
    const q = query(collection(db, 'model_pricing'), where('ownerId', '==', uid));
    return onSnapshot(
      q,
      (snap) => {
        if (snap.empty) return;
        const list = snap.docs
          .map((d) => {
            const r = d.data();
            return {
              model_pattern: String(r.model_pattern || ''),
              display_name: String(r.display_name || ''),
              context_threshold: Number(r.context_threshold || 200_000),
              input_price_low: Number(r.input_price_low || 0),
              input_price_high: Number(r.input_price_high || 0),
              output_price_low: Number(r.output_price_low || 0),
              output_price_high: Number(r.output_price_high || 0),
              cached_price_low: Number(r.cached_price_low || 0),
              cached_price_high: Number(r.cached_price_high || 0),
              thinking_price_multiplier: Number(r.thinking_price_multiplier || 1.0),
              updated_at: Number(r.updated_at || 0),
            };
          })
          .sort((a, b) => a.display_name.localeCompare(b.display_name));
        onUpdate(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'model_pricing')
    );
  },
};
