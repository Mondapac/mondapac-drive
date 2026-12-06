import { Global, Module } from '@nestjs/common';
import type { Clock } from '@mondapac-drive/shared-kernel';
import { CLOCK } from '../clock/clock.module';
import type { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { KEY_WRAPPER, type KeyWrapper } from './key-wrapper';
import { keyManagementFrom, type KeyManagement } from './key-management';
import { NodeSubjectKeyService } from './node-subject-key-service';
import { STACK_SECRETS } from './stack-secrets';
import { SUBJECT_KEY_SERVICE } from './subject-key-service';
import { SUBJECT_KEY_STORE, type SubjectKeyStore } from './subject-key-store';

/** Nest token of the {@link KeyManagement} in use; bound here and not exported. */
export const KEY_MANAGEMENT = Symbol('KEY_MANAGEMENT');

/**
 * Subject keys (platform-foundations design 4, row 13) and the stack secrets. Global; exports
 * the service and the stack secrets only. The store comes from the persistence module, which
 * implements it, and is bound here and nowhere else; neither it nor the wrapper is exported.
 * `KEY_MANAGEMENT` picks the wrapping key (sealed root key or AWS KMS); unset, the local
 * stand-ins refuse production, so a production start fails here rather than run with a key that
 * protects nothing.
 */
@Global()
@Module({
  providers: [
    PersistenceModule.subjectKeyStore(),
    {
      provide: KEY_MANAGEMENT,
      inject: [APP_CONFIG, CLOCK],
      useFactory: (config: AppConfig, clock: Clock): KeyManagement =>
        keyManagementFrom(process.env, config, clock),
    },
    {
      provide: KEY_WRAPPER,
      inject: [KEY_MANAGEMENT],
      useFactory: (keys: KeyManagement): KeyWrapper => keys.wrapper,
    },
    {
      provide: SUBJECT_KEY_SERVICE,
      inject: [SUBJECT_KEY_STORE, KEY_WRAPPER, CLOCK],
      useFactory: (store: SubjectKeyStore, wrapper: KeyWrapper, clock: Clock) =>
        new NodeSubjectKeyService(store, wrapper, clock),
    },
    {
      provide: STACK_SECRETS,
      inject: [KEY_MANAGEMENT],
      useFactory: (keys: KeyManagement) => keys.stackSecrets(),
    },
  ],
  exports: [SUBJECT_KEY_SERVICE, STACK_SECRETS],
})
export class SubjectKeysModule {}
