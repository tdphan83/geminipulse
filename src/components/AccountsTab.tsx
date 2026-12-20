import { useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Plus,
  Power,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { formatCompactTokens, formatMoney, formatNumber, formatRelativeTime } from '../format';
import type { User } from 'firebase/auth';
import type { ApiKeyItem, CurrencyCode, GoogleAccountItem } from '../types';

interface AccountsTabProps {
  accounts: GoogleAccountItem[];
  currency: CurrencyCode;
  vndRate: number;
  onEnsureAuth: () => Promise<User | null>;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function AccountsTab({ accounts, currency, vndRate, onEnsureAuth, onRefresh, onToast }: AccountsTabProps) {
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [addKeyForAccount, setAddKeyForAccount] = useState<GoogleAccountItem | null>(null);
  const [testingKeyId, setTestingKeyId] = useState<string | null>(null);

  // Add account form
  const [accName, setAccName] = useState('');
  const [accEmail, setAccEmail] = useState('');
  const [accTier, setAccTier] = useState<'paid' | 'free'>('paid');
  const [accBudget, setAccBudget] = useState('50');
  const [accDailyLimit, setAccDailyLimit] = useState('5000000');
  const [accNotes, setAccNotes] = useState('');
  const [accInitKey, setAccInitKey] = useState('');
  const [accInitKeyLabel, setAccInitKeyLabel] = useState('Primary Key');

  // Add key form
  const [keyLabel, setKeyLabel] = useState('');
  const [keyRaw, setKeyRaw] = useState('');
  const [keyPriority, setKeyPriority] = useState('1');
  const [keyRpm, setKeyRpm] = useState('60');
  const [keyTpm, setKeyTpm] = useState('1000000');
  const [keyRpd, setKeyRpd] = useState('1500');

  async function handleCreateAccount(e: React.FormEvent) {
    e.preventDefault();
    const u = await onEnsureAuth();
    if (!u) return;
    try {
      await api.createAccount({
        name: accName,
        email: accEmail,
        tier: accTier,
        monthly_budget_usd: Number(accBudget) || 0,
        daily_token_limit: Number(accDailyLimit) || 0,
        notes: accNotes,
        api_key: accInitKey.trim() || undefined,
        key_label: accInitKeyLabel.trim() || 'Primary Key',
      });
      setShowAddAccount(false);
      setAccName('');
      setAccEmail('');
      setAccNotes('');
      setAccInitKey('');
      onToast('Đã thêm tài khoản Google và mã hóa API Key an toàn.');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Lỗi thêm tài khoản');
    }
  }

  async function handleAddKey(e: React.FormEvent) {
    e.preventDefault();
    if (!addKeyForAccount) return;
    const u = await onEnsureAuth();
    if (!u) return;
    try {
      await api.addApiKey(addKeyForAccount.id, {
        label: keyLabel || 'API Key',
        api_key: keyRaw,
        priority: Number(keyPriority) || 1,
        rpm_limit: Number(keyRpm) || 60,
        tpm_limit: Number(keyTpm) || 1_000_000,
        rpd_limit: Number(keyRpd) || 1500,
      });
      setAddKeyForAccount(null);
      setKeyLabel('');
      setKeyRaw('');
      onToast('Đã mã hóa và lưu API Key mới vào Pool.');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Lỗi thêm API Key');
    }
  }

  async function handleTestKey(key: ApiKeyItem) {
    setTestingKeyId(key.id);
    try {
      const res = await api.testApiKey(key.id);
      onToast(res.ok ? `✓ ${key.label}: ${res.message}` : `✕ ${key.label}: ${res.message}`);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Lỗi kiểm tra API key');
    } finally {
      setTestingKeyId(null);
    }
  }

  async function handleResetHealth(key: ApiKeyItem) {
    await api.updateApiKey(key.id, { reset_health: true, is_active: true });
    onToast(`Đã khôi phục trạng thái khỏe mạnh cho "${key.label}".`);
    await onRefresh();
  }

  async function handleToggleKey(key: ApiKeyItem) {
    await api.updateApiKey(key.id, { is_active: !key.is_active });
    onToast(`${key.is_active ? 'Đã tạm tắt' : 'Đã bật lại'} key "${key.label}".`);
    await onRefresh();
  }

  async function handleDeleteKey(key: ApiKeyItem) {
    if (!window.confirm(`Xóa API Key "${key.label}" (${key.key_masked})?`)) return;
    await api.deleteApiKey(key.id);
    onToast(`Đã xóa API Key "${key.label}".`);
    await onRefresh();
  }

  async function handleDeleteAccount(acc: GoogleAccountItem) {
    if (!window.confirm(`Xóa tài khoản "${acc.name}" cùng toàn bộ API Key bên trong?`)) return;
    await api.deleteAccount(acc.id);
    onToast(`Đã xóa tài khoản "${acc.name}".`);
    await onRefresh();
  }

  async function handleToggleAccount(acc: GoogleAccountItem) {
    await api.updateAccount(acc.id, { is_active: !acc.is_active });
    onToast(`${acc.is_active ? 'Đã tạm ngưng' : 'Đã kích hoạt'} tài khoản "${acc.name}".`);
    await onRefresh();
  }

  function renderStatusBadge(k: ApiKeyItem) {
    if (!k.is_active || k.status === 'disabled') {
      return <span className="badge badge-neutral">Đang tắt</span>;
    }
    if (k.status === 'cooldown') {
      const remainSec = Math.max(0, Math.ceil((k.cooldown_until - Date.now()) / 1000));
      return <span className="badge badge-amber">Cooldown {remainSec}s</span>;
    }
    if (k.status === 'error') {
      return <span className="badge badge-danger">Lỗi xác thực</span>;
    }
    return <span className="badge badge-teal">Khỏe mạnh</span>;
  }

  return (
    <>
      <div className="banner">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <ShieldCheck size={17} style={{ color: 'var(--teal)' }} />
          <span>
            Mọi Google API Key đều được mã hóa an toàn trên máy chủ và không bao giờ hiển thị lại dưới dạng văn bản rõ.
          </span>
        </div>
        <button id="btn-open-add-account" className="btn btn-primary" onClick={() => setShowAddAccount(true)}>
          <Plus size={15} /> Thêm tài khoản Google
        </button>
      </div>

      {accounts.length === 0 ? (
        <div className="card">
          <div className="empty-state">
            <KeyRound size={28} />
            <strong>Chưa có tài khoản Google nào</strong>
            <span style={{ maxWidth: 420 }}>
              Thêm một hoặc nhiều tài khoản Google AI Studio (Free Tier hoặc Paid Billing) để bắt đầu gom Pool và theo dõi token real-time.
            </span>
            <button className="btn btn-primary" onClick={() => setShowAddAccount(true)}>
              <Plus size={15} /> Tạo tài khoản đầu tiên
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {accounts.map((acc) => {
            const budgetPct =
              acc.monthly_budget_usd > 0
                ? Math.min(100, Math.round((acc.monthly_spend_usd / acc.monthly_budget_usd) * 100))
                : 0;
            const dailyPct =
              acc.daily_token_limit > 0
                ? Math.min(100, Math.round((acc.daily_tokens / acc.daily_token_limit) * 100))
                : 0;

            return (
              <section key={acc.id} className="card" style={!acc.is_active ? { opacity: 0.68 } : undefined}>
                <div className="card-header">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <h2 className="card-title">{acc.name}</h2>
                      <span className={`badge ${acc.tier === 'free' ? 'badge-sky' : 'badge-accent'}`}>
                        {acc.tier === 'free' ? 'Free Tier' : 'Paid Tier'}
                      </span>
                      {!acc.is_active && <span className="badge badge-neutral">Tạm ngưng</span>}
                    </div>
                    <p className="card-sub">
                      {acc.email || 'Chưa gắn email'} {acc.notes ? ` · ${acc.notes}` : ''}
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      id={`btn-add-key-${acc.id}`}
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        setAddKeyForAccount(acc);
                        setKeyRpm(acc.tier === 'free' ? '15' : '1000');
                        setKeyTpm(acc.tier === 'free' ? '1000000' : '4000000');
                        setKeyRpd(acc.tier === 'free' ? '1500' : '50000');
                      }}
                    >
                      <Plus size={13} /> Thêm API Key
                    </button>
                    <button className="btn btn-sm" onClick={() => handleToggleAccount(acc)}>
                      <Power size={13} /> {acc.is_active ? 'Tạm ngưng' : 'Kích hoạt'}
                    </button>
                    <button className="btn btn-sm btn-danger" onClick={() => handleDeleteAccount(acc)}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                {/* Account Usage Summary Strip */}
                <div
                  style={{
                    padding: '13px 20px',
                    background: 'var(--bg-subtle)',
                    borderBottom: '1px solid var(--border-hairline)',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                    gap: 16,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 3 }}>
                      Chi phí tháng này
                    </div>
                    <div className="mono" style={{ fontSize: 14, fontWeight: 600 }}>
                      {acc.tier === 'free' ? (
                        <span style={{ color: 'var(--teal)' }}>
                          {formatMoney(0, currency, vndRate)} (Tiết kiệm {formatMoney(acc.monthly_value_usd, currency, vndRate)})
                        </span>
                      ) : (
                        <>
                          {formatMoney(acc.monthly_spend_usd, currency, vndRate)}
                          {acc.monthly_budget_usd > 0 && (
                            <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
                              {' / '}
                              {formatMoney(acc.monthly_budget_usd, currency, vndRate)}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                    {acc.tier === 'paid' && acc.monthly_budget_usd > 0 && (
                      <div className="progress-track" style={{ height: 5, marginTop: 6 }}>
                        <div
                          className={`progress-fill ${budgetPct >= 90 ? 'danger' : budgetPct >= 75 ? 'warn' : ''}`}
                          style={{ width: `${budgetPct}%` }}
                        />
                      </div>
                    )}
                  </div>

                  <div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 3 }}>
                      Token hôm nay / Hạn mức ngày
                    </div>
                    <div className="mono" style={{ fontSize: 14, fontWeight: 600 }}>
                      {formatCompactTokens(acc.daily_tokens)}
                      {acc.daily_token_limit > 0 && (
                        <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
                          {' / '}
                          {formatCompactTokens(acc.daily_token_limit)} ({dailyPct}%)
                        </span>
                      )}
                    </div>
                    {acc.daily_token_limit > 0 && (
                      <div className="progress-track" style={{ height: 5, marginTop: 6 }}>
                        <div className="progress-fill teal" style={{ width: `${dailyPct}%` }} />
                      </div>
                    )}
                  </div>

                  <div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 3 }}>
                      Tổng tích lũy tháng
                    </div>
                    <div className="mono" style={{ fontSize: 14, fontWeight: 600 }}>
                      {formatCompactTokens(acc.monthly_tokens)} tokens · {formatNumber(acc.daily_requests)} req hôm nay
                    </div>
                  </div>
                </div>

                {/* API Keys Table */}
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Nhãn API Key</th>
                        <th>Khóa đã mã hóa</th>
                        <th>Trạng thái</th>
                        <th className="text-right">Ưu tiên</th>
                        <th className="text-right">Hạn mức RPM / TPM</th>
                        <th className="text-right">Đã gọi / Token</th>
                        <th className="text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {acc.keys.length === 0 ? (
                        <tr>
                          <td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 22 }}>
                            Chưa có API Key nào trong tài khoản này. Bấm &ldquo;Thêm API Key&rdquo; để bắt đầu.
                          </td>
                        </tr>
                      ) : (
                        acc.keys.map((k) => (
                          <tr key={k.id}>
                            <td>
                              <div style={{ fontWeight: 600 }}>{k.label}</div>
                              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                                Dùng gần nhất: {formatRelativeTime(k.last_used_at)}
                              </div>
                            </td>
                            <td className="mono" style={{ fontSize: 12.5 }}>{k.key_masked}</td>
                            <td>
                              {renderStatusBadge(k)}
                              {k.last_error && (
                                <div style={{ fontSize: 11, color: 'var(--danger)', maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 3 }} title={k.last_error}>
                                  {k.last_error}
                                </div>
                              )}
                            </td>
                            <td className="text-right mono">P{k.priority}</td>
                            <td className="text-right mono" style={{ fontSize: 12 }}>
                              {formatNumber(k.rpm_limit)} / {formatCompactTokens(k.tpm_limit)}
                            </td>
                            <td className="text-right mono" style={{ fontSize: 12.5 }}>
                              <div>{formatNumber(k.total_requests)} req</div>
                              <div style={{ color: 'var(--text-muted)' }}>{formatCompactTokens(k.total_tokens)} tok</div>
                            </td>
                            <td className="text-right">
                              <div style={{ display: 'inline-flex', gap: 6 }}>
                                <button
                                  id={`btn-test-key-${k.id}`}
                                  className="btn btn-sm"
                                  disabled={testingKeyId === k.id}
                                  onClick={() => handleTestKey(k)}
                                  title="Kiểm tra kết nối trực tiếp tới Google Gemini API"
                                >
                                  <CheckCircle2 size={13} /> {testingKeyId === k.id ? 'Đang test...' : 'Test'}
                                </button>
                                {(k.status === 'cooldown' || k.status === 'error') && (
                                  <button className="btn btn-sm" onClick={() => handleResetHealth(k)} title="Khôi phục ngay">
                                    <RefreshCw size={13} />
                                  </button>
                                )}
                                <button className="btn btn-sm" onClick={() => handleToggleKey(k)} title="Bật / Tắt">
                                  <Power size={13} />
                                </button>
                                <button className="btn btn-sm btn-danger" onClick={() => handleDeleteKey(k)} title="Xóa Key">
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Modal: Add Google Account */}
      {showAddAccount && (
        <div className="backdrop" onClick={() => setShowAddAccount(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong style={{ fontSize: 15 }}>Thêm tài khoản Google mới</strong>
              <button className="btn btn-icon" onClick={() => setShowAddAccount(false)} aria-label="Đóng">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleCreateAccount}>
              <div className="modal-body form-grid">
                <div className="field">
                  <label htmlFor="acc-name">Tên gợi nhớ *</label>
                  <input id="acc-name" className="input" required placeholder="VD: Google Cá nhân Chính" value={accName} onChange={(e) => setAccName(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="acc-email">Email Google</label>
                  <input id="acc-email" className="input" type="email" placeholder="tenban@gmail.com" value={accEmail} onChange={(e) => setAccEmail(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="acc-tier">Loại gói tài khoản</label>
                  <select id="acc-tier" className="select" value={accTier} onChange={(e) => setAccTier(e.target.value as 'paid' | 'free')}>
                    <option value="paid">Paid Tier (Có gắn Billing)</option>
                    <option value="free">Free Tier (Miễn phí AI Studio)</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="acc-budget">Ngân sách tháng (USD)</label>
                  <input id="acc-budget" className="input mono" type="number" step="1" min="0" value={accBudget} onChange={(e) => setAccBudget(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="acc-daily">Hạn mức token / ngày (0 = không giới hạn)</label>
                  <input id="acc-daily" className="input mono" type="number" step="100000" min="0" value={accDailyLimit} onChange={(e) => setAccDailyLimit(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="acc-notes">Ghi chú</label>
                  <input id="acc-notes" className="input" placeholder="Mục đích sử dụng..." value={accNotes} onChange={(e) => setAccNotes(e.target.value)} />
                </div>
                <div className="field full" style={{ paddingTop: 8, borderTop: '1px solid var(--border-hairline)' }}>
                  <label htmlFor="acc-init-key">Google AI Studio API Key đầu tiên (Tùy chọn, được mã hóa an toàn)</label>
                  <input id="acc-init-key" className="input mono" type="password" placeholder="AIzaSy..." value={accInitKey} onChange={(e) => setAccInitKey(e.target.value)} />
                </div>
                {accInitKey && (
                  <div className="field full">
                    <label htmlFor="acc-init-label">Nhãn API Key</label>
                    <input id="acc-init-label" className="input" value={accInitKeyLabel} onChange={(e) => setAccInitKeyLabel(e.target.value)} />
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={() => setShowAddAccount(false)}>Hủy</button>
                <button id="btn-submit-account" type="submit" className="btn btn-primary">Lưu tài khoản</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add API Key */}
      {addKeyForAccount && (
        <div className="backdrop" onClick={() => setAddKeyForAccount(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong style={{ fontSize: 15 }}>Thêm API Key cho {addKeyForAccount.name}</strong>
              <button className="btn btn-icon" onClick={() => setAddKeyForAccount(null)} aria-label="Đóng">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleAddKey}>
              <div className="modal-body form-grid">
                <div className="field full">
                  <label htmlFor="key-label">Nhãn Key *</label>
                  <input id="key-label" className="input" required placeholder="VD: Key-Project-Main" value={keyLabel} onChange={(e) => setKeyLabel(e.target.value)} />
                </div>
                <div className="field full">
                  <label htmlFor="key-raw">Google Gemini API Key *</label>
                  <input id="key-raw" className="input mono" type="password" required placeholder="AIzaSy..." value={keyRaw} onChange={(e) => setKeyRaw(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="key-priority">Độ ưu tiên (1 = cao nhất)</label>
                  <input id="key-priority" className="input mono" type="number" min="1" max="99" value={keyPriority} onChange={(e) => setKeyPriority(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="key-rpm">Giới hạn RPM (Req/phút)</label>
                  <input id="key-rpm" className="input mono" type="number" min="1" value={keyRpm} onChange={(e) => setKeyRpm(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="key-tpm">Giới hạn TPM (Token/phút)</label>
                  <input id="key-tpm" className="input mono" type="number" min="1000" value={keyTpm} onChange={(e) => setKeyTpm(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="key-rpd">Giới hạn RPD (Req/ngày)</label>
                  <input id="key-rpd" className="input mono" type="number" min="1" value={keyRpd} onChange={(e) => setKeyRpd(e.target.value)} />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={() => setAddKeyForAccount(null)}>Hủy</button>
                <button id="btn-submit-key" type="submit" className="btn btn-primary">Mã hóa & Thêm Key</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
