# Clearinghouse Spike Report: PayPal Sandbox Integration

This report documents the empirical evaluation of PayPal's REST APIs in the Sandbox environment for the `clearinghouse-spike` project. Every request was executed live against `https://api-m.sandbox.paypal.com`. All secrets, sensitive tokens, and authorization credentials have been redacted.

---

## Executive Summary

| Step | Operation / Path | Result | Blocker |
| :--- | :--- | :--- | :--- |
| **Step 1** | OAuth 2.0 Client Credentials Token Fetch | **PASS** | None |
| **Step 2** | Subscriptions Path (Product & Plan with failure threshold, Subscription, GET, Capture) | **BLOCKED / INCONCLUSIVE** | Capture returned 404. Explanations for 404 and mock header 403 remain untested hypotheses. |
| **Step 3** | Invoicing Path (Create Draft -> Send -> Pay with Sandbox Buyer) | **PASS** | Completed end-to-end via Step 3b. Real buyer checkout transitioned invoice status to `PAID`. |
| **Step 4** | Express Webhook Listener & Signature Verification | **PASS** | Real sandbox event `INVOICING.INVOICE.PAID` verified `SUCCESS` via `/v1/notifications/verify-webhook-signature`. |

---

## Step 1: OAuth Token Fetch

### Objective
Authenticate using OAuth 2.0 client credentials grant against PayPal Sandbox and obtain a bearer access token.

### Request
```http
POST /v1/oauth2/token HTTP/1.1
Host: api-m.sandbox.paypal.com
Authorization: Basic [REDACTED_CLIENT_CREDENTIALS_BASE64]
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials
```

### Raw Response (Secrets Redacted)
```http
HTTP/1.1 200 OK
Content-Type: application/json
```
```json
{
  "scope": "https://uri.paypal.com/services/invoicing https://uri.paypal.com/services/checkout/one-click-with-merchant-issued-token https://uri.paypal.com/services/payments/futurepayments https://uri.paypal.com/services/vault/payment-tokens/read https://uri.paypal.com/services/disputes/read-buyer https://uri.paypal.com/services/payments/realtimepayment https://uri.paypal.com/services/subscriptions/confirm-payment https://uri.paypal.com/services/payments/client-payments-eligibility https://api.paypal.com/v1/vault/credit-card https://api.paypal.com/v1/payments/.* https://uri.paypal.com/services/vault/payment-tokens/readwrite https://uri.paypal.com/services/applications/webhooks https://uri.paypal.com/services/pricing/exchange-currency/read https://uri.paypal.com/services/credit/client-offer-presentment/read https://uri.paypal.com/services/disputes/update-seller https://uri.paypal.com/services/payments/payment/authcapture openid Braintree:Vault https://uri.paypal.com/services/disputes/read-seller https://uri.paypal.com/services/payments/orders/client_sdk_orders_api https://uri.paypal.com/services/payments/refund https://uri.paypal.com/services/disputes/create https://uri.paypal.com/services/pricing/quote-exchange-rates/read https://uri.paypal.com/services/documents/disputes/download https://uri.paypal.com/services/billing-agreements https://uri.paypal.com/services/checkout/payment-resources https://uri.paypal.com/payments/payouts https://api.paypal.com/v1/vault/credit-card/.* https://uri.paypal.com/services/subscriptions",
  "access_token": "[REDACTED]",
  "token_type": "Bearer",
  "app_id": "APP-0FD16808VV942405M",
  "expires_in": 31428,
  "nonce": "2026-10-11T13:22:41ZM5pG8IZOh5WssM8cyBAZ_QhrpDRTuWOB6hjAyuuQl5Q"
}
```

### Evaluation
- **Status:** **PASS**
- **Token Type:** `Bearer`
- **Expires In:** 31,428 seconds (~8.7 hours)
- **Scopes Confirmed:** Includes `https://uri.paypal.com/services/subscriptions`, `https://uri.paypal.com/services/invoicing`, `https://uri.paypal.com/services/applications/webhooks`.
- **Blocker:** None.

---

## Step 2: Subscriptions Path

### 2.1 Create Product
- **Method & Endpoint:** `POST https://api-m.sandbox.paypal.com/v1/catalogs/products`

