import { configuredPublicOrigin } from './app-origin.js';
import { scanCompanies } from './database.js';
import { mailState, sendMail, token } from './auth.js';
import { workspaceAccess } from './billing-access.js';
import { summarizeCurrentFiscalYear } from './analytics.js';
import { Company, User } from './models.js';

const interval = 10 * 60_000;
const canSend = () => mailState().mail && Boolean(configuredPublicOrigin());

export async function checkRunwayEmail(company, send = sendMail, now = new Date()) {
  if (!company?.runwayEmail || company.demo) return;
  const access = await workspaceAccess(company, now);
  if (!access.allowed || !access.growth) return;
  const { forecast } = await summarizeCurrentFiscalYear(company, 3, now);
  if (forecast.target.gap === null || forecast.target.gap >= 0) {
    if (company.runwayEmailState?.episode) await Company.updateOne({ _id: company._id,
      'runwayEmailState.episode': company.runwayEmailState.episode,
    }, { $unset: { runwayEmailState: '' } });
    return;
  }
  if (company.runwayEmailState?.sentAt) return;
  const primary = company.billingRoot ? await Company.findById(company.billingRoot).select('owner').lean() : company;
  if (!primary?.owner) return;
  const recipient = await User.findOne({ _id: primary.owner, company: primary._id, role: 'admin', verified: true }).select('email').lean();
  if (!recipient) return;

  const episode = company.runwayEmailState?.episode ?? token();
  const leaseUntil = new Date(+now + interval);
  const claimed = await Company.updateOne({ _id: company._id, runwayEmail: true,
    'runwayEmailState.episode': company.runwayEmailState?.episode ?? null,
    'runwayEmailState.sentAt': null,
    $or: [{ 'runwayEmailState.leaseUntil': null }, { 'runwayEmailState.leaseUntil': { $lte: now } }],
  }, { $set: { runwayEmailState: { episode, leaseUntil } } });
  if (!claimed.modifiedCount) return;
  const link = new URL('/#runway', configuredPublicOrigin() || 'http://127.0.0.1:5173');
  if (company.billingRoot) link.searchParams.set('workspace', String(company._id));
  await send(recipient.email, 'BurnRate runway alert', `Your projected runway is below the alert threshold. Review your forecast in BurnRate.\n\n${link.href}`, {
    kind: 'runway-alert', company: company._id, idempotencyKey: `runway-${episode}-${recipient._id}`,
  });
  await Company.updateOne({ _id: company._id, 'runwayEmailState.episode': episode, 'runwayEmailState.leaseUntil': leaseUntil },
    { $set: { 'runwayEmailState.sentAt': now }, $unset: { 'runwayEmailState.leaseUntil': '' } });
}

const queued = new Set();
export function queueRunwayEmail(companyId) {
  if (!canSend() || queued.has(String(companyId))) return;
  queued.add(String(companyId));
  const timer = setTimeout(async () => {
    try {
      await checkRunwayEmail(await Company.findById(companyId).lean());
    } catch {
      console.error('Runway email check failed.');
    } finally {
      queued.delete(String(companyId));
    }
  }, 250);
  timer.unref();
}

export async function runRunwayEmailChecks() {
  if (!canSend()) return;
  let failed = false;
  for await (const company of scanCompanies({ runwayEmail: true, demo: { $ne: true } })) {
    try { await checkRunwayEmail(company); }
    catch { failed = true; }
  }
  if (failed) throw new Error('One or more runway email checks failed.');
}

export function startRunwayEmails() {
  if (!canSend()) return;
  async function checkWorkspaces() {
    try {
      for await (const company of Company.find({ runwayEmail: true, demo: { $ne: true } }).select('_id').lean().cursor()) {
        queueRunwayEmail(company._id);
      }
    } catch {
      console.error('Could not schedule runway email checks.');
    }
  }
  void checkWorkspaces();
  setInterval(checkWorkspaces, interval).unref();
}
