import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  Camera,
  ChevronLeft,
  Loader2,
  PenLine,
  Plus,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import PiiRedactCanvas, {
  type PiiRedactCanvasHandle,
} from '../components/PiiRedactCanvas';
import { db } from '../db/dexieDb';
import {
  DRUG_RULE_UNMATCHED_TEXT,
  checkMedicareImport,
  checkMedicationSafety,
  isCandidateDrugRuleMatched,
  resolveDrugEntry,
  type MedicareDrugCheck,
} from '../engine/cdssChecker';
import { resolveLabRef } from '../engine/labEvaluator';
import {
  parsePdfReport,
  type PdfParseResult,
} from '../engine/pdfReportParser';
import { buildTrendAlerts } from '../engine/trendAnalyzer';
import {
  parseDailyDoses,
  resolveTimeSlots,
  slotsForDailyDoses,
} from '../engine/snapshotBuilder';
import {
  AiError,
  medicareHistoryExtract,
  pdfLabExtract,
  visionExtract,
  type CaptureDocType,
  type VisionExtractResult,
} from '../services/aiClient';
import type {
  LabItemInput,
  LabRecord,
  MedicareImportedVisit,
  MedicationRecord,
  MemberPouch,
  SafetyAlert,
  VisitRecord,
} from '../types';

type Step = 'start' | 'redact' | 'pdf_preview' | 'extracting' | 'hitl' | 'medicare_hitl';
type Slot = 'morning' | 'noon' | 'evening' | 'bedtime';

interface DrugForm {
  brandName: string;
  genericName: string;
  activeIngredients: string;
  dosage: string;
  frequency: string;
  scheduleType: 'regular' | 'prn';
  timeSlots: Slot[];
  startDate: string;
}

interface LabItemForm {
  rawName: string;
  value: string;
  unit: string;
  refLow: string;
  refHigh: string;
}

interface LabForm {
  testDate: string;
  hospital: string;
  title: string;
  items: LabItemForm[];
}

interface VisitForm {
  visitDate: string;
  hospital: string;
  department: string;
  chiefComplaint: string;
  presentIllness: string;
  diagnosis: string;
  doctorAdvice: string;
}

interface MedicareDrugRow {
  name: string;
  spec: string;
  quantity: string;
  insuranceClass: string;
  unitPrice: string;
  checked: boolean;
  importActive: boolean;
}

interface MedicareVisitRow {
  date: string;
  hospital: string;
  department: string;
  visitType: string;
  checked: boolean;
  drugs: MedicareDrugRow[];
}

function emptyMedicareDrugRow(): MedicareDrugRow {
  return {
    name: '',
    spec: '',
    quantity: '',
    insuranceClass: '',
    unitPrice: '',
    checked: true,
    importActive: false,
  };
}

function emptyMedicareVisitRow(): MedicareVisitRow {
  return {
    date: '',
    hospital: '',
    department: '',
    visitType: '',
    checked: true,
    drugs: [emptyMedicareDrugRow()],
  };
}

const DOC_TYPE_LABEL: Record<CaptureDocType, string> = {
  drug_box: '药盒信息',
  lab_report: '化验 / 体检单',
  visit_note: '门诊病历',
};

const SLOT_LABEL: Record<Slot, string> = {
  morning: '早',
  noon: '午',
  evening: '晚',
  bedtime: '睡前',
};

function todayStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function splitIngredients(text: string): string[] {
  return text
    .split(/[,，、;；\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

function asNumberText(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

function emptyDrugForm(): DrugForm {
  return {
    brandName: '',
    genericName: '',
    activeIngredients: '',
    dosage: '',
    frequency: '',
    scheduleType: 'regular',
    timeSlots: ['morning'],
    startDate: todayStr(),
  };
}

function emptyLabForm(): LabForm {
  return {
    testDate: todayStr(),
    hospital: '',
    title: '',
    items: [{ rawName: '', value: '', unit: '', refLow: '', refHigh: '' }],
  };
}

function emptyVisitForm(): VisitForm {
  return {
    visitDate: todayStr(),
    hospital: '',
    department: '',
    chiefComplaint: '',
    presentIllness: '',
    diagnosis: '',
    doctorAdvice: '',
  };
}

function parseLabItem(form: LabItemForm): LabItemInput {
  const value = form.value.trim() === '' ? null : Number(form.value);
  const refLow = form.refLow.trim() === '' ? undefined : Number(form.refLow);
  const refHigh = form.refHigh.trim() === '' ? undefined : Number(form.refHigh);
  return {
    rawName: form.rawName.trim(),
    value: value != null && Number.isFinite(value) ? value : null,
    unit: form.unit.trim(),
    refLow: refLow != null && Number.isFinite(refLow) ? refLow : undefined,
    refHigh: refHigh != null && Number.isFinite(refHigh) ? refHigh : undefined,
  };
}

function inputCls(low: boolean): string {
  return `mt-1 h-11 w-full rounded-xl border px-3 text-[15px] text-slate-900 outline-none focus:border-teal-400 ${
    low ? 'border-amber-400 bg-amber-50' : 'border-slate-200 bg-white'
  }`;
}

function textareaCls(low: boolean): string {
  return `mt-1 w-full rounded-xl border px-3 py-2 text-[15px] text-slate-900 outline-none focus:border-teal-400 ${
    low ? 'border-amber-400 bg-amber-50' : 'border-slate-200 bg-white'
  }`;
}

function Field({
  label,
  low,
  children,
}: {
  label: string;
  low?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="block text-sm font-medium text-slate-700">
      <span className="flex items-center gap-1">
        {label}
        {low && (
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-normal text-amber-700">
            请人工核对
          </span>
        )}
      </span>
      {children}
    </label>
  );
}

function SafetyBanner({ alert }: { alert: SafetyAlert }) {
  const critical = alert.severity === 'critical';
  return (
    <div
      role="alert"
      className={`rounded-2xl border p-3 ${
        critical
          ? 'border-red-200 bg-red-50 text-red-800'
          : 'border-amber-200 bg-amber-50 text-amber-800'
      }`}
    >
      <p className="flex items-center gap-1.5 text-sm font-bold">
        <ShieldAlert size={16} className="shrink-0" />
        {critical ? '拦截' : '警告'} · {alert.title}
      </p>
      <p className="mt-1 text-[13px] leading-5">{alert.detail}</p>
    </div>
  );
}

const VISIT_REASON_CHIPS = [
  '常规复查/开药',
  '体检异常随访',
  '感冒发热/急诊',
  '外伤/筋骨不适',
  '暂不记得（仅存购药记录）',
];

/** V5.1 P2：诊断字段专属快捷 chips（不再复用主诉/就诊原因 chips）。 */
const DIAGNOSIS_CHIPS = [
  '原发性高血压',
  '2型糖尿病',
  '急性上呼吸道感染',
  '湿疹/皮炎',
  '暂未明确诊断',
];

function ReasonChips({
  onPick,
  chips = VISIT_REASON_CHIPS,
}: {
  onPick: (value: string) => void;
  chips?: string[];
}) {
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {chips.map((chip) => (
        <button
          key={chip}
          type="button"
          data-reason-chip={chip}
          onClick={() => onPick(chip)}
          className="flex items-center rounded-full bg-slate-50 px-2.5 py-2 text-[11px] font-normal text-slate-600 ring-1 ring-slate-200 active:bg-teal-50 active:text-teal-700"
        >
          {chip}
        </button>
      ))}
    </div>
  );
}

interface CaptureFlowProps {
  members: MemberPouch[];
  onBack: () => void;
  onSaved: (memberId: string) => void;
  onMemberChange?: (memberId: string) => void;
  /** 从「📷 拍照识药」进入时直达药盒模式。 */
  initialDocType?: CaptureDocType;
  /** P0-06：跨页面进入时默认继承当前活跃成员 ID。 */
  initialMemberId?: string;
}

export default function CaptureFlow({
  members,
  onBack,
  onSaved,
  onMemberChange,
  initialDocType,
  initialMemberId,
}: CaptureFlowProps) {
  const [memberId, setMemberId] = useState(() => {
    if (initialMemberId && members.some((m) => m.id === initialMemberId)) {
      return initialMemberId;
    }
    return members[0]?.id ?? '';
  });
  const [step, setStep] = useState<Step>('start');
  const [rawImage, setRawImage] = useState<string | null>(null);
  const [maskedImage, setMaskedImage] = useState<string | null>(null);
  const [docType, setDocType] = useState<CaptureDocType>(
    initialDocType ?? 'lab_report',
  );
  const [manual, setManual] = useState(false);
  const [lowConf, setLowConf] = useState<string[]>([]);
  const [confidence, setConfidence] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [drugForm, setDrugForm] = useState<DrugForm>(emptyDrugForm);
  const [labForm, setLabForm] = useState<LabForm>(emptyLabForm);
  const [visitForm, setVisitForm] = useState<VisitForm>(emptyVisitForm);
  const [activeMeds, setActiveMeds] = useState<MedicationRecord[]>([]);
  const [memberLabs, setMemberLabs] = useState<LabRecord[]>([]);
  const [pdfResult, setPdfResult] = useState<PdfParseResult | null>(null);
  const [medicareMode, setMedicareMode] = useState(false);
  const [medicareVisits, setMedicareVisits] = useState<MedicareVisitRow[]>([]);
  const [medicareYear, setMedicareYear] = useState<string | null>(null);
  const [extractingLabel, setExtractingLabel] = useState('正在识别单据…');
  const [hasMask, setHasMask] = useState(false);
  const redactRef = useRef<PiiRedactCanvasHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const member = members.find((m) => m.id === memberId);
  const age = member ? new Date().getFullYear() - member.birthYear : 0;

  useEffect(() => {
    if (members.length === 0) return;
    const preferred =
      initialMemberId && members.some((m) => m.id === initialMemberId)
        ? initialMemberId
        : members[0].id;
    if (!memberId || !members.some((m) => m.id === memberId)) {
      setMemberId(preferred);
    }
  }, [members, memberId, initialMemberId]);

  useEffect(() => {
    if (memberId) onMemberChange?.(memberId);
  }, [memberId, onMemberChange]);

  useEffect(() => {
    if (step !== 'redact') setHasMask(false);
  }, [step]);

  useEffect(() => {
    let cancelled = false;
    if (!memberId) return;
    (async () => {
      const [meds, labs] = await Promise.all([
        db.medications.where('memberId').equals(memberId).toArray(),
        db.labRecords.where('memberId').equals(memberId).toArray(),
      ]);
      if (cancelled) return;
      setActiveMeds(meds.filter((med) => med.isActive));
      setMemberLabs(labs);
    })();
    return () => {
      cancelled = true;
    };
  }, [memberId]);

  const isLow = useCallback(
    (key: string) => lowConf.includes(key),
    [lowConf],
  );

  const applyExtracted = useCallback((result: VisionExtractResult) => {
    const ex = result.extracted;
    const low = new Set(result.lowConfidenceFields);
    const markNull = (key: string, value: unknown) => {
      if (value == null) low.add(key);
    };
    setDocType(result.docType);
    setConfidence(result.confidence);
    if (result.docType === 'drug_box') {
      ['brandName', 'genericName', 'dosage', 'frequency'].forEach((key) =>
        markNull(key, ex[key]),
      );
      markNull('activeIngredients', ex.activeIngredients);
      setDrugForm({
        brandName: asText(ex.brandName),
        genericName: asText(ex.genericName),
        activeIngredients: Array.isArray(ex.activeIngredients)
          ? ex.activeIngredients.map(asText).filter(Boolean).join('、')
          : '',
        dosage: asText(ex.dosage),
        frequency: asText(ex.frequency),
        scheduleType: 'regular',
        timeSlots: ['morning'],
        startDate: todayStr(),
      });
    } else if (result.docType === 'lab_report') {
      ['testDate', 'hospital', 'title'].forEach((key) => markNull(key, ex[key]));
      const rawItems = Array.isArray(ex.items) ? ex.items : [];
      if (rawItems.length === 0) low.add('items');
      const items: LabItemForm[] = rawItems.map((raw, index) => {
        const item = (raw ?? {}) as Record<string, unknown>;
        ['rawName', 'value', 'unit'].forEach((key) =>
          markNull(`items[${index}].${key}`, item[key]),
        );
        return {
          rawName: asText(item.rawName),
          value: asNumberText(item.value),
          unit: asText(item.unit),
          refLow: asNumberText(item.refLow),
          refHigh: asNumberText(item.refHigh),
        };
      });
      setLabForm({
        testDate: asText(ex.testDate),
        hospital: asText(ex.hospital),
        title: asText(ex.title) || '化验报告',
        items:
          items.length > 0
            ? items
            : [{ rawName: '', value: '', unit: '', refLow: '', refHigh: '' }],
      });
    } else {
      const keys = [
        'visitDate',
        'hospital',
        'department',
        'chiefComplaint',
        'presentIllness',
        'diagnosis',
        'doctorAdvice',
      ];
      keys.forEach((key) => markNull(key, ex[key]));
      setVisitForm({
        visitDate: asText(ex.visitDate),
        hospital: asText(ex.hospital),
        department: asText(ex.department),
        chiefComplaint: asText(ex.chiefComplaint),
        presentIllness: asText(ex.presentIllness),
        diagnosis: asText(ex.diagnosis),
        doctorAdvice: asText(ex.doctorAdvice),
      });
    }
    setLowConf([...low]);
    setManual(false);
    setFormError(null);
    setStep('hitl');
  }, []);

  const runExtract = useCallback(async () => {
    const masked = redactRef.current?.exportMaskedImage();
    if (!masked) {
      setError('图片尚未就绪，请重新选择图片');
      return;
    }
    setMaskedImage(masked);
    setError(null);
    setStep('extracting');
    if (medicareMode) {
      setExtractingLabel('正在批量提取医保购药记录…');
      try {
        const result = await medicareHistoryExtract(masked);
        const low = new Set(result.lowConfidenceFields);
        const rows: MedicareVisitRow[] = result.visits.map((visit, vi) => {
          if (!visit.date) low.add(`visits[${vi}].date`);
          if (!visit.hospital) low.add(`visits[${vi}].hospital`);
          return {
            date: visit.date,
            hospital: visit.hospital,
            department: visit.department,
            visitType: visit.visitType,
            checked: true,
            drugs: visit.drugs.length
              ? visit.drugs.map((drug, di) => {
                  if (!drug.name) low.add(`visits[${vi}].drugs[${di}].name`);
                  return {
                    name: drug.name,
                    spec: drug.spec,
                    quantity: drug.quantity,
                    insuranceClass: drug.insuranceClass ?? '',
                    unitPrice: drug.unitPrice != null ? String(drug.unitPrice) : '',
                    checked: true,
                    importActive: false,
                  };
                })
              : [emptyMedicareDrugRow()],
          };
        });
        setMedicareVisits(rows.length ? rows : [emptyMedicareVisitRow()]);
        setMedicareYear(result.year);
        setLowConf([...low]);
        setManual(false);
        setFormError(null);
        setStep('medicare_hitl');
      } catch (err) {
        setError(
          err instanceof AiError
            ? err.message
            : '医保记录提取失败，请重试，或转为手动快速录入',
        );
        setStep('redact');
      }
      return;
    }
    setExtractingLabel('正在识别单据…');
    try {
      const result = await visionExtract(masked, 'auto');
      applyExtracted(result);
    } catch (err) {
      setError(
        err instanceof AiError
          ? err.message
          : '识别失败，请重试，或转为手动录入',
      );
      setStep('redact');
    }
  }, [applyExtracted, medicareMode]);

  const enterManual = useCallback((type?: CaptureDocType) => {
    setManual(true);
    setLowConf([]);
    setConfidence(null);
    setError(null);
    setFormError(null);
    setMaskedImage(null);
    const target = type ?? 'lab_report';
    setDocType(target);
    if (target === 'drug_box') setDrugForm(emptyDrugForm());
    else if (target === 'lab_report') setLabForm(emptyLabForm());
    else setVisitForm(emptyVisitForm());
    setStep('hitl');
  }, []);

  /** 医保模式手动快速录入兜底：API 未配置 / 失败时仍可人工建时间轴。 */
  const enterMedicareManual = useCallback(() => {
    setMedicareMode(true);
    setMedicareVisits([emptyMedicareVisitRow()]);
    setMedicareYear(null);
    setLowConf([]);
    setConfidence(null);
    setError(null);
    setFormError(null);
    setMaskedImage(null);
    setManual(true);
    setStep('medicare_hitl');
  }, []);

  const handleFile = useCallback(async (file: File) => {
    const isPdf =
      file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (isPdf && medicareMode) {
      setError('医保用药导入仅支持页面截图，请上传图片文件');
      return;
    }
    if (isPdf) {
      setError(null);
      setManual(false);
      setRawImage(null);
      setMaskedImage(null);
      setPdfResult(null);
      setExtractingLabel('正在本地解析 PDF（原件不上传）…');
      setStep('extracting');
      try {
        const result = await parsePdfReport(file);
        setPdfResult(result);
        setStep('pdf_preview');
      } catch {
        setError('PDF 解析失败，请确认文件未加密损坏，或转为手动录入');
        setStep('start');
      }
      return;
    }
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('read failed'));
        reader.readAsDataURL(file);
      });
      setRawImage(dataUrl);
      setPdfResult(null);
      setManual(false);
      setError(null);
      setStep('redact');
    } catch {
      setError('图片读取失败，请重新选择');
    }
  }, [medicareMode]);

  /** PDF 批量提取：仅发送已脱敏文本 / 渲染页图，进入多行 HITL 核对。 */
  const runPdfExtract = useCallback(async () => {
    if (!pdfResult) return;
    setError(null);
    setExtractingLabel('正在批量提取化验项目…');
    setStep('extracting');
    try {
      const result = await pdfLabExtract(
        pdfResult.isScanned
          ? { pageImagesBase64: pdfResult.pageImagesBase64 }
          : { redactedText: pdfResult.redactedText },
      );
      const low = new Set<string>();
      if (result.testDate == null) low.add('testDate');
      if (result.hospital == null) low.add('hospital');
      if (result.title == null) low.add('title');
      const items: LabItemForm[] = result.items.map((item, index) => {
        if (!item.rawName) low.add(`items[${index}].rawName`);
        if (item.value == null) low.add(`items[${index}].value`);
        if (!item.unit) low.add(`items[${index}].unit`);
        return {
          rawName: item.rawName ?? '',
          value: asNumberText(item.value),
          unit: item.unit ?? '',
          refLow: asNumberText(item.refLow),
          refHigh: asNumberText(item.refHigh),
        };
      });
      result.lowConfidenceIndices.forEach((index) => {
        if (items[index]) low.add(`items[${index}].value`);
      });
      if (items.length === 0) low.add('items');
      setDocType('lab_report');
      setConfidence(null);
      setManual(false);
      setFormError(null);
      setLabForm({
        testDate: result.testDate ?? '',
        hospital: result.hospital ?? '',
        title: result.title ?? '体检报告',
        items:
          items.length > 0
            ? items
            : [{ rawName: '', value: '', unit: '', refLow: '', refHigh: '' }],
      });
      setLowConf([...low]);
      setStep('hitl');
    } catch (err) {
      setError(
        err instanceof AiError
          ? err.message
          : '批量提取失败，请重试，或转为手动录入',
      );
      setStep('pdf_preview');
    }
  }, [pdfResult]);

  /** 药盒 HITL：实时确定性 CDSS（重复成分 / DDI / 过敏），先于保存呈现。 */
  const drugAlerts: SafetyAlert[] = useMemo(() => {
    if (step !== 'hitl' || docType !== 'drug_box' || !member) return [];
    const brand = drugForm.brandName.trim();
    const generic = drugForm.genericName.trim();
    if (!brand && !generic) return [];
    return checkMedicationSafety(
      {
        brandName: brand,
        genericName: generic || undefined,
        activeIngredients: splitIngredients(drugForm.activeIngredients),
      },
      activeMeds,
      member.allergies,
    );
  }, [step, docType, drugForm, activeMeds, member]);

  const drugRuleUnmatched = useMemo(() => {
    if (step !== 'hitl' || docType !== 'drug_box') return false;
    const brand = drugForm.brandName.trim();
    const generic = drugForm.genericName.trim();
    if (!brand && !generic) return false;
    return !isCandidateDrugRuleMatched({
      brandName: brand,
      genericName: generic || undefined,
      activeIngredients: splitIngredients(drugForm.activeIngredients),
    });
  }, [step, docType, drugForm]);

  const hasCritical = drugAlerts.some((alert) => alert.severity === 'critical');

  /** 通用模式提取的就诊：主诉/诊断为空但医嘱含医保购药特征（单价/甲类/乙类）时给出非阻塞提示。 */
  const showMedicareHint =
    !manual &&
    docType === 'visit_note' &&
    !visitForm.chiefComplaint.trim() &&
    !visitForm.diagnosis.trim() &&
    /甲类|乙类|单价/.test(visitForm.doctorAdvice);

  /** 医保批量 HITL：仅对勾选且「导入为当前在服」的药实时批量 CDSS（含批内互相冲突）。 */
  const medicareChecks = useMemo(() => {
    if (step !== 'medicare_hitl' || !member) return new Map<string, MedicareDrugCheck>();
    const filtered: MedicareImportedVisit[] = [];
    const keys: string[] = [];
    medicareVisits.forEach((visit, vi) => {
      if (!visit.checked) return;
      const included = visit.drugs
        .map((drug, di) => ({ drug, di }))
        .filter(({ drug }) => drug.checked && drug.importActive && drug.name.trim());
      if (included.length === 0) return;
      filtered.push({
        date: visit.date,
        hospital: visit.hospital,
        department: visit.department,
        visitType: visit.visitType,
        drugs: included.map(({ drug }) => {
          const price = Number(drug.unitPrice);
          return {
            name: drug.name.trim(),
            spec: drug.spec.trim(),
            quantity: drug.quantity.trim(),
            insuranceClass: drug.insuranceClass.trim() || undefined,
            unitPrice:
              drug.unitPrice.trim() !== '' && Number.isFinite(price) ? price : null,
          };
        }),
      });
      included.forEach(({ di }) => keys.push(`${vi}-${di}`));
    });
    const results = checkMedicareImport(filtered, activeMeds, member.allergies);
    return new Map(results.map((check, index) => [keys[index], check]));
  }, [step, medicareVisits, activeMeds, member]);

  const medicareHasCritical = [...medicareChecks.values()].some((check) =>
    check.alerts.some((alert) => alert.severity === 'critical'),
  );

  const patchMedicareVisit = (vi: number, patch: Partial<MedicareVisitRow>) =>
    setMedicareVisits((prev) =>
      prev.map((visit, i) => (i === vi ? { ...visit, ...patch } : visit)),
    );

  const patchMedicareDrug = (
    vi: number,
    di: number,
    patch: Partial<MedicareDrugRow>,
  ) =>
    setMedicareVisits((prev) =>
      prev.map((visit, i) =>
        i === vi
          ? {
              ...visit,
              drugs: visit.drugs.map((drug, j) =>
                j === di ? { ...drug, ...patch } : drug,
              ),
            }
          : visit,
      ),
    );

  /** 化验 HITL：把候选单据并入既有记录做确定性趋势预览。 */
  const labTrendAlerts = useMemo(() => {
    if (step !== 'hitl' || docType !== 'lab_report' || !member) return [];
    const items = labForm.items
      .map(parseLabItem)
      .filter((item) => item.rawName && item.value != null);
    if (items.length === 0 || !labForm.testDate) return [];
    const candidate: LabRecord = {
      id: '__capture_preview__',
      memberId,
      testDate: labForm.testDate,
      hospital: labForm.hospital || '未知医院',
      title: labForm.title || '化验报告',
      items,
    };
    const candidateIds = new Set(
      items
        .map((item) => resolveLabRef(item)?.canonicalId)
        .filter((id): id is string => Boolean(id)),
    );
    return buildTrendAlerts(
      [...memberLabs, candidate],
      member.gender,
      age,
    ).filter(
      (trend) =>
        trend.trendAlert !== 'stable' && candidateIds.has(trend.canonicalId),
    );
  }, [step, docType, labForm, memberLabs, member, memberId, age]);

  const saveDrug = async () => {
    if (!member) return;
    const brand = drugForm.brandName.trim();
    const generic = drugForm.genericName.trim();
    if (!brand && !generic) {
      setFormError('请填写药品商品名或通用名');
      return;
    }
    if (hasCritical) return;
    const entry =
      resolveDrugEntry(brand) ?? (generic ? resolveDrugEntry(generic) : undefined);
    const ingredients = splitIngredients(drugForm.activeIngredients);
    const record: MedicationRecord = {
      id: crypto.randomUUID(),
      memberId,
      brandName: brand || entry?.genericName || generic,
      genericName: generic || entry?.genericName || brand,
      activeIngredients: ingredients.length
        ? ingredients
        : (entry?.activeIngredients ?? []),
      allergyClass: entry?.allergyClass ?? undefined,
      dosage: drugForm.dosage.trim(),
      frequency: drugForm.frequency.trim(),
      scheduleType: drugForm.scheduleType,
      // P0-3：频次「每日 N 次」优先生成 N 个打卡时段，手选时段仅在频次不可解析时生效
      timeSlots: resolveTimeSlots(
        drugForm.frequency.trim(),
        drugForm.scheduleType,
        drugForm.timeSlots,
      ),
      startDate: drugForm.startDate || todayStr(),
      isActive: true,
      checkInLogs: [],
    };
    await db.medications.put(record);
    onSaved(memberId);
  };

  const saveLab = async () => {
    if (!member) return;
    const items = labForm.items
      .map(parseLabItem)
      .filter((item) => item.rawName.length > 0);
    if (!labForm.testDate || !labForm.hospital.trim() || items.length === 0) {
      setFormError('请填写检查日期、医院，并至少保留一个项目名称');
      return;
    }
    const record: LabRecord = {
      id: crypto.randomUUID(),
      memberId,
      testDate: labForm.testDate,
      hospital: labForm.hospital.trim(),
      title: labForm.title.trim() || '化验报告',
      items,
      imageBase64: maskedImage ?? undefined,
    };
    await db.labRecords.put(record);
    onSaved(memberId);
  };

  const saveVisit = async () => {
    if (!member) return;
    const chief = visitForm.chiefComplaint.trim();
    const diagnosis = visitForm.diagnosis.trim();
    const advice = visitForm.doctorAdvice.trim();
    if (
      !visitForm.visitDate ||
      !visitForm.hospital.trim() ||
      (!chief && !diagnosis && !advice)
    ) {
      setFormError(
        '请填写就诊日期与医院，并至少填写主诉、诊断或医嘱/药品中的一项',
      );
      return;
    }
    const blankPlaceholder = '未填写（仅记录购药/医嘱）';
    const record: VisitRecord = {
      id: crypto.randomUUID(),
      memberId,
      visitDate: visitForm.visitDate,
      hospital: visitForm.hospital.trim(),
      department: visitForm.department.trim(),
      chiefComplaint: chief || blankPlaceholder,
      presentIllness: visitForm.presentIllness.trim() || undefined,
      diagnosis: diagnosis || blankPlaceholder,
      doctorAdvice: advice || undefined,
      attachments: maskedImage ? [maskedImage] : [],
      linkedLabIds: [],
      linkedMedIds: [],
    };
    await db.visits.put(record);
    onSaved(memberId);
  };

  /** 一键确认：勾选的就诊写入 visits，勾选的药写入 medications（sourceType: medicare_import）。 */
  const saveMedicare = async () => {
    if (!member) return;
    const checkedVisits = medicareVisits.filter((visit) => visit.checked);
    if (checkedVisits.length === 0) {
      setFormError('请至少勾选一条就诊 / 购药记录');
      return;
    }
    for (const visit of checkedVisits) {
      if (!visit.date || !visit.hospital.trim()) {
        setFormError('请为勾选的记录补全就诊日期与机构名');
        return;
      }
      if (!visit.drugs.some((drug) => drug.checked && drug.name.trim())) {
        setFormError('请为勾选的记录至少保留一个药品名');
        return;
      }
    }
    if (medicareHasCritical) return;
    let first = true;
    for (const visit of checkedVisits) {
      const drugs = visit.drugs.filter((drug) => drug.checked && drug.name.trim());
      const linkedMedIds: string[] = [];
      for (const drug of drugs) {
        const name = drug.name.trim();
        const entry = resolveDrugEntry(name);
        const medId = crypto.randomUUID();
        const record: MedicationRecord = {
          id: medId,
          memberId,
          brandName: name,
          genericName: entry?.genericName ?? name,
          activeIngredients: entry?.activeIngredients ?? [],
          allergyClass: entry?.allergyClass ?? undefined,
          dosage: drug.spec.trim(),
          frequency: '',
          scheduleType: 'regular',
          timeSlots: drug.importActive ? ['morning'] : [],
          startDate: visit.date,
          course: drug.quantity.trim() ? `购药数量 ${drug.quantity.trim()}` : undefined,
          sourceType: 'medicare_import',
          isActive: drug.importActive,
          checkInLogs: [],
        };
        await db.medications.put(record);
        linkedMedIds.push(medId);
      }
      const visitRecord: VisitRecord = {
        id: crypto.randomUUID(),
        memberId,
        visitDate: visit.date,
        hospital: visit.hospital.trim(),
        department: visit.department.trim(),
        chiefComplaint: `医保购药：${drugs.map((drug) => drug.name.trim()).join('、')}`,
        diagnosis: '',
        doctorAdvice: visit.visitType.trim()
          ? `就诊类型：${visit.visitType.trim()}`
          : undefined,
        attachments: first && maskedImage ? [maskedImage] : [],
        linkedLabIds: [],
        linkedMedIds,
      };
      await db.visits.put(visitRecord);
      first = false;
    }
    onSaved(memberId);
  };

  const handleSave = async () => {
    setSaving(true);
    setFormError(null);
    try {
      if (step === 'medicare_hitl') await saveMedicare();
      else if (docType === 'drug_box') await saveDrug();
      else if (docType === 'lab_report') await saveLab();
      else await saveVisit();
    } catch {
      setFormError('保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="mx-auto min-h-dvh w-full max-w-[430px] px-4 pb-32 pt-2">
      <header className="flex h-11 items-center gap-1">
        <button
          type="button"
          onClick={onBack}
          aria-label="返回档案架"
          className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-600 active:bg-slate-100"
        >
          <ChevronLeft size={22} />
        </button>
        <h1 className="truncate text-lg font-bold text-slate-900">拍一张</h1>
      </header>

      {step === 'start' && (
        <div className="mt-2 space-y-4">
          <section className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200/70">
            <p className="text-sm font-bold text-slate-800">存入哪个档案袋</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {members.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={memberId === m.id}
                  onClick={() => setMemberId(m.id)}
                  className={`flex min-h-11 items-center rounded-xl px-3 text-sm font-medium ring-1 ${
                    memberId === m.id
                      ? 'bg-teal-600 text-white ring-teal-600'
                      : 'bg-white text-slate-700 ring-slate-200 active:bg-slate-50'
                  }`}
                >
                  {m.name}
                  <span
                    className={`ml-1 text-xs ${memberId === m.id ? 'text-teal-100' : 'text-slate-400'}`}
                  >
                    {m.relation}
                  </span>
                </button>
              ))}
            </div>

            <div className="mt-3 flex gap-1 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                aria-pressed={!medicareMode}
                onClick={() => {
                  setMedicareMode(false);
                  setError(null);
                }}
                className={`flex h-10 flex-1 items-center justify-center rounded-lg text-xs font-medium ${
                  !medicareMode
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                药盒 / 化验单 / 体检 PDF
              </button>
              <button
                type="button"
                aria-pressed={medicareMode}
                onClick={() => {
                  setMedicareMode(true);
                  setError(null);
                }}
                className={`flex h-10 flex-1 items-center justify-center rounded-lg text-xs font-medium ${
                  medicareMode
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                医保用药截图
              </button>
            </div>
            {medicareMode && (
              <p className="mt-2 text-xs leading-5 text-teal-700">
                上传国家医保局「连续用药管理」页面截图，自动批量提取购药时间轴并核对用药安全
              </p>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept={medicareMode ? 'image/*' : 'image/*,application/pdf'}
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void handleFile(file);
                event.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-3 flex min-h-[88px] w-full flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-teal-300 bg-teal-50/60 text-teal-700 active:bg-teal-100"
            >
              <Camera size={26} />
              <span className="text-sm font-bold">
                {medicareMode
                  ? '上传医保「连续用药管理」截图'
                  : initialDocType === 'drug_box'
                    ? '拍照 / 上传药盒照片'
                    : '拍照 / 上传化验单或体检 PDF'}
              </span>
              <span className="text-xs text-teal-600/80">
                {medicareMode
                  ? '批量提取购药时间轴 · 人工核对后存入'
                  : initialDocType === 'drug_box'
                    ? '药盒正面（商品名 + 规格）· 识别后自动核对用药安全'
                    : '药盒 · 化验单 · 病历 · 体检 PDF，自动识别'}
              </span>
            </button>
            <button
              type="button"
              onClick={() =>
                medicareMode ? enterMedicareManual() : enterManual(initialDocType)
              }
              className="mt-2 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl text-sm text-slate-600 active:bg-slate-100"
            >
              <PenLine size={16} />
              {medicareMode ? '跳过截图，手动快速录入' : '跳过拍照，手动录入'}
            </button>
          </section>

          {error && (
            <div role="alert" className="rounded-2xl bg-red-50 p-3 text-sm text-red-700 ring-1 ring-red-100">
              {error}
            </div>
          )}

          <p className="px-1 text-[11px] leading-4 text-slate-400">
            上传前可涂抹姓名 / 证件号 / 就诊号；PDF 在本机解析并自动正则脱敏，原件不上传。
            图片与脱敏文本仅用于识别，服务器不留存。
            仅作健康信息整理与科普，不构成临床诊断或处方建议。
          </p>
        </div>
      )}

      {step === 'redact' && rawImage && (
        <div className="mt-2 space-y-3">
          {error && (
            <div role="alert" className="rounded-2xl bg-red-50 p-3 ring-1 ring-red-100">
              <p className="flex items-start gap-1.5 text-sm font-medium text-red-700">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                {error}
              </p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => void runExtract()}
                  className="flex h-11 flex-1 items-center justify-center rounded-xl bg-red-600 text-sm font-semibold text-white active:bg-red-700"
                >
                  重试
                </button>
                <button
                  type="button"
                  onClick={() =>
                    medicareMode ? enterMedicareManual() : enterManual()
                  }
                  className="flex h-11 flex-1 items-center justify-center rounded-xl bg-white text-sm font-semibold text-slate-700 ring-1 ring-slate-200 active:bg-slate-50"
                >
                  {medicareMode ? '手动快速录入' : '转为手动录入'}
                </button>
              </div>
            </div>
          )}
          <PiiRedactCanvas
            ref={redactRef}
            imageSrc={rawImage}
            onMaskedChange={setHasMask}
          />
          <button
            type="button"
            onClick={() => void runExtract()}
            className="flex h-12 w-full items-center justify-center rounded-2xl bg-teal-600 px-2 text-center text-[14px] font-bold leading-tight text-white shadow-sm active:bg-teal-700"
          >
            {medicareMode
              ? hasMask
                ? '开始批量提取（已涂抹隐私遮罩）'
                : '开始批量提取（未涂抹遮罩，上传前请确认不含隐私）'
              : hasMask
                ? '开始识别（已涂抹隐私遮罩）'
                : '开始识别（未涂抹遮罩，上传前请确认不含隐私）'}
          </button>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setStep('start');
            }}
            className="flex h-11 w-full items-center justify-center rounded-xl text-sm text-slate-600 active:bg-slate-100"
          >
            重选图片
          </button>
        </div>
      )}

      {step === 'pdf_preview' && pdfResult && (
        <div className="mt-2 space-y-3">
          {error && (
            <div role="alert" className="rounded-2xl bg-red-50 p-3 ring-1 ring-red-100">
              <p className="flex items-start gap-1.5 text-sm font-medium text-red-700">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                {error}
              </p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => void runPdfExtract()}
                  className="flex h-11 flex-1 items-center justify-center rounded-xl bg-red-600 text-sm font-semibold text-white active:bg-red-700"
                >
                  重试
                </button>
                <button
                  type="button"
                  onClick={() => enterManual('lab_report')}
                  className="flex h-11 flex-1 items-center justify-center rounded-xl bg-white text-sm font-semibold text-slate-700 ring-1 ring-slate-200 active:bg-slate-50"
                >
                  转为手动录入
                </button>
              </div>
            </div>
          )}
          <section className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200/70">
            <p className="text-sm font-bold text-slate-800">
              脱敏预览确认 · <span className="break-all">{pdfResult.fileName}</span>
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[11px] text-teal-700 ring-1 ring-teal-200">
                {pdfResult.isScanned
                  ? `扫描件 · 已本地渲染前 ${pdfResult.pageImagesBase64.length} 页`
                  : '文本 PDF · 已本地提取文字'}
              </span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500">
                共 {pdfResult.pageCount} 页 · 原件不上传
              </span>
            </div>
            {pdfResult.isScanned ? (
              <div className="mt-2 space-y-2">
                <p className="text-xs leading-5 text-amber-700">
                  扫描件无法本地提取文字，将上传下方渲染页图。请确认图片中姓名 /
                  证件号等隐私已遮挡，否则请重选文件或手动录入。
                </p>
                <div className="flex gap-2 overflow-x-auto">
                  {pdfResult.pageImagesBase64.map((img, index) => (
                    <img
                      key={index}
                      src={img}
                      alt={`PDF 第 ${index + 1} 页渲染图`}
                      className="h-40 shrink-0 rounded-lg ring-1 ring-slate-200"
                    />
                  ))}
                </div>
              </div>
            ) : (
              <div className="mt-2 space-y-2">
                <p className="text-xs leading-5 text-slate-500">
                  已自动脱敏：身份证号 / 手机号 / 姓名 / 住院号 / 体检号。
                  请确认下方即将上传的文本不含隐私。
                </p>
                <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-slate-50 p-2 text-xs leading-5 text-slate-700 ring-1 ring-slate-200/60">
                  {pdfResult.redactedText}
                </pre>
              </div>
            )}
          </section>
          <button
            type="button"
            onClick={() => void runPdfExtract()}
            className="flex h-12 w-full items-center justify-center rounded-2xl bg-teal-600 text-[15px] font-bold text-white shadow-sm active:bg-teal-700"
          >
            确认脱敏无误，批量提取化验项目
          </button>
          <button
            type="button"
            onClick={() => {
              setPdfResult(null);
              setError(null);
              setStep('start');
            }}
            className="flex h-11 w-full items-center justify-center rounded-xl text-sm text-slate-600 active:bg-slate-100"
          >
            重选文件
          </button>
        </div>
      )}

      {step === 'extracting' && (
        <div className="mt-16 flex flex-col items-center gap-3 text-center">
          <Loader2 size={36} className="animate-spin text-teal-500" />
          <p className="text-sm font-semibold text-slate-700">{extractingLabel}</p>
          <p className="text-xs text-slate-400">
            隐私信息已遮罩 · 识别结果需人工核对后才会保存
          </p>
        </div>
      )}

      {step === 'hitl' && member && (
        <div
          className="mt-2 space-y-3"
          data-testid="hitl-form"
          style={{ paddingBottom: 'calc(10rem + env(safe-area-inset-bottom, 0px))' }}
        >
          <section className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200/70">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-bold text-slate-800">
                人工核对 · {DOC_TYPE_LABEL[docType]}
              </p>
              {confidence != null && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500">
                  识别置信度 {Math.round(confidence * 100)}%
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              存入：{member.name}（{member.relation}）
              {lowConf.length > 0 && (
                <span className="ml-1 text-amber-600">
                  · 黄色字段置信度低或为空，请人工核对补全
                </span>
              )}
            </p>
            {manual && (
              <div className="mt-2 flex gap-1 rounded-xl bg-slate-100 p-1">
                {(Object.keys(DOC_TYPE_LABEL) as CaptureDocType[]).map((type) => (
                  <button
                    key={type}
                    type="button"
                    aria-pressed={docType === type}
                    onClick={() => enterManual(type)}
                    className={`flex h-10 flex-1 items-center justify-center rounded-lg text-xs font-medium ${
                      docType === type
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    {DOC_TYPE_LABEL[type]}
                  </button>
                ))}
              </div>
            )}
          </section>

          {docType === 'drug_box' && drugRuleUnmatched && (
            <div
              role="alert"
              data-drug-unmatched
              className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-amber-800"
            >
              <p className="flex items-center gap-1.5 text-sm font-bold">
                <AlertTriangle size={16} className="shrink-0" />
                {DRUG_RULE_UNMATCHED_TEXT}
              </p>
              <p className="mt-1 text-[12px] leading-5">
                请补全通用名或活性成分后重新核对，或直接咨询医生/药师；未匹配不代表已通过安全检查。
              </p>
            </div>
          )}

          {docType === 'drug_box' && drugAlerts.length > 0 && (
            <div className="space-y-2">
              {drugAlerts.map((alert, index) => (
                <SafetyBanner key={`${alert.type}-${index}`} alert={alert} />
              ))}
            </div>
          )}

          {docType === 'lab_report' &&
            labTrendAlerts.map((trend) => (
              <div
                key={trend.canonicalId}
                role="alert"
                className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-amber-800"
              >
                <p className="flex items-center gap-1.5 text-sm font-bold">
                  <AlertTriangle size={16} className="shrink-0" />
                  {trend.trendAlert === 'rising_toward_limit'
                    ? '上升趋势提醒'
                    : '下降趋势提醒'}
                </p>
                <p className="mt-1 text-[13px] leading-5">{trend.summary}</p>
              </div>
            ))}

          {docType === 'drug_box' && (
            <section className="space-y-3 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200/70">
              <Field label="商品名" low={isLow('brandName')}>
                <input
                  className={inputCls(isLow('brandName'))}
                  value={drugForm.brandName}
                  onChange={(e) =>
                    setDrugForm((prev) => ({ ...prev, brandName: e.target.value }))
                  }
                  placeholder="如 络活喜"
                />
              </Field>
              <Field label="通用名" low={isLow('genericName')}>
                <input
                  className={inputCls(isLow('genericName'))}
                  value={drugForm.genericName}
                  onChange={(e) =>
                    setDrugForm((prev) => ({ ...prev, genericName: e.target.value }))
                  }
                  placeholder="如 苯磺酸氨氯地平片"
                />
              </Field>
              <Field label="活性成分（顿号分隔）" low={isLow('activeIngredients')}>
                <input
                  className={inputCls(isLow('activeIngredients'))}
                  value={drugForm.activeIngredients}
                  onChange={(e) =>
                    setDrugForm((prev) => ({
                      ...prev,
                      activeIngredients: e.target.value,
                    }))
                  }
                  placeholder="如 氨氯地平"
                />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="剂量" low={isLow('dosage')}>
                  <input
                    className={inputCls(isLow('dosage'))}
                    value={drugForm.dosage}
                    onChange={(e) =>
                      setDrugForm((prev) => ({ ...prev, dosage: e.target.value }))
                    }
                    placeholder="5mg 每次1片"
                  />
                </Field>
                <Field label="频次" low={isLow('frequency')}>
                  <input
                    className={inputCls(isLow('frequency'))}
                    data-drug-frequency
                    value={drugForm.frequency}
                    onChange={(e) =>
                      setDrugForm((prev) => {
                        const frequency = e.target.value;
                        const doses = parseDailyDoses(frequency);
                        return {
                          ...prev,
                          frequency,
                          // P0-3：输入「每日 N 次」即时同步时段预览
                          timeSlots:
                            prev.scheduleType === 'regular' && doses != null
                              ? slotsForDailyDoses(doses)
                              : prev.timeSlots,
                        };
                      })
                    }
                    placeholder="每日1次 早餐后"
                  />
                </Field>
              </div>
              <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  aria-pressed={drugForm.scheduleType === 'regular'}
                  onClick={() =>
                    setDrugForm((prev) => ({ ...prev, scheduleType: 'regular' }))
                  }
                  className={`flex h-10 flex-1 items-center justify-center rounded-lg text-xs font-medium ${
                    drugForm.scheduleType === 'regular'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  每日定时服用
                </button>
                <button
                  type="button"
                  aria-pressed={drugForm.scheduleType === 'prn'}
                  onClick={() =>
                    setDrugForm((prev) => ({ ...prev, scheduleType: 'prn' }))
                  }
                  className={`flex h-10 flex-1 items-center justify-center rounded-lg text-xs font-medium ${
                    drugForm.scheduleType === 'prn'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  必要时服用（PRN）
                </button>
              </div>
              {drugForm.scheduleType === 'regular' && (
                <div className="flex gap-2">
                  {(Object.keys(SLOT_LABEL) as Slot[]).map((slot) => (
                    <button
                      key={slot}
                      type="button"
                      data-slot={slot}
                      aria-pressed={drugForm.timeSlots.includes(slot)}
                      onClick={() =>
                        setDrugForm((prev) => ({
                          ...prev,
                          timeSlots: prev.timeSlots.includes(slot)
                            ? prev.timeSlots.filter((s) => s !== slot)
                            : [...prev.timeSlots, slot],
                        }))
                      }
                      className={`flex h-11 flex-1 items-center justify-center rounded-xl text-sm font-medium ring-1 ${
                        drugForm.timeSlots.includes(slot)
                          ? 'bg-teal-600 text-white ring-teal-600'
                          : 'bg-white text-slate-600 ring-slate-200'
                      }`}
                    >
                      {SLOT_LABEL[slot]}
                    </button>
                  ))}
                </div>
              )}
              <Field label="开始日期">
                <input
                  type="date"
                  className={inputCls(false)}
                  value={drugForm.startDate}
                  onChange={(e) =>
                    setDrugForm((prev) => ({ ...prev, startDate: e.target.value }))
                  }
                />
              </Field>
            </section>
          )}

          {docType === 'lab_report' && (
            <section className="space-y-3 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200/70">
              <div className="grid grid-cols-2 gap-2">
                <Field label="检查日期" low={isLow('testDate')}>
                  <input
                    type="date"
                    className={inputCls(isLow('testDate'))}
                    value={labForm.testDate}
                    onChange={(e) =>
                      setLabForm((prev) => ({ ...prev, testDate: e.target.value }))
                    }
                  />
                </Field>
                <Field label="医院" low={isLow('hospital')}>
                  <input
                    className={inputCls(isLow('hospital'))}
                    value={labForm.hospital}
                    onChange={(e) =>
                      setLabForm((prev) => ({ ...prev, hospital: e.target.value }))
                    }
                    placeholder="市第一人民医院"
                  />
                </Field>
              </div>
              <Field label="报告标题" low={isLow('title')}>
                <input
                  className={inputCls(isLow('title'))}
                  value={labForm.title}
                  onChange={(e) =>
                    setLabForm((prev) => ({ ...prev, title: e.target.value }))
                  }
                  placeholder="生化检查"
                />
              </Field>
              <div className="space-y-2">
                {labForm.items.map((item, index) => (
                  <div
                    key={index}
                    className="rounded-xl bg-slate-50 p-2 ring-1 ring-slate-200/60"
                  >
                    <div className="flex items-center gap-2">
                      <input
                        aria-label={`项目 ${index + 1} 名称`}
                        className={inputCls(isLow(`items[${index}].rawName`))}
                        value={item.rawName}
                        onChange={(e) =>
                          setLabForm((prev) => ({
                            ...prev,
                            items: prev.items.map((it, i) =>
                              i === index ? { ...it, rawName: e.target.value } : it,
                            ),
                          }))
                        }
                        placeholder="项目名（如 空腹血糖 / GLU）"
                      />
                      <button
                        type="button"
                        aria-label={`删除项目 ${index + 1}`}
                        onClick={() =>
                          setLabForm((prev) => ({
                            ...prev,
                            items: prev.items.filter((_, i) => i !== index),
                          }))
                        }
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-400 active:bg-slate-200"
                      >
                        <Trash2 size={17} />
                      </button>
                    </div>
                    <div className="mt-1 grid grid-cols-4 gap-1.5">
                      <input
                        aria-label={`项目 ${index + 1} 数值`}
                        inputMode="decimal"
                        className={inputCls(isLow(`items[${index}].value`))}
                        value={item.value}
                        onChange={(e) =>
                          setLabForm((prev) => ({
                            ...prev,
                            items: prev.items.map((it, i) =>
                              i === index ? { ...it, value: e.target.value } : it,
                            ),
                          }))
                        }
                        placeholder="数值"
                      />
                      <input
                        aria-label={`项目 ${index + 1} 单位`}
                        className={inputCls(isLow(`items[${index}].unit`))}
                        value={item.unit}
                        onChange={(e) =>
                          setLabForm((prev) => ({
                            ...prev,
                            items: prev.items.map((it, i) =>
                              i === index ? { ...it, unit: e.target.value } : it,
                            ),
                          }))
                        }
                        placeholder="单位"
                      />
                      <input
                        aria-label={`项目 ${index + 1} 参考下限`}
                        inputMode="decimal"
                        className={inputCls(false)}
                        value={item.refLow}
                        onChange={(e) =>
                          setLabForm((prev) => ({
                            ...prev,
                            items: prev.items.map((it, i) =>
                              i === index ? { ...it, refLow: e.target.value } : it,
                            ),
                          }))
                        }
                        placeholder="下限"
                      />
                      <input
                        aria-label={`项目 ${index + 1} 参考上限`}
                        inputMode="decimal"
                        className={inputCls(false)}
                        value={item.refHigh}
                        onChange={(e) =>
                          setLabForm((prev) => ({
                            ...prev,
                            items: prev.items.map((it, i) =>
                              i === index ? { ...it, refHigh: e.target.value } : it,
                            ),
                          }))
                        }
                        placeholder="上限"
                      />
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setLabForm((prev) => ({
                      ...prev,
                      items: [
                        ...prev.items,
                        { rawName: '', value: '', unit: '', refLow: '', refHigh: '' },
                      ],
                    }))
                  }
                  className="flex h-11 w-full items-center justify-center gap-1 rounded-xl border border-dashed border-teal-300 text-sm font-medium text-teal-600 active:bg-teal-50"
                >
                  <Plus size={16} />
                  添加项目
                </button>
              </div>
            </section>
          )}

          {docType === 'visit_note' && (
            <section className="space-y-3 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200/70">
              {showMedicareHint && (
                <div
                  data-medicare-hint
                  className="rounded-xl bg-sky-50 p-2.5 text-[12px] leading-5 text-sky-800 ring-1 ring-sky-200"
                >
                  检测到这像医保购药记录，主诉和诊断可留空直接保存，或切换顶部「医保用药截图」批量导入
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <Field label="就诊日期" low={isLow('visitDate')}>
                  <input
                    type="date"
                    className={inputCls(isLow('visitDate'))}
                    value={visitForm.visitDate}
                    onChange={(e) =>
                      setVisitForm((prev) => ({ ...prev, visitDate: e.target.value }))
                    }
                  />
                </Field>
                <Field label="医院" low={isLow('hospital')}>
                  <input
                    className={inputCls(isLow('hospital'))}
                    value={visitForm.hospital}
                    onChange={(e) =>
                      setVisitForm((prev) => ({ ...prev, hospital: e.target.value }))
                    }
                  />
                </Field>
              </div>
              <Field label="科室" low={isLow('department')}>
                <input
                  className={inputCls(isLow('department'))}
                  value={visitForm.department}
                  onChange={(e) =>
                    setVisitForm((prev) => ({ ...prev, department: e.target.value }))
                  }
                />
              </Field>
              <Field label="主诉（选填）" low={isLow('chiefComplaint')}>
                <textarea
                  rows={2}
                  className={textareaCls(isLow('chiefComplaint'))}
                  value={visitForm.chiefComplaint}
                  placeholder="选填 · 想不起来可留空"
                  onChange={(e) =>
                    setVisitForm((prev) => ({
                      ...prev,
                      chiefComplaint: e.target.value,
                    }))
                  }
                />
                <ReasonChips
                  onPick={(value) =>
                    setVisitForm((prev) => ({ ...prev, chiefComplaint: value }))
                  }
                />
              </Field>
              <Field label="现病史（选填）" low={isLow('presentIllness')}>
                <textarea
                  rows={2}
                  className={textareaCls(isLow('presentIllness'))}
                  value={visitForm.presentIllness}
                  placeholder="选填 · 想不起来可留空"
                  onChange={(e) =>
                    setVisitForm((prev) => ({
                      ...prev,
                      presentIllness: e.target.value,
                    }))
                  }
                />
              </Field>
              <Field label="诊断（选填）" low={isLow('diagnosis')}>
                <textarea
                  rows={2}
                  className={textareaCls(isLow('diagnosis'))}
                  value={visitForm.diagnosis}
                  placeholder="选填 · 想不起来可留空"
                  onChange={(e) =>
                    setVisitForm((prev) => ({ ...prev, diagnosis: e.target.value }))
                  }
                />
                <ReasonChips
                  chips={DIAGNOSIS_CHIPS}
                  onPick={(value) =>
                    setVisitForm((prev) => ({ ...prev, diagnosis: value }))
                  }
                />
              </Field>
              <Field label="医嘱" low={isLow('doctorAdvice')}>
                <textarea
                  rows={2}
                  className={textareaCls(isLow('doctorAdvice'))}
                  value={visitForm.doctorAdvice}
                  onChange={(e) =>
                    setVisitForm((prev) => ({
                      ...prev,
                      doctorAdvice: e.target.value,
                    }))
                  }
                />
              </Field>
            </section>
          )}

          {formError && (
            <div role="alert" className="rounded-2xl bg-red-50 p-3 text-sm text-red-700 ring-1 ring-red-100">
              {formError}
            </div>
          )}

          <button
            type="button"
            disabled={saving || (docType === 'drug_box' && hasCritical)}
            onClick={() => void handleSave()}
            className={`flex h-12 w-full items-center justify-center rounded-2xl text-[15px] font-bold text-white shadow-sm ${
              docType === 'drug_box' && hasCritical
                ? 'cursor-not-allowed bg-slate-300'
                : 'bg-teal-600 active:bg-teal-700'
            }`}
          >
            {saving ? (
              <Loader2 size={18} className="animate-spin" />
            ) : docType === 'drug_box' && hasCritical
              ? '已拦截 · 请先咨询医生或药师'
              : `核对无误，存入档案袋（${member?.name ?? '当前成员'}）`}
          </button>
          <button
            type="button"
            onClick={() => {
              setStep('start');
              setError(null);
              setFormError(null);
            }}
            className="flex h-11 w-full items-center justify-center rounded-xl text-sm text-slate-600 active:bg-slate-100"
          >
            返回重拍
          </button>
          <p className="px-1 text-center text-[11px] text-slate-400">
            仅作健康信息整理与科普，不构成临床诊断或处方建议。
          </p>
        </div>
      )}

      {step === 'medicare_hitl' && member && (
        <div
          className="mt-2 space-y-3"
          data-testid="medicare-hitl-form"
          style={{ paddingBottom: 'calc(10rem + env(safe-area-inset-bottom, 0px))' }}
        >
          <section className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200/70">
            <p className="text-sm font-bold text-slate-800">
              人工核对 · 医保购药批量导入
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[11px] text-teal-700 ring-1 ring-teal-200">
                国家医保局·连续用药管理
              </span>
              {medicareYear && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500">
                  {medicareYear} 年
                </span>
              )}
            </div>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              存入：{member.name}（{member.relation}）·
              勾选并核对每条记录；「导入为当前在服」的药会实时进行用药安全检查
              {lowConf.length > 0 && (
                <span className="ml-1 text-amber-600">
                  · 黄色字段置信度低或为空，请人工核对补全
                </span>
              )}
            </p>
          </section>

          {medicareVisits.map((visit, vi) => (
            <section
              key={vi}
              className={`rounded-2xl bg-white p-3 shadow-sm ring-1 ${
                visit.checked ? 'ring-slate-200/70' : 'opacity-60 ring-slate-200/40'
              }`}
            >
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  aria-label={`勾选第 ${vi + 1} 条就诊记录`}
                  checked={visit.checked}
                  onChange={(e) =>
                    patchMedicareVisit(vi, { checked: e.target.checked })
                  }
                  className="h-5 w-5 shrink-0 accent-teal-600"
                />
                <p className="text-sm font-bold text-slate-800">
                  第 {vi + 1} 次就诊 / 购药
                </p>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Field label="日期" low={isLow(`visits[${vi}].date`)}>
                  <input
                    type="date"
                    className={inputCls(isLow(`visits[${vi}].date`))}
                    value={visit.date}
                    onChange={(e) =>
                      patchMedicareVisit(vi, { date: e.target.value })
                    }
                  />
                </Field>
                <Field label="机构" low={isLow(`visits[${vi}].hospital`)}>
                  <input
                    className={inputCls(isLow(`visits[${vi}].hospital`))}
                    value={visit.hospital}
                    onChange={(e) =>
                      patchMedicareVisit(vi, { hospital: e.target.value })
                    }
                    placeholder="医院 / 定点药店"
                  />
                </Field>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Field label="科室">
                  <input
                    className={inputCls(false)}
                    value={visit.department}
                    onChange={(e) =>
                      patchMedicareVisit(vi, { department: e.target.value })
                    }
                  />
                </Field>
                <Field label="就诊类型">
                  <input
                    className={inputCls(false)}
                    value={visit.visitType}
                    onChange={(e) =>
                      patchMedicareVisit(vi, { visitType: e.target.value })
                    }
                    placeholder="门诊慢特病 / 定点药店"
                  />
                </Field>
              </div>
              <div className="mt-2 space-y-2">
                {visit.drugs.map((drug, di) => {
                  const check = medicareChecks.get(`${vi}-${di}`);
                  return (
                    <div
                      key={di}
                      className="rounded-xl bg-slate-50 p-2 ring-1 ring-slate-200/60"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          aria-label={`勾选药品 ${drug.name || di + 1}`}
                          checked={drug.checked}
                          onChange={(e) =>
                            patchMedicareDrug(vi, di, { checked: e.target.checked })
                          }
                          className="h-5 w-5 shrink-0 accent-teal-600"
                        />
                        <input
                          aria-label={`药品 ${di + 1} 名称`}
                          className={inputCls(
                            isLow(`visits[${vi}].drugs[${di}].name`),
                          )}
                          value={drug.name}
                          onChange={(e) =>
                            patchMedicareDrug(vi, di, { name: e.target.value })
                          }
                          placeholder="药品名（如 络活喜）"
                        />
                        <button
                          type="button"
                          aria-label={`删除药品 ${drug.name || di + 1}`}
                          onClick={() =>
                            patchMedicareVisit(vi, {
                              drugs: visit.drugs.filter((_, j) => j !== di),
                            })
                          }
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-400 active:bg-slate-200"
                        >
                          <Trash2 size={17} />
                        </button>
                      </div>
                      {drug.name.trim() && (
                        <div className="mt-1.5">
                          {resolveDrugEntry(drug.name.trim()) ? (
                            <span
                              data-rule-badge="matched"
                              className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-emerald-200"
                            >
                              已匹配规则库 · 自动核对冲突
                            </span>
                          ) : (
                            <span
                              data-rule-badge="archival"
                              className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500 ring-1 ring-slate-200"
                            >
                              中药/库外药品 · 仅归档记录
                            </span>
                          )}
                        </div>
                      )}
                      <div className="mt-1 grid grid-cols-3 gap-1.5">
                        <input
                          aria-label={`药品 ${di + 1} 规格`}
                          className={inputCls(false)}
                          value={drug.spec}
                          onChange={(e) =>
                            patchMedicareDrug(vi, di, { spec: e.target.value })
                          }
                          placeholder="规格 5mg*7片"
                        />
                        <input
                          aria-label={`药品 ${di + 1} 数量`}
                          className={inputCls(false)}
                          value={drug.quantity}
                          onChange={(e) =>
                            patchMedicareDrug(vi, di, { quantity: e.target.value })
                          }
                          placeholder="数量 2盒"
                        />
                        <input
                          aria-label={`药品 ${di + 1} 单价`}
                          inputMode="decimal"
                          className={inputCls(false)}
                          value={drug.unitPrice}
                          onChange={(e) =>
                            patchMedicareDrug(vi, di, { unitPrice: e.target.value })
                          }
                          placeholder="单价（元）"
                        />
                      </div>
                      <div className="mt-1.5 flex gap-1 rounded-xl bg-slate-100 p-1">
                        <button
                          type="button"
                          aria-pressed={drug.importActive}
                          onClick={() =>
                            patchMedicareDrug(vi, di, { importActive: true })
                          }
                          className={`flex h-10 flex-1 items-center justify-center rounded-lg text-xs font-medium ${
                            drug.importActive
                              ? 'bg-teal-600 text-white shadow-sm'
                              : 'text-slate-500'
                          }`}
                        >
                          导入为当前在服
                        </button>
                        <button
                          type="button"
                          aria-pressed={!drug.importActive}
                          onClick={() =>
                            patchMedicareDrug(vi, di, { importActive: false })
                          }
                          className={`flex h-10 flex-1 items-center justify-center rounded-lg text-xs font-medium ${
                            !drug.importActive
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-500'
                          }`}
                        >
                          仅记为历史购药
                        </button>
                      </div>
                      {check?.alerts.map((alert, ai) => (
                        <div key={`${alert.type}-${ai}`} className="mt-1.5">
                          <SafetyBanner alert={alert} />
                        </div>
                      ))}
                      {check && check.dietaryWarnings.length > 0 && (
                        <div className="mt-1.5 rounded-xl border border-amber-200 bg-amber-50 p-2 text-[12px] leading-5 text-amber-800">
                          <p className="font-bold">饮食与行为禁忌</p>
                          <ul className="mt-0.5 list-disc pl-4">
                            {check.dietaryWarnings.map((warning) => (
                              <li key={warning}>{warning}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  );
                })}
                <button
                  type="button"
                  onClick={() =>
                    patchMedicareVisit(vi, {
                      drugs: [...visit.drugs, emptyMedicareDrugRow()],
                    })
                  }
                  className="flex h-11 w-full items-center justify-center gap-1 rounded-xl border border-dashed border-teal-300 text-sm font-medium text-teal-600 active:bg-teal-50"
                >
                  <Plus size={16} />
                  添加药品
                </button>
              </div>
            </section>
          ))}
          <button
            type="button"
            onClick={() =>
              setMedicareVisits((prev) => [...prev, emptyMedicareVisitRow()])
            }
            className="flex h-11 w-full items-center justify-center gap-1 rounded-xl border border-dashed border-teal-300 text-sm font-medium text-teal-600 active:bg-teal-50"
          >
            <Plus size={16} />
            添加就诊记录
          </button>

          {formError && (
            <div role="alert" className="rounded-2xl bg-red-50 p-3 text-sm text-red-700 ring-1 ring-red-100">
              {formError}
            </div>
          )}

          <button
            type="button"
            disabled={saving || medicareHasCritical}
            onClick={() => void handleSave()}
            className={`flex h-12 w-full items-center justify-center rounded-2xl text-[15px] font-bold text-white shadow-sm ${
              medicareHasCritical
                ? 'cursor-not-allowed bg-slate-300'
                : 'bg-teal-600 active:bg-teal-700'
            }`}
          >
            {saving ? (
              <Loader2 size={18} className="animate-spin" />
            ) : medicareHasCritical
              ? '已拦截 · 请先咨询医生或药师'
              : `核对无误，批量存入档案袋（${member?.name ?? '当前成员'}）`}
          </button>
          <button
            type="button"
            onClick={() => {
              setStep('start');
              setError(null);
              setFormError(null);
            }}
            className="flex h-11 w-full items-center justify-center rounded-xl text-sm text-slate-600 active:bg-slate-100"
          >
            返回重拍
          </button>
          <p className="px-1 text-center text-[11px] text-slate-400">
            仅作健康信息整理与科普，不构成临床诊断或处方建议。
          </p>
        </div>
      )}
    </main>
  );
}