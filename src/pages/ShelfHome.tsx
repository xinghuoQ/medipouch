import { useEffect, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Lock,
  Pencil,
  Pill,
  Plus,
  Settings,
  TrendingUp,
  X,
} from 'lucide-react';
import PinModal, { sha256Hex } from '../components/PinModal';
import SettingsDrawer from '../components/SettingsDrawer';
import KnowledgeLookupModal from '../components/KnowledgeLookupModal';
import { db } from '../db/dexieDb';
import { DEMO_PIN_HASH } from '../data/demoSeed';
import {
  buildDeterministicSnapshot,
  computeMedStats,
} from '../engine/snapshotBuilder';
import { evaluateAntipyreticGuard } from '../engine/pediatricGuard';
import type { Gender, MemberPouch } from '../types';

interface ShelfHomeProps {
  members: MemberPouch[];
  ready: boolean;
  unlockedIds: string[];
  onUnlock: (memberId: string) => void;
  onOpenPouch: (memberId: string) => void;
  onMembersChanged: () => void | Promise<void>;
}

interface PouchSummary {
  pendingMeds: number;
  abnormal: number;
  rising: number;
  dietaryCount: number;
}

const themes: Record<
  MemberPouch['themeColor'],
  { tab: string; card: string; dot: string }
> = {
  amber: {
    tab: 'bg-amber-200/90 text-amber-900',
    card: 'from-amber-50 to-white ring-amber-100',
    dot: 'bg-amber-400',
  },
  mint: {
    tab: 'bg-emerald-200/90 text-emerald-900',
    card: 'from-emerald-50 to-white ring-emerald-100',
    dot: 'bg-emerald-400',
  },
  sky: {
    tab: 'bg-sky-200/90 text-sky-900',
    card: 'from-sky-50 to-white ring-sky-100',
    dot: 'bg-sky-400',
  },
  yellow: {
    tab: 'bg-yellow-200/90 text-yellow-900',
    card: 'from-yellow-50 to-white ring-yellow-100',
    dot: 'bg-yellow-400',
  },
  slate: {
    tab: 'bg-slate-200/90 text-slate-700',
    card: 'from-slate-100 to-white ring-slate-200',
    dot: 'bg-slate-400',
  },
};

const themeLabels: Record<MemberPouch['themeColor'], string> = {
  amber: '暖杏',
  mint: '薄荷',
  sky: '天空蓝',
  yellow: '奶黄',
  slate: '雾灰',
};

/** 档案架徽章完全由确定性快照驱动（与 LLM 上下文同一事实来源）。 */
function buildPouchSummary(
  member: MemberPouch,
  meds: Parameters<typeof computeMedStats>[0],
  labs: Parameters<typeof buildDeterministicSnapshot>[1],
): PouchSummary {
  const snapshot = buildDeterministicSnapshot(member, labs, meds);
  const stats = computeMedStats(meds);
  return {
    pendingMeds: stats.pendingToday,
    abnormal: snapshot.labEvaluations.filter(
      (item) =>
        item.status === 'high' ||
        item.status === 'low' ||
        item.status === 'red_flag',
    ).length,
    rising: snapshot.trendAlerts.filter(
      (trend) => trend.trendAlert === 'rising_toward_limit',
    ).length,
    dietaryCount: snapshot.dietaryWarnings.length,
  };
}

