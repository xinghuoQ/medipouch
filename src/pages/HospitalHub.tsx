import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  HeartPulse,
  ImageDown,
  KeyRound,
  LockKeyhole,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { toPng } from 'html-to-image';
import IceCardOverlay from '../components/IceCardOverlay';
import PinModal from '../components/PinModal';
import {
  exportAllPouchesBackup,
  exportSinglePouchBackup,
  importBackup,
  validateBackupPassphrase,
} from '../engine/cryptoBackup';
import { buildDeterministicSnapshot } from '../engine/snapshotBuilder';
import { db } from '../db/dexieDb';
import type {
  LabRecord,
  LabStatus,
  MedicationRecord,
  MemberPouch,
} from '../types';

interface HospitalHubProps {
  members: MemberPouch[];
  initialMemberId?: string;
  unlockedIds: string[];
  onUnlock: (memberId: string) => void;
  onMembersChanged: () => void | Promise<void>;
}

type BackupDialog =
  | { kind: 'export'; scope: 'single' | 'all' }
  | { kind: 'import'; fileName: string; json: string }
  | null;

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

function downloadText(filename: string, text: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="mt-3 block">
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

const inputClass =
  'h-11 w-full rounded-xl bg-slate-50 px-3 text-sm text-slate-800 ring-1 ring-slate-200 outline-none focus:ring-2 focus:ring-teal-500';

export default function HospitalHub({
  members,
  initialMemberId,
  unlockedIds,
  onUnlock,
  onMembersChanged,
}: HospitalHubProps) {
  const [selectedId, setSelectedId] = useState(initialMemberId ?? '');
  const [labs, setLabs] = useState<LabRecord[]>([]);
  const [meds, setMeds] = useState<MedicationRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [iceOpen, setIceOpen] = useState(false);

  const [pngBusy, setPngBusy] = useState(false);
  const [pngNotice, setPngNotice] = useState('');
  const [pngError, setPngError] = useState('');
  const summaryRef = useRef<HTMLDivElement | null>(null);

  const [backupDialog, setBackupDialog] = useState<BackupDialog>(null);
  const [passphrase, setPassphrase] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState('');
  const [backupNotice, setBackupNotice] = useState('');
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const [byokOpen, setByokOpen] = useState(false);
  const [hasByok, setHasByok] = useState(false);
  const [byokForm, setByokForm] = useState({
    apiKey: '',
    baseUrl: '',
    model: '',
  });
  const [byokBusy, setByokBusy] = useState(false);
  const [byokFeedback, setByokFeedback] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);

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
    const memberId = member?.id;
    if (!memberId || isLocked) {
      setLabs([]);
      setMeds([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    (async () => {
      const [labList, medList] = await Promise.all([
        db.labRecords.where('memberId').equals(memberId).toArray(),
        db.medications.where('memberId').equals(memberId).toArray(),
      ]);
      if (cancelled) return;
      setLabs(labList);
      setMeds(medList);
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
    () => (member ? buildDeterministicSnapshot(member, labs, meds) : null),
    [member, labs, meds],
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

  const refreshByok = useCallback(async () => {
    const rows = await db.appSettings.bulkGet([
      'byokApiKey',
      'byokBaseUrl',
      'byokModel',
    ]);
    const apiKey = rows[0]?.value ?? '';
    setHasByok(Boolean(apiKey.trim()));
    setByokForm({
      apiKey,
      baseUrl: rows[1]?.value ?? '',
      model: rows[2]?.value ?? '',
    });
  }, []);

  useEffect(() => {
    void refreshByok();
  }, [refreshByok]);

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

  const openExportDialog = (scope: 'single' | 'all') => {
    setPassphrase('');
    setBackupError('');
    setBackupDialog({ kind: 'export', scope });
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const json = await file.text();
      setPassphrase('');
      setBackupError('');
      setBackupDialog({ kind: 'import', fileName: file.name, json });
    } catch {
      setBackupNotice('');
      setBackupError('无法读取该文件，请重新选择');
    }
  };

  const runBackupDialog = async () => {
    if (!backupDialog) return;
    const passError = validateBackupPassphrase(passphrase);
    if (passError) {
      setBackupError(passError);
      return;
    }
    setBackupBusy(true);
    setBackupError('');
    try {
      if (backupDialog.kind === 'export') {
        if (!member) throw new Error('未找到要备份的档案袋');
        const json =
          backupDialog.scope === 'single'
            ? await exportSinglePouchBackup(member.id, passphrase)
            : await exportAllPouchesBackup(passphrase);
        const filename =
          backupDialog.scope === 'single'
            ? `家医袋备份_${member.name}_${todayIso()}.medipouch.json`
            : `家医袋备份_全部_${todayIso()}.medipouch.json`;
        downloadText(filename, json, 'application/json');
        setBackupNotice(
          backupDialog.scope === 'single'
            ? `已加密导出「${member.name}」档案袋（${filename}）`
            : `已加密导出全部档案袋（${filename}）`,
        );
      } else {
        const result = await importBackup(backupDialog.json, passphrase);
        setBackupNotice(
          `导入成功：新增 ${result.added} 条记录，跳过 ${result.skipped} 条已存在（不覆盖现有数据）`,
        );
        await onMembersChanged();
      }
      setBackupDialog(null);
      setPassphrase('');
    } catch (error) {
      setBackupError(
        error instanceof Error ? error.message : '操作失败，请重试',
      );
    } finally {
      setBackupBusy(false);
    }
  };

  const openByok = async () => {
    await refreshByok();
    setByokFeedback(null);
    setByokOpen(true);
  };

  const saveByok = async () => {
    const apiKey = byokForm.apiKey.trim();
    if (!apiKey) {
      setByokFeedback({ kind: 'error', text: '请先填写个人 API Key' });
      return;
    }
    setByokBusy(true);
    try {
      await db.appSettings.put({ key: 'byokApiKey', value: apiKey });
      const baseUrl = byokForm.baseUrl.trim();
      const model = byokForm.model.trim();
      if (baseUrl) {
        await db.appSettings.put({ key: 'byokBaseUrl', value: baseUrl });
      } else {
        await db.appSettings.delete('byokBaseUrl');
      }
      if (model) {
        await db.appSettings.put({ key: 'byokModel', value: model });
      } else {
        await db.appSettings.delete('byokModel');
      }
      setHasByok(true);
      setByokFeedback({
        kind: 'ok',
        text: '已保存：AI 请求将使用个人 Key，不占用公网体验额度',
      });
    } catch {
      setByokFeedback({ kind: 'error', text: '保存失败，请重试' });
    } finally {
      setByokBusy(false);
    }
  };

  const clearByok = async () => {
    setByokBusy(true);
    try {
      await db.appSettings.bulkDelete([
        'byokApiKey',
        'byokBaseUrl',
        'byokModel',
      ]);
      setByokForm({ apiKey: '', baseUrl: '', model: '' });
      setHasByok(false);
      setByokFeedback({
        kind: 'ok',
        text: '已清除个人 Key，将继续使用公网体验额度',
      });
    } catch {
      setByokFeedback({ kind: 'error', text: '清除失败，请重试' });
    } finally {
      setByokBusy(false);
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
                解锁后可查看复诊一页纸、ICE 急救卡与导出加密备份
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

          <section className="mt-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <ShieldCheck size={16} className="text-teal-600" />
              加密备份与迁移
            </h2>
            <p className="mt-1 text-[11px] leading-5 text-slate-500">
              PBKDF2 + AES-GCM 本地加密；密码 4–8 位，忘记密码将无法恢复。
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => openExportDialog('single')}
                disabled={!member || isLocked}
                data-backup-single
                className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-slate-100 text-xs font-medium text-slate-700 ring-1 ring-slate-200 active:bg-slate-200 disabled:opacity-50"
              >
                <Download size={15} />
                导出本袋
              </button>
              <button
                type="button"
                onClick={() => openExportDialog('all')}
                disabled={isLocked || members.length === 0}
                data-backup-all
                className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-slate-100 text-xs font-medium text-slate-700 ring-1 ring-slate-200 active:bg-slate-200 disabled:opacity-50"
              >
                <Download size={15} />
                导出全部
              </button>
            </div>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              data-backup-import
              className="mt-2 flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-teal-300 bg-teal-50/60 text-xs font-medium text-teal-700 active:bg-teal-100"
            >
              <Upload size={15} />
              导入 .medipouch.json 备份
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              data-backup-file-input
              className="hidden"
              onChange={(event) => void handleImportFile(event)}
            />
            {isLocked && (
              <p className="mt-2 text-[11px] text-amber-600">
                当前档案袋已锁定，解锁后才可导出备份（导入不受限制）
              </p>
            )}
            {backupNotice && (
              <p className="mt-2 flex items-start gap-1 text-[11px] leading-5 text-emerald-600">
                <CheckCircle2 size={13} className="mt-0.5 shrink-0" />
                {backupNotice}
              </p>
            )}
            {backupError && (
              <p className="mt-2 flex items-start gap-1 text-[11px] leading-5 text-red-600">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                {backupError}
              </p>
            )}
          </section>

          <section className="mt-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <KeyRound size={16} className="text-teal-600" />
                  个人 API Key（BYOK）
                </h2>
                <p className="mt-1 text-[11px] leading-5 text-slate-500">
                  {hasByok
                    ? '已配置：AI 请求直连你的模型服务，不占公网额度'
                    : '未配置：使用公网体验额度（每日限额）'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void openByok()}
                data-byok-open
                className="h-11 shrink-0 rounded-xl bg-slate-100 px-3.5 text-xs font-medium text-slate-700 ring-1 ring-slate-200 active:bg-slate-200"
              >
                设置
              </button>
            </div>
          </section>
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

      {backupDialog && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label={
            backupDialog.kind === 'export' ? '加密导出备份' : '解密导入备份'
          }
        >
          <div className="relative w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl">
            <button
              type="button"
              onClick={() => setBackupDialog(null)}
              aria-label="关闭备份弹层"
              className="absolute right-1.5 top-1.5 flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 active:bg-slate-100"
            >
              <X size={18} />
            </button>
            <h2 className="pr-10 text-base font-semibold text-slate-900">
              {backupDialog.kind === 'export'
                ? backupDialog.scope === 'single'
                  ? '加密导出当前档案袋'
                  : '加密导出全部档案袋'
                : '解密导入备份'}
            </h2>
            <p className="mt-1 break-all text-[11px] leading-5 text-slate-500">
              {backupDialog.kind === 'export'
                ? 'AES-GCM 加密后保存为 .medipouch.json，仅能在输入同一密码时恢复。'
                : `文件：${backupDialog.fileName}`}
            </p>
            <Field label="备份密码（4–8 位）">
              <input
                type="password"
                value={passphrase}
                maxLength={8}
                autoFocus
                aria-label="备份密码"
                onChange={(event) => {
                  setPassphrase(event.target.value);
                  setBackupError('');
                }}
                placeholder="请输入 4–8 位密码"
                className={inputClass}
              />
            </Field>
            {backupError && (
              <p className="mt-2 flex items-start gap-1 text-[11px] leading-5 text-red-600">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                {backupError}
              </p>
            )}
            <button
              type="button"
              onClick={() => void runBackupDialog()}
              disabled={backupBusy}
              data-backup-submit
              className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-teal-600 text-sm font-semibold text-white active:bg-teal-700 disabled:opacity-60"
            >
              {backupBusy
                ? '处理中…'
                : backupDialog.kind === 'export'
                  ? '加密并导出'
                  : '解密并导入'}
            </button>
            {backupDialog.kind === 'import' && (
              <p className="mt-2 text-center text-[10px] leading-4 text-slate-400">
                导入为非破坏合并：仅新增本机不存在的记录，不覆盖现有数据
              </p>
            )}
          </div>
        </div>
      )}

      {byokOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="个人 API Key 设置"
        >
          <div className="relative max-h-[86dvh] w-full max-w-sm overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl">
            <button
              type="button"
              onClick={() => setByokOpen(false)}
              aria-label="关闭 API Key 设置"
              className="absolute right-1.5 top-1.5 flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 active:bg-slate-100"
            >
              <X size={18} />
            </button>
            <h2 className="pr-10 text-base font-semibold text-slate-900">
              个人 API Key 设置
            </h2>
            <p className="mt-1 text-[11px] leading-5 text-slate-500">
              仅保存在本机 IndexedDB，经同源代理转发到你的模型服务，不写入任何服务器存储。
            </p>
            <Field label="API Key（必填）">
              <input
                type="password"
                value={byokForm.apiKey}
                aria-label="API Key"
                onChange={(event) => {
                  setByokForm((prev) => ({
                    ...prev,
                    apiKey: event.target.value,
                  }));
                  setByokFeedback(null);
                }}
                placeholder="sk-…（DashScope 千问 / 火山 Ark）"
                className={inputClass}
              />
            </Field>
            <Field label="Base URL（可选，OpenAI 兼容）">
              <input
                type="url"
                value={byokForm.baseUrl}
                aria-label="Base URL"
                onChange={(event) => {
                  setByokForm((prev) => ({
                    ...prev,
                    baseUrl: event.target.value,
                  }));
                  setByokFeedback(null);
                }}
                placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1"
                className={inputClass}
              />
            </Field>
            <Field label="模型名（可选）">
              <input
                type="text"
                value={byokForm.model}
                aria-label="模型名"
                onChange={(event) => {
                  setByokForm((prev) => ({
                    ...prev,
                    model: event.target.value,
                  }));
                  setByokFeedback(null);
                }}
                placeholder="qwen-vl-max"
                className={inputClass}
              />
            </Field>
            {byokFeedback && (
              <p
                className={`mt-2 flex items-start gap-1 text-[11px] leading-5 ${
                  byokFeedback.kind === 'ok'
                    ? 'text-emerald-600'
                    : 'text-red-600'
                }`}
              >
                {byokFeedback.kind === 'ok' ? (
                  <CheckCircle2 size={13} className="mt-0.5 shrink-0" />
                ) : (
                  <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                )}
                {byokFeedback.text}
              </p>
            )}
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void saveByok()}
                disabled={byokBusy}
                data-byok-save
                className="flex h-12 items-center justify-center rounded-2xl bg-teal-600 text-sm font-semibold text-white active:bg-teal-700 disabled:opacity-60"
              >
                {byokBusy ? '保存中…' : '保存'}
              </button>
              <button
                type="button"
                onClick={() => void clearByok()}
                disabled={byokBusy}
                data-byok-clear
                className="flex h-12 items-center justify-center rounded-2xl bg-slate-100 text-sm font-semibold text-slate-700 ring-1 ring-slate-200 active:bg-slate-200 disabled:opacity-60"
              >
                清除
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
