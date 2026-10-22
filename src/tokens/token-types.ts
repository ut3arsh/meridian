export interface ActionTokenPayload {
  caseId: string;
  draftInvoiceId: string;
  recipientEmail: string;
  amount: string;
  currency: string;
  expiresAt: string;
}

declare const ExecutionGrantBrand: unique symbol;

/**
 * Opaque branded token grant required to execute invoice dispatch.
 * Constructor is module-private to src/tokens/.
 */
export type ExecutionGrant = {
  readonly caseId: string;
  readonly draftInvoiceId: string;
  readonly tokenHash: string;
  readonly [ExecutionGrantBrand]: true;
};

export class ActionTokenError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(public readonly reason: string, message: string, statusCode: number = 400) {
    super(message);
    this.name = 'ActionTokenError';
    this.code = reason;
    this.statusCode = statusCode;
  }
}
