import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { api, devInitData } from './api';
import { Earn } from './screens/Earn';
import { Games } from './screens/Games';
import { Market } from './screens/Market';
import { Profile } from './screens/Profile';
import { setState, useStore, type Tab } from './store';
import { askWriteAccess, initTelegram, tg } from './tg';
import { Dock } from './ui';
import { TopupSheet } from './Topup';

let booted = false;

async function boot() {
  if (booted) return; // StrictMode runs effects twice in development
  booted = true;
  initTelegram();
  // Deep links: t.me/<bot>?startapp=market opens that tab.
  const start = tg?.initDataUnsafe.start_param ?? new URLSearchParams(location.search).get('startapp');
  if (start && ['earn', 'games', 'market', 'profile'].includes(start)) setState({ tab: start as Tab });

  api
    .config()
    .then((config) => setState({ config }))
    .catch(() => {});

  if (!tg && !devInitData()) {
    setState({ status: 'guest' });
    return;
  }
  try {
    const r = await api.login();
    if (!r) return setState({ status: 'guest' });
    setState({ status: 'ready', user: r.user, balance: r.balance });
    if (r.isNew && r.balance > 0) setState({ lastCredit: { amount: r.balance, at: Date.now() } });
    const me = await api.me();
    setState({ balance: me.balance, adsToday: me.ads.viewsToday });
    // Without this the bot cannot tell the player their gift has arrived.
    if (!me.writeOk && (await askWriteAccess())) api.writeAccess().catch(() => {});
  } catch (e) {
    setState({ status: 'error', error: e instanceof Error ? e.message : 'Не удалось войти' });
  }
}

function App() {
  const tab = useStore((s) => s.tab);
  const status = useStore((s) => s.status);
  const error = useStore((s) => s.error);

  useEffect(() => {
    boot();
  }, []);

  return (
    <>
      {status === 'error' && (
        <div
          className="fixed inset-x-0 top-0 z-40 bg-hot px-4 py-2 text-center text-[13px] font-bold text-white"
          style={{ paddingTop: 'calc(var(--safe-top) + 8px)' }}
          role="alert"
        >
          {error} · <button className="underline" onClick={() => location.reload()}>Обновить</button>
        </div>
      )}
      <main>
        {tab === 'earn' && <Earn />}
        {tab === 'games' && <Games />}
        {tab === 'market' && <Market />}
        {tab === 'profile' && <Profile />}
      </main>
      <Dock />
      <TopupSheet />
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
