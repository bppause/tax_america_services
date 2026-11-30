// timesheet-approval-digest.js — Daily "timesheets awaiting your approval"
// email for the seed owner and anyone delegated the Timesheet Approver
// role (is_timesheet_approver — see isTimesheetApprover in routes.js).
//
// Submitted timesheets otherwise just sit in the approval queue until an
// approver happens to open it. Once a day, every active approver with at
// least one submitted-and-unapproved timesheet in their community gets an
// email listing all of them, escalating the ones pending for 3+ days to
// an OVERDUE style so a backlog doesn't go unnoticed.
//
// Same deep-link convention as timesheet-digest.js — no magic-link token,
// since approving requires picking approve/reject (and a note on reject),
// not a single unambiguous click.
//
// sendDailyTimesheetApprovalDigest(communityId, deps) is called once per
// cycle from reminders.js for every active tax community, same shape as
// the other digests in this directory. The in-memory
// `lastSentDateByCommunity` guard keeps this to one send per calendar day
// (UTC) per community.

'use strict';

const { warn } = require('../../../logger');
const { displayNameOf } = require('./names');

const lastSentDateByCommunity = new Map();
const OVERDUE_AFTER_DAYS = 3;

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function daysPending(submittedAt) {
  if (!submittedAt) return 0;
  return Math.floor((Date.now() - new Date(submittedAt).getTime()) / 86400000);
}

function sheetRowHtml(sheet, lang) {
  const isEn = lang === 'en';
  const pending = daysPending(sheet.submitted_at);
  const overdue = pending >= OVERDUE_AFTER_DAYS;
  const overdueBadge = overdue
    ? `<span style="background:#fee2e2;color:#991b1b;padding:1px 6px;border-radius:4px;font-size:11px;font-weight:700">${isEn ? 'OVERDUE' : 'VENCIDA'}</span> `
    : '';
  const who = esc(displayNameOf(sheet.tax_employees) || sheet.tax_employees?.email || '');
  const hoursLabel = isEn ? 'hrs' : 'hrs';
  const pendingLabel = isEn
    ? `pending ${pending} day${pending === 1 ? '' : 's'}`
    : `pendiente ${pending} día${pending === 1 ? '' : 's'}`;
  return `<tr>
    <td style="padding:8px 0;border-bottom:1px solid #f3f4f6">
      ${overdueBadge}<span style="font-weight:500">${who}</span>
      <span style="color:#6b7280;font-size:12px"> &mdash; ${isEn ? 'week of' : 'semana del'} ${esc(sheet.week_start)}, ${esc(String(sheet.hours))} ${hoursLabel}</span>
      <br><span style="color:#9ca3af;font-size:12px">${pendingLabel}</span>
    </td>
  </tr>`;
}

function customerLabel(c) {
  if (!c) return '';
  return c.business_name || displayNameOf(c) || c.email || '';
}

function taskRowHtml(task, lang, tasksHref) {
  const isEn = lang === 'en';
  const unassigned = isEn ? 'Unassigned' : 'Sin asignar';
  const dueLabel = isEn ? 'due' : 'vence';
  const inProgressLabel = isEn ? 'In progress' : 'En progreso';
  const notStartedLabel = isEn ? 'Not started' : 'Sin iniciar';

  const owner = esc(task.tax_employees ? displayNameOf(task.tax_employees) || task.tax_employees.email : unassigned);
  const cust = customerLabel(task.tax_customers);
  const custHtml = cust ? ` <span style="color:#6b7280;font-size:12px">&mdash; ${esc(cust)}</span>` : '';
  const dueHtml = task.due_date
    ? ` <span style="color:#9ca3af;font-size:12px">${dueLabel} ${esc(task.due_date)}</span>`
    : '';

  const PRIORITY_BADGE = {
    urgent: `<span style="background:#fee2e2;color:#b91c1c;padding:1px 6px;border-radius:4px;font-size:11px;font-weight:700">${isEn ? 'URGENT' : 'URGENTE'}</span>`,
    high:   `<span style="background:#fef9c3;color:#854d0e;padding:1px 6px;border-radius:4px;font-size:11px;font-weight:600">${isEn ? 'HIGH' : 'ALTA'}</span>`,
  };
  const badge = PRIORITY_BADGE[task.priority] || '';
  const statusColor = task.status_key === 'in_progress' ? '#1d4ed8' : '#92400e';
  const statusLabel = task.status_key === 'in_progress' ? inProgressLabel : notStartedLabel;
  const titleText = esc(task.title);
  const titleEl = tasksHref
    ? `<a href="${tasksHref}?task=${encodeURIComponent(task.id)}" style="color:#111827;text-decoration:none;font-weight:500">${titleText}</a>`
    : `<span style="font-weight:500">${titleText}</span>`;

  return `<tr>
    <td style="padding:6px 8px 6px 0;vertical-align:top;border-bottom:1px solid #f3f4f6">
      ${badge} ${titleEl}${custHtml}
    </td>
    <td style="padding:6px 0 6px 8px;vertical-align:top;border-bottom:1px solid #f3f4f6;white-space:nowrap;text-align:right;font-size:12px">
      <span style="color:${statusColor};font-weight:600">${statusLabel}</span>
      <br><span style="color:#374151">${owner}</span>${dueHtml ? '<br>' + dueHtml : ''}
    </td>
  </tr>`;
}

