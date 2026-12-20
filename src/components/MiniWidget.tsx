import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Activity, ExternalLink, LogIn, Moon, RefreshCw, Sun } from 'lucide-react';
import { api } from '../api';
import { formatCompactTokens, formatMoney, formatNumber } from '../format';
import type { CurrencyCode, OverviewResponse } from '../types';

interface MiniWidgetProps {
  user: User | null;
  theme: 'light' | 'dark';
  onSignIn: () => Promise<User | null>;
  onToggleTheme: () => void;
}

export function MiniWidget({ user, theme, onSignIn, onToggleTheme }: MiniWidgetProps) {
  const [currency, setCurrency] = useState<CurrencyCode>('VND');
  const [vndRate, setVndRate] = useState(25450);
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string>('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      if (!user) {
        const preview = await api.getPublicPreview();
        setData(preview.overview);
        setVndRate(Math.max(1000, Number(preview.settings.vnd_exchange_rate) || 25450));
      } else {
        const [ov, setRes] = await Promise.all([
          api.getOverview({ range: '24h' }),
          api.getSettings(),
        ]);
        setData(ov);
        setVndRate(Math.max(1000, Number(setRes.settings.vnd_exchange_rate) || 25450));
      }
      const d = new Date();
      setLastUpdated(
        `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
      );
    } finally {
      setRefreshing(false);
    }
  }, [user]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, [load]);

  const s = data?.summary;
  const budgetPct = s?.budgetUsedPct ?? 0;

  return (
    <div style={{ maxWidth: 420, margin: '0 auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div className="brand-mark" style={{ width: 26, height: 26, borderRadius: 6 }}>
            <Activity size={14} />
          </div>
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 700, lineHeight: 1.2 }}>GeminiPulse Widget</div>
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {user ? `Live · ${lastUpdated || '...'}` : 'Xem trước'}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          <div className="segmented">
            <button
              id="widget-curr-vnd"
              className={`segmented-btn ${currency === 'VND' ? 'active' : ''}`}
              style={{ padding: '3px 7px', fontSize: 11.5 }}
              onClick={() => setCurrency('VND')}
            >
              VND
            </button>
            <button
              id="widget-curr-usd"
              className={`segmented-btn ${currency === 'USD' ? 'active' : ''}`}
              style={{ padding: '3px 7px', fontSize: 11.5 }}
              onClick={() => setCurrency('USD')}
            >
              USD
            </button>
          </div>
          <button className="btn btn-icon" style={{ width: 28, height: 28 }} onClick={load} disabled={refreshing} title="Làm mới">
            <RefreshCw size={13} />
          </button>
          <button className="btn btn-icon" style={{ width: 28, height: 28 }} onClick={onToggleTheme} title="Đổi giao diện">
            {theme === 'light' ? <Moon size={13} /> : <Sun size={13} />}
          </button>
        </div>
      </div>

      {!user && (
        <button className="btn btn-primary btn-sm" style={{ width: '100%' }} onClick={onSignIn}>
          <LogIn size={13} /> Đăng nhập với Google để xem số liệu của bạn
        </button>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div className="card" style={{ padding: '12px 14px' }}>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Token (24 giờ)</div>
          <div className="mono" style={{ fontSize: 21, fontWeight: 700, marginTop: 2 }}>
            {s ? formatCompactTokens(s.totalTokens) : '—'}
          </div>
          <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
            {s ? `${formatNumber(s.totalRequests)} req · ${s.successRate}% OK` : '...'}
          </div>
        </div>

        <div className="card" style={{ padding: '12px 14px' }}>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Chi phí (24 giờ)</div>
          <div className="mono" style={{ fontSize: 21, fontWeight: 700, marginTop: 2 }}>
            {s ? formatMoney(s.totalCostUsd, currency, vndRate) : '—'}
          </div>
          <div style={{ fontSize: 11, color: 'var(--teal)', marginTop: 3 }}>
            {s ? `Tiết kiệm ${formatMoney(s.freeSavingsUsd, currency, vndRate)}` : '...'}
          </div>
        </div>
      </div>

      <div className="card" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
          <span style={{ fontWeight: 600 }}>Ngân sách tháng</span>
          <span className="mono">
            {s
              ? `${formatMoney(s.monthlySpendUsd, currency, vndRate)} / ${formatMoney(s.globalMonthlyBudgetUsd, currency, vndRate)} (${budgetPct}%)`
              : '—'}
          </span>
        </div>
        <div className="progress-track">
          <div
            className={`progress-fill ${budgetPct >= 100 ? 'danger' : budgetPct >= 80 ? 'warn' : ''}`}
            style={{ width: `${Math.min(100, budgetPct)}%` }}
          />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-secondary)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span className={`status-dot ${(s?.healthyKeys ?? 0) === 0 ? 'err' : ''}`} />
            Key Pool: <strong className="mono">{s ? `${s.healthyKeys}/${s.totalKeys}` : '—'}</strong> khỏe mạnh
          </span>
          <span className="mono">Failover: {s?.failoverCount ?? 0}</span>
        </div>
      </div>

      <div className="card" style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
          Tài khoản Google (24h)
        </div>
        {(data?.byAccount ?? []).length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '6px 0' }}>Chưa có lưu lượng 24h gần nhất.</div>
        ) : (
          (data?.byAccount ?? []).map((acc) => (
            <div key={acc.accountId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
              <div style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                <span style={{ fontWeight: 600 }}>{acc.accountName}</span>
                <span className="mono" style={{ marginLeft: 6, fontSize: 11, color: 'var(--text-muted)' }}>
                  {formatCompactTokens(acc.totalTokens)}
                </span>
              </div>
              <span className="mono" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                {acc.tier === 'free' ? formatMoney(0, currency, vndRate) : formatMoney(acc.costUsd, currency, vndRate)}
              </span>
            </div>
          ))
        )}
      </div>

      <a
        href="/"
        target="_blank"
        rel="noreferrer"
        className="btn btn-sm"
        style={{ width: '100%', textDecoration: 'none' }}
      >
        <ExternalLink size={13} /> Mở Dashboard đầy đủ
      </a>
    </div>
  );
}
