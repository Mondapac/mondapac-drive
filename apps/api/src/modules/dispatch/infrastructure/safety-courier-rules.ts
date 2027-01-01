import type { CallContext, GeoPoint } from '@mondapac-drive/shared-kernel';
import type { ReadDispatchSafety } from '../../safety';
import type { CourierSafetyRules, JobSafety } from '../application/courier-safety';

/** {@link CourierSafetyRules} over safety's `ReadDispatchSafety` (system actor). Throws on a refusal. */
export class SafetyCourierRules implements CourierSafetyRules {
  constructor(private readonly read: ReadDispatchSafety) {}

  async forJob(
    context: CallContext,
    input: { readonly serviceAreaCode: string; readonly points: readonly GeoPoint[] },
  ): Promise<JobSafety> {
    const result = await this.read.execute(context, input);
    if (!result.ok) throw new Error(`safety read refused: ${result.error.code}`);
    return result.value;
  }
}
