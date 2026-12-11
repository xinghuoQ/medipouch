import { AlertTriangle, HeartPulse, Phone, Pill, X } from 'lucide-react';
import type { MedicationRecord, MemberPouch } from '../types';

interface IceCardOverlayProps {
  member: MemberPouch;
  medications: MedicationRecord[];
  onClose: () => void;
}

/**
 * 离线全屏 ICE 急救卡：红白高对比、纯本地数据渲染，断网可用。
 */
export default function IceCardOverlay({
  member,
  medications,
  onClose,
}: IceCardOverlayProps) {
  const age = new Date().getFullYear() - member.birthYear;
  const activeMeds = medications.filter((med) => med.isActive);

  return (
    <div
      className="fixed inset-0 z-[60] overflow-y-auto bg-red-700 text-white"
      role="dialog"
      aria-modal="true"
      aria-label={`${member.name} 的 ICE 急救卡`}
      data-ice-overlay
    >
      <div className="mx-auto flex min-h-dvh w-full max-w-[430px] flex-col px-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-3">
        <header className="flex h-12 items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15">
              <HeartPulse size={20} />
            </span>
            <div>
              <p className="text-base font-bold leading-5">ICE 急救卡</p>
              <p className="text-[10px] text-red-100">紧急情况下给急救人员看 · 离线可用</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭急救卡"
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/15 text-white active:bg-white/25"
          >
            <X size={20} />
          </button>
        </header>

        <section className="mt-3 rounded-2xl bg-white px-4 py-3 text-red-700">
          <p className="text-[11px] font-semibold tracking-widest text-red-500">
            姓名 / 年龄 / 血型
          </p>
          <p className="mt-1 text-2xl font-extrabold text-red-700">
            {member.name}
            <span className="ml-2 text-base font-semibold text-red-500">
              {member.gender === 'male' ? '男' : '女'} · {age} 岁
            </span>
          </p>
          <p className="mt-1 text-4xl font-black leading-none">
            {member.bloodType ? `${member.bloodType} 型` : '血型未知'}
          </p>
        </section>

        <section className="mt-3 rounded-2xl bg-white px-4 py-3">
          <p className="flex items-center gap-1 text-[11px] font-bold tracking-widest text-red-500">
            <AlertTriangle size={13} />
            过敏史
          </p>
          {member.allergies.length > 0 ? (
            <p className="mt-1 text-2xl font-extrabold leading-8 text-red-700">
              {member.allergies.join('、')}
            </p>
          ) : (
            <p className="mt-1 text-lg font-semibold text-slate-500">无已知药物过敏</p>
          )}
        </section>

        <section className="mt-3 rounded-2xl bg-white px-4 py-3">
          <p className="text-[11px] font-bold tracking-widest text-red-500">慢性病</p>
          {member.chronicConditions.length > 0 ? (
            <ul className="mt-1 space-y-0.5">
              {member.chronicConditions.map((condition) => (
                <li key={condition} className="text-lg font-bold text-slate-800">
                  · {condition}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-base text-slate-500">未记录</p>
          )}
        </section>

        <section
          className="mt-3 rounded-2xl bg-white px-4 py-3"
          data-ice-surgery
        >
          <p className="text-[11px] font-bold tracking-widest text-red-500">
            手术史 / 输血史（术前重要）
          </p>
          <div className="mt-1 space-y-0.5 text-base font-bold leading-6 text-slate-800">
            <p>
              手术史：
              {member.surgeries?.length ? member.surgeries.join('；') : '未记录'}
            </p>
            <p>
              输血史：
              {member.transfusions?.length
                ? member.transfusions.join('；')
                : '未记录'}
            </p>
          </div>
        </section>

        <section className="mt-3 rounded-2xl bg-white px-4 py-3">
          <p className="flex items-center gap-1 text-[11px] font-bold tracking-widest text-red-500">
            <Pill size={13} />
            在服药物（含高危）
          </p>
          {activeMeds.length > 0 ? (
            <ul className="mt-1 space-y-2">
              {activeMeds.map((med) => (
                <li
                  key={med.id}
                  className="border-b border-slate-100 pb-1.5 last:border-0 last:pb-0"
                >
                  <p className="text-base font-bold text-slate-900">
                    {med.brandName}
                    {med.scheduleType === 'prn' && (
                      <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                        必要时
                      </span>
                    )}
                  </p>
                  <p className="text-xs leading-5 text-slate-600">
                    {med.genericName} · {med.dosage}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-base text-slate-500">暂无在服药物记录</p>
          )}
        </section>

        {member.emergencyContact ? (
          <a
            href={`tel:${member.emergencyContact.phone}`}
            className="mt-3 flex min-h-16 items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 text-red-700 active:bg-red-50"
          >
            <span className="min-w-0">
              <span className="block text-[11px] font-bold tracking-widest text-red-500">
                紧急联系人 · 点按拨打
              </span>
              <span className="mt-0.5 block truncate text-lg font-extrabold">
                {member.emergencyContact.name} · {member.emergencyContact.phone}
              </span>
            </span>
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-red-600 text-white">
              <Phone size={20} />
            </span>
          </a>
        ) : (
          <div className="mt-3 rounded-2xl bg-white/10 px-4 py-3 text-sm text-red-100">
            未填写紧急联系人
          </div>
        )}

        <p className="mt-3 text-center text-[10px] leading-5 text-red-100">
          信息由家属自行填写，仅供急救参考，不构成临床诊断或处方建议
        </p>
      </div>
    </div>
  );
}
