import { useEffect, useState } from 'react';
import { Delete, LockKeyhole, X } from 'lucide-react';

/** SHA-256 十六进制摘要（用于 4 位 PIN 本地校验） */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

interface PinModalProps {
  open: boolean;
  memberName: string;
  pinHash: string;
  /** 演示档案提示「演示密码 1234」 */
  demoHint?: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

const KEY_ROWS: string[][] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['', '0', 'back'],
];

export default function PinModal({
  open,
  memberName,
  pinHash,
  demoHint,
  onClose,
  onSuccess,
}: PinModalProps) {
  const [digits, setDigits] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!open) {
      setDigits('');
      setError('');
      setChecking(false);
    }
  }, [open]);

  if (!open) return null;

  const verify = async (pin: string) => {
    setChecking(true);
    try {
      const hash = await sha256Hex(pin);
      if (hash === pinHash) {
        onSuccess();
      } else {
        setError('密码不正确，请重试');
        setDigits('');
      }
    } catch {
      setError('当前环境无法完成加密校验');
      setDigits('');
    } finally {
      setChecking(false);
    }
  };

  const pressDigit = (digit: string) => {
    if (checking || digits.length >= 4) return;
    const next = digits + digit;
    setDigits(next);
    setError('');
    if (next.length === 4) void verify(next);
  };

  const pressBackspace = () => {
    if (checking) return;
    setError('');
    setDigits((prev) => prev.slice(0, -1));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={`输入 PIN 解锁${memberName}的档案袋`}
    >
      <div className="relative w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭 PIN 输入"
          className="absolute right-1.5 top-1.5 flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 active:bg-slate-100"
        >
          <X size={18} />
        </button>

        <div className="flex flex-col items-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-600">
            <LockKeyhole size={22} />
          </span>
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            解锁「{memberName}」
          </h2>
          <p className="mt-1 text-[11px] text-slate-400">
            4 位数字密码仅保存在本机，不会上传
          </p>
        </div>

        <div className="mt-5 flex items-center justify-center gap-3" aria-live="polite">
          {[0, 1, 2, 3].map((index) => (
            <span
              key={index}
              className={`h-3.5 w-3.5 rounded-full transition-colors ${
                index < digits.length ? 'bg-teal-600' : 'bg-slate-200'
              }`}
            />
          ))}
        </div>
        <p className={`mt-2 h-4 text-center text-xs ${error ? 'text-red-500' : 'text-slate-400'}`}>
          {error || (checking ? '正在校验…' : '\u00a0')}
        </p>

        <div className="mt-3 grid grid-cols-3 gap-2">
          {KEY_ROWS.flat().map((key, index) => {
            if (key === '') return <span key={`empty-${index}`} />;
            if (key === 'back') {
              return (
                <button
                  key="back"
                  type="button"
                  onClick={pressBackspace}
                  aria-label="删除一位"
                  className="flex h-12 items-center justify-center rounded-2xl bg-slate-50 text-slate-500 active:bg-slate-200"
                >
                  <Delete size={19} />
                </button>
              );
            }
            return (
              <button
                key={key}
                type="button"
                onClick={() => pressDigit(key)}
                className="h-12 rounded-2xl bg-slate-50 text-lg font-semibold text-slate-800 active:bg-slate-200"
              >
                {key}
              </button>
            );
          })}
        </div>

        {demoHint && (
          <p className="mt-3 text-center text-[11px] text-slate-400">演示密码 1234</p>
        )}
      </div>
    </div>
  );
}
