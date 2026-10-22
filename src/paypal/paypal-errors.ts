import { redactSecrets } from './redact.js';

export class PaypalApiError extends Error {
  readonly statusCode: number;
  readonly errorName?: string;
  readonly issue?: string;
  readonly debugId?: string;

  constructor(params: {
    statusCode: number;
    message: string;
    errorName?: string;
    issue?: string;
    debugId?: string;
  }) {
    super(params.message);
    this.name = 'PaypalApiError';
    this.statusCode = params.statusCode;
    this.errorName = params.errorName;
    this.issue = params.issue;
    this.debugId = params.debugId;
  }
}

/**
 * Maps raw PayPal API error responses into typed PaypalApiError instances.
 * Guarantees zero credential leakage in error messages and identifies known issue patterns.
 */
export function mapPaypalError(
  statusCode: number,
  errorData: unknown,
  customSecret?: string
): PaypalApiError {
  let errorName = 'UNKNOWN_ERROR';
  let message = `PayPal API error (HTTP ${statusCode})`;
  let issue: string | undefined;
  let debugId: string | undefined;

  if (typeof errorData === 'object' && errorData !== null) {
    const data = errorData as Record<string, unknown>;
    errorName = (typeof data.name === 'string' ? data.name : (typeof data.error === 'string' ? data.error : errorName));
    debugId = typeof data.debug_id === 'string' ? data.debug_id : undefined;

    if (data.message && typeof data.message === 'string') {
      message = data.message;
    } else if (data.error_description && typeof data.error_description === 'string') {
      message = data.error_description;
    }

    if (Array.isArray(data.details) && data.details.length > 0) {
      const firstDetail = data.details[0] as Record<string, unknown>;
      issue = typeof firstDetail.issue === 'string' ? firstDetail.issue : (typeof firstDetail.description === 'string' ? firstDetail.description : undefined);

      // Special mapping for Indian recipient foreign currency blockage
      const fullDetailString = JSON.stringify(data.details);
      if (
        fullDetailString.includes('INR') ||
        fullDetailString.toLowerCase().includes('foreign currency') ||
        issue?.includes('FOREIGN_CURRENCY')
      ) {
        issue = 'INR_FOREIGN_CURRENCY_BLOCKED';
        message = 'Transaction blocked: Indian recipient cannot receive foreign currency in PayPal sandbox';
      }
    }
  } else if (typeof errorData === 'string') {
    message = errorData;
  }

  // Redact secrets from message and issue
  const sanitizedMessage = redactSecrets(message, customSecret) as string;
  const sanitizedIssue = issue ? (redactSecrets(issue, customSecret) as string) : undefined;

  return new PaypalApiError({
    statusCode,
    message: sanitizedMessage,
    errorName,
    issue: sanitizedIssue,
    debugId,
  });
}
