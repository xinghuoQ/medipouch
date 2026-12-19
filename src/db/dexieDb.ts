import Dexie, { type EntityTable } from 'dexie';
import type {
  FeverMedLog,
  FollowUpDraftRecord,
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

export interface AppSetting {
  key: string;
  value: string;
}

export class MediPouchDb extends Dexie {
  members!: EntityTable<MemberPouch, 'id'>;
  visits!: EntityTable<VisitRecord, 'id'>;
  labRecords!: EntityTable<LabRecord, 'id'>;
  medications!: EntityTable<MedicationRecord, 'id'>;
  vitals!: EntityTable<VitalRecord, 'id'>;
  symptoms!: EntityTable<SymptomRecord, 'id'>;
  vaccines!: EntityTable<VaccineRecord, 'id'>;
  feverMedLogs!: EntityTable<FeverMedLog, 'id'>;
  followUpPhotos!: EntityTable<FollowUpPhoto, 'id'>;
  medReconciliations!: EntityTable<MedReconciliationRecord, 'id'>;
  followUpDrafts!: EntityTable<FollowUpDraftRecord, 'memberId'>;
  appSettings!: EntityTable<AppSetting, 'key'>;

  constructor() {
    super('medipouch');
    this.version(1).stores({
      members: 'id, name, relation, themeColor',
      visits: 'id, memberId, visitDate',
      labRecords: 'id, memberId, testDate',
      medications: 'id, memberId, scheduleType',
      vitals: 'id, memberId, measuredAt, type',
      appSettings: 'key',
    });
    // V3：新增症状/疫苗/退烧用药表；旧成员无损补默认手术/输血史数组
    this.version(2)
      .stores({
        symptoms: 'id, memberId, recordedAt',
        vaccines: 'id, memberId, dueDate, status',
        feverMedLogs: 'id, memberId, medClass, takenAt',
      })
      .upgrade((tx) =>
        tx
          .table<MemberPouch>('members')
          .toCollection()
          .modify((member) => {
            member.surgeries ??= [];
            member.transfusions ??= [];
          }),
      );
    // V4：三阶段复诊照片表；用药记录新增可选 course/efficacyNote/sourceType（向后兼容，无需迁移）
    this.version(3).stores({
      followUpPhotos: 'id, memberId, stage, takenDate',
    });
    // V6-M1：医保购药对账表（仅建表，M2 才写入；已有数据无损）
    this.version(4).stores({
      medReconciliations: 'id, memberId, activeRecordId, purchaseRecordId, activeIngredient',
    });
    // P0-4：复诊诉求草稿表（此前仅存组件内存，刷新/切成员即丢，且不进备份）
    this.version(5).stores({
      followUpDrafts: 'memberId',
    });
  }
}

export const db = new MediPouchDb();
