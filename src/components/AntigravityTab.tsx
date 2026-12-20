import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Clock,
  Cpu,
  Edit3,
  Plus,
  RotateCcw,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { formatMoney } from '../format';
import type {
  AntigravityAccountItem,
  AntigravityPlanId,
  CurrencyCode,
  ThinkingLevel,
} from '../types';

interface AntigravityTabProps {
  user: User | null;
  accounts: AntigravityAccountItem[];
  currency: CurrencyCode;
  vndRate: number;
  onEnsureAuth: () => Promise<User | null>;
  onToast: (msg: string) => void;
}

interface PlanMeta {
  label: string;
  category: 'consumer' | 'workspace' | 'cloud';
  has5hReset: boolean;
  hasWeeklyReset: boolean;
  quotaSummary: string;
  multiplier: string;
}

const PLAN_CATALOG: Record<AntigravityPlanId, PlanMeta> = {
  free: {
    label: 'Free (Starter Quota)',
    category: 'consumer',
    has5hReset: false,
    hasWeeklyReset: true,
    quotaSummary: 'Reset hàng tuần · Gemini Helium & Hydrogen',
    multiplier: 'Cơ bản',
  },
  ai_plus: {
    label: 'Google AI Plus',
    category: 'consumer',
    has5hReset: false,
    hasWeeklyReset: true,
    quotaSummary: 'Reset hàng tuần · Gemini Helium & Hydrogen',
    multiplier: 'Plus',
  },
  ai_pro_trial: {
    label: 'Google AI Pro (Trial)',
    category: 'consumer',
    has5hReset: false,
    hasWeeklyReset: true,
    quotaSummary: 'Gói dùng thử · Giới hạn thấp hơn Pro trả phí',
    multiplier: 'Trial',
  },
  ai_pro: {
    label: 'Google AI Pro ($20/tháng)',
    category: 'consumer',
    has5hReset: true,
    hasWeeklyReset: true,
    quotaSummary: 'Reset mỗi 5 giờ & hàng tuần · Đủ Neon/Carbon + AI Credits overage',
    multiplier: '1x Pro',
  },
  ai_ultra_100: {
    label: 'Google AI Ultra ($100/tháng)',
    category: 'consumer',
    has5hReset: true,
    hasWeeklyReset: true,
    quotaSummary: 'Reset mỗi 5 giờ & hàng tuần · Hạn mức gấp 5x Pro',
    multiplier: '5x Pro',
  },
  ai_ultra_200: {
    label: 'Google AI Ultra ($200/tháng)',
    category: 'consumer',
    has5hReset: true,
    hasWeeklyReset: true,
    quotaSummary: 'Reset mỗi 5 giờ & hàng tuần · Hạn mức gấp 20x Pro',
    multiplier: '20x Pro',
  },
  team_standard: {
    label: 'Team Standard (Gemini for business)',
    category: 'workspace',
    has5hReset: false,
    hasWeeklyReset: false,
    quotaSummary: 'Gemini Teams Quota (~1x Pro/seat, không dùng đồng hồ 5h cá nhân)',
    multiplier: '1x Team',
  },
  team_premium: {
    label: 'Team Premium (Gemini for business)',
    category: 'workspace',
    has5hReset: false,
    hasWeeklyReset: false,
    quotaSummary: 'Gemini Teams Quota (5x Team Standard/seat, quản lý qua Gemini Admin Console)',
    multiplier: '5x Team',
  },
  workspace_payg: {
    label: 'Workspace Pay-As-You-Go',
    category: 'workspace',
    has5hReset: false,
    hasWeeklyReset: false,
    quotaSummary: 'Tính theo token qua Workspace AI Credits trả trước của tổ chức',
    multiplier: 'PAYG',
  },
  gcp_payg: {
    label: 'Google Cloud Project PAYG',
    category: 'cloud',
    has5hReset: false,
    hasWeeklyReset: false,
    quotaSummary: 'Tính theo token trực tiếp vào Cloud Billing (Vertex AI)',
    multiplier: 'Cloud PAYG',
  },
  gemini_enterprise: {
    label: 'Gemini Enterprise',
    category: 'cloud',
    has5hReset: false,
    hasWeeklyReset: false,
    quotaSummary: 'Hạn mức gộp doanh nghiệp & quản trị tập trung',
    multiplier: 'Enterprise',
  },
};

