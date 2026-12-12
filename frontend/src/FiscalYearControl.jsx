import { CalendarDays } from 'lucide-react';
import { fiscalYearLabel } from '../../shared/finance.js';
import { dateLabel } from './api.js';

export function FiscalYearControl({ fiscal, currentYear, firstYear, onChange, compact = false }) {
  const { year, start, end } = fiscal;
  const calendarDate = (date) => dateLabel(date, { day: 'numeric', month: 'short', year: 'numeric' });
  const dates = `${calendarDate(start.toISOString().slice(0, 10))} – ${calendarDate(end.toISOString().slice(0, 10))}`;
  return <label className="fiscal-year-control" data-compact={compact || undefined} title={compact ? dates : undefined}>
    {compact ? <CalendarDays size={16} aria-hidden="true" /> : <strong><CalendarDays size={16} aria-hidden="true" /> Fiscal year</strong>}
    <select aria-label={compact ? 'Fiscal year' : undefined} value={year} onChange={(event) => onChange(Number(event.target.value))}>
      {Array.from({ length: currentYear - firstYear + 1 }, (_, index) => currentYear - index).map((value) =>
        <option key={value} value={value}>{fiscalYearLabel(value)}</option>)}
    </select>
    {!compact && <small>{dates}</small>}
  </label>;
}
