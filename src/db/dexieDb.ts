import Dexie, { type EntityTable } from 'dexie';
import type {
  LabRecord,
  MedicationRecord,
  MemberPouch,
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
  }
}

export const db = new MediPouchDb();
