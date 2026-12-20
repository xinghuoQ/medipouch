import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  KeyRound,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  exportAllPouchesBackup,
  exportSinglePouchBackup,
  importBackup,
  validateBackupPassphrase,
} from '../engine/cryptoBackup';
import { clearAllData, resetToDefaultData } from '../data/demoSeed';
import { db } from '../db/dexieDb';
import type { MemberPouch } from '../types';

interface SettingsDrawerProps {
  members: MemberPouch[];
  onClose: () => void;
  onMembersChanged: () => void | Promise<void>;
}

type BackupDialog =
  | { kind: 'export'; scope: 'single' | 'all' }
  | { kind: 'import'; fileName: string; json: string }
  | null;

type ConfirmAction = 'reset' | 'clear' | null;

function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function downloadText(filename: string, text: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="mt-3 block">
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

const inputClass =
  'h-11 w-full rounded-xl bg-slate-50 px-3 text-sm text-slate-800 ring-1 ring-slate-200 outline-none focus:ring-2 focus:ring-teal-500';

export default function SettingsDrawer({
  members,
  onClose,
  onMembersChanged,
}: SettingsDrawerProps) {
  const [exportMemberId, setExportMemberId] = useState(members[0]?.id ?? '');
  const [backupDialog, setBackupDialog] = useState<BackupDialog>(null);
  const [passphrase, setPassphrase] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState('');
  const [backupNotice, setBackupNotice] = useState('');
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const [hasByok, setHasByok] = useState(false);
  const [cipherText, setCipherText] = useState('');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [wechatHint, setWechatHint] = useState(false);
  const [byokForm, setByokForm] = useState({
    apiKey: '',
    baseUrl: '',
    model: '',
  });
  const [byokBusy, setByokBusy] = useState(false);
  const [byokFeedback, setByokFeedback] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);

  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [dataBusy, setDataBusy] = useState(false);
  const [dataNotice, setDataNotice] = useState('');

  useEffect(() => {
    setWechatHint(/MicroMessenger/i.test(navigator.userAgent));
  }, []);

  useEffect(() => {
    (async () => {
      const rows = await db.appSettings.bulkGet([
        'byokApiKey',
        'byokBaseUrl',
        'byokModel',
      ]);
      const apiKey = rows[0]?.value ?? '';
      setHasByok(Boolean(apiKey.trim()));
      setByokForm({
        apiKey,
        baseUrl: rows[1]?.value ?? '',
        model: rows[2]?.value ?? '',
      });
    })();
  }, []);

  const exportMember =
    members.find((item) => item.id === exportMemberId) ?? members[0];

  const openExportDialog = (scope: 'single' | 'all') => {
    setPassphrase('');
    setBackupError('');
    setBackupNotice('');
    setBackupDialog({ kind: 'export', scope });
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const json = await file.text();
      setPassphrase('');
      setBackupError('');
      setBackupNotice('');
      setBackupDialog({ kind: 'import', fileName: file.name, json });
    } catch {
      setBackupNotice('');
      setBackupError('无法读取该文件，请重新选择');
    }
  };

  const runBackupDialog = async () => {
    if (!backupDialog) return;
    const passError = validateBackupPassphrase(passphrase);
    if (passError) {
      setBackupError(passError);
      return;
    }
    setBackupBusy(true);
    setBackupError('');
    try {
      if (backupDialog.kind === 'export') {
        if (backupDialog.scope === 'single' && !exportMember) {
          throw new Error('未找到要备份的档案袋');
        }
        const json =
          backupDialog.scope === 'single' && exportMember
            ? await exportSinglePouchBackup(exportMember.id, passphrase)
            : await exportAllPouchesBackup(passphrase);
        const filename =
          backupDialog.scope === 'single' && exportMember
            ? `家医袋备份_${exportMember.name}_${todayIso()}.medipouch.json`
            : `家医袋备份_全部_${todayIso()}.medipouch.json`;
        downloadText(filename, json, 'application/json');
        setCipherText(json);
        setBackupNotice(
          backupDialog.scope === 'single' && exportMember
            ? `已加密导出「${exportMember.name}」档案袋（${filename}）；也可点下方「复制加密密文」发给文件传输助手`
            : `已加密导出全部档案袋（${filename}）；也可点下方「复制加密密文」发给文件传输助手`,
        );
      } else {
        const result = await importBackup(backupDialog.json, passphrase);
        setBackupNotice(
          `导入成功：新增 ${result.added} 条记录，跳过 ${result.skipped} 条已存在（不覆盖现有数据）${
            result.manifestVerified ? '，11 张表条数核对一致' : '（旧版备份，无条数清单）'
          }`,
        );
        await onMembersChanged();
      }
      setBackupDialog(null);
      setPassphrase('');
    } catch (error) {
      setBackupError(
        error instanceof Error ? error.message : '操作失败，请重试',
      );
    } finally {
      setBackupBusy(false);
    }
  };

  const copyCipher = async () => {
    if (!cipherText) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(cipherText);
      } else {
        const ta = document.createElement('textarea');
        ta.value = cipherText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setBackupError('');
      setBackupNotice('加密密文已复制，可直接粘贴给微信文件传输助手');
    } catch {
      setBackupNotice('');
      setBackupError('复制失败，请改用导出文件后长按复制');
    }
  };

  const openPasteRestore = () => {
    setPasteText('');
    setBackupError('');
    setBackupNotice('');
    setPassphrase('');
    setBackupDialog(null);
    setPassphrase('');
    setPasteOpen(true);
  };

  const runPasteRestore = async () => {
    const passError = validateBackupPassphrase(passphrase);
    if (passError) {
      setBackupError(passError);
      return;
    }
    const json = pasteText.trim();
    if (!json) {
      setBackupError('请先粘贴加密密文');
      return;
    }
    setBackupBusy(true);
    setBackupError('');
    try {
      const result = await importBackup(json, passphrase);
      setBackupNotice(
        `粘贴密文导入成功：新增 ${result.added} 条记录，跳过 ${result.skipped} 条已存在（不覆盖现有数据）${
          result.manifestVerified ? '，11 张表条数核对一致' : '（旧版备份，无条数清单）'
        }`,
      );
      await onMembersChanged();
      setPasteOpen(false);
      setBackupDialog(null);
      setPassphrase('');
    } catch (error) {
      setBackupError(
        error instanceof Error ? error.message : '操作失败，请重试',
      );
    } finally {
      setBackupBusy(false);
    }
  };

  const saveByok = async () => {
    const apiKey = byokForm.apiKey.trim();
    if (!apiKey) {
      setByokFeedback({ kind: 'error', text: '请先填写个人 API Key' });
      return;
    }
    setByokBusy(true);
    try {
      await db.appSettings.put({ key: 'byokApiKey', value: apiKey });
      const baseUrl = byokForm.baseUrl.trim();
      const model = byokForm.model.trim();
      if (baseUrl) {
        await db.appSettings.put({ key: 'byokBaseUrl', value: baseUrl });
      } else {
        await db.appSettings.delete('byokBaseUrl');
      }
      if (model) {
        await db.appSettings.put({ key: 'byokModel', value: model });
      } else {
        await db.appSettings.delete('byokModel');
      }
      setHasByok(true);
      setByokFeedback({
        kind: 'ok',
        text: '已保存：AI 请求将使用个人 Key，不占用公网体验额度',
      });
    } catch {
      setByokFeedback({ kind: 'error', text: '保存失败，请重试' });
    } finally {
      setByokBusy(false);
    }
  };

  const clearByok = async () => {
    setByokBusy(true);
    try {
      await db.appSettings.bulkDelete([
        'byokApiKey',
        'byokBaseUrl',
        'byokModel',
      ]);
      setByokForm({ apiKey: '', baseUrl: '', model: '' });
      setHasByok(false);
      setByokFeedback({
        kind: 'ok',
        text: '已清除个人 Key，将继续使用公网体验额度',
      });
    } catch {
      setByokFeedback({ kind: 'error', text: '清除失败，请重试' });
    } finally {
      setByokBusy(false);
    }
  };

  const runDataAction = async () => {
    if (!confirmAction) return;
    setDataBusy(true);
    try {
      if (confirmAction === 'reset') {
        await resetToDefaultData();
        setDataNotice('已恢复默认五口示例家庭数据');
      } else {
        await clearAllData();
        setDataNotice('已清空全部档案数据');
      }
      await onMembersChanged();
      setConfirmAction(null);
    } catch {
      setDataNotice('');
      setBackupError('操作失败，请重试');
    } finally {
      setDataBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="设置"
      data-settings-drawer
    >
      <div className="max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">设置</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置"
            data-settings-close
            className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 active:bg-slate-100"
          >
            <X size={18} />
          </button>
        </div>

        <section className="mt-2 rounded-2xl bg-slate-50/80 p-3.5 ring-1 ring-slate-200/70">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <ShieldCheck size={16} className="text-teal-600" />
            加密备份与家人迁移
          </h3>
          <p className="mt-1 text-[11px] leading-5 text-slate-500">
            把家人的健康档案加密打包带走：换手机、传给家人，输入同一密码即可安全恢复。
            备份覆盖全部 11 张健康数据表（含症状、疫苗、退烧日志、复诊照片与复诊诉求），不含
            API Key 与应用设置。
          </p>
          <p className="mt-0.5 text-[10px] leading-4 text-slate-300">
            本地加密 PBKDF2 + AES-GCM · 密码 4–8 位，忘记密码将无法恢复
          </p>
          <div className="mt-3 flex gap-2">
            <select
              value={exportMemberId}
              aria-label="选择要导出的档案袋"
              onChange={(event) => setExportMemberId(event.target.value)}
              className={`${inputClass} flex-1 bg-white`}
            >
              {members.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}（{item.relation}）
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => openExportDialog('single')}
              disabled={!exportMember}
              data-backup-single
              className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-medium text-slate-700 ring-1 ring-slate-200 active:bg-slate-100 disabled:opacity-50"
            >
              <Download size={15} />
              导出该袋
            </button>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => openExportDialog('all')}
              disabled={members.length === 0}
              data-backup-all
              className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-white text-xs font-medium text-slate-700 ring-1 ring-slate-200 active:bg-slate-100 disabled:opacity-50"
            >
              <Download size={15} />
              导出全部
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              data-backup-import
              className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-dashed border-teal-300 bg-teal-50/60 text-xs font-medium text-teal-700 active:bg-teal-100"
            >
              <Upload size={15} />
              导入备份
            </button>
          </div>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            data-backup-file-input
            className="hidden"
            onChange={(event) => void handleImportFile(event)}
          />
          {cipherText && (
            <div className="mt-2 rounded-xl bg-white p-2.5 ring-1 ring-slate-200">
              <p className="text-[11px] leading-4 text-slate-500">
                已生成加密密文（{cipherText.length} 字符）。微信内可复制后用「文件传输助手」发给自己。
              </p>
              <button
                type="button"
                onClick={() => void copyCipher()}
                data-backup-copy-cipher
                className="mt-1.5 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-teal-50 text-xs font-medium text-teal-700 ring-1 ring-teal-200 active:bg-teal-100"
              >
                <Copy size={14} />
                一键复制加密密文
              </button>
            </div>
          )}
          <div className="mt-2">
            <button
              type="button"
              onClick={openPasteRestore}
              data-backup-paste-toggle
              className="flex items-center gap-1 text-[11px] font-medium text-slate-500 active:text-teal-700"
            >
              <ClipboardPaste size={13} />
              粘贴加密密文恢复
            </button>
            {wechatHint && (
              <p className="mt-1 text-[10px] leading-4 text-slate-400">
                微信内可能限制直接下载，可使用长按保存/复制密文，或点右上角在浏览器打开
              </p>
            )}
          </div>
          {backupNotice && (
            <p className="mt-2 flex items-start gap-1 text-[11px] leading-5 text-emerald-600">
              <CheckCircle2 size={13} className="mt-0.5 shrink-0" />
              {backupNotice}
            </p>
          )}
          {backupError && (
            <p className="mt-2 flex items-start gap-1 text-[11px] leading-5 text-red-600">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              {backupError}
            </p>
          )}
        </section>

        <section className="mt-3 rounded-2xl bg-slate-50/80 p-3.5 ring-1 ring-slate-200/70">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <KeyRound size={16} className="text-teal-600" />
            个人 API Key（BYOK）
          </h3>
          <p className="mt-1 text-[11px] leading-5 text-slate-500">
            {hasByok
              ? '已配置：AI 请求直连你的模型服务，不占公网额度'
              : '未配置：使用公网体验额度（每日限额）'}
            。Key 仅保存在本机，经同源代理转发，不写入任何服务器存储。
          </p>
          <Field label="API Key（必填）">
            <input
              type="password"
              value={byokForm.apiKey}
              aria-label="API Key"
              onChange={(event) => {
                setByokForm((prev) => ({ ...prev, apiKey: event.target.value }));
                setByokFeedback(null);
              }}
              placeholder="sk-…（DashScope 千问 / 火山 Ark）"
              className={`${inputClass} bg-white`}
            />
          </Field>
          <Field label="Base URL（可选，OpenAI 兼容）">
            <input
              type="url"
              value={byokForm.baseUrl}
              aria-label="Base URL"
              onChange={(event) => {
                setByokForm((prev) => ({ ...prev, baseUrl: event.target.value }));
                setByokFeedback(null);
              }}
              placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1"
              className={`${inputClass} bg-white`}
            />
          </Field>
          <Field label="模型名（可选）">
            <input
              type="text"
              value={byokForm.model}
              aria-label="模型名"
              onChange={(event) => {
                setByokForm((prev) => ({ ...prev, model: event.target.value }));
                setByokFeedback(null);
              }}
              placeholder="qwen-vl-max"
              className={`${inputClass} bg-white`}
            />
          </Field>
          {byokFeedback && (
            <p
              className={`mt-2 flex items-start gap-1 text-[11px] leading-5 ${
                byokFeedback.kind === 'ok' ? 'text-emerald-600' : 'text-red-600'
              }`}
            >
              {byokFeedback.kind === 'ok' ? (
                <CheckCircle2 size={13} className="mt-0.5 shrink-0" />
              ) : (
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              )}
              {byokFeedback.text}
            </p>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void saveByok()}
              disabled={byokBusy}
              data-byok-save
              className="flex h-11 items-center justify-center rounded-xl bg-teal-600 text-xs font-semibold text-white active:bg-teal-700 disabled:opacity-60"
            >
              {byokBusy ? '保存中…' : '保存'}
            </button>
            <button
              type="button"
              onClick={() => void clearByok()}
              disabled={byokBusy}
              data-byok-clear
              className="flex h-11 items-center justify-center rounded-xl bg-white text-xs font-semibold text-slate-700 ring-1 ring-slate-200 active:bg-slate-100 disabled:opacity-60"
            >
              清除
            </button>
          </div>
        </section>

        <section className="mt-3 rounded-2xl bg-slate-50/80 p-3.5 ring-1 ring-slate-200/70">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Trash2 size={16} className="text-slate-500" />
            数据管理
          </h3>
          <p className="mt-1 text-[11px] leading-5 text-slate-500">
            健康档案默认本地存储，规则校验与检索在本机运行；主动发起云端解读、问答或拍照识别时，按入口提示发送相应数据（含当前档案摘要与命中证据摘录）。建议先加密备份，再执行清空或恢复。
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setDataNotice('');
                setConfirmAction('reset');
              }}
              data-reset-default
              className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-white text-xs font-medium text-slate-700 ring-1 ring-slate-200 active:bg-slate-100"
            >
              <RotateCcw size={15} />
              恢复默认示例家庭数据
            </button>
            <button
              type="button"
              onClick={() => {
                setDataNotice('');
                setConfirmAction('clear');
              }}
              data-clear-all
              className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-red-50 text-xs font-medium text-red-600 ring-1 ring-red-100 active:bg-red-100"
            >
              <Trash2 size={15} />
              清空全部数据
            </button>
          </div>
          {dataNotice && (
            <p className="mt-2 flex items-start gap-1 text-[11px] leading-5 text-emerald-600">
              <CheckCircle2 size={13} className="mt-0.5 shrink-0" />
              {dataNotice}
            </p>
          )}
        </section>
      </div>

      {backupDialog && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/45 p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label={
            backupDialog.kind === 'export' ? '加密导出备份' : '解密导入备份'
          }
        >
          <div className="relative w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl">
            <button
              type="button"
              onClick={() => setBackupDialog(null)}
              aria-label="关闭备份弹层"
              className="absolute right-1.5 top-1.5 flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 active:bg-slate-100"
            >
              <X size={18} />
            </button>
            <h2 className="pr-10 text-base font-semibold text-slate-900">
              {backupDialog.kind === 'export'
                ? backupDialog.scope === 'single'
                  ? `加密导出「${exportMember?.name ?? ''}」档案袋`
                  : '加密导出全部档案袋'
                : '解密导入备份'}
            </h2>
            <p className="mt-1 break-all text-[11px] leading-5 text-slate-500">
              {backupDialog.kind === 'export'
                ? '加密后保存为 .medipouch.json，仅能在输入同一密码时恢复。'
                : `文件：${backupDialog.fileName}`}
            </p>
            <Field label="备份密码（4–8 位）">
              <input
                type="password"
                value={passphrase}
                maxLength={8}
                autoFocus
                aria-label="备份密码"
                onChange={(event) => {
                  setPassphrase(event.target.value);
                  setBackupError('');
                }}
                placeholder="请输入 4–8 位密码"
                className={inputClass}
              />
            </Field>
            {backupError && (
              <p className="mt-2 flex items-start gap-1 text-[11px] leading-5 text-red-600">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                {backupError}
              </p>
            )}
            <button
              type="button"
              onClick={() => void runBackupDialog()}
              disabled={backupBusy}
              data-backup-submit
              className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-teal-600 text-sm font-semibold text-white active:bg-teal-700 disabled:opacity-60"
            >
              {backupBusy
                ? '处理中…'
                : backupDialog.kind === 'export'
                  ? '加密并导出'
                  : '解密并导入'}
            </button>
            {backupDialog.kind === 'import' && (
              <p className="mt-2 text-center text-[10px] leading-4 text-slate-400">
                导入为非破坏合并：仅新增本机不存在的记录，不覆盖现有数据
              </p>
            )}
          </div>
        </div>
      )}

      {pasteOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/45 p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="粘贴加密密文恢复"
        >
          <div className="relative w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl">
            <button
              type="button"
              onClick={() => setPasteOpen(false)}
              aria-label="关闭粘贴密文弹层"
              className="absolute right-1.5 top-1.5 flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 active:bg-slate-100"
            >
              <X size={18} />
            </button>
            <h2 className="pr-10 text-base font-semibold text-slate-900">
              粘贴加密密文恢复
            </h2>
            <p className="mt-1 text-[11px] leading-5 text-slate-500">
              把收到的加密密文粘贴到下方，输入同一密码即可恢复（复用 PBKDF2 + AES-GCM 与 11 表条数校验）。
            </p>
            <Field label="加密密文">
              <textarea
                value={pasteText}
                onChange={(event) => setPasteText(event.target.value)}
                placeholder="粘贴完整密文 JSON"
                data-backup-paste-text
                rows={5}
                className="w-full rounded-xl bg-slate-50 px-3 py-2 text-[11px] leading-4 text-slate-700 ring-1 ring-slate-200 outline-none focus:ring-2 focus:ring-teal-500"
              />
            </Field>
            <Field label="备份密码（4–8 位）">
              <input
                type="password"
                value={passphrase}
                maxLength={8}
                aria-label="粘贴密文备份密码"
                onChange={(event) => {
                  setPassphrase(event.target.value);
                  setBackupError('');
                }}
                placeholder="请输入 4–8 位密码"
                className={inputClass}
              />
            </Field>
            {backupError && (
              <p className="mt-2 flex items-start gap-1 text-[11px] leading-5 text-red-600">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                {backupError}
              </p>
            )}
            <button
              type="button"
              onClick={() => void runPasteRestore()}
              disabled={backupBusy}
              data-backup-paste-submit
              className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-teal-600 text-sm font-semibold text-white active:bg-teal-700 disabled:opacity-60"
            >
              {backupBusy ? '处理中…' : '解密并导入'}
            </button>
          </div>
        </div>
      )}

      {confirmAction && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/45 p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label={confirmAction === 'reset' ? '确认恢复默认示例家庭数据' : '确认清空全部数据'}
        >
          <div className="relative w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl">
            <h2 className="text-base font-semibold text-slate-900">
              {confirmAction === 'reset' ? '恢复默认示例家庭数据？' : '清空全部数据？'}
            </h2>
            <p className="mt-1 text-[11px] leading-5 text-slate-500">
              {confirmAction === 'reset'
                ? '将删除现有全部档案，并恢复默认的五口三代同堂示例家庭数据（奶奶/爸爸/妈妈/宝宝/我）。此操作不可撤销。'
                : '将删除本机全部家人档案、用药、化验与就诊记录，且不再自动初始化。此操作不可撤销。'}
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="flex h-12 items-center justify-center rounded-2xl bg-slate-100 text-sm font-semibold text-slate-700 active:bg-slate-200"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void runDataAction()}
                disabled={dataBusy}
                data-confirm-data-action
                className="flex h-12 items-center justify-center rounded-2xl bg-red-600 text-sm font-semibold text-white active:bg-red-700 disabled:opacity-60"
              >
                {dataBusy ? '处理中…' : '确认执行'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}