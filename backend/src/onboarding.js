import { currencies } from '../../shared/constants.js';
import { businessTypes, countries, industries } from '../../shared/onboarding.js';
import { BillingDraft } from './billing-models.js';
import { selectedPlan } from './billing-config.js';
import { choice, HttpError, string } from './validation.js';

export function businessDetails(input) {
  const name = string(input?.name, 'Company name', 80);
  const businessType = choice(input?.businessType, businessTypes, 'business type');
  const industry = choice(input?.industry, industries, 'industry');
  const country = choice(input?.country, Object.keys(countries), 'country');
  const currency = choice(input?.currency, currencies, 'currency');
  const financialYearStart = input?.financialYearStart;
  if (!Number.isInteger(financialYearStart) || financialYearStart < 1 || financialYearStart > 12) throw new HttpError(400, 'Choose the first month of the financial year.');
  const address = string(input?.address ?? '', 'Company address', 300, 0);
  const taxId = string(input?.taxId ?? '', 'Tax identification number', 40, 0).toUpperCase();
  if (taxId && country === 'IN' && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(taxId)) {
    throw new HttpError(400, 'Enter a valid 15-character GSTIN or leave it blank.');
  }
  return { name, businessType, industry, country, currency, financialYearStart, address, taxId };
}

export async function saveOnboarding(user, input) {
  const fields = {};
  if (input.selection) fields.selection = selectedPlan(input.selection);
  if (input.business) {
    fields.business = businessDetails(input.business);
    fields.step = 2;
  }
  if (!Object.keys(fields).length) throw new HttpError(400, 'Enter the company details or choose a plan.');
  const draft = await BillingDraft.findOneAndUpdate({ user: user._id, mandate: null }, { $set: fields }, { new: true, runValidators: true }).lean();
  if (!draft) throw new HttpError(409, 'Close the pending payment authorization before changing your details or plan.');
  return { selection: draft.selection, business: draft.business, step: draft.step };
}
