import { authDetails, cashfreeClient } from './cashfree.js';
import { razorpayClient } from './razorpay.js';
import { HttpError } from './validation.js';

export const recordProvider = (record) => record?.provider ?? 'cashfree';
export const providerName = (provider) => provider === 'razorpay' ? 'Razorpay' : 'Cashfree';

export function gatewayFilter(config) {
  return { mode: config.mode, provider: config.provider === 'cashfree' ? { $in: ['cashfree', null] } : config.provider };
}

export function billingGateway(config) {
  if (config.provider === 'razorpay' && !config.enabled) {
    throw new HttpError(503, 'Razorpay AutoPay is unavailable right now.', 'BILLING_UNAVAILABLE');
  }
  return config.provider === 'razorpay' ? razorpayClient(config) : cashfreeClient(config);
}

export function mandateSnapshot(mandate, remote) {
  if (recordProvider(mandate) === 'razorpay') return remote;
  const auth = authDetails(remote);
  const method = auth?.payment_group;
  const card = auth?.payment_method?.card;
  const suffix = card?.card_number?.match?.(/^(?:[Xx* -]+)(\d{4})$/)?.[1] ?? card?.card_last_four;
  let state = 'pending';
  if (['CUSTOMER_CANCELLED', 'CANCELLED', 'EXPIRED', 'COMPLETED'].includes(remote?.subscription_status)) state = 'revoked';
  else if (['FAILED', 'CANCELLED', 'EXPIRED'].includes(auth?.authorization_status)) state = 'failed';
  else if (remote?.subscription_status === 'ACTIVE' && ['SUCCESS', 'ACTIVE'].includes(auth?.authorization_status)) state = 'authorized';
  return {
    reference: remote?.subscription_id,
    id: remote?.cf_subscription_id ? String(remote.cf_subscription_id) : undefined,
    customerId: remote?.customer_details?.customer_id ? String(remote.customer_details.customer_id) : undefined,
    amountCents: [0, '0', '0.00'].includes(auth?.authorization_amount) ? 0 : undefined,
    currency: remote?.plan_details?.plan_currency,
    maxCents: remote?.plan_details?.plan_type === 'ON_DEMAND' ? Math.round(Number(remote.plan_details.plan_max_amount) * 100) : undefined,
    state, method, last4: method === 'card' && /^\d{4}$/.test(suffix ?? '') ? suffix : undefined,
    sessionId: remote?.subscription_session_id,
  };
}

export function paymentSnapshot(mandate, data) {
  if (recordProvider(mandate) === 'razorpay') return data;
  return {
    reference: data?.payment_id, mandateReference: data?.payment_type === 'CHARGE' ? data.subscription_id : undefined,
    mandateId: data?.cf_subscription_id ? String(data.cf_subscription_id) : undefined,
    amountCents: Math.round(Number(data?.payment_amount) * 100), currency: data?.payment_currency,
    paymentId: data?.cf_payment_id ? String(data.cf_payment_id) : undefined,
    status: { SUCCESS: 'paid', FAILED: 'failed', CANCELLED: 'cancelled' }[data?.payment_status],
  };
}
