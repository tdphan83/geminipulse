import { useEffect, useState } from 'react';
import { Calculator, Play, Sparkles, Zap } from 'lucide-react';
import { api } from '../api';
import { formatMoney, formatNumber } from '../format';
import type { User } from 'firebase/auth';
import type { CurrencyCode, EstimateResponse, ModelPricingItem, VirtualKeyItem } from '../types';

interface PlaygroundTabProps {
  virtualKeys: VirtualKeyItem[];
  pricing: ModelPricingItem[];
  currency: CurrencyCode;
  vndRate: number;
  onEnsureAuth: () => Promise<User | null>;
  onRefreshAll: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function PlaygroundTab({
  virtualKeys,
  pricing,
  currency,
  vndRate,
  onEnsureAuth,
  onRefreshAll,
  onToast,
}: PlaygroundTabProps) {
  // Live Proxy Tester
  const [protocol, setProtocol] = useState<'openai' | 'gemini'>('openai');
  const [model, setModel] = useState('gemini-2.5-flash');
  const [selectedVkKey, setSelectedVkKey] = useState(virtualKeys[0]?.raw_key || '');
  const [prompt, setPrompt] = useState('Hãy liệt kê 3 mẹo tối ưu chi phí token khi dùng Gemini API.');
  const [running, setRunning] = useState(false);
  const [liveOutput, setLiveOutput] = useState<{
    status: number;
    text: string;
    account?: string | null;
    key?: string | null;
    tokens?: string | null;
    costUsd?: string | null;
    failovers?: string | null;
    latencyMs: number;
  } | null>(null);

  // Token & Cost Estimator
  const [sampleText, setSampleText] = useState('');
  const [inputTokens, setInputTokens] = useState(12000);
  const [outputTokens, setOutputTokens] = useState(1800);
  const [cachedTokens, setCachedTokens] = useState(4000);
  const [thinkingTokens, setThinkingTokens] = useState(1000);
  const [requestsPerDay, setRequestsPerDay] = useState(150);
  const [estimate, setEstimate] = useState<EstimateResponse | null>(null);

  useEffect(() => {
    if (!selectedVkKey && virtualKeys[0]?.raw_key) {
      setSelectedVkKey(virtualKeys[0].raw_key);
    }
  }, [virtualKeys, selectedVkKey]);

  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        const res = await api.estimateCost({
          text: sampleText || undefined,
          inputTokens: sampleText ? undefined : inputTokens,
          outputTokens,
          cachedTokens,
          thinkingTokens,
          requestsPerDay,
        });
        setEstimate(res);
      } catch {
        // ignore transient errors
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [sampleText, inputTokens, outputTokens, cachedTokens, thinkingTokens, requestsPerDay]);