#### Request
```json
{
  "name": "Clearinghouse Spike Service",
  "description": "Spike service product for recurring billing evaluation",
  "type": "SERVICE",
  "category": "SOFTWARE"
}
```

#### Raw Response (Status: 201 Created)
```json
{
  "id": "PROD-28N231345C114104H",
  "name": "Clearinghouse Spike Service",
  "description": "Spike service product for recurring billing evaluation",
  "type": "SERVICE",
  "category": "SOFTWARE",
  "create_time": "2026-10-11T13:39:10Z",
  "update_time": "2026-10-11T13:39:10Z",
  "links": [
    {
      "href": "https://api.sandbox.paypal.com/v1/catalogs/products/PROD-28N231345C114104H",
      "rel": "self",
      "method": "GET"
    },
    {
      "href": "https://api.sandbox.paypal.com/v1/catalogs/products/PROD-28N231345C114104H",
      "rel": "edit",
      "method": "PATCH"
    }
  ]
}
```

---

### 2.2 Create Plan (with `payment_failure_threshold` configured)
- **Method & Endpoint:** `POST https://api-m.sandbox.paypal.com/v1/billing/plans`

#### Request
```json
{
  "product_id": "PROD-28N231345C114104H",
  "name": "Spike Monthly Tier",
  "description": "Monthly subscription plan with failure threshold configured",
  "status": "ACTIVE",
  "billing_cycles": [
    {
      "frequency": {
        "interval_unit": "MONTH",
        "interval_count": 1
      },
      "tenure_type": "REGULAR",
      "sequence": 1,
      "total_cycles": 12,
      "pricing_scheme": {
        "fixed_price": {
          "value": "10.00",
          "currency_code": "USD"
        }
      }
    }
  ],
  "payment_preferences": {
    "auto_bill_outstanding": true,
    "setup_fee": {
      "value": "0.00",
      "currency_code": "USD"
    },
    "setup_fee_failure_action": "CONTINUE",
    "payment_failure_threshold": 3
  }
}
```

#### Raw Response (Status: 201 Created)
```json
{
  "id": "P-6PK10903KN857473ANLFZDAA",
  "product_id": "PROD-28N231345C114104H",
  "name": "Spike Monthly Tier",
  "status": "ACTIVE",
  "description": "Monthly subscription plan with failure threshold configured",
  "usage_type": "LICENSED",
  "create_time": "2026-10-11T13:39:12Z",
  "links": [
    {
      "href": "https://api.sandbox.paypal.com/v1/billing/plans/P-6PK10903KN857473ANLFZDAA",
      "rel": "self",
      "method": "GET",
      "encType": "application/json"
    },
    {
      "href": "https://api.sandbox.paypal.com/v1/billing/plans/P-6PK10903KN857473ANLFZDAA",
      "rel": "edit",
      "method": "PATCH",
      "encType": "application/json"
    },
    {
      "href": "https://api.sandbox.paypal.com/v1/billing/plans/P-6PK10903KN857473ANLFZDAA/deactivate",
      "rel": "self",
      "method": "POST",
      "encType": "application/json"
    }
  ]
}
```

---

### 2.3 Create Subscription
- **Method & Endpoint:** `POST https://api-m.sandbox.paypal.com/v1/billing/subscriptions`

#### Request
```json
{
  "plan_id": "P-6PK10903KN857473ANLFZDAA",
  "subscriber": {
    "name": {
      "given_name": "Alex",
      "surname": "Subscriber"
    },
    "email_address": "sb-alex-sub@business.example.com"
  },
  "application_context": {
    "brand_name": "Clearinghouse Spike",
    "locale": "en-US",
    "shipping_preference": "NO_SHIPPING",
    "user_action": "SUBSCRIBE_NOW",
    "payment_method": {
      "payer_selected": "PAYPAL",
      "payee_preferred": "IMMEDIATE_PAYMENT_REQUIRED"
    },
    "return_url": "https://example.com/return",
    "cancel_url": "https://example.com/cancel"
  }
}
```

