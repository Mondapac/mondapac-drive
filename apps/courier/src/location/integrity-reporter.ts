import { courierApi } from '../api';
import { systemClock } from '../platform/clock/clock';
import { secureStorage } from '../session/secure-storage';
import { IntegrityReporter } from './integrity';

/**
 * The app's one reporter. There is no root or jailbreak check in the app yet (it needs a native
 * module), so the hint is false; the mocked-fix count and the install id are reported.
 */
export const integrityReporter = new IntegrityReporter({
  api: courierApi,
  store: secureStorage,
  clock: systemClock,
  tampered: () => Promise.resolve(false),
});
