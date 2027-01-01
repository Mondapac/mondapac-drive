import { Module, type DynamicModule, type Type } from '@nestjs/common';

/**
 * Makes the merchant API policy global (package 104): `app.module.ts` passes the module that
 * provides and exports `API_KEY_POLICY` (merchant-api's), like `AuthzModule.register`, so
 * `platform/` imports no module and the routes of delivery and notifications can guard with it
 * without importing merchant-api.
 */
@Module({})
export class ApiKeyPolicyModule {
  static register(provider: Type): DynamicModule {
    return {
      module: ApiKeyPolicyModule,
      global: true,
      imports: [provider],
      // The module exports only API_KEY_POLICY; re-exporting it makes that token global.
      exports: [provider],
    };
  }
}
