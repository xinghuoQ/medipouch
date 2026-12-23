import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, Hammer } from 'lucide-react';
import BottomNav, { type NavTab } from './components/BottomNav';
import EnginePerspective from './components/EnginePerspective';
import ShelfHome from './pages/ShelfHome';
import PouchDetail from './pages/PouchDetail';
import CaptureFlow from './pages/CaptureFlow';
import HospitalHub from './pages/HospitalHub';
import { db } from './db/dexieDb';
import { seedDemoData } from './data/demoSeed';
import type { CaptureDocType } from './services/aiClient';
import type { MemberPouch } from './types';

type View =
  | { name: 'shelf' }
  | { name: 'detail'; memberId: string }
  | { name: 'capture'; docType?: CaptureDocType; memberId?: string }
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
  const [view, setView] = useState<View>({ name: 'shelf' });
  const [focusMemberId, setFocusMemberId] = useState('m_dad');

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
      if (cancelled) return;
      await loadMembers();
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [loadMembers]);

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

  const focusMember =
    members.find((member) => member.id === focusMemberId) ?? null;

  return (
    <div className="lg:flex lg:min-h-dvh lg:items-start lg:justify-center lg:gap-6 lg:bg-slate-100/80 lg:px-4 lg:py-6">
      <div className="relative mx-auto min-h-dvh w-full max-w-[430px] md:shadow-[0_0_40px_rgba(15,23,42,0.10)] md:ring-1 md:ring-slate-200/60 lg:mx-0 lg:h-[calc(100dvh-3rem)] lg:min-h-0 lg:overflow-hidden lg:rounded-[28px] lg:bg-white lg:shadow-[0_16px_60px_rgba(15,23,42,0.16)] lg:ring-slate-300/70">
      <div className="lg:h-full lg:overflow-y-auto">
      {view.name === 'shelf' && (
        <ShelfHome
          members={members}
          ready={ready}
          onOpenPouch={(memberId) => {
            setFocusMemberId(memberId);
            setView({ name: 'detail', memberId });
          }}
          onMembersChanged={loadMembers}
          onOpenCapture={(docType, memberId) => {
            const targetId = memberId ?? focusMemberId;
            setFocusMemberId(targetId);
            setView({ name: 'capture', docType, memberId: targetId });
          }}
          onOpenReconcile={(memberId) => {
            setFocusMemberId(memberId);
            setView({ name: 'hospital', memberId });
          }}
          onMemberChange={setFocusMemberId}
        />
      )}

      {view.name === 'detail' &&
        (activeMember ? (
          <PouchDetail
            member={activeMember}
            onBack={() => setView({ name: 'shelf' })}
            onOpenCapture={(docType, memberId) => {
              const targetId = memberId ?? activeMember.id;
              setFocusMemberId(targetId);
              setView({
                name: 'capture',
                docType,
                memberId: targetId,
              });
            }}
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
          initialDocType={view.docType}
          initialMemberId={view.memberId}
          onBack={() => setView({ name: 'shelf' })}
          onSaved={(memberId) => {
            setFocusMemberId(memberId);
            setView({ name: 'detail', memberId });
          }}
          onMemberChange={setFocusMemberId}
        />
      )}

      {view.name === 'hospital' && (
        <HospitalHub
          members={members}
          initialMemberId={view.memberId}
          onMemberChange={setFocusMemberId}
        />
      )}
      </div>

      {showNav && <BottomNav active={navTab} onNavigate={handleNavigate} />}
      </div>

      <div className="hidden lg:block lg:w-[440px] lg:shrink-0 lg:[&>[data-engine-panel]]:w-[440px]">
        <EnginePerspective member={focusMember} />
      </div>
    </div>
  );
}
