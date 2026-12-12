import { categoryLabels, categoryOptions } from '../../shared/transaction-category.js';
import { currencies } from '../../shared/constants.js';
import { businessDay, fiscalPeriod, fiscalYearOf, nonOperatingCategories } from '../../shared/finance.js';

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const invalid = (message) => { throw new HttpError(400, message); };

export function string(value, label, max, min = 1) {
  const result = typeof value === 'string' ? value.trim() : '';
  if (result.length < min || result.length > max) invalid(`${label} must contain ${min}–${max} characters.`);
  return result;
}

export function emailAddress(value) {
  const email = string(value, 'Email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid('Enter a valid email address.');
  return email;
}

export function phoneNumber(value) {
  const phone = string(value, 'Phone number', 30).replace(/[\s().-]/g, '');
  if (!/^\+?[1-9]\d{6,14}$/.test(phone)) invalid('Enter a valid phone number, including the country code if applicable.');
  return phone;
}

export function profilePhoto(value) {
  const maxBytes = 128 * 1024;
  const prefix = 'data:image/jpeg;base64,';
  if (typeof value !== 'string' || !value.startsWith(prefix) || value.length > prefix.length + Math.ceil(maxBytes / 3) * 4) {
    invalid('Choose a JPEG profile photo up to 128 KB.');
  }
  const encoded = value.slice(prefix.length);
  const image = Buffer.from(encoded, 'base64');
  if (image.length < 5 || image.length > maxBytes || image.toString('base64') !== encoded ||
      image.subarray(0, 3).toString('hex') !== 'ffd8ff' || image.subarray(-2).toString('hex') !== 'ffd9') {
    invalid('Choose a valid JPEG profile photo.');
  }
  return image;
}

export function passwordValue(value) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 128) {
    invalid('Password must contain 10–128 characters.');
  }
  return value;
}

export function cents(value, { allowZero = false, allowNegative = false } = {}) {
  const input = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  const negative = input.startsWith('-');
  const unsigned = allowNegative && negative ? input.slice(1) : input;
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(unsigned)) invalid('Enter an amount with up to two decimal places.');
  const [whole, fraction = ''] = unsigned.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!allowZero && result === 0) invalid('Amount must be greater than zero.');
  return negative && result !== 0 ? -result : result;
}

export const earliestTransactionYear = 1900;

export function requestedFiscalPeriod(value, company, now = new Date()) {
  if (value === undefined) return null;
  const today = businessDay(company, now);
  const year = value === 'current' ? fiscalYearOf(today) : Number(value);
  if (typeof value !== 'string' || (value !== 'current' && !/^\d{4}$/.test(value)) ||
      year < earliestTransactionYear - 1 || year > fiscalYearOf(today)) invalid('Choose an available fiscal year.');
  return fiscalPeriod(today, year);
}

export function dateValue(input) {
  if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input)) invalid('Use a date in YYYY-MM-DD format.');
  const date = new Date(`${input}T00:00:00.000Z`);
  if (Number.isNaN(+date) || date.toISOString().slice(0, 10) !== input || date.getUTCFullYear() < earliestTransactionYear) {
    invalid(`Enter a valid date from ${earliestTransactionYear} onward.`);
  }
  return date;
}

export function currencyAmount(amount, currencyInput, rateInput, baseCurrency, multiCurrency, options) {
  const currency = currencyInput == null || currencyInput === '' ? baseCurrency : choice(currencyInput, currencies, 'currency');
  if (currency !== baseCurrency && !multiCurrency) {
    throw new HttpError(403, 'Multiple currencies require the Team plan.', 'PLAN_FEATURE_REQUIRED');
  }
  const originalCents = cents(amount, options);
  if (currency === baseCurrency) {
    if (rateInput != null && rateInput !== '') invalid('An exchange rate is only used for amounts in another currency.');
    return { cents: originalCents };
  }

  const match = /^(\d{1,8})(?:\.(\d{1,8}))?$/.exec(String(rateInput ?? '').trim());
  if (!match) invalid('Enter a positive exchange rate with up to eight decimal places.');
  const whole = Number(match[1]);
  const fraction = (match[2] ?? '').replace(/0+$/, '');
  const scale = 10n ** BigInt(fraction.length);
  const numerator = BigInt(whole) * scale + BigInt(fraction || '0');
  if (numerator === 0n) invalid('Enter a positive exchange rate.');
  const converted = Number((BigInt(Math.abs(originalCents)) * numerator * 2n + scale) / (2n * scale));
  if (converted > 99_999_999_999_999 || (!options?.allowZero && converted === 0)) {
    invalid('The converted amount is outside the supported range.');
  }
  return {
    cents: originalCents < 0 ? -converted : converted,
    foreignAmount: { currency, cents: originalCents, rate: fraction ? `${whole}.${fraction}` : String(whole) },
  };
}

export function entryFields(input, company, { multiCurrency = false, bankCurrency, previous, historical = false } = {}) {
  const type = input.type || 'expense';
  if (!['income', 'expense'].includes(type)) invalid('Type must be expense or income.');
  const { name: category } = categoryLabels(company, type, input.category);
  const retained = previous?.type === type && previous.category === category;
  if (!category || (!retained && !categoryOptions(company, type, historical).includes(category))) {
    invalid(`Choose an available ${type === 'expense' ? 'spending' : 'income'} category in this workspace.`);
  }
  const date = dateValue(input.date);
  if (date > businessDay(company)) invalid('Use today or an earlier date for recorded transactions.');
  const fiscal = requestedFiscalPeriod(input.fiscalYear, company);
  if (fiscal && (date < fiscal.start || date > fiscal.day)) invalid('Choose a date within the selected fiscal year.');
  if (bankCurrency && input.currency && input.currency !== bankCurrency) {
    invalid('The transaction currency must match the selected bank account.');
  }
  return {
    type,
    category,
    date,
    description: string(input.description, 'Description', 120),
    ...currencyAmount(input.amount, bankCurrency ?? input.currency, input.exchangeRate ?? input.exchangerate, company.currency, multiCurrency),
    notes: string(input.notes ?? '', 'Notes', 500, 0),
    excludeFromBurn: nonOperatingCategories.includes(category) || /^(true|yes|1|on)$/i.test(String(input.excludeFromBurn ?? input.excludefromburn ?? false)),
  };
}

export function choice(value, options, label) {
  if (!options.includes(value)) invalid(`Choose a valid ${label}.`);
  return value;
}
