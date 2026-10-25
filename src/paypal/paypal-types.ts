export interface PaypalInvoiceItem {
  name: string;
  quantity: string | number;
  unitAmount: string;
  currency?: string;
}

export interface PaypalInvoiceDetails {
  id: string;
  status: string;
  invoiceNumber: string;
  recipientEmail: string;
  currency: string;
  totalAmount: string;
  items: Array<{
    name: string;
    quantity: string | number;
    unitAmount: string;
  }>;
  payerViewUrl?: string;
  paymentId?: string | null;
  paidAmount?: string | null;
  paymentDateTime?: string | null;
  raw: unknown;
}

export interface WebhookSignatureVerificationInput {
  authAlgo: string;
  certUrl: string;
  transmissionId: string;
  transmissionSig: string;
  transmissionTime: string;
  webhookId: string;
  webhookEvent: Record<string, unknown>;
}
