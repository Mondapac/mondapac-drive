// The Market's safety settings as the module reads them (config `safety`, Settings > Courier
// safety). Read on every use: an admin's change applies without a restart.

export type FeatureState = 'off' | 'shadow' | 'on';

export interface SafetySettings {
  readonly timeZone: string;
  readonly emergency: {
    readonly enabled: boolean;
    readonly dialNumber: string;
    readonly heartbeatSeconds: number;
    readonly onCallEmails: readonly string[];
  };
  readonly checkIn: {
    readonly state: FeatureState;
    readonly nightStart: string;
    readonly nightEnd: string;
    readonly intervalMinutes: number;
    readonly graceMinutes: number;
    readonly flaggedPlaces: boolean;
  };
  readonly reports: {
    readonly enabled: boolean;
    readonly avoidDays: number;
    readonly avoidRadiusMetres: number;
    readonly avoidMode: 'last' | 'exclude';
    readonly flagDays: number;
    readonly flagRadiusMetres: number;
  };
  readonly zones: {
    readonly enabled: boolean;
    readonly maxHours: number;
    readonly noticeRadiusMetres: number;
  };
  readonly longStop: {
    readonly state: FeatureState;
    readonly stillMinutes: number;
    readonly stillRadiusMetres: number;
    readonly stopRadiusMetres: number;
    readonly answerMinutes: number;
  };
  readonly nightDrop: { readonly enabled: boolean; readonly text: string };
  readonly positionRetentionHours: number;
  /** The sender of the on-call mail (the Market's mail sender). */
  readonly mailFrom: { readonly address: string; readonly name: string } | null;
}
