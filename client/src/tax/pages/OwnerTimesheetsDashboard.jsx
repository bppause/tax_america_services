import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import { useEmployeeAuth } from '../auth/EmployeeAuthProvider';
import { taxApi } from '../api';
import EmployeeShell from '../components/EmployeeShell';
import { CollapsibleSection } from './OwnerSettings';

function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function formatWeekRange(weekStart, locale) {
  const loc = locale === 'es' ? 'es-ES' : 'en-US';
  const start = new Date(`${weekStart}T00:00:00Z`);
  const end = new Date(`${addDays(weekStart, 6)}T00:00:00Z`);
  const startLabel = start.toLocaleDateString(loc, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const endLabel = end.toLocaleDateString(loc, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return `${startLabel} – ${endLabel}`;
}

function formatDayLabel(dateStr, locale) {
  const loc = locale === 'es' ? 'es-ES' : 'en-US';
  const d = new Date(`${dateStr}T00:00:00Z`);
  const weekday = d.toLocaleDateString(loc, { weekday: 'short', timeZone: 'UTC' });
  const numeric = d.toLocaleDateString(loc, { month: '2-digit', day: '2-digit', timeZone: 'UTC' });
  return `${weekday} ${numeric}`;
}

// 'HH:MM' (24h, as stored in daily_ranges) in the viewer's locale.
function formatClock(hhmm, locale) {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm || '');
  if (!m) return hhmm || '';
  return new Date(2000, 0, 1, Number(m[1]), Number(m[2]))
    .toLocaleTimeString(locale === 'es' ? 'es-ES' : 'en-US', { hour: 'numeric', minute: '2-digit' });
}

// The times a day's hours were worked, one range per line, under the
// day's total. Nothing for a day entered as a plain total before time
// ranges existed.
function DayTimes({ ranges, locale }) {
  if (!ranges || !ranges.length) return null;
  return (
    <div style={{ color: 'var(--tax-muted)' }}>
      {ranges.map((r, i) => (
        <div key={i}>{formatClock(r.start, locale)} – {formatClock(r.end, locale)}</div>
      ))}
    </div>
  );
}

function formatRangeLabel(rangeStart, rangeEnd, period, locale) {
  const loc = locale === 'es' ? 'es-ES' : 'en-US';
  const start = new Date(`${rangeStart}T00:00:00Z`);
  const end = new Date(`${rangeEnd}T00:00:00Z`);
  if (period === 'week') return formatWeekRange(rangeStart, locale);
  if (period === 'month') return start.toLocaleDateString(loc, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  if (period === 'quarter') {
    const q = Math.floor(start.getUTCMonth() / 3) + 1;
    return `Q${q} ${start.getUTCFullYear()}`;
  }
  return `${start.getUTCFullYear()}`; // year
}

// Groups the approval queue by employee for the "pending from" summary
// line — e.g. [{ name: 'Brian Pause', count: 2 }, ...], in the order
// each employee first appears (the queue itself is already oldest-first,
// so this reads as "who's been waiting longest" too).
function pendingByEmployee(pending) {
  const order = [];
  const counts = new Map();
  for (const ts of pending) {
    const name = ts.employee?.name
      || [ts.employee?.first_name, ts.employee?.last_name].filter(Boolean).join(' ')
      || ts.employee?.email || '';
    if (!counts.has(name)) { counts.set(name, 0); order.push(name); }
    counts.set(name, counts.get(name) + 1);
  }
  return order.map(name => ({ name, count: counts.get(name) }));
}

const STATUS_STYLE = {
  draft:     { bg: 'var(--tax-bg-alt)', fg: 'var(--tax-muted)' },
  submitted: { bg: '#fef3c7', fg: '#92400e' },
  approved:  { bg: '#dcfce7', fg: '#166534' },
  rejected:  { bg: '#fee2e2', fg: '#991b1b' },
  skipped:   { bg: '#e0f2fe', fg: '#075985' },
};

function StatusBadge({ status, t }) {
  const s = STATUS_STYLE[status] || STATUS_STYLE.draft;
  return (
    <span style={{
      padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700,
      textTransform: 'uppercase', background: s.bg, color: s.fg,
    }}>{t(`employee.timesheets.status.${status}`)}</span>
  );
}

// One row in the approval queue — approve/reject with a required note on
// reject, mirroring the task review queue's UX. Shows the day-by-day
// breakdown (not just the weekly total) so the approver can see exactly
// what's being approved. An approver may act on their own timesheet
// here too.
function ApprovalRow({ ts, auth, t, locale, onChanged }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const who = ts.employee?.name
    || [ts.employee?.first_name, ts.employee?.last_name].filter(Boolean).join(' ')
    || ts.employee?.email || '';

  const decide = async (decision) => {
    if ((decision === 'reject' || decision === 'remove') && !note.trim()) {
      setErr(decision === 'remove'
        ? t('employee.timesheets.removeNoteRequired')
        : t('employee.timesheets.rejectNoteRequired'));
      return;
    }
    setBusy(true); setErr('');
    try {
      await taxApi.adminReviewTimesheet(auth, ts.id, { decision, note: note.trim() });
      onChanged();
    } catch (e) { setErr(e?.message || t('error.loadFailed')); }
    finally { setBusy(false); }
  };

  return (
    <div className="tax-contact-item" style={{ padding: 14, display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
        <strong>{who}</strong>
        <span style={{ color: 'var(--tax-muted)', fontSize: 13 }}>
          {t('employee.timesheets.weekOf')} {ts.week_start} &mdash; {ts.hours} {t('employee.timesheets.hoursAbbrev')}
        </span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 6 }}>
        {Object.keys(ts.daily_hours || {}).length === 0
          ? <span style={{ fontSize: 12, color: 'var(--tax-muted)' }}>{t('employee.timesheets.noDailyBreakdown')}</span>
          : Array.from({ length: 7 }, (_, i) => addDays(ts.week_start, i)).map(d => (
              <div key={d} style={{ fontSize: 12 }}>
                <div style={{ color: 'var(--tax-muted)' }}>{formatDayLabel(d, locale)}</div>
                <div style={{ fontWeight: 600 }}>{(ts.daily_hours?.[d] || 0)} {t('employee.timesheets.hoursAbbrev')}</div>
                <DayTimes ranges={ts.daily_ranges?.[d]} locale={locale} />
              </div>
            ))}
      </div>
      {ts.time_zone && Object.keys(ts.daily_ranges || {}).length > 0 && (
        <div style={{ fontSize: 12, color: 'var(--tax-muted)' }}>
          {t('employee.timesheets.timesEnteredIn', { tz: ts.time_zone })}
        </div>
      )}
      {ts.notes && <div style={{ fontSize: 13, color: 'var(--tax-muted)' }}>{ts.notes}</div>}
      <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} maxLength={4000}
                placeholder={t('employee.timesheets.rejectNotePlaceholder')} />
      {err && <div className="tax-msg tax-msg--error" style={{ margin: 0 }}>{err}</div>}
      <div style={{ display: 'flex', gap: 6 }}>
        <button type="button" className="tax-btn tax-btn--primary tax-btn--sm" disabled={busy}
                onClick={() => decide('approve')}>{t('employee.timesheets.approve')}</button>
        <button type="button" className="tax-btn tax-btn--ghost tax-btn--sm" disabled={busy}
                style={{ color: 'var(--tax-error)', borderColor: 'var(--tax-error)' }}
                onClick={() => decide('reject')}>{t('employee.timesheets.reject')}</button>
        <button type="button" className="tax-btn tax-btn--ghost tax-btn--sm" disabled={busy}
                title={t('employee.timesheets.removeHint')}
                style={{ color: 'var(--tax-error)', borderColor: 'var(--tax-error)' }}
                onClick={() => decide('remove')}>{t('employee.timesheets.remove')}</button>
      </div>
    </div>
  );
}

// Read-only view of a draft timesheet — same card layout as ApprovalRow
// but no actions. Approver can see the in-progress work without being
// able to approve until the employee submits.
function DraftRow({ ts, t, locale }) {
  const who = ts.employee?.name
    || [ts.employee?.first_name, ts.employee?.last_name].filter(Boolean).join(' ')
    || ts.employee?.email || '';
  return (
    <div className="tax-contact-item" style={{ padding: 14, display: 'grid', gap: 8, opacity: 0.85 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
        <strong>{who}</strong>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ background: 'var(--tax-bg-alt)', color: 'var(--tax-muted)', padding: '1px 8px', borderRadius: 4, fontSize: 12, fontWeight: 600 }}>
            {t('employee.timesheets.status.draft')}
          </span>
          <span style={{ color: 'var(--tax-muted)', fontSize: 13 }}>
            {t('employee.timesheets.weekOf')} {ts.week_start} &mdash; {ts.hours} {t('employee.timesheets.hoursAbbrev')}
          </span>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 6 }}>
        {Object.keys(ts.daily_hours || {}).length === 0
          ? <span style={{ fontSize: 12, color: 'var(--tax-muted)' }}>{t('employee.timesheets.noDailyBreakdown')}</span>
          : Array.from({ length: 7 }, (_, i) => addDays(ts.week_start, i)).map(d => (
              <div key={d} style={{ fontSize: 12 }}>
                <div style={{ color: 'var(--tax-muted)' }}>{formatDayLabel(d, locale)}</div>
                <div style={{ fontWeight: 600 }}>{(ts.daily_hours?.[d] || 0)} {t('employee.timesheets.hoursAbbrev')}</div>
                <DayTimes ranges={ts.daily_ranges?.[d]} locale={locale} />
              </div>
            ))}
      </div>
      {ts.time_zone && Object.keys(ts.daily_ranges || {}).length > 0 && (
        <div style={{ fontSize: 12, color: 'var(--tax-muted)' }}>
          {t('employee.timesheets.timesEnteredIn', { tz: ts.time_zone })}
        </div>
      )}
      {ts.notes && <div style={{ fontSize: 13, color: 'var(--tax-muted)' }}>{ts.notes}</div>}
      <div style={{ fontSize: 12, color: 'var(--tax-muted)', fontStyle: 'italic' }}>
        {t('employee.timesheets.draftReadOnlyHint')}
      </div>
    </div>
  );
}

