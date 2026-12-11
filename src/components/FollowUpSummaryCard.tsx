import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { db } from '../db/dexieDb';
import {
  buildFollowUpSummary,
  type FollowUpSummaryPayload,
} from '../engine/snapshotBuilder';
import { getLabRefById, pickRange } from '../engine/labEvaluator';
import { ANTIPYRETIC_RULES } from '../engine/pediatricGuard';
import DermBodyMapSvg, { DERM_SYMPTOMS } from './DermBodyMapSvg';
import type {
  FeverMedLog,
  FollowUpPhoto,
  FollowUpPhotoStage,
  FollowUpScene,
  Gender,
  LabRecord,
  LabStatus,
  MedicationRecord,
  MemberPouch,
  SymptomRecord,
  VaccineRecord,
  VisitRecord,
} from '../types';

export const SCENE_LABELS: Record<FollowUpScene, string> = {
  general: '通用/慢病复诊',
  pediatric: '儿科复诊',
  dermatology: '皮肤科复诊',
};

const STAGE_LABELS: Record<FollowUpPhotoStage, string> = {
  before: '治疗前',
  during: '治疗期间',
  current: '目前状态',
};

const ABNORMAL_META: Record<
  'high' | 'low' | 'red_flag',
  { label: string; color: string; background: string }
> = {
  high: { label: '偏高', color: '#b45309', background: '#fef3c7' },
  low: { label: '偏低', color: '#0f766e', background: '#ccfbf1' },
  red_flag: { label: '红旗警报', color: '#b91c1c', background: '#fee2e2' },
};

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

/** 客户端压缩 JPEG：最长边 ≤1000px，逐步降质量/尺寸直到 DataURL ≤300KB。 */
async function compressFollowUpPhoto(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('read failed'));
    reader.readAsDataURL(file);
  });
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('decode failed'));
    img.src = dataUrl;
  });

  const limitBytes = 300 * 1024;
  const byteLength = (url: string) => Math.ceil(url.length * 0.75);
  let maxSide = 1000;
  for (let round = 0; round < 5; round += 1) {
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) break;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.8, 0.65, 0.5, 0.4]) {
      const url = canvas.toDataURL('image/jpeg', quality);
      if (byteLength(url) <= limitBytes) return url;
    }
    maxSide = Math.round(maxSide * 0.75);
  }
  throw new Error('compress failed');
}

/** 极简趋势 Sparkline：纯内联属性 SVG，长图导出不丢失。 */
function Sparkline({
  points,
  limit,
  limitLabel,
  ariaLabel,
}: {
  points: { date: string; value: number }[];
  limit?: number | null;
  limitLabel?: string;
  ariaLabel: string;
}) {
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

  return (
    <svg
      data-trend-sparkline
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      xmlns="http://www.w3.org/2000/svg"
      style={{ display: 'block', marginTop: 6, maxWidth: '100%' }}
      role="img"
      aria-label={ariaLabel}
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
        <text x={4} y={limitY - 3} textAnchor="start" fontSize={8.5} fill="#b45309">
          {limitLabel ?? '参考限'} {limit}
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
            {point.date.slice(5, 10)}
          </text>
        </g>
      ))}
    </svg>
  );
}

const moduleTitleStyle: CSSProperties = {
  color: '#0f766e',
  fontSize: 11.5,
  fontWeight: 800,
  letterSpacing: 0.5,
  borderBottom: '1px solid #ccfbf1',
  paddingBottom: 4,
};

const subLabelStyle: CSSProperties = {
  color: '#64748b',
  fontSize: 10.5,
  fontWeight: 700,
  letterSpacing: 1,
};

const bodyTextStyle: CSSProperties = {
  color: '#334155',
  fontSize: 12,
  lineHeight: 1.7,
};

const emptyTextStyle: CSSProperties = {
  color: '#94a3b8',
  fontSize: 11.5,
  marginTop: 4,
};

