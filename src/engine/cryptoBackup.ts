import type { EntityTable } from 'dexie';
import { db } from '../db/dexieDb';
import type {
  FeverMedLog,
  FollowUpPhoto,
  LabRecord,
  MedicationRecord,
  MedReconciliationRecord,
  MemberPouch,
  SymptomRecord,
  VaccineRecord,
  VisitRecord,
  VitalRecord,
} from '../types';

const BACKUP_FORMAT = 'medipouch-backup';
const BUNDLE_FORMAT = 'medipouch-bundle';
const PBKDF2_ITERATIONS = 150_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

/** V6-M1：备份覆盖全部 10 张健康数据表；旧版 5 表备份导入时新表按空处理（向后兼容）。 */
export interface BackupBundle {
  members: MemberPouch[];
  visits: VisitRecord[];
  labRecords: LabRecord[];
  medications: MedicationRecord[];
  vitals: VitalRecord[];
  symptoms: SymptomRecord[];
  vaccines: VaccineRecord[];
  feverMedLogs: FeverMedLog[];
  followUpPhotos: FollowUpPhoto[];
  medReconciliations: MedReconciliationRecord[];
}

interface BackupEnvelope {
  format: typeof BACKUP_FORMAT;
  version: 1;
  scope: 'single' | 'all';
  createdAt: string;
  kdf: {
    name: 'PBKDF2';
    hash: 'SHA-256';
    iterations: number;
    salt: string;
  };
  cipher: {
    name: 'AES-GCM';
    iv: string;
  };
  data: string;
}

export interface BackupImportResult {
  scope: 'single' | 'all';
  createdAt: string;
  added: number;
  skipped: number;
}

/** 备份密码约束：4–8 位（导出与导入共用同一校验）。 */
export function validateBackupPassphrase(passphrase: string): string | null {
  if (passphrase.length < 4 || passphrase.length > 8) {
    return '备份密码需为 4–8 个字符';
  }
  return null;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function deriveKey(
  passphrase: string,
  salt: Uint8Array,
): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function collectBundle(memberId?: string): Promise<BackupBundle> {
  if (memberId) {
    const member = await db.members.get(memberId);
    if (!member) throw new Error('未找到要备份的档案袋');
    const byMember = <T extends { id: string }>(table: EntityTable<T, 'id'>) =>
      table.where('memberId').equals(memberId).toArray();
    const [
      visits,
      labRecords,
      medications,
      vitals,
      symptoms,
      vaccines,
      feverMedLogs,
      followUpPhotos,
      medReconciliations,
    ] = await Promise.all([
      byMember<VisitRecord>(db.visits),
      byMember<LabRecord>(db.labRecords),
      byMember<MedicationRecord>(db.medications),
      byMember<VitalRecord>(db.vitals),
      byMember<SymptomRecord>(db.symptoms),
      byMember<VaccineRecord>(db.vaccines),
      byMember<FeverMedLog>(db.feverMedLogs),
      byMember<FollowUpPhoto>(db.followUpPhotos),
      byMember<MedReconciliationRecord>(db.medReconciliations),
    ]);
    return {
      members: [member],
      visits,
      labRecords,
      medications,
      vitals,
      symptoms,
      vaccines,
      feverMedLogs,
      followUpPhotos,
      medReconciliations,
    };
  }

  const [
    members,
    visits,
    labRecords,
    medications,
    vitals,
    symptoms,
    vaccines,
    feverMedLogs,
    followUpPhotos,
    medReconciliations,
  ] = await Promise.all([
    db.members.toArray(),
    db.visits.toArray(),
    db.labRecords.toArray(),
    db.medications.toArray(),
    db.vitals.toArray(),
    db.symptoms.toArray(),
    db.vaccines.toArray(),
    db.feverMedLogs.toArray(),
    db.followUpPhotos.toArray(),
    db.medReconciliations.toArray(),
  ]);
  return {
    members,
    visits,
    labRecords,
    medications,
    vitals,
    symptoms,
    vaccines,
    feverMedLogs,
    followUpPhotos,
    medReconciliations,
  };
}

async function encryptBundle(
  scope: 'single' | 'all',
  bundle: BackupBundle,
  passphrase: string,
): Promise<string> {
  const passError = validateBackupPassphrase(passphrase);
  if (passError) throw new Error(passError);

  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveKey(passphrase, salt);
  const plaintext = new TextEncoder().encode(
    JSON.stringify({ format: BUNDLE_FORMAT, version: 1, ...bundle }),
  );
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintext,
  );

  const envelope: BackupEnvelope = {
    format: BACKUP_FORMAT,
    version: 1,
    scope,
    createdAt: new Date().toISOString(),
    kdf: {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations: PBKDF2_ITERATIONS,
      salt: bytesToBase64(salt),
    },
    cipher: { name: 'AES-GCM', iv: bytesToBase64(iv) },
    data: bytesToBase64(new Uint8Array(ciphertext)),
  };
  return JSON.stringify(envelope, null, 2);
}

