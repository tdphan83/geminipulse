import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  BarChart3,
  ExternalLink,
  FlaskConical,
  KeyRound,
  LogIn,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  ScrollText,
  Settings,
  Shield,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { api } from './api';
import { AccountsTab } from './components/AccountsTab';
import { AntigravityTab } from './components/AntigravityTab';
import { LogsTab } from './components/LogsTab';
import { MiniWidget } from './components/MiniWidget';
import { OverviewTab } from './components/OverviewTab';
import { PlaygroundTab } from './components/PlaygroundTab';
import { SettingsTab } from './components/SettingsTab';
import { VirtualKeysTab } from './components/VirtualKeysTab';
import {
  auth,
  getStandaloneUrl,
  isEmbeddedPreview,
  signInWithGoogle,
  signOutUser,
} from './firebase';
import type {
  AntigravityAccountItem,
  AppSettings,
  CurrencyCode,
  GoogleAccountItem,
  ModelPricingItem,
  NavTab,
  OverviewResponse,
  TimeRange,
  VirtualKeyItem,
} from './types';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof BarChart3; group: string }> = [
  { id: 'overview', label: 'Tổng quan', icon: BarChart3, group: 'Giám sát' },
  { id: 'antigravity', label: 'Antigravity Tracker', icon: Sparkles, group: 'Giám sát' },
  { id: 'logs', label: 'Nhật ký Request', icon: ScrollText, group: 'Giám sát' },
  { id: 'accounts', label: 'Tài khoản & Key Pool', icon: KeyRound, group: 'Điều phối Proxy' },
  { id: 'virtual-keys', label: 'Virtual Keys & Code', icon: Shield, group: 'Điều phối Proxy' },
  { id: 'playground', label: 'Playground & Ước tính', icon: FlaskConical, group: 'Công cụ' },
  { id: 'settings', label: 'Bảng giá & Cài đặt', icon: Settings, group: 'Công cụ' },
];

