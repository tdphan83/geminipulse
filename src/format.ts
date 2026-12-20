import type { CurrencyCode } from './types';

export function formatNumber(n: number): string {
  return new Intl.NumberFormat('vi-VN').format(Math.round(n));
}

export function formatCompactTokens(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(2)}K`;
  return String(Math.round(n));
}

export function formatMoney(usd: number, currency: CurrencyCode, vndRate: number, precise = false): string {
  if (currency === 'VND') {
    const vnd = usd * vndRate;
    if (vnd === 0) return '0 ₫';
    if (vnd > 0 && vnd < 1 && precise) return `${vnd.toFixed(2)} ₫`;
    if (vnd < 100 && precise) return `${vnd.toFixed(1)} ₫`;
    return `${new Intl.NumberFormat('vi-VN').format(Math.round(vnd))} ₫`;
  }
  if (usd === 0) return '$0.00';
  if (usd < 0.01) return `$${usd.toFixed(precise ? 5 : 4)}`;
  if (usd < 1) return `$${usd.toFixed(precise ? 4 : 3)}`;
  return `$${usd.toFixed(2)}`;
}

export function formatLatency(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

export function formatDateTime(ts: number): string {
  if (!ts) return 'Chưa có';
  const d = new Date(ts);
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} · ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}

export function formatRelativeTime(ts: number): string {
  if (!ts) return 'Chưa dùng';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s trước`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} phút trước`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} giờ trước`;
  return `${Math.floor(diffSec / 86400)} ngày trước`;
}