  async function handleRunLiveProxy(e: React.FormEvent) {
    e.preventDefault();
    setRunning(true);
    setLiveOutput(null);
    const start = performance.now();
    try {
      let res: Response;
      if (protocol === 'openai') {
        res = await fetch('/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(selectedVkKey ? { Authorization: `Bearer ${selectedVkKey}` } : {}),
          },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: prompt }],
            stream: false,
          }),
        });
      } else {
        res = await fetch(`/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(selectedVkKey ? { 'x-goog-api-key': selectedVkKey } : {}),
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
          }),
        });
      }
      const latencyMs = Math.round(performance.now() - start);
      const data = await res.json().catch(() => ({}));
      const text =
        protocol === 'openai'
          ? data?.choices?.[0]?.message?.content || JSON.stringify(data, null, 2)
          : data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text).join('') ||
            JSON.stringify(data, null, 2);

      setLiveOutput({
        status: res.status,
        text,
        account: res.headers.get('X-GeminiPulse-Account'),
        key: res.headers.get('X-GeminiPulse-Key'),
        tokens: res.headers.get('X-GeminiPulse-Tokens'),
        costUsd: res.headers.get('X-GeminiPulse-Cost-USD'),
        failovers: res.headers.get('X-GeminiPulse-Failovers'),
        latencyMs,
      });
      await onRefreshAll();
    } catch (err) {
      setLiveOutput({
        status: 0,
        text: err instanceof Error ? err.message : 'Lỗi kết nối proxy',
        latencyMs: Math.round(performance.now() - start),
      });
    } finally {
      setRunning(false);
    }
  }

  async function handleSimulate(forceFailover: boolean) {
    const u = await onEnsureAuth();
    if (!u) return;
    const res = await api.simulateEvent({ model, protocol, forceFailover });
    const ev = res.event;
    onToast(
      `Đã ghi nhận request mô phỏng: ${ev.model} · ${formatNumber(Number(ev.totalTokens))} tokens` +
        (forceFailover ? ' (đã kích hoạt Failover 429)' : '')
    );
    await onRefreshAll();
  }

  return (
    <div className="grid-2">
      {/* Left: Live Proxy Tester & Simulator */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Kiểm thử Proxy Trực tiếp</h2>
            <p className="card-sub">Gửi request thật qua Gateway cục bộ hoặc chạy mô phỏng không tốn quota</p>
          </div>
        </div>
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <form onSubmit={handleRunLiveProxy} style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="pg-protocol">Giao thức Proxy</label>
                <select id="pg-protocol" className="select" value={protocol} onChange={(e) => setProtocol(e.target.value as 'openai' | 'gemini')}>
                  <option value="openai">OpenAI (/v1/chat/completions)</option>
                  <option value="gemini">Gemini Native (/v1beta/models)</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="pg-model">Model</label>
                <select id="pg-model" className="select mono" value={model} onChange={(e) => setModel(e.target.value)}>
                  {pricing.map((p) => (
                    <option key={p.model_pattern} value={p.model_pattern}>
                      {p.model_pattern}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field full">
                <label htmlFor="pg-vkey">Virtual Key sử dụng</label>
                <select id="pg-vkey" className="select" value={selectedVkKey} onChange={(e) => setSelectedVkKey(e.target.value)}>
                  <option value="">Default Pool (không dùng Virtual Key)</option>
                  {virtualKeys.map((vk) => (
                    <option key={vk.id} value={vk.raw_key}>
                      {vk.name} ({vk.routing_mode === 'pool' ? 'Pool' : 'Pinned'})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field full">
                <label htmlFor="pg-prompt">Prompt kiểm thử</label>
                <textarea id="pg-prompt" className="textarea" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button id="btn-pg-send-real" type="submit" className="btn btn-primary" disabled={running}>
                <Play size={14} /> {running ? 'Đang gửi qua Proxy...' : 'Gửi qua Proxy thật'}
              </button>
              <button id="btn-pg-sim-normal" type="button" className="btn" onClick={() => handleSimulate(false)}>
                <Zap size={14} /> Mô phỏng +1 Request
              </button>
              <button id="btn-pg-sim-failover" type="button" className="btn" onClick={() => handleSimulate(true)}>
                <Sparkles size={14} /> Mô phỏng Failover 429
              </button>
            </div>
          </form>

          {liveOutput && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <span className={`badge mono ${liveOutput.status >= 200 && liveOutput.status < 300 ? 'badge-teal' : 'badge-danger'}`}>
                  HTTP {liveOutput.status}
                </span>
                <span className="badge badge-neutral mono">{liveOutput.latencyMs}ms</span>
                {liveOutput.account && <span className="badge badge-accent">{liveOutput.account}</span>}
                {liveOutput.tokens && <span className="badge badge-sky mono">{liveOutput.tokens} tokens</span>}
                {liveOutput.costUsd && (
                  <span className="badge badge-teal mono">
                    {formatMoney(Number(liveOutput.costUsd), currency, vndRate, true)}
                  </span>
                )}
                {liveOutput.failovers && Number(liveOutput.failovers) > 0 && (
                  <span className="badge badge-amber">Failover x{liveOutput.failovers}</span>
                )}
              </div>
              <div className="code-box" style={{ maxHeight: 260, overflowY: 'auto' }}>
                <pre style={{ whiteSpace: 'pre-wrap' }}>{liveOutput.text}</pre>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Right: Interactive Token & Cost Estimator */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Calculator size={16} /> Ước tính Token & So sánh Chi phí Model
            </h2>
            <p className="card-sub">Dán thử văn bản hoặc điều chỉnh số token để tính ngay chi phí USD & VND</p>
          </div>
        </div>
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="field">
            <label htmlFor="est-text">Dán văn bản prompt (tùy chọn — tự động đếm token ước lượng)</label>
            <textarea
              id="est-text"
              className="textarea"
              style={{ minHeight: 68 }}
              placeholder="Để trống nếu muốn nhập thủ công số Input Tokens bên dưới..."
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
            />
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="est-in">Input Tokens / req</label>
              <input
                id="est-in"
                className="input mono"
                type="number"
                min="0"
                disabled={Boolean(sampleText)}
                value={sampleText ? estimate?.inputTokens ?? 0 : inputTokens}
                onChange={(e) => setInputTokens(Number(e.target.value) || 0)}
              />
            </div>
            <div className="field">
              <label htmlFor="est-out">Output Tokens / req</label>
              <input id="est-out" className="input mono" type="number" min="0" value={outputTokens} onChange={(e) => setOutputTokens(Number(e.target.value) || 0)} />
            </div>
            <div className="field">
              <label htmlFor="est-cache">Cached Input Tokens</label>
              <input id="est-cache" className="input mono" type="number" min="0" value={cachedTokens} onChange={(e) => setCachedTokens(Number(e.target.value) || 0)} />
            </div>
            <div className="field">
              <label htmlFor="est-think">Thinking Tokens</label>
              <input id="est-think" className="input mono" type="number" min="0" value={thinkingTokens} onChange={(e) => setThinkingTokens(Number(e.target.value) || 0)} />
            </div>
            <div className="field full">
              <label htmlFor="est-rpd">Số lượng Request / ngày (để dự báo ngân sách 30 ngày)</label>
              <input id="est-rpd" className="input mono" type="number" min="1" value={requestsPerDay} onChange={(e) => setRequestsPerDay(Number(e.target.value) || 1)} />
            </div>
          </div>

          {estimate && (
            <div className="table-wrap" style={{ border: '1px solid var(--border-hairline)', borderRadius: 8 }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Model Gemini</th>
                    <th className="text-right">Chi phí / Request</th>
                    <th className="text-right">Dự báo 30 ngày ({currency})</th>
                  </tr>
                </thead>
                <tbody>
                  {estimate.comparisons.map((row) => (
                    <tr key={row.model}>
                      <td>
                        <div style={{ fontWeight: 600, fontSize: 12.5 }}>{row.displayName}</div>
                        <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>{row.model}</div>
                      </td>
                      <td className="text-right mono" style={{ fontSize: 12 }}>
                        {formatMoney(row.perRequestUsd, currency, vndRate, true)}
                      </td>
                      <td className="text-right mono" style={{ fontWeight: 600, fontSize: 12.5 }}>
                        <div>{formatMoney(row.monthlyUsd, currency, vndRate)}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 400 }}>
                          {currency === 'VND'
                            ? formatMoney(row.monthlyUsd, 'USD', vndRate)
                            : formatMoney(row.monthlyUsd, 'VND', vndRate)}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
