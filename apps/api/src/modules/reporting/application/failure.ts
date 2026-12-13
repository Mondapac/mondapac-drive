/** A refused reporting request: a stable code API clients match on, and a message for people. */
export interface ReportingFailure {
  readonly code: string;
  readonly message: string;
}

export const ACCESS_DENIED: ReportingFailure = Object.freeze({
  code: 'access.denied',
  message: 'Not allowed',
});

export const TOO_MANY_ROWS: ReportingFailure = Object.freeze({
  code: 'report.too-many-rows',
  message: 'Too many deliveries for one report: choose a shorter period or one service area',
});

export const periodRefused = (code: string): ReportingFailure =>
  Object.freeze({
    code,
    message:
      code === 'report.period-too-long'
        ? 'A report covers at most 92 days'
        : 'The period must start on or before its end, not in the future and at most two years ago',
  });