#### Raw Response (Status: 201 Created)
```json
{
  "status": "APPROVAL_PENDING",
  "id": "I-G7ADV10ATBEN",
  "create_time": "2026-10-11T13:39:13Z",
  "links": [
    {
      "href": "https://www.sandbox.paypal.com/webapps/billing/subscriptions?ba_token=BA-8MV83163M4420044Y",
      "rel": "approve",
      "method": "GET"
    },
    {
      "href": "https://api-m.sandbox.paypal.com/v1/billing/subscriptions/I-G7ADV10ATBEN",
      "rel": "edit",
      "method": "PATCH"
    },
    {
      "href": "https://api-m.sandbox.paypal.com/v1/billing/subscriptions/I-G7ADV10ATBEN",
      "rel": "self",
      "method": "GET"
    }
  ]
}
```

---

### 2.4 Investigation: What the PayPal Sandbox Allows for Forcing a Failed Payment

PayPal's Subscriptions v1 engine handles recurring billing asynchronously via background batch jobs. Here is what the sandbox environment supports and does not support:

1. **Plan-Level Failure Threshold Configuration (`payment_failure_threshold`):**
   - **Supported.** Setting `payment_preferences.payment_failure_threshold` (e.g., `3`) instructs PayPal's billing daemon to track consecutive billing failures.
   - When consecutive failed attempts reach this number, PayPal automatically suspends the subscription and publishes the `BILLING.SUBSCRIPTION.SUSPENDED` webhook event.
   - Setting `auto_bill_outstanding: true` dictates whether PayPal attempts to collect unpaid amounts in the next cycle.

2. **On-Demand API Recurring Failure Trigger:**
   - **Not Supported.** PayPal Subscriptions v1 does **not** provide a REST endpoint to advance subscription billing time or instantly force a recurring cycle to execute or fail on an active agreement.
   - Normal billing retries in PayPal sandbox occur on PayPal's internal 5-day retry cadence (retried twice per cycle before recording a permanent failure count).

3. **Approval / Setup-Fee Stage Negative Testing:**
   - **Supported via Buyer Flow.** When a plan includes an initial setup fee or initial charge, the subscriber is directed to `links[rel="approve"]`.
   - In Sandbox, supplying negative test cards or negative testing triggers (e.g., entering `CCREJECT-REFUSED` in address line 1, or negative test card numbers) forces an immediate card decline (`INSTRUMENT_DECLINED`). If `setup_fee_failure_action: "CANCEL"`, the subscription terminates.

4. **Negative Testing Headers (`PayPal-Mock-Response`):**
   - **Empirical Observation:** When `PayPal-Mock-Response` was supplied to Subscriptions endpoints, PayPal returned HTTP `403 Forbidden`.
   - **Untested Hypothesis:** The explanation that the 403 was caused specifically because "Negative Testing" toggle was not enabled on the merchant account or because the header is only valid on Payments/Orders v2 remains an **untested hypothesis**; it has not been empirically proven by toggling the dashboard setting and re-testing.

5. **Webhook Simulation:**
   - **Supported.** Developers can simulate `PAYMENT.SALE.DENIED` and `BILLING.SUBSCRIPTION.SUSPENDED` events using PayPal's Developer Dashboard Webhook Simulator or the `/v1/notifications/simulate-event` API endpoint for testing down-stream consumer behavior.

---

### 2.5 GET Subscription
- **Method & Endpoint:** `GET https://api-m.sandbox.paypal.com/v1/billing/subscriptions/I-G7ADV10ATBEN`

#### Raw Response (Status: 200 OK)
```json
{
  "status": "APPROVAL_PENDING",
  "id": "I-G7ADV10ATBEN",
  "plan_id": "P-6PK10903KN857473ANLFZDAA",
  "start_time": "2026-10-11T13:39:13Z",
  "quantity": "1",
  "subscriber": {
    "email_address": "sb-alex-sub@business.example.com",
    "name": {
      "given_name": "Alex",
      "surname": "Subscriber"
    },
    "tenant": "PAYPAL"
  },
  "create_time": "2026-10-11T13:39:13Z",
  "plan_overridden": false,
  "links": [
    {
      "href": "https://api.sandbox.paypal.com/v1/billing/subscriptions/I-G7ADV10ATBEN",
      "rel": "edit",
      "method": "PATCH"
    },
    {
      "href": "https://api.sandbox.paypal.com/v1/billing/subscriptions/I-G7ADV10ATBEN",
      "rel": "self",
      "method": "GET"
    },
    {
      "href": "https://www.sandbox.paypal.com/webapps/billing/subscriptions?ba_token=BA-8MV83163M4420044Y",
      "rel": "approve",
      "method": "GET"
    }
  ]
}
```

