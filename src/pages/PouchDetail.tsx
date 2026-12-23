import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  FlaskConical,
  HeartPulse,
  ImagePlus,
  Pencil,
  Pill,
  Plus,
  Sparkles,
  Trash2,
  TrendingUp,
  Volume2,
  X,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { db } from '../db/dexieDb';
import { speechService } from '../services/speechService';
import {
  evaluateLabItem,
  getLabRefById,
  pickRange,
  type EvaluatedLabItem,
} from '../engine/labEvaluator';
import { analyzeTrend, collectSeries } from '../engine/trendAnalyzer';
import {
  buildDeterministicSnapshot,
  computeMedStats,
  resolveTimeSlots,
} from '../engine/snapshotBuilder';
import {
  checkActiveMedications,
  collectSeniorRedLineWarnings,
} from '../engine/cdssChecker';
import IceCardOverlay from '../components/IceCardOverlay';
import { deriveMedDiscrepancies } from '../engine/reconcileEngine';
import type { CaptureDocType } from '../services/aiClient';
import AiAssistantDrawer from '../components/AiAssistantDrawer';
import KnowledgeLookupModal from '../components/KnowledgeLookupModal';
import {
  PediatricGrowthCard,
  PediatricPanel,
} from '../components/PediatricPanel';
import type {
  LabRecord,
  LabStatus,
  MedicationRecord,
  MedReconciliationRecord,
  MemberPouch,
  SymptomRecord,
  VisitRecord,
} from '../types';

interface PouchDetailProps {
  member: MemberPouch;
  onBack: () => void;
  onOpenCapture?: (docType: CaptureDocType, memberId?: string) => void;
}

type TabKey = 'timeline' | 'labs' | 'meds';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'timeline', label: '看病时间轴' },
  { key: 'labs', label: '体检与指标' },
  { key: 'meds', label: '在吃什么药' },
];

const SLOT_LABELS: Record<string, string> = {
  morning: '早上',
  noon: '中午',
  evening: '晚上',
  bedtime: '睡前',
  daily: '每日',
};

const STATUS_LABELS: Record<LabStatus, string> = {
  normal: '正常',
  high: '偏高',
  low: '偏低',
  red_flag: '红旗警报',
  unknown: '待确认',
};

const STATUS_STYLES: Record<Exclude<LabStatus, 'unknown'>, string> = {
  normal: 'bg-emerald-50 text-emerald-600 ring-emerald-100',
  high: 'bg-amber-50 text-amber-700 ring-amber-200',
  low: 'bg-teal-50 text-teal-700 ring-teal-200',
  red_flag: 'bg-red-50 text-red-600 ring-red-200',
};

interface LabGroup {
  key: string;
  testDate: string;
  hospital: string;
  title: string;
  items: EvaluatedLabItem[];
}

