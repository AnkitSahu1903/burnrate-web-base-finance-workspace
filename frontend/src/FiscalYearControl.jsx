import { CalendarDays } from 'lucide-react';
import { Selector } from '@astryxdesign/core/Selector';
import { dateKey, fiscalYearBounds, fiscalYearLabel } from '../../shared/finance.js';
import { dateLabel } from './api.js';

export function FiscalYearControl({ year, currentYear, firstYear, onChange }) {
  const options = Array.from({ length: currentYear - firstYear + 1 }, (_, index) => {
    const value = currentYear - index;
    const { start, end } = fiscalYearBounds(value);
    return { value: String(value), label: fiscalYearLabel(value), description: `${dateLabel(dateKey(start))} – ${dateLabel(dateKey(end))}` };
  });
  return <Selector label="Fiscal year" isLabelHidden value={String(year)} onChange={(value) => onChange(Number(value))} options={options}
    variant="secondary" size="lg" presentation="adaptive" placement="below" startIcon={<CalendarDays size={17} aria-hidden="true" />}
    containerClassName="fiscal-year-picker" controlClassName="fiscal-year-trigger" renderValue={({ label }) => label} />;
}
