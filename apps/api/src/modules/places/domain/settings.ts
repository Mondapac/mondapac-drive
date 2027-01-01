/** The Market's `places` settings (Settings > Places), as the rules read them. */
export interface PlacesSettings {
  readonly autoArrival: {
    readonly mode: 'off' | 'shadow' | 'on';
    readonly radiusMetres: number;
    readonly dwellSeconds: number;
    readonly maxAccuracyMetres: number;
    readonly undoSeconds: number;
  };
  readonly notes: {
    readonly enabled: boolean;
    readonly accessCodes: boolean;
    readonly retentionDays: number;
    readonly maxLength: number;
    readonly maxPerCourierPerDay: number;
    readonly maxPerPlace: number;
  };
  readonly learnedPin: {
    readonly enabled: boolean;
    readonly minSamples: number;
    readonly maxSamples: number;
    readonly maxShiftMetres: number;
  };
  readonly lowConfidence: {
    readonly warn: boolean;
    readonly pinGapMetres: number;
  };
}