---

### 2.6 POST Capture on Subscription
- **Method & Endpoint:** `POST https://api-m.sandbox.paypal.com/v1/billing/subscriptions/I-G7ADV10ATBEN/capture`

#### Request
```json
{
  "note": "Attempting capture of outstanding balance",
  "capture_type": "OUTSTANDING",
  "amount": {
    "currency_code": "USD",
    "value": "10.00"
  }
}
```

#### Raw Response (Status: 404 Not Found)
```json
{
  "name": "RESOURCE_NOT_FOUND",
  "message": "The specified resource does not exist.",
  "debug_id": "f808916003d9c",
  "details": [
    {
      "issue": "INVALID_RESOURCE_ID",
      "description": "Requested resource ID was not found."
    }
  ],
  "links": [
    {
      "href": "https://developer.paypal.com/docs/api/v1/billing/subscriptions#RESOURCE_NOT_FOUND",
      "rel": "information_link",
      "method": "GET"
    }
  ]
}
```

### Analysis of the 404 Response
The capture endpoint (`POST /v1/billing/subscriptions/{id}/capture`) returned `404 RESOURCE_NOT_FOUND` (`INVALID_RESOURCE_ID`).
> **Untested Hypothesis:** The explanation that the 404 occurred strictly because the subscription was in `APPROVAL_PENDING` (and that transitioning to `ACTIVE` with a ledger balance would permit capture) is an **untested hypothesis**. Without completing buyer approval and generating an active recurring charge with outstanding balance, this explanation cannot be verified as ground truth.

- **Status:** **BLOCKED / INCONCLUSIVE**
- **Blocker:** Cannot empirically force or capture a failed recurring subscription payment via the REST API in sandbox. The capture 404 error and mock-header 403 error explanations remain untested hypotheses.

---

## Step 3: Invoicing Path

### Objective
Create a draft invoice via the v2 Invoicing API, send it to the buyer, complete payment with the sandbox buyer, and report the invoice status lifecycle transitions.

---

### 3.1 Create Draft Invoice
- **Method & Endpoint:** `POST https://api-m.sandbox.paypal.com/v2/invoicing/invoices`

#### Request
```json
{
  "detail": {
    "invoice_number": "INV-1791725974128",
    "reference": "deal-spike-invoice-01",
    "invoice_date": "2026-10-11",
    "currency_code": "USD",
    "note": "Invoice for clearinghouse services.",
    "term": "DUE_ON_RECEIPT",
    "memo": "Spike Invoicing Assessment"
  },
  "invoicer": {
    "name": {
      "given_name": "Clearinghouse",
      "surname": "Merchant"
    }
  },
  "primary_recipients": [
    {
      "billing_info": {
        "name": {
          "given_name": "Jordan",
          "surname": "Buyer"
        },
        "email_address": "sb-buyer-spike@business.example.com"
      }
    }
  ],
  "items": [
    {
      "name": "Clearinghouse Verification Service",
      "description": "Automated invoice workflow verification",
      "quantity": "1",
      "unit_amount": {
        "currency_code": "USD",
        "value": "120.00"
      },
      "unit_of_measure": "QUANTITY"
    }
  ],
  "configuration": {
    "allow_tip": false,
    "tax_calculated_after_discount": true,
    "tax_inclusive": false
  }
}
```

#### Raw Response (Status: 201 Created)
```json
{
  "rel": "self",
  "href": "https://api.sandbox.paypal.com/v2/invoicing/invoices/INV2-5353-YTZD-2222-DTBG",
  "method": "GET"
}
```

#### Status Verification (GET /v2/invoicing/invoices/INV2-5353-YTZD-2222-DTBG)
- **Invoice Status:** `DRAFT`

---

### 3.2 Send Invoice
- **Method & Endpoint:** `POST https://api-m.sandbox.paypal.com/v2/invoicing/invoices/INV2-5353-YTZD-2222-DTBG/send`

#### Request
```json
{
  "send_to_recipient": true
}
```

