import { billingSelection } from '../../shared/billing.js';

const storageKey = 'burnrate-trial-selection';

export function trialFromHash(value) {
  const [plan, cycle] = (value || '').split('.');
  return billingSelection(plan, cycle);
}

export function savedTrial() {
  try {
    const data = JSON.parse(sessionStorage.getItem(storageKey));
    return billingSelection(data?.plan, data?.cycle);
  } catch {
    return null;
  }
}

export function storeTrial(selection) {
  try {
    if (selection) sessionStorage.setItem(storageKey, JSON.stringify(selection));
    else sessionStorage.removeItem(storageKey);
  } catch {
    // The URL and verified account draft also carry the selection.
  }
}
