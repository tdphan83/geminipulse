import { useState } from 'react';
import { Check, Code2, Copy, Eye, EyeOff, Plus, Power, Shield, Trash2, X } from 'lucide-react';
import { api } from '../api';
import { formatCompactTokens, formatMoney, formatNumber, formatRelativeTime } from '../format';
import type { User } from 'firebase/auth';
import type { CurrencyCode, GoogleAccountItem, VirtualKeyItem } from '../types';

interface VirtualKeysTabProps {
  virtualKeys: VirtualKeyItem[];
  accounts: GoogleAccountItem[];
  currency: CurrencyCode;
  vndRate: number;
  onEnsureAuth: () => Promise<User | null>;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

type SnippetLang = 'cursor' | 'agy-cli' | 'openai-js' | 'gemini-js' | 'python' | 'curl';

export function VirtualKeysTab({
  virtualKeys,
  accounts,
  currency,
  vndRate,
  onEnsureAuth,
  onRefresh,
  onToast,
}: VirtualKeysTabProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedForSnippet, setSelectedForSnippet] = useState<VirtualKeyItem | null>(
    virtualKeys[0] ?? null
  );
  const [snippetTab, setSnippetTab] = useState<SnippetLang>('cursor');

  // Form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [routingMode, setRoutingMode] = useState<'pool' | 'pinned'>('pool');
  const [routingStrategy, setRoutingStrategy] = useState<'round_robin' | 'least_used' | 'priority'>('round_robin');
  const [pinnedAccountId, setPinnedAccountId] = useState('');
  const [pinnedKeyId, setPinnedKeyId] = useState('');
  const [autoFailover, setAutoFailover] = useState(true);
  const [monthlyBudget, setMonthlyBudget] = useState('0');

  const proxyOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const activeSnippetVk =
    virtualKeys.find((v) => v.id === selectedForSnippet?.id) ?? virtualKeys[0] ?? null;

  function copyText(text: string, labelId: string, toastMsg: string) {
    navigator.clipboard.writeText(text);
    setCopiedId(labelId);
    onToast(toastMsg);
    setTimeout(() => setCopiedId((prev) => (prev === labelId ? null : prev)), 1800);
  }

  function toggleReveal(id: string) {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const u = await onEnsureAuth();
    if (!u) return;
    try {
      await api.createVirtualKey({
        name,
        description,
        routing_mode: routingMode,
        routing_strategy: routingStrategy,
        pinned_account_id: routingMode === 'pinned' ? pinnedAccountId || null : null,
        pinned_key_id: routingMode === 'pinned' ? pinnedKeyId || null : null,
        auto_failover: autoFailover,
        monthly_budget_usd: Number(monthlyBudget) || 0,
      });
      setShowCreate(false);
      setName('');
      setDescription('');
      setMonthlyBudget('0');
      onToast('Đã tạo Virtual Key mới thành công.');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Lỗi tạo Virtual Key');
    }
  }

  async function handleToggle(vk: VirtualKeyItem) {
    await api.updateVirtualKey(vk.id, { is_active: !vk.is_active });
    onToast(`${vk.is_active ? 'Đã tắt' : 'Đã bật'} Virtual Key "${vk.name}".`);
    await onRefresh();
  }

  async function handleDelete(vk: VirtualKeyItem) {
    if (!window.confirm(`Xóa Virtual Key "${vk.name}"? Các ứng dụng đang dùng key này sẽ bị ngắt kết nối.`)) return;
    await api.deleteVirtualKey(vk.id);
    onToast(`Đã xóa Virtual Key "${vk.name}".`);
    await onRefresh();
  }

  const selectedPinnedAccount = accounts.find((a) => a.id === pinnedAccountId);

