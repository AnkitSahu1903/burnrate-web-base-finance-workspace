import { isPlanUpgrade, nextPeriod, seatCount, workspaceCount } from '../../shared/billing.js';
import { accessTerms } from './billing-access.js';
import { billingConfig, checkoutSelection, currentTerms } from './billing-config.js';
import { recordProvider } from './billing-gateways.js';
import { BillingMandate, BillingPayment, BillingSubscription, BillingUpgrade } from './billing-models.js';
import { assertBillingOwner, billingTransaction, recordEvent, scheduleNotice } from './billing-subscriptions.js';
import { razorpayClient, upgradeLinkSnapshot } from './razorpay.js';
import { HttpError } from './validation.js';

export const upgradeCheckoutEnabled = (config) => config.enabled && config.provider === 'razorpay';

function gatewayForUpgrade(upgrade, config = billingConfig()) {
  if (!upgradeCheckoutEnabled(config) || (upgrade && upgrade.mode !== config.mode)) {
    throw new HttpError(503, 'Razorpay upgrade checkout is unavailable.', 'BILLING_UNAVAILABLE');
  }
  return razorpayClient(config);
}

async function reserveUpgrade(company, input, config, now) {
  return billingTransaction(async (session) => {
    const subscription = await BillingSubscription.findOne({ company: company._id }).session(session);
    if (!subscription) throw new HttpError(409, 'Start a workspace plan before upgrading.');
    const current = accessTerms(subscription);
    if (!isPlanUpgrade(current.plan, input.plan)) throw new HttpError(400, 'Choose a higher plan to upgrade.');
    if (subscription.mandate && (subscription.mode !== config.mode || recordProvider(subscription) !== config.provider)) {
      throw new HttpError(409, 'This workspace has an AutoPay mandate in another payment environment.');
    }
    const selection = checkoutSelection({ plan: input.plan, cycle: current.cycle, seats: seatCount(current), workspaces: workspaceCount(current) });
    const terms = currentTerms(selection, config);
    if (input.amountCents !== terms.amountCents) throw new HttpError(409, 'The upgrade amount changed. Refresh your plan details.');
    if (subscription.pendingUpgrade) {
      const saved = await BillingUpgrade.findById(subscription.pendingUpgrade).session(session);
      if (saved?.status === 'open') {
        if (saved.terms.plan !== terms.plan || saved.terms.amountCents !== terms.amountCents) {
          throw new HttpError(409, 'Close the existing upgrade checkout before selecting a different plan.');
        }
        return saved;
      }
    }
    if (subscription.pendingMandate) throw new HttpError(409, 'Finish or close your pending AutoPay setup before upgrading.');
    if (subscription.payment && await BillingPayment.exists({ _id: subscription.payment,
      status: { $in: ['queued', 'submitting', 'pending'] } }).session(session)) {
      throw new HttpError(409, 'Wait for the current payment to finish before upgrading.');
    }
    const [upgrade] = await BillingUpgrade.create([{ company: company._id, subscription: subscription._id, terms,
      mode: config.mode, status: 'open', expiresAt: new Date(+now + 45 * 60_000) }], { session });
    subscription.pendingUpgrade = upgrade._id;
    await subscription.save({ session });
    return upgrade;
  });
}

export async function beginUpgrade(user, company, input, origin) {
  if (!company) throw new HttpError(409, 'Create a workspace before upgrading.');
  assertBillingOwner(user, company);
  const config = billingConfig();
  const gateway = gatewayForUpgrade(null, config);
  const now = new Date();
  const upgrade = await reserveUpgrade(company, input, config, now);
  let link = await gateway.getUpgradeLink(upgrade);
  if (!link && +upgrade.expiresAt > +now) {
    const claimed = await BillingUpgrade.updateOne({ _id: upgrade._id, status: 'open', $or: [
      { creatingAt: null }, { creatingAt: { $lte: new Date(+now - 15_000) } },
    ] }, { $set: { creatingAt: now } });
    if (!claimed.modifiedCount) throw new HttpError(409, 'Your checkout is opening. Try again in a moment.');
    try {
      link = await gateway.createUpgradeLink(upgrade, new URL('/api/billing/razorpay/upgrade/return', origin).href);
    } catch (error) {
      link = await gateway.getUpgradeLink(upgrade);
      if (!link) throw error;
    }
  }
  return applyUpgradeLink(upgrade, link, now);
}

