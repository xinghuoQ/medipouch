import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { db } from '../db/dexieDb';
import DermBodyMapSvg, { DERM_SYMPTOMS } from './DermBodyMapSvg';
import type {
  FollowUpPhoto,
  FollowUpPhotoStage,
  MemberPouch,
} from '../types';

/** V5-M1：主卡阅读视图与编辑抽屉共享的草稿状态（ lifted 到 HospitalHub）。 */
export interface FollowUpEditDraft {
  chiefOverride: string;
  appeals: string[];
  customAppeal: string;
  dermRegions: string[];
  dermSymptoms: string[];
}

export const EMPTY_FOLLOW_UP_DRAFT: FollowUpEditDraft = {
  chiefOverride: '',
  appeals: [],
  customAppeal: '',
  dermRegions: [],
  dermSymptoms: [],
};

const STAGE_LABELS: Record<FollowUpPhotoStage, string> = {
  before: '治疗前',
  during: '治疗期间',
  current: '目前状态',
};

function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/** 客户端压缩 JPEG：最长边 ≤1000px，逐步降质量/尺寸直到 DataURL ≤300KB。 */
async function compressFollowUpPhoto(file: File): Promise<string> {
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

  const limitBytes = 300 * 1024;
  const byteLength = (url: string) => Math.ceil(url.length * 0.75);
  let maxSide = 1000;
  for (let round = 0; round < 5; round += 1) {
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) break;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.8, 0.65, 0.5, 0.4]) {
      const url = canvas.toDataURL('image/jpeg', quality);
      if (byteLength(url) <= limitBytes) return url;
    }
    maxSide = Math.round(maxSide * 0.75);
  }
  throw new Error('compress failed');
}

const toggleIn = (list: string[], value: string) =>
  list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

interface FollowUpEditDrawerProps {
  member: MemberPouch;
  draft: FollowUpEditDraft;
  appealOptions: string[];
  photos: FollowUpPhoto[];
  onChange: (draft: FollowUpEditDraft) => void;
  onPhotosChanged: () => void | Promise<void>;
  onClose: () => void;
}

