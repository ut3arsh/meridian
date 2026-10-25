import { env } from '../config/env.js';
import { ExecutionGrant } from '../tokens/token-types.js';
import { ClearinghouseCase, Prisma } from '@prisma/client';
import { PaypalInvoiceDetails } from './paypal-types.js';
import { mapPaypalError, PaypalApiError } from './paypal-errors.js';
import { redactSecrets } from './redact.js';

export interface PaypalClientOptions {
  baseUrl?: string;
  clientId?: string;
  clientSecret?: string;
  timeoutMs?: number;
  webhookId?: string;
}

interface OAuthTokenResponse {
  access_token: string;
  expires_in?: number;
  [key: string]: unknown;
}

interface InvoiceLink {
  rel: string;
  href: string;
  method?: string;
}

interface InvoiceItemResponse {
  name?: string;
  quantity?: number;
  unit_amount?: { value?: string; currency_code?: string };
  [key: string]: unknown;
}

interface PaypalDraftResponse {
  id?: string;
  href?: string;
  links?: InvoiceLink[];
  [key: string]: unknown;
}

interface PaypalInvoiceResponse {
  id?: string;
  status?: string;
  detail?: {
    invoice_number?: string;
    currency_code?: string;
    [key: string]: unknown;
  };
  primary_recipients?: Array<{
    billing_info?: {
      email_address?: string;
    };
  }>;
  amount?: {
    currency_code?: string;
    value?: string;
  };
  items?: InvoiceItemResponse[];
  links?: InvoiceLink[];
  payments?: {
    paid_amount?: {
      currency_code?: string;
      value?: string;
    };
    transactions?: Array<{
      payment_id?: string;
      payment_date?: string;
      payment_date_time?: string;
      amount?: { currency_code?: string; value?: string };
      method?: string;
      type?: string;
      [key: string]: unknown;
    }>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

interface WebhookVerificationResponse {
  verification_status?: string;
  [key: string]: unknown;
}

interface LineItemRecord {
  name: string;
  quantity: number | string;
  unitAmount: string;
}

export class PaypalClient {
  readonly baseUrl: string;
  private readonly clientId: string;
  private readonly clientSecret: string;
  readonly timeoutMs: number;
  readonly webhookId: string;

  private cachedAccessToken: string | null = null;
  private tokenExpiresAtMs = 0;
  private inFlightTokenPromise: Promise<string> | null = null;

  constructor(options?: PaypalClientOptions) {
    this.baseUrl = options?.baseUrl || env.PAYPAL_BASE_URL || 'https://api-m.sandbox.paypal.com';
    this.clientId = options?.clientId || env.PAYPAL_CLIENT_ID || '';
    this.clientSecret = options?.clientSecret || env.PAYPAL_CLIENT_SECRET || '';
    this.timeoutMs = options?.timeoutMs || env.PAYPAL_REQUEST_TIMEOUT_MS;
    this.webhookId = options?.webhookId || env.PAYPAL_WEBHOOK_ID || '';
  }

  /**
   * Retrieves an OAuth access token, reusing cached tokens with a 60s expiration margin.
   * Merges concurrent refreshes into a single in-flight promise.
   */
  async getAccessToken(): Promise<string> {
    const marginMs = 60 * 1000;
    if (this.cachedAccessToken && Date.now() < this.tokenExpiresAtMs - marginMs) {
      return this.cachedAccessToken;
    }

    if (this.inFlightTokenPromise) {
      return this.inFlightTokenPromise;
    }

    this.inFlightTokenPromise = this.fetchNewAccessToken().finally(() => {
      this.inFlightTokenPromise = null;
    });

    return this.inFlightTokenPromise;
  }

  private async fetchNewAccessToken(): Promise<string> {
    if (!this.clientId || !this.clientSecret) {
      throw new PaypalApiError({
        statusCode: 401,
        message: 'PayPal credentials missing: PAYPAL_CLIENT_ID or PAYPAL_CLIENT_SECRET not configured',
      });
    }

    const authHeader = `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64')}`;
    const url = `${this.baseUrl}/v1/oauth2/token`;

    let attempt = 0;
    const maxRetries = 2;

    while (true) {
      attempt++;
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: authHeader,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: 'grant_type=client_credentials',
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        const data = (await response.json()) as OAuthTokenResponse;
        if (!response.ok) {
          throw mapPaypalError(response.status, data, this.clientSecret);
        }

        const accessToken = data.access_token;
        const expiresIn = data.expires_in || 3600;
        this.cachedAccessToken = accessToken;
        this.tokenExpiresAtMs = Date.now() + expiresIn * 1000;

        return accessToken;
      } catch (err) {
        if (attempt <= maxRetries && this.isRetryableError(err)) {
          await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
          continue;
        }
        if (err instanceof PaypalApiError) throw err;
        throw mapPaypalError(500, err instanceof Error ? err.message : String(err), this.clientSecret);
      }
    }
  }

  /**
   * Creates a draft invoice in PayPal.
   * Deterministically assigns detail.invoice_number from the case id.
   */
  async createDraftInvoice(
    caseRow: ClearinghouseCase
  ): Promise<{ id: string; invoiceNumber: string; raw: unknown; adopted?: boolean }> {
    const token = await this.getAccessToken();

    // Deterministic invoice number: MER- + first 12 hex of case id
    const shortHex = caseRow.id.replace(/-/g, '').substring(0, 12).toUpperCase();
    const invoiceNumber = `MER-${shortHex}`;

    const items = Array.isArray(caseRow.lineItems)
      ? (caseRow.lineItems as unknown as LineItemRecord[]).map((item) => ({
          name: item.name,
          quantity: String(item.quantity),
          unit_amount: {
            currency_code: caseRow.currency,
            value: new Prisma.Decimal(item.unitAmount).toFixed(2),
          },
          unit_of_measure: 'QUANTITY',
        }))
      : [];

    const draftPayload = {
      detail: {
        invoice_number: invoiceNumber,
        invoice_date: new Date().toISOString().split('T')[0],
        currency_code: caseRow.currency,
        note: caseRow.intentSummary,
        term: 'DUE_ON_RECEIPT',
      },
      invoicer: {
        name: {
          given_name: 'Meridian',
          surname: 'Clearinghouse',
        },
      },
      primary_recipients: [
        {
          billing_info: {
            email_address: caseRow.recipientEmail,
          },
        },
      ],
      items,
      configuration: {
        allow_tip: false,
        tax_calculated_after_discount: true,
        tax_inclusive: false,
      },
    };

    const response = await fetch(`${this.baseUrl}/v2/invoicing/invoices`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'PayPal-Request-Id': `draft-${caseRow.id}`,
      },
      body: JSON.stringify(draftPayload),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const data = (await response.json()) as PaypalDraftResponse;
    if (!response.ok) {
      const err = mapPaypalError(response.status, data, this.clientSecret);
      if (err.statusCode === 422 && err.issue === 'DUPLICATE_INVOICE_NUMBER') {
        const searchResults = await this.searchInvoices({ invoiceNumber });
        const matched = searchResults.find((inv) => inv.invoiceNumber === invoiceNumber || inv.id);
        if (!matched || !matched.id) {
          throw new PaypalApiError({
            statusCode: 422,
            message: `Duplicate invoice number ${invoiceNumber} search miss`,
            issue: 'DUPLICATE_NUMBER_MISMATCH',
          });
        }
        const found = await this.getInvoice(matched.id);
        const reqAmount = new Prisma.Decimal(caseRow.requestedAmount);
        const foundAmount = new Prisma.Decimal(found.totalAmount);
        const caseLineItems = Array.isArray(caseRow.lineItems)
          ? (caseRow.lineItems as unknown as LineItemRecord[])
          : [];
        const foundItems = found.items || [];
        const itemsMatch =
          caseLineItems.length === foundItems.length &&
          caseLineItems.every((cli, idx) => {
            const fi = foundItems[idx];
            return (
              fi &&
              fi.name === cli.name &&
              String(fi.quantity) === String(cli.quantity) &&
              new Prisma.Decimal(fi.unitAmount).equals(new Prisma.Decimal(cli.unitAmount))
            );
          });
        const statusMatch = found.status.toUpperCase() === 'DRAFT';
        const currencyMatch = found.currency === caseRow.currency;
        const recipientMatch =
          found.recipientEmail.toLowerCase().trim() === caseRow.recipientEmail.toLowerCase().trim();
        const totalMatch = reqAmount.equals(foundAmount);

        if (statusMatch && currencyMatch && recipientMatch && totalMatch && itemsMatch) {
          return {
            id: found.id,
            invoiceNumber,
            raw: found.raw,
            adopted: true,
          };
        } else {
          throw new PaypalApiError({
            statusCode: 422,
            message: `Duplicate invoice number mismatch for ${invoiceNumber}`,
            issue: 'DUPLICATE_NUMBER_MISMATCH',
          });
        }
      }
      throw err;
    }

    let invoiceId = data.id;
    if (!invoiceId && data.href) {
      const parts = data.href.split('/');
      invoiceId = parts[parts.length - 1];
    }

    if (!invoiceId) {
      throw new PaypalApiError({
        statusCode: 500,
        message: 'PayPal draft creation succeeded but no invoice id was returned',
      });
    }

    return {
      id: invoiceId,
      invoiceNumber,
      raw: redactSecrets(data),
    };
  }

  /**
   * Searches for invoices in PayPal.
   */
  async searchInvoices(params: {
    invoiceNumber?: string;
    recipientEmail?: string;
    status?: string[];
    page?: number;
    pageSize?: number;
  }): Promise<Array<{ id: string; invoiceNumber?: string; status?: string; raw?: unknown }>> {
    const token = await this.getAccessToken();
    const url = `${this.baseUrl}/v2/invoicing/search-invoices`;

    const body: Record<string, unknown> = {
      page: params.page || 1,
      page_size: params.pageSize || 10,
      total_required: true,
    };
    if (params.invoiceNumber) {
      body.invoice_number = params.invoiceNumber;
    }
    if (params.recipientEmail) {
      body.recipient_email = params.recipientEmail;
    }
    if (params.status) {
      body.status = params.status;
    }

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as unknown;
      throw mapPaypalError(response.status, data, this.clientSecret);
    }

    const data = (await response.json()) as { items?: Array<{ id: string; detail?: { invoice_number?: string }; status?: string }> };
    const items = Array.isArray(data.items) ? data.items : [];
    return items.map((item) => ({
      id: item.id,
      invoiceNumber: item.detail?.invoice_number,
      status: item.status,
      raw: redactSecrets(item),
    }));
  }

