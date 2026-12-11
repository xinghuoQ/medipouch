import drugDb from '../data/drugRulesDb.json';
import type {
  AlertSeverity,
  DietaryWarningItem,
  FeverMedClass,
  MedicareImportedVisit,
  MedicationRecord,
  SafetyAlert,
} from '../types';

export interface DrugEntry {
  id: string;
  genericName: string;
  brandNames: string[];
  activeIngredients: string[];
  allergyClass: string | null;
  usageSummary: string;
  dietaryWarnings: string[];
  feverMedClass?: FeverMedClass;
}

export interface DdiPair {
  id: string;
  ingredientA: string;
  ingredientB: string;
  severity: AlertSeverity;
  riskText: string;
}

export interface CandidateMedication {
  brandName: string;
  genericName?: string;
  activeIngredients?: string[];
  allergyClass?: string;
}

const drugs = (drugDb as { drugs: DrugEntry[] }).drugs;
const ddiPairs = (drugDb as { ddiPairs: DdiPair[] }).ddiPairs;

/** 按商品名 / 通用名 / 活性成分查药品规则库。 */
export function resolveDrugEntry(name: string): DrugEntry | undefined {
  const key = name.trim().toLowerCase();
  if (!key) return undefined;
  return drugs.find(
    (drug) =>
      drug.genericName.toLowerCase() === key ||
      drug.brandNames.some((brand) => brand.toLowerCase() === key) ||
      drug.activeIngredients.some((ingredient) => ingredient.toLowerCase() === key),
  );
}

/** 过敏类别口语别名 → 规则库标准类别（仅同类归一，不做青霉素↔头孢交叉映射）。 */
const ALLERGY_CLASS_ALIASES: Record<string, string> = {
  头孢类抗生素: '头孢菌素类',
  头孢类: '头孢菌素类',
  头孢菌素: '头孢菌素类',
  青霉素: '青霉素类',
  青霉素类抗生素: '青霉素类',
  磺胺类: '磺胺类药物',
};

function normalizeAllergyClass(value: string): string {
  const key = value.trim();
  return ALLERGY_CLASS_ALIASES[key] ?? key;
}

function findDdi(a: string, b: string): DdiPair | undefined {
  return ddiPairs.find(
    (pair) =>
      (pair.ingredientA === a && pair.ingredientB === b) ||
      (pair.ingredientA === b && pair.ingredientB === a),
  );
}

/**
 * 确定性用药安全检查（候选药 vs 在用药 + 过敏史）：
 * - duplicate_ingredient（critical）：活性成分重叠，与商品名无关；
 * - ddi（critical | warning）：匹配规则库 DDI 对（无序）；
 * - allergy（critical）：候选药过敏类别命中成员过敏史。
 */
export function checkMedicationSafety(
  candidate: CandidateMedication,
  activeMeds: MedicationRecord[],
  memberAllergies: string[],
): SafetyAlert[] {
  const entry =
    resolveDrugEntry(candidate.brandName) ??
    (candidate.genericName ? resolveDrugEntry(candidate.genericName) : undefined);
  const ingredients = candidate.activeIngredients?.length
    ? candidate.activeIngredients
    : (entry?.activeIngredients ?? []);
  const allergyClass = candidate.allergyClass ?? entry?.allergyClass ?? undefined;
  const candidateLabel =
    candidate.brandName || candidate.genericName || entry?.genericName || '新药';

  const alerts: SafetyAlert[] = [];

  if (
    allergyClass &&
    memberAllergies.some(
      (allergy) =>
        normalizeAllergyClass(allergy) === normalizeAllergyClass(allergyClass),
    )
  ) {
    alerts.push({
      type: 'allergy',
      severity: 'critical',
      title: `过敏冲突：${allergyClass}`,
      detail: `该成员已记录「${allergyClass}」过敏，${candidateLabel} 属于此类药物，禁止使用，请立即咨询医生。`,
      conflictingDrugNames: [candidateLabel],
      matchedIngredientOrClass: allergyClass,
    });
  }

  for (const med of activeMeds) {
    if (!med.isActive) continue;

    for (const ingredient of ingredients) {
      if (med.activeIngredients.includes(ingredient)) {
        alerts.push({
          type: 'duplicate_ingredient',
          severity: 'critical',
          title: `重复成分：${ingredient}`,
          detail: `${candidateLabel} 与正在服用的 ${med.brandName}（${med.genericName}）均含「${ingredient}」，重复使用可能导致过量，请先咨询医生或药师。`,
          conflictingDrugNames: [candidateLabel, med.brandName],
          matchedIngredientOrClass: ingredient,
        });
      }
    }

    for (const a of ingredients) {
      for (const b of med.activeIngredients) {
        if (a === b) continue;
        const pair = findDdi(a, b);
        if (pair) {
          alerts.push({
            type: 'ddi',
            severity: pair.severity,
            title: `药物相互作用：${a} + ${b}`,
            detail: pair.riskText,
            conflictingDrugNames: [candidateLabel, med.brandName],
            matchedIngredientOrClass: `${a}+${b}`,
          });
        }
      }
    }
  }

  return alerts;
}