// One row in a Pending Submission group — the group already names the
// week (see PendingSubmissionGroup below), so this just names the
// person, their status for that one week, and the two actions an
// approver can take on it: fire off a one-off reminder email, or — only
// when there's nothing real on it yet (not when it was sent back, which
// has real data a skip shouldn't erase, see POST /admin/timesheets/skip)
// — skip it outright for someone who genuinely doesn't need to submit
// (vacation, holiday). The server recomputes what's actually pending at
// send time rather than trusting this row's snapshot, so the reminder
// button stays correct even if the list is a little stale.
function PendingSubmissionRow({ e, weekStart, auth, t, locale, variant, onSkipped }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(''); // '' | 'sent' | error message
  const [skipping, setSkipping] = useState(false);
  const [skipNote, setSkipNote] = useState('');
  const [skipErr, setSkipErr] = useState('');

  const sendReminder = async () => {
    setBusy(true); setResult('');
    try {
      await taxApi.adminRemindTimesheet(auth, e.employeeId);
      setResult('sent');
    } catch (err) {
      setResult(err?.message || t('error.loadFailed'));
    } finally { setBusy(false); }
  };

  // A week that already holds something (hours on a draft, or a
  // sent-back timesheet) can't be skipped, only deleted — which wipes it
  // and leaves the week skipped, so it stops being flagged either way.
  const deleteEntry = async () => {
    if (!window.confirm(t('employee.timesheets.deleteConfirm', { name: e.name, week: formatWeekRange(weekStart, locale) }))) return;
    setBusy(true); setResult('');
    try {
      await taxApi.adminDeleteTimesheet(auth, e.timesheetId);
      onSkipped();
    } catch (err) {
      setResult(err?.message || t('error.loadFailed'));
    } finally { setBusy(false); }
  };

  const confirmSkip = async () => {
    setBusy(true); setSkipErr('');
    try {
      await taxApi.adminSkipTimesheet(auth, e.employeeId, weekStart, skipNote.trim());
      onSkipped();
    } catch (err) {
      setSkipErr(err?.message || t('error.loadFailed'));
    } finally { setBusy(false); }
  };

  const badge = (text) => (
    <span style={{
      padding: '1px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700,
      textTransform: 'uppercase', background: '#fee2e2', color: '#991b1b',
    }}>{text}</span>
  );

  if (skipping) {
    return (
      <div style={{
        display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
        padding: '8px 12px', borderRadius: 8, background: 'var(--tax-bg-alt)', fontSize: 13,
      }}>
        <span style={{ fontWeight: 600 }}>{e.name}</span>
        <input type="text" value={skipNote} onChange={ev => setSkipNote(ev.target.value)} maxLength={4000}
               placeholder={t('employee.timesheets.skipNotePlaceholder')}
               style={{ flex: '1 1 200px', minWidth: 160, fontSize: 13 }} />
        <button type="button" className="tax-btn tax-btn--primary tax-btn--sm" disabled={busy}
                onClick={confirmSkip}>{t('employee.timesheets.skipConfirm')}</button>
        <button type="button" className="tax-btn tax-btn--ghost tax-btn--sm" disabled={busy}
                onClick={() => { setSkipping(false); setSkipErr(''); }}>{t('employee.timesheets.skipCancel')}</button>
        {skipErr && <span className="tax-msg tax-msg--error" style={{ margin: 0, fontSize: 12, flexBasis: '100%' }}>{skipErr}</span>}
      </div>
    );
  }

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
      padding: '8px 12px', borderRadius: 8, background: 'var(--tax-bg-alt)', fontSize: 13,
    }}>
      <span style={{ fontWeight: 600 }}>{e.name}</span>
      {e.rejected
        ? badge(t('employee.timesheets.status.rejected'))
        : variant === 'overdue'
          ? badge(t('employee.timesheets.notice.overdue'))
          : <span style={{ color: 'var(--tax-muted)' }}>{t('employee.timesheets.pendingSubmissionCurrentWeek')}</span>}
      <div style={{ marginLeft: 'auto', display: 'flex', gap: 6, alignItems: 'center' }}>
        {e.hasEntry ? (
          <button type="button" className="tax-btn tax-btn--ghost tax-btn--sm" disabled={busy}
                  title={t('employee.timesheets.deleteHint')}
                  style={{ color: 'var(--tax-error)', borderColor: 'var(--tax-error)' }}
                  onClick={deleteEntry}>{t('employee.timesheets.delete')}</button>
        ) : (
          <button type="button" className="tax-btn tax-btn--ghost tax-btn--sm" disabled={busy}
                  title={t('employee.timesheets.skipWeekHint')}
                  onClick={() => setSkipping(true)}>{t('employee.timesheets.skipWeek')}</button>
        )}
        <button type="button" className="tax-btn tax-btn--ghost tax-btn--sm" disabled={busy}
                onClick={sendReminder}>{t('employee.timesheets.sendReminder')}</button>
      </div>
      {result === 'sent' && <span style={{ color: '#166534', fontSize: 12 }}>{t('employee.timesheets.reminderSent')}</span>}
      {result && result !== 'sent' && <span className="tax-msg tax-msg--error" style={{ margin: 0, fontSize: 12 }}>{result}</span>}
    </div>
  );
}

