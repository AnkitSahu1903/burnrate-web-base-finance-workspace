import { configuredPublicOrigin } from './app-origin.js';
import { billingSelection, planById, priceTerms, validWorkspaceCount } from '../../shared/billing.js';
import { campaignRule, invalidPromo, promoCode, quotePromo } from './admin-promotions.js';
import { publicSite } from './site-content.js';
import { settingEnabled } from './admin-settings.js';
import { HttpError } from './validation.js';

export const billingMode = () => process.env.BILLING_MODE || 'disabled';
export const trialEnrollmentEnabled = () => settingEnabled('trial-enrollment');
export const billingRequired = () => process.env.NODE_ENV === 'production' || billingMode() !== 'disabled';

export function selectedPlan(input) {
  const selection = billingSelection(input?.plan, input?.cycle);
  if (!selection) throw new HttpError(400, 'Choose a valid BurnRate plan and billing period.');
  return selection;
}

export function checkoutSelection(input) {
  const selection = selectedPlan(input);
  if (input.seats === undefined && input.workspaces === undefined) return selection;
  const { seats = 1, workspaces = 1 } = input;
  const limit = planById(selection.plan).seats;
  if (!Number.isInteger(seats) || seats < 1 || seats > limit) throw new HttpError(400, `Choose between 1 and ${limit} users per workspace.`);
  if (!validWorkspaceCount({ ...selection, seats, workspaces })) throw new HttpError(400, 'Enter a valid number of workspaces.');
  return { ...selection, seats, workspaces };
}

export function billingConfig() {
  const mode = billingMode();
  const provider = process.env.BILLING_PROVIDER || (process.env.CASHFREE_CLIENT_ID && !process.env.RAZORPAY_KEY_ID ? 'cashfree' : 'razorpay');
  const razorpay = provider === 'razorpay';
  const clientId = (razorpay ? process.env.RAZORPAY_KEY_ID : process.env.CASHFREE_CLIENT_ID)?.trim();
  const secret = (razorpay ? process.env.RAZORPAY_KEY_SECRET : process.env.CASHFREE_CLIENT_SECRET)?.trim();
  const webhookSecret = razorpay ? process.env.RAZORPAY_WEBHOOK_SECRET?.trim() : secret;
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
  const liveReady = taxConfigured && configuredPublicOrigin()?.startsWith('https://') && process.env.BILLING_LIVE_CONFIRMED === 'true';
  const credentialsReady = Boolean(clientId && secret && (mode === 'sandbox' || liveReady));
  const paymentLinksEnabled = Boolean(razorpay && credentialsReady &&
    clientId.startsWith(mode === 'production' ? 'rzp_live_' : 'rzp_test_') && (mode === 'sandbox' || webhookSecret));
  const enabled = razorpay ? paymentLinksEnabled && (mode === 'sandbox' || process.env.RAZORPAY_EMANDATE_CONFIRMED === 'true') :
    credentialsReady && methods.length > 0;
  if (!razorpay && mode === 'production' && (/^test/i.test(clientId ?? '') || /^test/i.test(secret ?? ''))) throw new Error('Use production Cashfree credentials in production billing mode.');
  if (!razorpay && mode === 'production' && (/^test/i.test(clientId ?? '') || /^test/i.test(secret ?? ''))) throw new Error('Use production Cashfree credentials in production billing mode.');
  const paymentLimits = razorpay ? { enach: 1_000_000_000 } : { upi: upiLimit * 100 };
  return { mode, provider, enabled, paymentLinksEnabled, clientId, secret, webhookSecret, methods, taxConfigured, taxBps, graceHours, paymentLimits };
}

export async function pricingConfig(session = null, config = billingConfig()) {
  return { ...config, prices: (await publicSite(session)).plans };
}

export function requirePurchasable(selection, config) {
  if (config.prices?.[selection.plan]?.available === false) throw new HttpError(409, 'This plan is no longer available for new orders.', 'PLAN_UNAVAILABLE');
}

export function currentTerms(selection, config = billingConfig()) {
  if (!validWorkspaceCount({ ...selection, workspaces: selection.workspaces ?? 1 }, config.prices)) {
    throw new HttpError(400, 'Enter a valid number of workspaces.');
  }
  return priceTerms(selection, config.taxBps, config.prices);
}

function checkoutPromo(code) {
  let codes;
  try { codes = JSON.parse(process.env.BILLING_PROMO_CODES || '{}'); } catch {
    throw new Error('Invalid billing promo configuration.');
  }
  if (!codes || typeof codes !== 'object' || Array.isArray(codes)) throw new Error('Invalid billing promo configuration.');
  const rule = Object.hasOwn(codes, code) ? codes[code] : null;
  if (!rule || typeof rule !== 'object' || Object.keys(rule).length !== 1) throw invalidPromo();
  const { percent, amountPaise } = rule;
  if (typeof percent === 'number' && percent > 0 && percent < 100 && Number(percent.toFixed(2)) === percent) return { code, percent };
  if (Number.isSafeInteger(amountPaise) && amountPaise > 0) return { code, amountPaise };
  throw invalidPromo();
}

export async function promoCheckoutTerms(selection, value, config = billingConfig(), options = {}) {
  const code = promoCode(value);
  const priced = config.prices ? config : await pricingConfig(options.session, config);
  const regularTerms = currentTerms(selection, priced);
  const rule = await campaignRule(code, config.mode, regularTerms, options) ?? checkoutPromo(code);
  return quotePromo(regularTerms, config.taxBps, rule);
}
