import { createHash, randomUUID } from 'node:crypto';
import { authAgreementLabel, authAgreementWording, legacyAuthAgreementLabel, privacyPolicyId, termsAndConditionsId } from '../../shared/legal.js';
import { LegalAcceptance } from './cms-models.js';
import { publishedLegalDocuments } from './site-content.js';
import { HttpError } from './validation.js';

export const legalVersion = (doc) => createHash('sha256')
  .update(JSON.stringify([doc.id, doc.title, doc.body, doc.attachment, doc.startsAt])).digest('hex');

function authDocuments(site) {
  const documents = publishedLegalDocuments(site.cms.legal);
  return [termsAndConditionsId, privacyPolicyId].map((id) => documents.find((doc) => doc.id === id));
}

export function authLegalVersions(site) {
  return Object.fromEntries(authDocuments(site).map((doc) => [doc.id, legalVersion(doc)]));
}

export function captureAuthAgreement(input, site, source, now = new Date()) {
  if (input?.accepted !== true) {
    throw new HttpError(400, 'Accept the Terms and Conditions and acknowledge the Privacy Policy to continue.', 'LEGAL_AGREEMENT_REQUIRED');
  }
  if (input.wording !== undefined && input.wording !== authAgreementWording) {
    throw new HttpError(409, 'The agreement changed. Reload this page before continuing.', 'LEGAL_AGREEMENT_CHANGED');
  }
  const label = input.wording === authAgreementWording ? authAgreementLabel : legacyAuthAgreementLabel;
  const documents = authDocuments(site);
  if (documents.some((doc) => input.versions?.[doc.id] !== legalVersion(doc))) {
    throw new HttpError(409, 'The legal documents changed. Reload this page and review the latest versions.', 'LEGAL_AGREEMENT_CHANGED');
  }
  // IST has a fixed UTC+05:30 offset. Keep the original instant as well.
  const acceptedAtIst = new Date(+now + 330 * 60_000).toISOString().replace('Z', '+05:30');
  return {
    agreementId: randomUUID(), source, label, acceptedAt: now.toISOString(), acceptedAtIst, siteVersion: site.version,
    documents: documents.map(({ id, title, body, attachment, startsAt }) => ({
      id, title, body, attachment, startsAt, version: legalVersion({ id, title, body, attachment, startsAt }),
      action: id === privacyPolicyId ? 'acknowledged' : 'accepted',
    })),
  };
}

export async function recordAuthAgreement(user, agreement, session) {
  if (!agreement) return; // Verification links issued before agreement collection began.
  const { acceptedAt, siteVersion, documents, ...context } = agreement;
  await LegalAcceptance.create(documents.map(({ id, version, ...document }) => ({
    user: user._id, document: id, version, siteVersion, acceptedAt: new Date(acceptedAt),
    evidence: { ...context, ...document, accountEmail: user.email },
  })), { session, ordered: true });
}