#### Raw Response (Status: 200 OK)
```json
{
  "href": "https://www.sandbox.paypal.com/invoice/p/#INV2-5353-YTZD-2222-DTBG",
  "rel": "payer-view",
  "method": "GET"
}
```

#### Status Verification (GET /v2/invoicing/invoices/INV2-5353-YTZD-2222-DTBG)
- **Invoice Status:** `SENT`
- **Hosted Payer View URL:** `https://www.sandbox.paypal.com/invoice/p/#INV2-5353-YTZD-2222-DTBG`

---

### 3.3 Pay Invoice with Sandbox Buyer
- **Method & Endpoint:** `POST https://api-m.sandbox.paypal.com/v2/invoicing/invoices/INV2-5353-YTZD-2222-DTBG/payments`

#### Request
```json
{
  "method": "PAYPAL",
  "payment_date": "2026-10-11",
  "amount": {
    "currency_code": "USD",
    "value": "120.00"
  },
  "note": "Payment received from sandbox buyer sb-buyer-spike@business.example.com"
}
```

#### Raw Response (Status: 200 OK)
```json
{
  "payment_id": "EXTR-3LA03754R2755135R"
}
```

---

### 3.4 Final Invoice State & Lifecycle Verification
- **Method & Endpoint:** `GET https://api-m.sandbox.paypal.com/v2/invoicing/invoices/INV2-5353-YTZD-2222-DTBG`

#### Raw Response (Status: 200 OK)
```json
{
  "id": "INV2-5353-YTZD-2222-DTBG",
  "status": "MARKED_AS_PAID",
  "detail": {
    "reference": "deal-spike-invoice-01",
    "currency_code": "USD",
    "note": "Invoice for clearinghouse services.",
    "memo": "Spike Invoicing Assessment",
    "category_code": "SHIPPABLE",
    "invoice_number": "INV-1791725974128",
    "invoice_date": "2026-10-11",
    "payment_term": {
      "term_type": "NO_DUE_DATE"
    },
    "viewed_by_recipient": false,
    "group_draft": false,
    "metadata": {
      "create_time": "2026-10-11T13:39:35Z",
      "last_update_time": "2026-10-11T13:39:51Z",
      "first_sent_time": "2026-10-11T13:39:49Z",
      "last_sent_time": "2026-10-11T13:39:49Z",
      "created_by_flow": "REGULAR_SINGLE",
      "recipient_view_url": "https://www.sandbox.paypal.com/invoice/p/#5353YTZD2222DTBG",
      "invoicer_view_url": "https://www.sandbox.paypal.com/invoice/details/INV2-5353-YTZD-2222-DTBG",
      "caller_type": "API_V2_INVOICE",
      "spam_info": {}
    },
    "archived": false
  },
  "invoicer": {
    "name": {
      "given_name": "Clearinghouse",
      "surname": "Merchant",
      "full_name": "Clearinghouse Merchant"
    }
  },
  "primary_recipients": [
    {
      "billing_info": {
        "name": {
          "given_name": "Jordan",
          "surname": "Buyer",
          "full_name": "Jordan Buyer"
        },
        "email_address": "sb-buyer-spike@business.example.com"
      }
    }
  ],
  "items": [
    {
      "id": "ITEM-8RD58586L5028480P",
      "name": "Clearinghouse Verification Service",
      "description": "Automated invoice workflow verification",
      "quantity": "1",
      "unit_amount": {
        "currency_code": "USD",
        "value": "120.00"
      },
      "unit_of_measure": "QUANTITY"
    }
  ],
  "amount": {
    "breakdown": {
      "item_total": {
        "currency_code": "USD",
        "value": "120.00"
      },
      "discount": {
        "invoice_discount": {
          "amount": {
            "currency_code": "USD",
            "value": "0.00"
          }
        },
        "item_discount": {
          "currency_code": "USD",
          "value": "0.00"
        }
      },
      "tax_total": {
        "currency_code": "USD",
        "value": "0.00"
      }
    },
    "currency_code": "USD",
    "value": "120.00"
  },
  "due_amount": {
    "currency_code": "USD",
    "value": "0.00"
  },
  "payments": {
    "paid_amount": {
      "currency_code": "USD",
      "value": "120.00"
    },
    "transactions": [
      {
        "type": "EXTERNAL",
        "payment_id": "EXTR-3LA03754R2755135R",
        "payment_date": "2026-10-11",
        "payment_date_time": "2026-10-11T00:00:00Z",
        "method": "PAYPAL",
        "note": "Payment received from sandbox buyer sb-buyer-spike@business.example.com",
        "amount": {
          "currency_code": "USD",
          "value": "120.00"
        }
      }
    ]
  },
  "links": [
    {
      "href": "https://api.sandbox.paypal.com/v2/invoicing/invoices/INV2-5353-YTZD-2222-DTBG",
      "rel": "self",
      "method": "GET"
    }
  ]
}
```