function ModuleBlock({
  no,
  title,
  children,
  style,
}: {
  no: string;
  title: string;
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <section data-followup-module={no} style={{ marginTop: 14, ...style }}>
      <div style={moduleTitleStyle}>
        {no} / {title}
      </div>
      <div style={{ marginTop: 6 }}>{children}</div>
    </section>
  );
}

function Chip({
  text,
  active,
  onClick,
  tone = 'slate',
}: {
  text: string;
  active?: boolean;
  onClick?: () => void;
  tone?: 'slate' | 'teal' | 'rose';
}) {
  const palette =
    tone === 'teal'
      ? { on: ['#0d9488', '#ffffff', '#0d9488'], off: ['#f0fdfa', '#0f766e', '#99f6e4'] }
      : tone === 'rose'
        ? { on: ['#e11d48', '#ffffff', '#e11d48'], off: ['#fff1f2', '#9f1239', '#fecdd3'] }
        : { on: ['#334155', '#ffffff', '#334155'], off: ['#f1f5f9', '#334155', '#e2e8f0'] };
  const [background, color, ring] = active ? palette.on : palette.off;
  const style: CSSProperties = {
    background,
    color,
    border: `1px solid ${ring}`,
    borderRadius: 999,
    fontSize: 11.5,
    fontWeight: 600,
    padding: '5px 11px',
    minHeight: onClick ? 44 : 30,
    display: 'inline-flex',
    alignItems: 'center',
    cursor: onClick ? 'pointer' : 'default',
  };
  if (onClick) {
    return (
      <button type="button" aria-pressed={Boolean(active)} onClick={onClick} style={style}>
        {text}
      </button>
    );
  }
  return <span style={style}>{text}</span>;
}

interface FollowUpSummaryCardProps {
  member: MemberPouch;
  labs: LabRecord[];
  meds: MedicationRecord[];
  visits: VisitRecord[];
  symptoms: SymptomRecord[];
  photos: FollowUpPhoto[];
  feverLogs: FeverMedLog[];
  vaccines: VaccineRecord[];
  scene: FollowUpScene;
  /** PNG 导出模式：交互控件转为纯文本，0 照片时完全隐藏 06 模块 */
  exporting: boolean;
  exportRef: RefObject<HTMLDivElement | null>;
  onPhotosChanged: () => void | Promise<void>;
}

