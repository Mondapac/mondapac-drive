import { Global, Module } from '@nestjs/common';
import type { Clock } from '@mondapac-drive/shared-kernel';
import { CLOCK } from '../clock/clock.module';
import type { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { DiskObjectStore, UnconfiguredObjectStore } from './disk-object-store';
import { OBJECT_STORE, type ObjectStore } from './object-store';
import { objectStoreChoice } from './object-store-config';
import { S3ObjectStore } from './s3-object-store';

/**
 * Chooses the adapter from the configuration (object-store-config.ts): the S3-compatible store
 * when `OBJECT_STORE_BUCKET` is set, the local disk stand-in for `OBJECT_STORE_DIR` (refused in
 * production), otherwise none. A wrong setting stops the process at start.
 */
export function objectStoreFor(
  config: AppConfig,
  clock: Clock,
  env: Readonly<Record<string, string | undefined>> = process.env,
): ObjectStore {
  const choice = objectStoreChoice(env, config);
  switch (choice.kind) {
    case 'none':
      return new UnconfiguredObjectStore();
    case 'disk':
      return new DiskObjectStore(choice.dir);
    case 's3':
      return new S3ObjectStore(choice.config, clock);
  }
}

/** Global: exports the port's token only. */
@Global()
@Module({
  providers: [
    {
      provide: OBJECT_STORE,
      inject: [APP_CONFIG, CLOCK],
      useFactory: (config: AppConfig, clock: Clock) => objectStoreFor(config, clock),
    },
  ],
  exports: [OBJECT_STORE],
})
export class StorageModule {}
