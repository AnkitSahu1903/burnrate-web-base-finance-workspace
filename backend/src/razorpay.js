import { createHmac, timingSafeEqual } from 'node:crypto';
import Razorpay from 'razorpay';
import { planById } from '../../shared/billing.js';
import { HttpError } from './validation.js';

const api = 'https://api.razorpay.com/v1';
const second = 1000;
const year = 365 * 24 * 60 * 60;
const idPattern = {
  invoice: /^inv_[A-Za-z0-9]+$/, order: /^order_[A-Za-z0-9]+$/,
  payment: /^pay_[A-Za-z0-9]+$/, token: /^token_[A-Za-z0-9]+$/, customer: /^cust_[A-Za-z0-9]+$/,
  link: /^plink_[A-Za-z0-9]+$/,
};

export function razorpayId(type, value) {
  return typeof value === 'string' && idPattern[type].test(value) ? value : null;
}

export class RazorpayError extends HttpError {
  constructor(status) {
    const denied = [401, 403].includes(status);
    const rejected = [400, 422].includes(status);
    super(denied ? 503 : 502, denied ? 'Razorpay could not authorize this checkout. Contact BurnRate support.' :
      rejected ? 'Razorpay rejected the checkout request. Refresh Plan and Billing or try a different payment option.' :
        'Razorpay is not responding as expected. Try again from Plan and Billing.', denied ? 'GATEWAY_ACCESS_DENIED' :
          rejected ? 'GATEWAY_REJECTED' : 'GATEWAY_UNAVAILABLE');
    this.providerStatus = status;
  }
}

function invalid(message) {
  throw new HttpError(502, message, 'INVALID_GATEWAY_RESPONSE');
}

function hostedUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password &&
      ['rzp.io', 'razorpay.com', 'checkout.razorpay.com', 'pages.razorpay.com'].includes(url.hostname)) return url.href;
  } catch {
    // Reject malformed or unrelated URLs returned by checkout.
  }
  return null;
}

const reference = (mandate) => `brm-${mandate._id}`;
const receipt = (payment) => `brp-${payment._id}`;
const upgradeReference = (upgrade) => `bru-${upgrade._id}`;
const standardReceipt = (upgrade) => `brs-${upgrade._id}`;
const epoch = (date) => Math.floor(+date / second);

