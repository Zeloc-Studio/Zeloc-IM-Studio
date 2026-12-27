import { useMemo, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import { useLanguage } from './i18n';
import { timeLabel } from './model';
import { calendarMonthDays, countRecordsByDate, recordDensity, recordHourLabel, recordPeriod } from './recordDates';
import type { RecordPeriod } from './recordDates';

const emptyHours = Array<number>(24).fill(0);
const daysPerRow = 16;
const hoursPerRow = 12;

function navigateCells(event: KeyboardEvent<HTMLElement>, columnStep: number, rowStep: number) {
  const steps = { ArrowLeft: -columnStep, ArrowRight: columnStep, ArrowUp: -rowStep, ArrowDown: rowStep };
  const step = steps[event.key as keyof typeof steps];
  if (!step) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
  const index = buttons.indexOf(event.target as HTMLButtonElement);
  if (index === -1) return;
  event.preventDefault();
  const next = index + step;
  const stride = Math.max(columnStep, rowStep);
  if (Math.abs(step) === 1 && Math.floor(index / stride) !== Math.floor(next / stride)) return;
  buttons[next]?.focus();
}

export function RecordCalendar({ records, clockTime, selected, choose }: {
  records: readonly { started: number }[]; clockTime: number; selected?: RecordPeriod;
  choose: (period?: RecordPeriod) => void;
}) {
  const { t, language } = useLanguage();
  const today = recordPeriod(clockTime);
  const day = selected?.day ?? today.day;
  const hour = selected?.hour;
  const [focusedDay, setFocusedDay] = useState<string>();
  const [focusedHour, setFocusedHour] = useState<number>();
  const monthKey = day.slice(0, 7);
  const days = useMemo(() => calendarMonthDays(monthKey), [monthKey]);
  const counts = useMemo(() => countRecordsByDate(records), [records]);
  const densityPeak = Math.max(...days.map((cell) => counts.get(cell.day)?.total ?? 0));
  const hours = counts.get(day)?.hours ?? emptyHours;
  const hourPeak = Math.max(...hours);
  const { month, date } = useMemo(() => ({
    month: new Intl.DateTimeFormat(language, { month: 'long' }),
    date: new Intl.DateTimeFormat(language, { year: 'numeric', month: 'short', day: 'numeric' }),
  }), [language]);
  const hourRange = (value: number) => recordHourLabel(value) + '–' + recordHourLabel(value + 1);
  const selectionCount = t('{count} 条记录', { count: hour === undefined ? counts.get(day)?.total ?? 0 : hours[hour] });
  const tabDay = focusedDay?.startsWith(monthKey) && focusedDay <= today.day ? focusedDay : day;
  const tabHour = focusedHour ?? hour ?? (day === today.day ? today.hour : 0);

  function chooseDay(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today.day) return;
    setFocusedDay(value);
    setFocusedHour(undefined);
    choose({ day: value });
  }

  return <section className="record-calendar panel" aria-label={t('记录日历')}>
    <div className="record-calendar-toolbar">
      <input type="date" className="mono" aria-label={t('选择记录日期')} title={t('选择记录日期')} value={day} max={today.day}
        onChange={(event) => { if (Number.isFinite(event.target.valueAsNumber)) chooseDay(event.target.value); }} />
      {selected ? <span className="record-calendar-caption mono" role="status" title={selectionCount}>
        {hour === undefined ? t('全天') : hourRange(hour)}<span className="sr-only"> · {selectionCount}</span>
      </span> : <time className="record-calendar-caption mono" dateTime={new Date(clockTime).toISOString()}>{timeLabel(clockTime)}</time>}
      {selected && <button type="button" className="icon-button record-calendar-clear" title={t('清除时间筛选')} aria-label={t('清除时间筛选')}
        onClick={() => { setFocusedDay(undefined); setFocusedHour(undefined); choose(undefined); }}><X size={13} /></button>}
    </div>
    <div className="record-calendar-month" style={{ '--calendar-day-columns': daysPerRow } as CSSProperties}>
      <span className="record-calendar-label">{month.format(days[0].date)}</span>
      <div className="record-calendar-days" role="group" aria-label={t('每日记录')} onKeyDown={(event) => navigateCells(event, 1, daysPerRow)}>
        {days.map(({ day: value, date: cellDate }) => {
          if (value > today.day) return <span key={value} className="record-calendar-cell" data-future aria-hidden="true" />;
          const count = counts.get(value)?.total ?? 0;
          const label = date.format(cellDate) + ' · ' + t('{count} 条记录', { count });
          return <button key={value} type="button" className="record-calendar-cell" data-day={value} data-count={count}
            style={{ '--record-density': `${recordDensity(count, densityPeak)}%` } as CSSProperties}
            title={label} aria-label={label} aria-pressed={selected?.day === value} aria-current={value === today.day ? 'date' : undefined}
            tabIndex={value === tabDay ? 0 : -1} onFocus={() => setFocusedDay(value)} onClick={() => chooseDay(value)} />;
        })}
      </div>
    </div>
    <div className="record-calendar-daytime" style={{ '--calendar-hour-columns': hoursPerRow } as CSSProperties}>
      <span className="record-calendar-label">{t('每小时记录')}</span>
      <div className="record-calendar-hour-labels" aria-hidden="true">
        <span>{recordHourLabel(0)}</span><span>{recordHourLabel(hoursPerRow)}</span>
      </div>
      <div className="record-calendar-hours" role="group" aria-label={t('每小时记录')} onKeyDown={(event) => navigateCells(event, 1, hoursPerRow)}>
        {hours.map((count, value) => {
          const label = day + ' · ' + hourRange(value) + ' · ' + t('{count} 条记录', { count });
          return <button key={value} type="button" className="record-calendar-cell" data-hour={value} data-count={count}
            style={{ '--record-density': `${recordDensity(count, hourPeak)}%` } as CSSProperties}
            title={label} aria-label={label} aria-pressed={hour === value} tabIndex={value === tabHour ? 0 : -1}
            onFocus={() => setFocusedHour(value)} onClick={() => choose({ day, hour: hour === value ? undefined : value })} />;
        })}
      </div>
    </div>
  </section>;
}