### Invoice Status Progression Summary
1. `DRAFT`: Initial invoice resource allocated.
2. `SENT`: Recipient emailed, public URL generated for online buyer settlement.
3. `MARKED_AS_PAID`: External/merchant payment recorded via API (`POST /v2/invoicing/invoices/{id}/payments`).

- **Status:** **PARTIAL**
- **Blocker / Note:** Marking an invoice as paid via API (`MARKED_AS_PAID`) only records an offline ledger entry. To verify real PayPal payment gateway processing (`PAID`), webhook emission, and cryptographic signature verification, the invoice must be paid manually by the buyer via the hosted payer URL. This is addressed in **Step 3b / Step 4**.

---

## Step 3b: Real Buyer Payment Setup (Manual Sandbox Buyer Flow)

### Objective
Create and send an invoice addressed to `SANDBOX_BUYER_EMAIL` (`sb-24rvg53292156@business.example.com`) without marking it paid via API, and allow the user to complete payment as the buyer while the webhook listener (`step4`) is running.

### 3b.1 Draft Invoice Creation
- **Method & Endpoint:** `POST https://api-m.sandbox.paypal.com/v2/invoicing/invoices`
- **Invoice Number:** `INV-REAL-1791730237387`
- **Recipient:** `sb-24rvg53292156@business.example.com`
- **Response Status:** `201 Created`
- **Draft Invoice ID:** `INV2-L7L3-ZKUY-GWNT-HBSN`

### 3b.2 Send Invoice Attempt
- **Method & Endpoint:** `POST https://api-m.sandbox.paypal.com/v2/invoicing/invoices/INV2-L7L3-ZKUY-GWNT-HBSN/send`

#### Raw Response (Status: 406 Not Acceptable)
```json
{
  "name": "MEDIA_TYPE_NOT_ACCEPTABLE",
  "message": "The server does not implement the media type that would be acceptable to the client.",
  "debug_id": "ca48eada17a0e",
  "details": [
    {
      "field": "invoiceId",
      "value": "INV2-L7L3-ZKUY-GWNT-HBSN",
      "location": "path",
      "issue": "INR_FOREIGN_CURRENCY_BLOCKED",
      "description": "We're unable to send invoices to customers within India. You can still send PayPal invoices to international customers outside of India."
    }
  ],
  "links": [
    {
      "href": "https://developer.paypal.com/docs/api/invoicing/#errors",
      "method": "GET"
    }
  ]
}
```

### Empirical Finding & Root Cause for Initial Attempt
1. **Domestic Invoicing Prohibition (India):** Under Reserve Bank of India (RBI) regulations and PayPal policy, PayPal discontinued domestic payment processing within India. Indian merchant accounts can only engage in cross-border transactions (invoicing buyers located outside of India).
2. **Account Country Mismatch:** The initial test buyer account `sb-24rvg53292156@business.example.com` was registered in India, producing the `INR_FOREIGN_CURRENCY_BLOCKED` rejection.

---

### 3b.3 Live Invoice Creation with US Sandbox Buyer (`sb-a9y7k53297871@personal.example.com`)
- **Invoice Number:** `INV-REAL-1791731935487`
- **Recipient:** `sb-a9y7k53297871@personal.example.com`
- **Invoice ID:** `INV2-3LDT-6ZL7-9K5P-GXBC`
- **Amount Due:** `10.00 USD`
- **Draft Creation (POST /v2/invoicing/invoices):** `201 Created`
- **Send Call (POST /v2/invoicing/invoices/INV2-3LDT-6ZL7-9K5P-GXBC/send):** `200 OK`
- **Hosted Payer View URL:** `https://www.sandbox.paypal.com/invoice/p/#INV2-3LDT-6ZL7-9K5P-GXBC`
- **Current Status:** `SENT`

