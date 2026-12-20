import crypto from 'node:crypto';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import type { Context } from 'hono';
import { config } from './config.js';
import { DEFAULT_MODEL_PRICING, type ModelPricingRule } from './pricing.js';

export const adminApp =
  getApps().length > 0 ? getApp() : initializeApp({ projectId: config.projectId });

export const adminAuth = getAuth(adminApp);
export const adminDb = getFirestore(adminApp, config.firestoreDatabaseId);

export const DEFAULT_SETTINGS: Record<string, string> = {
  vnd_exchange_rate: '25450',
  default_currency: 'VND',
  global_monthly_budget_usd: '100',
  cooldown_seconds: '60',
  alert_threshold_pct: '80',
  require_virtual_key: 'true',
};

let cachedMasterKey: Buffer | null = null;

/**
 * Resolves a persistent 32-byte AES-256 master key.
 * Uses MASTER_KEY env var if set, otherwise auto-generates and stores once in
 * strictly server-only Firestore doc `_system/encryption_config` so Cloud Run
 * restarts can always decrypt stored API keys.
 */
export async function getMasterKey(): Promise<Buffer> {
  if (cachedMasterKey) return cachedMasterKey;

  const envKey = process.env.MASTER_KEY?.trim();
  if (envKey) {
    cachedMasterKey = /^[0-9a-fA-F]{64}$/.test(envKey)
      ? Buffer.from(envKey, 'hex')
      : crypto.createHash('sha256').update(envKey).digest();
    return cachedMasterKey;
  }

  const ref = adminDb.collection('_system').doc('encryption_config');
  const snap = await ref.get();
  if (snap.exists) {
    const hex = String(snap.data()?.key_hex || '');
    if (/^[0-9a-fA-F]{64}$/.test(hex)) {
      cachedMasterKey = Buffer.from(hex, 'hex');
      return cachedMasterKey;
    }
  }

  const generated = crypto.randomBytes(32);
  await ref.set({ key_hex: generated.toString('hex'), created_at: Date.now() }, { merge: true });
  cachedMasterKey = generated;
  return cachedMasterKey;
}

export interface AuthenticatedUser {
  uid: string;
  email: string;
  name: string;
}

/**
 * Cryptographically verifies the Firebase ID token from Authorization header.
 */
export async function verifyRequestUser(c: Context): Promise<AuthenticatedUser | null> {
  const authHeader = c.req.header('authorization') || '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email || '',
      name: decoded.name || decoded.email || 'User',
    };
  } catch {
    return null;
  }
}

export async function getUserSettings(ownerId: string): Promise<Record<string, string>> {
  const snap = await adminDb.collection('user_settings').doc(ownerId).get();
  if (!snap.exists) return { ...DEFAULT_SETTINGS };
  const data = snap.data() || {};
  const result: Record<string, string> = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (data[key] !== undefined && data[key] !== null) {
      result[key] = String(data[key]);
    }
  }
  return result;
}

export async function saveUserSettings(
  ownerId: string,
  updates: Record<string, string>
): Promise<Record<string, string>> {
  const current = await getUserSettings(ownerId);
  const merged: Record<string, unknown> = {
    ownerId,
    ...current,
    ...updates,
    updated_at: Date.now(),
  };
  await adminDb.collection('user_settings').doc(ownerId).set(merged, { merge: true });
  return getUserSettings(ownerId);
}

export async function getUserPricingRules(ownerId: string): Promise<ModelPricingRule[]> {
  const snap = await adminDb
    .collection('model_pricing')
    .where('ownerId', '==', ownerId)
    .get();

  if (snap.empty) {
    return DEFAULT_MODEL_PRICING.map((r) => ({ ...r }));
  }

  const byPattern = new Map<string, ModelPricingRule>();
  for (const r of DEFAULT_MODEL_PRICING) {
    byPattern.set(r.model_pattern, { ...r });
  }
  for (const doc of snap.docs) {
    const d = doc.data();
    const pattern = String(d.model_pattern || '').trim().toLowerCase();
    if (!pattern) continue;
    byPattern.set(pattern, {
      model_pattern: pattern,
      display_name: String(d.display_name || pattern),
      context_threshold: Number(d.context_threshold) || 200_000,
      input_price_low: Number(d.input_price_low) || 0,
      input_price_high: Number(d.input_price_high) || 0,
      output_price_low: Number(d.output_price_low) || 0,
      output_price_high: Number(d.output_price_high) || 0,
      cached_price_low: Number(d.cached_price_low) || 0,
      cached_price_high: Number(d.cached_price_high) || 0,
      thinking_price_multiplier: Number(d.thinking_price_multiplier) || 1.0,
      updated_at: Number(d.updated_at) || Date.now(),
    });
  }

  return Array.from(byPattern.values()).sort((a, b) =>
    a.display_name.localeCompare(b.display_name)
  );
}

export async function upsertUserPricingRule(
  ownerId: string,
  rule: ModelPricingRule
): Promise<ModelPricingRule[]> {
  const pattern = rule.model_pattern.trim().toLowerCase();
  const docId = `${ownerId}__${pattern.replace(/[^a-z0-9._-]/g, '_')}`;
  await adminDb
    .collection('model_pricing')
    .doc(docId)
    .set({
      ownerId,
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
  return getUserPricingRules(ownerId);
}

export async function deleteUserPricingRule(ownerId: string, pattern: string): Promise<void> {
  const clean = pattern.trim().toLowerCase();
  const docId = `${ownerId}__${clean.replace(/[^a-z0-9._-]/g, '_')}`;
  await adminDb.collection('model_pricing').doc(docId).delete();
}
