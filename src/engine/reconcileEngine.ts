/**
 * V6-M2：医保购药 × 档案在服 用药差异对账引擎（纯函数，无 DB 依赖，Node 可测）。
 * - 只读推导差异对，绝不修改/删除原始 medications 或购药记录；
 * - 仅持久化用户确认（medReconciliations），复合键 + 源指纹绑定；
 * - 源记录变化或新购药到达时绝不继承旧确认，一律回到 unconfirmed；
 * - 严格区分 unconfirmed（用户未操作）与 unsure（家属明确选「不清楚」）。
 */
import {
  mergeIngredientLists,
  normalizeIngredientName,
  resolveDrugEntry,
} from './cdssChecker';
import type {
  MedReconciliationRecord,
  MedicationRecord,
  ReconciliationStatus,
  VisitRecord,
} from '../types';

export type { MedReconciliationRecord, ReconciliationStatus };

export interface MedDiscrepancySource {
  recordId: string;
  drugName: string; // 如「络活喜（苯磺酸氨氯地平片）」
  genericName: string;
  activeIngredient: string; // 如「氨氯地平」
  recordedDate: string; // YYYY-MM-DD
  sourceLabel: string; // 如「档案在服 · 市第二人民医院心内科」
  dosage?: string;
}

export interface MedDiscrepancyPair {
  /** 确定性复合键 recon:${memberId}:${activeRecordId}:${purchaseRecordId}:${activeIngredient} */
  id: string;
  memberId: string;
  activeIngredient: string;
  active: MedDiscrepancySource;
  purchase: MedDiscrepancySource;
  sourceFingerprint: string;
  status: ReconciliationStatus;
  updatedAt?: string;
}

export interface ReconciliationHandoverOutput {
  status: ReconciliationStatus;
  badgeText: string;
  badgeTone: 'slate' | 'amber' | 'red';
  summaryLine: string;
}

/** P0-01：规则库标准成分与用户输入成分合并去重并按盐基/剂型归一（兼容规格/包装/括号）。 */
function resolveIngredients(med: MedicationRecord): string[] {
  const rule =
    resolveDrugEntry(med.brandName) ?? resolveDrugEntry(med.genericName);
  return mergeIngredientLists(rule?.activeIngredients, med.activeIngredients);
}

export function buildReconciliationId(
  memberId: string,
  activeRecordId: string,
  purchaseRecordId: string,
  activeIngredient: string,
): string {
  return `recon:${memberId}:${activeRecordId}:${purchaseRecordId}:${activeIngredient}`;
}

/** 源指纹：两侧 id + startDate + brandName + genericName 拼接；任一变化即失配。 */
export function buildSourceFingerprint(
  active: MedicationRecord,
  purchase: MedicationRecord,
): string {
  return [
    active.id,
    active.startDate,
    active.brandName,
    active.genericName,
    purchase.id,
    purchase.startDate,
    purchase.brandName,
    purchase.genericName,
  ].join('|');
}

function findLinkedVisit(
  visits: VisitRecord[],
  medId: string,
): VisitRecord | undefined {
  return visits
    .filter((visit) => visit.linkedMedIds?.includes(medId))
    .sort((a, b) => b.visitDate.localeCompare(a.visitDate))[0];
}

function toSource(
  med: MedicationRecord,
  ingredient: string,
  visits: VisitRecord[],
  kind: 'active' | 'purchase',
): MedDiscrepancySource {
  const visit = findLinkedVisit(visits, med.id);
  const origin = visit
    ? kind === 'active'
      ? `${visit.hospital}${visit.department}`
      : visit.hospital
    : '';
  const prefix = kind === 'active' ? '档案在服' : '医保购药记录';
  return {
    recordId: med.id,
    drugName: `${med.brandName}（${med.genericName}）`,
    genericName: med.genericName,
    activeIngredient: ingredient,
    recordedDate: med.startDate,
    sourceLabel: origin ? `${prefix} · ${origin}` : prefix,
    dosage: med.dosage,
  };
}

/**
 * 确定性推导差异对：同成员 + 品牌名不同 + 成分精确相交。
 * active 侧 = isActive && scheduleType==='regular'；购药侧 = sourceType==='medicare_import'。
 * 仅有购药记录而无同成分在服药时零误报。确认仅在同键且指纹一致时沿用。
 */
