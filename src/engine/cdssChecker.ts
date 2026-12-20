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

/** V4.5-M4：语义类别表（按优先级首条命中归类，跨药合并为一条并列出涉及药物）。 */
interface DietaryCategory {
  key: string;
  pattern: RegExp;
  critical?: boolean;
  label: string;
  /** 仅饮酒类：命中高危关键词时升级为红线文案 */
  criticalLabel?: string;
}

const DIETARY_ALCOHOL_CRITICAL =
  /严禁|禁酒|出血|乳酸酸中毒|双硫仑|呼吸抑制|严重低血糖|中枢抑制|肝损伤/;

const DIETARY_CATEGORIES: DietaryCategory[] = [
  {
    key: 'alcohol',
    pattern: /饮酒|限酒|啤酒/,
    label: '服药期间限制饮酒，避免加重头晕、嗜睡或肝脏负担',
    criticalLabel:
      '服药期间严禁饮酒：酒精可诱发出血、严重低血糖或双硫仑样反应等高危风险',
  },
  {
    key: 'grapefruit',
    pattern: /西柚/,
    label: '忌食西柚及西柚汁，可显著改变血药浓度、增加不良反应风险',
  },
  {
    key: 'stack',
    pattern: /叠加|解热镇痛药|复方感冒药/,
    critical: true,
    label: '勿自行叠加解热镇痛药或复方感冒药，防成分重复过量',
  },
  {
    key: 'potassium',
    pattern: /低钠盐|代盐|高钾|血钾升高/,
    critical: true,
    label: '避免低钠盐/代盐及大量高钾食物，防高钾血症',
  },
  {
    key: 'glucose_correction',
    pattern: /葡萄糖纠正|蔗糖/,
    critical: true,
    label: '发生低血糖时须用葡萄糖纠正，蔗糖/白糖无效',
  },
  {
    key: 'vitamin_k',
    pattern: /绿叶蔬菜|维生素K/,
    critical: true,
    label: '绿叶蔬菜摄入量保持稳定，维生素K波动会影响抗凝药效',
  },
  {
    key: 'posture',
    pattern: /起身|起床|体位性低血压/,
    label: '起身/起床动作放缓，防体位性低血压头晕跌倒',
  },
  {
    key: 'driving',
    pattern: /驾车|高空作业|操作机械/,
    label: '服后可能嗜睡，避免驾车、高空作业或操作机械',
  },
  {
    key: 'intake',
    pattern:
      /餐后|随餐|与食物同服|空腹|餐前|间隔|掰开|嚼碎|冲配|平躺|浓茶|咖啡|牛奶|果汁|漱口/,
    label:
      '按说明服用：注意餐后/空腹时机、与其他药物或奶制品/浓茶咖啡错开间隔，勿掰开嚼碎',
  },
  {
    key: 'monitoring',
    pattern: /监测|就医|告知在用药物|电解质|防晒/,
    label: '长期用药注意监测与随访，就诊时告知全部在用药物',
  },
];

/**
 * 成人化饮食/行为禁忌关键词：儿童与未成年人语境下不适用。
 * 用于按成员年龄在源头剔除「饮酒 / 双硫仑 / 驾车」等成人用药提示，
 * 避免其经快照与说明书片段注入云端模型上下文。
 */
const ADULT_ONLY_DIETARY_RE =
  /饮酒|限酒|啤酒|酒精|双硫仑|驾车|高空作业|操作机械|吸烟/;

/** 成人化禁忌适用年龄下限：<18 岁按未成年人过滤。 */
export const ADULT_DIETARY_MIN_AGE = 18;

/** 单条饮食禁忌是否属成人化内容。 */
export function isAdultOnlyDietaryWarning(text: string): boolean {
  return ADULT_ONLY_DIETARY_RE.test(text);
}

/**
 * 按成员年龄过滤饮食禁忌原文：未成年人剔除成人化条目，
 * 成人（age 缺省或 >=18）保持原有行为不变。
 */
export function filterDietaryWarningsForAge(
  warnings: string[],
  age?: number,
): string[] {
  if (age === undefined || age >= ADULT_DIETARY_MIN_AGE) return warnings;
  return warnings.filter((warning) => !isAdultOnlyDietaryWarning(warning));
}

/**
 * 汇集在用药的饮食与行为禁忌：语义去重合并（同义禁忌跨药合并为一条，
 * drugNames 列出涉及药物），分 critical（高危红线）/ caution（日常注意）
 * 两档并按高→低排序，供长辈卡片 / TTS / 快照消费。
 * 传入 age 时按成员年龄剔除成人化禁忌（儿童不再出现饮酒/双硫仑/驾车）。
 */
export function collectDietaryWarnings(
  meds: MedicationRecord[],
  age?: number,
): DietaryWarningItem[] {
  const merged = new Map<string, DietaryWarningItem>();
  for (const med of meds) {
    if (!med.isActive) continue;
    const entry =
      resolveDrugEntry(med.brandName) ?? resolveDrugEntry(med.genericName);
    if (!entry) continue;
    for (const warning of filterDietaryWarningsForAge(
      entry.dietaryWarnings,
      age,
    )) {
      const category = DIETARY_CATEGORIES.find((item) =>
        item.pattern.test(warning),
      );
      const key = category ? category.key : `other:${warning}`;
      const critical = category
        ? category.key === 'alcohol'
          ? DIETARY_ALCOHOL_CRITICAL.test(warning)
          : Boolean(category.critical)
        : false;
      const label = category
        ? critical && category.criticalLabel
          ? category.criticalLabel
          : category.label
        : warning;
      const existing = merged.get(key);
      if (existing) {
        if (!existing.drugNames.includes(med.brandName)) {
          existing.drugNames.push(med.brandName);
        }
        if (critical && existing.severity !== 'critical') {
          existing.severity = 'critical';
          existing.warning = label;
        }
      } else {
        merged.set(key, {
          drugName: med.brandName,
          genericName: med.genericName,
          drugNames: [med.brandName],
          warning: label,
          severity: critical ? 'critical' : 'caution',
        });
      }
    }
  }
  const items = [...merged.values()];
  return [
    ...items.filter((item) => item.severity === 'critical'),
    ...items.filter((item) => item.severity === 'caution'),
  ];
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

/**
 * V5.1 P1-2：长辈高危红线聚合 = 饮食/行为禁忌 + 在用药 DDI（升级为 critical），
 * 使双抗出血等高危相互作用直接出现在日常用药视图的 🔴 高危红线区。
 */
export function collectSeniorRedLineWarnings(
  meds: MedicationRecord[],
  memberAllergies: string[],
  age?: number,
): DietaryWarningItem[] {
  const items = collectDietaryWarnings(meds, age);
  const ddiAlerts = checkActiveMedications(meds, memberAllergies).filter(
    (alert) => alert.type === 'ddi',
  );
  for (const alert of ddiAlerts) {
    items.push({
      drugName: alert.conflictingDrugNames[0] ?? '',
      genericName: '',
      drugNames: [...alert.conflictingDrugNames],
      warning: `${alert.title}：${alert.detail}`,
      severity: 'critical',
    });
  }
  return [
    ...items.filter((item) => item.severity === 'critical'),
    ...items.filter((item) => item.severity === 'caution'),
  ];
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