/**
 * @param {string} communityId
 * @param {object} deps
 * @param {object} deps.supabase
 * @param {function} deps.sendSpanishEmail
 * @param {string} [deps.publicAppUrl]
 */
async function sendDailyTimesheetApprovalDigest(communityId, deps) {
  const { supabase, sendSpanishEmail, publicAppUrl } = deps;
  const today = todayUtc();
  if (lastSentDateByCommunity.get(communityId) === today) return;

  const { data: community, error: cErr } = await supabase
    .from('communities')
    .select('id, name, name_en, default_locale')
    .eq('id', communityId).maybeSingle();
  if (cErr || !community) { warn('[timesheet-approval-digest] community fetch error', cErr?.message); return; }

  const { data: sheets, error: sErr } = await supabase
    .from('tax_timesheets')
    .select('id, week_start, hours, submitted_at, employee_id, tax_employees!tax_timesheets_employee_id_fkey(name, first_name, middle_name, last_name, email)')
    .eq('community_id', communityId)
    .eq('status', 'submitted')
    .order('submitted_at', { ascending: true });
  if (sErr) { warn('[timesheet-approval-digest] timesheets fetch error', sErr.message); return; }

  // Also fetch open tasks (not_started + in_progress, non-archived)
  const { data: openTasks } = await supabase
    .from('tax_tasks')
    .select('id, title, status_key, priority, due_date, assigned_employee_id, tax_employees(first_name, middle_name, last_name, name, email), tax_customers(business_name, first_name, middle_name, last_name, name, email)')
    .eq('community_id', communityId)
    .in('status_key', ['not_started', 'in_progress'])
    .is('archived_at', null)
    .order('status_key', { ascending: false }) // in_progress first
    .order('due_date', { ascending: true, nullsFirst: false });

  const hasSheets = sheets && sheets.length > 0;
  const hasTasks = openTasks && openTasks.length > 0;
  if (!hasSheets && !hasTasks) { lastSentDateByCommunity.set(communityId, today); return; }

  const { data: approvers, error: aErr } = await supabase
    .from('tax_employees')
    .select('id, email, locale')
    .eq('community_id', communityId).eq('status', 'active')
    .not('email', 'is', null)
    .or('is_timesheet_approver.eq.true,is_seed_owner.eq.true');
  if (aErr) { warn('[timesheet-approval-digest] approvers fetch error', aErr.message); return; }
  if (!approvers || !approvers.length) { lastSentDateByCommunity.set(communityId, today); return; }

  const appUrl = (publicAppUrl || '').replace(/\/$/, '');
  if (!appUrl) { warn('[timesheet-approval-digest] publicAppUrl not configured; skipping'); return; }
  const timesheetsHref = `${appUrl}/tax/${community.id}/employee/timesheets`;
  const dateStr = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const anyOverdue = (sheets || []).some(s => daysPending(s.submitted_at) >= OVERDUE_AFTER_DAYS);

  const tasksBase = `${appUrl}/tax/${community.id}/owner/tasks`;
  const inProgressTasks = (openTasks || []).filter(t => t.status_key === 'in_progress');
  const notStartedTasks = (openTasks || []).filter(t => t.status_key === 'not_started');

  for (const approver of approvers) {
    const lang = approver.locale === 'en' ? 'en' : (approver.locale === 'es' ? 'es' : (community.default_locale === 'en' ? 'en' : 'es'));
    const isEn = lang === 'en';
    const communityName = (isEn && community.name_en) ? community.name_en : (community.name || 'Tax America Services');
    const count = (sheets || []).length;

    // ── Timesheets section ────────────────────────────────────────────────
    const timesheetSectionHtml = hasSheets ? `
      <h3 style="margin:20px 0 8px;font-size:16px">
        ${isEn ? `Timesheets awaiting approval (${count})` : `Hojas de horas por aprobar (${count})`}
      </h3>
      <p style="margin:0 0 8px;font-size:13px;color:#6b7280">
        ${isEn
          ? `${count} submitted timesheet${count === 1 ? '' : 's'} ${count === 1 ? 'is' : 'are'} waiting on your approval.`
          : `${count} hoja${count === 1 ? '' : 's'} de horas enviada${count === 1 ? '' : 's'} ${count === 1 ? 'está' : 'están'} esperando tu aprobación.`}
      </p>
      <p style="margin:0 0 10px;font-size:12px"><a href="${timesheetsHref}" style="color:#1d4ed8">${isEn ? 'Open approval queue &rarr;' : 'Abrir cola de aprobación &rarr;'}</a></p>
      <table style="width:100%;border-collapse:collapse;font-size:13px;line-height:1.5;margin-bottom:8px">
        ${(sheets || []).map(s => sheetRowHtml(s, lang)).join('')}
      </table>
    ` : '';

    // ── Tasks section ─────────────────────────────────────────────────────
    const inProgressHtml = inProgressTasks.length ? `
      <h3 style="margin:20px 0 6px;font-size:15px;color:#1d4ed8">
        ${isEn ? `In progress — mark complete or send back (${inProgressTasks.length})` : `En progreso — completar o devolver (${inProgressTasks.length})`}
      </h3>
      <p style="margin:0 0 8px;font-size:13px;color:#6b7280">
        ${isEn
          ? 'Review these tasks: mark them completed if the work is done, or move them back to Not started with a note if more information is needed.'
          : 'Revisa estas tareas: márcalas como completadas si el trabajo está listo, o devuélvelas a Sin iniciar con una nota si falta información.'}
      </p>
      <table style="width:100%;border-collapse:collapse;font-size:13px;line-height:1.5;margin-bottom:8px">
        ${inProgressTasks.map(t => taskRowHtml(t, lang, tasksBase)).join('')}
      </table>
    ` : '';

    const notStartedHtml = notStartedTasks.length ? `
      <h3 style="margin:20px 0 6px;font-size:15px;color:#92400e">
        ${isEn ? `Not started — assign or begin (${notStartedTasks.length})` : `Sin iniciar — asignar o comenzar (${notStartedTasks.length})`}
      </h3>
      <table style="width:100%;border-collapse:collapse;font-size:13px;line-height:1.5;margin-bottom:8px">
        ${notStartedTasks.map(t => taskRowHtml(t, lang, tasksBase)).join('')}
      </table>
    ` : '';

    const tasksSectionHtml = (inProgressHtml || notStartedHtml) ? `
      <div style="margin-top:24px">
        <h3 style="margin:0 0 4px;font-size:16px">${isEn ? 'Open Tasks' : 'Tareas abiertas'}</h3>
        <p style="margin:0 0 10px;font-size:12px"><a href="${tasksBase}" style="color:#1d4ed8">${isEn ? 'View all tasks &rarr;' : 'Ver todas las tareas &rarr;'}</a></p>
        ${inProgressHtml}
        ${notStartedHtml}
      </div>
    ` : '';

    // ── Subject line ──────────────────────────────────────────────────────
    const subject = hasSheets && anyOverdue
      ? (isEn
        ? `[${communityName}] ${count} timesheet${count === 1 ? '' : 's'} awaiting approval (overdue) -- ${dateStr}`
        : `[${communityName}] ${count} hoja${count === 1 ? '' : 's'} de horas por aprobar (vencida) -- ${dateStr}`)
      : hasSheets
        ? (isEn
          ? `[${communityName}] ${count} timesheet${count === 1 ? '' : 's'} awaiting approval -- ${dateStr}`
          : `[${communityName}] ${count} hoja${count === 1 ? '' : 's'} de horas por aprobar -- ${dateStr}`)
        : (isEn
          ? `[${communityName}] Daily review: open tasks -- ${dateStr}`
          : `[${communityName}] Revisión diaria: tareas abiertas -- ${dateStr}`);

    const html = `
<div style="font-family:sans-serif;max-width:600px;margin:0 auto;color:#1a1a2e">
  <h2 style="margin-bottom:4px">${esc(communityName)} &mdash; ${isEn ? 'Daily Review' : 'Revisión Diaria'}</h2>
  <p style="color:#666;font-size:13px;margin-top:0">${dateStr}</p>
  ${timesheetSectionHtml}
  ${tasksSectionHtml}
  <p style="margin-top:24px;font-size:12px;color:#888">
    ${isEn
      ? `This reminder is sent once daily while timesheets are pending approval or tasks are open, escalating timesheets after ${OVERDUE_AFTER_DAYS} days.`
      : `Este recordatorio se envía una vez al día mientras haya hojas de horas pendientes de aprobación o tareas abiertas, con aviso urgente en hojas después de ${OVERDUE_AFTER_DAYS} días.`}
  </p>
</div>`;

    try {
      await sendSpanishEmail({ to: [approver.email], subject, html, lang: isEn ? 'en' : 'es-CO' });
    } catch (e) {
      warn('[timesheet-approval-digest] send email error', e?.message || e);
    }
  }

  lastSentDateByCommunity.set(communityId, today);
}

module.exports = { sendDailyTimesheetApprovalDigest };
