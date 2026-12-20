import { useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, Layers, RefreshCw, Sparkles, Zap } from 'lucide-react';
import { formatCompactTokens, formatLatency, formatMoney, formatNumber } from '../format';
import type { CurrencyCode, OverviewResponse } from '../types';

interface OverviewTabProps {
  data: OverviewResponse | null;
  loading: boolean;
  currency: CurrencyCode;
  vndRate: number;
  selectedAccountId: string;
  selectedModel: string;
  onSelectAccount: (id: string) => void;
  onSelectModel: (model: string) => void;
  onSimulateEvent: (forceFailover: boolean) => void;
  onClearSimulated: () => void;
}

export function OverviewTab({
  data,
  loading,
  currency,
  vndRate,
  selectedAccountId,
  selectedModel,
  onSelectAccount,
  onSelectModel,
  onSimulateEvent,
  onClearSimulated,
}: OverviewTabProps) {
  const [chartMetric, setChartMetric] = useState<'tokens' | 'cost'>('tokens');

  if (!data) {
    return (
      <div className="card">
        <div className="empty-state">
          <RefreshCw size={22} />
          <div>{loading ? 'Đang tải dữ liệu phân tích...' : 'Chưa có dữ liệu.'}</div>
        </div>
      </div>
    );
  }

  const { summary, timeseries, byModel, byAccount, byVirtualKey, alerts } = data;
  const cacheRatio =
    summary.inputTokens > 0
      ? Math.round((summary.cachedTokens / summary.inputTokens) * 1000) / 10
      : 0;

  const chartData = timeseries.map((pt) => ({
    ...pt,
    displayCost: currency === 'VND' ? Math.round(pt.costUsd * vndRate) : Number(pt.costUsd.toFixed(4)),
    nonCachedInput: Math.max(0, pt.inputTokens - pt.cachedTokens),
  }));

  const budgetBarClass =
    summary.budgetUsedPct >= 100 ? 'danger' : summary.budgetUsedPct >= 80 ? 'warn' : '';

  return (
    <>
      {/* Alerts & Simulated Banner */}
      {alerts.map((al, idx) => (
        <div key={idx} className={`banner ${al.severity}`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <AlertTriangle size={16} />
            <div>
              <strong>{al.title}</strong> — <span style={{ color: 'var(--text-secondary)' }}>{al.detail}</span>
            </div>
          </div>
        </div>
      ))}

      {summary.simulatedCount > 0 && (
        <div className="banner info">
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Sparkles size={15} />
            <span>
              Đang hiển thị kèm <strong>{formatNumber(summary.simulatedCount)}</strong> request mẫu để bạn xem trước biểu đồ và tính năng.
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              id="btn-overview-sim-normal"
              className="btn btn-sm"
              onClick={() => onSimulateEvent(false)}
            >
              <Zap size={13} /> Giả lập +1 Request
            </button>
            <button
              id="btn-overview-sim-failover"
              className="btn btn-sm"
              onClick={() => onSimulateEvent(true)}
            >
              Giả lập Failover 429
            </button>
            <button
              id="btn-overview-clear-sim"
              className="btn btn-sm btn-danger"
              onClick={onClearSimulated}
            >
              Xóa log mẫu
            </button>
          </div>
        </div>
      )}

      {/* Active cross-filters */}
      {(selectedAccountId || selectedModel) && (
        <div className="banner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--text-secondary)' }}>Đang lọc theo:</span>
            {selectedAccountId && (
              <span className="badge badge-accent">
                Tài khoản: {byAccount.find((a) => a.accountId === selectedAccountId)?.accountName || selectedAccountId}
              </span>
            )}
            {selectedModel && <span className="badge badge-teal">Model: {selectedModel}</span>}
          </div>
          <button
            id="btn-clear-overview-filters"
            className="btn btn-sm"
            onClick={() => {
              onSelectAccount('');
              onSelectModel('');
            }}
          >
            Bỏ lọc
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <section className="kpi-grid" aria-label="Chỉ số tổng quan">
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Tổng số Token</span>
            <span className="badge badge-sky mono">Cache {cacheRatio}%</span>
          </div>
          <div className="kpi-value">{formatCompactTokens(summary.totalTokens)}</div>
          <div className="kpi-meta mono">
            <span>In {formatCompactTokens(summary.inputTokens)}</span>
            <span>Out {formatCompactTokens(summary.outputTokens)}</span>
            <span>Think {formatCompactTokens(summary.thinkingTokens)}</span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Chi phí thực tế ({currency})</span>
            {summary.freeSavingsUsd > 0 && (
              <span className="badge badge-teal">
                Tiết kiệm {formatMoney(summary.freeSavingsUsd, currency, vndRate)}
              </span>
            )}
          </div>
          <div className="kpi-value">{formatMoney(summary.totalCostUsd, currency, vndRate)}</div>
          <div className="kpi-meta">
            <span>
              Giá trị tương đương: <strong className="mono">{formatMoney(summary.estimatedValueUsd, currency, vndRate)}</strong>
            </span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Tổng Request & Độ ổn định</span>
            <span className={`badge ${summary.successRate >= 98 ? 'badge-teal' : 'badge-amber'}`}>
              {summary.successRate}% OK
            </span>
          </div>
          <div className="kpi-value">{formatNumber(summary.totalRequests)}</div>
          <div className="kpi-meta">
            <span>Failover tự động: <strong className="mono">{summary.failoverCount}</strong></span>
            <span>Lỗi: <strong className="mono">{summary.errorRequests}</strong></span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Hiệu năng & Sức khỏe Pool</span>
            <span className="badge badge-neutral mono">
              {summary.healthyKeys}/{summary.totalKeys} Key tốt
            </span>
          </div>
          <div className="kpi-value">{formatLatency(summary.avgLatencyMs)}</div>
          <div className="kpi-meta">
            <span>Tốc độ TB: <strong className="mono">{summary.avgTokensPerSec} tok/s</strong></span>
            <span>{summary.activeAccounts} tài khoản</span>
          </div>
        </div>
      </section>

      {/* Monthly Budget Bar */}
      <section className="card">
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <strong style={{ fontSize: 13.5 }}>Ngân sách tổng tháng này</strong>
              <span style={{ marginLeft: 10, fontSize: 12.5, color: 'var(--text-muted)' }}>
                Tự động cộng dồn toàn bộ các tài khoản Paid Tier
              </span>
            </div>
            <div className="mono" style={{ fontSize: 13.5 }}>
              <strong>{formatMoney(summary.monthlySpendUsd, currency, vndRate)}</strong>
              <span style={{ color: 'var(--text-muted)' }}>
                {' / '}
                {formatMoney(summary.globalMonthlyBudgetUsd, currency, vndRate)} ({summary.budgetUsedPct}%)
              </span>
            </div>
          </div>
          <div className="progress-track">
            <div
              className={`progress-fill ${budgetBarClass}`}
              style={{ width: `${Math.min(100, summary.budgetUsedPct)}%` }}
            />
          </div>
        </div>
      </section>

      {/* Main Time-Series Chart */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              {chartMetric === 'tokens'
                ? 'Xu hướng tiêu thụ Token theo thời gian'
                : `Biến động chi phí theo thời gian (${currency})`}
            </h2>
            <p className="card-sub">
              {chartMetric === 'tokens'
                ? 'Tách bạch rõ Input thường, Context Cached, Output và Thinking Tokens (Gemini 2.5+)'
                : `Quy đổi trực tiếp theo tỷ giá 1 USD = ${formatNumber(vndRate)} ₫`}
            </p>
          </div>
          <div className="segmented" role="tablist" aria-label="Chế độ biểu đồ">
            <button
              id="btn-chart-mode-tokens"
              className={`segmented-btn ${chartMetric === 'tokens' ? 'active' : ''}`}
              onClick={() => setChartMetric('tokens')}
            >
              Token theo loại
            </button>
            <button
              id="btn-chart-mode-cost"
              className={`segmented-btn ${chartMetric === 'cost' ? 'active' : ''}`}
              onClick={() => setChartMetric('cost')}
            >
              Chi phí ({currency})
            </button>
          </div>
        </div>
        <div className="card-body">
          <div style={{ width: '100%', height: 300 }}>
            <ResponsiveContainer width="100%" height="100%">
              {chartMetric === 'tokens' ? (
                <AreaChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="gradInput" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#1D4ED8" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#1D4ED8" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="gradCached" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0284C7" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#0284C7" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="gradOutput" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0F766E" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#0F766E" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="gradThink" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#D97706" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#D97706" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-hairline)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11.5, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                  <YAxis
                    tickFormatter={(v) => formatCompactTokens(Number(v))}
                    tick={{ fontSize: 11.5, fill: 'var(--text-muted)' }}
                    axisLine={false}
                    tickLine={false}
                    width={56}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--border-strong)',
                      borderRadius: 8,
                      fontSize: 12.5,
                      boxShadow: 'var(--shadow-md)',
                    }}
                    formatter={(val, name) => [formatNumber(Number(val ?? 0)) + ' tok', String(name)]}
                  />
                  <Area type="monotone" dataKey="nonCachedInput" name="Input mới" stackId="1" stroke="#1D4ED8" strokeWidth={1.8} fill="url(#gradInput)" />
                  <Area type="monotone" dataKey="cachedTokens" name="Cached Input" stackId="1" stroke="#0284C7" strokeWidth={1.6} fill="url(#gradCached)" />
                  <Area type="monotone" dataKey="outputTokens" name="Output" stackId="1" stroke="#0F766E" strokeWidth={1.8} fill="url(#gradOutput)" />
                  <Area type="monotone" dataKey="thinkingTokens" name="Thinking" stackId="1" stroke="#D97706" strokeWidth={1.6} fill="url(#gradThink)" />
                </AreaChart>
              ) : (
                <BarChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-hairline)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11.5, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                  <YAxis
                    tickFormatter={(v) =>
                      currency === 'VND'
                        ? `${formatCompactTokens(Number(v))}₫`
                        : `$${Number(v).toFixed(2)}`
                    }
                    tick={{ fontSize: 11.5, fill: 'var(--text-muted)' }}
                    axisLine={false}
                    tickLine={false}
                    width={64}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--border-strong)',
                      borderRadius: 8,
                      fontSize: 12.5,
                      boxShadow: 'var(--shadow-md)',
                    }}
                    formatter={(val) => [
                      currency === 'VND'
                        ? `${formatNumber(Number(val ?? 0))} ₫`
                        : `$${Number(val ?? 0).toFixed(4)}`,
                      'Chi phí',
                    ]}
                  />
                  <Bar dataKey="displayCost" name="Chi phí" fill="#1D4ED8" radius={[4, 4, 0, 0]} maxBarSize={36} />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>

          {chartMetric === 'tokens' && (
            <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 12, fontSize: 12, color: 'var(--text-secondary)' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 9, height: 9, borderRadius: 2, background: '#1D4ED8' }} /> Input mới
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 9, height: 9, borderRadius: 2, background: '#0284C7' }} /> Cached Input
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 9, height: 9, borderRadius: 2, background: '#0F766E' }} /> Output
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 9, height: 9, borderRadius: 2, background: '#D97706' }} /> Thinking Tokens
              </span>
            </div>
          )}
        </div>
      </section>

      {/* Model & Account Breakdown */}
      <div className="grid-asymmetric">
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Phân bổ theo Model Gemini</h2>
              <p className="card-sub">Bấm vào dòng để lọc chéo toàn bộ biểu đồ theo model</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Model</th>
                  <th className="text-right">Request</th>
                  <th className="text-right">Tổng Token</th>
                  <th className="text-right">Tỷ trọng</th>
                  <th className="text-right">Chi phí</th>
                </tr>
              </thead>
              <tbody>
                {byModel.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 28 }}>
                      Chưa có dữ liệu model trong khoảng thời gian này.
                    </td>
                  </tr>
                ) : (
                  byModel.map((m) => (
                    <tr
                      key={m.model}
                      className="clickable"
                      onClick={() => onSelectModel(selectedModel === m.model ? '' : m.model)}
                      style={selectedModel === m.model ? { background: 'var(--accent-soft)' } : undefined}
                    >
                      <td>
                        <div className="mono" style={{ fontWeight: 600, fontSize: 12.5, whiteSpace: 'nowrap' }}>{m.model}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                          Latency TB {formatLatency(m.avgLatencyMs)}
                        </div>
                      </td>
                      <td className="text-right mono" style={{ whiteSpace: 'nowrap' }}>{formatNumber(m.requests)}</td>
                      <td className="text-right mono" style={{ whiteSpace: 'nowrap' }}>
                        <div>{formatCompactTokens(m.totalTokens)}</div>
                        {m.thinkingTokens > 0 && (
                          <div style={{ fontSize: 11, color: 'var(--amber)' }}>
                            Think {formatCompactTokens(m.thinkingTokens)}
                          </div>
                        )}
                      </td>
                      <td className="text-right" style={{ minWidth: 92 }}>
                        <div className="mono" style={{ fontSize: 12, marginBottom: 4 }}>{m.sharePct}%</div>
                        <div className="progress-track" style={{ height: 5 }}>
                          <div className="progress-fill" style={{ width: `${m.sharePct}%` }} />
                        </div>
                      </td>
                      <td className="text-right mono" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {formatMoney(m.costUsd, currency, vndRate)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Theo Tài khoản Google & Virtual Key</h2>
              <p className="card-sub">Bấm vào tài khoản để xem chi tiết tiêu thụ</p>
            </div>
          </div>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {byAccount.length === 0 ? (
              <div className="empty-state" style={{ padding: 20 }}>Chưa có lưu lượng tài khoản.</div>
            ) : (
              byAccount.map((acc) => {
                const pct =
                  acc.monthlyBudgetUsd > 0
                    ? Math.min(100, Math.round((acc.costUsd / acc.monthlyBudgetUsd) * 100))
                    : 0;
                const isSelected = selectedAccountId === acc.accountId;
                return (
                  <div
                    key={acc.accountId}
                    onClick={() => onSelectAccount(isSelected ? '' : acc.accountId)}
                    style={{
                      padding: '11px 13px',
                      borderRadius: 8,
                      border: `1px solid ${isSelected ? 'var(--accent)' : 'var(--border-hairline)'}`,
                      background: isSelected ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 7,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <strong style={{ fontSize: 13 }}>{acc.accountName}</strong>
                        <span className={`badge ${acc.tier === 'free' ? 'badge-sky' : 'badge-neutral'}`}>
                          {acc.tier === 'free' ? 'Free Tier' : 'Paid'}
                        </span>
                      </div>
                      <span className="mono" style={{ fontWeight: 600, fontSize: 13, whiteSpace: 'nowrap' }}>
                        {acc.tier === 'free'
                          ? formatMoney(0, currency, vndRate)
                          : formatMoney(acc.costUsd, currency, vndRate)}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, color: 'var(--text-secondary)', flexWrap: 'wrap' }}>
                      <span className="mono" style={{ whiteSpace: 'nowrap' }}>{formatCompactTokens(acc.totalTokens)} tokens · {formatNumber(acc.requests)} req</span>
                      {acc.tier === 'free' ? (
                        <span style={{ color: 'var(--teal)', whiteSpace: 'nowrap' }}>
                          Tiết kiệm {formatMoney(acc.estimatedValueUsd, currency, vndRate)}
                        </span>
                      ) : acc.monthlyBudgetUsd > 0 ? (
                        <span className="mono" style={{ whiteSpace: 'nowrap' }}>
                          {pct}% / {formatMoney(acc.monthlyBudgetUsd, currency, vndRate)}
                        </span>
                      ) : null}
                    </div>
                    {acc.tier === 'paid' && acc.monthlyBudgetUsd > 0 && (
                      <div className="progress-track" style={{ height: 5 }}>
                        <div
                          className={`progress-fill ${pct >= 90 ? 'danger' : pct >= 75 ? 'warn' : ''}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {byVirtualKey.length > 0 && (
              <div style={{ marginTop: 6, paddingTop: 12, borderTop: '1px solid var(--border-hairline)' }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Layers size={13} /> Lưu lượng theo ứng dụng (Virtual Key)
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {byVirtualKey.map((vk) => (
                    <div
                      key={vk.virtualKeyId}
                      style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, padding: '4px 0' }}
                    >
                      <span>{vk.virtualKeyName}</span>
                      <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                        {formatCompactTokens(vk.totalTokens)} tok · {formatMoney(vk.costUsd, currency, vndRate)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