  function buildSnippet(lang: SnippetLang, vkKey: string): string {
    if (lang === 'cursor') {
      return `# Cấu hình cho Cursor / Cline / Roo Code / OpenWebUI
API Provider : OpenAI Compatible
Base URL     : ${proxyOrigin}/v1
API Key      : ${vkKey}
Model ID     : gemini-2.5-pro  (hoặc gemini-2.5-flash)`;
    }
    if (lang === 'agy-cli') {
      return `# Antigravity CLI (agy) — đo token real-time qua GeminiPulse Proxy
# (Áp dụng cho tài khoản Google cá nhân dùng BYOK trên CLI)
export GEMINI_API_KEY="${vkKey}"
export GOOGLE_GEMINI_BASE_URL="${proxyOrigin}"

# Chạy Antigravity CLI với model Gemini API:
agy --model gemini-2.5-pro`;
    }
    if (lang === 'openai-js') {
      return `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${proxyOrigin}/v1",
  apiKey: "${vkKey}",
});

const res = await client.chat.completions.create({
  model: "gemini-2.5-flash",
  messages: [{ role: "user", content: "Giải thích ngắn gọn về RAG" }],
});
console.log(res.choices[0].message.content);`;
    }
    if (lang === 'gemini-js') {
      return `import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({
  apiKey: "${vkKey}",
  httpOptions: { baseUrl: "${proxyOrigin}" },
});

const response = await ai.models.generateContent({
  model: "gemini-2.5-flash",
  contents: "Tóm tắt ưu điểm của Context Caching trên Gemini",
});
console.log(response.text);`;
    }
    if (lang === 'python') {
      return `from openai import OpenAI

client = OpenAI(
    base_url="${proxyOrigin}/v1",
    api_key="${vkKey}",
)

resp = client.chat.completions.create(
    model="gemini-2.5-pro",
    messages=[{"role": "user", "content": "Viết hàm binary search bằng Python"}],
    stream=False,
)
print(resp.choices[0].message.content)`;
    }
    return `curl -X POST "${proxyOrigin}/v1/chat/completions" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${vkKey}" \\
  -d '{
    "model": "gemini-2.5-flash",
    "messages": [{"role": "user", "content": "Xin chào GeminiPulse!"}]
  }'`;
  }

  const strategyLabel: Record<string, string> = {
    round_robin: 'Xoay vòng (Round-Robin)',
    least_used: 'Ít dùng nhất (Least-Used)',
    priority: 'Theo độ ưu tiên (Priority)',
  };