async function applyUpgradeLink(upgrade, link, now) {
  const snapshot = link ? upgradeLinkSnapshot(upgrade, link) : null;
  const status = snapshot?.status ?? (+upgrade.expiresAt <= +now ? 'expired' : 'open');
  if (status === 'created' || status === 'open') {
    if (snapshot) await BillingUpgrade.updateOne({ _id: upgrade._id, status: 'open' }, { $set: { gatewayId: snapshot.id } });
    return { id: String(upgrade._id), status: 'open', url: snapshot?.url };
  }
  return billingTransaction(async (session) => {
    const current = await BillingUpgrade.findById(upgrade._id).session(session);
    if (current.status !== 'open') return { id: String(current._id), status: current.status };
    const subscription = await BillingSubscription.findOne({ _id: current.subscription, pendingUpgrade: current._id }).session(session);
    if (!subscription) throw new HttpError(409, 'This checkout is no longer attached to the workspace plan.');
    current.status = status;
    current.gatewayId = snapshot?.id;
    subscription.pendingUpgrade = undefined;
    if (status === 'paid') {
      if (subscription.mandate) await BillingMandate.updateOne({ _id: subscription.mandate }, { $set: { status: 'superseded', revokeRequested: true } }, { session });
      current.paymentId = snapshot.paymentId;
      current.settledAt = now;
      subscription.set({ terms: current.terms, accessTerms: current.terms, mode: current.mode, provider: 'razorpay',
        status: 'active', paidThrough: nextPeriod(now, current.terms.cycle),
        nextBillAt: undefined, graceUntil: undefined, cancelledAt: undefined, mandate: undefined, payment: undefined, retryRequested: false });
      await recordEvent({ key: `upgrade:${current._id}:paid`, type: 'upgrade-paid', company: current.company,
        subscription: subscription._id, at: now, details: { plan: current.terms.plan, amountCents: current.terms.amountCents } }, session);
      await scheduleNotice(subscription, 'paid', now, session, `:upgrade:${current._id}`);
    }
    await subscription.save({ session });
    await current.save({ session });
    return { id: String(current._id), status };
  });
}

export async function reconcileUpgrade(upgrade, gatewayId, now = new Date()) {
  if (!upgrade) throw new HttpError(404, 'Upgrade checkout not found.');
  if (gatewayId && upgrade.gatewayId && gatewayId !== upgrade.gatewayId) throw new HttpError(400, 'This payment link does not match the upgrade.');
  if (upgrade.status !== 'open') return { id: String(upgrade._id), status: upgrade.status };
  const gateway = gatewayForUpgrade(upgrade);
  const known = gatewayId ? { ...upgrade, gatewayId } : upgrade;
  return applyUpgradeLink(known, await gateway.getUpgradeLink(known), now);
}

export async function closeUpgrade(upgrade) {
  if (!upgrade || upgrade.status !== 'open') return;
  const gateway = gatewayForUpgrade(upgrade);
  const link = await gateway.getUpgradeLink(upgrade);
  if (!link) {
    if (+upgrade.expiresAt > Date.now()) throw new HttpError(409, 'Checkout is still opening. Try again shortly.');
    return applyUpgradeLink(upgrade, null, new Date());
  }
  const snapshot = upgradeLinkSnapshot(upgrade, link);
  if (snapshot.status !== 'created') return applyUpgradeLink(upgrade, link, new Date());
  try {
    return await applyUpgradeLink(upgrade, await gateway.cancelUpgradeLink(snapshot.id), new Date());
  } catch {
    const latest = await reconcileUpgrade(upgrade, snapshot.id);
    if (latest.status === 'open') throw new HttpError(409, 'Razorpay could not close this checkout. Try again.');
    return latest;
  }
}

export async function processUpgradeWebhook(event) {
  const link = event.payload?.payment_link?.entity;
  if (!link || typeof link.reference_id !== 'string' || !/^bru-[a-f0-9]{24}$/.test(link.reference_id)) return;
  const upgrade = await BillingUpgrade.findById(link.reference_id.slice(4)).lean();
  if (upgrade) await reconcileUpgrade(upgrade, link.id);
}