  /**
   * Retrieves an invoice from PayPal by its ID.
   * Safe to retry on network failures.
   */
  async getInvoice(invoiceId: string): Promise<PaypalInvoiceDetails> {
    const token = await this.getAccessToken();
    const url = `${this.baseUrl}/v2/invoicing/invoices/${encodeURIComponent(invoiceId)}`;

    let attempt = 0;
    const maxRetries = 2;

    while (true) {
      attempt++;
      try {
        const response = await fetch(url, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        const data = (await response.json()) as PaypalInvoiceResponse;
        if (!response.ok) {
          throw mapPaypalError(response.status, data, this.clientSecret);
        }

        const items = Array.isArray(data.items)
          ? data.items.map((i) => ({
              name: i.name || '',
              quantity: i.quantity || 1,
              unitAmount: i.unit_amount?.value || '0.00',
            }))
          : [];

        const payerViewUrl =
          data.links?.find((l) => l.rel === 'payer-view')?.href ||
          `https://www.sandbox.paypal.com/invoice/p/#${invoiceId}`;

        const txn = data.payments?.transactions?.[0];
        const paymentId = txn?.payment_id || null;
        const paymentDateTime = txn?.payment_date_time || txn?.payment_date || null;
        const paidAmount = data.payments?.paid_amount?.value || null;

        return {
          id: data.id || invoiceId,
          status: data.status || 'UNKNOWN',
          invoiceNumber: data.detail?.invoice_number || '',
          recipientEmail: data.primary_recipients?.[0]?.billing_info?.email_address || '',
          currency: data.amount?.currency_code || data.detail?.currency_code || 'USD',
          totalAmount: data.amount?.value || '0.00',
          items,
          payerViewUrl,
          paymentId,
          paidAmount,
          paymentDateTime,
          raw: redactSecrets(data),
        };
      } catch (err) {
        if (attempt <= maxRetries && this.isRetryableError(err)) {
          await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
          continue;
        }
        if (err instanceof PaypalApiError) throw err;
        throw mapPaypalError(500, err instanceof Error ? err.message : String(err), this.clientSecret);
      }
    }
  }

  /**
   * Sends a draft invoice to the recipient.
   * Requires an opaque ExecutionGrant.
   * CRITICAL SECURITY INVARIANT: NEVER RETRY /send.
   */
  async sendInvoice(
    invoiceId: string,
    grant: ExecutionGrant
  ): Promise<{ status: string; payerViewUrl: string; raw: unknown }> {
    const token = await this.getAccessToken();
    const url = `${this.baseUrl}/v2/invoicing/invoices/${encodeURIComponent(invoiceId)}/send`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'PayPal-Request-Id': `send-${grant.caseId}`,
      },
      body: JSON.stringify({ send_to_recipient: true }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    let data: Record<string, unknown> = {};
    const text = await response.text();
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { rawText: text };
    }

    if (!response.ok) {
      // NEVER retry /send. Throw immediately.
      throw mapPaypalError(response.status, data, this.clientSecret);
    }

    const links = Array.isArray(data.links) ? (data.links as InvoiceLink[]) : [];
    const payerViewUrl =
      links.find((l) => l.rel === 'payer-view')?.href ||
      `https://www.sandbox.paypal.com/invoice/p/#${invoiceId}`;

    return {
      status: 'SENT',
      payerViewUrl,
      raw: redactSecrets(data),
    };
  }

