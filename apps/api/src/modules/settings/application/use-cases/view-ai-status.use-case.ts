import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_VIEW } from '../../contracts/permissions';
import { ACCESS_DENIED, adminOf, type SettingsFailure } from '../failure';

/**
 * What the Settings > AI page shows next to the section's values (handoff 84): whether the
 * server's kill switch is set and which model keys are set (never a key), whether each approved
 * model and route can be called in the Market now and why not, where each route processes data, each AI capability's status, and what AI
 * has cost today and this month, in US micro-dollars. Numbers and codes only.
 */
export interface AiStatus {
  readonly killSwitch: boolean;
  readonly keys: Readonly<Record<string, boolean>>;
  readonly models: readonly { readonly family: string; readonly problem: string | null }[];
  /**
   * Every approved route (package 85): its provider, route kind and model, where it processes
   * the data and whether that is in the Market's regions, and why it cannot be called now.
   */
  readonly routes: readonly {
    readonly id: string;
    readonly provider: string;
    readonly route: string;
    readonly family: string;
    readonly model: string;
    readonly location: string;
    readonly inMarketRegion: boolean;
    readonly problem: string | null;
  }[];
  readonly capabilities: readonly {
    readonly id: string;
    readonly dataCategories: readonly string[];
    readonly on: boolean;
    readonly reason: string | null;
  }[];
  readonly spend: {
    readonly marketDayMicroUsd: number;
    readonly marketMonthMicroUsd: number;
    readonly capabilityDayMicroUsd: Readonly<Record<string, number>>;
  };
}

/** The port the use case reads the AI gateway through (bound in infrastructure/settings-ai.ts). */
export interface AiStatusReader {
  /** Throws when the status cannot be read. */
  read(context: CallContext): Promise<AiStatus>;
}

export const AI_STATUS_READER = Symbol('AI_STATUS_READER');

export const AI_STATUS_UNAVAILABLE: SettingsFailure = {
  code: 'settings.ai-status-unavailable',
  message: 'The AI status cannot be read now',
};

/** The Settings > AI status. Rule `permissions [settings.market.view]`, admins only. */
export class ViewAiStatus extends UseCase<Record<string, never>, AiStatus, SettingsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-ai-status',
    rule: { kind: 'permissions', allOf: [SETTINGS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly reader: AiStatusReader,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<AiStatus, SettingsFailure>> {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    try {
      return ok(await this.reader.read(context));
    } catch {
      return err(AI_STATUS_UNAVAILABLE);
    }
  }
}
