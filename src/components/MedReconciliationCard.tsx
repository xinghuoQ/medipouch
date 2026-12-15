import { useState } from 'react';
import { GitCompareArrows } from 'lucide-react';
import { db } from '../db/dexieDb';
import {
  buildReconciliationHandover,
  type MedDiscrepancyPair,
} from '../engine/reconcileEngine';
import type { ReconciliationStatus } from '../types';

const BADGE_TONE_CLS: Record<'slate' | 'amber' | 'red', string> = {
  slate: 'bg-slate-100 text-slate-600 ring-slate-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  red: 'bg-red-50 text-red-700 ring-red-200',
};

const OPTIONS: { status: ReconciliationStatus; label: string }[] = [
  { status: 'switched_brand', label: '只是换牌' },
  { status: 'taking_both', label: '两种都在吃' },
  { status: 'unsure', label: '不清楚' },
];

/**
 * V6-M2「复诊前最后一问」：档案在服 × 医保购药差异对账卡片。
 * 只写入用户确认（medReconciliations），绝不改动原始用药/购药记录。
 */
export default function MedReconciliationCard({
  pairs,
  onConfirmed,
}: {
  pairs: MedDiscrepancyPair[];
  onConfirmed: () => void;
}) {
  const [savingId, setSavingId] = useState<string | null>(null);

  if (pairs.length === 0) return null;

  const handleConfirm = async (
    pair: MedDiscrepancyPair,
    status: ReconciliationStatus,
  ) => {
    setSavingId(pair.id);
    try {
      await db.medReconciliations.put({
        id: pair.id,
        memberId: pair.memberId,
        activeRecordId: pair.active.recordId,
        purchaseRecordId: pair.purchase.recordId,
        activeIngredient: pair.activeIngredient,
        sourceFingerprint: pair.sourceFingerprint,
        status,
        updatedAt: new Date().toISOString(),
      });
      onConfirmed();
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="mt-3 space-y-2">
      {pairs.map((pair) => {
        const handover = buildReconciliationHandover(pair);
        return (
          <section
            key={pair.id}
            data-recon-card={pair.id}
            className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                <GitCompareArrows size={15} className="text-teal-600" />
                复诊前最后一问 · 用药差异核对
              </h3>
              <span
                data-recon-status={pair.status}
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ${BADGE_TONE_CLS[handover.badgeTone]}`}
              >
                {handover.badgeText}
              </span>
            </div>

            <div className="mt-2 grid grid-cols-2 gap-2">
              {[pair.active, pair.purchase].map((source) => (
                <div
                  key={source.recordId}
                  className="rounded-xl bg-slate-50 p-2.5 ring-1 ring-slate-200/70"
                >
                  <p className="text-[10px] font-medium text-slate-400">
                    {source.sourceLabel}
                  </p>
                  <p className="mt-1 text-xs font-semibold leading-4 text-slate-900">
                    {source.drugName}
                  </p>
                  <p className="mt-1 text-[10px] text-slate-500">
                    {source.recordedDate}
                    {source.dosage ? ` · ${source.dosage}` : ''}
                  </p>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[11px] font-medium text-teal-700">
              同含成分：{pair.activeIngredient}
            </p>

            <p className="mt-2 text-xs font-medium text-slate-700">
              这两盒药，是换了牌子，还是都在吃？
            </p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {OPTIONS.map((option) => {
                const selected = pair.status === option.status;
                return (
                  <button
                    key={option.status}
                    type="button"
                    data-recon-option={option.status}
                    disabled={savingId === pair.id}
                    onClick={() => void handleConfirm(pair, option.status)}
                    className={`flex h-11 items-center justify-center rounded-xl text-xs font-semibold ring-1 transition-colors disabled:opacity-60 ${
                      selected
                        ? 'bg-teal-600 text-white ring-teal-600'
                        : 'bg-white text-slate-700 ring-slate-200 active:bg-slate-50'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>

            <p
              data-recon-summary-line
              className="mt-2 rounded-xl bg-slate-50 p-2.5 text-[11px] leading-4 text-slate-600 ring-1 ring-slate-200/70"
            >
              {handover.summaryLine}
            </p>
          </section>
        );
      })}
    </div>
  );
}
