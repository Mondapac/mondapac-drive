import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { MarketSettingsView, SettingChangeRepository } from './ports';

/** Everything a settings use case may use; each use case takes the whole set. */
export interface SettingsDependencies {
  readonly changes: SettingChangeRepository;
  readonly view: MarketSettingsView;
  readonly unitOfWork: UnitOfWork;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}
