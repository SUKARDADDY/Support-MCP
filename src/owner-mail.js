// The owner message: one email to a saved PC's owner after a session that connected without asking
// has ended. It says who connected, from which team, when, and what the owner can do from the
// Support icon on the PC. It never says what was done: no command, path, note or summary reaches
// it, because its only inputs are the names, the times, the time zone and how long pictures are kept.
//
// The Session object (src/session.js, runCleanup) decides when to run it, once per session. The
// facts come from src/devices.js (ownerMailFacts), the sender from src/mail/ (the same provider as
// the sign-in links). English only.

// At most this many owner messages for one PC in a day: the sixth unattended session of a day is
// logged as capped and sends nothing, so a busy PC cannot flood an inbox or the sender's reputation.
export const OWNER_MAILS_PER_DAY = 5;

// Exactly one plain email address and nothing else: no name, no list, no angle brackets. The owner
// contact is free text ("Dana 050...", "a@x.com, b@x.com"), and only a value that is one address is
// mailed. Anything else is left alone, without an error.
const ADDRESS_RE = /^[^@\s,;<>()"']+@[^@\s,;<>()"']+\.[^@\s,;<>()"']+$/;
export function ownerAddress(contact) {
  const v = String(contact ?? '').trim();
  return v.length <= 200 && ADDRESS_RE.test(v) ? v : null;
}

// Names come from people and PCs, so they are kept to one line in the subject and escaped in the HTML.
const oneLine = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
const escapeHtml = (v) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// "16 Dec 2026, 14:05" in the zone. A zone the runtime does not know falls back to UTC.
function when(ms, timeZone) {
  const opts = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  try {
    return { text: new Intl.DateTimeFormat('en-GB', { ...opts, timeZone }).format(ms), zone: timeZone };
  } catch (_) {
    return { text: new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).format(ms), zone: 'UTC' };
  }
}

// The mail: { subject, text, html }. The tray words are the apps' own: the Windows tray panel and the
// Mac menu bar menu both show "Support can connect any time." and "Uninstall Support…". Neither app can
// switch "any time" back to asking (only the team can), so the mail says to ask the team for that.
// picturesDays is the longest any picture of this session is kept, given only when at least one was kept.
export function ownerMail({ pcName, teamName, by, startedAt, endedAt, timeZone, picturesDays = null }) {
  const pc = oneLine(pcName) || 'your PC';
  const team = oneLine(teamName) || 'your support team';
  const who = oneLine(by) || 'Someone';
  const start = when(startedAt, timeZone);
  const end = when(endedAt ?? startedAt, start.zone);
  const paragraphs = [
    `${who} from ${team} connected to ${pc} without asking first, because this PC is set to let its support team connect any time.`,
    `Connected: ${start.text}\nEnded: ${end.text}\nTimes are in ${start.zone}.`,
    ...(picturesDays ? [`Pictures of the screen were kept during this connection. They are deleted within ${picturesDays} ${picturesDays === 1 ? 'day' : 'days'}.`] : []),
    `While this setting is on, the Support icon on the PC says "Support can connect any time." Only ${team} can switch it back to asking first, so ask them if you want that.`,
    `To remove Support from this PC, click the Support icon (in the system tray near the clock on Windows, in the menu bar on a Mac) and choose "Uninstall Support…".`,
    `You get this email because this address is the owner contact for ${pc}. Support sends at most ${OWNER_MAILS_PER_DAY} of these a day for one PC. Ask ${team} if you want to know what was done.`,
  ];
  return {
    subject: `${team} connected to ${pc} without asking`,
    text: paragraphs.join('\n\n'),
    html: paragraphs.map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join(''),
  };
}

// Decides and sends. facts is ownerMailFacts' answer (or null), mailer is src/mail's (or null when
// none is configured), startedAt when the PC connected (the session's first attach), endedAt its
// end, picturesDays as in ownerMail. Returns what the session log records: 'sent', 'capped', or null when no mail is due (the PC
// is gone, the session asked, the contact is not one address, no mailer). A mailer that throws
// throws through, and the caller logs 'failed'.
export async function sendOwnerMail({ facts, mailer, startedAt, endedAt, picturesDays = null }) {
  if (!facts || !facts.started || facts.started.asked) return null;
  const to = ownerAddress(facts.contact);
  if (!to || !mailer) return null;
  if (facts.unattended > OWNER_MAILS_PER_DAY) return 'capped';
  await mailer.send({
    to,
    ...ownerMail({ pcName: facts.pcName, teamName: facts.teamName, by: facts.started.by, startedAt: startedAt ?? facts.started.at, endedAt, timeZone: facts.timeZone, picturesDays }),
  });
  return 'sent';
}