// Groups Pending Submission by week rather than by person — a slow or
// delayed staffer can be outstanding for both the previous and current
// week at once, and burying that in one row per person made it easy to
// miss which week (and how many people) are actually behind. One group
// per week, each listing just the people outstanding for that week.
function PendingSubmissionGroup({ weekStart, locale, t, entries, auth, variant, onSkipped }) {
  if (!entries.length) return null;
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6 }}>
        <span style={{ fontWeight: 700, fontSize: 13 }}>
          {t(variant === 'overdue' ? 'employee.timesheets.pendingSubmissionOverdueGroup' : 'employee.timesheets.pendingSubmissionCurrentGroup')}
        </span>
        <span style={{ fontSize: 12, color: 'var(--tax-muted)' }}>{formatWeekRange(weekStart, locale)}</span>
        <span style={{ fontSize: 12, color: 'var(--tax-muted)' }}>
          &middot; {t('employee.timesheets.pendingSubmissionPeopleCount', { count: entries.length })}
        </span>
      </div>
      <div style={{ display: 'grid', gap: 6 }}>
        {entries.map(e => (
          <PendingSubmissionRow key={e.employeeId} e={e} weekStart={weekStart} auth={auth} t={t} locale={locale} variant={variant}
                                 onSkipped={onSkipped} />
        ))}
      </div>
    </div>
  );
}