/** 导出单个档案袋（成员 + 全部 10 张健康数据表的关联记录）。 */
export async function exportSinglePouchBackup(
  memberId: string,
  passphrase: string,
): Promise<string> {
  const bundle = await collectBundle(memberId);
  return encryptBundle('single', bundle, passphrase);
}

/** 导出全部档案袋（不含 appSettings，避免备份 BYOK 密钥与设备标识）。 */
export async function exportAllPouchesBackup(
  passphrase: string,
): Promise<string> {
  const bundle = await collectBundle();
  return encryptBundle('all', bundle, passphrase);
}

function parseEnvelope(json: string): BackupEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('备份文件格式不正确，请选择本应用导出的 .medipouch.json 文件');
  }
  const candidate = parsed as {
    format?: unknown;
    version?: unknown;
    data?: unknown;
    kdf?: { salt?: unknown };
    cipher?: { iv?: unknown };
  };
  if (
    !candidate ||
    candidate.format !== BACKUP_FORMAT ||
    candidate.version !== 1 ||
    typeof candidate.data !== 'string' ||
    typeof candidate.kdf?.salt !== 'string' ||
    typeof candidate.cipher?.iv !== 'string'
  ) {
    throw new Error('备份文件格式不正确，请选择本应用导出的 .medipouch.json 文件');
  }
  return parsed as BackupEnvelope;
}

function filterRows<T extends { id: string }>(value: unknown): T[] {
  if (!Array.isArray(value)) return [];
  const rows = value.filter((row): row is T => {
    if (!row || typeof row !== 'object') return false;
    const id = (row as { id?: unknown }).id;
    return typeof id === 'string' && id.length > 0;
  });
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}

function readBundle(value: unknown): BackupBundle {
  const source = value as {
    members?: unknown;
    visits?: unknown;
    labRecords?: unknown;
    medications?: unknown;
    vitals?: unknown;
    symptoms?: unknown;
    vaccines?: unknown;
    feverMedLogs?: unknown;
    followUpPhotos?: unknown;
    medReconciliations?: unknown;
  };
  const members = filterRows<MemberPouch>(source.members).filter(
    (member) =>
      typeof member.name === 'string' &&
      typeof member.birthYear === 'number' &&
      Array.isArray(member.allergies) &&
      Array.isArray(member.chronicConditions),
  );
  const memberIds = new Set(members.map((member) => member.id));
  const byMember = <T extends { id: string; memberId: string }>(
    rows: unknown,
  ): T[] => filterRows<T>(rows).filter((row) => memberIds.has(row.memberId));

  return {
    members,
    visits: byMember<VisitRecord>(source.visits),
    labRecords: byMember<LabRecord>(source.labRecords),
    medications: byMember<MedicationRecord>(source.medications),
    vitals: byMember<VitalRecord>(source.vitals),
    // 旧版备份无以下字段 → filterRows 对 undefined 返回 []，天然兼容
    symptoms: byMember<SymptomRecord>(source.symptoms),
    vaccines: byMember<VaccineRecord>(source.vaccines),
    feverMedLogs: byMember<FeverMedLog>(source.feverMedLogs),
    followUpPhotos: byMember<FollowUpPhoto>(source.followUpPhotos),
    medReconciliations: byMember<MedReconciliationRecord>(
      source.medReconciliations,
    ),
  };
}

interface MergeResult {
  added: number;
  skipped: number;
}

