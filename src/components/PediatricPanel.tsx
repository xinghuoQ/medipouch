import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Plus,
  ShieldAlert,
  Syringe,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { db } from '../db/dexieDb';
import {
  ANTIPYRETIC_RULES,
  PEDIATRIC_RED_FLAGS,
  evaluateAntipyreticGuard,
  maxLockReleaseAt,
} from '../engine/pediatricGuard';
import type {
  AntipyreticGuardStatus,
  FeverMedClass,
  FeverMedLog,
  MemberPouch,
  VaccineRecord,
  VitalRecord,
} from '../types';

const MED_NAME_DEFAULTS: Record<FeverMedClass, string> = {
  ibuprofen: '美林（布洛芬混悬液）',
  acetaminophen: '泰诺林（对乙酰氨基酚）',
};

const inputClass =
  'h-11 w-full rounded-xl bg-slate-50 px-3 text-sm text-slate-800 ring-1 ring-slate-200 outline-none focus:ring-2 focus:ring-teal-500';

function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function fmtMinutes(minutes: number): string {
  if (minutes >= 60) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m > 0 ? `${h}小时${m}分钟` : `${h}小时`;
  }
  return `${minutes}分钟`;
}

function fmtClock(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function daysUntil(dateStr: string): number {
  const due = new Date(`${dateStr}T00:00:00`);
  const today = new Date(`${todayIso()}T00:00:00`);
  return Math.round((due.getTime() - today.getTime()) / 86400000);
}

interface BlockInfo {
  medClass: FeverMedClass;
  status: AntipyreticGuardStatus;
  releaseAt: string | null;
}

/** 红色过量拦截弹窗：冷却不足或 24h 次数已满时禁止记录。 */
function OverdoseBlockModal({
  info,
  onClose,
}: {
  info: BlockInfo;
  onClose: () => void;
}) {
  const { status } = info;
  const label = ANTIPYRETIC_RULES[info.medClass].label;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-6 backdrop-blur-sm"
      role="alertdialog"
      aria-modal="true"
      aria-label="退烧药过量拦截"
    >
      <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl ring-2 ring-red-500">
        <div className="flex items-center gap-2">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-red-600 text-white">
            <ShieldAlert size={20} />
          </span>
          <h3 className="text-base font-bold text-red-600">
            暂不能服用{label}
          </h3>
        </div>

        {status.blockReason === 'max_24h_reached' ? (
          <p className="mt-3 text-sm leading-6 text-slate-800">
            24 小时内已记录{' '}
            <span className="font-bold text-red-600">
              {status.dosesLast24h}/{status.maxDosesPer24h} 次
            </span>
            ，已达安全上限，禁止再服。
            {info.releaseAt && (
              <>
                最早可再服时间：
                <span className="font-semibold">
                  {fmtClock(info.releaseAt)}
                </span>
                。
              </>
            )}
          </p>
        ) : (
          <p className="mt-3 text-sm leading-6 text-slate-800">
            距离上次服药不足 {status.minIntervalHours} 小时，还需等待{' '}
            <span className="font-bold text-red-600">
              {fmtMinutes(status.remainingCooldownMinutes)}
            </span>
            {status.nextSafeAt && (
              <>
                （最早{' '}
                <span className="font-semibold">
                  {fmtClock(status.nextSafeAt)}
                </span>
                ）。
              </>
            )}
          </p>
        )}

        <div className="mt-3 rounded-xl bg-red-50 p-3 text-xs leading-5 text-red-700 ring-1 ring-red-200">
          切勿与含相同成分的复方感冒药叠加使用，防止过量中毒。如持续高热不退或精神差，请立即就医。
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-4 h-12 w-full rounded-2xl bg-red-600 text-sm font-semibold text-white active:bg-red-700"
        >
          我知道了
        </button>
      </div>
    </div>
  );
}