  return (
    <>
      <div className="banner">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Shield size={17} style={{ color: 'var(--accent)' }} />
          <span>
            Cấp <strong>Virtual Key</strong> riêng cho từng công cụ (Cursor, n8n, Bot...) để theo dõi chi phí độc lập mà không lộ Google API Key thật.
          </span>
        </div>
        <button id="btn-open-create-vkey" className="btn btn-primary" onClick={() => setShowCreate(true)}>
          <Plus size={15} /> Tạo Virtual Key
        </button>
      </div>

      {/* Virtual Keys Table */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Danh sách Virtual Keys ({virtualKeys.length})</h2>
            <p className="card-sub">Bấm vào một Virtual Key để xem sẵn đoạn mã tích hợp tương ứng bên dưới</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Tên ứng dụng / Virtual Key</th>
                <th>Khóa truy cập Proxy</th>
                <th>Chế độ điều phối</th>
                <th className="text-right">Tháng này</th>
                <th className="text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {virtualKeys.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
                    Chưa có Virtual Key nào. Bấm &ldquo;Tạo Virtual Key&rdquo; để cấp khóa đầu tiên.
                  </td>
                </tr>
              ) : (
                virtualKeys.map((vk) => {
                  const isRevealed = revealedIds.has(vk.id);
                  const isSelected = activeSnippetVk?.id === vk.id;
                  return (
                    <tr
                      key={vk.id}
                      className="clickable"
                      onClick={() => setSelectedForSnippet(vk)}
                      style={
                        isSelected
                          ? { background: 'var(--bg-subtle)', boxShadow: 'inset 3px 0 0 var(--accent)' }
                          : undefined
                      }
                    >
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <strong>{vk.name}</strong>
                          {!vk.is_active && <span className="badge badge-neutral">Đang tắt</span>}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {vk.description || 'Không có mô tả'} · {formatRelativeTime(vk.last_used_at)}
                        </div>
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <code className="mono" style={{ fontSize: 12, background: 'var(--bg-subtle)', padding: '3px 7px', borderRadius: 4 }}>
                            {isRevealed ? vk.raw_key : vk.key_masked}
                          </code>
                          <button className="btn btn-sm btn-icon" onClick={() => toggleReveal(vk.id)} title={isRevealed ? 'Ẩn key' : 'Hiện key'}>
                            {isRevealed ? <EyeOff size={13} /> : <Eye size={13} />}
                          </button>
                          <button
                            className="btn btn-sm btn-icon"
                            onClick={() => copyText(vk.raw_key, vk.id, `Đã sao chép Virtual Key "${vk.name}"`)}
                            title="Sao chép Virtual Key"
                          >
                            {copiedId === vk.id ? <Check size={13} /> : <Copy size={13} />}
                          </button>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <span className={`badge ${vk.routing_mode === 'pool' ? 'badge-accent' : 'badge-sky'}`}>
                            {vk.routing_mode === 'pool'
                              ? `Pool · ${strategyLabel[vk.routing_strategy]}`
                              : `Pinned · ${vk.pinned_key_label || vk.pinned_account_name || 'Chưa chọn'}`}
                          </span>
                          {vk.auto_failover && (
                            <span className="badge badge-teal">Failover 429</span>
                          )}
                        </div>
                      </td>
                      <td className="text-right mono" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
                        <div style={{ fontWeight: 600 }}>{formatMoney(vk.monthly_cost_usd, currency, vndRate)}</div>
                        <div style={{ color: 'var(--text-muted)' }}>
                          {formatCompactTokens(vk.monthly_tokens)} tok · {formatNumber(vk.monthly_requests)} req
                        </div>
                      </td>
                      <td className="text-right" onClick={(e) => e.stopPropagation()}>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          <button className="btn btn-sm" onClick={() => handleToggle(vk)} title="Bật / Tắt">
                            <Power size={13} />
                          </button>
                          <button className="btn btn-sm btn-danger" onClick={() => handleDelete(vk)} title="Xóa">
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Quick Integration Code Snippets */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Code2 size={16} /> Tích hợp nhanh — {activeSnippetVk ? activeSnippetVk.name : 'Default Pool'}
            </h2>
            <p className="card-sub">
              Hỗ trợ song song <strong>OpenAI-Compatible</strong> (<code className="mono">{proxyOrigin}/v1</code>) và <strong>Gemini Native</strong> (<code className="mono">{proxyOrigin}/v1beta</code>)
            </p>
          </div>
          <div className="segmented">
            {([
              ['cursor', 'Cursor / Cline'],
              ['agy-cli', 'Antigravity CLI'],
              ['openai-js', 'OpenAI JS'],
              ['gemini-js', 'Gemini SDK'],
              ['python', 'Python'],
              ['curl', 'cURL'],
            ] as Array<[SnippetLang, string]>).map(([id, label]) => (
              <button
                key={id}
                id={`btn-snippet-${id}`}
                className={`segmented-btn ${snippetTab === id ? 'active' : ''}`}
                onClick={() => setSnippetTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="card-body">
          <div className="code-box">
            <button
              id="btn-copy-snippet"
              className="btn btn-sm"
              style={{ position: 'absolute', top: 10, right: 10 }}
              onClick={() =>
                copyText(
                  buildSnippet(snippetTab, activeSnippetVk?.raw_key || 'gp_live_your_virtual_key'),
                  'snippet',
                  'Đã sao chép đoạn mã tích hợp!'
                )
              }
            >
              {copiedId === 'snippet' ? <Check size={13} /> : <Copy size={13} />} Sao chép
            </button>
            <pre>{buildSnippet(snippetTab, activeSnippetVk?.raw_key || 'gp_live_your_virtual_key')}</pre>
          </div>
        </div>
      </section>

      {/* Modal: Create Virtual Key */}
      {showCreate && (
        <div className="backdrop" onClick={() => setShowCreate(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong style={{ fontSize: 15 }}>Tạo Virtual Key mới</strong>
              <button className="btn btn-icon" onClick={() => setShowCreate(false)} aria-label="Đóng">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleCreate}>
              <div className="modal-body form-grid">
                <div className="field full">
                  <label htmlFor="vk-name">Tên ứng dụng / dự án *</label>
                  <input id="vk-name" className="input" required placeholder="VD: Cursor IDE, Telegram Bot, VSCode Cline..." value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="field full">
                  <label htmlFor="vk-desc">Mô tả ngắn</label>
                  <input id="vk-desc" className="input" placeholder="Dùng cho tác vụ coding hàng ngày..." value={description} onChange={(e) => setDescription(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="vk-mode">Chế độ điều phối</label>
                  <select id="vk-mode" className="select" value={routingMode} onChange={(e) => setRoutingMode(e.target.value as 'pool' | 'pinned')}>
                    <option value="pool">Pool tự động xoay vòng nhiều tài khoản</option>
                    <option value="pinned">Pinned — Cố định 1 tài khoản / API Key</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="vk-strategy">Chiến lược chọn Key</label>
                  <select id="vk-strategy" className="select" value={routingStrategy} onChange={(e) => setRoutingStrategy(e.target.value as 'round_robin' | 'least_used' | 'priority')}>
                    <option value="round_robin">Round-Robin (Chia đều lần lượt)</option>
                    <option value="least_used">Least-Used (Ưu tiên key ít gọi nhất)</option>
                    <option value="priority">Priority (Ưu tiên theo thứ hạng P1, P2...)</option>
                  </select>
                </div>

                {routingMode === 'pinned' && (
                  <>
                    <div className="field">
                      <label htmlFor="vk-pin-acc">Tài khoản cố định</label>
                      <select
                        id="vk-pin-acc"
                        className="select"
                        value={pinnedAccountId}
                        onChange={(e) => {
                          setPinnedAccountId(e.target.value);
                          setPinnedKeyId('');
                        }}
                      >
                        <option value="">-- Chọn tài khoản Google --</option>
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} ({a.tier === 'free' ? 'Free' : 'Paid'})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="vk-pin-key">API Key cụ thể (Tùy chọn)</label>
                      <select id="vk-pin-key" className="select" value={pinnedKeyId} onChange={(e) => setPinnedKeyId(e.target.value)}>
                        <option value="">Bất kỳ key nào của tài khoản trên</option>
                        {(selectedPinnedAccount?.keys ?? []).map((k) => (
                          <option key={k.id} value={k.id}>
                            {k.label} ({k.key_masked})
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

                <div className="field">
                  <label htmlFor="vk-budget">Giới hạn ngân sách tháng (USD, 0 = không giới hạn)</label>
                  <input id="vk-budget" className="input mono" type="number" step="1" min="0" value={monthlyBudget} onChange={(e) => setMonthlyBudget(e.target.value)} />
                </div>
                <div className="field" style={{ justifyContent: 'center' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginTop: 18 }}>
                    <input type="checkbox" checked={autoFailover} onChange={(e) => setAutoFailover(e.target.checked)} />
                    <span>Bật Auto-Failover khi dính lỗi 429 / 503</span>
                  </label>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={() => setShowCreate(false)}>Hủy</button>
                <button id="btn-submit-vkey" type="submit" className="btn btn-primary">Tạo Virtual Key</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