// One row in the "Timesheet Requirement" list — a checkbox any
// Timesheet Approver can flip to exempt an individual customer-managing
// employee from the submission requirement (e.g. salaried, not
// billable), on top of the default (required for everyone who manages
// customers). Unchecking doesn't delete their history — it just stops
// counting them in reminders, badges, and Pending Submission going
// forward.
function RequirementRow({ e, auth, t, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const onToggle = async (required) => {
    setBusy(true); setErr('');
    try {
      await taxApi.adminSetTimesheetRequirement(auth, e.employeeId, required);
      onChanged(e.employeeId, required);
    } catch (err2) { setErr(err2?.message || t('error.loadFailed')); }
    finally { setBusy(false); }
  };

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
      padding: '8px 12px', borderRadius: 8, background: 'var(--tax-bg-alt)', fontSize: 13,
    }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: busy ? 'not-allowed' : 'pointer' }}>
        <input type="checkbox" checked={e.timesheetRequired} disabled={busy}
               onChange={ev => onToggle(ev.target.checked)} />
        <span style={{ fontWeight: 600 }}>{e.name}</span>
      </label>
      {!e.timesheetRequired && (
        <span style={{
          padding: '1px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700,
          textTransform: 'uppercase', background: 'var(--tax-bg-alt)', color: 'var(--tax-muted)',
          border: '1px solid var(--tax-border)',
        }}>{t('employee.timesheets.requirementExempt')}</span>
      )}
      {err && <span className="tax-msg tax-msg--error" style={{ margin: 0, fontSize: 12 }}>{err}</span>}
    </div>
  );
}