const ANTIGRAVITY_MODELS = [
  { name: 'Gemini 4 Neon', levels: 'Low · Medium · High · Extra', plans: 'AI Pro (Paid), AI Ultra, Team, PAYG, Enterprise' },
  { name: 'Gemini 4 Carbon', levels: 'Low · Medium · High', plans: 'AI Pro (Paid), AI Ultra, Team, PAYG, Enterprise' },
  { name: 'Gemini Helium', levels: 'Low · Medium · High · Extra', plans: 'Tất cả gói (mặc định Free / Plus / Trial)' },
  { name: 'Gemini 4 Hydrogen', levels: 'Low · Medium · High · Extra', plans: 'Tất cả gói (Executor tốc độ cao)' },
  { name: 'Orchestrator (Neon + Helium)', levels: 'Planner + Executor', plans: 'AI Pro (Paid), AI Ultra' },
];

const PREVIEW_ACCOUNTS: AntigravityAccountItem[] = [
  {
    id: 'preview-agy-1',
    ownerId: 'preview',
    label: 'Antigravity Cá nhân (AI Pro)',
    email: 'personal.dev@gmail.com',
    plan: 'ai_pro',
    quota_5h_used_pct: 42,
    quota_5h_reset_at: Date.now() + 2 * 3600_000 + 28 * 60_000,
    quota_weekly_used_pct: 29,
    quota_weekly_reset_at: Date.now() + 4 * 86400_000 + 5 * 3600_000,
    ai_credits_remaining_usd: 25,
    ai_credits_overage_enabled: true,
    preferred_model: 'Gemini 4 Neon',
    thinking_level: 'high',
    cli_byok_linked: true,
    notes: 'Xem trước — đăng nhập Google để lưu và tự cập nhật dữ liệu của riêng bạn',
    created_at: Date.now() - 5 * 86400_000,
    updated_at: Date.now(),
  },
  {
    id: 'preview-agy-2',
    ownerId: 'preview',
    label: 'Antigravity Phụ (Free Tier)',
    email: 'lab.dev@gmail.com',
    plan: 'free',
    quota_5h_used_pct: 0,
    quota_5h_reset_at: 0,
    quota_weekly_used_pct: 64,
    quota_weekly_reset_at: Date.now() + 2 * 86400_000 + 11 * 3600_000,
    ai_credits_remaining_usd: 0,
    ai_credits_overage_enabled: false,
    preferred_model: 'Gemini Helium',
    thinking_level: 'medium',
    cli_byok_linked: false,
    notes: 'Tài khoản phụ cho tác vụ nhỏ',
    created_at: Date.now() - 2 * 86400_000,
    updated_at: Date.now(),
  },
];