function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function buildLabGroups(
  labs: LabRecord[],
  member: MemberPouch,
  age: number,
): LabGroup[] {
  const groups = new Map<string, LabGroup>();
  for (const record of labs) {
    const key = `${record.testDate}|${record.hospital}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        testDate: record.testDate,
        hospital: record.hospital,
        title: record.title,
        items: [],
      };
      groups.set(key, group);
    }
    for (const item of record.items) {
      group.items.push(evaluateLabItem(item, member.gender, age));
    }
  }
  return [...groups.values()].sort((a, b) =>
    b.testDate.localeCompare(a.testDate),
  );
}

async function compressImage(file: File): Promise<string> {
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

  const scale = Math.min(1, 1000 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d');
  if (!context) return dataUrl;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.72);
}

function StatusBadge({ status, isBmi }: { status: LabStatus; isBmi: boolean }) {
  if (isBmi || status === 'unknown') return null;
  return (
    <span
      className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ring-1 ${STATUS_STYLES[status]}`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

const inputClass =
  'h-11 w-full rounded-xl bg-slate-50 px-3 text-sm text-slate-800 ring-1 ring-slate-200 outline-none focus:ring-2 focus:ring-teal-500';

const textareaClass =
  'w-full rounded-xl bg-slate-50 p-3 text-sm leading-6 text-slate-800 ring-1 ring-slate-200 outline-none focus:ring-2 focus:ring-teal-500';

function VisitEditorModal({
  memberId,
  labs,
  meds,
  visit,
  onClose,
  onSaved,
}: {
  memberId: string;
  labs: LabRecord[];
  meds: MedicationRecord[];
  visit: VisitRecord | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [form, setForm] = useState({
    visitDate: visit?.visitDate ?? todayIso(),
    hospital: visit?.hospital === '未填写医院' ? '' : (visit?.hospital ?? ''),
    department: visit?.department ?? '',
    chiefComplaint: visit?.chiefComplaint ?? '',
    presentIllness: visit?.presentIllness ?? '',
    diagnosis: visit?.diagnosis ?? '',
    doctorAdvice: visit?.doctorAdvice ?? '',
  });
  const [attachments, setAttachments] = useState<string[]>(
    visit?.attachments ?? [],
  );
  const [linkedLabIds, setLinkedLabIds] = useState<string[]>(
    visit?.linkedLabIds ?? [],
  );
  const [linkedMedIds, setLinkedMedIds] = useState<string[]>(
    visit?.linkedMedIds ?? [],
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const setField = (key: keyof typeof form, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setError('');
  };

  const toggleLink = (kind: 'lab' | 'med', id: string) => {
    if (kind === 'lab') {
      setLinkedLabIds((prev) =>
        prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
      );
    } else {
      setLinkedMedIds((prev) =>
        prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
      );
    }
  };

  const handleFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setUploading(true);
    try {
      const compressed = await Promise.all(
        files.slice(0, 3).map((file) => compressImage(file)),
      );
      setAttachments((prev) => [...prev, ...compressed]);
    } catch {
      setError('图片处理失败，请重试');
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async () => {
    if (!form.visitDate) {
      setError('请选择就诊日期');
      return;
    }
    setSaving(true);
    try {
      const next: VisitRecord = {
        id:
          visit?.id ??
          `v_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        memberId,
        visitDate: form.visitDate,
        hospital: form.hospital.trim() || '未填写医院',
        department: form.department.trim(),
        chiefComplaint: form.chiefComplaint.trim(),
        presentIllness: form.presentIllness.trim() || undefined,
        diagnosis: form.diagnosis.trim(),
        doctorAdvice: form.doctorAdvice.trim() || undefined,
        attachments,
        linkedLabIds,
        linkedMedIds,
      };
      await db.visits.put(next);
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
      aria-label={visit ? '编辑就诊记录' : '添加就诊记录'}
    >
      <div className="max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">
            {visit ? '编辑就诊记录' : '添加就诊记录'}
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
            <Field label="就诊日期 *">
              <input
                type="date"
                value={form.visitDate}
                onChange={(event) => setField('visitDate', event.target.value)}
                className={inputClass}
              />
            </Field>
            <Field label="科室">
              <input
                value={form.department}
                onChange={(event) => setField('department', event.target.value)}
                placeholder="如：心内科"
                className={inputClass}
              />
            </Field>
          </div>

          <Field label="医院">
            <input
              value={form.hospital}
              onChange={(event) => setField('hospital', event.target.value)}
              placeholder="如：市第一人民医院"
              className={inputClass}
            />
          </Field>

          <Field label="主诉 (SOAP)">
            <textarea
              rows={2}
              value={form.chiefComplaint}
              onChange={(event) =>
                setField('chiefComplaint', event.target.value)
              }
              placeholder="如：血压控制复诊，偶有晨起头胀"
              className={textareaClass}
            />
          </Field>

          <Field label="现病史 (SOAP)">
            <textarea
              rows={3}
              value={form.presentIllness}
              onChange={(event) =>
                setField('presentIllness', event.target.value)
              }
              placeholder="症状变化、既往用药情况"
              className={textareaClass}
            />
          </Field>

          <Field label="诊断 (SOAP)">
            <textarea
              rows={2}
              value={form.diagnosis}
              onChange={(event) => setField('diagnosis', event.target.value)}
              placeholder="如：原发性高血压2级"
              className={textareaClass}
            />
          </Field>

          <Field label="医嘱 (SOAP)">
            <textarea
              rows={3}
              value={form.doctorAdvice}
              onChange={(event) => setField('doctorAdvice', event.target.value)}
              placeholder="用药调整、复查建议"
              className={textareaClass}
            />
          </Field>

          <div>
            <span className="text-xs font-medium text-slate-500">
              检查附件（压缩后仅保存在本机）
            </span>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <label className="flex h-11 cursor-pointer items-center gap-1 rounded-xl bg-slate-50 px-3 text-xs text-slate-600 ring-1 ring-slate-200">
                <ImagePlus size={15} />
                {uploading ? '处理中…' : '添加图片'}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  disabled={uploading}
                  onChange={(event) => {
                    const input = event.currentTarget;
                    const files = Array.from(input.files ?? []);
                    input.value = '';
                    void handleFiles(files);
                  }}
                />
              </label>
              {attachments.map((source, index) => (
                <div key={index} className="relative">
                  <img
                    src={source}
                    alt={`附件 ${index + 1}`}
                    className="h-14 w-14 rounded-lg object-cover ring-1 ring-slate-200"
                  />
                  <button
                    type="button"
                    aria-label={`移除附件 ${index + 1}`}
                    onClick={() =>
                      setAttachments((prev) =>
                        prev.filter((_, itemIndex) => itemIndex !== index),
                      )
                    }
                    className="absolute -right-3 -top-3 flex h-11 w-11 items-center justify-center"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-900/70 text-white">
                      <X size={12} />
                    </span>
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div>
            <span className="text-xs font-medium text-slate-500">关联化验</span>
            <div className="mt-1 max-h-36 overflow-y-auto rounded-xl bg-slate-50 p-1 ring-1 ring-slate-200">
              {labs.length === 0 ? (
                <p className="p-2 text-xs text-slate-400">暂无化验记录</p>
              ) : (
                labs.map((lab) => (
                  <label
                    key={lab.id}
                    className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-xs text-slate-600"
                  >
                    <input
                      type="checkbox"
                      checked={linkedLabIds.includes(lab.id)}
                      onChange={() => toggleLink('lab', lab.id)}
                      className="h-4 w-4 accent-teal-600"
                    />
                    <span className="truncate">
                      {lab.title} · {lab.testDate}
                    </span>
                  </label>
                ))
              )}
            </div>
          </div>

          <div>
            <span className="text-xs font-medium text-slate-500">关联用药</span>
            <div className="mt-1 max-h-36 overflow-y-auto rounded-xl bg-slate-50 p-1 ring-1 ring-slate-200">
              {meds.length === 0 ? (
                <p className="p-2 text-xs text-slate-400">暂无用药记录</p>
              ) : (
                meds.map((med) => (
                  <label
                    key={med.id}
                    className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-xs text-slate-600"
                  >
                    <input
                      type="checkbox"
                      checked={linkedMedIds.includes(med.id)}
                      onChange={() => toggleLink('med', med.id)}
                      className="h-4 w-4 accent-teal-600"
                    />
                    <span className="truncate">
                      {med.brandName} · {med.genericName}
                    </span>
                  </label>
                ))
              )}
            </div>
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
            disabled={saving || uploading}
            className="h-12 flex-[1.4] rounded-2xl bg-teal-600 text-sm font-semibold text-white shadow-sm shadow-teal-600/25 active:bg-teal-700 disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}

function SymptomEditorModal({
  memberId,
  onClose,
  onSaved,
}: {
  memberId: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [symptomName, setSymptomName] = useState('');
  const [severity, setSeverity] = useState(5);
  const [temperature, setTemperature] = useState('');
  const [trigger, setTrigger] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    const name = symptomName.trim();
    if (!name) {
      setError('请填写症状名称');
      return;
    }
    let temp: number | undefined;
    if (temperature.trim()) {
      temp = Number(temperature);
      if (!Number.isFinite(temp) || temp < 30 || temp > 45) {
        setError('体温请填写 30 – 45 之间的数字（℃）');
        return;
      }
    }
    setSaving(true);
    try {
      const record: SymptomRecord = {
        id: `sym_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        memberId,
        recordedAt: new Date().toISOString(),
        symptomName: name,
        severity,
        temperature: temp,
        trigger: trigger.trim() || undefined,
        note: note.trim() || undefined,
      };
      await db.symptoms.put(record);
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
      aria-label="记一条症状"
      data-symptom-form
    >
      <div className="max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">记一条症状</h2>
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
          <Field label="症状名称 *">
            <input
              value={symptomName}
              onChange={(event) => {
                setSymptomName(event.target.value);
                setError('');
              }}
              placeholder="如：头晕、发热、咳嗽"
              data-symptom-name
              className={inputClass}
            />
          </Field>

          <div role="group" aria-label="严重程度">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">
                严重程度（1 轻微 – 10 严重）
              </span>
              <span className="text-sm font-bold tabular-nums text-teal-700">
                {severity}
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={10}
              step={1}
              value={severity}
              onChange={(event) => setSeverity(Number(event.target.value))}
              aria-label="严重程度滑块"
              data-symptom-severity
              className="mt-1 h-11 w-full accent-teal-600"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="体温 ℃（选填）">
              <input
                value={temperature}
                onChange={(event) => {
                  setTemperature(event.target.value);
                  setError('');
                }}
                inputMode="decimal"
                placeholder="如：38.5"
                data-symptom-temp
                className={inputClass}
              />
            </Field>
            <Field label="诱因（选填）">
              <input
                value={trigger}
                onChange={(event) => setTrigger(event.target.value)}
                placeholder="如：受凉、劳累"
                className={inputClass}
              />
            </Field>
          </div>

          <Field label="备注（选填）">
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={2}
              placeholder="补充描述，如持续时间、伴随症状"
              className={textareaClass}
            />
          </Field>

          {error && (
            <p role="alert" className="text-xs text-red-600">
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
            data-symptom-save
            className="h-12 flex-[1.4] rounded-2xl bg-teal-600 text-sm font-semibold text-white shadow-sm shadow-teal-600/25 active:bg-teal-700 disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** V4：疗效及停药/不良反应反馈编辑（同步疗程与开始日期，供复诊摘要 05 模块消费）。 */
function MedEfficacyModal({
  med,
  onClose,
  onSaved,
}: {
  med: MedicationRecord;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [efficacyNote, setEfficacyNote] = useState(med.efficacyNote ?? '');
  const [course, setCourse] = useState(med.course ?? '');
  const [startDate, setStartDate] = useState(med.startDate);
  const [frequency, setFrequency] = useState(med.frequency);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!startDate) {
      setError('请选择开始日期');
      return;
    }
    setSaving(true);
    try {
      const nextFrequency = frequency.trim();
      await db.medications.update(med.id, {
        efficacyNote: efficacyNote.trim() || undefined,
        course: course.trim() || undefined,
        startDate,
        frequency: nextFrequency,
        // P0-3：改频次时按新频次重建未来打卡时段；已打卡记录（checkInLogs）原样保留
        ...(nextFrequency !== med.frequency
          ? {
              timeSlots: resolveTimeSlots(
                nextFrequency,
                med.scheduleType,
                med.timeSlots,
              ),
            }
          : {}),
      });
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
      aria-label="编辑疗效反馈"
      data-med-efficacy-form
    >
      <div className="max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">
            疗效反馈 · {med.brandName}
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
          <Field label="疗效及停药/不良反应反馈（患者自述）">
            <textarea
              value={efficacyNote}
              onChange={(event) => setEfficacyNote(event.target.value)}
              rows={3}
              placeholder="如：LDL-C 由 3.4 降至 1.72，无肌肉酸痛"
              data-efficacy-note
              className={textareaClass}
            />
          </Field>
          <Field label="频次（修改后按新频次重建打卡时段，已打卡记录保留）">
            <input
              value={frequency}
              onChange={(event) => setFrequency(event.target.value)}
              placeholder="如：每日2次 早晚餐后"
              data-med-frequency
              className={inputClass}
            />
          </Field>
          {med.scheduleType === 'regular' && (
            <p className="text-[11px] text-slate-400" data-med-slot-preview>
              打卡时段预览：
              {resolveTimeSlots(frequency.trim(), med.scheduleType, med.timeSlots)
                .map((slot) => SLOT_LABELS[slot] ?? slot)
                .join('、') || '无'}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="疗程（选填）">
              <input
                value={course}
                onChange={(event) => setCourse(event.target.value)}
                placeholder="如：长期维持、14天疗程"
                data-med-course
                className={inputClass}
              />
            </Field>
            <Field label="开始日期 *">
              <input
                type="date"
                value={startDate}
                onChange={(event) => {
                  setStartDate(event.target.value);
                  setError('');
                }}
                className={inputClass}
              />
            </Field>
          </div>
          {error && (
            <p role="alert" className="text-xs text-red-600">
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
            data-efficacy-save
            className="h-12 flex-[1.4] rounded-2xl bg-teal-600 text-sm font-semibold text-white shadow-sm shadow-teal-600/25 active:bg-teal-700 disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function PouchDetail({
  member,
  onBack,
  onOpenCapture,
}: PouchDetailProps) {
  const [tab, setTab] = useState<TabKey>('timeline');
  const [iceOpen, setIceOpen] = useState(false);
  const [visits, setVisits] = useState<VisitRecord[]>([]);
  const [labs, setLabs] = useState<LabRecord[]>([]);
  const [meds, setMeds] = useState<MedicationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [visitEditor, setVisitEditor] = useState<{
    visit: VisitRecord | null;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VisitRecord | null>(null);
  const [chartCanonical, setChartCanonical] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [speakingKey, setSpeakingKey] = useState<'labs' | 'meds' | null>(null);
  const [speechNotice, setSpeechNotice] = useState('');
  const [aiOpen, setAiOpen] = useState(false);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  const [knowledgeQuery, setKnowledgeQuery] = useState<string | undefined>(
    undefined,
  );
  const [symptoms, setSymptoms] = useState<SymptomRecord[]>([]);
  const [timelineView, setTimelineView] = useState<'visits' | 'symptoms'>(
    'visits',
  );
  const [symptomEditorOpen, setSymptomEditorOpen] = useState(false);
  const [medEditor, setMedEditor] = useState<MedicationRecord | null>(null);
  const [medDeleteTarget, setMedDeleteTarget] =
    useState<MedicationRecord | null>(null);
  const [reconRecords, setReconRecords] = useState<MedReconciliationRecord[]>([]);
  const [medicareResumeTarget, setMedicareResumeTarget] =
    useState<MedicationRecord | null>(null);

  const age = new Date().getFullYear() - member.birthYear;
  const isPediatric = age < 14;

  const load = useCallback(async () => {
    const [visitList, labList, medList, symptomList, reconList] =
      await Promise.all([
        db.visits.where('memberId').equals(member.id).toArray(),
        db.labRecords.where('memberId').equals(member.id).toArray(),
        db.medications.where('memberId').equals(member.id).toArray(),
        db.symptoms.where('memberId').equals(member.id).toArray(),
        db.medReconciliations.where('memberId').equals(member.id).toArray(),
      ]);
    visitList.sort((a, b) => b.visitDate.localeCompare(a.visitDate));
    labList.sort((a, b) => b.testDate.localeCompare(a.testDate));
    symptomList.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
    medList.sort(
      (a, b) =>
        Number(b.scheduleType === 'regular') -
        Number(a.scheduleType === 'regular'),
    );
    setVisits(visitList);
    setLabs(labList);
    setMeds(medList);
    setSymptoms(symptomList);
    setReconRecords(reconList);
    setLoading(false);
  }, [member.id]);

  useEffect(() => {
    void load();
  }, [load]);

  // V5-M1：进入/切换成员时滚动复位到顶部（window + 桌面端滚动容器）
  const rootRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    let el: HTMLElement | null = rootRef.current;
    while (el) {
      const { overflowY } = getComputedStyle(el);
      if (
        (overflowY === 'auto' || overflowY === 'scroll') &&
        el.scrollHeight > el.clientHeight
      ) {
        el.scrollTo(0, 0);
      }
      el = el.parentElement;
    }
  }, [member.id]);

  useEffect(() => {
    return () => {
      speechService.stop();
    };
  }, []);

  useEffect(() => {
    speechService.stop();
    setSpeakingKey(null);
    setSpeechNotice('');
  }, [tab]);

  const labGroups = useMemo(
    () => buildLabGroups(labs, member, age),
    [labs, member, age],
  );

  const latestAbnormal = useMemo(() => {
    if (labGroups.length === 0) {
      return { date: null as string | null, items: [] as EvaluatedLabItem[] };
    }
    const latestDate = labGroups[0].testDate;
    const items = labGroups
      .filter((group) => group.testDate === latestDate)
      .flatMap((group) => group.items)
      .filter(
        (item) =>
          item.status === 'high' ||
          item.status === 'low' ||
          item.status === 'red_flag',
      );
    return { date: latestDate, items };
  }, [labGroups]);

  const medStats = useMemo(() => computeMedStats(meds), [meds]);

  // P0-1/P0-2：与右侧透视台同源的用药安全重算（checkActiveMedications 内部按 isActive 过滤）
  const medSafetyAlerts = useMemo(
    () => checkActiveMedications(meds, member.allergies),
    [meds, member.allergies],
  );
  const stoppedMeds = useMemo(
    () => meds.filter((med) => !med.isActive),
    [meds],
  );
  // P0-04：区分手动停用药与医保历史购药，避免医保购药未经核对一键复活
  const stoppedManualMeds = useMemo(
    () => stoppedMeds.filter((med) => med.sourceType !== 'medicare_import'),
    [stoppedMeds],
  );
  const medicareHistoryMeds = useMemo(
    () => stoppedMeds.filter((med) => med.sourceType === 'medicare_import'),
    [stoppedMeds],
  );
  // P0-04：与右侧透视台/复诊摘要共用同一对账推导（只读原始记录，确认态来自 medReconciliations）
  const reconPairs = useMemo(
    () => deriveMedDiscrepancies(meds, visits, reconRecords, member.id),
    [meds, visits, reconRecords, member.id],
  );
  const takingBothPairs = useMemo(
    () => reconPairs.filter((pair) => pair.status === 'taking_both'),
    [reconPairs],
  );

  const aiSnapshot = useMemo(
    () =>
      aiOpen
        ? buildDeterministicSnapshot(member, labs, meds, new Date(), symptoms)
        : null,
    [aiOpen, member, labs, meds, symptoms],
  );

  const dietaryWarnings = useMemo(
    () => collectSeniorRedLineWarnings(meds, member.allergies, age),
    [meds, member.allergies, age],
  );

  const labById = useMemo(
    () => new Map(labs.map((lab) => [lab.id, lab])),
    [labs],
  );
  const medById = useMemo(
    () => new Map(meds.map((med) => [med.id, med])),
    [meds],
  );

  const chartRef = chartCanonical ? getLabRefById(chartCanonical) : undefined;
  const chartSeries = useMemo(
    () => (chartCanonical ? collectSeries(labs, chartCanonical) : []),
    [chartCanonical, labs],
  );
  const chartRange = chartRef
    ? pickRange(chartRef, member.gender, age)
    : undefined;
  const chartTrend = useMemo(
    () =>
      chartRef?.isBmi
        ? { trendAlert: 'stable' as const, summary: '' }
        : analyzeTrend(
            chartSeries,
            chartRange,
            chartRef
              ? {
                  label: `${chartRef.standardName}（${chartRef.canonicalId}）`,
                  unit: chartRef.unit,
                }
              : undefined,
          ),
    [chartRef, chartSeries, chartRange],
  );

  const chartDomain = useMemo((): [number, number] => {
    const values = chartSeries.map((point) => point.value);
    if (chartRange?.low != null) values.push(chartRange.low);
    if (chartRange?.high != null) values.push(chartRange.high);
    if (values.length === 0) return [0, 1];
    const min = Math.min(...values);
    const max = Math.max(...values);
    const pad = Math.max((max - min) * 0.2, 0.5);
    return [
      Number((min - pad).toFixed(2)),
      Number((max + pad).toFixed(2)),
    ];
  }, [chartSeries, chartRange]);

  const toggleCheckIn = async (med: MedicationRecord, slot: string) => {
    const date = todayIso();
    const exists = med.checkInLogs.some(
      (log) => log.date === date && log.slot === slot,
    );
    const nextLogs = exists
      ? med.checkInLogs.filter(
          (log) => !(log.date === date && log.slot === slot),
        )
      : [
          ...med.checkInLogs,
          { date, slot, takenAt: new Date().toISOString() },
        ];
    await db.medications.update(med.id, { checkInLogs: nextLogs });
    setMeds((prev) =>
      prev.map((item) =>
        item.id === med.id ? { ...item, checkInLogs: nextLogs } : item,
      ),
    );
  };

  /** P0-1 停用：移出在服列表，DDI/待服/依从性即时按剩余在服药重算；历史记录保留。 */
  const handleStopMed = async (med: MedicationRecord) => {
    const stoppedAt = new Date().toISOString();
    await db.medications
      .where('id')
      .equals(med.id)
      .modify((item) => {
        item.isActive = false;
        item.stoppedAt = stoppedAt;
      });
    setMeds((prev) =>
      prev.map((item) =>
        item.id === med.id ? { ...item, isActive: false, stoppedAt } : item,
      ),
    );
  };

  /** P0-1 恢复在服：清除停用标记，重新参与 DDI/待服计算。 */
  const handleResumeMed = async (med: MedicationRecord) => {
    await db.medications
      .where('id')
      .equals(med.id)
      .modify((item) => {
        item.isActive = true;
        delete item.stoppedAt;
      });
    setMeds((prev) =>
      prev.map((item) => {
        if (item.id !== med.id) return item;
        const next = { ...item, isActive: true };
        delete next.stoppedAt;
        return next;
      }),
    );
  };

  /** P0-04：医保历史购药须经二次确认后才可恢复在服，避免未经核对一键复活。 */
  const handleConfirmResumeMedicare = async () => {
    if (!medicareResumeTarget) return;
    await handleResumeMed(medicareResumeTarget);
    setMedicareResumeTarget(null);
  };

  /** P0-1 删除（误录）：药品记录与未来打卡排程一并删除，不可恢复。 */
  const handleDeleteMed = async () => {
    if (!medDeleteTarget) return;
    await db.medications.delete(medDeleteTarget.id);
    setMeds((prev) => prev.filter((item) => item.id !== medDeleteTarget.id));
    setMedDeleteTarget(null);
  };

  const handleDeleteSymptom = async (id: string) => {
    await db.symptoms.delete(id);
    setSymptoms((prev) => prev.filter((item) => item.id !== id));
  };

  const handleDeleteVisit = async () => {
    if (!deleteTarget) return;
    // 附件 base64 存于就诊记录内，删除记录即级联删除附件
    await db.visits.delete(deleteTarget.id);
    setVisits((prev) => prev.filter((item) => item.id !== deleteTarget.id));
    setDeleteTarget(null);
  };

  const toggleSpeech = (key: 'labs' | 'meds', text: string) => {
    if (speakingKey === key) {
      speechService.stop();
      setSpeakingKey(null);
      return;
    }
    const unsupportedNotice =
      '当前浏览器暂不支持语音朗读，请直接在页面查看红黄分级禁忌';
    if (!speechService.isSupported()) {
      setSpeechNotice(unsupportedNotice);
      return;
    }
    setSpeechNotice('');
    setSpeakingKey(key);
    const started = speechService.speak(text, {
      onEnd: () =>
        setSpeakingKey((current) => (current === key ? null : current)),
      onError: () => {
        setSpeakingKey((current) => (current === key ? null : current));
        setSpeechNotice(unsupportedNotice);
      },
    });
    if (!started) {
      setSpeakingKey(null);
      setSpeechNotice(unsupportedNotice);
    }
  };

  const medsSpeechText = `今天的用药安排：${
    medStats.regular.length > 0
      ? medStats.regular
          .map((med) => `${med.brandName}，${med.frequency}`)
          .join('；')
      : '暂无每日定时用药'
  }。${
    medStats.pendingToday > 0
      ? `还有 ${medStats.pendingToday} 个时段待服用。`
      : '今天的用药已完成。'
  }${
    dietaryWarnings.length > 0
      ? `请注意服药饮食与行为禁忌：${dietaryWarnings
          .map((item) => `${item.drugNames.join('、')}，${item.warning}`)
          .join('；')}。`
      : ''
  }`;

  const labsSpeechText =
    latestAbnormal.items.length > 0
      ? `最近一次检查，${latestAbnormal.date}，有 ${
          latestAbnormal.items.length
        } 项指标超出参考范围：${latestAbnormal.items
          .map(
            (item) =>
              `${item.standardName} ${item.value ?? '待核对'} ${item.unit}，${
                STATUS_LABELS[item.status]
              }`,
          )
          .join('；')}。建议复诊时咨询医生。`
      : `最近一次检查${
          latestAbnormal.date ? `，${latestAbnormal.date}` : ''
        }，未发现超出参考范围的指标。`;

  const subText = 'text-[11px] text-slate-400';
  const sectionTitle = 'text-sm text-slate-700';

  const renderSpeakButton = (key: 'labs' | 'meds', text: string) => (
    <button
      type="button"
      onClick={() => toggleSpeech(key, text)}
      aria-pressed={speakingKey === key}
      className={`flex h-11 shrink-0 items-center gap-1 rounded-xl px-3 text-xs font-medium ring-1 ${
        speakingKey === key
          ? 'bg-teal-600 text-white ring-teal-600'
          : 'bg-white text-teal-700 ring-teal-200'
      }`}
    >
      {speakingKey === key ? (
        <>
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-white"
          />
          ⏹ 停止朗读
        </>
      ) : (
        <>
          <Volume2 size={15} />
          🔊 念给我听
        </>
      )}
    </button>
  );

  return (
    <main ref={rootRef} className="mx-auto min-h-dvh w-full max-w-[430px] px-4 pb-28 pt-1">
      <header className="sticky top-0 z-20 -mx-4 border-b border-slate-200/70 bg-slate-50/95 px-4 pb-2 pt-1 backdrop-blur">
        <div className="flex h-11 items-center gap-1">
          <button
            type="button"
            onClick={onBack}
            aria-label="返回档案架"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-600 active:bg-slate-100"
          >
            <ChevronLeft size={22} />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-lg font-bold text-slate-900">
            {member.name}
            <span className="ml-1.5 text-xs font-normal text-slate-400">
              {member.relation}
            </span>
          </h1>
          <button
            type="button"
            onClick={() => setKnowledgeOpen(true)}
            aria-label="查药/指南"
            title="查药/指南"
            data-knowledge-open
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white text-teal-700 ring-1 ring-teal-200 active:bg-teal-50"
          >
            <BookOpen size={17} />
          </button>
          <button
            type="button"
            onClick={() => setAiOpen(true)}
            className="flex h-11 shrink-0 items-center gap-1 rounded-xl bg-teal-50 px-2.5 text-xs font-semibold text-teal-700 ring-1 ring-teal-200 active:bg-teal-100"
          >
            <Sparkles size={15} />
            AI 助手
          </button>
          <button
            type="button"
            onClick={() => setIceOpen(true)}
            data-open-ice
            className="flex h-11 shrink-0 items-center gap-1 rounded-xl bg-red-600 px-2.5 text-xs font-semibold text-white shadow-sm shadow-red-600/30 ring-2 ring-white active:bg-red-700"
          >
            <HeartPulse size={15} />
            ICE 急救卡
          </button>
        </div>

        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
          <span>{member.gender === 'male' ? '男' : '女'} · {age} 岁</span>
          {member.bloodType && (
            <span className="rounded-full bg-white px-2 py-0.5 ring-1 ring-slate-200">
              血型 {member.bloodType}
            </span>
          )}
          {member.chronicConditions.map((condition) => (
            <span
              key={condition}
              className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600"
            >
              {condition}
            </span>
          ))}
          {member.allergies.map((allergy) => (
            <span
              key={allergy}
              className="rounded-full bg-red-50 px-2 py-0.5 font-medium text-red-600 ring-1 ring-red-200"
            >
              过敏 {allergy}
            </span>
          ))}
        </div>

        <div className="mt-2 grid grid-cols-3 gap-1 rounded-xl bg-white p-1 ring-1 ring-slate-200/80">
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              aria-current={tab === item.key ? 'page' : undefined}
              className={`h-11 rounded-lg text-xs font-medium transition-colors ${
                tab === item.key
                  ? 'bg-teal-600 text-white shadow-sm'
                  : 'text-slate-500 active:bg-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {aiOpen && aiSnapshot && (
        <AiAssistantDrawer
          snapshot={aiSnapshot}
          onClose={() => setAiOpen(false)}
        />
      )}

      {knowledgeOpen && (
        <KnowledgeLookupModal
          members={[member]}
          defaultMemberId={member.id}
          initialGuideQuery={knowledgeQuery}
          onClose={() => {
            setKnowledgeOpen(false);
            setKnowledgeQuery(undefined);
          }}
          onCaptureDrug={
            onOpenCapture
              ? (targetMemberId) => {
                  setKnowledgeOpen(false);
                  onOpenCapture('drug_box', targetMemberId ?? member.id);
                }
              : undefined
          }
        />
      )}

      {loading ? (
        <p className="mt-8 text-center text-sm text-slate-400">正在读取本地档案…</p>
      ) : tab === 'timeline' ? (
        <section className="mt-3">
          <div
            className="grid grid-cols-2 gap-1 rounded-xl bg-white p-1 ring-1 ring-slate-200/80"
            data-timeline-switch
          >
            {(
              [
                { key: 'visits', label: '就诊记录' },
                { key: 'symptoms', label: '症状日记' },
              ] as const
            ).map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setTimelineView(item.key)}
                aria-pressed={timelineView === item.key}
                className={`h-11 rounded-lg text-xs font-medium transition-colors ${
                  timelineView === item.key
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'text-slate-500 active:bg-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {timelineView === 'visits' ? (
            <>
          <div className="mt-2 flex items-center justify-between">
            <div>
              <h2 className={`font-semibold ${sectionTitle}`}>就诊记录</h2>
              <p className={subText}>按就诊日期倒序展示 SOAP 记录</p>
            </div>
            <button
              type="button"
              onClick={() => setVisitEditor({ visit: null })}
              className="flex h-11 items-center gap-1 rounded-xl bg-teal-600 px-3 text-xs font-medium text-white active:bg-teal-700"
            >
              <Plus size={15} />
              添加
            </button>
          </div>

          {visits.length === 0 ? (
            <div className="mt-3 rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-slate-200/70">
              <p className="text-sm text-slate-500">还没有就诊记录</p>
              <button
                type="button"
                onClick={() => setVisitEditor({ visit: null })}
                className="mt-3 h-11 rounded-xl bg-teal-600 px-4 text-sm font-medium text-white"
              >
                添加第一条就诊记录
              </button>
            </div>
          ) : (
            <ul className="mt-2 space-y-2">
              {visits.map((visit) => {
                const linkedLabs = visit.linkedLabIds
                  .map((id) => labById.get(id))
                  .filter((lab): lab is LabRecord => Boolean(lab));
                const linkedMeds = visit.linkedMedIds
                  .map((id) => medById.get(id))
                  .filter((med): med is MedicationRecord => Boolean(med));
                return (
                  <li key={visit.id}>
                    <article className="rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-slate-200/70">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900">
                            {visit.visitDate}
                            <span className="ml-1.5 text-xs font-normal text-teal-700">
                              {visit.department || '就诊'}
                            </span>
                          </p>
                          <p className="truncate text-[11px] text-slate-400">
                            {visit.hospital}
                          </p>
                        </div>
                        <div className="flex shrink-0">
                          <button
                            type="button"
                            onClick={() => setVisitEditor({ visit })}
                            aria-label="编辑就诊记录"
                            className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 active:bg-slate-100"
                          >
                            <Pencil size={15} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(visit)}
                            aria-label="删除就诊记录"
                            className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 active:bg-red-50"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>

                      {[
                        { label: '主诉', value: visit.chiefComplaint },
                        { label: '现病史', value: visit.presentIllness },
                        { label: '诊断', value: visit.diagnosis },
                        { label: '医嘱', value: visit.doctorAdvice },
                      ].map((soap) =>
                        soap.value ? (
                          <div key={soap.label} className="mt-2">
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                              {soap.label}
                            </span>
                            <p
                              className={`mt-1 whitespace-pre-wrap ${
                                soap.label === '诊断'
                                  ? 'font-medium text-slate-900'
                                  : 'text-slate-700'
                              } text-sm leading-6`}
                            >
                              {soap.value}
                            </p>
                          </div>
                        ) : null,
                      )}

                      {(linkedLabs.length > 0 || linkedMeds.length > 0) && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {linkedLabs.map((lab) => (
                            <span
                              key={lab.id}
                              className="flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[10px] text-sky-700 ring-1 ring-sky-100"
                            >
                              <FlaskConical size={10} />
                              {lab.title} · {lab.testDate}
                            </span>
                          ))}
                          {linkedMeds.map((med) => (
                            <span
                              key={med.id}
                              className="flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] text-emerald-700 ring-1 ring-emerald-100"
                            >
                              <Pill size={10} />
                              {med.brandName}
                            </span>
                          ))}
                        </div>
                      )}

                      {visit.attachments.length > 0 && (
                        <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
                          {visit.attachments.map((source, index) => (
                            <button
                              key={index}
                              type="button"
                              onClick={() => setPreviewImage(source)}
                              aria-label={`查看附件 ${index + 1}`}
                              className="shrink-0"
                            >
                              <img
                                src={source}
                                alt={`就诊附件 ${index + 1}`}
                                className="h-16 w-16 rounded-lg object-cover ring-1 ring-slate-200"
                              />
                            </button>
                          ))}
                        </div>
                      )}
                    </article>
                  </li>
                );
              })}
            </ul>
          )}
            </>
          ) : (
            <>
              <div className="mt-2 flex items-center justify-between">
                <div>
                  <h2 className={`font-semibold ${sectionTitle}`}>症状日记</h2>
                  <p className={subText}>按记录时间倒序，近 7 天进入复诊病情摘要</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSymptomEditorOpen(true)}
                  data-symptom-add
                  className="flex h-11 items-center gap-1 rounded-xl bg-teal-600 px-3 text-xs font-medium text-white active:bg-teal-700"
                >
                  <Plus size={15} />
                  记一条
                </button>
              </div>

              {symptoms.length === 0 ? (
                <div className="mt-3 rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-slate-200/70">
                  <p className="text-sm text-slate-500">还没有症状记录</p>
                  <button
                    type="button"
                    onClick={() => setSymptomEditorOpen(true)}
                    className="mt-3 h-11 rounded-xl bg-teal-600 px-4 text-sm font-medium text-white"
                  >
                    记第一条症状
                  </button>
                </div>
              ) : (
                <ul className="mt-2 space-y-2">
                  {symptoms.map((symptom) => (
                    <li
                      key={symptom.id}
                      data-symptom-item
                      className="rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-slate-200/70"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900">
                            {symptom.symptomName}
                            <span className="ml-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700 ring-1 ring-amber-100">
                              程度 {symptom.severity}/10
                            </span>
                            {symptom.temperature != null && (
                              <span className="ml-1.5 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-medium text-red-600 ring-1 ring-red-100">
                                {symptom.temperature}℃
                              </span>
                            )}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            {new Date(symptom.recordedAt).toLocaleString(
                              'zh-CN',
                              {
                                month: '2-digit',
                                day: '2-digit',
                                hour: '2-digit',
                                minute: '2-digit',
                              },
                            )}
                            {symptom.trigger ? ` · 诱因：${symptom.trigger}` : ''}
                          </p>
                          {symptom.note && (
                            <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-slate-600">
                              {symptom.note}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSymptom(symptom.id)}
                          aria-label="删除症状记录"
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-400 active:bg-red-50"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      ) : tab === 'labs' ? (
        <section className="mt-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className={`font-semibold ${sectionTitle}`}>体检与指标</h2>
              <p className={subText}>点击指标查看纵贯趋势</p>
            </div>
            {renderSpeakButton('labs', labsSpeechText)}
          </div>
          {speechNotice && (
            <p className="mt-2 text-xs text-amber-600" role="status">
              {speechNotice}
            </p>
          )}

          {isPediatric && <PediatricGrowthCard member={member} />}

          {labGroups.length === 0 ? (
            <div className="mt-3 rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-slate-200/70">
              <p className="text-sm text-slate-500">还没有体检或化验记录</p>
            </div>
          ) : (
            <div className="mt-2 space-y-2">
              {labGroups.map((group) => (
                <section
                  key={group.key}
                  className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200/70"
                >
                  <header className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">
                        {group.testDate}
                      </p>
                      <p className="truncate text-[11px] text-slate-400">
                        {group.hospital}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">
                      {group.title}
                    </span>
                  </header>

                  <ul className="mt-1 divide-y divide-slate-100">
                    {group.items.map((item, index) => {
                      const clickable = Boolean(item.canonicalId);
                      const content = (
                        <div className="flex min-h-11 w-full items-center justify-between gap-2 py-1.5 text-left">
                          <div className="min-w-0">
                            <p className="truncate text-sm text-slate-700">
                              {item.standardName}
                            </p>
                            {item.refRangeText && (
                              <p className="text-[10px] text-slate-400">
                                {item.unitNote
                                  ? item.unitNote
                                  : `参考 ${item.refRangeText} ${item.unit}`}
                              </p>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="text-sm font-semibold tabular-nums text-slate-900">
                              {item.value ?? '待核对'}
                            </span>
                            <span className="text-[10px] text-slate-400">
                              {item.unit}
                            </span>
                            <StatusBadge
                              status={item.status}
                              isBmi={item.isBmi}
                            />
                            {clickable && (
                              <ChevronRight
                                size={14}
                                className="text-slate-300"
                              />
                            )}
                          </div>
                        </div>
                      );
                      return (
                        <li key={`${group.key}-${index}`}>
                          {clickable ? (
                            <button
                              type="button"
                              onClick={() =>
                                setChartCanonical(item.canonicalId)
                              }
                              className="w-full active:bg-slate-50"
                            >
                              {content}
                            </button>
                          ) : (
                            content
                          )}
                          {(item.status === 'high' ||
                            item.status === 'low' ||
                            item.status === 'red_flag') && (
                            <button
                              type="button"
                              data-lab-rag-link
                              onClick={() => {
                                setKnowledgeQuery(item.standardName);
                                setKnowledgeOpen(true);
                              }}
                              className="flex min-h-11 items-center gap-1 rounded-lg px-1 text-[11px] font-medium text-teal-700 active:bg-teal-50"
                            >
                              📚 端侧 RAG 指南依据 →
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="mt-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className={`font-semibold ${sectionTitle}`}>在吃什么药</h2>
              <p className={subText}>定时用药按日打卡，PRN 按需记录</p>
            </div>
            {renderSpeakButton('meds', medsSpeechText)}
          </div>
          {speechNotice && (
            <p className="mt-2 text-xs text-amber-600" role="status">
              {speechNotice}
            </p>
          )}

          {isPediatric && <PediatricPanel member={member} />}

          {takingBothPairs.length > 0 && (
            <div
              role="alert"
              data-med-taking-both
              className="mt-2 rounded-2xl bg-red-50 p-4 ring-1 ring-red-200"
            >
              <h3 className="text-sm font-bold text-red-700">
                🔴 家属自述疑似重复用药，待医生核实
              </h3>
              <ul className="mt-1 space-y-1 text-xs leading-5 text-red-700">
                {takingBothPairs.map((pair) => (
                  <li key={pair.id}>
                    · 家属自述同时服用「{pair.active.drugName}」与「
                    {pair.purchase.drugName}」（同含{pair.activeIngredient}），
                    原始记录未改动，请本次复诊优先核对。
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-[10px] text-red-500">
                该提示来自复诊前用药对账自述，不代表已确认重复用药，请医生核实。
              </p>
            </div>
          )}

          {medSafetyAlerts.length > 0 && (
            <div
              role="alert"
              data-med-safety
              data-ddi-count={
                medSafetyAlerts.filter((alert) => alert.type === 'ddi').length
              }
              data-duplicate-count={
                medSafetyAlerts.filter(
                  (alert) => alert.type === 'duplicate_ingredient',
                ).length
              }
              data-allergy-count={
                medSafetyAlerts.filter((alert) => alert.type === 'allergy')
                  .length
              }
              className="mt-2 rounded-2xl bg-red-50 p-4 ring-1 ring-red-200"
            >
              <h3 className="text-sm font-bold text-red-700">
                ⚠️ 用药安全提醒 · 命中 {medSafetyAlerts.length} 条
              </h3>
              <ul className="mt-1 space-y-1 text-xs leading-5 text-red-700">
                {medSafetyAlerts.map((alert) => (
                  <li key={`${alert.type}-${alert.title}`}>
                    · {alert.title}：{alert.detail}
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-[10px] text-red-500">
                建议咨询医生或药师，勿自行停药/换药
              </p>
            </div>
          )}

          {age >= 60 && dietaryWarnings.length > 0 && (
            <div
              data-senior-dietary
              className="mt-2 rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200"
            >
              <h3 className="text-sm font-bold text-amber-800">
                ⚠️ 长辈服药饮食与行为禁忌
              </h3>
              {(
                [
                  { tier: 'critical', title: '🔴 高危红线', cls: 'text-red-700' },
                  { tier: 'caution', title: '🟡 日常注意', cls: 'text-amber-800' },
                ] as const
              ).map(({ tier, title, cls }) => {
                const items = dietaryWarnings.filter(
                  (item) => item.severity === tier,
                );
                if (items.length === 0) return null;
                return (
                  <div key={tier} data-dietary-tier={tier} className="mt-2">
                    <p className={`text-xs font-bold ${cls}`}>{title}</p>
                    <ul className={`mt-1 space-y-1 text-xs leading-5 ${cls}`}>
                      {items.map((item) => (
                        <li key={item.warning}>
                          · {item.warning}（{item.drugNames.join('、')}）
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
              <p className="mt-1.5 text-[10px] text-amber-600">
                来自药品说明书规则库，具体请遵医嘱
              </p>
            </div>
          )}

          <div className="mt-2 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  近 7 天服药率
                </h3>
                <p className={subText}>每日定时用药时段统计，PRN 不计入</p>
              </div>
              <span
                className="text-xl font-bold text-teal-700"
                data-med-adherence={medStats.adherence ?? ''}
              >
                {medStats.adherence != null ? `${medStats.adherence}%` : '—'}
              </span>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-teal-500 transition-all"
                style={{ width: `${medStats.adherence ?? 0}%` }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
              <span>今日已打卡 {medStats.takenToday} 个时段</span>
              <span>
                {medStats.pendingToday > 0
                  ? `还有 ${medStats.pendingToday} 个时段待服药`
                  : '今日已完成'}
              </span>
            </div>
          </div>

          <div className="mt-3">
            <h3 className={`font-semibold ${sectionTitle}`}>每日定时服药</h3>
            {medStats.regular.length === 0 ? (
              <p className="mt-2 rounded-2xl bg-white p-4 text-center text-xs text-slate-400 ring-1 ring-slate-200/70">
                暂无每日定时用药
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {medStats.regular.map((med) => {
                  const slots =
                    med.timeSlots.length > 0 ? med.timeSlots : ['daily'];
                  return (
                    <li
                      key={med.id}
                      className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200/70"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-900">
                            {med.brandName}
                          </p>
                          <p className="truncate text-[11px] text-slate-400">
                            {med.genericName}
                          </p>
                        </div>
                        <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700 ring-1 ring-amber-100">
                          {med.dosage}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        {med.frequency}
                        {med.course ? ` · ${med.course}` : ''}
                      </p>
                      {med.efficacyNote && (
                        <p className="mt-1 rounded-lg bg-teal-50 px-2 py-1 text-[11px] leading-4 text-teal-700">
                          疗效反馈：{med.efficacyNote}
                        </p>
                      )}
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setMedEditor(med)}
                          data-med-efficacy-edit={med.id}
                          className="flex min-h-11 items-center gap-1 rounded-xl bg-slate-50 px-3 text-xs font-medium text-slate-600 ring-1 ring-slate-200 active:bg-slate-100"
                        >
                          <Pencil size={13} />
                          疗效反馈
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleStopMed(med)}
                          data-med-stop={med.id}
                          className="flex min-h-11 items-center rounded-xl bg-amber-50 px-3 text-xs font-medium text-amber-700 ring-1 ring-amber-200 active:bg-amber-100"
                        >
                          停用
                        </button>
                        <button
                          type="button"
                          onClick={() => setMedDeleteTarget(med)}
                          data-med-delete={med.id}
                          className="flex min-h-11 items-center gap-1 rounded-xl bg-red-50 px-3 text-xs font-medium text-red-600 ring-1 ring-red-200 active:bg-red-100"
                        >
                          <Trash2 size={13} />
                          删除
                        </button>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {slots.map((slot) => {
                          const taken = med.checkInLogs.some(
                            (log) =>
                              log.date === todayIso() && log.slot === slot,
                          );
                          return (
                            <button
                              key={slot}
                              type="button"
                              onClick={() => void toggleCheckIn(med, slot)}
                              aria-pressed={taken}
                              className={`flex min-h-11 items-center gap-1 rounded-xl px-3 text-xs font-medium ring-1 ${
                                taken
                                  ? 'bg-teal-600 text-white ring-teal-600'
                                  : 'bg-slate-50 text-slate-600 ring-slate-200'
                              }`}
                            >
                              {taken ? <Check size={14} /> : <Clock size={14} />}
                              {SLOT_LABELS[slot] ?? slot}
                            </button>
                          );
                        })}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="mt-3">
            <h3 className={`font-semibold ${sectionTitle}`}>
              必要时服用（PRN）
            </h3>
            {medStats.prn.length === 0 ? (
              <p className="mt-2 rounded-2xl bg-white p-4 text-center text-xs text-slate-400 ring-1 ring-slate-200/70">
                暂无 PRN 用药
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {medStats.prn.map((med) => (
                  <li
                    key={med.id}
                    className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200/70"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {med.brandName}
                        </p>
                        <p className="truncate text-[11px] text-slate-400">
                          {med.genericName}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">
                        必要时
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {med.dosage} · {med.frequency}
                      {med.course ? ` · ${med.course}` : ''}
                    </p>
                    {med.efficacyNote && (
                      <p className="mt-1 rounded-lg bg-teal-50 px-2 py-1 text-[11px] leading-4 text-teal-700">
                        疗效反馈：{med.efficacyNote}
                      </p>
                    )}
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setMedEditor(med)}
                        data-med-efficacy-edit={med.id}
                        className="flex min-h-11 items-center gap-1 rounded-xl bg-slate-50 px-3 text-xs font-medium text-slate-600 ring-1 ring-slate-200 active:bg-slate-100"
                      >
                        <Pencil size={13} />
                        疗效反馈
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleStopMed(med)}
                        data-med-stop={med.id}
                        className="flex min-h-11 items-center rounded-xl bg-amber-50 px-3 text-xs font-medium text-amber-700 ring-1 ring-amber-200 active:bg-amber-100"
                      >
                        停用
                      </button>
                      <button
                        type="button"
                        onClick={() => setMedDeleteTarget(med)}
                        data-med-delete={med.id}
                        className="flex min-h-11 items-center gap-1 rounded-xl bg-red-50 px-3 text-xs font-medium text-red-600 ring-1 ring-red-200 active:bg-red-100"
                      >
                        <Trash2 size={13} />
                        删除
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-[10px] text-slate-400">
              PRN 用药不进入每日打卡与服药率统计
            </p>
          </div>

          {stoppedManualMeds.length > 0 && (
            <div className="mt-3" data-stopped-meds>
              <h3 className={`font-semibold ${sectionTitle}`}>
                已停用（{stoppedManualMeds.length}）
              </h3>
              <p className="mt-1 text-[10px] text-slate-400">
                已停用药物不参与 DDI、饮食禁忌、今日待服与服药率统计；历史服药/就诊记录保留
              </p>
              <ul className="mt-2 space-y-2">
                {stoppedManualMeds.map((med) => (
                  <li
                    key={med.id}
                    className="rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200/70"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-500">
                          {med.brandName}
                        </p>
                        <p className="truncate text-[11px] text-slate-400">
                          {med.genericName}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                        已停用
                      </span>
                    </div>
                    {med.stoppedAt && (
                      <p className="mt-1 text-[11px] text-slate-400">
                        停用时间：{med.stoppedAt.slice(0, 10)}
                      </p>
                    )}
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleResumeMed(med)}
                        data-med-resume={med.id}
                        className="flex min-h-11 items-center rounded-xl bg-teal-50 px-3 text-xs font-medium text-teal-700 ring-1 ring-teal-200 active:bg-teal-100"
                      >
                        恢复在服
                      </button>
                      <button
                        type="button"
                        onClick={() => setMedDeleteTarget(med)}
                        data-med-delete={med.id}
                        className="flex min-h-11 items-center gap-1 rounded-xl bg-red-50 px-3 text-xs font-medium text-red-600 ring-1 ring-red-200 active:bg-red-100"
                      >
                        <Trash2 size={13} />
                        删除
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {medicareHistoryMeds.length > 0 && (
            <div className="mt-3" data-medicare-history>
              <h3 className={`font-semibold ${sectionTitle}`}>
                医保历史购药（非在服 · {medicareHistoryMeds.length}）
              </h3>
              <p className="mt-1 text-[10px] text-slate-400">
                医保历史购药记录不代表当前正在服用；请先完成复诊前用药对账，恢复在服需二次确认
              </p>
              <ul className="mt-2 space-y-2">
                {medicareHistoryMeds.map((med) => (
                  <li
                    key={med.id}
                    className="rounded-2xl bg-amber-50/60 p-3 ring-1 ring-amber-200/70"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-600">
                          {med.brandName}
                        </p>
                        <p className="truncate text-[11px] text-slate-400">
                          {med.genericName}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                        医保购药 · 非在服
                      </span>
                    </div>
                    {med.startDate && (
                      <p className="mt-1 text-[11px] text-slate-400">
                        购药日期：{med.startDate}
                        {med.course ? ` · ${med.course}` : ''}
                      </p>
                    )}
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setMedicareResumeTarget(med)}
                        data-medicare-resume={med.id}
                        className="flex min-h-11 items-center rounded-xl bg-white px-3 text-xs font-medium text-amber-800 ring-1 ring-amber-200 active:bg-amber-50"
                      >
                        核对后恢复在服
                      </button>
                      <button
                        type="button"
                        onClick={() => setMedDeleteTarget(med)}
                        data-med-delete={med.id}
                        className="flex min-h-11 items-center gap-1 rounded-xl bg-red-50 px-3 text-xs font-medium text-red-600 ring-1 ring-red-200 active:bg-red-100"
                      >
                        <Trash2 size={13} />
                        删除
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      <p className="mt-6 text-center text-[11px] text-slate-400">
        仅作健康信息整理与科普，不构成临床诊断或处方建议
      </p>

      {symptomEditorOpen && (
        <SymptomEditorModal
          memberId={member.id}
          onClose={() => setSymptomEditorOpen(false)}
          onSaved={load}
        />
      )}

      {visitEditor && (
        <VisitEditorModal
          key={visitEditor.visit?.id ?? 'new'}
          memberId={member.id}
          labs={labs}
          meds={meds}
          visit={visitEditor.visit}
          onClose={() => setVisitEditor(null)}
          onSaved={load}
        />
      )}

      {medEditor && (
        <MedEfficacyModal
          key={medEditor.id}
          med={medEditor}
          onClose={() => setMedEditor(null)}
          onSaved={load}
        />
      )}

      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-6 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="确认删除就诊记录"
        >
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl">
            <h3 className="text-base font-semibold text-slate-900">
              删除这条就诊记录？
            </h3>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              {deleteTarget.visitDate} · {deleteTarget.hospital}
              。记录中的附件图片将一并删除，且不可恢复。
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="h-11 flex-1 rounded-2xl bg-slate-100 text-sm font-medium text-slate-600"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteVisit()}
                className="h-11 flex-1 rounded-2xl bg-red-600 text-sm font-semibold text-white"
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}

      {medDeleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-6 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="确认删除药品"
          data-med-delete-dialog
        >
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl">
            <h3 className="text-base font-semibold text-slate-900">
              删除「{medDeleteTarget.brandName}」？
            </h3>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              删除后不可恢复：该药品记录与未来的打卡排程将一并删除。
              如果是医生让停的药，请改用「停用」以保留历史记录。
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setMedDeleteTarget(null)}
                data-med-delete-cancel
                className="h-11 flex-1 rounded-2xl bg-slate-100 text-sm font-medium text-slate-600"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteMed()}
                data-med-delete-confirm
                className="h-11 flex-1 rounded-2xl bg-red-600 text-sm font-semibold text-white"
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}

      {medicareResumeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-6 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="确认恢复医保购药为在服"
          data-medicare-resume-dialog
        >
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl">
            <h3 className="text-base font-semibold text-slate-900">
              确认将「{medicareResumeTarget.brandName}」恢复为在服？
            </h3>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              该记录来自医保历史购药，买过不等于在吃。请先与医生/药师核对当前实际用药，
              确认仍在服用后再恢复在服；原始购药记录不会被修改。
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setMedicareResumeTarget(null)}
                data-medicare-resume-cancel
                className="h-11 flex-1 rounded-2xl bg-slate-100 text-sm font-medium text-slate-600"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmResumeMedicare()}
                data-medicare-resume-confirm
                className="h-11 flex-1 rounded-2xl bg-teal-600 text-sm font-semibold text-white"
              >
                已核对，恢复在服
              </button>
            </div>
          </div>
        </div>
      )}

      {chartCanonical && chartRef && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label={`${chartRef.standardName}趋势图`}
        >
          <div className="max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] shadow-2xl sm:rounded-3xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {chartRef.standardName}趋势
                </h3>
                <p className="text-[11px] text-slate-400">
                  参考区间{' '}
                  {chartRange?.low != null && chartRange?.high != null
                    ? `${chartRange.low} – ${chartRange.high}`
                    : '暂无'}{' '}
                  {chartRef.unit} · {chartSeries.length} 次记录
                </p>
              </div>
              <button
                type="button"
                onClick={() => setChartCanonical(null)}
                aria-label="关闭趋势图"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-400 active:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            {chartTrend.trendAlert === 'rising_toward_limit' && (
              <div className="mt-2 flex items-start gap-1.5 rounded-xl bg-amber-50 p-2.5 text-xs leading-5 text-amber-800 ring-1 ring-amber-200">
                <TrendingUp size={15} className="mt-0.5 shrink-0" />
                <span>上升趋势提醒：{chartTrend.summary}</span>
              </div>
            )}

            <div className="mt-3 h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={chartSeries}
                  margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="#e2e8f0"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 10, fill: '#94a3b8' }}
                    tickFormatter={(value) => String(value).slice(5)}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    domain={chartDomain}
                    tick={{ fontSize: 10, fill: '#94a3b8' }}
                    axisLine={false}
                    tickLine={false}
                    width={44}
                  />
                  {!chartRef.isBmi &&
                    chartRange?.low != null &&
                    chartRange?.high != null && (
                      <ReferenceArea
                        y1={chartRange.low}
                        y2={chartRange.high}
                        fill="#14b8a6"
                        fillOpacity={0.12}
                      />
                    )}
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
                    name="检测值"
                    stroke="#0d9488"
                    strokeWidth={2}
                    dot={{ r: 3, fill: '#0d9488' }}
                    activeDot={{ r: 5 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>

            <ul className="mt-2 divide-y divide-slate-100">
              {[...chartSeries].reverse().map((point, index) => (
                <li
                  key={`${point.date}-${index}`}
                  className="flex items-center justify-between gap-2 py-2 text-xs"
                >
                  <span className="truncate text-slate-500">
                    {point.date} · {point.hospital}
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums text-slate-800">
                    {point.value} {chartRef.unit}
                  </span>
                </li>
              ))}
            </ul>

            <p className="mt-3 text-center text-[10px] text-slate-400">
              仅作健康信息整理与科普，不构成临床诊断或处方建议
            </p>
          </div>
        </div>
      )}

      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="附件预览"
          onClick={() => setPreviewImage(null)}
        >
          <button
            type="button"
            onClick={() => setPreviewImage(null)}
            aria-label="关闭附件预览"
            className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 text-white"
          >
            <X size={20} />
          </button>
          <img
            src={previewImage}
            alt="就诊附件大图"
            className="max-h-full max-w-full rounded-xl object-contain"
          />
        </div>
      )}

      {iceOpen && (
        <IceCardOverlay
          member={member}
          medications={meds}
          onClose={() => setIceOpen(false)}
        />
      )}
    </main>
  );
}