// One row in Timesheet History. A skipped week gets an Undo button
// (deletes the skip — nothing else on the row to lose, since a week is
// only ever skipped while blank, see POST /admin/timesheets/skip in
// routes.js). A draft, submitted or sent-back week gets Delete, which
// after a confirm wipes its hours and leaves the week skipped, so it
// isn't flagged as overdue; an approved week has neither.
function TimesheetHistoryRow({ ts, locale, t, auth, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const who = ts.employee?.name
    || [ts.employee?.first_name, ts.employee?.last_name].filter(Boolean).join(' ')
    || ts.employee?.email || '';

  const undoSkip = async () => {
    setBusy(true); setErr('');
    try {
      await taxApi.adminUnskipTimesheet(auth, ts.id);
      onChanged();
    } catch (e) { setErr(e?.message || t('error.loadFailed')); }
    finally { setBusy(false); }
  };

  const canDelete = ['draft', 'submitted', 'rejected'].includes(ts.status);
  const deleteTimesheet = async () => {
    const week = formatWeekRange(ts.week_start, locale);
    if (!window.confirm(t('employee.timesheets.deleteConfirm', { name: who, week }))) return;
    setBusy(true); setErr('');
    try {
      await taxApi.adminDeleteTimesheet(auth, ts.id);
      onChanged();
    } catch (e) { setErr(e?.message || t('error.loadFailed')); }
    finally { setBusy(false); }
  };

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
      padding: '8px 12px', borderRadius: 8, background: 'var(--tax-bg-alt)', fontSize: 13,
    }}>
      <span style={{ fontWeight: 600, minWidth: 140 }}>{who}</span>
      <span>{formatWeekRange(ts.week_start, locale)}</span>
      <StatusBadge status={ts.status} t={t} />
      <span style={{ color: 'var(--tax-muted)' }}>{ts.hours} {t('employee.timesheets.hoursAbbrev')}</span>
      {ts.status === 'rejected' && ts.rejection_note && (
        <span style={{ color: STATUS_STYLE.rejected.fg }}>{ts.rejection_note}</span>
      )}
      {ts.status === 'skipped' && ts.skip_note && (
        <span style={{ color: STATUS_STYLE.skipped.fg }}>{ts.skip_note}</span>
      )}
      {ts.status === 'skipped' && (
        <button type="button" className="tax-btn tax-btn--ghost tax-btn--sm" disabled={busy}
                style={{ marginLeft: 'auto' }}
                onClick={undoSkip}>{t('employee.timesheets.unskip')}</button>
      )}
      {canDelete && (
        <button type="button" className="tax-btn tax-btn--ghost tax-btn--sm" disabled={busy}
                title={t('employee.timesheets.deleteHint')}
                style={{ marginLeft: 'auto', color: 'var(--tax-error)', borderColor: 'var(--tax-error)' }}
                onClick={deleteTimesheet}>{t('employee.timesheets.delete')}</button>
      )}
      {err && <span className="tax-msg tax-msg--error" style={{ margin: 0, fontSize: 12 }}>{err}</span>}
    </div>
  );
}