export function deriveMedDiscrepancies(
  meds: MedicationRecord[],
  visits: VisitRecord[],
  confirmations: MedReconciliationRecord[],
  memberId: string,
): MedDiscrepancyPair[] {
  const memberMeds = meds.filter((med) => med.memberId === memberId);
  const memberVisits = visits.filter((visit) => visit.memberId === memberId);
  const activeMeds = memberMeds.filter(
    (med) => med.isActive && med.scheduleType === 'regular',
  );
  const purchaseMeds = memberMeds.filter(
    (med) => med.sourceType === 'medicare_import',
  );
  const confirmationById = new Map(confirmations.map((item) => [item.id, item]));

  const pairs: MedDiscrepancyPair[] = [];
  for (const active of activeMeds) {
    for (const purchase of purchaseMeds) {
      if (active.id === purchase.id) continue;
      if (active.brandName === purchase.brandName) continue;
      const activeIngredients = resolveIngredients(active);
      const purchaseIngredients = resolveIngredients(purchase).map((item) => ({
        item,
        key: normalizeIngredientName(item),
      }));
      const shared = activeIngredients.filter((item) => {
        const key = normalizeIngredientName(item);
        return purchaseIngredients.some((purchaseItem) => purchaseItem.key === key);
      });
      for (const ingredient of shared) {
        const id = buildReconciliationId(
          memberId,
          active.id,
          purchase.id,
          ingredient,
        );
        const fingerprint = buildSourceFingerprint(active, purchase);
        const saved = confirmationById.get(id);
        const inheritable =
          saved &&
          saved.memberId === memberId &&
          saved.sourceFingerprint === fingerprint &&
          saved.status !== 'unconfirmed';
        pairs.push({
          id,
          memberId,
          activeIngredient: ingredient,
          active: toSource(active, ingredient, memberVisits, 'active'),
          purchase: toSource(purchase, ingredient, memberVisits, 'purchase'),
          sourceFingerprint: fingerprint,
          status: inheritable ? saved.status : 'unconfirmed',
          updatedAt: inheritable ? saved.updatedAt : undefined,
        });
      }
    }
  }
  return pairs;
}

/** 四态医生交接文案（规格精确措辞，unconfirmed ≠ unsure）。 */
export function buildReconciliationHandover(
  pair: MedDiscrepancyPair,
): ReconciliationHandoverOutput {
  const activeBrand = pair.active.drugName.replace(/（.*）$/, '');
  const purchaseBrand = pair.purchase.drugName.replace(/（.*）$/, '');
  const ingredient = pair.activeIngredient;
  switch (pair.status) {
    case 'switched_brand':
      return {
        status: pair.status,
        badgeText: '家属自述换牌 · 待医生核对',
        badgeTone: 'amber',
        summaryLine: `家属自述已由「${activeBrand}」换牌服用「${purchaseBrand}」（同含${ingredient}）；原始记录未删除、未改医嘱，待医生核对。`,
      };
    case 'taking_both':
      return {
        status: pair.status,
        badgeText: '自述同服 · 疑似重复成分 · 优先核对',
        badgeTone: 'red',
        summaryLine: `⚠️ 家属自述同时服用「${activeBrand}」与「${purchaseBrand}」（同含${ingredient}），疑似重复成分叠加，请本次复诊优先核对。`,
      };
    case 'unsure':
      return {
        status: pair.status,
        badgeText: '家属自述不清楚 · 当前服用待确认',
        badgeTone: 'amber',
        summaryLine: `家属明确表示不清楚当前是否同服「${activeBrand}」与「${purchaseBrand}」（同含${ingredient}），原样带入诊室供医生核实。`,
      };
    case 'unconfirmed':
    default:
      return {
        status: 'unconfirmed',
        badgeText: '待复诊前确认',
        badgeTone: 'slate',
        summaryLine: `发现「档案在服：${activeBrand}」与「购药记录：${purchaseBrand}」同含${ingredient}，家属尚未确认当前实际服药情况，请医生核实（买过不等于在吃）。`,
      };
  }
}
