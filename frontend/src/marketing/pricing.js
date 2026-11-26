import { money } from '../api.js';

export { planComparison, plans, seatLimit } from '../../../shared/billing.js';
export const planPrice = (rupees) => money(rupees * 100, 'INR');