/** 汇集在用药的饮食与行为禁忌（按 品牌名+禁忌文本 去重，供长辈卡片 / TTS / 快照消费）。 */
export function collectDietaryWarnings(
  meds: MedicationRecord[],
): DietaryWarningItem[] {
  const items: DietaryWarningItem[] = [];
  const seen = new Set<string>();
  for (const med of meds) {
    if (!med.isActive) continue;
    const entry =
      resolveDrugEntry(med.brandName) ?? resolveDrugEntry(med.genericName);
    if (!entry) continue;
    for (const warning of entry.dietaryWarnings) {
      const key = `${med.brandName}|${warning}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        drugName: med.brandName,
        genericName: med.genericName,
        warning,
        severity: 'warning',
      });
    }
  }
  return items;
}

/** 检查成员全部在用药之间的相互作用 / 重复成分，以及每种药的过敏冲突（去重）。 */
export function checkActiveMedications(
  meds: MedicationRecord[],
  memberAllergies: string[],
): SafetyAlert[] {
  const active = meds.filter((med) => med.isActive);
  const alerts: SafetyAlert[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < active.length; i += 1) {
    const rest = active.slice(i + 1);
    for (const alert of checkMedicationSafety(active[i], rest, memberAllergies)) {
      const key = [
        alert.type,
        [...alert.conflictingDrugNames].sort().join('|'),
        alert.matchedIngredientOrClass,
      ].join('::');
      if (!seen.has(key)) {
        seen.add(key);
        alerts.push(alert);
      }
    }
  }
  return alerts;
}

export interface MedicareDrugCheck {
  visitIndex: number;
  drugIndex: number;
  drugName: string;
  alerts: SafetyAlert[];
  dietaryWarnings: string[];
}

/**
 * 医保批量导入 CDSS：对传入 visits 中的每种药，检查与既有在服药及批内前序药物的
 * 重复成分 / DDI / 过敏冲突，并汇集饮食禁忌（确定性计算，先于保存呈现）。
 */
export function checkMedicareImport(
  visits: MedicareImportedVisit[],
  activeMeds: MedicationRecord[],
  memberAllergies: string[],
): MedicareDrugCheck[] {
  const results: MedicareDrugCheck[] = [];
  const batchActive: MedicationRecord[] = [];
  visits.forEach((visit, visitIndex) => {
    visit.drugs.forEach((drug, drugIndex) => {
      const entry = resolveDrugEntry(drug.name);
      const alerts = checkMedicationSafety(
        {
          brandName: drug.name,
          genericName: entry?.genericName,
          activeIngredients: entry?.activeIngredients,
        },
        [...activeMeds, ...batchActive],
        memberAllergies,
      );
      results.push({
        visitIndex,
        drugIndex,
        drugName: drug.name,
        alerts,
        dietaryWarnings: entry?.dietaryWarnings ?? [],
      });
      batchActive.push({
        id: `__medicare_${visitIndex}_${drugIndex}`,
        memberId: '',
        brandName: drug.name,
        genericName: entry?.genericName ?? drug.name,
        activeIngredients: entry?.activeIngredients ?? [],
        allergyClass: entry?.allergyClass ?? undefined,
        dosage: drug.spec,
        frequency: '',
        scheduleType: 'regular',
        timeSlots: [],
        startDate: visit.date,
        isActive: true,
        checkInLogs: [],
      });
    });
  });
  return results;
}