  /**
   * Deletes a draft invoice from PayPal.
   */
  async deleteInvoice(invoiceId: string): Promise<boolean> {
    const token = await this.getAccessToken();
    const url = `${this.baseUrl}/v2/invoicing/invoices/${encodeURIComponent(invoiceId)}`;

    const response = await fetch(url, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    return response.status === 204 || response.status === 200;
  }

  /**
   * Cryptographically verifies PayPal webhook authenticity.
   */
  async verifyWebhookSignature(
    headers: Record<string, string | string[] | undefined>,
    rawBody: string | Buffer
  ): Promise<boolean> {
    if (!this.webhookId) {
      console.warn('PAYPAL_WEBHOOK_ID not configured; webhook signature verification aborted');
      return false;
    }

    // Extract headers case-insensitively and handle array values
    const getHeader = (name: string): string => {
      const lower = name.toLowerCase();
      for (const [k, v] of Object.entries(headers)) {
        if (k.toLowerCase() === lower) {
          if (typeof v === 'string') {
            return v;
          }
          if (Array.isArray(v) && v.length > 0 && typeof v[0] === 'string') {
            return v[0];
          }
        }
      }
      return '';
    };

    const authAlgo = getHeader('paypal-auth-algo');
    const certUrl = getHeader('paypal-cert-url');
    const transmissionId = getHeader('paypal-transmission-id');
    const transmissionSig = getHeader('paypal-transmission-sig');
    const transmissionTime = getHeader('paypal-transmission-time');

    if (!authAlgo || !certUrl || !transmissionId || !transmissionSig || !transmissionTime) {
      return false;
    }

    let parsedEvent: Record<string, unknown>;
    try {
      const bodyStr = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
      parsedEvent = JSON.parse(bodyStr) as Record<string, unknown>;
    } catch {
      return false;
    }

    const verificationPayload = {
      auth_algo: authAlgo,
      cert_url: certUrl,
      transmission_id: transmissionId,
      transmission_sig: transmissionSig,
      transmission_time: transmissionTime,
      webhook_id: this.webhookId,
      webhook_event: parsedEvent,
    };

    const token = await this.getAccessToken();
    const url = `${this.baseUrl}/v1/notifications/verify-webhook-signature`;

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(verificationPayload),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      const result = (await response.json()) as WebhookVerificationResponse;
      return response.ok && result.verification_status === 'SUCCESS';
    } catch {
      return false;
    }
  }

  private isRetryableError(err: unknown): boolean {
    if (err instanceof PaypalApiError && err.statusCode >= 500) {
      return true;
    }
    if (err instanceof Error) {
      const msg = err.message.toLowerCase();
      return (
        err.name === 'TimeoutError' ||
        err.name === 'ConnectTimeoutError' ||
        err.name === 'AbortError' ||
        msg.includes('fetch failed') ||
        msg.includes('network') ||
        msg.includes('econnreset')
      );
    }
    return false;
  }
}

export const defaultPaypalClient = new PaypalClient();
