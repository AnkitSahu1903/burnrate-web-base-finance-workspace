export const fundingCategory = 'Funding / Loan';
export const transferCategory = 'Internal transfers';
export const nonOperatingCategories = [fundingCategory, transferCategory];
export const countsInBurn = (entry) => !entry.excludeFromBurn && !nonOperatingCategories.includes(entry.category);
export const workspaceTimeZones = ['UTC', 'Asia/Kolkata'];
export const workspaceTimeZone = (company) => company?.timeZone || (company?.currency === 'INR' ? 'Asia/Kolkata' : 'UTC');
export const moneyLocale = (currency) => currency === 'INR' ? 'en-IN' : 'en';
export const defaultCurrency = 'INR';
export const currencyLabel = (currency = defaultCurrency) => currency === 'INR' ? '₹' : currency;
export const currencyOptionLabel = (currency) => currency === 'USD' ? 'USD — US Dollar' : currencyLabel(currency);

export function moneyFormatter(currency = defaultCurrency, options) {
  return new Intl.NumberFormat(moneyLocale(currency), {
    style: 'currency', currency, currencyDisplay: currency === 'INR' ? 'symbol' : 'code', ...options,
  });
}

export const monthStart = (date, offset = 0) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1));

export const fiscalStartMonth = 4;
export const dateKey = (date) => date.toISOString().slice(0, 10);
export const fiscalYearOf = (day) => day.getUTCFullYear() - Number(day.getUTCMonth() < fiscalStartMonth - 1);
export const fiscalYearLabel = (year) => `FY ${year}–${String(year + 1).slice(-2)}`;

export function fiscalYearBounds(year) {
  const start = new Date(Date.UTC(year, fiscalStartMonth - 1, 1));
  const end = new Date(Date.UTC(year + 1, fiscalStartMonth - 1, 0));
  return { start, end };
}

export function fiscalPeriod(today, year = fiscalYearOf(today)) {
  const { start, end } = fiscalYearBounds(year);
  const day = today < end ? today : end;
  const months = (day.getUTCFullYear() - start.getUTCFullYear()) * 12 + day.getUTCMonth() - start.getUTCMonth() + 1;
  return { year, start, end, day, months };
}

export function businessDay(company, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: workspaceTimeZone(company), year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const { year, month, day } = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return new Date(`${year}-${month}-${day}T00:00:00.000Z`);
}

export function project(cash, estimate, day) {
  if (!estimate) return { months: null, depletion: null, expense: null, income: null, net: null, status: 'insufficient' };
  const net = estimate.expense - estimate.income;
  const months = net > 0 ? Math.max(cash, 0) / net : null;
  const days = months === null ? null : Math.round(months * 30.4375);
  const depletion = days !== null && days <= 36525 ? new Date(+day + days * 86_400_000).toISOString().slice(0, 10) : null;
  return { ...estimate, net, months, depletion, status: net < 0 ? 'cash-positive' : net === 0 ? 'balanced' : months === 0 ? 'depleted' : 'projected' };
}
