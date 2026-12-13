/** A refused reporting request: a stable code API clients match on, and a message for people. */
export interface ReportingFailure {
  readonly code: string;
  readonly message: string;
}

export const ACCESS_DENIED: ReportingFailure = Object.freeze({
  code: 'access.denied',
  message: 'Not allowed',
});

export const periodRefused = (code: string): ReportingFailure =>
  Object.freeze({
    code,
    message:
      code === 'report.period-too-long'
        ? 'A report covers at most 92 days'
        : 'The period must start on or before its end and not in the future',
  });
