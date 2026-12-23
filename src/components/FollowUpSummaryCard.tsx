import {
  useMemo,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  buildFollowUpSummary,
  LAB_INTERPRETATION_TEXT,
  type FollowUpSummaryPayload,
} from '../engine/snapshotBuilder';
import { getLabRefById, pickRange } from '../engine/labEvaluator';
import { ANTIPYRETIC_RULES } from '../engine/pediatricGuard';
import {
  buildReconciliationHandover,
  type MedDiscrepancyPair,
} from '../engine/reconcileEngine';
import DermBodyMapSvg from './DermBodyMapSvg';
import type { FollowUpEditDraft } from './FollowUpEditDrawer';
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

/** V4.5-M3：SBAR 临床横幅场景配色 */
const SCENE_COLORS: Record<
  FollowUpScene,
  { primary: string; soft: string; border: string }
> = {
  general: { primary: '#0F766E', soft: '#f0fdfa', border: '#99f6e4' },
  pediatric: { primary: '#0284C7', soft: '#f0f9ff', border: '#bae6fd' },
  dermatology: { primary: '#4338CA', soft: '#eef2ff', border: '#c7d2fe' },
};

const SCENE_MODULE2_TITLES: Record<FollowUpScene, string> = {
  general: '当前主诉 · 慢病核心趋势速览',
  pediatric: '当前主诉 · 高热与退烧锁速览',
  dermatology: '当前主诉 · 皮损分布速览',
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

function formatStamp(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hour = String(now.getHours()).padStart(2, '0');
  const minute = String(now.getMinutes()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day} ${hour}:${minute}`;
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
        <text
          x={padX - 12}
          y={Math.min(Math.max(limitY - 4, 9), height - 18)}
          textAnchor="start"
          fontSize={8.5}
          fill="#b45309"
        >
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
  photos,
}: {
  no: string;
  title: string;
  children: ReactNode;
  style?: CSSProperties;
  photos?: boolean;
}) {
  return (
    <section
      data-followup-module={no}
      data-followup-photos={photos ? 'true' : undefined}
      style={{
        marginTop: 12,
        background: 'rgba(248, 250, 252, 0.7)',
        border: '1px solid rgba(226, 232, 240, 0.8)',
        borderRadius: 12,
        padding: 12,
        ...style,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          borderBottom: '1px solid #e2e8f0',
          paddingBottom: 5,
        }}
      >
        <span
          style={{
            background: 'var(--fup-accent-soft, #f0fdfa)',
            border: '1px solid var(--fup-accent-border, #99f6e4)',
            borderRadius: 6,
            color: 'var(--fup-accent, #0f766e)',
            fontSize: 10.5,
            fontWeight: 800,
            letterSpacing: 0.5,
            padding: '1px 6px',
          }}
        >
          {no}
        </span>
        <span style={{ color: '#0f172a', fontSize: 12, fontWeight: 800, letterSpacing: 0.3 }}>
          {title}
        </span>
      </div>
      <div style={{ marginTop: 8 }}>{children}</div>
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
  /** V6-M2：用药差异对账态（模块04内子块，预览与 PNG 同源同步） */
  reconciliations?: MedDiscrepancyPair[];
  /** PNG 导出模式：隐藏工具栏，0 照片时完全隐藏照片模块 */
  exporting: boolean;
  exportRef: RefObject<HTMLDivElement | null>;
  /** V5-M1：编辑草稿（主诉/诉求/皮肤标注），由 HospitalHub 持有并与编辑抽屉共享 */
  draft: FollowUpEditDraft;
  /** V5-M1：打开聚焦编辑抽屉 */
  onEdit: () => void;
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
  reconciliations = [],
  exporting,
  exportRef,
  draft,
  onEdit,
}: FollowUpSummaryCardProps) {
  const summary: FollowUpSummaryPayload = useMemo(
    () =>
      buildFollowUpSummary(member, labs, meds, visits, {
        symptoms,
        photos,
        feverLogs,
        vaccines,
        scene,
        chiefComplaintOverride: draft.chiefOverride || undefined,
      }),
    [member, labs, meds, visits, symptoms, photos, feverLogs, vaccines, scene, draft.chiefOverride],
  );

  // V5-M1：主卡恒为纯医生阅读视图，编辑全部收敛到 FollowUpEditDrawer
  const sceneColors = SCENE_COLORS[summary.scene];
  // V5.1 P1-3：「无手术史/无输血史/无已知药物过敏」等否定描述不进高危红条
  const isNegativeHistory = (value: string) => /^无/.test(value.trim());
  const positiveAllergies = summary.member.allergies.filter(
    (item) => !isNegativeHistory(item),
  );
  const positiveSurgeries = summary.member.surgeries.filter(
    (item) => !isNegativeHistory(item),
  );
  const riskItems: string[] = [];
  if (positiveAllergies.length > 0) {
    riskItems.push(`过敏史：${positiveAllergies.join('、')}`);
  }
  if (positiveSurgeries.length > 0) {
    riskItems.push(`手术史：${positiveSurgeries.join('；')}`);
  }
  for (const alert of summary.safetyAlerts) {
    riskItems.push(alert.title);
  }
  const rootStyle = {
    background: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: 18,
    boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
    color: '#0f172a',
    fontFamily:
      'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif',
    padding: 18,
    '--fup-accent': sceneColors.primary,
    '--fup-accent-soft': sceneColors.soft,
    '--fup-accent-border': sceneColors.border,
  } as CSSProperties;

  const photoByStage = (stage: FollowUpPhotoStage) =>
    summary.photos.find((photo) => photo.stage === stage) ?? null;

  // P1-02：本次复诊 10 秒速览（网页预览与 PNG 导出同源 DOM）
  const activeMedCount = meds.filter((med) => med.isActive).length;
  const reconcileTakingBoth = reconciliations.some(
    (pair) => pair.status === 'taking_both',
  );
  const reconcileBrief =
    reconciliations.length === 0
      ? '暂无待核对用药差异'
      : reconciliations
          .map((pair) => {
            const activeBrand = pair.active.drugName.replace(/（.*）$/, '');
            const purchaseBrand = pair.purchase.drugName.replace(/（.*）$/, '');
            if (pair.status === 'taking_both') {
              return `家属自述同服 ${activeBrand} × ${purchaseBrand}（同含${pair.activeIngredient}），疑似重复用药，请优先核对`;
            }
            return `待核对 ${reconciliations.length} 笔用药差异：在服 ${activeBrand} × 医保购药 ${purchaseBrand}（同含${pair.activeIngredient}）`;
          })
          .join('；');
  const labsBrief =
    labs.length === 0
      ? '暂无检验记录'
      : summary.trendAlerts.length > 0
        ? summary.trendAlerts[0].summary
        : summary.abnormalLabs.length > 0
          ? `近期 ${summary.abnormalLabs.length} 项指标异常，请结合趋势复核`
          : summary.labInterpretation === 'no_reference'
            ? LAB_INTERPRETATION_TEXT.no_reference
            : '已录入检验记录，暂未见异常趋势';
  const appealBriefParts = [
    ...draft.appeals,
    draft.customAppeal.trim(),
  ].filter(Boolean);
  const appealBrief =
    appealBriefParts.length > 0 ? appealBriefParts.join('、') : '待补充';
  const chronicBrief =
    summary.member.chronicConditions.length > 0
      ? summary.member.chronicConditions.join('、')
      : '暂无慢病';
  const briefRows: {
    key: string;
    label: string;
    value: string;
    tone: 'danger' | 'normal';
  }[] = [
    {
      key: 'reconcile',
      label: '优先核对',
      value: reconcileBrief,
      tone:
        reconciliations.length > 0 || reconcileTakingBoth ? 'danger' : 'normal',
    },
    {
      key: 'labs',
      label: '近期变化',
      value: labsBrief,
      tone:
        summary.trendAlerts.length > 0 || summary.abnormalLabs.length > 0
          ? 'danger'
          : 'normal',
    },
    { key: 'appeals', label: '家属本次诉求', value: appealBrief, tone: 'normal' },
    {
      key: 'profile',
      label: '关键画像',
      value: `${summary.member.age} 岁｜${chronicBrief}｜在服 ${activeMedCount} 种`,
      tone: 'normal',
    },
  ];

  const genderLabel = member.gender === 'male' ? '男' : '女';
  const showPhotoModule = summary.hasPhotos;
  // V5.1 P1-3：顺序编号 01-04 固定，照片模块动态插为 05，后续模块顺延不跳号
  const noTriggers = showPhotoModule ? '06' : '05';
  const noAppeals = showPhotoModule ? '07' : '06';

  return (
    <div ref={exportRef} data-summary-card style={rootStyle}>
      {/* 工具栏：纯阅读视图 + 打开聚焦编辑抽屉（导出时隐藏） */}
      {!exporting && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            marginBottom: 10,
          }}
        >
          <span style={{ color: '#94a3b8', fontSize: 10.5, fontWeight: 600 }}>
            医生阅读视图 · 可直接出示或导出
          </span>
          <button
            type="button"
            data-edit-toggle
            onClick={onEdit}
            style={{
              minHeight: 44,
              flexShrink: 0,
              border: '1px solid #e2e8f0',
              borderRadius: 999,
              background: '#ffffff',
              color: '#475569',
              fontSize: 11.5,
              fontWeight: 700,
              padding: '0 14px',
              cursor: 'pointer',
            }}
          >
            ✏️ 编辑/补充主诉与诉求
          </button>
        </div>
      )}

      {/* SBAR 临床横幅：场景色 + 患者关键信息条 + 生成时间 */}
      <div
        data-summary-banner
        style={{
          background: sceneColors.primary,
          borderRadius: 12,
          color: '#ffffff',
          padding: '12px 14px',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <div style={{ fontSize: 14.5, fontWeight: 800, letterSpacing: 0.3, minWidth: 0 }}>
            复诊病情摘要 · {SCENE_LABELS[summary.scene]}
          </div>
          <div style={{ fontSize: 9.5, opacity: 0.85, flexShrink: 0, textAlign: 'right', lineHeight: 1.5 }}>
            家医袋 · 生成
            <br />
            {formatStamp()}
          </div>
        </div>
        <div style={{ fontSize: 12, fontWeight: 600, marginTop: 6, opacity: 0.95 }}>
          {member.name}（{member.relation}） · {summary.member.age} 岁 · {genderLabel} · 血型{' '}
          {summary.member.bloodType ?? '未记录'}
        </div>
      </div>

      {/* 高危提醒条：过敏/手术/用药出血风险红条，否则安抚绿 pill */}
      {riskItems.length > 0 ? (
        <div
          data-risk-bar
          style={{
            background: '#dc2626',
            borderRadius: 10,
            color: '#ffffff',
            fontSize: 11.5,
            fontWeight: 700,
            lineHeight: 1.6,
            marginTop: 8,
            padding: '8px 10px',
          }}
        >
          🔴 高危提醒：{riskItems.join(' · ')}
        </div>
      ) : (
        <div
          data-risk-bar
          style={{
            display: 'inline-block',
            background: '#f0fdf4',
            border: '1px solid #bbf7d0',
            borderRadius: 999,
            color: '#166534',
            fontSize: 11,
            fontWeight: 700,
            marginTop: 8,
            padding: '5px 12px',
          }}
        >
          🟢 无已知药物过敏 · 无高危用药提醒
        </div>
      )}
      {/* P1-02：医生 10 秒速览顶卡（位于 01-06 摘要区块最上方，PNG 同源导出） */}
      <div
        data-ten-second-brief
        style={{
          background: '#0f172a',
          borderRadius: 12,
          color: '#f8fafc',
          marginTop: 10,
          padding: '10px 12px',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            marginBottom: 6,
          }}
        >
          <span style={{ fontSize: 12.5, fontWeight: 800, letterSpacing: 0.4 }}>
            本次复诊 10 秒速览
          </span>
          <span
            style={{
              background: reconcileTakingBoth ? '#dc2626' : '#0d9488',
              borderRadius: 999,
              color: '#ffffff',
              fontSize: 9.5,
              fontWeight: 700,
              padding: '2px 8px',
              flexShrink: 0,
            }}
          >
            医生先看这里
          </span>
        </div>
        {briefRows.map((row) => {
          const highlight = row.tone === 'danger';
          return (
            <div
              key={row.key}
              data-brief-row={row.key}
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                background: highlight ? '#7f1d1d' : 'rgba(255,255,255,0.08)',
                border: highlight
                  ? '1px solid #fca5a5'
                  : '1px solid rgba(255,255,255,0.12)',
                borderRadius: 8,
                marginTop: 4,
                padding: '5px 8px',
                lineHeight: 1.55,
              }}
            >
              <span
                style={{
                  color: highlight ? '#fecaca' : '#94a3b8',
                  fontSize: 10.5,
                  fontWeight: 700,
                  flexShrink: 0,
                  whiteSpace: 'nowrap',
                }}
              >
                {row.label}
              </span>
              <span
                style={{
                  color: highlight ? '#ffffff' : '#e2e8f0',
                  fontSize: 11,
                  fontWeight: highlight ? 700 : 500,
                  minWidth: 0,
                  wordBreak: 'break-word',
                }}
              >
                {row.value}
              </span>
            </div>
          );
        })}
      </div>

      {/* 01 基本信息与既往史（V5.1：顺序编号首位，关键风险已置顶横幅） */}
      <ModuleBlock no="01" title="基本信息与既往史">
        <div style={{ ...bodyTextStyle, fontWeight: 600 }}>
          {summary.member.age} 岁 · {genderLabel}
          {summary.member.bloodType ? ` · 血型 ${summary.member.bloodType}` : ''} · 过敏史：
          {summary.member.allergies.length > 0
            ? summary.member.allergies.join('、')
            : '无已知药物过敏'}
        </div>
        <div style={{ marginTop: 6 }}>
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

      {/* 02 当前主诉 + 场景专属首屏速览（含核心趋势与近期异常指标） */}
      <ModuleBlock no="02" title={SCENE_MODULE2_TITLES[summary.scene]}>
        {/* V5-M1：通用场景存在趋势卡时不再渲染重复的绿色速览框（每个趋势只出现一次） */}
        {(summary.scene !== 'general' || summary.trendAlerts.length === 0) && (
          <div
            data-scene-headline
            style={{
              background: sceneColors.soft,
              border: `1px solid ${sceneColors.border}`,
              borderRadius: 10,
              color: sceneColors.primary,
              fontSize: 11.5,
              fontWeight: 700,
              lineHeight: 1.6,
              padding: '7px 9px',
            }}
          >
            {summary.sceneHeadline}
          </div>
        )}

        {summary.scene === 'general' && summary.trendAlerts.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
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

        {summary.scene === 'pediatric' && (
          <>
            <div style={{ ...subLabelStyle, marginTop: 8 }}>近 7 天体温曲线</div>
            {summary.feverCurve.length >= 2 ? (
              <Sparkline
                points={summary.feverCurve.map((point) => ({
                  date: point.recordedAt.slice(0, 10),
                  value: point.temperature,
                }))}
                limit={38.5}
                limitLabel="发热线"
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
                  ? '未触发间隔/次数锁（不代表适合服用，不建议自行交替用药，请遵医嘱）'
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
        )}

        {/* V5-M1：皮肤身体图仅在编辑抽屉选中 ≥1 部位后渲染到主卡（只读） */}
        {draft.dermRegions.length > 0 && (
          <div style={{ marginTop: 8 }}>
            <div style={subLabelStyle}>皮肤患处标注</div>
            <DermBodyMapSvg selected={draft.dermRegions} />
            {draft.dermSymptoms.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                {draft.dermSymptoms.map((symptom) => (
                  <Chip key={symptom} text={symptom} tone="rose" active />
                ))}
              </div>
            )}
            <div style={{ ...bodyTextStyle, marginTop: 6 }}>
              部位：{draft.dermRegions.join('、')}
            </div>
          </div>
        )}

        {/* V5.1 P1-3：核心指标与检验异常并入 02 主诉模块，保证可见编号严格升序 */}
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
          <div style={emptyTextStyle}>{LAB_INTERPRETATION_TEXT[summary.labInterpretation]}</div>
        )}
        <div style={{ ...subLabelStyle, marginTop: 8 }}>当前主诉</div>
        <div style={{ ...bodyTextStyle, fontWeight: 600 }}>{summary.chiefComplaint}</div>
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
                    background: index === 0 ? 'transparent' : 'var(--fup-accent-border, #99f6e4)',
                  }}
                />
                <div
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: 999,
                    background: node.date ? 'var(--fup-accent, #0d9488)' : '#cbd5e1',
                    flexShrink: 0,
                  }}
                />
                <div
                  style={{
                    flex: 1,
                    height: 2,
                    background:
                      index === summary.timeline.length - 1
                        ? 'transparent'
                        : 'var(--fup-accent-border, #99f6e4)',
                  }}
                />
              </div>
              <div
                style={{
                  fontSize: 9.5,
                  fontWeight: 800,
                  color: 'var(--fup-accent, #0f766e)',
                  marginTop: 3,
                }}
              >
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

      {/* 04 治疗记录（V5.1：核心指标与检验异常已并入 02 主诉模块） */}
      <ModuleBlock no="04" title="治疗记录">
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
          {/* V6-M2：用药差异核对子块（不新增模块编号，PNG 同源导出） */}
          {reconciliations.length > 0 && (
            <div
              data-recon-summary
              style={{
                border: '1px solid #e2e8f0',
                borderRadius: 10,
                marginTop: 6,
                padding: '8px 10px',
              }}
            >
              <div style={{ ...subLabelStyle, marginBottom: 4 }}>
                用药差异核对（档案在服 × 医保购药）
              </div>
              {reconciliations.map((pair) => {
                const handover = buildReconciliationHandover(pair);
                const tone =
                  handover.badgeTone === 'red'
                    ? { background: '#fef2f2', color: '#b91c1c', border: '#fecaca' }
                    : handover.badgeTone === 'amber'
                      ? { background: '#fffbeb', color: '#92400e', border: '#fde68a' }
                      : { background: '#f1f5f9', color: '#475569', border: '#e2e8f0' };
                return (
                  <div key={pair.id} style={{ marginTop: 4 }}>
                    <span
                      data-recon-status={pair.status}
                      style={{
                        background: tone.background,
                        border: `1px solid ${tone.border}`,
                        borderRadius: 999,
                        color: tone.color,
                        display: 'inline-block',
                        fontSize: 10,
                        fontWeight: 600,
                        padding: '2px 8px',
                      }}
                    >
                      {handover.badgeText}
                    </span>
                    <div
                      data-recon-summary-line
                      style={{
                        color: '#334155',
                        fontSize: 11,
                        lineHeight: 1.7,
                        marginTop: 4,
                      }}
                    >
                      {handover.summaryLine}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
      </ModuleBlock>

      {/* 病情照片对比（动态插为 05）：只读展示，上传/更换/删除均在编辑抽屉内完成 */}
      {showPhotoModule && (
        <ModuleBlock no="05" title="病情照片对比" photos>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            {(['before', 'during', 'current'] as const).map((stage) => {
              const photo = photoByStage(stage);
              if (!photo) return null;
              return (
                <div key={stage} style={{ minWidth: 0 }}>
                  <div style={{ ...subLabelStyle, textAlign: 'center' }}>{STAGE_LABELS[stage]}</div>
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
                  </div>
                </div>
              );
            })}
          </div>
        </ModuleBlock>
      )}

      {/* 诱发因素、禁忌与日常护理（无照片 05 / 有照片 06） */}
      <ModuleBlock no={noTriggers} title="诱发因素、禁忌与日常护理">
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
                key={item.warning}
                style={{
                  color: item.severity === 'critical' ? '#b91c1c' : '#92400e',
                  fontSize: 11.5,
                  lineHeight: 1.7,
                }}
              >
                · {item.severity === 'critical' ? '🔴' : '🟡'} {item.warning}（
                {item.drugNames.join('、')}）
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

      {/* 本次复诊诉求（无照片 06 / 有照片 07，只读，编辑在抽屉内完成） */}
      <ModuleBlock no={noAppeals} title="本次复诊诉求">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {draft.appeals.map((appeal) => (
            <Chip key={appeal} text={appeal} tone="teal" active />
          ))}
          {draft.appeals.length === 0 && !draft.customAppeal.trim() && (
            <span style={emptyTextStyle}>未填写</span>
          )}
        </div>
        {draft.customAppeal.trim() && (
          <div style={{ ...bodyTextStyle, marginTop: 6 }}>其他诉求：{draft.customAppeal.trim()}</div>
        )}
      </ModuleBlock>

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