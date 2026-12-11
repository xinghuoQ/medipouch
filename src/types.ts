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
  pinHash?: string;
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
  isActive: boolean;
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

export interface DietaryWarningItem {
  drugName: string;
  genericName: string;
  warning: string;
  severity: 'critical' | 'warning';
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
