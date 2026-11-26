import { basePrice, billingSelection } from '../../shared/billing.js';
import { HttpError } from './validation.js';

export const billingMode = () => process.env.BILLING_MODE || 'disabled';
export const trialEnrollmentEnabled = () => process.env.NODE_ENV !== 'production' || billingConfig().enabled;
export const billingRequired = () => billingMode() !== 'disabled' && trialEnrollmentEnabled();

export function selectedPlan(input) {
  const selection = billingSelection(input?.plan, input?.cycle);
  if (!selection) throw new HttpError(400, 'Choose a valid BurnRate plan and billing period.');
  return selection;
}

export function billingConfig() {
  const mode = billingMode();
  const provider = process.env.BILLING_PROVIDER || 'cashfree';
  const razorpay = provider === 'razorpay';
  const clientId = razorpay ? process.env.RAZORPAY_KEY_ID : process.env.CASHFREE_CLIENT_ID;
  const secret = razorpay ? process.env.RAZORPAY_KEY_SECRET : process.env.CASHFREE_CLIENT_SECRET;
  const webhookSecret = razorpay ? process.env.RAZORPAY_WEBHOOK_SECRET : secret;
  const methods = razorpay ? ['enach'] : (process.env.CASHFREE_ZERO_AUTH_METHODS || '').split(',').map((method) => method.trim()).filter(Boolean);
  const taxSetting = process.env.BILLING_TAX_BPS?.trim() || (razorpay ? '1800' : '');
  const taxBps = Number(taxSetting || 0);
  const taxConfigured = Boolean(taxSetting) && Number.isInteger(taxBps) && taxBps >= 0 && taxBps <= 10000;
  const graceHours = Number(process.env.BILLING_GRACE_HOURS ?? 96);
  const trialPolicy = process.env.BILLING_TRIAL_POLICY || 'account';
  const upiLimit = Number(process.env.CASHFREE_UPI_LIMIT_INR ?? 15000);
  if (mode === 'disabled') return { mode, provider, enabled: false, taxConfigured, taxBps: taxConfigured ? taxBps : 0 };
  if (!['cashfree', 'razorpay'].includes(provider) || !['sandbox', 'production'].includes(mode) || !Number.isInteger(taxBps) || taxBps < 0 || taxBps > 10000 ||
      !Number.isInteger(graceHours) || graceHours < 24 || graceHours > 720 ||
      !Number.isFinite(upiLimit) || upiLimit < 1 || !['account', 'business'].includes(trialPolicy) || methods.some((method) => !['upi', 'card', 'enach'].includes(method))) {
    throw new Error('Invalid billing configuration.');
  }
  const razorpayReady = !razorpay || (clientId?.startsWith(mode === 'production' ? 'rzp_live_' : 'rzp_test_') &&
    (mode === 'sandbox' || (webhookSecret && process.env.RAZORPAY_EMANDATE_CONFIRMED === 'true')));
  const enabled = Boolean(clientId && secret && methods.length && razorpayReady && (mode === 'sandbox' ||
    (taxConfigured && process.env.APP_URL?.startsWith('https://') && process.env.BILLING_LIVE_CONFIRMED === 'true')));
  if (!razorpay && mode === 'production' && (/^test/i.test(clientId ?? '') || /^test/i.test(secret ?? ''))) throw new Error('Use production Cashfree credentials in production billing mode.');
  return { mode, provider, enabled, clientId, secret, webhookSecret, methods, taxConfigured, taxBps, graceHours, upiLimit };
}

export function currentTerms(selection, config = billingConfig()) {
  const baseCents = basePrice(selection);
  const taxCents = Math.round(baseCents * config.taxBps / 10000);
  return { ...selection, baseCents, taxCents, amountCents: baseCents + taxCents };
}

export function eligiblePaymentMethods(terms, config) {
  return (config.methods ?? []).filter((method) => method !== 'upi' || terms.amountCents <= config.upiLimit * 100);
}
