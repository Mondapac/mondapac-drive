import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  CommunicationsRepository,
  CommunicationsSecrets,
  CommunicationsSettingsProvider,
  DeliveryContactReader,
  MaskedVoice,
  PostLimiter,
  RecipientLinks,
  WebhookVerifier,
} from './ports';

/** Everything a communications use case may use; each use case takes the whole set. */
export interface CommunicationsDependencies {
  readonly repository: CommunicationsRepository;
  readonly contacts: DeliveryContactReader;
  readonly links: RecipientLinks;
  readonly voice: MaskedVoice;
  readonly webhooks: WebhookVerifier;
  readonly secrets: CommunicationsSecrets;
  readonly settings: CommunicationsSettingsProvider;
  readonly limiter: PostLimiter;
  readonly unitOfWork: UnitOfWork;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}