function splitTags(raw: string): string[] {
  return raw
    .split(/[、,，;；\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** 手术/输血史条目内含空格（如「2019年 胆囊切除术」），仅按顿号/逗号/分号分隔。 */
function splitHistoryTags(raw: string): string[] {
  return raw
    .split(/[、,，;；]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

interface EditorForm {
  name: string;
  relation: string;
  gender: Gender;
  birthYear: string;
  bloodType: string;
  themeColor: MemberPouch['themeColor'];
  allergies: string;
  chronicConditions: string;
  surgeries: string;
  transfusions: string;
  contactName: string;
  contactPhone: string;
  pin: string;
  removeLock: boolean;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

function GroupField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="block">
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <div className="mt-1">{children}</div>
    </div>
  );
}

const inputClass =
  'h-11 w-full rounded-xl bg-slate-50 px-3 text-sm text-slate-800 ring-1 ring-slate-200 outline-none focus:ring-2 focus:ring-teal-500';

function PouchEditorModal({
  member,
  onClose,
  onSaved,
}: {
  member: MemberPouch | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [form, setForm] = useState<EditorForm>(() => ({
    name: member?.name ?? '',
    relation: member?.relation ?? '',
    gender: member?.gender ?? 'male',
    birthYear: String(member?.birthYear ?? 1980),
    bloodType: member?.bloodType ?? '未知',
    themeColor: member?.themeColor ?? 'mint',
    allergies: member ? member.allergies.join('、') : '',
    chronicConditions: member ? member.chronicConditions.join('、') : '',
    surgeries: member?.surgeries?.join('、') ?? '',
    transfusions: member?.transfusions?.join('、') ?? '',
    contactName: member?.emergencyContact?.name ?? '',
    contactPhone: member?.emergencyContact?.phone ?? '',
    pin: '',
    removeLock: false,
  }));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof EditorForm>(key: K, value: EditorForm[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setError('');
  };

  const hasLock = Boolean(member?.pinHash);

  const handleSave = async () => {
    const name = form.name.trim();
    if (!name) {
      setError('请填写称呼');
      return;
    }
    const year = Number(form.birthYear);
    const currentYear = new Date().getFullYear();
    if (!Number.isInteger(year) || year < 1900 || year > currentYear) {
      setError(`请填写 1900 – ${currentYear} 之间的出生年份`);
      return;
    }
    const pin = form.pin.trim();
    if (pin && !/^\d{4}$/.test(pin)) {
      setError('PIN 必须为 4 位数字');
      return;
    }
    if (form.removeLock && !hasLock) {
      setError('该档案袋尚未加锁');
      return;
    }

    setSaving(true);
    try {
      let pinHash = member?.pinHash;
      if (form.removeLock) pinHash = undefined;
      if (pin) pinHash = await sha256Hex(pin);

      const contactName = form.contactName.trim();
      const contactPhone = form.contactPhone.trim();
      const next: MemberPouch = {
        id:
          member?.id ??
          `m_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        name,
        relation: form.relation.trim() || '家人',
        gender: form.gender,
        birthYear: year,
        bloodType: form.bloodType === '未知' ? undefined : form.bloodType,
        themeColor: form.themeColor,
        allergies: splitTags(form.allergies),
        chronicConditions: splitTags(form.chronicConditions),
        surgeries: splitHistoryTags(form.surgeries),
        transfusions: splitHistoryTags(form.transfusions),
        emergencyContact:
          contactName || contactPhone
            ? { name: contactName || '紧急联系人', phone: contactPhone }
            : undefined,
        pinHash,
        isDemo: member?.isDemo,
      };
      await db.members.put(next);
      await onSaved();
      onClose();
    } catch {
      setError('保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={member ? `编辑${member.name}的档案袋` : '新建档案袋'}
    >
      <div className="max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">
            {member ? `编辑「${member.name}」` : '新建档案袋'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 active:bg-slate-100"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mt-2 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="称呼 *">
              <input
                value={form.name}
                onChange={(event) => set('name', event.target.value)}
                placeholder="如：爸爸"
                className={inputClass}
              />
            </Field>
            <Field label="关系">
              <input
                value={form.relation}
                onChange={(event) => set('relation', event.target.value)}
                placeholder="如：父亲"
                className={inputClass}
              />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <GroupField label="性别">
              <div className="flex gap-2">
                {(['male', 'female'] as const).map((gender) => (
                  <button
                    key={gender}
                    type="button"
                    onClick={() => set('gender', gender)}
                    aria-pressed={form.gender === gender}
                    className={`h-11 flex-1 rounded-xl text-sm ring-1 ${
                      form.gender === gender
                        ? 'bg-teal-600 font-medium text-white ring-teal-600'
                        : 'bg-slate-50 text-slate-600 ring-slate-200'
                    }`}
                  >
                    {gender === 'male' ? '男' : '女'}
                  </button>
                ))}
              </div>
            </GroupField>
            <Field label="出生年份 *">
              <input
                value={form.birthYear}
                onChange={(event) => set('birthYear', event.target.value)}
                inputMode="numeric"
                placeholder="如：1964"
                className={inputClass}
              />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="血型">
              <select
                value={form.bloodType}
                onChange={(event) => set('bloodType', event.target.value)}
                className={inputClass}
              >
                {['未知', 'A', 'B', 'AB', 'O'].map((type) => (
                  <option key={type} value={type}>
                    {type === '未知' ? '未知' : `${type} 型`}
                  </option>
                ))}
              </select>
            </Field>
            <GroupField label="主题色">
              <div className="flex gap-1.5">
                {(['amber', 'mint', 'sky', 'slate'] as const).map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => set('themeColor', color)}
                    aria-label={`主题色 ${themeLabels[color]}`}
                    aria-pressed={form.themeColor === color}
                    className={`flex h-11 flex-1 items-center justify-center rounded-xl ring-1 ${
                      form.themeColor === color
                        ? 'ring-2 ring-teal-500'
                        : 'ring-slate-200'
                    } ${themes[color].tab}`}
                  >
                    <span
                      className={`h-3.5 w-3.5 rounded-full ${themes[color].dot}`}
                    />
                  </button>
                ))}
              </div>
            </GroupField>
          </div>

          <Field label="过敏史（用、或逗号分隔）">
            <input
              value={form.allergies}
              onChange={(event) => set('allergies', event.target.value)}
              placeholder="如：青霉素类、磺胺类"
              className={inputClass}
            />
          </Field>

          <Field label="慢性病（用、或逗号分隔）">
            <input
              value={form.chronicConditions}
              onChange={(event) => set('chronicConditions', event.target.value)}
              placeholder="如：高血压、2型糖尿病"
              className={inputClass}
            />
          </Field>

          <Field label="手术史（用、或逗号分隔）">
            <input
              value={form.surgeries}
              onChange={(event) => set('surgeries', event.target.value)}
              placeholder="如：2019年 腹腔镜胆囊切除术"
              data-surgeries-input
              className={inputClass}
            />
          </Field>

          <Field label="输血史（用、或逗号分隔）">
            <input
              value={form.transfusions}
              onChange={(event) => set('transfusions', event.target.value)}
              placeholder="如：2019年 术中输血400ml；无则填「无输血史」"
              data-transfusions-input
              className={inputClass}
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="紧急联系人">
              <input
                value={form.contactName}
                onChange={(event) => set('contactName', event.target.value)}
                placeholder="姓名"
                className={inputClass}
              />
            </Field>
            <Field label="联系电话">
              <input
                value={form.contactPhone}
                onChange={(event) => set('contactPhone', event.target.value)}
                inputMode="tel"
                placeholder="手机号"
                className={inputClass}
              />
            </Field>
          </div>

          <div className="rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <Lock size={14} /> PIN 加锁
                {hasLock && !form.removeLock && (
                  <span className="rounded-full bg-teal-50 px-1.5 py-0.5 text-[10px] text-teal-600">
                    已加锁
                  </span>
                )}
                {form.removeLock && (
                  <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-600">
                    保存后解锁
                  </span>
                )}
              </span>
              {hasLock && (
                <button
                  type="button"
                  onClick={() => {
                    set('removeLock', !form.removeLock);
                    if (!form.removeLock) set('pin', '');
                  }}
                  className={`flex h-11 items-center rounded-xl px-3 text-xs ${
                    form.removeLock
                      ? 'bg-white text-slate-500 ring-1 ring-slate-200'
                      : 'bg-white text-red-500 ring-1 ring-red-100'
                  }`}
                >
                  {form.removeLock ? '取消解锁' : '解除锁定'}
                </button>
              )}
            </div>
            {!form.removeLock && (
              <>
                <input
                  value={form.pin}
                  onChange={(event) => set('pin', event.target.value)}
                  inputMode="numeric"
                  maxLength={4}
                  placeholder={hasLock ? '输入新的 4 位 PIN（留空保持不变）' : '设置 4 位 PIN（可留空）'}
                  className={`${inputClass} mt-2 bg-white`}
                />
                <p className="mt-1.5 text-[10px] text-slate-400">
                  忘记 PIN 将无法查看敏感信息，请妥善保管
                </p>
              </>
            )}
          </div>

          {error && (
            <p className="text-xs text-red-500" role="alert">
              {error}
            </p>
          )}
        </div>

        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-12 flex-1 rounded-2xl bg-slate-100 text-sm font-medium text-slate-600 active:bg-slate-200"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="h-12 flex-[1.4] rounded-2xl bg-teal-600 text-sm font-semibold text-white shadow-sm shadow-teal-600/25 active:bg-teal-700 disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function ShelfHome({
  members,
  ready,
  unlockedIds,
  onUnlock,
  onOpenPouch,
  onMembersChanged,
}: ShelfHomeProps) {
  const [summaries, setSummaries] = useState<Record<string, PouchSummary>>({});
  const [vaccineBadges, setVaccineBadges] = useState<Record<string, number>>({});
  const [coolingBadges, setCoolingBadges] = useState<Record<string, boolean>>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  const [pinTarget, setPinTarget] = useState<{
    member: MemberPouch;
    next: 'open' | 'edit';
  } | null>(null);
  const [editor, setEditor] = useState<{ member: MemberPouch | null } | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [meds, labs, upcomingVaccines, feverLogs] = await Promise.all([
        db.medications.toArray(),
        db.labRecords.toArray(),
        db.vaccines.where('status').equals('upcoming').toArray(),
        db.feverMedLogs.toArray(),
      ]);
      if (cancelled) return;
      const next: Record<string, PouchSummary> = {};
      const badges: Record<string, number> = {};
      const cooling: Record<string, boolean> = {};
      const nowIso = new Date().toISOString();
      const year = new Date().getFullYear();
      const now = new Date();
      const todayStart = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
      ).getTime();
      for (const member of members) {
        next[member.id] = buildPouchSummary(
          member,
          meds.filter((med) => med.memberId === member.id),
          labs.filter((lab) => lab.memberId === member.id),
        );
        if (year - member.birthYear < 14) {
          const memberLogs = feverLogs.filter(
            (log) => log.memberId === member.id,
          );
          cooling[member.id] = (['ibuprofen', 'acetaminophen'] as const).some(
            (medClass) =>
              !evaluateAntipyreticGuard(memberLogs, medClass, nowIso).canTakeNow,
          );
          const dueDates = upcomingVaccines
            .filter((vaccine) => vaccine.memberId === member.id)
            .map((vaccine) => vaccine.dueDate)
            .sort();
          if (dueDates.length > 0) {
            badges[member.id] = Math.round(
              (new Date(`${dueDates[0]}T00:00:00`).getTime() - todayStart) /
                86400000,
            );
          }
        }
      }
      setSummaries(next);
      setVaccineBadges(badges);
      setCoolingBadges(cooling);
    })();
    return () => {
      cancelled = true;
    };
  }, [members]);

  const isLocked = (member: MemberPouch) =>
    Boolean(member.pinHash) && !unlockedIds.includes(member.id);

  const requestOpen = (member: MemberPouch) => {
    if (isLocked(member)) {
      setPinTarget({ member, next: 'open' });
      return;
    }
    onOpenPouch(member.id);
  };

  const requestEdit = (member: MemberPouch) => {
    if (isLocked(member)) {
      setPinTarget({ member, next: 'edit' });
      return;
    }
    setEditor({ member });
  };

  const handlePinSuccess = () => {
    if (!pinTarget) return;
    const target = pinTarget;
    onUnlock(target.member.id);
    setPinTarget(null);
    if (target.next === 'open') {
      onOpenPouch(target.member.id);
    } else {
      setEditor({ member: target.member });
    }
  };

  const currentYear = new Date().getFullYear();

  return (
    <main className="mx-auto min-h-dvh w-full max-w-[430px] px-4 pb-28 pt-2">
      <header className="flex h-11 items-center gap-2">
        <h1 className="min-w-0 flex-1 truncate text-lg font-bold tracking-tight text-slate-900">
          家医袋
        </h1>
        <button
          type="button"
          onClick={() => setKnowledgeOpen(true)}
          aria-label="查药/指南"
          title="查药/指南"
          data-knowledge-open
          className="flex h-11 shrink-0 items-center justify-center gap-1 rounded-xl bg-white px-2.5 text-teal-700 ring-1 ring-teal-200 active:bg-teal-50"
        >
          <BookOpen size={17} />
          <span className="text-xs font-medium whitespace-nowrap">查药</span>
        </button>
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          aria-label="设置"
          data-settings-open
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 ring-1 ring-slate-200 bg-white active:bg-slate-100"
        >
          <Settings size={17} />
        </button>
        <button
          type="button"
          onClick={() => setEditor({ member: null })}
          aria-label="新建档案袋"
          className="flex h-11 shrink-0 items-center gap-1 rounded-xl bg-slate-900 px-2.5 text-xs font-medium whitespace-nowrap text-white active:bg-slate-800"
        >
          <Plus size={16} />
          新建档案袋
        </button>
      </header>
      <p className="mt-0.5 truncate text-[11px] leading-4 text-slate-400">
        仅作健康信息整理与科普，不构成临床诊断或处方建议
      </p>

      <div className="mt-3 flex h-5 items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-700">家人档案袋</h2>
        <span className="text-[11px] text-slate-400">
          {ready ? `${members.length} 个` : '加载中…'}
        </span>
      </div>

      {!ready ? (
        <p className="mt-6 text-center text-sm text-slate-400">
          正在初始化本地档案…
        </p>
      ) : members.length === 0 ? (
        <div className="mt-4 rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-slate-200/70">
          <p className="text-sm text-slate-500">还没有档案袋</p>
          <button
            type="button"
            onClick={() => setEditor({ member: null })}
            className="mt-3 h-11 rounded-xl bg-teal-600 px-4 text-sm font-medium text-white"
          >
            新建第一个档案袋
          </button>
        </div>
      ) : (
        <ul className="mt-2 space-y-1">
          {members.map((member) => {
            const theme = themes[member.themeColor];
            const summary = summaries[member.id] ?? {
              pendingMeds: 0,
              abnormal: 0,
              rising: 0,
              dietaryCount: 0,
            };
            const locked = isLocked(member);
            const age = currentYear - member.birthYear;
            return (
              <li key={member.id}>
                <div className="relative pt-3">
                  <div
                    className={`absolute left-4 top-0 flex h-6 items-center rounded-t-lg px-2.5 text-[11px] font-medium ${theme.tab}`}
                  >
                    {member.relation || '家人'}
                  </div>
                  <button
                    type="button"
                    data-pouch-card
                    onClick={() => requestOpen(member)}
                    className={`block w-full rounded-2xl rounded-tl-sm bg-gradient-to-br p-3.5 pr-12 text-left shadow-sm ring-1 ${theme.card}`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-lg font-bold text-slate-900">
                        {member.name}
                      </span>
                      {locked && (
                        <Lock size={14} className="shrink-0 text-slate-400" />
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-slate-500">
                      {member.gender === 'male' ? '男' : '女'} · {age} 岁 ·{' '}
                      {member.bloodType ? `${member.bloodType} 型` : '血型未知'}
                    </p>

                    {locked ? (
                      <p className="mt-2.5 flex items-center gap-1 text-xs text-slate-400">
                        <Lock size={12} />
                        敏感信息已加密锁定，点击输入 PIN 查看
                      </p>
                    ) : (
                      <>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {member.chronicConditions
                            .slice(0, 3)
                            .map((condition) => (
                              <span
                                key={condition}
                                className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] text-slate-600 ring-1 ring-slate-200/80"
                              >
                                {condition}
                              </span>
                            ))}
                          {member.chronicConditions.length === 0 && (
                            <span className="rounded-full bg-white/60 px-2 py-0.5 text-[11px] text-slate-400 ring-1 ring-slate-200/60">
                              暂无慢性病
                            </span>
                          )}
                          {member.allergies.length > 0 && (
                            <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-600 ring-1 ring-red-100">
                              过敏：{member.allergies.join('、')}
                            </span>
                          )}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                          {age >= 60 && (
                            <span className="flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800 ring-1 ring-amber-200">
                              长辈守护
                              {summary.dietaryCount > 0 && (
                                <span>⚠️ {summary.dietaryCount}项禁忌</span>
                              )}
                            </span>
                          )}
                          {age < 14 && (
                            <span className="flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 font-medium text-sky-700 ring-1 ring-sky-200">
                              儿童专属
                            </span>
                          )}
                          {age < 14 && coolingBadges[member.id] && (
                            <span className="flex items-center gap-1 rounded-full bg-orange-50 px-2 py-0.5 font-medium text-orange-700 ring-1 ring-orange-200">
                              🌡️ 退烧药冷却中
                            </span>
                          )}
                          {vaccineBadges[member.id] != null && (
                            <span className="flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 font-medium text-sky-700 ring-1 ring-sky-200">
                              💉{' '}
                              {vaccineBadges[member.id] > 0
                                ? `${vaccineBadges[member.id]}天后打疫苗`
                                : vaccineBadges[member.id] === 0
                                  ? '今天打疫苗'
                                  : '疫苗已逾期'}
                            </span>
                          )}
                          <span
                            className={`flex items-center gap-1 rounded-full px-2 py-0.5 ring-1 ${
                              summary.pendingMeds > 0
                                ? 'bg-amber-50 text-amber-700 ring-amber-100'
                                : 'bg-white/70 text-slate-500 ring-slate-200/70'
                            }`}
                          >
                            <Pill size={12} />
                            今日待服药 {summary.pendingMeds}
                          </span>
                          {summary.abnormal > 0 && (
                            <span className="flex items-center gap-1 rounded-full bg-orange-50 px-2 py-0.5 text-orange-700 ring-1 ring-orange-100">
                              <AlertTriangle size={12} />
                              异常 {summary.abnormal}
                            </span>
                          )}
                          {summary.rising > 0 && (
                            <span className="flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-red-600 ring-1 ring-red-100">
                              <TrendingUp size={12} />
                              上升趋势 {summary.rising}
                            </span>
                          )}
                          {summary.abnormal === 0 && summary.rising === 0 && (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-600 ring-1 ring-emerald-100">
                              指标平稳
                            </span>
                          )}
                        </div>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => requestEdit(member)}
                    aria-label={`编辑${member.name}的档案袋`}
                    className="absolute right-1 top-4 flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 active:bg-white/80"
                  >
                    <Pencil size={16} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <PinModal
        open={pinTarget !== null}
        memberName={pinTarget?.member.name ?? ''}
        pinHash={pinTarget?.member.pinHash ?? ''}
        demoHint={pinTarget?.member.pinHash === DEMO_PIN_HASH}
        onClose={() => setPinTarget(null)}
        onSuccess={handlePinSuccess}
      />

      {editor && (
        <PouchEditorModal
          key={editor.member?.id ?? 'new'}
          member={editor.member}
          onClose={() => setEditor(null)}
          onSaved={onMembersChanged}
        />
      )}

      {settingsOpen && (
        <SettingsDrawer
          members={members}
          onClose={() => setSettingsOpen(false)}
          onMembersChanged={onMembersChanged}
        />
      )}

      {knowledgeOpen && (
        <KnowledgeLookupModal
          members={members}
          onClose={() => setKnowledgeOpen(false)}
        />
      )}
    </main>
  );
}