/** V5-M1：聚焦编辑抽屉——主诉 / 08 诉求 / 三阶段照片 / 可选皮肤身体图，一站式补充。 */
export default function FollowUpEditDrawer({
  member,
  draft,
  appealOptions,
  photos,
  onChange,
  onPhotosChanged,
  onClose,
}: FollowUpEditDrawerProps) {
  const [dermOpen, setDermOpen] = useState(draft.dermRegions.length > 0);
  const [photoError, setPhotoError] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingStageRef = useRef<FollowUpPhotoStage>('before');

  const patch = (partial: Partial<FollowUpEditDraft>) =>
    onChange({ ...draft, ...partial });

  const handlePickPhoto = (stage: FollowUpPhotoStage) => {
    pendingStageRef.current = stage;
    fileInputRef.current?.click();
  };

  const handlePhotoFile = async (file: File | undefined) => {
    if (!file) return;
    setPhotoBusy(true);
    setPhotoError('');
    try {
      const dataUrl = await compressFollowUpPhoto(file);
      const stage = pendingStageRef.current;
      const record: FollowUpPhoto = {
        id: `fup_${member.id}_${stage}`,
        memberId: member.id,
        stage,
        takenDate: todayIso(),
        dataUrl,
      };
      await db.followUpPhotos.put(record);
      await onPhotosChanged();
    } catch {
      setPhotoError('照片处理失败，请换一张试试');
    } finally {
      setPhotoBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDeletePhoto = async (id: string) => {
    await db.followUpPhotos.delete(id);
    await onPhotosChanged();
  };

  const photoByStage = (stage: FollowUpPhotoStage) =>
    photos.find((photo) => photo.stage === stage) ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="编辑主诉与复诊诉求"
      data-edit-drawer
    >
      <div className="max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] shadow-2xl sm:rounded-3xl">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              ✏️ 编辑/补充主诉与诉求
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {member.name} · 补充后一键返回医生阅读视图
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭编辑抽屉"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-400 active:bg-slate-100"
          >
            <X size={18} />
          </button>
        </div>

        {/* (a) 主诉 */}
        <section className="mt-3">
          <h4 className="text-xs font-bold text-slate-700">当前主诉</h4>
          <input
            type="text"
            value={draft.chiefOverride}
            onChange={(event) => patch({ chiefOverride: event.target.value })}
            placeholder="快捷修改主诉（留空则按症状日记自动生成）"
            aria-label="快捷修改主诉"
            data-chief-edit
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700 outline-none focus:border-teal-400"
          />
        </section>

        {/* (b) 08 复诊诉求 */}
        <section className="mt-4">
          <h4 className="text-xs font-bold text-slate-700">本次复诊诉求（可多选）</h4>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {appealOptions.map((appeal) => {
              const active = draft.appeals.includes(appeal);
              return (
                <button
                  key={appeal}
                  type="button"
                  aria-pressed={active}
                  onClick={() => patch({ appeals: toggleIn(draft.appeals, appeal) })}
                  className={`min-h-[44px] rounded-full px-3 text-[11.5px] font-semibold ring-1 ${
                    active
                      ? 'bg-teal-600 text-white ring-teal-600'
                      : 'bg-teal-50 text-teal-800 ring-teal-200 active:bg-teal-100'
                  }`}
                >
                  {appeal}
                </button>
              );
            })}
          </div>
          <input
            type="text"
            value={draft.customAppeal}
            onChange={(event) => patch({ customAppeal: event.target.value })}
            placeholder="其他诉求（一句话补充）"
            aria-label="其他复诊诉求"
            data-appeal-custom
            className="mt-2 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700 outline-none focus:border-teal-400"
          />
        </section>

        {/* (c) 三阶段对比照 */}
        <section className="mt-4">
          <h4 className="text-xs font-bold text-slate-700">三阶段病情照片（可选）</h4>
          <div className="mt-1.5 grid grid-cols-3 gap-2">
            {(['before', 'during', 'current'] as const).map((stage) => {
              const photo = photoByStage(stage);
              return (
                <div key={stage} className="min-w-0">
                  <div className="text-center text-[10px] font-bold tracking-wider text-slate-500">
                    {STAGE_LABELS[stage]}
                  </div>
                  {photo ? (
                    <div className="mt-1">
                      <img
                        src={photo.dataUrl}
                        alt={`${STAGE_LABELS[stage]}照片`}
                        className="block aspect-[3/4] w-full rounded-xl border border-slate-200 object-cover"
                      />
                      <div className="mt-1 flex gap-1">
                        <button
                          type="button"
                          onClick={() => handlePickPhoto(stage)}
                          disabled={photoBusy}
                          className="h-9 flex-1 rounded-lg bg-slate-50 text-[10px] text-slate-600 ring-1 ring-slate-200 active:bg-slate-100"
                        >
                          更换
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeletePhoto(photo.id)}
                          className="h-9 flex-1 rounded-lg bg-red-50 text-[10px] text-red-600 ring-1 ring-red-200 active:bg-red-100"
                        >
                          删除
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handlePickPhoto(stage)}
                      disabled={photoBusy}
                      data-photo-upload={stage}
                      className="mt-1 aspect-[3/4] w-full rounded-xl border-[1.5px] border-dashed border-slate-300 bg-slate-50 text-[11px] text-slate-400 active:bg-slate-100"
                    >
                      {photoBusy ? '处理中…' : '+ 上传'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {photoError && (
            <p className="mt-1.5 text-[11px] text-red-600" role="alert">
              {photoError}
            </p>
          )}
          <p className="mt-1.5 text-[10px] text-slate-400">
            照片仅存本机（自动压缩 ≤300KB），不会上传云端
          </p>
        </section>

        {/* (d) 可选皮肤部位标注 */}
        <section className="mt-4">
          <button
            type="button"
            data-derm-toggle
            aria-expanded={dermOpen}
            onClick={() => setDermOpen((open) => !open)}
            className="flex min-h-[44px] w-full items-center justify-between rounded-xl bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200 active:bg-indigo-100"
          >
            <span>
              🧴 皮肤患处标注（可选）
              {draft.dermRegions.length > 0 ? ` · 已选 ${draft.dermRegions.length} 处` : ''}
            </span>
            <span>{dermOpen ? '收起 ▲' : '展开 ▼'}</span>
          </button>
          {dermOpen && (
            <div className="mt-2 rounded-xl bg-slate-50 p-2.5 ring-1 ring-slate-200">
              <DermBodyMapSvg
                selected={draft.dermRegions}
                onToggle={(region) =>
                  patch({ dermRegions: toggleIn(draft.dermRegions, region) })
                }
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {DERM_SYMPTOMS.map((symptom) => {
                  const active = draft.dermSymptoms.includes(symptom);
                  return (
                    <button
                      key={symptom}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        patch({ dermSymptoms: toggleIn(draft.dermSymptoms, symptom) })
                      }
                      className={`min-h-[44px] rounded-full px-3 text-[11.5px] font-semibold ring-1 ${
                        active
                          ? 'bg-rose-600 text-white ring-rose-600'
                          : 'bg-rose-50 text-rose-800 ring-rose-200 active:bg-rose-100'
                      }`}
                    >
                      {symptom}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[10px] text-slate-400">
                选中 ≥1 个部位后，主摘要卡才会显示身体图
              </p>
            </div>
          )}
        </section>

        <button
          type="button"
          data-save-edit
          onClick={onClose}
          className="mt-5 h-12 w-full rounded-2xl bg-teal-600 text-sm font-semibold text-white shadow-sm active:bg-teal-700"
        >
          保存并返回预览
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => void handlePhotoFile(event.target.files?.[0])}
        />
      </div>
    </div>
  );
}
