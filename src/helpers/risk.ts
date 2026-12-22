/** Account risk status: the typed answer and the explicit "not supported" error. */

/**
 * The integration behind this account does not provide the requested feature
 * (API answer `422 FEATURE_NOT_SUPPORTED`), e.g. account risk status on a broker
 * that does not report it. An explicit answer, never an empty or "normal" result.
 */
export class FeatureNotSupportedError extends Error {
  readonly code = 'FEATURE_NOT_SUPPORTED' as const;

  constructor(
    message: string,
    readonly info: {
      feature?: string | undefined;
      supportLevel?: string | undefined;
      notes?: string | undefined;
      accountId?: string | undefined;
      traceId?: string | undefined;
      error?: Record<string, unknown> | undefined;
    } = {}
  ) {
    super(message);
    this.name = 'FeatureNotSupportedError';
  }
}

/** Broker-reported risk / trading-restriction state for an account. */
export interface AccountRiskStatus {
  accountId: string;
  supportLevel: 'supported' | 'partial';
  supportNotes: string;
  /** `unknown` until the broker has reported a state; never `normal` by default. */
  status: 'normal' | 'restricted' | 'close_only' | 'liquidating' | 'blocked' | 'unknown';
  tradingAllowed: boolean | null;
  restrictions: string[];
  brokerStatus: string | null;
  reason: string | null;
  effectiveAt: string | null;
  observedAt: string | null;
}