/** 非破坏合并：仅插入本机不存在的 id，绝不覆盖或删除现有记录。 */
async function mergeRows<T extends { id: string }>(
  rows: T[],
  loadExisting: (ids: string[]) => Promise<(T | undefined)[]>,
  insertMany: (items: T[]) => Promise<unknown>,
): Promise<MergeResult> {
  if (rows.length === 0) return { added: 0, skipped: 0 };
  const existing = await loadExisting(rows.map((row) => row.id));
  const missing = rows.filter((_, index) => existing[index] == null);
  if (missing.length > 0) await insertMany(missing);
  return { added: missing.length, skipped: rows.length - missing.length };
}

/** 解密并合并备份；密码错误 / 文件损坏均抛出显式中文错误。 */
export async function importBackup(
  json: string,
  passphrase: string,
): Promise<BackupImportResult> {
  const passError = validateBackupPassphrase(passphrase);
  if (passError) throw new Error(passError);

  const envelope = parseEnvelope(json);
  const key = await deriveKey(passphrase, base64ToBytes(envelope.kdf.salt));

  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(envelope.cipher.iv) as BufferSource },
      key,
      base64ToBytes(envelope.data) as BufferSource,
    );
  } catch {
    throw new Error('备份密码错误或文件已损坏，请重新输入');
  }

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(plaintext));
  } catch {
    throw new Error('备份内容解析失败，文件可能已损坏');
  }
  const bundle = readBundle(payload);
  if (bundle.members.length === 0) {
    throw new Error('备份中未找到可恢复的档案袋数据');
  }

  return db.transaction(
    'rw',
    [
      db.members,
      db.visits,
      db.labRecords,
      db.medications,
      db.vitals,
      db.symptoms,
      db.vaccines,
      db.feverMedLogs,
      db.followUpPhotos,
      db.medReconciliations,
    ],
    async () => {
      const members = await mergeRows(
        bundle.members,
        (ids) => db.members.bulkGet(ids),
        (items) => db.members.bulkAdd(items),
      );
      const visits = await mergeRows(
        bundle.visits,
        (ids) => db.visits.bulkGet(ids),
        (items) => db.visits.bulkAdd(items),
      );
      const labRecords = await mergeRows(
        bundle.labRecords,
        (ids) => db.labRecords.bulkGet(ids),
        (items) => db.labRecords.bulkAdd(items),
      );
      const medications = await mergeRows(
        bundle.medications,
        (ids) => db.medications.bulkGet(ids),
        (items) => db.medications.bulkAdd(items),
      );
      const vitals = await mergeRows(
        bundle.vitals,
        (ids) => db.vitals.bulkGet(ids),
        (items) => db.vitals.bulkAdd(items),
      );
      const symptoms = await mergeRows(
        bundle.symptoms,
        (ids) => db.symptoms.bulkGet(ids),
        (items) => db.symptoms.bulkAdd(items),
      );
      const vaccines = await mergeRows(
        bundle.vaccines,
        (ids) => db.vaccines.bulkGet(ids),
        (items) => db.vaccines.bulkAdd(items),
      );
      const feverMedLogs = await mergeRows(
        bundle.feverMedLogs,
        (ids) => db.feverMedLogs.bulkGet(ids),
        (items) => db.feverMedLogs.bulkAdd(items),
      );
      const followUpPhotos = await mergeRows(
        bundle.followUpPhotos,
        (ids) => db.followUpPhotos.bulkGet(ids),
        (items) => db.followUpPhotos.bulkAdd(items),
      );
      const medReconciliations = await mergeRows(
        bundle.medReconciliations,
        (ids) => db.medReconciliations.bulkGet(ids),
        (items) => db.medReconciliations.bulkAdd(items),
      );
      const parts = [
        members,
        visits,
        labRecords,
        medications,
        vitals,
        symptoms,
        vaccines,
        feverMedLogs,
        followUpPhotos,
        medReconciliations,
      ];
      return {
        scope: envelope.scope,
        createdAt: envelope.createdAt,
        added: parts.reduce((sum, part) => sum + part.added, 0),
        skipped: parts.reduce((sum, part) => sum + part.skipped, 0),
      };
    },
  );
}