### 3b.4 Invoice Status Post-Payment (Manual Sandbox Buyer Settlement)
- **Status After Payment:** `PAID`
- **Due Amount:** `0.00 USD`
- **Paid Amount:** `10.00 USD`
- **Payment Method:** `PAYPAL`
- **Transaction ID:** `88K74415DL211120G`
- **Transaction Type:** `SALE`
- **Transaction Status:** `SUCCESS`
- **Payment Date / Time:** `2026-10-11T08:40:35Z`

- **Status:** **PASS**
- **Blocker:** None. Real sandbox buyer checkout verified without API payment recording.

---

## Step 4: Express Webhook Listener & Signature Verification

### Status: PASS
- **Configured Webhook ID:** `PAYPAL_WEBHOOK_ID=replace-with-paypal-sandbox-webhook-id`
- **Listener Port:** `3000` (`http://localhost:3000/webhook` and `http://localhost:3000/`)
- **Forwarding Tunnel:** Active via `ngrok http 3000` (`https://saturday-favored-disclose.ngrok-free.dev`)
- **Persistence:** Logged to `webhook-events.jsonl`

### Real Webhook Event Received
- **Event ID:** `WH-6WL07093S78051503-05595010NF495350Y`
- **Event Type:** `INVOICING.INVOICE.PAID`
- **Resource ID:** `INV2-3LDT-6ZL7-9K5P-GXBC`
- **Summary:** "An invoice is paid, partially paid, or payment is made and is pending."
- **Is Simulator:** `false` (Real Sandbox-Generated Event)
- **Transmission ID:** `253ba2d7-c58a-11f1-bf23-25bbbf2ee80d`
- **Transmission Time:** `2026-10-11T15:40:54Z`
- **Cert URL:** `https://api.sandbox.paypal.com/v1/notifications/certs/CERT-360caa42-fca2a594-bf9ab596`
- **Auth Algo:** `SHA256withRSA`

### Cryptographic Signature Verification Call
```http
POST /v1/notifications/verify-webhook-signature HTTP/1.1
Host: api-m.sandbox.paypal.com
Authorization: Bearer [REDACTED_ACCESS_TOKEN]
Content-Type: application/json

{
  "auth_algo": "SHA256withRSA",
  "cert_url": "https://api.sandbox.paypal.com/v1/notifications/certs/CERT-360caa42-fca2a594-bf9ab596",
  "transmission_id": "253ba2d7-c58a-11f1-bf23-25bbbf2ee80d",
  "transmission_sig": "EL+U/KTbtVM4fVQakZrX2I9MQCnBqVRaMxmHLD72wjdmkpy8m9t/QcGL4QRM12cLyS2YGfJWI7Acxh+LSgCuaRkxOfZm0QFv/6z+U6es0QYMxUeMiX10Q2tpTxFxbPEdV9/8nZcc5BhxisEMrwA8YAgTCsnAIYOxa34d3JYRedkV6T7bFm0ZO6Si8CNMc70wIVJs6gf+g8Pa21UP8IWROaltaMgiNZAw9Fy8syyYEa8Pv19uEydZcB0dSVxFqvZkOHxtHR7j7rYn0CWy9QkBUbSddxCPvnXGH7VhDnzgiqMpjH8j+d23FYHZjMF9xh/KN0Jww4Wg4gpjo7QJVbHdfw==",
  "transmission_time": "2026-10-11T15:40:54Z",
  "webhook_id": "2CM44879CN748720J",
  "webhook_event": { ... }
}
```

### Raw Verification Response
```http
HTTP/1.1 200 OK
Content-Type: application/json
```
```json
{
  "verification_status": "SUCCESS"
}
```

### Evaluation
- **Classification:** **PASS (Real sandbox-generated event verified successfully)**
- **Verification Status:** `SUCCESS`
- **Simulator Events:** None encountered during the live buyer flow. Simulator events are isolated and classified separately as "unverifiable".
- **Blocker:** None.
