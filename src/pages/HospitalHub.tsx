import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  HeartPulse,
  ImageDown,
  ShieldCheck,
  X,
} from 'lucide-react';
import { toPng } from 'html-to-image';
import IceCardOverlay from '../components/IceCardOverlay';
import FollowUpSummaryCard from '../components/FollowUpSummaryCard';
import MedReconciliationCard from '../components/MedReconciliationCard';
import { deriveMedDiscrepancies } from '../engine/reconcileEngine';
import FollowUpEditDrawer, {
  EMPTY_FOLLOW_UP_DRAFT,
  type FollowUpEditDraft,
} from '../components/FollowUpEditDrawer';
import {
  FOLLOW_UP_APPEAL_OPTIONS,
  resolveDefaultScene,
} from '../engine/snapshotBuilder';
import { db } from '../db/dexieDb';
import type {
  FeverMedLog,
  FollowUpPhoto,
  FollowUpScene,
  LabRecord,
  MedicationRecord,
  MedReconciliationRecord,
  MemberPouch,
  SymptomRecord,
  VaccineRecord,
  VisitRecord,
} from '../types';

interface HospitalHubProps {
  members: MemberPouch[];
  initialMemberId?: string;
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

function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

export default function HospitalHub({
  members,
  initialMemberId,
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
  const [reconRecords, setReconRecords] = useState<MedReconciliationRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [dataVersion, setDataVersion] = useState(0);
  const [draft, setDraft] = useState<FollowUpEditDraft>(EMPTY_FOLLOW_UP_DRAFT);
  const [editOpen, setEditOpen] = useState(false);
  const [iceOpen, setIceOpen] = useState(false);

  const [exporting, setExporting] = useState(false);
  const [pngBusy, setPngBusy] = useState(false);
  const [pngNotice, setPngNotice] = useState('');
  const [pngError, setPngError] = useState('');
  const [pngPreview, setPngPreview] = useState<string | null>(null);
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

  useEffect(() => {
    if (selectedId) onMemberChange?.(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // V5-M1：单一统一摘要按成员年龄自动适配（<14 儿科天蓝，否则医疗青绿），无手动场景按钮
  const scene: FollowUpScene = member
    ? resolveDefaultScene(new Date().getFullYear() - member.birthYear)
    : 'general';

  // V6-M2：确定性推导用药差异对（只读原始记录，确认态来自 medReconciliations）
  const reconPairs = useMemo(
    () =>
      member
        ? deriveMedDiscrepancies(meds, visits, reconRecords, member.id)
        : [],
    [member, meds, visits, reconRecords],
  );

  // 成员切换：编辑草稿与抽屉状态复位
  useEffect(() => {
    setDraft(EMPTY_FOLLOW_UP_DRAFT);
    setEditOpen(false);
  }, [member?.id]);

  // P0-4：复诊诉求草稿从本地库恢复（此前仅存组件内存，切成员/刷新即丢，且不进备份）
  useEffect(() => {
    const memberId = member?.id;
    if (!memberId) return;
    let cancelled = false;
    (async () => {
      const record = await db.followUpDrafts.get(memberId);
      if (cancelled || !record) return;
      setDraft({
        chiefOverride: record.chiefOverride ?? '',
        appeals: record.appeals ?? [],
        customAppeal: record.customAppeal ?? '',
        dermRegions: record.dermRegions ?? [],
        dermSymptoms: record.dermSymptoms ?? [],
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [member?.id, dataVersion]);

  // P0-4：草稿每次编辑即落库（memberId 主键），刷新/切成员/加密备份恢复后不丢
  const handleDraftChange = (next: FollowUpEditDraft) => {
    setDraft(next);
    const memberId = member?.id;
    if (!memberId) return;
    void db.followUpDrafts.put({
      memberId,
      chiefOverride: next.chiefOverride || undefined,
      appeals: next.appeals,
      customAppeal: next.customAppeal || undefined,
      dermRegions: next.dermRegions,
      dermSymptoms: next.dermSymptoms,
      updatedAt: new Date().toISOString(),
    });
  };

  useEffect(() => {
    const memberId = member?.id;
    if (!memberId) {
      setLabs([]);
      setMeds([]);
      setSymptoms([]);
      setVisits([]);
      setPhotos([]);
      setFeverLogs([]);
      setVaccines([]);
      setReconRecords([]);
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
        reconList,
      ] = await Promise.all([
        db.labRecords.where('memberId').equals(memberId).toArray(),
        db.medications.where('memberId').equals(memberId).toArray(),
        db.symptoms.where('memberId').equals(memberId).toArray(),
        db.visits.where('memberId').equals(memberId).toArray(),
        db.followUpPhotos.where('memberId').equals(memberId).toArray(),
        db.feverMedLogs.where('memberId').equals(memberId).toArray(),
        db.vaccines.where('memberId').equals(memberId).toArray(),
        db.medReconciliations.where('memberId').equals(memberId).toArray(),
      ]);
      if (cancelled) return;
      setLabs(labList);
      setMeds(medList);
      setSymptoms(symptomList);
      setVisits(visitList);
      setPhotos(photoList);
      setFeverLogs(feverLogList);
      setVaccines(vaccineList);
      setReconRecords(reconList);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [member?.id, dataVersion]);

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
      // 微信内置浏览器会拦截 <a download>：同时给出长图预览，供长按保存到相册。
      setPngPreview(dataUrl);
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
        <p className="mt-1 text-[11px] leading-4 text-slate-600">
          进诊室给医生看的一页交接图 · 把长期病历压缩成 10 秒能读懂的摘要，先对清「买过 ≠ 在吃」
        </p>
      </header>

      {members.length === 0 ? (
        <p className="mt-8 text-center text-sm text-slate-400">
          正在读取本机档案…
        </p>
      ) : (
        <>
          <div className="-mx-4 mt-3 mb-3 overflow-x-auto px-4 no-scrollbar">
            <div className="flex items-center gap-2 overflow-x-auto py-1.5 px-0.5 no-scrollbar">
              {members.map((item) => {
                const active = item.id === selectedId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    aria-current={active ? 'true' : undefined}
                    data-member-pill={item.id}
                    className={`flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-xs font-medium ring-1 transition-colors ${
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
                  </button>
                );
              })}
            </div>
          </div>

          {member && !loading && reconPairs.length > 0 && (
            <>
              <p className="mb-1 text-[11px] font-medium text-slate-500">
                ① 复诊前先对清这笔药
              </p>
              <MedReconciliationCard
                pairs={reconPairs}
                onConfirmed={() => setDataVersion((version) => version + 1)}
              />
            </>
          )}

          {member ? (
            <section className="mt-2">
              <div className="flex items-end justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    复诊病情摘要
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    结构化临床摘要 · 30 秒向医生说明关键信息
                  </p>
                </div>
                <span className="rounded-full bg-red-50 px-2 py-1 text-[10px] font-medium text-red-600 ring-1 ring-red-100">
                  就诊前打开
                </span>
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
                  <p className="mb-1 text-[11px] font-medium text-slate-500">
                    ② 以下内容将合成一张长图，进诊室直接递给医生
                  </p>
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
                    reconciliations={reconPairs}
                    exporting={exporting}
                    exportRef={summaryRef}
                    draft={draft}
                    onEdit={() => setEditOpen(true)}
                  />
                </div>
              )}
            </section>
          ) : null}
        </>
      )}

      {member && editOpen && (
        <FollowUpEditDrawer
          member={member}
          draft={draft}
          appealOptions={[...FOLLOW_UP_APPEAL_OPTIONS]}
          photos={photos}
          onChange={handleDraftChange}
          onPhotosChanged={() => setDataVersion((version) => version + 1)}
          onClose={() => setEditOpen(false)}
        />
      )}

      {member && iceOpen && (
        <IceCardOverlay
          member={member}
          medications={meds}
          onClose={() => setIceOpen(false)}
        />
      )}

      {pngPreview && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-slate-900/80 backdrop-blur-sm"
          data-png-preview
          onClick={() => setPngPreview(null)}
        >
          <div className="flex shrink-0 items-center justify-between gap-3 px-4 pb-2 pt-3">
            <p className="text-xs leading-4 text-white/90">
              手机或微信内若未自动下载，请直接长按上方图片保存到相册
            </p>
            <button
              type="button"
              onClick={() => setPngPreview(null)}
              aria-label="关闭长图预览"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-white"
            >
              <X size={18} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto px-3 pb-4">
            <img
              src={pngPreview}
              alt="复诊病情摘要长图预览"
              className="w-full rounded-xl bg-white"
            />
          </div>
          <p className="shrink-0 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] text-center text-[11px] text-white/70">
            长按图片可保存到相册 · 点任意处关闭
          </p>
        </div>
      )}
    </main>
  );
}