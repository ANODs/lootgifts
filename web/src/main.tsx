import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { FREE_CASE_ID } from '@lootgifts/shared/freecase';
import { api, devInitData } from './api';
import { Earn } from './screens/Earn';
import { Games } from './screens/Games';
import { Market } from './screens/Market';
import { Profile } from './screens/Profile';
import { setState, useStore, type Game, type Tab } from './store';
import { askWriteAccess, initTelegram, installTapHaptics, tg } from './tg';
import { unlockAudio } from './sound';
import { Canvas, Dock, GamePage, Page, TopBar } from './shell';
import { Cases } from './screens/Cases';
import { CasePage } from './screens/CasePage';
import { CaseBuilder } from './screens/CaseBuilder';
import { TopupSheet } from './Topup';
import { Honeypot } from './screens/Honeypot';
import { Poker } from './screens/Poker';
import { Roulette } from './screens/Roulette';
import { Crash } from './screens/Crash';
import { Chart } from './screens/Chart';
import { Mines } from './screens/Mines';
import { Plinko } from './screens/Plinko';
import { Slots } from './screens/Slots';
import { Pile } from './screens/Pile';

let booted = false;

async function boot() {
  if (booted) return; // StrictMode runs effects twice in development
  booted = true;
  initTelegram();
  installTapHaptics();
  unlockAudio();
  // Deep links: t.me/<bot>?startapp=market opens that tab.
  const start = tg?.initDataUnsafe.start_param ?? new URLSearchParams(location.search).get('startapp');
  if (start && ['earn', 'games', 'cases', 'market', 'profile'].includes(start)) setState({ tab: start as Tab });
  if (start?.startsWith('case_')) setState({ tab: 'cases', openCase: { id: start.slice(5), name: 'Кейс' } });
  if (start && ['pile', 'roulette', 'honeypot', 'crash', 'chart', 'mines', 'plinko', 'slots', 'poker'].includes(start)) {
    setState({ tab: 'games', game: start as Game });
  }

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
    // An invite link, and anyone's first visit, lands on the free case: a new player has an opening in hand.
    if (r.isNew || start?.startsWith('ref_')) setState({ tab: 'cases', openCase: { id: FREE_CASE_ID, name: 'Бесплатный кейс' } });
    const me = await api.me();
    setState({ balance: me.balance, adsToday: me.ads.viewsToday, tasksToday: me.tasksToday ?? 0 });
    // Without this the bot cannot tell the player their gift has arrived.
    if (!me.writeOk && (await askWriteAccess())) api.writeAccess().catch(() => {});
  } catch (e) {
    setState({ status: 'error', error: e instanceof Error ? e.message : 'Не удалось войти' });
  }
}

function BuilderPage() {
  const builder = useStore((s) => s.builder);
  return <Page value={builder ? true : null} z={21} onClose={() => setState({ builder: false })} render={() => <CaseBuilder />} />;
}

function OpenCasePage() {
  const openCase = useStore((s) => s.openCase);
  return <Page value={openCase?.id ?? null} z={22} onClose={() => setState({ openCase: null })} render={(id) => <CasePage key={id} id={id} />} />;
}

function App() {
  const status = useStore((s) => s.status);
  const error = useStore((s) => s.error);

  useEffect(() => {
    boot();
  }, []);

  return (
    <>
      <Canvas panels={{ earn: <Earn />, games: <Games />, cases: <Cases />, market: <Market />, profile: <Profile /> }} />
      <GamePage
        render={(g) =>
          g === 'pile' ? (
            <Pile />
          ) : g === 'roulette' ? (
            <Roulette />
          ) : g === 'honeypot' ? (
            <Honeypot />
          ) : g === 'crash' ? (
            <Crash />
          ) : g === 'chart' ? (
            <Chart />
          ) : g === 'mines' ? (
            <Mines />
          ) : g === 'slots' ? (
            <Slots />
          ) : g === 'plinko' ? (
            <Plinko />
          ) : (
            <Poker />
          )
        }
      />
      <BuilderPage />
      <OpenCasePage />
      <TopBar />
      <Dock />
      <TopupSheet />
      {status === 'error' && (
        <div
          className="fixed inset-x-0 top-0 z-50 bg-hot px-4 py-2 text-center text-[13px] font-bold text-white"
          style={{ paddingTop: 'calc(var(--safe-top) + 8px)' }}
          role="alert"
        >
          {error} · <button className="underline" onClick={() => location.reload()}>Обновить</button>
        </div>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
