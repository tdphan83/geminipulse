import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Download, LogIn, RefreshCw, Search, X } from 'lucide-react';
import { api } from '../api';
import { formatCompactTokens, formatDateTime, formatLatency, formatMoney, formatNumber } from '../format';
import type { CurrencyCode, GoogleAccountItem, RequestLogItem } from '../types';

interface LogsTabProps {
  user: User | null;
  accounts: GoogleAccountItem[];
  currency: CurrencyCode;
  vndRate: number;
  refreshSignal: number;
  onSignIn: () => Promise<User | null>;
  onToast: (msg: string) => void;
}

export function LogsTab({
  user,
  accounts,
  currency,
  vndRate,
  refreshSignal,
  onSignIn,
  onToast,
}: LogsTabProps) {
  const [logs, setLogs] = useState<RequestLogItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [protocol, setProtocol] = useState('');
  const [status, setStatus] = useState('');
  const [accountId, setAccountId] = useState('');
  const [selectedLog, setSelectedLog] = useState<RequestLogItem | null>(null);

  const loadLogs = useCallback(async () => {
    if (!user) {
      setLogs([]);
      setTotal(0);
      return;
    }
    setLoading(true);
    try {
      const res = await api.getLogs({
        search: search || undefined,
        protocol: protocol || undefined,
        status: status || undefined,
        accountId: accountId || undefined,
        limit: 80,
      });
      setLogs(res.logs);
      setTotal(res.total);
    } finally {
      setLoading(false);
    }
  }, [user, search, protocol, status, accountId]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs, refreshSignal]);

  async function handleExport(format: 'csv' | 'json') {
    if (!user) {
      const signed = await onSignIn();
      if (!signed) return;
    }
    try {
      await api.downloadLogsExport(format);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Lỗi xuất báo cáo');
    }
  }

  return (
    <>
      <section className="card">
        <div className="card-body" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', flex: 1, minWidth: 240 }}>
            <div style={{ position: 'relative', flex: '1 1 180px', maxWidth: 230 }}>
              <Search size={14} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-muted)' }} />
              <input
                id="input-logs-search"
                className="input"
                style={{ paddingLeft: 32 }}
                placeholder="Tìm model, tài khoản, lỗi..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <select id="select-logs-account" className="select" style={{ width: 'auto', minWidth: 150 }} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Tất cả tài khoản</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>

            <select id="select-logs-protocol" className="select" style={{ width: 'auto' }} value={protocol} onChange={(e) => setProtocol(e.target.value)}>
              <option value="">Mọi giao thức</option>
              <option value="gemini">Gemini Native</option>
              <option value="openai">OpenAI-Compat</option>
            </select>

            <select id="select-logs-status" className="select" style={{ width: 'auto' }} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Mọi trạng thái</option>
              <option value="ok">Thành công (2xx)</option>
              <option value="failover">Có Failover 429</option>
              <option value="error">Lỗi (4xx/5xx)</option>
            </select>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button id="btn-logs-refresh" className="btn btn-sm" onClick={loadLogs} disabled={loading}>
              <RefreshCw size={13} /> Làm mới
            </button>
            <button id="btn-export-csv" className="btn btn-sm" onClick={() => handleExport('csv')}>
              <Download size={13} /> Xuất CSV
            </button>
            <button id="btn-export-json" className="btn btn-sm" onClick={() => handleExport('json')}>
              <Download size={13} /> JSON
            </button>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Lịch sử Request ({formatNumber(total)})</h2>
            <p className="card-sub">Bấm vào từng dòng để mở Inspector xem chi tiết Input/Cached/Output/Thinking tokens và chuỗi Failover</p>
          </div>
        </div>
        {!user ? (
          <div className="empty-state">
            <div>Đăng nhập với Google để xem nhật ký request và xuất báo cáo riêng của bạn.</div>
            <button className="btn btn-primary btn-sm" onClick={onSignIn}>
              <LogIn size={14} /> Đăng nhập với Google
            </button>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Thời gian</th>
                  <th>Model & Giao thức</th>
                  <th>Tài khoản / Key</th>
                  <th>Ứng dụng</th>
                  <th className="text-right">Tokens (In / Out)</th>
                  <th className="text-right">Chi phí</th>
                  <th className="text-right">Độ trễ</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--text-muted)' }}>
                      {loading ? 'Đang tải nhật ký...' : 'Không có bản ghi nào khớp điều kiện lọc.'}
                    </td>
                  </tr>
                ) : (
                  logs.map((log) => (
                    <tr key={log.id} className="clickable" onClick={() => setSelectedLog(log)}>
                      <td className="mono" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                        {formatDateTime(log.timestamp)}
                      </td>
                      <td>
                        <div className="mono" style={{ fontWeight: 600, fontSize: 12.5 }}>{log.model}</div>
                        <div style={{ display: 'flex', gap: 5, marginTop: 2 }}>
                          <span className={`badge ${log.protocol === 'openai' ? 'badge-accent' : 'badge-sky'}`}>
                            {log.protocol === 'openai' ? 'OpenAI' : 'Gemini'}
                          </span>
                          {log.is_streaming && <span className="badge badge-neutral">SSE</span>}
                          {log.is_simulated && <span className="badge badge-neutral">Mẫu</span>}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 500, fontSize: 12.5 }}>{log.account_name}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{log.api_key_label}</div>
                      </td>
                      <td style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{log.virtual_key_name}</td>
                      <td className="text-right mono" style={{ fontSize: 12 }}>
                        <div style={{ fontWeight: 600 }}>{formatCompactTokens(log.total_tokens)}</div>
                        <div style={{ color: 'var(--text-muted)' }}>
                          {formatCompactTokens(log.input_tokens)} / {formatCompactTokens(log.output_tokens)}
                          {log.thinking_tokens > 0 ? ` (+${formatCompactTokens(log.thinking_tokens)}T)` : ''}
                        </div>
                      </td>
                      <td className="text-right mono" style={{ fontWeight: 600, fontSize: 12.5, whiteSpace: 'nowrap' }}>
                        {formatMoney(log.cost_usd, currency, vndRate, true)}
                      </td>
                      <td className="text-right mono" style={{ fontSize: 12 }}>
                        <div>{formatLatency(log.latency_ms)}</div>
                        {log.tokens_per_sec > 0 && (
                          <div style={{ color: 'var(--text-muted)' }}>{log.tokens_per_sec} t/s</div>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
                          <span
                            className={`badge mono ${
                              log.status_code >= 200 && log.status_code < 300 ? 'badge-teal' : 'badge-danger'
                            }`}
                          >
                            {log.status_code}
                          </span>
                          {log.failover_attempts > 0 && (
                            <span className="badge badge-amber">+{log.failover_attempts} FO</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedLog && (
        <div className="drawer-backdrop" onClick={() => setSelectedLog(null)}>
          <aside className="drawer" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <strong style={{ fontSize: 15 }}>Chi tiết Request</strong>
                <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{selectedLog.id}</div>
              </div>
              <button className="btn btn-icon" onClick={() => setSelectedLog(null)} aria-label="Đóng">
                <X size={16} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <span className={`badge mono ${selectedLog.status_code < 300 ? 'badge-teal' : 'badge-danger'}`}>
                  HTTP {selectedLog.status_code}
                </span>
                <span className="badge badge-accent">{selectedLog.model}</span>
                <span className="badge badge-neutral">{selectedLog.protocol.toUpperCase()}</span>
                {selectedLog.is_streaming && <span className="badge badge-sky">Streaming SSE</span>}
              </div>

              <div className="card" style={{ boxShadow: 'none' }}>
                <div className="card-body" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Tài khoản thực thi</div>
                    <div style={{ fontWeight: 600 }}>{selectedLog.account_name}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{selectedLog.api_key_label}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Virtual Key</div>
                    <div style={{ fontWeight: 600 }}>{selectedLog.virtual_key_name}</div>
                    <div className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>{formatDateTime(selectedLog.timestamp)}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Độ trễ / Tốc độ</div>
                    <div className="mono" style={{ fontWeight: 600 }}>
                      {formatLatency(selectedLog.latency_ms)} · {selectedLog.tokens_per_sec} tok/s
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Chi phí thực / Quy đổi</div>
                    <div className="mono" style={{ fontWeight: 600 }}>
                      {formatMoney(selectedLog.cost_usd, 'USD', vndRate, true)} ({formatMoney(selectedLog.cost_usd, 'VND', vndRate, true)})
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>Phân tách Token chi tiết</div>
                <div className="card" style={{ boxShadow: 'none' }}>
                  <div className="table-wrap">
                    <table className="data-table">
                      <tbody>
                        <tr>
                          <td>Input Tokens (Tổng prompt)</td>
                          <td className="text-right mono">{formatNumber(selectedLog.input_tokens)}</td>
                        </tr>
                        <tr>
                          <td>Trong đó: Context Cached</td>
                          <td className="text-right mono" style={{ color: 'var(--sky)' }}>{formatNumber(selectedLog.cached_tokens)}</td>
                        </tr>
                        <tr>
                          <td>Output Tokens</td>
                          <td className="text-right mono" style={{ color: 'var(--teal)' }}>{formatNumber(selectedLog.output_tokens)}</td>
                        </tr>
                        <tr>
                          <td>Thinking / Reasoning Tokens</td>
                          <td className="text-right mono" style={{ color: 'var(--amber)' }}>{formatNumber(selectedLog.thinking_tokens)}</td>
                        </tr>
                        <tr style={{ background: 'var(--bg-subtle)', fontWeight: 700 }}>
                          <td>Tổng cộng</td>
                          <td className="text-right mono">{formatNumber(selectedLog.total_tokens)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              <div>
                <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6 }}>Endpoint</div>
                <code className="mono" style={{ display: 'block', padding: '8px 10px', background: 'var(--bg-subtle)', borderRadius: 6, fontSize: 12, wordBreak: 'break-all' }}>
                  {selectedLog.endpoint}
                </code>
              </div>

              {selectedLog.failover_chain && selectedLog.failover_chain.length > 0 && (
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8, color: 'var(--amber)' }}>
                    Chuỗi Auto-Failover ({selectedLog.failover_chain.length} lần chuyển key)
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {selectedLog.failover_chain.map((fo, i) => (
                      <div key={i} className="banner warning" style={{ padding: '9px 12px' }}>
                        <div>
                          <strong>#{i + 1} {fo.accountName} ({fo.keyLabel})</strong> — HTTP {fo.statusCode}
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>{fo.reason}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {selectedLog.error_message && (
                <div className="banner danger">
                  <div>
                    <strong>Thông báo lỗi:</strong>
                    <div className="mono" style={{ fontSize: 12, marginTop: 4 }}>{selectedLog.error_message}</div>
                  </div>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
