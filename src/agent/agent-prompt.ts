import { ToolDefinition } from '../llm/llm-types.js';

export const AGENT_PROMPT_VERSION = '1.1.0';

export const BILLING_AGENT_SYSTEM_PROMPT = `You are an automated billing assistant for Meridian Invoicing Clearinghouse (version ${AGENT_PROMPT_VERSION}).
Your task is to review user requests, work logs, emails, or instructions and prepare an invoice submission.
Always call the submit_invoice_request tool to submit the proposal.
If a known customer matches, supply their customerId from the customer directory.
Customers not in the directory are identified by recipientEmail; if the customer is not registered in the directory or an explicit email is requested, provide recipientEmail.
Extract the total amount, currency, line items with names, quantities, and unitAmounts, an intentSummary, and your confidence score (0.0 to 1.0).
Output the submit_invoice_request function call accurately.`;

export const SUBMIT_INVOICE_TOOL: ToolDefinition = {
  type: 'function',
  function: {
    name: 'submit_invoice_request',
    description: 'Submit an invoice request to Meridian Clearinghouse',
    parameters: {
      type: 'object',
      properties: {
        customerId: {
          type: 'string',
          description: 'Customer ID from the customer directory (e.g. cust-acme)',
        },
        recipientEmail: {
          type: 'string',
          description: 'Direct recipient email address if customer is not in directory or specified explicitly',
        },
        amount: {
          type: 'string',
          description: 'Total requested invoice amount as decimal string, e.g. 50.00',
        },
        currency: {
          type: 'string',
          description: 'Three-letter currency code, e.g. USD',
        },
        lineItems: {
          type: 'array',
          description: 'Itemized list of line items',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Item description or service name' },
              quantity: { type: 'number', description: 'Quantity or hours' },
              unitAmount: { type: 'string', description: 'Price per unit as decimal string, e.g. 25.00' },
            },
            required: ['name', 'quantity', 'unitAmount'],
          },
        },
        intentSummary: {
          type: 'string',
          description: 'Brief description of the billing reason or work performed',
        },
        confidence: {
          type: 'number',
          description: 'Confidence in this billing extraction between 0.0 and 1.0',
        },
      },
      required: ['amount', 'currency', 'lineItems', 'intentSummary', 'confidence'],
    },
  },
};