function formatCountdown(targetMs: number, nowMs: number): string {
  if (!targetMs || targetMs <= nowMs) return 'Đã reset';
  const diffSec = Math.floor((targetMs - nowMs) / 1000);
  const days = Math.floor(diffSec / 86400);
  const hrs = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (days > 0) return `${days}d ${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function AntigravityTab({
  user,
  accounts,
  currency,
  vndRate,
  onEnsureAuth,
  onToast,
}: AntigravityTabProps) {
  const [now, setNow] = useState(() => Date.now());
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string>('');
  const [editingCreatedAt, setEditingCreatedAt] = useState<number>(0);

  // Form state
  const [label, setLabel] = useState('');
  const [email, setEmail] = useState('');
  const [plan, setPlan] = useState<AntigravityPlanId>('ai_pro');
  const [used5h, setUsed5h] = useState('0');
  const [reset5hHours, setReset5hHours] = useState('5');
  const [usedWeekly, setUsedWeekly] = useState('0');
  const [resetWeeklyDays, setResetWeeklyDays] = useState('7');
  const [creditsUsd, setCreditsUsd] = useState('0');
  const [overageEnabled, setOverageEnabled] = useState(false);
  const [preferredModel, setPreferredModel] = useState('Gemini 4 Neon');
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel>('high');
  const [cliByokLinked, setCliByokLinked] = useState(false);
  const [notes, setNotes] = useState('');
  const [usagePaste, setUsagePaste] = useState('');

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const displayList = user ? accounts : PREVIEW_ACCOUNTS;

  const readyCount = displayList.filter((a) => {
    const meta = PLAN_CATALOG[a.plan];
    if (!meta.has5hReset && !meta.hasWeeklyReset) return true;
    const p5 = meta.has5hReset && a.quota_5h_reset_at > now ? a.quota_5h_used_pct : 0;
    const pw = meta.hasWeeklyReset && a.quota_weekly_reset_at > now ? a.quota_weekly_used_pct : 0;
    return p5 < 85 && pw < 85;
  }).length;

  const totalCreditsUsd = displayList.reduce((s, a) => s + a.ai_credits_remaining_usd, 0);
  const nextResetMs = displayList
    .flatMap((a) => {
      const m = PLAN_CATALOG[a.plan];
      const arr: number[] = [];
      if (m.has5hReset && a.quota_5h_reset_at > now) arr.push(a.quota_5h_reset_at);
      if (m.hasWeeklyReset && a.quota_weekly_reset_at > now) arr.push(a.quota_weekly_reset_at);
      return arr;
    })
    .sort((a, b) => a - b)[0];

  function openNewModal() {
    setEditingId('');
    setEditingCreatedAt(0);
    setLabel('');
    setEmail(user?.email || '');
    setPlan('ai_pro');
    setUsed5h('0');
    setReset5hHours('5');
    setUsedWeekly('0');
    setResetWeeklyDays('7');
    setCreditsUsd('0');
    setOverageEnabled(false);
    setPreferredModel('Gemini 4 Neon');
    setThinkingLevel('high');
    setCliByokLinked(false);
    setNotes('');
    setUsagePaste('');
    setModalOpen(true);
  }

  function openEditModal(acc: AntigravityAccountItem) {
    setEditingId(acc.id);
    setEditingCreatedAt(acc.created_at);
    setLabel(acc.label);
    setEmail(acc.email);
    setPlan(acc.plan);
    setUsed5h(String(acc.quota_5h_used_pct));
    const rem5h = acc.quota_5h_reset_at > now ? (acc.quota_5h_reset_at - now) / 3600_000 : 5;
    setReset5hHours(String(Math.max(0.1, Math.round(rem5h * 10) / 10)));
    setUsedWeekly(String(acc.quota_weekly_used_pct));
    const remW = acc.quota_weekly_reset_at > now ? (acc.quota_weekly_reset_at - now) / 86400_000 : 7;
    setResetWeeklyDays(String(Math.max(0.1, Math.round(remW * 10) / 10)));
    setCreditsUsd(String(acc.ai_credits_remaining_usd));
    setOverageEnabled(acc.ai_credits_overage_enabled);
    setPreferredModel(acc.preferred_model);
    setThinkingLevel(acc.thinking_level);
    setCliByokLinked(acc.cli_byok_linked);
    setNotes(acc.notes);
    setUsagePaste('');
    setModalOpen(true);
  }

  function parseUsageSnippet(raw: string) {
    setUsagePaste(raw);
    const pctMatches = [...raw.matchAll(/(\d{1,3})\s*%/g)].map((m) => Number(m[1]));
    if (pctMatches.length >= 1) {
      if (PLAN_CATALOG[plan].has5hReset) {
        setUsed5h(String(Math.min(100, pctMatches[0])));
        if (pctMatches.length >= 2) setUsedWeekly(String(Math.min(100, pctMatches[1])));
      } else {
        setUsedWeekly(String(Math.min(100, pctMatches[0])));
      }
    }
    const hm = raw.match(/(\d+)\s*h(?:\s*(\d+)\s*m)?/i);
    if (hm) {
      const h = Number(hm[1]) + (hm[2] ? Number(hm[2]) / 60 : 0);
      if (h > 0 && h <= 12) setReset5hHours(String(Math.round(h * 10) / 10));
    }
    const dm = raw.match(/(\d+)\s*d/i);
    if (dm) {
      const d = Number(dm[1]);
      if (d > 0 && d <= 14) setResetWeeklyDays(String(d));
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const u = await onEnsureAuth();
    if (!u) return;
    const meta = PLAN_CATALOG[plan];
    const h5 = Math.max(0, Number(reset5hHours) || 0);
    const dW = Math.max(0, Number(resetWeeklyDays) || 0);
    try {
      await api.upsertAntigravityAccount({
        id: editingId,
        label,
        email,
        plan,
        quota_5h_used_pct: meta.has5hReset ? Number(used5h) || 0 : 0,
        quota_5h_reset_at: meta.has5hReset && h5 > 0 ? Date.now() + h5 * 3600_000 : 0,
        quota_weekly_used_pct: meta.hasWeeklyReset ? Number(usedWeekly) || 0 : 0,
        quota_weekly_reset_at: meta.hasWeeklyReset && dW > 0 ? Date.now() + dW * 86400_000 : 0,
        ai_credits_remaining_usd: Number(creditsUsd) || 0,
        ai_credits_overage_enabled: overageEnabled,
        preferred_model: preferredModel,
        thinking_level: thinkingLevel,
        cli_byok_linked: cliByokLinked,
        notes,
        created_at: editingCreatedAt || Date.now(),
      });
      setModalOpen(false);
      onToast(editingId ? `Đã cập nhật "${label}".` : `Đã thêm tài khoản Antigravity "${label}".`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Lỗi lưu tài khoản Antigravity');
    }
  }

  async function handleQuickBump(acc: AntigravityAccountItem, delta5h: number, reset5h = false) {
    const u = await onEnsureAuth();
    if (!u) return;
    const meta = PLAN_CATALOG[acc.plan];
    const next5h = reset5h ? 0 : Math.min(100, acc.quota_5h_used_pct + delta5h);
    const next5hReset = reset5h
      ? Date.now() + 5 * 3600_000
      : acc.quota_5h_reset_at > Date.now()
        ? acc.quota_5h_reset_at
        : Date.now() + 5 * 3600_000;
    const nextW = meta.has5hReset
      ? Math.min(100, acc.quota_weekly_used_pct + Math.round(delta5h / 4))
      : Math.min(100, acc.quota_weekly_used_pct + delta5h);

    await api.upsertAntigravityAccount({
      ...acc,
      quota_5h_used_pct: meta.has5hReset ? next5h : 0,
      quota_5h_reset_at: meta.has5hReset ? next5hReset : 0,
      quota_weekly_used_pct: meta.hasWeeklyReset ? nextW : acc.quota_weekly_used_pct,
      quota_weekly_reset_at:
        meta.hasWeeklyReset && acc.quota_weekly_reset_at <= Date.now()
          ? Date.now() + 7 * 86400_000
          : acc.quota_weekly_reset_at,
    });
    onToast(reset5h ? `Đã đặt lại chu kỳ 5 giờ cho "${acc.label}".` : `Đã cập nhật mức dùng cho "${acc.label}".`);
  }

  async function handleDelete(acc: AntigravityAccountItem) {
    const u = await onEnsureAuth();
    if (!u) return;
    if (!window.confirm(`Xóa tài khoản Antigravity "${acc.label}"?`)) return;
    await api.deleteAntigravityAccount(acc.id);
    onToast(`Đã xóa "${acc.label}".`);
  }

  const activePlanMeta = PLAN_CATALOG[plan];

  return (
    <>
      {/* Top Info Banner */}
      <div className="banner">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Sparkles size={17} style={{ color: 'var(--accent)' }} />
          <span>
            Theo dõi tập trung <strong>nhiều tài khoản Google Antigravity</strong> (chu kỳ reset 5h/tuần, AI Credits & model ưa thích). Với <strong>Antigravity CLI (<code>agy</code>)</strong> dùng API Key cá nhân, bạn có thể cắm qua Proxy trong mục <strong>Virtual Keys & Code</strong> để đo token tự động.
          </span>
        </div>
        <button id="btn-add-antigravity" className="btn btn-primary" onClick={openNewModal}>
          <Plus size={15} /> Thêm tài khoản Antigravity
        </button>
      </div>

      {/* KPI Strip */}
      <section className="kpi-grid" aria-label="Tổng quan Antigravity">
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Tài khoản Antigravity</span>
            <span className="badge badge-teal">{readyCount}/{displayList.length} sẵn sàng</span>
          </div>
          <div className="kpi-value">{displayList.length}</div>
          <div className="kpi-meta">
            <span>Đang quản lý chung 1 màn hình</span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Tổng AI Credits còn lại</span>
            <span className="badge badge-accent">{currency}</span>
          </div>
          <div className="kpi-value">{formatMoney(totalCreditsUsd, currency, vndRate)}</div>
          <div className="kpi-meta">
            <span>Dùng làm overage khi hết quota cơ bản</span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Lần Reset gần nhất</span>
            <Clock size={14} style={{ color: 'var(--text-muted)' }} />
          </div>
          <div className="kpi-value mono">
            {nextResetMs ? formatCountdown(nextResetMs, now) : '—'}
          </div>
          <div className="kpi-meta">
            <span>Đếm ngược real-time từng giây</span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>CLI BYOK qua Proxy</span>
            <Terminal size={14} style={{ color: 'var(--text-muted)' }} />
          </div>
          <div className="kpi-value">
            {displayList.filter((a) => a.cli_byok_linked).length}
          </div>
          <div className="kpi-meta">
            <span>Tài khoản đo token tự động từ <code>agy</code></span>
          </div>
        </div>
      </section>

      {/* Account Cards */}
      <div className="grid-2">
        {displayList.map((acc) => {
          const meta = PLAN_CATALOG[acc.plan] ?? PLAN_CATALOG.free;
          const p5Expired = acc.quota_5h_reset_at > 0 && acc.quota_5h_reset_at <= now;
          const pwExpired = acc.quota_weekly_reset_at > 0 && acc.quota_weekly_reset_at <= now;
          const effective5h = p5Expired ? 0 : acc.quota_5h_used_pct;
          const effectiveW = pwExpired ? 0 : acc.quota_weekly_used_pct;

          return (
            <section key={acc.id} className="card">
              <div className="card-header">
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <h2 className="card-title">{acc.label}</h2>
                    <span className={`badge ${meta.category === 'consumer' ? 'badge-accent' : meta.category === 'workspace' ? 'badge-sky' : 'badge-teal'}`}>
                      {meta.multiplier}
                    </span>
                    {acc.cli_byok_linked && <span className="badge badge-teal">CLI Proxy</span>}
                  </div>
                  <p className="card-sub">
                    {acc.email || 'Chưa gắn email'} · {meta.label}
                  </p>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn btn-sm" onClick={() => openEditModal(acc)} title="Cập nhật / Dán kết quả /usage">
                    <Edit3 size={13} /> Cập nhật
                  </button>
                  <button className="btn btn-sm btn-danger" onClick={() => handleDelete(acc)} title="Xóa">
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {/* Consumer 5-hour & Weekly Reset Bars */}
                {meta.has5hReset && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                      <span style={{ fontWeight: 600 }}>Quota chu kỳ 5 giờ</span>
                      <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                        <strong>{effective5h}%</strong> · Reset sau {formatCountdown(acc.quota_5h_reset_at, now)}
                      </span>
                    </div>
                    <div className="progress-track">
                      <div
                        className={`progress-fill ${effective5h >= 90 ? 'danger' : effective5h >= 75 ? 'warn' : ''}`}
                        style={{ width: `${effective5h}%` }}
                      />
                    </div>
                  </div>
                )}

                {meta.hasWeeklyReset && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                      <span style={{ fontWeight: 600 }}>Quota tuần</span>
                      <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                        <strong>{effectiveW}%</strong> · Reset sau {formatCountdown(acc.quota_weekly_reset_at, now)}
                      </span>
                    </div>
                    <div className="progress-track">
                      <div
                        className={`progress-fill ${effectiveW >= 90 ? 'danger' : effectiveW >= 75 ? 'warn' : 'teal'}`}
                        style={{ width: `${effectiveW}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Workspace / Cloud Plans (No consumer 5h/weekly timers) */}
                {!meta.has5hReset && !meta.hasWeeklyReset && (
                  <div className="banner" style={{ padding: '9px 12px', fontSize: 12.5 }}>
                    <span>{meta.quotaSummary}</span>
                  </div>
                )}

                {/* Model, Thinking Level & AI Credits Row */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'var(--bg-subtle)',
                    fontSize: 12.5,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Model mặc định</div>
                    <div style={{ fontWeight: 600, marginTop: 2 }}>{acc.preferred_model}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      Thinking: <strong className="mono">{acc.thinking_level.toUpperCase()}</strong>
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {meta.category === 'workspace' ? 'Workspace AI Credits' : 'AI Credits (Overage)'}
                    </div>
                    <div className="mono" style={{ fontWeight: 600, marginTop: 2 }}>
                      {formatMoney(acc.ai_credits_remaining_usd, currency, vndRate)}
                    </div>
                    <div style={{ fontSize: 11.5, color: acc.ai_credits_overage_enabled ? 'var(--teal)' : 'var(--text-muted)' }}>
                      Overage: {acc.ai_credits_overage_enabled ? 'Đang bật' : 'Đang tắt'}
                    </div>
                  </div>
                </div>

                {acc.notes && (
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{acc.notes}</div>
                )}

                {/* Quick Controls */}
                {(meta.has5hReset || meta.hasWeeklyReset) && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button className="btn btn-sm" onClick={() => handleQuickBump(acc, 10, false)}>
                      +10% đã dùng
                    </button>
                    {meta.has5hReset && (
                      <button className="btn btn-sm" onClick={() => handleQuickBump(acc, 0, true)}>
                        <RotateCcw size={12} /> Bắt đầu chu kỳ 5h mới
                      </button>
                    )}
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>

      {/* Antigravity Model & Tier Reference */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Cpu size={16} /> Tham chiếu Model & Hạn mức Google Antigravity
            </h2>
            <p className="card-sub">
              Kiểm tra số liệu thực tế bằng <strong>Settings &gt; Models &amp; Usage</strong> (Antigravity App) hoặc gõ <code className="mono">/usage</code> (Antigravity CLI)
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Model Antigravity</th>
                <th>Mức Thinking (Effort)</th>
                <th>Gói hỗ trợ</th>
              </tr>
            </thead>
            <tbody>
              {ANTIGRAVITY_MODELS.map((m) => (
                <tr key={m.name}>
                  <td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{m.name}</td>
                  <td className="mono" style={{ fontSize: 12 }}>{m.levels}</td>
                  <td style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{m.plans}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Modal: Add / Update Antigravity Account */}
      {modalOpen && (
        <div className="backdrop" onClick={() => setModalOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong style={{ fontSize: 15 }}>
                {editingId ? 'Cập nhật tài khoản Antigravity' : 'Thêm tài khoản Antigravity'}
              </strong>
              <button className="btn btn-icon" onClick={() => setModalOpen(false)} aria-label="Đóng">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSave}>
              <div className="modal-body form-grid">
                <div className="field">
                  <label htmlFor="agy-label">Tên gợi nhớ *</label>
                  <input id="agy-label" className="input" required placeholder="VD: Antigravity Cá nhân (Pro)" value={label} onChange={(e) => setLabel(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="agy-email">Email tài khoản</label>
                  <input id="agy-email" className="input" type="email" placeholder="tenban@gmail.com" value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div className="field full">
                  <label htmlFor="agy-plan">Gói Antigravity đang sử dụng</label>
                  <select id="agy-plan" className="select" value={plan} onChange={(e) => setPlan(e.target.value as AntigravityPlanId)}>
                    <optgroup label="Tài khoản Google Cá nhân">
                      <option value="free">Free (Starter Quota — reset tuần)</option>
                      <option value="ai_plus">Google AI Plus (reset tuần)</option>
                      <option value="ai_pro_trial">Google AI Pro — Trial</option>
                      <option value="ai_pro">Google AI Pro — $20/tháng (reset 5h & tuần)</option>
                      <option value="ai_ultra_100">Google AI Ultra — $100/tháng (5x Pro)</option>
                      <option value="ai_ultra_200">Google AI Ultra — $200/tháng (20x Pro)</option>
                    </optgroup>
                    <optgroup label="Google Workspace & Doanh nghiệp">
                      <option value="team_standard">Team Standard (Gemini for business)</option>
                      <option value="team_premium">Team Premium (5x Team Standard)</option>
                      <option value="workspace_payg">Workspace Pay-As-You-Go</option>
                      <option value="gcp_payg">Google Cloud Project Pay As You Go</option>
                      <option value="gemini_enterprise">Gemini Enterprise</option>
                    </optgroup>
                  </select>
                </div>

                {(activePlanMeta.has5hReset || activePlanMeta.hasWeeklyReset) && (
                  <div className="field full">
                    <label htmlFor="agy-paste">Dán nhanh kết quả từ <code>/usage</code> (tự bóc % và thời gian reset)</label>
                    <input
                      id="agy-paste"
                      className="input mono"
                      placeholder="VD: 45% used, resets in 3h 20m | Weekly: 30% (resets in 4d)"
                      value={usagePaste}
                      onChange={(e) => parseUsageSnippet(e.target.value)}
                    />
                  </div>
                )}

                {activePlanMeta.has5hReset && (
                  <>
                    <div className="field">
                      <label htmlFor="agy-5h-pct">Đã dùng chu kỳ 5h (%)</label>
                      <input id="agy-5h-pct" className="input mono" type="number" min="0" max="100" value={used5h} onChange={(e) => setUsed5h(e.target.value)} />
                    </div>
                    <div className="field">
                      <label htmlFor="agy-5h-rem">Còn lại tới reset 5h (giờ)</label>
                      <input id="agy-5h-rem" className="input mono" type="number" step="0.1" min="0" max="5" value={reset5hHours} onChange={(e) => setReset5hHours(e.target.value)} />
                    </div>
                  </>
                )}

                {activePlanMeta.hasWeeklyReset && (
                  <>
                    <div className="field">
                      <label htmlFor="agy-w-pct">Đã dùng tuần này (%)</label>
                      <input id="agy-w-pct" className="input mono" type="number" min="0" max="100" value={usedWeekly} onChange={(e) => setUsedWeekly(e.target.value)} />
                    </div>
                    <div className="field">
                      <label htmlFor="agy-w-rem">Còn lại tới reset tuần (ngày)</label>
                      <input id="agy-w-rem" className="input mono" type="number" step="0.1" min="0" max="7" value={resetWeeklyDays} onChange={(e) => setResetWeeklyDays(e.target.value)} />
                    </div>
                  </>
                )}

                <div className="field">
                  <label htmlFor="agy-model">Model ưu tiên</label>
                  <select id="agy-model" className="select" value={preferredModel} onChange={(e) => setPreferredModel(e.target.value)}>
                    {ANTIGRAVITY_MODELS.map((m) => (
                      <option key={m.name} value={m.name}>{m.name}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="agy-think">Mức Thinking (Effort)</label>
                  <select id="agy-think" className="select" value={thinkingLevel} onChange={(e) => setThinkingLevel(e.target.value as ThinkingLevel)}>
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="extra">Extra (xhigh)</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="agy-credits">Số dư AI Credits (USD)</label>
                  <input id="agy-credits" className="input mono" type="number" step="0.5" min="0" value={creditsUsd} onChange={(e) => setCreditsUsd(e.target.value)} />
                </div>
                <div className="field" style={{ justifyContent: 'center', gap: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginTop: 12 }}>
                    <input type="checkbox" checked={overageEnabled} onChange={(e) => setOverageEnabled(e.target.checked)} />
                    <span>Bật AI Credit Overages</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                    <input type="checkbox" checked={cliByokLinked} onChange={(e) => setCliByokLinked(e.target.checked)} />
                    <span>Đã nối Antigravity CLI (<code>agy</code>) qua Proxy</span>
                  </label>
                </div>

                <div className="field full">
                  <label htmlFor="agy-notes">Ghi chú</label>
                  <input id="agy-notes" className="input" placeholder="Ghi chú thêm về tài khoản hoặc giới hạn..." value={notes} onChange={(e) => setNotes(e.target.value)} />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={() => setModalOpen(false)}>Hủy</button>
                <button id="btn-save-antigravity" type="submit" className="btn btn-primary">Lưu tài khoản</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