const PAGE_TITLES: Record<NavTab, string> = {
  overview: 'Tổng quan Token & Chi phí',
  antigravity: 'Google Antigravity — Quota & AI Credits',
  accounts: 'Tài khoản Google & API Key Pool',
  'virtual-keys': 'Virtual Keys & Tích hợp Proxy',
  logs: 'Nhật ký Request Real-time',
  playground: 'Playground & Ước tính Chi phí',
  settings: 'Bảng giá Model & Cài đặt hệ thống',
};

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [showOpenBrowserHint, setShowOpenBrowserHint] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [range, setRange] = useState<TimeRange>('7d');
  const [currency, setCurrency] = useState<CurrencyCode>('VND');
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    typeof window !== 'undefined' && window.localStorage.getItem('gp_theme') === 'dark' ? 'dark' : 'light'
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [selectedModel, setSelectedModel] = useState('');

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [antigravityAccounts, setAntigravityAccounts] = useState<AntigravityAccountItem[]>([]);
  const [accounts, setAccounts] = useState<GoogleAccountItem[]>([]);
  const [virtualKeys, setVirtualKeys] = useState<VirtualKeyItem[]>([]);
  const [pricing, setPricing] = useState<ModelPricingItem[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    vnd_exchange_rate: '25450',
    default_currency: 'VND',
    global_monthly_budget_usd: '100',
    cooldown_seconds: '60',
    alert_threshold_pct: '80',
    require_virtual_key: 'true',
  });

  const [loading, setLoading] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3800);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    window.localStorage.setItem('gp_theme', theme);
  }, [theme]);

  // Listen to Firebase Auth state & attach scoped Firestore listeners ONLY when authenticated
  useEffect(() => {
    let unsubSettings: (() => void) | null = null;
    let unsubPricing: (() => void) | null = null;
    let unsubAntigravity: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, (nextUser) => {
      unsubSettings?.();
      unsubPricing?.();
      unsubAntigravity?.();
      unsubSettings = null;
      unsubPricing = null;
      unsubAntigravity = null;

      setUser(nextUser);
      setAuthReady(true);

      if (nextUser) {
        setShowOpenBrowserHint(false);
        unsubSettings = api.subscribeUserSettings(nextUser.uid, (s) => setSettings(s));
        unsubPricing = api.subscribeUserPricing(nextUser.uid, (p) => setPricing(p));
        unsubAntigravity = api.subscribeAntigravityAccounts(nextUser.uid, (list) =>
          setAntigravityAccounts(list)
        );
      } else {
        setAccounts([]);
        setVirtualKeys([]);
        setAntigravityAccounts([]);
      }
    });

    return () => {
      unsubAuth();
      unsubSettings?.();
      unsubPricing?.();
      unsubAntigravity?.();
    };
  }, []);

  const ensureSignedIn = useCallback(async (): Promise<User | null> => {
    if (auth.currentUser) return auth.currentUser;
    const outcome = await signInWithGoogle();
    if (outcome.user) {
      showToast(`Đã đăng nhập: ${outcome.user.email || outcome.user.displayName}`);
      return outcome.user;
    }
    if (outcome.needsExternalBrowser) {
      setShowOpenBrowserHint(true);
    }
    if (outcome.errorMessage) {
      showToast(outcome.errorMessage);
    }
    return null;
  }, [showToast]);

  const loadCoreData = useCallback(async () => {
    if (!authReady) return;
    setLoading(true);
    try {
      if (!user) {
        const preview = await api.getPublicPreview();
        setOverview(preview.overview);
        setPricing(preview.pricing);
        setSettings(preview.settings);
        setRefreshSignal((s) => s + 1);
        return;
      }

      const [ov, accRes, vkRes, prRes, setRes] = await Promise.all([
        api.getOverview({
          range,
          accountId: selectedAccountId || undefined,
          model: selectedModel || undefined,
        }),
        api.getAccounts(),
        api.getVirtualKeys(),
        api.getPricing(),
        api.getSettings(),
      ]);
      setOverview(ov);
      setAccounts(accRes.accounts);
      setVirtualKeys(vkRes.virtualKeys);
      setPricing(prRes.pricing);
      setSettings(setRes.settings);
      setRefreshSignal((s) => s + 1);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể tải dữ liệu');
    } finally {
      setLoading(false);
    }
  }, [authReady, user, range, selectedAccountId, selectedModel, showToast]);

  useEffect(() => {
    loadCoreData();
  }, [loadCoreData]);

  useEffect(() => {
    if (settings.default_currency === 'USD' || settings.default_currency === 'VND') {
      setCurrency(settings.default_currency);
    }
  }, [settings.default_currency]);

  const vndRate = Math.max(1000, Number(settings.vnd_exchange_rate) || 25450);

  async function handleSimulateEvent(forceFailover: boolean) {
    const signedIn = await ensureSignedIn();
    if (!signedIn) return;
    try {
      await api.simulateEvent({ forceFailover });
      showToast(
        forceFailover
          ? 'Đã mô phỏng 1 sự kiện Auto-Failover 429!'
          : 'Đã ghi nhận thêm +1 request real-time!'
      );
      await loadCoreData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi mô phỏng');
    }
  }

  async function handleClearSimulated() {
    const signedIn = await ensureSignedIn();
    if (!signedIn) return;
    if (!window.confirm('Xóa toàn bộ các request log mẫu?')) return;
    await api.clearSimulated(false);
    showToast('Đã xóa tất cả log mẫu.');
    await loadCoreData();
  }

  async function handleSignOut() {
    await signOutUser();
    showToast('Đã đăng xuất.');
  }

  const healthyKeys = overview?.summary.healthyKeys ?? 0;
  const totalKeys = overview?.summary.totalKeys ?? 0;

  const isWidgetMode =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('mode') === 'widget';

  if (isWidgetMode) {
    return (
      <MiniWidget
        user={user}
        theme={theme}
        onSignIn={ensureSignedIn}
        onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
      />
    );
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileMenuOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <div className="brand-mark" aria-hidden="true">
            <Activity size={18} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="brand-name">GeminiPulse</div>
            <div className="brand-sub">Multi-Account Token Proxy</div>
          </div>
          <button
            className="btn btn-icon mobile-menu-btn"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Đóng menu"
          >
            <X size={16} />
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Điều hướng chính">
          {['Giám sát', 'Điều phối Proxy', 'Công cụ'].map((group) => (
            <div key={group}>
              <div className="nav-section-label">{group}</div>
              {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    id={`nav-${item.id}`}
                    className={`nav-item ${activeTab === item.id ? 'active' : ''}`}
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                  >
                    <Icon size={16} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="proxy-status-box">
            <div className="proxy-status-row" style={{ marginBottom: 4 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                <span className={`status-dot ${totalKeys === 0 ? 'warn' : healthyKeys === 0 ? 'err' : ''}`} />
                Gateway Online
              </span>
              <span className="mono" style={{ color: 'var(--text-muted)' }}>
                {healthyKeys}/{totalKeys} Key
              </span>
            </div>
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              /v1 · /v1beta · Proxy Live
            </div>
          </div>
          <a
            href="/?mode=widget"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-sm"
            style={{ textDecoration: 'none', width: '100%' }}
          >
            <ExternalLink size={13} /> Mở chế độ Widget
          </a>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              id="btn-mobile-menu"
              className="btn btn-icon mobile-menu-btn"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Mở menu"
            >
              <Menu size={17} />
            </button>
            <h1 className="page-title">{PAGE_TITLES[activeTab]}</h1>
          </div>

          <div className="topbar-controls">
            {activeTab === 'overview' && (
              <div className="segmented" role="group" aria-label="Khoảng thời gian">
                {([
                  ['24h', '24 giờ'],
                  ['7d', '7 ngày'],
                  ['30d', '30 ngày'],
                  ['all', 'Tất cả'],
                ] as Array<[TimeRange, string]>).map(([val, label]) => (
                  <button
                    key={val}
                    id={`btn-range-${val}`}
                    className={`segmented-btn ${range === val ? 'active' : ''}`}
                    onClick={() => setRange(val)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            <div className="segmented" role="group" aria-label="Tiền tệ hiển thị">
              <button
                id="btn-currency-vnd"
                className={`segmented-btn ${currency === 'VND' ? 'active' : ''}`}
                onClick={() => setCurrency('VND')}
              >
                VND
              </button>
              <button
                id="btn-currency-usd"
                className={`segmented-btn ${currency === 'USD' ? 'active' : ''}`}
                onClick={() => setCurrency('USD')}
              >
                USD
              </button>
            </div>

            <button
              id="btn-global-refresh"
              className="btn btn-icon"
              onClick={loadCoreData}
              disabled={loading}
              title="Làm mới dữ liệu"
              aria-label="Làm mới dữ liệu"
            >
              <RefreshCw size={15} />
            </button>

            <button
              id="btn-theme-toggle"
              className="btn btn-icon"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              title={theme === 'light' ? 'Chuyển giao diện tối' : 'Chuyển giao diện sáng'}
              aria-label="Đổi giao diện sáng/tối"
            >
              {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
            </button>

            {user ? (
              <button
                id="btn-sign-out"
                className="btn btn-sm"
                onClick={handleSignOut}
                title={`Đang đăng nhập: ${user.email || user.displayName}`}
              >
                <LogOut size={14} /> {user.email?.split('@')[0] || 'Đăng xuất'}
              </button>
            ) : (
              <button
                id="btn-google-signin"
                className="btn btn-sm btn-primary"
                onClick={ensureSignedIn}
              >
                <LogIn size={14} /> Đăng nhập với Google
              </button>
            )}
          </div>
        </header>

        <main className="content-wrap">
          {!user && authReady && (
            <div className="banner info">
              <div>
                <strong>Chế độ xem trước trực tiếp</strong> — Đăng nhập bằng tài khoản Google để quản lý các tài khoản API, mã hóa khóa riêng và lưu lịch sử token lâu dài.
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn btn-sm btn-primary" onClick={ensureSignedIn}>
                  <LogIn size={13} /> Sign in with Google
                </button>
                {(showOpenBrowserHint || isEmbeddedPreview()) && (
                  <a
                    href={getStandaloneUrl()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-sm"
                    style={{ textDecoration: 'none' }}
                  >
                    <ExternalLink size={13} /> Open in Browser to Sign In
                  </a>
                )}
              </div>
            </div>
          )}

          {activeTab === 'overview' && (
            <OverviewTab
              data={overview}
              loading={loading}
              currency={currency}
              vndRate={vndRate}
              selectedAccountId={selectedAccountId}
              selectedModel={selectedModel}
              onSelectAccount={setSelectedAccountId}
              onSelectModel={setSelectedModel}
              onSimulateEvent={handleSimulateEvent}
              onClearSimulated={handleClearSimulated}
            />
          )}

          {activeTab === 'antigravity' && (
            <AntigravityTab
              user={user}
              accounts={antigravityAccounts}
              currency={currency}
              vndRate={vndRate}
              onEnsureAuth={ensureSignedIn}
              onToast={showToast}
            />
          )}

          {activeTab === 'accounts' && (
            <AccountsTab
              accounts={accounts}
              currency={currency}
              vndRate={vndRate}
              onEnsureAuth={ensureSignedIn}
              onRefresh={loadCoreData}
              onToast={showToast}
            />
          )}

          {activeTab === 'virtual-keys' && (
            <VirtualKeysTab
              virtualKeys={virtualKeys}
              accounts={accounts}
              currency={currency}
              vndRate={vndRate}
              onEnsureAuth={ensureSignedIn}
              onRefresh={loadCoreData}
              onToast={showToast}
            />
          )}

          {activeTab === 'logs' && (
            <LogsTab
              user={user}
              accounts={accounts}
              currency={currency}
              vndRate={vndRate}
              refreshSignal={refreshSignal}
              onSignIn={ensureSignedIn}
              onToast={showToast}
            />
          )}

          {activeTab === 'playground' && (
            <PlaygroundTab
              virtualKeys={virtualKeys}
              pricing={pricing}
              currency={currency}
              vndRate={vndRate}
              onEnsureAuth={ensureSignedIn}
              onRefreshAll={loadCoreData}
              onToast={showToast}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsTab
              settings={settings}
              pricing={pricing}
              onEnsureAuth={ensureSignedIn}
              onRefreshAll={loadCoreData}
              onToast={showToast}
            />
          )}
        </main>
      </div>

      {toast && (
        <div className="toast" role="status">
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}

export default App;
