import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  HeartPulse,
  ImageDown,
  LockKeyhole,
  ShieldCheck,
} from 'lucide-react';
import { toPng } from 'html-to-image';
import IceCardOverlay from '../components/IceCardOverlay';
import PinModal from '../components/PinModal';
import FollowUpSummaryCard, {
  SCENE_LABELS,
} from '../components/FollowUpSummaryCard';
import { resolveDefaultScene } from '../engine/snapshotBuilder';
import { db } from '../db/dexieDb';
import type {
  FeverMedLog,
  FollowUpPhoto,
  FollowUpScene,
  LabRecord,
  MedicationRecord,
  MemberPouch,
  SymptomRecord,
  VaccineRecord,
  VisitRecord,
} from '../types';

interface HospitalHubProps {
  members: MemberPouch[];
  initialMemberId?: string;
  unlockedIds: string[];
  onUnlock: (memberId: string) => void;
  onMemberChange?: (memberId: string) => void;
}

const THEME_PILL: Record<MemberPouch['themeColor'], string> = {
  amber: 'bg-amber-50 text-amber-900 ring-amber-200',
  mint: 'bg-emerald-50 text-emerald-900 ring-emerald-200',
  sky: 'bg-sky-50 text-sky-900 ring-sky-200',
  yellow: 'bg-yellow-50 text-yellow-900 ring-yellow-200',
  slate: 'bg-slate-50 text-slate-700 ring-slate-200',
};

const THEME_DOT: Record<MemberPouch['themeColor'], string> = {
  amber: 'bg-amber-400',
  mint: 'bg-emerald-400',
  sky: 'bg-sky-400',
  yellow: 'bg-yellow-400',
  slate: 'bg-slate-400',
};

const SCENES: FollowUpScene[] = ['general', 'pediatric', 'dermatology'];

function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