/**
 * 儿童守护套件（age < 14 自动挂载于「在吃什么药」顶部）：
 * 双退烧冷却卡 + 高热红旗清单 + 疫苗本。只做时间锁，不做剂量计算。
 */
export function PediatricPanel({ member }: { member: MemberPouch }) {
  const [logs, setLogs] = useState<FeverMedLog[]>([]);
  const [vaccines, setVaccines] = useState<VaccineRecord[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [blockInfo, setBlockInfo] = useState<BlockInfo | null>(null);
  const [redFlagsOpen, setRedFlagsOpen] = useState(false);
  const [vaccineFormOpen, setVaccineFormOpen] = useState(false);
  const [vaccineForm, setVaccineForm] = useState({
    vaccineName: '',
    doseLabel: '',
    dueDate: todayIso(),
  });
  const [vaccineError, setVaccineError] = useState('');

  const load = useCallback(async () => {
    const [logList, vaccineList] = await Promise.all([
      db.feverMedLogs.where('memberId').equals(member.id).toArray(),
      db.vaccines.where('memberId').equals(member.id).toArray(),
    ]);
    setLogs(logList);
    setVaccines(vaccineList);
  }, [member.id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const nowIso = useMemo(() => new Date(nowMs).toISOString(), [nowMs]);
  const guards = useMemo(
    () =>
      (['ibuprofen', 'acetaminophen'] as const).map((medClass) =>
        evaluateAntipyreticGuard(logs, medClass, nowIso),
      ),
    [logs, nowIso],
  );

  const upcoming = useMemo(
    () =>
      vaccines
        .filter((v) => v.status === 'upcoming')
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [vaccines],
  );
  const done = useMemo(
    () =>
      vaccines
        .filter((v) => v.status === 'done')
        .sort((a, b) =>
          (b.completedDate ?? b.dueDate).localeCompare(a.completedDate ?? a.dueDate),
        ),
    [vaccines],
  );

  const handleLog = async (medClass: FeverMedClass) => {
    const takenAt = new Date().toISOString();
    const status = evaluateAntipyreticGuard(logs, medClass, takenAt);
    if (!status.canTakeNow) {
      setBlockInfo({
        medClass,
        status,
        releaseAt:
          status.blockReason === 'max_24h_reached'
            ? maxLockReleaseAt(logs, medClass, takenAt)
            : status.nextSafeAt,
      });
      return;
    }
    await db.feverMedLogs.put({
      id: newId('fml'),
      memberId: member.id,
      medClass,
      medName: MED_NAME_DEFAULTS[medClass],
      takenAt,
    });
    setNowMs(Date.now());
    await load();
  };

  const markVaccineDone = async (vaccine: VaccineRecord) => {
    await db.vaccines.update(vaccine.id, {
      status: 'done',
      completedDate: todayIso(),
    });
    await load();
  };

  const addVaccine = async () => {
    const name = vaccineForm.vaccineName.trim();
    if (!name) {
      setVaccineError('请填写疫苗名称');
      return;
    }
    if (!vaccineForm.dueDate) {
      setVaccineError('请选择应种日期');
      return;
    }
    await db.vaccines.put({
      id: newId('vac'),
      memberId: member.id,
      vaccineName: name,
      doseLabel: vaccineForm.doseLabel.trim() || '第1剂',
      dueDate: vaccineForm.dueDate,
      status: 'upcoming',
    });
    setVaccineForm({ vaccineName: '', doseLabel: '', dueDate: todayIso() });
    setVaccineError('');
    setVaccineFormOpen(false);
    await load();
  };

  return (
    <section className="mt-2 space-y-2" aria-label="儿童守护">
      <div className="rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-sky-200/80">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            🧒 退烧安全锁
          </h3>
          <span className="text-[10px] text-slate-400">
            只锁间隔与次数，剂量遵医嘱
          </span>
        </div>

        <div className="mt-2 grid grid-cols-1 gap-2">
          {guards.map((status) => {
            const rule = ANTIPYRETIC_RULES[status.medClass];
            const blocked = !status.canTakeNow;
            return (
              <div
                key={status.medClass}
                className={`rounded-xl p-3 ring-1 ${
                  blocked
                    ? 'bg-amber-50/70 ring-amber-200'
                    : 'bg-emerald-50/60 ring-emerald-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900">
                    {rule.label}
                    <span className="ml-1.5 text-[10px] font-normal text-slate-400">
                      间隔≥{rule.minIntervalHours}h · 24h≤
                      {rule.maxDosesPer24h}次
                    </span>
                  </p>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ${
                      blocked
                        ? 'bg-amber-100 text-amber-800 ring-amber-200'
                        : 'bg-emerald-100 text-emerald-700 ring-emerald-200'
                    }`}
                  >
                    24h 已服 {status.dosesLast24h}/{status.maxDosesPer24h} 次
                  </span>
                </div>

                <p
                  className={`mt-1.5 flex items-center gap-1 text-xs ${
                    blocked ? 'text-amber-800' : 'text-emerald-700'
                  }`}
                >
                  <Clock size={13} className="shrink-0" />
                  {status.blockReason === 'max_24h_reached'
                    ? '24 小时次数已满，今日禁止再服'
                    : status.blockReason === 'cooldown'
                      ? `冷却中：还需等待 ${fmtMinutes(status.remainingCooldownMinutes)}`
                      : '未触发间隔/次数锁（不代表适合服用，不建议自行交替用药，请遵医嘱）'}
                </p>
                {status.lastTakenAt && (
                  <p className="mt-0.5 text-[10px] text-slate-400">
                    上次服用 {fmtClock(status.lastTakenAt)}
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => void handleLog(status.medClass)}
                  className={`mt-2 flex h-11 w-full items-center justify-center gap-1 rounded-xl text-xs font-semibold ring-1 ${
                    blocked
                      ? 'bg-white text-red-600 ring-red-200 active:bg-red-50'
                      : 'bg-teal-600 text-white ring-teal-600 active:bg-teal-700'
                  }`}
                >
                  <Plus size={14} />
                  记录服用{rule.label}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">
        <button
          type="button"
          onClick={() => setRedFlagsOpen((open) => !open)}
          aria-expanded={redFlagsOpen}
          className="flex min-h-11 w-full items-center justify-between gap-2 p-3.5 text-left"
        >
          <span className="flex items-center gap-1.5 text-sm font-semibold text-red-600">
            <AlertTriangle size={15} />
            高热红旗清单（出现任一项立即就医）
          </span>
          {redFlagsOpen ? (
            <ChevronUp size={16} className="shrink-0 text-slate-400" />
          ) : (
            <ChevronDown size={16} className="shrink-0 text-slate-400" />
          )}
        </button>
        {redFlagsOpen && (
          <ul className="space-y-1.5 px-3.5 pb-3.5">
            {PEDIATRIC_RED_FLAGS.map((flag) => (
              <li
                key={flag}
                className="flex items-start gap-1.5 text-xs leading-5 text-slate-700"
              >
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" />
                {flag}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-slate-200/70">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Syringe size={15} className="text-sky-600" />
            疫苗本
          </h3>
          <button
            type="button"
            onClick={() => setVaccineFormOpen((open) => !open)}
            className="flex h-11 items-center gap-1 rounded-xl bg-sky-50 px-3 text-xs font-medium text-sky-700 ring-1 ring-sky-200 active:bg-sky-100"
          >
            <Plus size={14} />
            添加疫苗
          </button>
        </div>

        {vaccineFormOpen && (
          <div className="mt-2 space-y-2 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
            <input
              value={vaccineForm.vaccineName}
              onChange={(e) =>
                setVaccineForm((prev) => ({ ...prev, vaccineName: e.target.value }))
              }
              placeholder="疫苗名称，如：流感疫苗（四价）"
              className={inputClass}
              aria-label="疫苗名称"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                value={vaccineForm.doseLabel}
                onChange={(e) =>
                  setVaccineForm((prev) => ({ ...prev, doseLabel: e.target.value }))
                }
                placeholder="剂次，如：第1剂"
                className={inputClass}
                aria-label="剂次"
              />
              <input
                type="date"
                value={vaccineForm.dueDate}
                onChange={(e) =>
                  setVaccineForm((prev) => ({ ...prev, dueDate: e.target.value }))
                }
                className={inputClass}
                aria-label="应种日期"
              />
            </div>
            {vaccineError && (
              <p className="text-xs text-red-500" role="alert">
                {vaccineError}
              </p>
            )}
            <button
              type="button"
              onClick={() => void addVaccine()}
              className="h-11 w-full rounded-xl bg-teal-600 text-xs font-semibold text-white active:bg-teal-700"
            >
              保存疫苗
            </button>
          </div>
        )}

        {upcoming.length === 0 && done.length === 0 ? (
          <p className="mt-2 text-center text-xs text-slate-400">
            暂无疫苗记录
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100">
            {upcoming.map((vaccine) => {
              const days = daysUntil(vaccine.dueDate);
              return (
                <li
                  key={vaccine.id}
                  className="flex min-h-11 items-center justify-between gap-2 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm text-slate-800">
                      {vaccine.vaccineName}
                      <span className="ml-1 text-[10px] text-slate-400">
                        {vaccine.doseLabel}
                      </span>
                    </p>
                    <p className="text-[10px] text-sky-600">
                      {vaccine.dueDate} ·{' '}
                      {days > 0
                        ? `还有 ${days} 天`
                        : days === 0
                          ? '今天应种'
                          : `已逾期 ${-days} 天`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void markVaccineDone(vaccine)}
                    className="flex h-11 shrink-0 items-center gap-1 rounded-xl bg-emerald-50 px-3 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200 active:bg-emerald-100"
                  >
                    <Check size={14} />
                    标记已种
                  </button>
                </li>
              );
            })}
            {done.map((vaccine) => (
              <li
                key={vaccine.id}
                className="flex min-h-11 items-center justify-between gap-2 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm text-slate-500">
                    {vaccine.vaccineName}
                    <span className="ml-1 text-[10px] text-slate-400">
                      {vaccine.doseLabel}
                    </span>
                  </p>
                  <p className="text-[10px] text-slate-400">
                    已接种 {vaccine.completedDate ?? vaccine.dueDate}
                  </p>
                </div>
                <span className="flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] text-emerald-600 ring-1 ring-emerald-100">
                  <Check size={11} />
                  已完成
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {blockInfo && (
        <OverdoseBlockModal
          info={blockInfo}
          onClose={() => setBlockInfo(null)}
        />
      )}
    </section>
  );
}

/** 生长曲线卡（age < 14 自动挂载于「体检与指标」）：身高/体重趋势 + 快捷录入。 */
export function PediatricGrowthCard({ member }: { member: MemberPouch }) {
  const [vitals, setVitals] = useState<VitalRecord[]>([]);
  const [metric, setMetric] = useState<'height' | 'weight'>('height');
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({ value: '', date: todayIso() });
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const list = await db.vitals.where('memberId').equals(member.id).toArray();
    setVitals(list.filter((v) => v.type === 'height' || v.type === 'weight'));
  }, [member.id]);

  useEffect(() => {
    void load();
  }, [load]);

  // V5-M1：数值过滤 + 同日去重 + 时间升序，保证身高 6 点折线端到端连续（与体重一致）
  const series = useMemo(() => {
    const byDate = new Map<string, number>();
    for (const record of vitals) {
      if (record.type !== metric) continue;
      const value = Number(record.value1);
      if (!Number.isFinite(value) || value <= 0) continue;
      byDate.set(record.measuredAt.slice(0, 10), value);
    }
    return [...byDate.entries()]
      .map(([date, value]) => ({ date, value }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [vitals, metric]);

  const unit = metric === 'height' ? 'cm' : 'kg';
  const latest = series[series.length - 1];

  const addPoint = async () => {
    const value = Number(form.value);
    if (!Number.isFinite(value) || value <= 0 || value > 300) {
      setError('请填写有效数值');
      return;
    }
    if (!form.date) {
      setError('请选择日期');
      return;
    }
    await db.vitals.put({
      id: newId('vital'),
      memberId: member.id,
      measuredAt: `${form.date}T12:00:00+08:00`,
      type: metric,
      value1: value,
    });
    setForm({ value: '', date: todayIso() });
    setError('');
    setFormOpen(false);
    await load();
  };

  return (
    <section className="mt-2 rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-sky-200/80" aria-label="生长曲线">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900">📈 生长曲线</h3>
        <div className="flex items-center gap-1.5">
          <div className="flex rounded-lg bg-slate-100 p-0.5">
            {(['height', 'weight'] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setMetric(key)}
                aria-pressed={metric === key}
                className={`h-9 rounded-md px-2.5 text-xs font-medium ${
                  metric === key
                    ? 'bg-white text-sky-700 shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                {key === 'height' ? '身高' : '体重'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setFormOpen((open) => !open)}
            aria-label="快捷录入生长数据"
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-sky-50 text-sky-700 ring-1 ring-sky-200 active:bg-sky-100"
          >
            <Plus size={16} />
          </button>
        </div>
      </div>

      {formOpen && (
        <div className="mt-2 space-y-2 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
          <div className="grid grid-cols-2 gap-2">
            <input
              value={form.value}
              onChange={(e) => setForm((prev) => ({ ...prev, value: e.target.value }))}
              inputMode="decimal"
              placeholder={metric === 'height' ? '身高 cm' : '体重 kg'}
              className={inputClass}
              aria-label={metric === 'height' ? '身高数值' : '体重数值'}
            />
            <input
              type="date"
              value={form.date}
              onChange={(e) => setForm((prev) => ({ ...prev, date: e.target.value }))}
              className={inputClass}
              aria-label="测量日期"
            />
          </div>
          {error && (
            <p className="text-xs text-red-500" role="alert">
              {error}
            </p>
          )}
          <button
            type="button"
            onClick={() => void addPoint()}
            className="h-11 w-full rounded-xl bg-teal-600 text-xs font-semibold text-white active:bg-teal-700"
          >
            保存{metric === 'height' ? '身高' : '体重'}记录
          </button>
        </div>
      )}

      {series.length === 0 ? (
        <p className="mt-3 text-center text-xs text-slate-400">
          暂无{metric === 'height' ? '身高' : '体重'}记录，点 + 快捷录入
        </p>
      ) : (
        <>
          <p className="mt-1 text-[11px] text-slate-400">
            最近 {latest.date}：{latest.value} {unit} · 共 {series.length} 次
          </p>
          <div className="mt-2 h-[160px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={series}
                margin={{ top: 8, right: 24, left: -16, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 10, fill: '#94a3b8' }}
                  tickFormatter={(value) => String(value).slice(0, 7)}
                  interval={0}
                  minTickGap={2}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  domain={['auto', 'auto']}
                  tick={{ fontSize: 10, fill: '#94a3b8' }}
                  axisLine={false}
                  tickLine={false}
                  width={40}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid #e2e8f0',
                    fontSize: 12,
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="value"
                  name={metric === 'height' ? '身高' : '体重'}
                  unit={unit}
                  stroke="#0284c7"
                  strokeWidth={2}
                  connectNulls
                  isAnimationActive={false}
                  dot={{ r: 3, fill: '#0284c7' }}
                  activeDot={{ r: 5 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </section>
  );
}
