import { Camera, FolderHeart, Hospital } from 'lucide-react';

export type NavTab = 'shelf' | 'capture' | 'hospital';

interface BottomNavProps {
  active: NavTab;
  onNavigate: (tab: NavTab) => void;
}

export default function BottomNav({ active, onNavigate }: BottomNavProps) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-[430px] border-t border-slate-200/80 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:border-x md:shadow-[0_-8px_30px_rgba(15,23,42,0.12)] lg:absolute lg:max-w-none lg:border-x-0 lg:shadow-none">
      <nav
        aria-label="主导航"
        className="mx-auto flex h-16 max-w-[430px] items-stretch justify-around px-3"
      >
        <button
          type="button"
          onClick={() => onNavigate('shelf')}
          aria-current={active === 'shelf' ? 'page' : undefined}
          className={`flex min-h-11 flex-1 flex-col items-center justify-center gap-1 text-[11px] ${
            active === 'shelf' ? 'font-semibold text-teal-700' : 'text-slate-500'
          }`}
        >
          <FolderHeart size={21} strokeWidth={active === 'shelf' ? 2.4 : 2} />
          <span>档案架</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('capture')}
          aria-current={active === 'capture' ? 'page' : undefined}
          aria-label="拍一张"
          className="relative flex min-h-11 flex-1 items-end justify-center pb-1.5"
        >
          <span
            className={`absolute -top-4 left-1/2 flex h-14 w-14 -translate-x-1/2 items-center justify-center rounded-full text-white shadow-lg shadow-teal-600/30 ring-4 ring-white transition-colors ${
              active === 'capture' ? 'bg-teal-700' : 'bg-teal-600'
            }`}
          >
            <Camera size={25} strokeWidth={2.2} />
          </span>
          <span
            className={`text-[11px] ${
              active === 'capture' ? 'font-semibold text-teal-700' : 'text-slate-500'
            }`}
          >
            拍一张
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('hospital')}
          aria-current={active === 'hospital' ? 'page' : undefined}
          className={`flex min-h-11 flex-1 flex-col items-center justify-center gap-1 text-[11px] ${
            active === 'hospital' ? 'font-semibold text-teal-700' : 'text-slate-500'
          }`}
        >
          <Hospital size={21} strokeWidth={active === 'hospital' ? 2.4 : 2} />
          <span>去医院</span>
        </button>
      </nav>
    </div>
  );
}