// One employee's row in the period summary — click to expand the
// individual weeks that make up the total; click a week to expand its
// own daily breakdown. Two-level drill-down: period total -> weeks ->
// days.
function SummaryRow({ row, locale, t, period }) {
  const [openWeeks, setOpenWeeks] = useState(false);
  const [openWeekStart, setOpenWeekStart] = useState('');

  // On the Week tab there's always exactly one week in the period by
  // definition — the count adds nothing and just repeats the period
  // picker above. Only worth showing for Month/Quarter/Year, where an
  // employee can genuinely have a handful of weeks' worth of data.
  const showWeekCount = period !== 'week';

  return (
    <div style={{ border: '1px solid var(--tax-border)', borderRadius: 8, overflow: 'hidden' }}>
      <button type="button" onClick={() => setOpenWeeks(o => !o)}
              style={{
                display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                padding: '10px 12px', border: 0, background: '#fff', cursor: 'pointer', textAlign: 'left',
              }}>
        <span aria-hidden="true" style={{ transition: 'transform .15s ease', transform: openWeeks ? 'none' : 'rotate(-90deg)' }}>&#9662;</span>
        <span style={{ fontWeight: 600, flex: 1 }}>{row.name}</span>
        {showWeekCount && (
          <span style={{ fontSize: 12, color: 'var(--tax-muted)' }}>
            {row.weeks.length} {t(row.weeks.length === 1 ? 'employee.timesheets.weekWord' : 'employee.timesheets.weeksWord')}
          </span>
        )}
        <span style={{ fontWeight: 700 }}>{row.totalHours.toFixed(2)} {t('employee.timesheets.hoursAbbrev')}</span>
      </button>
      {openWeeks && (
        <div style={{ padding: '4px 12px 10px', display: 'grid', gap: 6 }}>
          {row.weeks.slice().sort((a, b) => (a.weekStart < b.weekStart ? 1 : -1)).map(w => (
            <div key={w.weekStart}>
              <button type="button" onClick={() => setOpenWeekStart(s => s === w.weekStart ? '' : w.weekStart)}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 8, width: '100%',
                        padding: '6px 8px', border: 0, background: 'var(--tax-bg-alt)', borderRadius: 6,
                        cursor: 'pointer', textAlign: 'left', fontSize: 13,
                      }}>
                <span>{formatWeekRange(w.weekStart, locale)}</span>
                <StatusBadge status={w.status} t={t} />
                <span style={{ marginLeft: 'auto', fontWeight: 600 }}>{w.hours.toFixed(2)} {t('employee.timesheets.hoursAbbrev')}</span>
              </button>
              {openWeekStart === w.weekStart && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 6, padding: '6px 8px' }}>
                  {Object.keys(w.dailyHours || {}).length === 0
                    ? <span style={{ fontSize: 12, color: 'var(--tax-muted)' }}>{t('employee.timesheets.noDailyBreakdown')}</span>
                    : Array.from({ length: 7 }, (_, i) => addDays(w.weekStart, i)).map(d => (
                        <div key={d} style={{ fontSize: 12 }}>
                          <div style={{ color: 'var(--tax-muted)' }}>{formatDayLabel(d, locale)}</div>
                          <div style={{ fontWeight: 600 }}>{(w.dailyHours?.[d] || 0)} {t('employee.timesheets.hoursAbbrev')}</div>
                          <DayTimes ranges={w.dailyRanges?.[d]} locale={locale} />
                        </div>
                      ))}
                  {w.timeZone && Object.keys(w.dailyRanges || {}).length > 0 && (
                    <div style={{ gridColumn: '1 / -1', fontSize: 12, color: 'var(--tax-muted)' }}>
                      {t('employee.timesheets.timesEnteredIn', { tz: w.timeZone })}
                    </div>
                  )}
                  {w.rejectionNote && (
                    <div style={{ gridColumn: '1 / -1', fontSize: 12, color: STATUS_STYLE.rejected.fg }}>
                      {t('employee.timesheets.rejectionNote')}: {w.rejectionNote}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const PERIODS = ['week', 'month', 'quarter', 'year'];

export default function OwnerTimesheetsDashboard() {
  const { t, locale } = useT();
  const { fbUser, employee, community } = useEmployeeAuth();
  const auth = { uid: fbUser?.uid, email: fbUser?.email, communitySlug: community?.id };
  const isApprover = !!employee?.is_timesheet_approver || !!employee?.is_seed_owner;

  // ── Approval queue ──────────────────────────────────────────────────
  const [pending, setPending] = useState(null);
  const loadPending = () => {
    if (!isApprover) return;
    taxApi.adminListTimesheets(auth, 'submitted')
      .then(d => setPending(d.timesheets || []))
      .catch(() => setPending([]));
  };
  useEffect(() => {
    if (!fbUser || !community || !isApprover) return;
    loadPending();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fbUser, community, isApprover]);

  // ── Draft timesheets (read-only preview for approvers) ───────────────
  const [drafts, setDrafts] = useState(null);
  const loadDrafts = () => {
    if (!isApprover) return;
    taxApi.adminListTimesheets(auth, 'draft')
      .then(d => setDrafts(d.timesheets || []))
      .catch(() => setDrafts([]));
  };
  useEffect(() => {
    if (!fbUser || !community || !isApprover) return;
    loadDrafts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fbUser, community, isApprover]);

  // ── Pending submission ──────────────────────────────────────────────
  // Team-wide compliance, not just what's already in the approval queue
  // above — which staff haven't even submitted yet. Only covers staff
  // who manage customers (same scope as the nav badge/reminder emails);
  // a website-only Site Admin never shows up here.
  const [pendingSubmission, setPendingSubmission] = useState(null);
  const [pendingSubmissionWeeks, setPendingSubmissionWeeks] = useState({ currentWeek: '', prevWeek: '' });
  const loadPendingSubmission = () => {
    if (!isApprover) return;
    taxApi.adminTimesheetsPendingSubmission(auth)
      .then(d => {
        setPendingSubmission(d.employees || []);
        setPendingSubmissionWeeks({ currentWeek: d.currentWeek || '', prevWeek: d.prevWeek || '' });
      })
      .catch(() => setPendingSubmission([]));
  };
  useEffect(() => {
    if (!fbUser || !community || !isApprover) return;
    loadPendingSubmission();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fbUser, community, isApprover]);

  // ── Period summary ──────────────────────────────────────────────────
  const [period, setPeriod] = useState('month');
  const [anchor, setAnchor] = useState(() => new Date().toISOString().slice(0, 10));
  const [summary, setSummary] = useState(null);
  const [summaryErr, setSummaryErr] = useState('');
  useEffect(() => {
    if (!fbUser || !community || !isApprover) return;
    setSummary(null); setSummaryErr('');
    taxApi.adminTimesheetsSummary(auth, period, anchor)
      .then(setSummary)
      .catch(e => setSummaryErr(e?.message || t('error.loadFailed')));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fbUser, community, isApprover, period, anchor]);

  // The period containing today is as far forward as this can go — once
  // it's on screen, "Next" would only show weeks that haven't happened.
  const todayStr = new Date().toISOString().slice(0, 10);
  const atOrPastCurrentPeriod = summary ? summary.rangeEnd >= todayStr : false;

  const shiftAnchor = (dir) => {
    if (dir > 0 && atOrPastCurrentPeriod) return;
    const d = new Date(`${anchor}T00:00:00Z`);
    if (period === 'week') { setAnchor(addDays(anchor, dir * 7)); return; }
    if (period === 'month') { d.setUTCMonth(d.getUTCMonth() + dir, 1); setAnchor(d.toISOString().slice(0, 10)); return; }
    if (period === 'quarter') { d.setUTCMonth(d.getUTCMonth() + dir * 3, 1); setAnchor(d.toISOString().slice(0, 10)); return; }
    d.setUTCFullYear(d.getUTCFullYear() + dir, 0, 1); setAnchor(d.toISOString().slice(0, 10));
  };

  // ── History ─────────────────────────────────────────────────────────
  const [historyStatus, setHistoryStatus] = useState('all');
  const [history, setHistory] = useState(null);
  const loadHistory = () => {
    if (!isApprover) return;
    taxApi.adminListTimesheets(auth, historyStatus, { limit: 200 })
      .then(d => setHistory((d.timesheets || []).filter(ts => historyStatus === 'draft' || ts.status !== 'draft')))
      .catch(() => setHistory([]));
  };
  useEffect(() => {
    if (!fbUser || !community || !isApprover) return;
    loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fbUser, community, isApprover, historyStatus]);

  // ── Timesheet Requirement ─────────────────────────────────────────────
  const [requirement, setRequirement] = useState(null);
  const loadRequirement = () => {
    if (!isApprover) return;
    taxApi.adminTimesheetsRequirement(auth)
      .then(d => setRequirement(d.employees || []))
      .catch(() => setRequirement([]));
  };
  useEffect(() => {
    if (!fbUser || !community || !isApprover) return;
    loadRequirement();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fbUser, community, isApprover]);
  const onRequirementChanged = (employeeId, required) => {
    setRequirement(prev => (prev || []).map(e => e.employeeId === employeeId ? { ...e, timesheetRequired: required } : e));
    // A newly-exempted employee may have been the only reason they
    // appeared in Pending Submission — refresh that list too so it
    // doesn't keep nagging about someone no longer required to submit.
    loadPendingSubmission();
  };

  const refreshAll = () => { loadPending(); loadDrafts(); loadHistory(); loadPendingSubmission(); };

  if (employee && !isApprover) {
    return <EmployeeShell community={community}>
      <div className="tax-msg tax-msg--error">{t('owner.notAuthorized')}</div>
    </EmployeeShell>;
  }

  return (
    <EmployeeShell community={community} active="timesheets-dashboard">
      <h2 style={{ marginTop: 0 }}>{t('employee.timesheets.dashboardTitle')}</h2>
      <p className="tax-section__lede">{t('employee.timesheets.dashboardSubtitle')}</p>

      <section style={{ marginBottom: 28 }}>
        <h3>{t('employee.timesheets.pendingApproval')}</h3>
        {pending === null ? <p>{t('loading')}</p>
          : pending.length === 0 ? <p style={{ color: 'var(--tax-muted)' }}>{t('employee.timesheets.noneAwaiting')}</p>
          : <>
              {/* At-a-glance "who" before the full cards below — each card
                  already names its own employee, but scanning N cards to
                  see who's waiting isn't as fast as one summary line. */}
              <p style={{ fontSize: 13, color: 'var(--tax-muted)', marginTop: 0 }}>
                {t('employee.timesheets.pendingFrom')}: {pendingByEmployee(pending).map(({ name, count }) => (
                  count > 1 ? `${name} (${count})` : name
                )).join(', ')}
              </p>
              <div style={{ display: 'grid', gap: 10 }}>
                {pending.map(ts => (
                  <ApprovalRow key={ts.id} ts={ts} auth={auth} t={t} locale={locale} onChanged={refreshAll} />
                ))}
              </div>
            </>}
      </section>

      <section style={{ marginBottom: 28 }}>
        <h3>{t('employee.timesheets.draftsTitle')}</h3>
        <p style={{ fontSize: 13, color: 'var(--tax-muted)', marginTop: 0 }}>
          {t('employee.timesheets.draftsSubtitle')}
        </p>
        {drafts === null ? <p>{t('loading')}</p>
          : drafts.length === 0
            ? <p style={{ color: 'var(--tax-muted)' }}>{t('employee.timesheets.draftsEmpty')}</p>
            : <div style={{ display: 'grid', gap: 10 }}>
                {drafts.map(ts => (
                  <DraftRow key={ts.id} ts={ts} t={t} locale={locale} />
                ))}
              </div>}
      </section>

      <section style={{ marginBottom: 28 }}>
        <h3>{t('employee.timesheets.pendingSubmission')}</h3>
        {pendingSubmission === null ? <p>{t('loading')}</p>
          : pendingSubmission.length === 0
            ? <p style={{ color: 'var(--tax-muted)' }}>{t('employee.timesheets.pendingSubmissionEmpty')}</p>
            : <>
                <PendingSubmissionGroup variant="overdue" auth={auth} t={t} locale={locale}
                                         weekStart={pendingSubmissionWeeks.prevWeek}
                                         onSkipped={refreshAll}
                                         entries={pendingSubmission
                                           .filter(e => e.overduePrev)
                                           .map(e => ({ employeeId: e.employeeId, name: e.name, rejected: e.prevRejected,
                                                         timesheetId: e.prevTimesheetId, hasEntry: e.prevHasEntry }))} />
                <PendingSubmissionGroup variant="current" auth={auth} t={t} locale={locale}
                                         weekStart={pendingSubmissionWeeks.currentWeek}
                                         onSkipped={refreshAll}
                                         entries={pendingSubmission
                                           .filter(e => e.needsCurrent)
                                           .map(e => ({ employeeId: e.employeeId, name: e.name, rejected: e.currentRejected,
                                                         timesheetId: e.currentTimesheetId, hasEntry: e.currentHasEntry }))} />
              </>}
      </section>

      <section style={{ marginBottom: 28 }}>
        <h3>{t('employee.timesheets.summary')}</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          <div style={{ display: 'flex', gap: 4 }}>
            {PERIODS.map(p => (
              <button key={p} type="button"
                      className={`tax-btn tax-btn--sm ${period === p ? 'tax-btn--primary' : 'tax-btn--ghost'}`}
                      onClick={() => setPeriod(p)}>{t(`employee.timesheets.period.${p}`)}</button>
            ))}
          </div>
          <button type="button" className="tax-btn tax-btn--ghost tax-btn--sm" onClick={() => shiftAnchor(-1)}>&larr;</button>
          <strong>{summary ? formatRangeLabel(summary.rangeStart, summary.rangeEnd, period, locale) : '…'}</strong>
          <button type="button" className="tax-btn tax-btn--ghost tax-btn--sm" onClick={() => shiftAnchor(1)}
                  disabled={atOrPastCurrentPeriod}
                  title={atOrPastCurrentPeriod ? t('employee.timesheets.noFuturePeriods') : ''}>&rarr;</button>
          <button type="button" className="tax-btn tax-btn--ghost tax-btn--sm"
                  onClick={() => setAnchor(new Date().toISOString().slice(0, 10))}>
            {t('employee.timesheets.today')}
          </button>
        </div>

        {summaryErr && <div className="tax-msg tax-msg--error">{summaryErr}</div>}
        {!summary ? <p>{t('loading')}</p>
          : summary.rows.length === 0 ? <p style={{ color: 'var(--tax-muted)' }}>{t('employee.timesheets.summaryEmpty')}</p>
          : <>
              <div style={{ fontWeight: 700, marginBottom: 10 }}>
                {t('employee.timesheets.periodTotal')}: {summary.totalHours.toFixed(2)} {t('employee.timesheets.hoursAbbrev')}
              </div>
              <div style={{ display: 'grid', gap: 8 }}>
                {summary.rows.map(row => (
                  <SummaryRow key={row.employeeId} row={row} locale={locale} t={t} period={period} />
                ))}
              </div>
            </>}
      </section>

      <section>
        <h3>{t('employee.timesheets.history')}</h3>
        <div style={{ marginBottom: 10 }}>
          <select value={historyStatus} onChange={e => setHistoryStatus(e.target.value)}
                  style={{ padding: '6px 8px', fontSize: 13, border: '1px solid var(--tax-border)', borderRadius: 6 }}>
            <option value="all">{t('employee.timesheets.historyFilter.all')}</option>
            <option value="submitted">{t('employee.timesheets.status.submitted')}</option>
            <option value="approved">{t('employee.timesheets.status.approved')}</option>
            <option value="rejected">{t('employee.timesheets.status.rejected')}</option>
            <option value="skipped">{t('employee.timesheets.historyFilter.skipped')}</option>
            <option value="draft">{t('employee.timesheets.historyFilter.draft')}</option>
          </select>
        </div>
        {history === null ? <p>{t('loading')}</p>
          : history.length === 0 ? <p style={{ color: 'var(--tax-muted)' }}>{t('employee.timesheets.historyEmpty')}</p>
          : <div style={{ display: 'grid', gap: 6 }}>
              {history.map(ts => (
                <TimesheetHistoryRow key={ts.id} ts={ts} locale={locale} t={t} auth={auth} onChanged={refreshAll} />
              ))}
            </div>}
      </section>

      <CollapsibleSection storageKey="timesheetRequirement"
                           title={t('employee.timesheets.requirementTitle')}
                           subtitle={t('employee.timesheets.requirementSubtitle')}>
        {requirement === null ? <p>{t('loading')}</p>
          : requirement.length === 0 ? <p style={{ color: 'var(--tax-muted)' }}>{t('employee.timesheets.requirementEmpty')}</p>
          : <div style={{ display: 'grid', gap: 6 }}>
              {requirement.map(e => (
                <RequirementRow key={e.employeeId} e={e} auth={auth} t={t} onChanged={onRequirementChanged} />
              ))}
            </div>}
      </CollapsibleSection>
    </EmployeeShell>
  );
}