export default function FollowUpSummaryCard({
  member,
  labs,
  meds,
  visits,
  symptoms,
  photos,
  feverLogs,
  vaccines,
  scene,
  exporting,
  exportRef,
  onPhotosChanged,
}: FollowUpSummaryCardProps) {
  const [chiefOverride, setChiefOverride] = useState('');
  const [dermRegions, setDermRegions] = useState<string[]>([]);
  const [dermSymptoms, setDermSymptoms] = useState<string[]>([]);
  const [appeals, setAppeals] = useState<string[]>([]);
  const [customAppeal, setCustomAppeal] = useState('');
  const [photoPanelOpen, setPhotoPanelOpen] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingStageRef = useRef<FollowUpPhotoStage>('before');

  useEffect(() => {
    setChiefOverride('');
    setDermRegions([]);
    setDermSymptoms([]);
    setAppeals([]);
    setCustomAppeal('');
    setPhotoPanelOpen(false);
    setPhotoError('');
  }, [member.id]);

  const summary: FollowUpSummaryPayload = useMemo(
    () =>
      buildFollowUpSummary(member, labs, meds, visits, {
        symptoms,
        photos,
        feverLogs,
        vaccines,
        scene,
        chiefComplaintOverride: chiefOverride || undefined,
      }),
    [member, labs, meds, visits, symptoms, photos, feverLogs, vaccines, scene, chiefOverride],
  );

  const toggleIn = (list: string[], value: string) =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

  const handlePickPhoto = (stage: FollowUpPhotoStage) => {
    pendingStageRef.current = stage;
    fileInputRef.current?.click();
  };

  const handlePhotoFile = async (file: File | undefined) => {
    if (!file) return;
    setPhotoBusy(true);
    setPhotoError('');
    try {
      const dataUrl = await compressFollowUpPhoto(file);
      const stage = pendingStageRef.current;
      const record: FollowUpPhoto = {
        id: `fup_${member.id}_${stage}`,
        memberId: member.id,
        stage,
        takenDate: todayIso(),
        dataUrl,
      };
      await db.followUpPhotos.put(record);
      await onPhotosChanged();
    } catch {
      setPhotoError('照片处理失败，请换一张试试');
    } finally {
      setPhotoBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDeletePhoto = async (id: string) => {
    await db.followUpPhotos.delete(id);
    await onPhotosChanged();
  };

  const photoByStage = (stage: FollowUpPhotoStage) =>
    summary.photos.find((photo) => photo.stage === stage) ?? null;

  const genderLabel = member.gender === 'male' ? '男' : '女';
  const showPhotoModule = summary.hasPhotos || (!exporting && photoPanelOpen);

  return (
    <div
      ref={exportRef}
      data-summary-card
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
      {/* 头部 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ color: '#0f766e', fontSize: 11, fontWeight: 700, letterSpacing: 1 }}>
            家医袋 · [{SCENE_LABELS[summary.scene]}] · 复诊病情摘要
          </div>
          <div style={{ fontSize: 20, fontWeight: 800, marginTop: 4 }}>
            {member.name}
            <span style={{ color: '#64748b', fontSize: 12, fontWeight: 500, marginLeft: 6 }}>
              {member.relation}
            </span>
          </div>
        </div>
        <div style={{ color: '#94a3b8', fontSize: 10, lineHeight: 1.5, textAlign: 'right', flexShrink: 0 }}>
          生成
          <br />
          {formatStamp()}
        </div>
      </div>
      <div style={{ color: '#64748b', fontSize: 11, marginTop: 2 }}>
        患者自述与结构化档案摘要 | 供接诊医生参考
      </div>

      {/* 01 基本信息与既往史 */}
      <ModuleBlock no="01" title="基本信息与既往史">
        <div style={{ ...bodyTextStyle, fontWeight: 600 }}>
          {summary.member.age} 岁 · {genderLabel}
          {summary.member.bloodType ? ` · 血型 ${summary.member.bloodType}` : ''}
        </div>
        <div
          style={{
            background: summary.member.allergies.length > 0 ? '#dc2626' : '#f0fdf4',
            border: summary.member.allergies.length > 0 ? 'none' : '1px solid #bbf7d0',
            borderRadius: 10,
            color: summary.member.allergies.length > 0 ? '#ffffff' : '#166534',
            fontSize: 12.5,
            fontWeight: 700,
            marginTop: 8,
            padding: '8px 10px',
          }}
        >
          {summary.member.allergies.length > 0
            ? `过敏史（重要）：${summary.member.allergies.join('、')}`
            : '无已知药物过敏'}
        </div>
        <div style={{ marginTop: 8 }}>
          <div style={subLabelStyle}>确诊慢病</div>
          {summary.member.chronicConditions.length > 0 ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 5 }}>
              {summary.member.chronicConditions.map((condition) => (
                <Chip key={condition} text={condition} />
              ))}
            </div>
          ) : (
            <div style={emptyTextStyle}>未记录</div>
          )}
        </div>
        <div style={{ ...bodyTextStyle, marginTop: 8 }} data-summary-surgery>
          <div>手术史：{summary.member.surgeries.length > 0 ? summary.member.surgeries.join('；') : '未记录'}</div>
          <div>输血史：{summary.member.transfusions.length > 0 ? summary.member.transfusions.join('；') : '未记录'}</div>
        </div>
      </ModuleBlock>

      {/* 02 当前主诉 */}
      <ModuleBlock no="02" title="当前主诉">
        {exporting ? (
          <div style={{ ...bodyTextStyle, fontWeight: 600 }}>{summary.chiefComplaint}</div>
        ) : (
          <>
            <div style={{ ...bodyTextStyle, fontWeight: 600 }}>{summary.chiefComplaint}</div>
            <input
              type="text"
              value={chiefOverride}
              onChange={(event) => setChiefOverride(event.target.value)}
              placeholder="快捷修改主诉（留空则按症状日记自动生成）"
              aria-label="快捷修改主诉"
              data-chief-edit
              style={{
                width: '100%',
                marginTop: 6,
                border: '1px solid #e2e8f0',
                borderRadius: 10,
                background: '#f8fafc',
                color: '#334155',
                fontSize: 12,
                padding: '9px 10px',
                outline: 'none',
                boxSizing: 'border-box',
              }}
            />
          </>
        )}
      </ModuleBlock>

      {/* 03 病程时间轴 */}
      <ModuleBlock no="03" title="病程时间轴">
        <div style={{ display: 'flex', gap: 2 }}>
          {summary.timeline.map((node, index) => (
            <div key={node.key} style={{ flex: 1, minWidth: 0, textAlign: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', height: 12 }}>
                <div
                  style={{
                    flex: 1,
                    height: 2,
                    background: index === 0 ? 'transparent' : '#99f6e4',
                  }}
                />
                <div
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: 999,
                    background: node.date ? '#0d9488' : '#cbd5e1',
                    flexShrink: 0,
                  }}
                />
                <div
                  style={{
                    flex: 1,
                    height: 2,
                    background:
                      index === summary.timeline.length - 1 ? 'transparent' : '#99f6e4',
                  }}
                />
              </div>
              <div style={{ fontSize: 9.5, fontWeight: 800, color: '#0f766e', marginTop: 3 }}>
                {node.label}
              </div>
              <div style={{ fontSize: 9, color: '#64748b', marginTop: 1 }}>
                {node.date ?? '—'}
              </div>
              <div
                style={{
                  fontSize: 8.5,
                  color: '#94a3b8',
                  lineHeight: 1.4,
                  marginTop: 1,
                  wordBreak: 'break-all',
                }}
              >
                {node.detail}
              </div>
            </div>
          ))}
        </div>
      </ModuleBlock>

      {/* 04 + 05：宽画布并排，窄屏纵向堆叠 */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
          gap: 12,
          marginTop: 14,
        }}
      >
        <ModuleBlock no="04" title="症状分布与核心指标" style={{ marginTop: 0 }}>
          {summary.scene === 'dermatology' ? (
            <>
              <DermBodyMapSvg
                selected={dermRegions}
                onToggle={
                  exporting
                    ? undefined
                    : (region) => setDermRegions((prev) => toggleIn(prev, region))
                }
              />
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                {(exporting ? dermSymptoms : [...DERM_SYMPTOMS]).map((symptom) => (
                  <Chip
                    key={symptom}
                    text={symptom}
                    tone="rose"
                    active={dermSymptoms.includes(symptom)}
                    onClick={
                      exporting
                        ? undefined
                        : () => setDermSymptoms((prev) => toggleIn(prev, symptom))
                    }
                  />
                ))}
                {exporting && dermSymptoms.length === 0 && (
                  <span style={emptyTextStyle}>未标注表现</span>
                )}
              </div>
              <div style={{ ...bodyTextStyle, marginTop: 6 }}>
                部位：{dermRegions.length > 0 ? dermRegions.join('、') : '未标注'}
              </div>
            </>
          ) : summary.scene === 'pediatric' ? (
            <>
              <div style={subLabelStyle}>近 7 天体温曲线</div>
              {summary.feverCurve.length >= 2 ? (
                <Sparkline
                  points={summary.feverCurve.map((point) => ({
                    date: point.recordedAt.slice(0, 10),
                    value: point.temperature,
                  }))}
                  limit={38.5}
                  limitLabel="发热参考"
                  ariaLabel={`体温曲线：${summary.feverCurve.map((point) => point.temperature).join(' → ')}℃`}
                />
              ) : (
                <div style={emptyTextStyle}>
                  {summary.feverCurve.length === 1
                    ? `最近一次体温 ${summary.feverCurve[0].temperature}℃`
                    : '近 7 天无体温记录'}
                </div>
              )}
              <div style={{ ...subLabelStyle, marginTop: 8 }}>退烧药安全锁（24h）</div>
              {summary.antipyreticStatus.map((status) => (
                <div key={status.medClass} style={{ ...bodyTextStyle, fontSize: 11.5 }}>
                  {ANTIPYRETIC_RULES[status.medClass].label}：已用 {status.dosesLast24h}/
                  {status.maxDosesPer24h} 次 ·{' '}
                  {status.canTakeNow
                    ? '当前可用'
                    : status.blockReason === 'cooldown'
                      ? `冷却中，还需 ${status.remainingCooldownMinutes} 分钟`
                      : '24h 次数已达上限'}
                </div>
              ))}
              <div style={{ ...subLabelStyle, marginTop: 8 }}>疫苗计划</div>
              <div style={bodyTextStyle}>
                {summary.nextVaccine
                  ? `💉 ${summary.nextVaccine.daysLeft} 天后接种 ${summary.nextVaccine.vaccineName}（${summary.nextVaccine.doseLabel}）`
                  : '暂无待接种计划'}
              </div>
              <div style={{ fontSize: 10, color: '#b91c1c', lineHeight: 1.6, marginTop: 6 }}>
                红旗提醒：抽搐、精神萎靡难唤醒、皮疹压之不褪色、持续高热超72小时 → 立即就医
              </div>
            </>
          ) : (
            <>
              {summary.trendAlerts.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {summary.trendAlerts.slice(0, 2).map((trend) => {
                    const ref = getLabRefById(trend.canonicalId);
                    const range = ref
                      ? pickRange(ref, member.gender as Gender, summary.member.age)
                      : undefined;
                    const rising = trend.trendAlert !== 'falling_toward_limit';
                    return (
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
                        <Sparkline
                          points={trend.points}
                          limit={rising ? range?.high : range?.low}
                          limitLabel={rising ? '参考上限' : '参考下限'}
                          ariaLabel={`${trend.standardName}趋势：${trend.points.map((point) => point.value).join(' → ')}`}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
              <div style={{ ...subLabelStyle, marginTop: 8 }}>近期异常指标</div>
              {summary.abnormalLabs.length > 0 ? (
                summary.abnormalLabs.map((item) => {
                  const meta =
                    item.status === 'high' || item.status === 'low' || item.status === 'red_flag'
                      ? ABNORMAL_META[item.status as Exclude<LabStatus, 'normal' | 'unknown'>]
                      : null;
                  if (!meta) return null;
                  return (
                    <div
                      key={`${item.canonicalId ?? item.rawName}-${item.testDate}`}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        gap: 8,
                        borderBottom: '1px dashed #e2e8f0',
                        padding: '5px 0',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 600 }}>{item.standardName}</div>
                        <div style={{ color: '#94a3b8', fontSize: 10, marginTop: 1 }}>
                          {item.testDate} · {item.hospital}
                        </div>
                      </div>
                      <div style={{ flexShrink: 0, textAlign: 'right' }}>
                        <div style={{ fontSize: 12.5, fontWeight: 700 }}>
                          {item.value}{' '}
                          <span style={{ color: '#64748b', fontSize: 10, fontWeight: 500 }}>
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
                      </div>
                    </div>
                  );
                })
              ) : (
                <div style={emptyTextStyle}>近期检验未见超出参考范围的指标</div>
              )}
            </>
          )}
        </ModuleBlock>

        <ModuleBlock no="05" title="治疗记录" style={{ marginTop: 0 }}>
          {summary.safetyAlerts.length > 0 && (
            <div
              style={{
                background: '#fef2f2',
                border: '1px solid #fecaca',
                borderRadius: 10,
                color: '#b91c1c',
                fontSize: 11,
                fontWeight: 600,
                lineHeight: 1.6,
                padding: '7px 9px',
                marginBottom: 6,
              }}
            >
              ⚠️ 用药安全提醒：
              {summary.safetyAlerts.map((alert) => alert.title).join('；')}
            </div>
          )}
          {summary.treatments.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {summary.treatments.map((med) => (
                <div
                  key={med.id}
                  style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: '8px 10px' }}
                >
                  <div style={{ fontSize: 12.5, fontWeight: 700 }}>
                    {med.brandName}
                    <span style={{ color: '#475569', fontWeight: 500 }}>（{med.genericName}）</span>
                  </div>
                  <div style={{ color: '#64748b', fontSize: 11, marginTop: 2 }}>
                    {med.dosage} · {med.frequency}
                    {med.scheduleType === 'prn' ? ' · 按需' : ''}
                  </div>
                  <div style={{ color: '#94a3b8', fontSize: 10.5, marginTop: 1 }}>
                    始于 {med.startDate}
                    {med.course ? ` · ${med.course}` : ''}
                  </div>
                  <div
                    style={{
                      background: med.efficacyNote ? '#f0fdfa' : '#f8fafc',
                      borderRadius: 8,
                      color: med.efficacyNote ? '#0f766e' : '#94a3b8',
                      fontSize: 11,
                      lineHeight: 1.6,
                      marginTop: 5,
                      padding: '5px 8px',
                    }}
                  >
                    {med.efficacyNote
                      ? `疗效反馈：${med.efficacyNote}`
                      : '未填写疗效及停药/不良反应反馈'}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div style={emptyTextStyle}>暂无在服药物记录</div>
          )}
        </ModuleBlock>
      </div>

      {/* 06 病情照片对比：0 照片导出时完全隐藏 */}
      {showPhotoModule && (
        <ModuleBlock no="06" title="病情照片对比">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            {(['before', 'during', 'current'] as const).map((stage) => {
              const photo = photoByStage(stage);
              if (exporting && !photo) return null;
              return (
                <div key={stage} style={{ minWidth: 0 }}>
                  <div style={{ ...subLabelStyle, textAlign: 'center' }}>{STAGE_LABELS[stage]}</div>
                  {photo ? (
                    <div style={{ marginTop: 4 }}>
                      <img
                        src={photo.dataUrl}
                        alt={`${STAGE_LABELS[stage]}照片`}
                        style={{
                          width: '100%',
                          aspectRatio: '3 / 4',
                          objectFit: 'cover',
                          borderRadius: 10,
                          border: '1px solid #e2e8f0',
                          display: 'block',
                        }}
                      />
                      <div style={{ color: '#94a3b8', fontSize: 9.5, textAlign: 'center', marginTop: 2 }}>
                        {photo.takenDate}
                      </div>
                      {!exporting && (
                        <div style={{ display: 'flex', gap: 4, marginTop: 3 }}>
                          <button
                            type="button"
                            onClick={() => handlePickPhoto(stage)}
                            disabled={photoBusy}
                            style={{
                              flex: 1,
                              border: '1px solid #e2e8f0',
                              borderRadius: 8,
                              background: '#f8fafc',
                              color: '#475569',
                              fontSize: 10,
                              padding: '6px 0',
                              cursor: 'pointer',
                            }}
                          >
                            更换
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeletePhoto(photo.id)}
                            style={{
                              flex: 1,
                              border: '1px solid #fecaca',
                              borderRadius: 8,
                              background: '#fef2f2',
                              color: '#b91c1c',
                              fontSize: 10,
                              padding: '6px 0',
                              cursor: 'pointer',
                            }}
                          >
                            删除
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handlePickPhoto(stage)}
                      disabled={photoBusy}
                      data-photo-upload={stage}
                      style={{
                        width: '100%',
                        aspectRatio: '3 / 4',
                        marginTop: 4,
                        border: '1.5px dashed #cbd5e1',
                        borderRadius: 10,
                        background: '#f8fafc',
                        color: '#94a3b8',
                        fontSize: 11,
                        cursor: 'pointer',
                      }}
                    >
                      {photoBusy ? '处理中…' : '+ 上传'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {photoError && (
            <div style={{ color: '#b91c1c', fontSize: 11, marginTop: 6 }}>{photoError}</div>
          )}
          {!exporting && (
            <div style={{ color: '#94a3b8', fontSize: 10, marginTop: 6 }}>
              照片仅存本机（自动压缩 ≤300KB），不会上传云端
            </div>
          )}
        </ModuleBlock>
      )}
      {!exporting && !summary.hasPhotos && !photoPanelOpen && (
        <button
          type="button"
          data-photo-toggle
          onClick={() => setPhotoPanelOpen(true)}
          style={{
            marginTop: 12,
            border: '1px dashed #99f6e4',
            borderRadius: 10,
            background: '#f0fdfa',
            color: '#0f766e',
            fontSize: 12,
            fontWeight: 600,
            padding: '9px 12px',
            width: '100%',
            cursor: 'pointer',
          }}
        >
          + 添加三阶段对比照
        </button>
      )}

      {/* 07 诱发因素、禁忌与日常护理 */}
      <ModuleBlock no="07" title="诱发因素、禁忌与日常护理">
        <div style={subLabelStyle}>近期诱因</div>
        {summary.triggers.length > 0 ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 5 }}>
            {summary.triggers.map((trigger) => (
              <Chip key={trigger} text={trigger} />
            ))}
          </div>
        ) : (
          <div style={emptyTextStyle}>未记录</div>
        )}
        <div style={{ ...subLabelStyle, marginTop: 8 }}>服药饮食与行为禁忌</div>
        {summary.dietaryWarnings.length > 0 ? (
          <ul style={{ margin: '4px 0 0', padding: 0, listStyle: 'none' }}>
            {summary.dietaryWarnings.map((item) => (
              <li
                key={`${item.drugName}-${item.warning}`}
                style={{
                  color: item.severity === 'critical' ? '#b91c1c' : '#92400e',
                  fontSize: 11.5,
                  lineHeight: 1.7,
                }}
              >
                · {item.drugName}：{item.warning}
              </li>
            ))}
          </ul>
        ) : (
          <div style={emptyTextStyle}>当前用药无已知饮食禁忌</div>
        )}
        <div style={{ ...subLabelStyle, marginTop: 8 }}>近期医嘱与护理</div>
        {summary.careNotes.length > 0 ? (
          summary.careNotes.map((note, index) => (
            <div key={index} style={{ ...bodyTextStyle, fontSize: 11.5 }}>
              · {note}
            </div>
          ))
        ) : (
          <div style={emptyTextStyle}>未记录</div>
        )}
      </ModuleBlock>

      {/* 08 本次复诊诉求 */}
      <ModuleBlock no="08" title="本次复诊诉求">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {(exporting ? appeals : summary.appealOptions).map((appeal) => (
            <Chip
              key={appeal}
              text={appeal}
              tone="teal"
              active={appeals.includes(appeal)}
              onClick={
                exporting ? undefined : () => setAppeals((prev) => toggleIn(prev, appeal))
              }
            />
          ))}
          {exporting && appeals.length === 0 && !customAppeal.trim() && (
            <span style={emptyTextStyle}>未填写</span>
          )}
        </div>
        {exporting ? (
          customAppeal.trim() && (
            <div style={{ ...bodyTextStyle, marginTop: 6 }}>其他诉求：{customAppeal.trim()}</div>
          )
        ) : (
          <input
            type="text"
            value={customAppeal}
            onChange={(event) => setCustomAppeal(event.target.value)}
            placeholder="其他诉求（一句话补充）"
            aria-label="其他复诊诉求"
            data-appeal-custom
            style={{
              width: '100%',
              marginTop: 8,
              border: '1px solid #e2e8f0',
              borderRadius: 10,
              background: '#f8fafc',
              color: '#334155',
              fontSize: 12,
              padding: '9px 10px',
              outline: 'none',
              boxSizing: 'border-box',
            }}
          />
        )}
      </ModuleBlock>

      {/* 隐藏文件选择器 */}
      {!exporting && (
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => void handlePhotoFile(event.target.files?.[0])}
        />
      )}

      {/* 页脚免责声明 */}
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
        患者自述整理摘要，非正式医疗病历，不包含实际诊断结论 · 数据来自家庭自建健康档案（本机）
      </div>
    </div>
  );
}