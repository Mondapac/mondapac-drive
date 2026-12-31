import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { DEVICE_REPORT } from '../../contracts/permissions';
import { IntegrityDomainError } from '../../domain/errors';
import {
  accountSharing,
  deviceTampered,
  mockLocation,
  sharedDevice,
  type Finding,
} from '../../domain/signals';
import { courierOf } from '../callers';
import type { IntegrityDependencies } from '../dependencies';
import { ACCESS_DENIED, refusingBrokenRules, type IntegrityFailure } from '../failure';
import { raise } from '../raise';

/** An app install id: the random UUID the courier app made at its first start. */
const INSTALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Most mock readings one report may claim: a bound against a broken client. */
export const MAX_MOCK_READINGS = 10_000;

export interface DeviceReportInput {
  readonly installId: string;
  readonly mockReadings: number;
  readonly tampered: boolean;
}

/** What the courier app learns back: whether deliveries must be proved with a photo. */
export interface CourierIntegrity {
  readonly photoProofRequired: boolean;
}

/**
 * The courier app reports its install, the mock-location readings it saw since its last report
 * and the root/jailbreak hint. The install id is kept only as a keyed hash. One `device`
 * observation per courier and install an hour is kept; the detectors then look for mock
 * locations, a tampered device, an install shared by couriers and a courier on too many
 * installs. Rule `permissions [integrity.device.report]`, couriers only: the courier is always
 * the session's account.
 */
export class ReportDevice extends UseCase<DeviceReportInput, CourierIntegrity, IntegrityFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'integrity.report-device',
    rule: { kind: 'permissions', allOf: [DEVICE_REPORT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IntegrityDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DeviceReportInput,
  ): Promise<Result<CourierIntegrity, IntegrityFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const deps = this.deps;
    return refusingBrokenRules(async () => {
      const installId = input.installId.toLowerCase();
      if (!INSTALL_ID.test(installId)) {
        throw new IntegrityDomainError('validation.failed', 'installId must be a UUID');
      }
      if (
        !Number.isSafeInteger(input.mockReadings) ||
        input.mockReadings < 0 ||
        input.mockReadings > MAX_MOCK_READINGS
      ) {
        throw new IntegrityDomainError('validation.failed', 'mockReadings out of range');
      }
      const settings = deps.settings.get(market.marketId);
      const deviceKey = deps.keys.device(market.marketId, installId);
      return deps.unitOfWork.run<CourierIntegrity, IntegrityFailure>(market, async () => {
        const now = deps.clock.now();
        const lastHour = now.subtract({ hours: 1 });
        const seen = await deps.store.countObservations(market, 'device', lastHour, {
          courierId,
          key: deviceKey,
        });
        if (seen === 0) {
          await deps.store.addObservation(market, {
            kind: 'device',
            courierId,
            key: deviceKey,
            deliveryId: null,
            at: now,
          });
        }
        const since = now.subtract({ hours: settings.deviceWindowHours });
        const couriers = await deps.store.distinctCouriers(market, 'device', deviceKey, since);
        const devices = await deps.store.distinctKeys(market, 'device', courierId, since);
        const report = { mockReadings: input.mockReadings, tampered: input.tampered };
        const findings = [
          mockLocation(settings, report, deviceKey),
          deviceTampered(report, deviceKey),
          sharedDevice(settings, couriers, deviceKey),
          accountSharing(settings, devices, courierId),
        ].filter((finding): finding is Finding => finding !== undefined);
        for (const finding of findings) {
          await raise(deps, market, settings, courierId, finding, now);
        }
        return ok({
          photoProofRequired: await deps.store.photoProofRequired(market, courierId, now),
        });
      });
    });
  }
}

/**
 * Whether the signed-in courier must prove deliveries with a photo (a reviewer's
 * `require-photo`). Rule `permissions [integrity.device.report]`, couriers only. Delivery asks it
 * with the courier's own context before a step is recorded, and then refuses a PIN.
 */
export class MyIntegrity extends UseCase<
  Record<string, never>,
  CourierIntegrity,
  IntegrityFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'integrity.my-integrity',
    rule: { kind: 'permissions', allOf: [DEVICE_REPORT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IntegrityDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<CourierIntegrity, IntegrityFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async () =>
        ok({
          photoProofRequired: await this.deps.store.photoProofRequired(
            market,
            courierId,
            this.deps.clock.now(),
          ),
        }),
      { readOnly: true },
    );
  }
}
