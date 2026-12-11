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
import { buildDeterministicSnapshot } from '../engine/snapshotBuilder';
import { getLabRefById, pickRange } from '../engine/labEvaluator';
import { db } from '../db/dexieDb';
import type {
  Gender,
  LabRecord,
  LabStatus,
  MedicationRecord,
  MemberPouch,
  SymptomRecord,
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

const ABNORMAL_META: Record<
  'high' | 'low' | 'red_flag',
  { label: string; color: string; background: string }
> = {
  high: { label: '偏高', color: '#b45309', background: '#fef3c7' },
  low: { label: '偏低', color: '#0f766e', background: '#ccfbf1' },
  red_flag: { label: '红旗警报', color: '#b91c1c', background: '#fee2e2' },
};

function abnormalMeta(status: LabStatus) {
  return status === 'high' || status === 'low' || status === 'red_flag'
    ? ABNORMAL_META[status]
    : null;
}

function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function formatStamp(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hour = String(now.getHours()).padStart(2, '0');
  const minute = String(now.getMinutes()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day} ${hour}:${minute}`;
}

interface TrendInput {
  canonicalId: string;
  points: { date: string; value: number }[];
  trendAlert: 'rising_toward_limit' | 'falling_toward_limit' | 'stable';
}

/** 极简趋势 Sparkline：纯内联属性 SVG，保证 html-to-image 长图导出不丢失。 */
function TrendSparkline({
  trend,
  gender,
  age,
}: {
  trend: TrendInput;
  gender: Gender;
  age: number;
}) {
  const ref = getLabRefById(trend.canonicalId);
  const range = ref ? pickRange(ref, gender, age) : undefined;
  const rising = trend.trendAlert !== 'falling_toward_limit';
  const limit = rising ? range?.high : range?.low;
  const points = trend.points;
  if (points.length < 2) return null;

  const width = 252;
  const height = 64;
  const padX = 26;
  const padTop = 16;
  const padBottom = 16;
  const values = points.map((point) => point.value);
  const domainValues = limit != null ? [...values, limit] : values;
  let min = Math.min(...domainValues);
  let max = Math.max(...domainValues);
  if (max - min < 0.001) {
    min -= 0.5;
    max += 0.5;
  } else {
    const margin = (max - min) * 0.18;
    min -= margin;
    max += margin;
  }
  const x = (index: number) =>
    padX + (index * (width - padX * 2)) / (points.length - 1);
  const y = (value: number) =>
    padTop + ((max - value) * (height - padTop - padBottom)) / (max - min);
  const linePoints = points
    .map((point, index) => `${x(index)},${y(point.value)}`)
    .join(' ');
  const limitY = limit != null ? y(limit) : null;
  const limitLabel = rising ? '参考上限' : '参考下限';

  return (
    <svg
      data-trend-sparkline
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      xmlns="http://www.w3.org/2000/svg"
      style={{ display: 'block', marginTop: 6, maxWidth: '100%' }}
      role="img"
      aria-label={`${ref?.standardName ?? trend.canonicalId}趋势：${values.join(' → ')}`}
    >
      {limitY != null && (
        <line
          x1={padX - 12}
          y1={limitY}
          x2={width - 4}
          y2={limitY}
          stroke="#f59e0b"
          strokeWidth={1}
          strokeDasharray="4 3"
        />
      )}
      {limitY != null && limit != null && (
        <text
          x={4}
          y={limitY - 3}
          textAnchor="start"
          fontSize={8.5}
          fill="#b45309"
        >
          {limitLabel} {limit}
        </text>
      )}
      <polyline
        points={linePoints}
        fill="none"
        stroke="#d97706"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {points.map((point, index) => (
        <g key={`${point.date}-${index}`}>
          <circle
            cx={x(index)}
            cy={y(point.value)}
            r={2.6}
            fill="#ffffff"
            stroke="#d97706"
            strokeWidth={1.6}
          />
          <text
            x={x(index)}
            y={y(point.value) - 6}
            textAnchor="middle"
            fontSize={9}
            fontWeight={700}
            fill="#92400e"
          >
            {point.value}
          </text>
          <text
            x={x(index)}
            y={height - 4}
            textAnchor="middle"
            fontSize={8}
            fill="#b45309"
          >
            {point.date.slice(5)}
          </text>
        </g>
      ))}
    </svg>
  );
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
  const [loading, setLoading] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [iceOpen, setIceOpen] = useState(false);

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

  useEffect(() => {
    const memberId = member?.id;
    if (!memberId || isLocked) {
      setLabs([]);
      setMeds([]);
      setSymptoms([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    (async () => {
      const [labList, medList, symptomList] = await Promise.all([
        db.labRecords.where('memberId').equals(memberId).toArray(),
        db.medications.where('memberId').equals(memberId).toArray(),
        db.symptoms.where('memberId').equals(memberId).toArray(),
      ]);
      if (cancelled) return;
      setLabs(labList);
      setMeds(medList);
      setSymptoms(symptomList);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [member?.id, isLocked]);

  useEffect(() => {
    setPngNotice('');
    setPngError('');
  }, [selectedId]);

  const snapshot = useMemo(
    () =>
      member
        ? buildDeterministicSnapshot(member, labs, meds, new Date(), symptoms)
        : null,
    [member, labs, meds, symptoms],
  );

  const regularMeds = useMemo(
    () =>
      (snapshot?.activeMedications ?? []).filter(
        (med) => med.scheduleType === 'regular',
      ),
    [snapshot],
  );

  const abnormalItems = useMemo(() => {
    if (!snapshot) return [];
    const seen = new Set<string>();
    return snapshot.labEvaluations
      .filter(
        (item) =>
          item.status === 'high' ||
          item.status === 'low' ||
          item.status === 'red_flag',
      )
      .sort((a, b) => b.testDate.localeCompare(a.testDate))
      .filter((item) => {
        const key = item.canonicalId ?? item.rawName;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 6);
  }, [snapshot]);

  const trendAlerts = useMemo(
    () =>
      (snapshot?.trendAlerts ?? [])
        .filter((trend) => trend.trendAlert !== 'stable')
        .slice(0, 3),
    [snapshot],
  );

  const handleSavePng = async () => {
    const node = summaryRef.current;
    if (!node || !member) return;
    setPngBusy(true);
    setPngError('');
    setPngNotice('');
    try {
      const dataUrl = await toPng(node, {
        pixelRatio: 2,
        backgroundColor: '#ffffff',
        cacheBust: true,
      });
      const anchor = document.createElement('a');
      anchor.href = dataUrl;
      anchor.download = `复诊一页纸_${member.name}_${todayIso()}.png`;
      anchor.click();
      setPngNotice('高清长图已生成并开始下载');
    } catch {
      setPngError('长图生成失败，请稍后重试');
    } finally {
      setPngBusy(false);
    }
  };

  const age = member ? new Date().getFullYear() - member.birthYear : 0;
  const genderLabel = member?.gender === 'male' ? '男' : '女';
  const stamp = formatStamp();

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
                解锁后可查看复诊一页纸与 ICE 急救卡
              </p>
              <button
                type="button"
                onClick={() => setPinOpen(true)}
                className="mt-3 h-11 rounded-xl bg-teal-600 px-4 text-sm font-medium text-white active:bg-teal-700"
              >
                输入 PIN 解锁
              </button>
            </section>
          ) : member && snapshot ? (
            <section className="mt-2">
              <div className="flex items-end justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    复诊一页纸
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    30 秒向医生说明关键信息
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
                  {pngBusy ? '正在生成…' : '保存高清长图'}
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
                <div
                  ref={summaryRef}
                  data-summary-card
                  className="mt-2"
                  style={{
                    background: '#ffffff',
                    border: '1px solid #e2e8f0',
                    borderRadius: 18,
                    boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
                    color: '#0f172a',
                    fontFamily:
                      'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif',
                    padding: 18,
                  }}
                >
                  <div
                    style={{
                      alignItems: 'baseline',
                      display: 'flex',
                      gap: 8,
                      justifyContent: 'space-between',
                    }}
                  >
                    <div>
                      <div
                        style={{
                          color: '#0f766e',
                          fontSize: 11,
                          fontWeight: 700,
                          letterSpacing: 1,
                        }}
                      >
                        家医袋 · 复诊一页纸
                      </div>
                      <div
                        style={{
                          fontSize: 20,
                          fontWeight: 800,
                          marginTop: 4,
                        }}
                      >
                        {member.name}
                        <span
                          style={{
                            color: '#64748b',
                            fontSize: 12,
                            fontWeight: 500,
                            marginLeft: 6,
                          }}
                        >
                          {member.relation}
                        </span>
                      </div>
                    </div>
                    <div
                      style={{
                        color: '#94a3b8',
                        fontSize: 10,
                        lineHeight: 1.5,
                        textAlign: 'right',
                      }}
                    >
                      生成
                      <br />
                      {stamp}
                    </div>
                  </div>

                  <div style={{ color: '#475569', fontSize: 12, marginTop: 2 }}>
                    {age} 岁 · {genderLabel}
                    {member.bloodType ? ` · 血型 ${member.bloodType}` : ''}
                  </div>

                  <div
                    style={{
                      background:
                        member.allergies.length > 0 ? '#dc2626' : '#f0fdf4',
                      border:
                        member.allergies.length > 0
                          ? 'none'
                          : '1px solid #bbf7d0',
                      borderRadius: 10,
                      color:
                        member.allergies.length > 0 ? '#ffffff' : '#166534',
                      fontSize: 13,
                      fontWeight: 700,
                      marginTop: 12,
                      padding: '9px 11px',
                    }}
                  >
                    {member.allergies.length > 0
                      ? `过敏史（重要）：${member.allergies.join('、')}`
                      : '无已知药物过敏'}
                  </div>

                  <div style={{ marginTop: 12 }}>
                    <div
                      style={{
                        color: '#64748b',
                        fontSize: 11,
                        fontWeight: 700,
                        letterSpacing: 1,
                      }}
                    >
                      慢性病
                    </div>
                    {member.chronicConditions.length > 0 ? (
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: 6,
                          marginTop: 6,
                        }}
                      >
                        {member.chronicConditions.map((condition) => (
                          <span
                            key={condition}
                            style={{
                              background: '#f1f5f9',
                              borderRadius: 999,
                              color: '#334155',
                              fontSize: 12,
                              padding: '3px 9px',
                            }}
                          >
                            {condition}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <div
                        style={{
                          color: '#94a3b8',
                          fontSize: 12,
                          marginTop: 4,
                        }}
                      >
                        未记录
                      </div>
                    )}
                  </div>

                  <div style={{ marginTop: 12 }} data-summary-surgery>
                    <div
                      style={{
                        color: '#64748b',
                        fontSize: 11,
                        fontWeight: 700,
                        letterSpacing: 1,
                      }}
                    >
                      手术史 / 输血史（术前重要）
                    </div>
                    <div
                      style={{
                        color: '#334155',
                        fontSize: 12,
                        lineHeight: 1.7,
                        marginTop: 4,
                      }}
                    >
                      <div>
                        手术史：
                        {member.surgeries?.length
                          ? member.surgeries.join('；')
                          : '未记录'}
                      </div>
                      <div>
                        输血史：
                        {member.transfusions?.length
                          ? member.transfusions.join('；')
                          : '未记录'}
                      </div>
                    </div>
                  </div>

                  {(snapshot?.recentSymptoms.length ?? 0) > 0 && (
                    <div style={{ marginTop: 12 }} data-summary-symptoms>
                      <div
                        style={{
                          color: '#64748b',
                          fontSize: 11,
                          fontWeight: 700,
                          letterSpacing: 1,
                        }}
                      >
                        近 7 天症状日记
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 4,
                          marginTop: 6,
                        }}
                      >
                        {snapshot?.recentSymptoms.slice(0, 5).map((symptom) => (
                          <div
                            key={symptom.recordedAt + symptom.symptomName}
                            style={{
                              color: '#334155',
                              fontSize: 12,
                              lineHeight: 1.6,
                            }}
                          >
                            {symptom.recordedAt.slice(5, 10)}{' '}
                            {symptom.symptomName}（程度 {symptom.severity}/10
                            {symptom.temperature != null
                              ? `，${symptom.temperature}℃`
                              : ''}
                            ）
                            {symptom.trigger ? ` · 诱因：${symptom.trigger}` : ''}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div style={{ marginTop: 12 }}>
                    <div
                      style={{
                        color: '#64748b',
                        fontSize: 11,
                        fontWeight: 700,
                        letterSpacing: 1,
                      }}
                    >
                      在服定时用药
                    </div>
                    {regularMeds.length > 0 ? (
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                          marginTop: 6,
                        }}
                      >
                        {regularMeds.map((med) => (
                          <div
                            key={med.id}
                            style={{
                              border: '1px solid #e2e8f0',
                              borderRadius: 10,
                              padding: '8px 10px',
                            }}
                          >
                            <div
                              style={{ fontSize: 13, fontWeight: 700 }}
                            >
                              {med.brandName}
                              <span
                                style={{
                                  color: '#475569',
                                  fontWeight: 500,
                                }}
                              >
                                （{med.genericName}）
                              </span>
                            </div>
                            <div
                              style={{
                                color: '#64748b',
                                fontSize: 11,
                                marginTop: 2,
                              }}
                            >
                              {med.dosage} · {med.frequency}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div
                        style={{
                          color: '#94a3b8',
                          fontSize: 12,
                          marginTop: 4,
                        }}
                      >
                        暂无每日定时用药
                      </div>
                    )}
                  </div>

                  <div style={{ marginTop: 12 }}>
                    <div
                      style={{
                        color: '#64748b',
                        fontSize: 11,
                        fontWeight: 700,
                        letterSpacing: 1,
                      }}
                    >
                      近期异常指标
                    </div>
                    {abnormalItems.length > 0 ? (
                      <div style={{ marginTop: 2 }}>
                        {abnormalItems.map((item) => {
                          const meta = abnormalMeta(item.status);
                          if (!meta) return null;
                          return (
                            <div
                              key={`${item.canonicalId ?? item.rawName}-${item.testDate}`}
                              style={{
                                alignItems: 'flex-start',
                                borderBottom: '1px dashed #e2e8f0',
                                display: 'flex',
                                gap: 8,
                                justifyContent: 'space-between',
                                padding: '6px 0',
                              }}
                            >
                              <div style={{ minWidth: 0 }}>
                                <div
                                  style={{
                                    fontSize: 12.5,
                                    fontWeight: 600,
                                  }}
                                >
                                  {item.standardName}
                                </div>
                                <div
                                  style={{
                                    color: '#94a3b8',
                                    fontSize: 10.5,
                                    marginTop: 1,
                                  }}
                                >
                                  {item.testDate} · {item.hospital}
                                </div>
                              </div>
                              <div
                                style={{
                                  flexShrink: 0,
                                  textAlign: 'right',
                                }}
                              >
                                <div
                                  style={{ fontSize: 13, fontWeight: 700 }}
                                >
                                  {item.value}{' '}
                                  <span
                                    style={{
                                      color: '#64748b',
                                      fontSize: 10,
                                      fontWeight: 500,
                                    }}
                                  >
                                    {item.unit}
                                  </span>
                                </div>
                                <span
                                  style={{
                                    background: meta.background,
                                    borderRadius: 999,
                                    color: meta.color,
                                    display: 'inline-block',
                                    fontSize: 10,
                                    fontWeight: 700,
                                    marginTop: 2,
                                    padding: '1px 7px',
                                  }}
                                >
                                  {meta.label}
                                </span>
                                {item.refRangeText && (
                                  <div
                                    style={{
                                      color: '#94a3b8',
                                      fontSize: 9.5,
                                      marginTop: 1,
                                    }}
                                  >
                                    参考 {item.refRangeText}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div
                        style={{
                          color: '#94a3b8',
                          fontSize: 12,
                          marginTop: 4,
                        }}
                      >
                        近期检验未见超出参考范围的指标
                      </div>
                    )}
                  </div>

                  {trendAlerts.length > 0 && (
                    <div style={{ marginTop: 12 }}>
                      <div
                        style={{
                          color: '#64748b',
                          fontSize: 11,
                          fontWeight: 700,
                          letterSpacing: 1,
                        }}
                      >
                        趋势提醒
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                          marginTop: 6,
                        }}
                      >
                        {trendAlerts.map((trend) => (
                          <div
                            key={trend.canonicalId}
                            style={{
                              background: '#fffbeb',
                              border: '1px solid #fde68a',
                              borderRadius: 10,
                              color: '#92400e',
                              fontSize: 11,
                              lineHeight: 1.6,
                              padding: '7px 9px',
                            }}
                          >
                            {trend.summary}
                            <TrendSparkline
                              trend={trend}
                              gender={member.gender}
                              age={age}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div
                    style={{
                      borderTop: '1px solid #e2e8f0',
                      color: '#94a3b8',
                      fontSize: 10,
                      lineHeight: 1.6,
                      marginTop: 14,
                      paddingTop: 10,
                    }}
                  >
                    数据来自家庭自建健康档案（本机）· 本页仅供复诊沟通参考，不构成临床诊断或处方建议
                  </div>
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