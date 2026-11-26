import { createHmac, timingSafeEqual } from 'node:crypto';
import { planById } from '../../shared/billing.js';
import { billingConfig } from './billing-config.js';
import { HttpError } from './validation.js';

export class CashfreeError extends HttpError {
  constructor(status) {
    super(502, 'Cashfree is temporarily unable to process this request. Try again or check your billing status.', 'GATEWAY_UNAVAILABLE');
    this.providerStatus = status;
  }
}

export function cashfreeClient(config = billingConfig(), transport = fetch) {
  if (!config.enabled) throw new HttpError(503, 'Cashfree checkout is unavailable in this environment.', 'BILLING_UNAVAILABLE');
  const base = config.mode === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
  async function request(path, body, key) {
    try {
      const response = await transport(base + path, {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: {
          'x-api-version': '2026-01-01', 'x-client-id': config.clientId, 'x-client-secret': config.secret,
          accept: 'application/json', 'content-type': 'application/json', ...(key && { 'x-idempotency-key': key }),
        },
        ...(body && { body: JSON.stringify(body) }),
      });
      if (!response.ok) throw new CashfreeError(response.status);
      return await response.json();
    } catch (error) {
      if (error instanceof CashfreeError) throw error;
      throw new CashfreeError();
    }
  }
  return {
    create(mandate, user, phone, returnUrl) {
      const id = mandateId(mandate);
      return request('/subscriptions', {
        subscription_id: id,
        customer_details: { customer_name: user.name || 'BurnRate customer', customer_email: user.email, customer_phone: phone },
        plan_details: {
          plan_name: `BurnRate ${planById(mandate.terms.plan).name} ${mandate.terms.cycle}`,
          plan_type: 'ON_DEMAND', plan_currency: 'INR', plan_max_amount: mandate.terms.amountCents / 100,
        },
        authorization_details: { authorization_amount: 0, authorization_amount_refund: false, payment_methods: mandate.methods },
        subscription_meta: { return_url: returnUrl, session_id_expiry: mandate.checkoutExpires.toISOString() },
        subscription_tags: { burnrate_customer_ref: mandate.merchantCustomerRef },
      }, mandate.requestId);
    },
    get(mandate) { return request(`/subscriptions/${mandateId(mandate)}`); },
    cancel(mandate) {
      const id = mandateId(mandate);
      return request(`/subscriptions/${id}/manage`, { subscription_id: id, action: 'CANCEL' });
    },
    charge(mandate, payment) {
      return request('/subscriptions/pay', {
        subscription_id: mandateId(mandate), payment_id: paymentId(payment), payment_type: 'CHARGE',
        payment_amount: payment.terms.amountCents / 100, payment_schedule_date: payment.scheduledAt.toISOString(),
        payment_remarks: 'BurnRate subscription renewal',
      }, payment.requestId);
    },
    cancelPayment(mandate, payment) {
      const id = paymentId(payment);
      return request(`/subscriptions/${mandateId(mandate)}/payments/${id}/manage`, { payment_id: id, action: 'CANCEL' });
    },
    getPayment(mandate, payment) {
      return request(`/subscriptions/${mandateId(mandate)}/payments/${paymentId(payment)}`);
    },
  };
}

export const mandateId = (mandate) => `brm-${mandate._id}`;
export const paymentId = (payment) => `brp-${payment._id}`;
export const authDetails = (remote) => remote?.authorisation_details ?? remote?.authorization_details;

export function verifiedWebhook(raw, timestamp, signature, secret) {
  if (!Buffer.isBuffer(raw) || !/^\d{10,16}$/.test(timestamp || '') || !/^[A-Za-z0-9+/]{43}=$/.test(signature || '') || !secret) return null;
  const expected = createHmac('sha256', secret).update(timestamp).update(raw).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'base64'))) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