export function razorpayClient(config, transport = fetch) {
  const authorization = 'Basic ' + Buffer.from(config.clientId + ':' + config.secret).toString('base64');
  async function request(path, body, method = body === undefined ? 'GET' : 'POST') {
    try {
      const response = await transport(api + path, {
        method, redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { Authorization: authorization, Accept: 'application/json', 'Content-Type': 'application/json' },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      if (!response.ok) throw new RazorpayError(response.status);
      return response.status === 204 ? {} : await response.json();
    } catch (error) {
      if (error instanceof RazorpayError) throw error;
      throw new RazorpayError();
    }
  }

  function registration(mandate, invoice) {
    if (invoice.receipt !== reference(mandate) || invoice.amount !== 0 || invoice.currency !== 'INR' ||
        !razorpayId('invoice', invoice.id) || !razorpayId('order', invoice.order_id) || !razorpayId('customer', invoice.customer_id) ||
        (mandate.gatewayId && mandate.gatewayId !== invoice.id) ||
        (mandate.gatewayOrderId && mandate.gatewayOrderId !== invoice.order_id) ||
        (mandate.customerId && mandate.customerId !== invoice.customer_id)) {
      invalid('Razorpay returned registration details that do not match this ₹0 authorization.');
    }
    const checkoutUrl = invoice.status === 'issued' ? hostedUrl(invoice.short_url) : null;
    if (invoice.status === 'issued' && !checkoutUrl) invalid('Razorpay did not provide a valid AutoPay checkout link.');
    return {
      reference: invoice.receipt, id: invoice.id, orderId: invoice.order_id, customerId: invoice.customer_id,
      amountCents: invoice.amount, currency: invoice.currency, method: 'enach',
      state: ['cancelled', 'expired'].includes(invoice.status) ? 'revoked' : 'pending',
      checkoutUrl,
    };
  }

  async function readRegistration(mandate) {
    let invoice;
    if (mandate.gatewayId) {
      invoice = await request(`/invoices/${mandate.gatewayId}`);
    } else if (mandate.gatewayCreationStartedAt) {
      const { items } = await request('/invoices?' + new URLSearchParams({ type: 'link', receipt: reference(mandate) }));
      if (!Array.isArray(items)) invalid('Razorpay returned an invalid list of AutoPay links.');
      const matches = items.filter((item) => item.receipt === reference(mandate));
      if (matches.length > 1) invalid('More than one Razorpay link matches this AutoPay request.');
      [invoice] = matches;
    }
    if (!invoice) throw new RazorpayError(404);
    const result = registration(mandate, invoice);
    if (invoice.status !== 'paid' || !razorpayId('payment', invoice.payment_id)) {
      if (invoice.status === 'cancelled' || +mandate.checkoutExpires > Date.now()) return result;
      const { items } = await request(`/orders/${invoice.order_id}/payments`);
      const processing = items?.some((payment) => payment.order_id === invoice.order_id && payment.amount === 0 &&
        payment.currency === 'INR' && payment.method === 'emandate' && ['created', 'authorized', 'captured'].includes(payment.status));
      return processing ? { ...result, state: 'pending', bankPending: true } : result;
    }
    result.bankPending = true;
    const payment = await request(`/payments/${invoice.payment_id}`);
    if (payment.id !== invoice.payment_id || payment.order_id !== invoice.order_id || payment.amount !== 0 ||
        payment.currency !== 'INR' || payment.method !== 'emandate' ||
        (payment.customer_id && payment.customer_id !== invoice.customer_id)) {
      invalid('Razorpay returned an authorization that does not match this registration.');
    }
    if (payment.status === 'failed') return { ...result, state: 'failed' };
    if (payment.status !== 'captured' || !razorpayId('token', payment.token_id)) return result;
    const { items } = await request(`/customers/${invoice.customer_id}/tokens`);
    const token = items?.find(({ id }) => id === payment.token_id);
    if (!token) return { ...result, state: mandate.gatewayTokenId ? 'revoked' : 'pending' };
    const status = token.recurring_details?.status;
    if (status === 'cancelled' || (Number.isInteger(token.expired_at) && token.expired_at <= Date.now() / second)) {
      return { ...result, tokenId: token.id, state: 'revoked' };
    }
    if (status === 'paused') return { ...result, tokenId: token.id, state: 'paused' };
    if (status === 'rejected') return { ...result, tokenId: token.id, state: 'failed' };
    if (status !== 'confirmed') return { ...result, tokenId: token.id };
    if (token.method !== 'emandate' || token.recurring !== true || token.max_amount !== mandate.terms.amountCents ||
        !Number.isInteger(token.expired_at) || token.expired_at <= Date.now() / second) {
      invalid('Razorpay did not confirm an active mandate for the agreed renewal amount.');
    }
    return { ...result, state: 'authorized', tokenId: token.id, maxCents: token.max_amount };
  }

  function assertOrder(order, payment) {
    if (!razorpayId('order', order.id) || order.receipt !== receipt(payment) ||
        order.amount !== payment.terms.amountCents || order.currency !== 'INR' ||
        (payment.gatewayOrderId && payment.gatewayOrderId !== order.id)) {
      invalid('Razorpay returned an order that does not match this renewal.');
    }
  }

  return {
    async createUpgradeLink(upgrade, callbackUrl) {
      return request('/payment_links', {
        amount: upgrade.terms.amountCents, currency: 'INR', accept_partial: false,
        reference_id: upgradeReference(upgrade), expire_by: epoch(upgrade.expiresAt),
        description: `BurnRate ${planById(upgrade.terms.plan).name} · ${upgrade.terms.cycle} ${upgrade.oneTime ? 'subscription payment' : 'upgrade'}`,
        notify: { sms: false, email: false }, reminder_enable: false, callback_url: callbackUrl, callback_method: 'get',
      });
    },
    async getUpgradeLink(upgrade) {
      if (upgrade.gatewayId) {
        if (!razorpayId('link', upgrade.gatewayId)) invalid('The Razorpay upgrade link is invalid.');
        return request(`/payment_links/${upgrade.gatewayId}`);
      }
      const { payment_links: links } = await request('/payment_links?' + new URLSearchParams({ reference_id: upgradeReference(upgrade) }));
      if (!Array.isArray(links) || links.length > 1) invalid('Razorpay could not identify the upgrade link.');
      return links[0];
    },
    cancelUpgradeLink(id) {
      if (!razorpayId('link', id)) invalid('The Razorpay upgrade link is invalid.');
      return request(`/payment_links/${id}/cancel`, {});
    },
    async create(mandate, user, phone) {
      const expiry = epoch(mandate.checkoutExpires);
      const invoice = await request('/subscription_registration/auth_links', {
        customer: { name: user.name?.trim().slice(0, 50) || 'BurnRate customer', email: user.email, contact: phone },
        type: 'link', amount: 0, currency: 'INR',
        description: `BurnRate ${planById(mandate.terms.plan).name} ${mandate.terms.cycle} bank mandate`,
        subscription_registration: {
          method: 'emandate', auth_type: mandate.authType ?? 'netbanking', max_amount: mandate.terms.amountCents,
          expire_at: expiry + 5 * year,
        },
        receipt: reference(mandate), expire_by: expiry, sms_notify: false, email_notify: false,
      });
      return registration(mandate, invoice);
    },
    get: readRegistration,
    async cancel(mandate) {
      const current = await readRegistration(mandate);
      if (current.tokenId && current.state !== 'revoked') {
        await request(`/customers/${current.customerId}/tokens/${current.tokenId}`, undefined, 'DELETE');
      } else if (current.checkoutUrl) {
        await request(`/invoices/${current.id}/cancel`, {});
      }
    },
    async getOrder(payment) {
      let order;
      if (payment.gatewayOrderId) {
        order = await request(`/orders/${payment.gatewayOrderId}`);
      } else {
        const { items } = await request('/orders?' + new URLSearchParams({ receipt: receipt(payment), count: '2' }));
        const matches = (items ?? []).filter((item) => item.receipt === receipt(payment));
        if (matches.length > 1) invalid('More than one Razorpay order matches this renewal.');
        [order] = matches;
      }
      if (order) assertOrder(order, payment);
      return order;
    },
    async createOrder(payment) {
      const order = await request('/orders', {
        amount: payment.terms.amountCents, currency: 'INR', payment_capture: true, receipt: receipt(payment),
      });
      assertOrder(order, payment);
      return order;
    },
    async charge(mandate, payment) {
      if (!razorpayId('order', payment.gatewayOrderId) || !razorpayId('token', mandate.gatewayTokenId) ||
          !razorpayId('customer', mandate.customerId)) invalid('The Razorpay renewal is missing its verified order or mandate.');
      const customer = await request(`/customers/${mandate.customerId}`);
      if (customer.id !== mandate.customerId || typeof customer.email !== 'string' || !customer.email ||
          typeof customer.contact !== 'string' || !customer.contact) invalid('Razorpay customer contact details are unavailable.');
      const result = await request('/payments/create/recurring', {
        email: customer.email, contact: customer.contact, amount: payment.terms.amountCents,
        currency: 'INR', order_id: payment.gatewayOrderId, customer_id: mandate.customerId,
        token: mandate.gatewayTokenId, recurring: true, description: 'BurnRate subscription renewal',
      });
      const id = razorpayId('payment', result.razorpay_payment_id ?? result.id);
      if (!id || (result.razorpay_order_id ?? result.order_id) !== payment.gatewayOrderId) {
        invalid('Razorpay did not identify the submitted renewal.');
      }
      return id;
    },
    async getPayment(mandate, payment) {
      if (!payment.gatewayOrderId) return null;
      const { items } = await request(`/orders/${payment.gatewayOrderId}/payments`);
      const candidates = items ?? [];
      if (candidates.length > 1) invalid('Multiple Razorpay payments matched a single renewal.');
      const [item] = candidates;
      if (!item) return null;
      if (!razorpayId('payment', item.id) || item.order_id !== payment.gatewayOrderId ||
          item.amount !== payment.terms.amountCents || item.currency !== 'INR' || item.method !== 'emandate' ||
          (item.customer_id && item.customer_id !== mandate.customerId) ||
          (item.token_id && item.token_id !== mandate.gatewayTokenId)) invalid('The Razorpay payment differs from the authorized renewal.');
      return {
        reference: receipt(payment), mandateReference: reference(mandate), amountCents: item.amount,
        currency: item.currency, paymentId: item.id, status: { captured: 'paid', failed: 'failed' }[item.status] || 'pending',
      };
    },
  };
}

export function upgradeLinkSnapshot(upgrade, link) {
  if (!link || !razorpayId('link', link.id) || (upgrade.gatewayId && upgrade.gatewayId !== link.id) ||
      link.reference_id !== upgradeReference(upgrade) || link.amount !== upgrade.terms.amountCents || link.currency !== 'INR' ||
      !['created', 'expired', 'cancelled', 'paid'].includes(link.status)) invalid('Razorpay returned a payment link that differs from this upgrade.');
  const payment = link.status === 'paid' && Array.isArray(link.payments) ? link.payments.find((row) =>
    row.status === 'captured' && (row.plink_id == null || row.plink_id === link.id) &&
    row.amount === link.amount && razorpayId('payment', row.payment_id)) : null;
  if (link.status === 'paid' && (link.amount_paid !== link.amount || !payment)) invalid('Razorpay has not confirmed the full upgrade payment.');
  const url = link.status === 'created' ? hostedUrl(link.short_url) : null;
  if (link.status === 'created' && !url) invalid('Razorpay returned an invalid checkout URL.');
  return { id: link.id, status: link.status, url, paymentId: payment?.payment_id };
}

export function razorpayStandardCheckout(config) {
  const client = new Razorpay({ key_id: config.clientId, key_secret: config.secret });
  Object.assign(client.api.rq.defaults, { timeout: 8000, maxRedirects: 0 });
  async function request(call) {
    try {
      return await call();
    } catch (error) {
      const denied = [401, 403].includes(error.statusCode);
      const failure = new HttpError(denied ? 401 : 500,
        denied ? 'Razorpay rejected the server’s payment credentials.' : 'Razorpay could not complete the request.',
        denied ? 'GATEWAY_ACCESS_DENIED' : 'GATEWAY_UNAVAILABLE');
      failure.providerStatus = error.statusCode;
      throw failure;
    }
  }

  function assertStandardOrder(checkout, order) {
    if (!razorpayId('order', order?.id) || order.receipt !== standardReceipt(checkout) || order.currency !== 'INR' ||
        order.amount !== checkout.terms.amountCents || (checkout.gatewayOrderId && order.id !== checkout.gatewayOrderId) ||
        !['created', 'attempted', 'paid'].includes(order.status)) invalid('Razorpay returned an order that does not match this checkout.');
    return order;
  }

  function verifyStandardPayment(checkout, orderId, payment) {
    if (!razorpayId('payment', payment?.id) || payment.order_id !== orderId || payment.currency !== 'INR' ||
        payment.amount !== checkout.terms.amountCents) invalid('Razorpay returned a payment that does not match this checkout.');
    return payment.status === 'captured' && !payment.amount_refunded ? payment.id : null;
  }

  return {
    async createOrder(checkout) {
      const order = await request(() => client.orders.create({
        amount: checkout.terms.amountCents, currency: 'INR', receipt: standardReceipt(checkout),
      }));
      return assertStandardOrder(checkout, order);
    },
    async getOrder(checkout) {
      if (checkout.gatewayOrderId) {
        if (!razorpayId('order', checkout.gatewayOrderId)) invalid('This checkout has an invalid Razorpay order.');
        return assertStandardOrder(checkout, await request(() => client.orders.fetch(checkout.gatewayOrderId)));
      }
      const { items } = await request(() => client.orders.all({ receipt: standardReceipt(checkout) }));
      if (!Array.isArray(items)) invalid('Razorpay returned an invalid list of orders.');
      const matches = items.filter((order) => order.receipt === standardReceipt(checkout));
      if (matches.length > 1) invalid('More than one Razorpay order matches this checkout.');
      return matches.length ? assertStandardOrder(checkout, matches[0]) : null;
    },
    async failedAttemptsOnly(order) {
      if (order.status !== 'attempted' || order.amount_paid !== 0 ||
          !Number.isSafeInteger(order.attempts) || order.attempts < 1) return false;
      const { items } = await request(() => client.orders.fetchPayments(order.id));
      if (!Array.isArray(items)) invalid('Razorpay returned an invalid list of payment attempts.');
      return items.length === order.attempts && items.every((payment) =>
        razorpayId('payment', payment?.id) && payment.order_id === order.id && payment.amount === order.amount &&
        payment.status === 'failed') && new Set(items.map(({ id }) => id)).size === order.attempts;
    },
    async capturedPayment(checkout, order, paymentId) {
      if (paymentId) {
        const payment = await request(() => client.payments.fetch(paymentId));
        if (payment?.id !== paymentId) invalid('Razorpay returned an unexpected payment.');
        return verifyStandardPayment(checkout, order.id, payment);
      }
      if (order.status !== 'paid') return null;
      const { items } = await request(() => client.orders.fetchPayments(order.id));
      const payment = items?.find((item) => item.status === 'captured' && !item.amount_refunded);
      return payment ? verifyStandardPayment(checkout, order.id, payment) : null;
    },
  };
}

export function verifiedCheckoutSignature(orderId, paymentId, signature, secret) {
  if (!secret || !razorpayId('order', orderId) || !razorpayId('payment', paymentId) ||
      typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

export function verifiedUpgradeReturn(query, secret) {
  const { razorpay_payment_link_id: id, razorpay_payment_link_reference_id: reference,
    razorpay_payment_link_status: status, razorpay_payment_id: payment, razorpay_signature: signature } = query;
  if (!secret || !razorpayId('link', id) || !razorpayId('payment', payment) || status !== 'paid' ||
      typeof reference !== 'string' || !/^bru-[a-f0-9]{24}$/.test(reference) || typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return null;
  const expected = createHmac('sha256', secret).update([id, reference, status, payment].join('|')).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex')) ? { id, upgradeId: reference.slice(4) } : null;
}

export function verifiedRazorpayWebhook(raw, signature, secret) {
  if (!Buffer.isBuffer(raw) || !secret || !/^[a-f0-9]{64}$/i.test(signature || '')) return null;
  const expected = createHmac('sha256', secret).update(raw).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