export default function HospitalHub({
  members,
  initialMemberId,
  unlockedIds,
  onUnlock,
  onMemberChange,
}: HospitalHubProps) {
  const [selectedId, setSelectedId] = useState(initialMemberId ?? '');
  const [labs, setLabs] = useState<LabRecord[]>([]);
  const [meds, setMeds] = useState<MedicationRecord[]>([]);
  const [symptoms, setSymptoms] = useState<SymptomRecord[]>([]);
  const [visits, setVisits] = useState<VisitRecord[]>([]);
  const [photos, setPhotos] = useState<FollowUpPhoto[]>([]);
  const [feverLogs, setFeverLogs] = useState<FeverMedLog[]>([]);
  const [vaccines, setVaccines] = useState<VaccineRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [dataVersion, setDataVersion] = useState(0);
  const [scene, setScene] = useState<FollowUpScene>('general');
  const [pinOpen, setPinOpen] = useState(false);
  const [iceOpen, setIceOpen] = useState(false);

  const [exporting, setExporting] = useState(false);
  const [pngBusy, setPngBusy] = useState(false);
  const [pngNotice, setPngNotice] = useState('');
  const [pngError, setPngError] = useState('');
  const summaryRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (members.length === 0) return;
    setSelectedId((current) => {
      if (current && members.some((member) => member.id === current)) {
        return current;
      }
      if (
        initialMemberId &&
        members.some((member) => member.id === initialMemberId)
      ) {
        return initialMemberId;
      }
      return members[0].id;
    });
  }, [members, initialMemberId]);

  const member = useMemo(
    () => members.find((item) => item.id === selectedId) ?? null,
    [members, selectedId],
  );
  const isLocked = member
    ? Boolean(member.pinHash) && !unlockedIds.includes(member.id)
    : false;

  useEffect(() => {
    if (selectedId) onMemberChange?.(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // 成员切换：场景自动回到默认（<14 儿科，否则通用/慢病）
  useEffect(() => {
    if (!member) return;
    setScene(resolveDefaultScene(new Date().getFullYear() - member.birthYear));
  }, [member?.id, member?.birthYear]);

  useEffect(() => {
    const memberId = member?.id;
    if (!memberId || isLocked) {
      setLabs([]);
      setMeds([]);
      setSymptoms([]);
      setVisits([]);
      setPhotos([]);
      setFeverLogs([]);
      setVaccines([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    (async () => {
      const [
        labList,
        medList,
        symptomList,
        visitList,
        photoList,
        feverLogList,
        vaccineList,
      ] = await Promise.all([
        db.labRecords.where('memberId').equals(memberId).toArray(),
        db.medications.where('memberId').equals(memberId).toArray(),
        db.symptoms.where('memberId').equals(memberId).toArray(),
        db.visits.where('memberId').equals(memberId).toArray(),
        db.followUpPhotos.where('memberId').equals(memberId).toArray(),
        db.feverMedLogs.where('memberId').equals(memberId).toArray(),
        db.vaccines.where('memberId').equals(memberId).toArray(),
      ]);
      if (cancelled) return;
      setLabs(labList);
      setMeds(medList);
      setSymptoms(symptomList);
      setVisits(visitList);
      setPhotos(photoList);
      setFeverLogs(feverLogList);
      setVaccines(vaccineList);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [member?.id, isLocked, dataVersion]);

  useEffect(() => {
    setPngNotice('');
    setPngError('');
  }, [selectedId]);

  const handleSavePng = async () => {
    const node = summaryRef.current;
    if (!node || !member) return;
    setPngBusy(true);
    setPngError('');
    setPngNotice('');
    setExporting(true);
    try {
      // 等待导出模式渲染完成（交互控件转纯文本、空 06 模块隐藏）
      await new Promise((resolve) => setTimeout(resolve, 80));
      const dataUrl = await toPng(node, {
        pixelRatio: 2,
        backgroundColor: '#ffffff',
        cacheBust: true,
      });
      const anchor = document.createElement('a');
      anchor.href = dataUrl;
      anchor.download = `复诊病情摘要_${member.name}_${todayIso()}.png`;
      anchor.click();
      setPngNotice('高清长图已生成并开始下载');
    } catch {
      setPngError('长图生成失败，请稍后重试');
    } finally {
      setExporting(false);
      setPngBusy(false);
    }
  };

  return (
    <main className="mx-auto min-h-dvh w-full max-w-[430px] px-4 pb-28 pt-2">
      <header>
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-lg font-bold text-slate-900">去医院</h1>
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-teal-50 px-2 py-1 text-[10px] font-medium text-teal-700 ring-1 ring-teal-100">
            <ShieldCheck size={12} />
            本机本地数据
          </span>
        </div>
        <p className="mt-0.5 text-[11px] leading-4 text-slate-500">
          仅作健康信息整理与科普，不构成临床诊断或处方建议
        </p>
      </header>

      {members.length === 0 ? (
        <p className="mt-8 text-center text-sm text-slate-400">
          正在读取本机档案…
        </p>
      ) : (
        <>
          <div className="-mx-4 mt-2 overflow-x-auto px-4 pb-1">
            <div className="flex w-max gap-2">
              {members.map((item) => {
                const locked =
                  Boolean(item.pinHash) && !unlockedIds.includes(item.id);
                const active = item.id === selectedId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    aria-current={active ? 'true' : undefined}
                    data-member-pill={item.id}
                    className={`flex h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium ring-1 transition-colors ${
                      active
                        ? 'bg-teal-600 text-white ring-teal-600 shadow-sm'
                        : `${THEME_PILL[item.themeColor]} active:bg-white`
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${THEME_DOT[item.themeColor]} ${
                        active ? 'ring-2 ring-white/90' : ''
                      }`}
                    />
                    {item.name}
                    {locked && (
                      <LockKeyhole
                        size={12}
                        className={active ? 'text-white/80' : 'text-slate-500'}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {member && isLocked ? (
            <section className="mt-4 rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-slate-200/70">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                <LockKeyhole size={22} />
              </span>
              <p className="mt-3 text-sm font-semibold text-slate-900">
                「{member.name}」档案已锁定
              </p>
              <p className="mt-1 text-[11px] leading-5 text-slate-500">
                解锁后可查看复诊病情摘要与 ICE 急救卡
              </p>
              <button
                type="button"
                onClick={() => setPinOpen(true)}
                className="mt-3 h-11 rounded-xl bg-teal-600 px-4 text-sm font-medium text-white active:bg-teal-700"
              >
                输入 PIN 解锁
              </button>
            </section>
          ) : member ? (
            <section className="mt-2">
              <div className="flex items-end justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    复诊病情摘要
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    8 模块结构化 · 30 秒向医生说明关键信息
                  </p>
                </div>
                <span className="rounded-full bg-red-50 px-2 py-1 text-[10px] font-medium text-red-600 ring-1 ring-red-100">
                  就诊前打开
                </span>
              </div>

              <div
                className="mt-2 grid grid-cols-3 gap-1.5"
                role="tablist"
                aria-label="复诊场景切换"
              >
                {SCENES.map((item) => (
                  <button
                    key={item}
                    type="button"
                    role="tab"
                    aria-selected={scene === item}
                    data-scene-btn={item}
                    onClick={() => setScene(item)}
                    className={`flex h-11 items-center justify-center rounded-xl px-1 text-[11px] font-semibold ring-1 transition-colors ${
                      scene === item
                        ? 'bg-teal-600 text-white ring-teal-600 shadow-sm'
                        : 'bg-white text-slate-600 ring-slate-200 active:bg-slate-50'
                    }`}
                  >
                    {SCENE_LABELS[item]}
                  </button>
                ))}
              </div>

              <div className="mt-2 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleSavePng()}
                  disabled={pngBusy || loading}
                  data-png-export
                  className="flex h-12 items-center justify-center gap-1.5 rounded-2xl bg-teal-600 text-xs font-semibold text-white shadow-sm active:bg-teal-700 disabled:opacity-60"
                >
                  <ImageDown size={17} />
                  {pngBusy ? '正在生成…' : '保存高清复诊长图'}
                </button>
                <button
                  type="button"
                  onClick={() => setIceOpen(true)}
                  disabled={loading}
                  data-open-ice
                  className="flex h-12 items-center justify-center gap-1.5 rounded-2xl bg-red-600 text-xs font-semibold text-white shadow-sm shadow-red-600/30 active:bg-red-700 disabled:opacity-60"
                >
                  <HeartPulse size={17} />
                  ICE 急救卡（离线）
                </button>
              </div>
              {pngNotice && (
                <p className="mt-2 flex items-center justify-center gap-1 text-center text-xs text-emerald-600">
                  <CheckCircle2 size={13} />
                  {pngNotice}
                </p>
              )}
              {pngError && (
                <p className="mt-2 flex items-center justify-center gap-1 text-center text-xs text-red-600">
                  <AlertTriangle size={13} />
                  {pngError}
                </p>
              )}

              {loading ? (
                <p className="mt-3 rounded-2xl bg-white p-6 text-center text-sm text-slate-400 shadow-sm ring-1 ring-slate-200/70">
                  正在读取本地档案…
                </p>
              ) : (
                <div className="mt-2">
                  <FollowUpSummaryCard
                    member={member}
                    labs={labs}
                    meds={meds}
                    visits={visits}
                    symptoms={symptoms}
                    photos={photos}
                    feverLogs={feverLogs}
                    vaccines={vaccines}
                    scene={scene}
                    exporting={exporting}
                    exportRef={summaryRef}
                    onPhotosChanged={() => setDataVersion((version) => version + 1)}
                  />
                </div>
              )}
            </section>
          ) : null}
        </>
      )}

      {member && iceOpen && !isLocked && (
        <IceCardOverlay
          member={member}
          medications={meds}
          onClose={() => setIceOpen(false)}
        />
      )}

      {member && (
        <PinModal
          open={pinOpen}
          memberName={member.name}
          pinHash={member.pinHash ?? ''}
          demoHint={Boolean(member.isDemo)}
          onClose={() => setPinOpen(false)}
          onSuccess={() => {
            onUnlock(member.id);
            setPinOpen(false);
          }}
        />
      )}
    </main>
  );
}