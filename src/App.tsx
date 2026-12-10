import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, Hammer } from 'lucide-react';
import BottomNav, { type NavTab } from './components/BottomNav';
import ShelfHome from './pages/ShelfHome';
import PouchDetail from './pages/PouchDetail';
import CaptureFlow from './pages/CaptureFlow';
import HospitalHub from './pages/HospitalHub';
import { db } from './db/dexieDb';
import { seedDemoData } from './data/demoSeed';
import type { MemberPouch } from './types';

type View =
  | { name: 'shelf' }
  | { name: 'detail'; memberId: string }
  | { name: 'capture'; demo?: 'duplicate_drug' | 'lab_report' }
  | { name: 'hospital'; memberId?: string };

const DEMO_ORDER = ['m_dad', 'm_mom', 'm_baby', 'm_me'];

function PlaceholderView({
  title,
  hint,
  onBack,
}: {
  title: string;
  hint: string;
  onBack: () => void;
}) {
  return (
    <main className="mx-auto min-h-dvh w-full max-w-[430px] px-4 pb-28 pt-2">
      <header className="flex h-11 items-center gap-1">
        <button
          type="button"
          onClick={onBack}
          aria-label="返回档案架"
          className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-600 active:bg-slate-100"
        >
          <ChevronLeft size={22} />
        </button>
        <h1 className="truncate text-lg font-bold text-slate-900">{title}</h1>
      </header>
      <div className="mt-8 rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-slate-200/70">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
          <Hammer size={22} />
        </span>
        <p className="mt-3 text-sm text-slate-600">{hint}</p>
        <p className="mt-1 text-[11px] text-slate-400">该视图将由后续模块接入</p>
      </div>
    </main>
  );
}

export default function App() {
  const [members, setMembers] = useState<MemberPouch[]>([]);
  const [ready, setReady] = useState(false);
  const [elderMode, setElderMode] = useState(false);
  const [unlockedIds, setUnlockedIds] = useState<string[]>([]);
  const [view, setView] = useState<View>({ name: 'shelf' });

  const loadMembers = useCallback(async () => {
    const list = await db.members.toArray();
    list.sort((a, b) => {
      const aIndex = DEMO_ORDER.indexOf(a.id);
      const bIndex = DEMO_ORDER.indexOf(b.id);
      const aRank = aIndex === -1 ? DEMO_ORDER.length : aIndex;
      const bRank = bIndex === -1 ? DEMO_ORDER.length : bIndex;
      if (aRank !== bRank) return aRank - bRank;
      return a.id.localeCompare(b.id);
    });
    setMembers(list);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await seedDemoData();
      const setting = await db.appSettings.get('elderMode');
      if (cancelled) return;
      setElderMode(setting?.value === '1');
      await loadMembers();
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [loadMembers]);

  const toggleElder = useCallback(() => {
    setElderMode((prev) => {
      const next = !prev;
      void db.appSettings.put({
        key: 'elderMode',
        value: next ? '1' : '0',
      });
      return next;
    });
  }, []);

  const unlockMember = useCallback((memberId: string) => {
    setUnlockedIds((prev) =>
      prev.includes(memberId) ? prev : [...prev, memberId],
    );
  }, []);

  const showNav =
    view.name === 'shelf' ||
    view.name === 'capture' ||
    view.name === 'hospital';
  const navTab: NavTab =
    view.name === 'capture'
      ? 'capture'
      : view.name === 'hospital'
        ? 'hospital'
        : 'shelf';

  const handleNavigate = (tab: NavTab) => {
    if (tab === 'shelf') setView({ name: 'shelf' });
    else if (tab === 'capture') setView({ name: 'capture' });
    else setView({ name: 'hospital' });
  };

  const activeMember =
    view.name === 'detail' || view.name === 'hospital'
      ? members.find((member) => member.id === view.memberId)
      : undefined;

  return (
    <>
      <div className="mx-auto min-h-dvh w-full max-w-[430px] md:shadow-[0_0_40px_rgba(15,23,42,0.10)] md:ring-1 md:ring-slate-200/60">
      {view.name === 'shelf' && (
        <ShelfHome
          members={members}
          ready={ready}
          elderMode={elderMode}
          onToggleElder={toggleElder}
          unlockedIds={unlockedIds}
          onUnlock={unlockMember}
          onOpenPouch={(memberId) => setView({ name: 'detail', memberId })}
          onOpenCaptureDemo={(demo) => setView({ name: 'capture', demo })}
          onOpenHospital={(memberId) => setView({ name: 'hospital', memberId })}
          onMembersChanged={loadMembers}
        />
      )}

      {view.name === 'detail' &&
        (activeMember ? (
          <PouchDetail
            member={activeMember}
            elderMode={elderMode}
            onBack={() => setView({ name: 'shelf' })}
            onOpenIce={() =>
              setView({ name: 'hospital', memberId: activeMember.id })
            }
          />
        ) : (
          <PlaceholderView
            title="档案详情"
            hint="未找到该档案袋，可能已被删除"
            onBack={() => setView({ name: 'shelf' })}
          />
        ))}

      {view.name === 'capture' && (
        <CaptureFlow
          members={members}
          initialDemo={view.demo}
          onBack={() => setView({ name: 'shelf' })}
          onSaved={(memberId) => setView({ name: 'detail', memberId })}
        />
      )}

      {view.name === 'hospital' && (
        <HospitalHub
          members={members}
          initialMemberId={view.memberId}
          unlockedIds={unlockedIds}
          onUnlock={unlockMember}
          onMembersChanged={loadMembers}
        />
      )}
      </div>

      {showNav && <BottomNav active={navTab} onNavigate={handleNavigate} />}
    </>
  );
}
