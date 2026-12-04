import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { Incident, Occurrence, ProductActivity, ServiceHeartbeat } from './admin-models.js';
import { adminEnabled } from './admin-auth.js';

const day = 86_400_000;
const addRetention = (at, days) => new Date(+at + day * days);
const safeCode = (code) => typeof code === 'string' && /^[a-z0-9_-]{1,60}$/i.test(code) ? code : 'unexpected';

export const clientSignals = {
  'bank-file': { area: 'Bank import', title: 'Bank file could not be read', severity: 'medium' },
  'report-download': { area: 'Reports', title: 'Report download did not complete', severity: 'medium' },
  'checkout-client': { area: 'Billing', title: 'Checkout could not open in the browser', severity: 'high' },
};
const routes = [
  ['POST', '/auth/register', 'Signup', 'Signup requested'],
  ['POST', '/auth/verify', 'Signup', 'Email verified'],
  ['POST', '/auth/invitation', 'Signup', 'Invitation accepted'],
  ['GET', '/auth/google/callback', 'Sign-in', 'Signed in'],
  ['POST', '/auth/login', 'Sign-in', 'Signed in'],
  ['POST', '/billing/onboarding', 'Signup', 'Workspace created'],
  ['POST', '/billing/trial', 'Billing', 'Trial started'],
  ['POST', '/billing/create-order', 'Billing', 'Checkout started'],
  ['POST', '/billing/plan-payment', 'Billing', 'Checkout started'],
  ['POST', '/billing/verify-payment', 'Billing'],
  ['POST', '/transactions', 'Transactions', 'Transaction added'],
  ['PATCH', '/transactions/:id', 'Transactions', 'Transactions updated'],
  ['POST', '/transactions/import', 'Transactions', 'Transactions imported'],
  ['POST', '/transactions/import/bank', 'Bank import', 'Bank import completed'],
  ['POST', '/bank/import', 'Bank import', 'Bank import completed'],
  ['POST', '/bank/preview', 'Bank import'],
  ['GET', '/planning', 'Forecasts', 'Forecast opened'],
  ['POST', '/planning/scenarios', 'Forecasts', 'Scenario saved'],
  ['GET', '/reports/:format', 'Reports', 'Report exported'],
  ['PUT', '/integrations/ai/:provider', 'Integrations', 'Integration connected'],
  ['POST', '/integrations/google/:app/preview', 'Integrations', 'Integration used'],
  ['PUT', '/integrations/mcp', 'Integrations', 'Integration connected'],
  ['POST', '/billing/razorpay/webhook', 'Webhooks'],
  ['POST', '/billing/cashfree/webhook', 'Webhooks'],
];

const connected = () => adminEnabled() && mongoose.connection.readyState === 1;
const writeFailed = (error) => { if (error?.code !== 11000) console.error('Could not store platform telemetry.', error?.name); };

export function recordActivity({ type, user, company, key, outcome = 'completed', at = new Date() }) {
  if (!connected()) return;
  void ProductActivity.create({ type, user, company, outcome, ...(key && { key }), at, expiresAt: addRetention(at, 180) }).catch(writeFailed);
}

export async function captureIncident({ area, code, title, severity = 'medium', company, reference, requestId, appVersion, at = new Date() }) {
  if (!connected()) return;
  try {
    code = safeCode(code);
    const grouped = await Incident.findOneAndUpdate({ area, code }, [{ $set: {
      area, code, title, severity, firstAt: { $ifNull: ['$firstAt', at] }, lastAt: at,
      count: { $add: [{ $ifNull: ['$count', 0] }, 1] },
      status: { $cond: [{ $eq: ['$status', 'acknowledged'] }, 'acknowledged', 'open'] },
      ...(requestId && { lastRequest: requestId }), ...(appVersion && { lastVersion: appVersion }),
    } }], { new: true, upsert: true, updatePipeline: true });
    await Occurrence.create({ incident: grouped._id, company, reference, requestId, appVersion, at, expiresAt: addRetention(at, 90) });
  } catch (error) { writeFailed(error); }
}

export function heartbeat(service) {
  if (connected()) void ServiceHeartbeat.updateOne({ _id: service }, { $set: { at: new Date() } }, { upsert: true }).catch(writeFailed);
}

export function traceApi(req, res, next) {
  req.requestId = randomUUID();
  res.set('X-Request-Id', req.requestId);
  if (connected() && !req.path.startsWith('/admin')) {
    res.once('finish', () => {
      if (req.company?.demo || req.telemetryDemo) return;
      const watched = routes.find(([method, route]) => method === req.method && route === req.route?.path);
      const company = req.company?._id ?? req.telemetryCompany;
      const user = req.user?._id ?? req.telemetryUser;
      if (watched?.[3] && res.statusCode >= 200 && res.statusCode < 300) {
        const type = watched[3];
        const milestone = ['Email verified', 'Workspace created', 'Trial started'].includes(type);
        if ((type !== 'Signup requested' || req.telemetrySignup) && (!milestone || user || company)) recordActivity({ type, user, company, key: milestone ? `${type}:${user ?? company}` : undefined });
      }
      if (req.failureCode === 'PLATFORM_FEATURE_PAUSED') return;
      if (res.statusCode >= 500 || (res.statusCode >= 400 && (watched?.[2] === 'Webhooks' || req.failureCode === 'EMAIL_DELIVERY_FAILED'))) {
        const area = watched?.[2] ?? 'API';
        const kind = safeCode(req.failureCode ?? `http-${res.statusCode}`);
        void captureIncident({ area, code: kind, title: `${area} request failed`, severity: res.statusCode >= 500 ? 'high' : 'medium', company, requestId: req.requestId });
      }
    });
  }
  next();
}
