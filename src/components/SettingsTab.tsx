import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Database, Plus, Save, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { AppSettings, ModelPricingItem } from '../types';

interface SettingsTabProps {
  settings: AppSettings;
  pricing: ModelPricingItem[];
  onEnsureAuth: () => Promise<User | null>;
  onRefreshAll: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function SettingsTab({ settings, pricing, onEnsureAuth, onRefreshAll, onToast }: SettingsTabProps) {
  const [form, setForm] = useState<AppSettings>(settings);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const [editingRule, setEditingRule] = useState<ModelPricingItem>({
    model_pattern: '',
    display_name: '',
    context_threshold: 200000,
    input_price_low: 0.3,
    input_price_high: 0.3,
    output_price_low: 2.5,
    output_price_high: 2.5,
    cached_price_low: 0.03,
    cached_price_high: 0.03,
    thinking_price_multiplier: 1.0,
  });

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    const u = await onEnsureAuth();
    if (!u) return;
    setSavingSettings(true);
    try {
      await api.updateSettings(form);
      onToast('Đã lưu cài đặt tỷ giá, ngân sách và cấu hình Proxy.');
      await onRefreshAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Lỗi lưu cài đặt');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleSavePricingRule(e: React.FormEvent) {
    e.preventDefault();
    const u = await onEnsureAuth();
    if (!u) return;
    try {
      await api.upsertPricing(editingRule);
      onToast(`Đã cập nhật bảng giá cho "${editingRule.model_pattern}".`);
      setEditingRule({
        model_pattern: '',
        display_name: '',
        context_threshold: 200000,
        input_price_low: 0.3,
        input_price_high: 0.3,
        output_price_low: 2.5,
        output_price_high: 2.5,
        cached_price_low: 0.03,
        cached_price_high: 0.03,
        thinking_price_multiplier: 1.0,
      });
      await onRefreshAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Lỗi lưu bảng giá');
    }
  }

  async function handleDeletePricing(pattern: string) {
    const u = await onEnsureAuth();
    if (!u) return;
    if (!window.confirm(`Xóa quy tắc giá cho "${pattern}"?`)) return;
    await api.deletePricing(pattern);
    onToast(`Đã xóa quy tắc giá "${pattern}".`);
    await onRefreshAll();
  }

  async function handleClearDemo(fullReset: boolean) {
    const u = await onEnsureAuth();
    if (!u) return;
    const msg = fullReset
      ? 'Xóa toàn bộ log mẫu VÀ các tài khoản mẫu?'
      : 'Xóa các request log mẫu (giữ nguyên tài khoản & key)?';
    if (!window.confirm(msg)) return;
    await api.clearSimulated(fullReset);
    onToast(fullReset ? 'Đã dọn sạch toàn bộ dữ liệu mẫu.' : 'Đã xóa tất cả log mô phỏng.');
    await onRefreshAll();
  }

  async function handleReseedDemo() {
    const u = await onEnsureAuth();
    if (!u) return;
    const res = await api.seedDemo();
    onToast(`Đã nạp ${res.logs} request mẫu và ${res.accounts} tài khoản demo.`);
    await onRefreshAll();
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* General Settings */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Cài đặt Tỷ giá, Ngân sách & Bảo mật Proxy</h2>
            <p className="card-sub">Các thay đổi áp dụng ngay lập tức cho toàn bộ biểu đồ và bộ điều phối Key Pool</p>
          </div>
        </div>
        <form onSubmit={handleSaveSettings}>
          <div className="card-body form-grid">
            <div className="field">
              <label htmlFor="set-vnd-rate">Tỷ giá quy đổi (1 USD = ? VND)</label>
              <input
                id="set-vnd-rate"
                className="input mono"
                type="number"
                step="50"
                min="1000"
                value={form.vnd_exchange_rate}
                onChange={(e) => setForm({ ...form, vnd_exchange_rate: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="set-currency">Đơn vị tiền tệ mặc định</label>
              <select
                id="set-currency"
                className="select"
                value={form.default_currency}
                onChange={(e) => setForm({ ...form, default_currency: e.target.value })}
              >
                <option value="VND">VND (₫)</option>
                <option value="USD">USD ($)</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="set-budget">Ngân sách tổng hàng tháng (USD)</label>
              <input
                id="set-budget"
                className="input mono"
                type="number"
                step="1"
                min="0"
                value={form.global_monthly_budget_usd}
                onChange={(e) => setForm({ ...form, global_monthly_budget_usd: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="set-alert-pct">Ngưỡng cảnh báo ngân sách (%)</label>
              <input
                id="set-alert-pct"
                className="input mono"
                type="number"
                min="10"
                max="100"
                value={form.alert_threshold_pct}
                onChange={(e) => setForm({ ...form, alert_threshold_pct: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="set-cooldown">Thời gian Cooldown khi dính 429 (giây)</label>
              <input
                id="set-cooldown"
                className="input mono"
                type="number"
                min="10"
                max="3600"
                value={form.cooldown_seconds}
                onChange={(e) => setForm({ ...form, cooldown_seconds: e.target.value })}
              />
            </div>
            <div className="field" style={{ justifyContent: 'center' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginTop: 18 }}>
                <input
                  id="set-req-vkey"
                  type="checkbox"
                  checked={form.require_virtual_key === 'true'}
                  onChange={(e) => setForm({ ...form, require_virtual_key: e.target.checked ? 'true' : 'false' })}
                />
                <span>Bắt buộc mọi request tới Proxy phải có Virtual Key hợp lệ</span>
              </label>
            </div>
          </div>
          <div className="modal-footer">
            <button id="btn-save-settings" type="submit" className="btn btn-primary" disabled={savingSettings}>
              <Save size={14} /> {savingSettings ? 'Đang lưu...' : 'Lưu cài đặt'}
            </button>
          </div>
        </form>
      </section>

      {/* Model Pricing Table */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Bảng giá Model Gemini (USD / 1 triệu token)</h2>
            <p className="card-sub">Bấm vào một dòng để chỉnh sửa nhanh, hoặc thêm model mới khi Google phát hành</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Model Pattern</th>
                <th className="text-right">Input (≤ ngưỡng)</th>
                <th className="text-right">Input (&gt; ngưỡng)</th>
                <th className="text-right">Output (≤ / &gt;)</th>
                <th className="text-right">Cached</th>
                <th className="text-right">Xóa</th>
              </tr>
            </thead>
            <tbody>
              {pricing.map((r) => (
                <tr key={r.model_pattern} className="clickable" onClick={() => setEditingRule(r)}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{r.display_name}</div>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      {r.model_pattern} · Ngưỡng {(r.context_threshold / 1000).toFixed(0)}k
                    </div>
                  </td>
                  <td className="text-right mono">${r.input_price_low}</td>
                  <td className="text-right mono">${r.input_price_high}</td>
                  <td className="text-right mono">${r.output_price_low} / ${r.output_price_high}</td>
                  <td className="text-right mono">${r.cached_price_low}</td>
                  <td className="text-right" onClick={(e) => e.stopPropagation()}>
                    <button className="btn btn-sm btn-danger" onClick={() => handleDeletePricing(r.model_pattern)}>
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <form onSubmit={handleSavePricingRule} style={{ borderTop: '1px solid var(--border-hairline)', padding: 18 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>
            Thêm mới / Cập nhật giá Model
          </div>
          <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
            <div className="field">
              <label>Model Pattern *</label>
              <input className="input mono" required placeholder="gemini-2.5-pro" value={editingRule.model_pattern} onChange={(e) => setEditingRule({ ...editingRule, model_pattern: e.target.value })} />
            </div>
            <div className="field">
              <label>Tên hiển thị *</label>
              <input className="input" required placeholder="Gemini 2.5 Pro" value={editingRule.display_name} onChange={(e) => setEditingRule({ ...editingRule, display_name: e.target.value })} />
            </div>
            <div className="field">
              <label>Input ≤ ngưỡng ($/1M)</label>
              <input className="input mono" type="number" step="0.001" min="0" value={editingRule.input_price_low} onChange={(e) => setEditingRule({ ...editingRule, input_price_low: Number(e.target.value) })} />
            </div>
            <div className="field">
              <label>Input &gt; ngưỡng ($/1M)</label>
              <input className="input mono" type="number" step="0.001" min="0" value={editingRule.input_price_high} onChange={(e) => setEditingRule({ ...editingRule, input_price_high: Number(e.target.value) })} />
            </div>
            <div className="field">
              <label>Output ≤ ngưỡng ($/1M)</label>
              <input className="input mono" type="number" step="0.001" min="0" value={editingRule.output_price_low} onChange={(e) => setEditingRule({ ...editingRule, output_price_low: Number(e.target.value) })} />
            </div>
            <div className="field">
              <label>Output &gt; ngưỡng ($/1M)</label>
              <input className="input mono" type="number" step="0.001" min="0" value={editingRule.output_price_high} onChange={(e) => setEditingRule({ ...editingRule, output_price_high: Number(e.target.value) })} />
            </div>
            <div className="field">
              <label>Cached ($/1M)</label>
              <input className="input mono" type="number" step="0.001" min="0" value={editingRule.cached_price_low} onChange={(e) => setEditingRule({ ...editingRule, cached_price_low: Number(e.target.value), cached_price_high: Number(e.target.value) })} />
            </div>
            <div className="field">
              <label>Ngưỡng context (tok)</label>
              <input className="input mono" type="number" step="1000" min="0" value={editingRule.context_threshold} onChange={(e) => setEditingRule({ ...editingRule, context_threshold: Number(e.target.value) })} />
            </div>
          </div>
          <div style={{ marginTop: 14, display: 'flex', justifyContent: 'flex-end' }}>
            <button id="btn-save-pricing" type="submit" className="btn btn-primary btn-sm">
              <Plus size={14} /> Lưu quy tắc giá
            </button>
          </div>
        </form>
      </section>

      {/* Data & Demo Management */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Database size={16} /> Quản lý Dữ liệu mẫu
            </h2>
            <p className="card-sub">Dọn dẹp dữ liệu mẫu khi bạn bắt đầu dùng API Key thật, hoặc nạp lại dữ liệu demo để trải nghiệm</p>
          </div>
        </div>
        <div className="card-body" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button id="btn-clear-sim-logs" className="btn" onClick={() => handleClearDemo(false)}>
            Xóa chỉ các Request mẫu
          </button>
          <button id="btn-clear-sim-all" className="btn btn-danger" onClick={() => handleClearDemo(true)}>
            Xóa toàn bộ Log & Tài khoản mẫu
          </button>
          <button id="btn-seed-demo" className="btn" onClick={handleReseedDemo}>
            Nạp thêm dữ liệu Demo
          </button>
        </div>
      </section>
    </div>
  );
}
