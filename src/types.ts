export type Gender = 'male' | 'female';
export type LabStatus = 'normal' | 'high' | 'low' | 'red_flag' | 'unknown';
export type AlertSeverity = 'critical' | 'warning';

export interface MemberPouch {
  id: string;
  name: string;
  relation: string;
  gender: Gender;
  birthYear: number;
  bloodType?: string;
  themeColor: 'amber' | 'mint' | 'sky' | 'yellow' | 'slate';
  allergies: string[];
  chronicConditions: string[];
  emergencyContact?: { name: string; phone: string };
  isDemo?: boolean;
  surgeries?: string[];
  transfusions?: string[];
}

export interface VisitRecord {
  id: string;
  memberId: string;
  visitDate: string;
  hospital: string;
  department: string;
  chiefComplaint: string;
  presentIllness?: string;
  diagnosis: string;
  doctorAdvice?: string;
  attachments: string[];
  linkedLabIds: string[];
  linkedMedIds: string[];
}

export interface LabItemInput {
  rawName: string;
  canonicalId?: string;
  value: number | null;
  unit: string;
  refLow?: number;
  refHigh?: number;
}

export interface LabRecord {
  id: string;
  memberId: string;
  testDate: string;
  hospital: string;
  title: string;
  items: LabItemInput[];
  imageBase64?: string;
  isDemo?: boolean;
}

export interface MedicationRecord {
  id: string;
  memberId: string;
  brandName: string;
  genericName: string;
  activeIngredients: string[];
  allergyClass?: string;
  dosage: string;
  frequency: string;
  scheduleType: 'regular' | 'prn';
  timeSlots: ('morning' | 'noon' | 'evening' | 'bedtime')[];
  startDate: string;
  /** V4：疗程描述，如「长期维持」「14天疗程」「按需退热」 */
  course?: string;
  /** V4：疗效及停药/不良反应反馈（患者自述） */
  efficacyNote?: string;
  /** V4：记录来源 */
  sourceType?: 'manual' | 'ocr_box' | 'medicare_import';
  isActive: boolean;
  /** P0-1：停用时间（isActive=false 时写入；恢复在服时清除） */
  stoppedAt?: string;
  checkInLogs: { date: string; slot: string; takenAt: string }[];
}

export interface VitalRecord {
  id: string;
  memberId: string;
  measuredAt: string;
  type: 'bp' | 'glucose' | 'hr' | 'spo2' | 'weight' | 'height';
  value1: number;
  value2?: number;
}

export interface SymptomRecord {
  id: string;
  memberId: string;
  recordedAt: string;
  symptomName: string;
  severity: number;
  temperature?: number;
  trigger?: string;
  note?: string;
}

export interface VaccineRecord {
  id: string;
  memberId: string;
  vaccineName: string;
  doseLabel: string;
  dueDate: string;
  completedDate?: string;
  status: 'done' | 'upcoming';
}

export type FeverMedClass = 'ibuprofen' | 'acetaminophen';

export interface FeverMedLog {
  id: string;
  memberId: string;
  medClass: FeverMedClass;
  medName: string;
  takenAt: string;
  note?: string;
}

export interface AntipyreticGuardStatus {
  medClass: FeverMedClass;
  minIntervalHours: number;
  maxDosesPer24h: number;
  dosesLast24h: number;
  lastTakenAt: string | null;
  nextSafeAt: string | null;
  remainingCooldownMinutes: number;
  canTakeNow: boolean;
  blockReason: 'cooldown' | 'max_24h_reached' | null;
}

/** V4：三阶段复诊照片对比（本地 IndexedDB 存储） */
export type FollowUpPhotoStage = 'before' | 'during' | 'current';

export interface FollowUpPhoto {
  id: string;
  memberId: string;
  stage: FollowUpPhotoStage;
  takenDate: string; // YYYY-MM-DD
  dataUrl: string; // 客户端压缩 JPEG DataURL（<= 300KB）
  caption?: string;
}

/** V6-M1：医保购药 × 在服药对账记录（M1 仅建表，M2 写入） */
export type ReconciliationStatus =
  | 'unconfirmed'
  | 'switched_brand'
  | 'taking_both'
  | 'unsure';

export interface MedReconciliationRecord {
  id: string; // recon:${memberId}:${activeRecordId}:${purchaseRecordId}:${activeIngredient}
  memberId: string;
  activeRecordId: string;
  purchaseRecordId: string;
  activeIngredient: string;
  sourceFingerprint: string;
  status: ReconciliationStatus;
  updatedAt: string;
}

export type FollowUpScene = 'general' | 'pediatric' | 'dermatology';

/** P0-4：复诊诉求草稿落库记录（memberId 为主键，纳入加密备份） */
export interface FollowUpDraftRecord {
  memberId: string;
  chiefOverride?: string;
  appeals: string[];
  customAppeal?: string;
  dermRegions?: string[];
  dermSymptoms?: string[];
  updatedAt: string;
}

export interface FollowUpAppealState {
  memberId: string;
  scene: FollowUpScene;
  chiefComplaintOverride?: string;
  dermRegions?: string[];
  dermSymptoms?: string[];
  selectedAppeals: string[];
  customAppeal?: string;
}

/** V4：国家医保局「连续用药管理」截图批量提取契约 */
export interface MedicareImportedDrug {
  name: string;
  spec: string;
  quantity: string;
  insuranceClass?: string;
  unitPrice: number | null;
}

export interface MedicareImportedVisit {
  date: string; // YYYY-MM-DD
  hospital: string;
  department: string;
  visitType: string;
  drugs: MedicareImportedDrug[];
}

export interface DietaryWarningItem {
  drugName: string;
  genericName: string;
  /** V4.5-M4：语义合并后涉及的全部药物品牌名 */
  drugNames: string[];
  warning: string;
  severity: 'critical' | 'caution';
}

export interface SafetyAlert {
  type: 'duplicate_ingredient' | 'ddi' | 'allergy';
  severity: AlertSeverity;
  title: string;
  detail: string;
  conflictingDrugNames: string[];
  matchedIngredientOrClass: string;
}

export interface DeterministicSnapshot {
  generatedAt: string;
  member: {
    id: string;
    name: string;
    gender: Gender;
    age: number;
    allergies: string[];
    chronicConditions: string[];
    surgeries: string[];
    transfusions: string[];
  };
  labEvaluations: Array<{
    testDate: string;
    hospital: string;
    rawName: string;
    canonicalId: string | null;
    standardName: string;
    value: number;
    unit: string;
    refRangeText: string | null;
    status: LabStatus;
  }>;
  trendAlerts: Array<{
    canonicalId: string;
    standardName: string;
    points: { date: string; value: number; hospital: string }[];
    trendAlert: 'rising_toward_limit' | 'falling_toward_limit' | 'stable';
    summary: string;
  }>;
  activeMedications: MedicationRecord[];
  medicationSafetyAlerts: SafetyAlert[];
  adherence7dPercent: number | null;
  dietaryWarnings: DietaryWarningItem[];
  recentSymptoms: Array<{
    recordedAt: string;
    symptomName: string;
    severity: number;
    temperature?: number;
    trigger?: string;
    note?: string;
  }>;
}
