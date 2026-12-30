import * as nodemailer from 'nodemailer';
import MimeNode from 'nodemailer/lib/mime-node';
import { getServerSettings } from './db';
import { takeMailSlot } from './mailLimit';

interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  secure: boolean;
}

/** Where the effective sender comes from: the admin panel, SMTP_FROM, or the SMTP user as a last resort. */
export type SenderSource = 'panel' | 'env' | 'user';

export interface MailSender {
  from: string;
  source: SenderSource;
  /** German, user-facing: why no mail can be sent with this sender. null = it is usable. */
  problem: string | null;
}

function pickSender(user: string): Pick<MailSender, 'from' | 'source'> {
  const panelFrom = getServerSettings().smtp?.from;
  if (panelFrom) return { from: panelFrom, source: 'panel' };
  if (process.env.SMTP_FROM) return { from: process.env.SMTP_FROM, source: 'env' };
  return { from: user, source: 'user' };
}

/**
 * Why nodemailer would refuse `from`, or null. It asks nodemailer's own message builder instead of
 * a pattern of ours, so display names, quotes, umlauts and IDN are judged exactly as at send time.
 * A value without any text, such as `<>`, is not refused there but goes out as a bounce, so a
 * missing envelope sender counts as a problem too.
 */
export function senderProblem(from: string): string | null {
  const message = new MimeNode('text/plain').setHeader('From', from);
  if (message.getEnvelope().from && !message.getRefusedAddresses().from) return null;
  return `Der Absender „${from}“ ist keine gültige E-Mail-Adresse.`;
}

/** The sender every mail of this server uses, or null while mail is not configured. */
export function mailSender(): MailSender | null {
  const cfg = getSmtpConfig();
  if (!cfg) return null;
  return { ...pickSender(cfg.user), problem: senderProblem(cfg.from) };
}

/**
 * The startup log line for an unusable sender, or null. It names the place but not the value:
 * that may be the SMTP login name, and logs travel further than the admin panel.
 */
export function senderStartupWarning(): string | null {
  const sender = mailSender();
  if (!sender?.problem) return null;
  const place = {
    panel: 'the sender saved under Admin → Server-Einstellungen',
    env: 'SMTP_FROM',
    user: 'the SMTP user, used because no sender is set,',
  }[sender.source];
  return `[mail] WARNING: no mail can be sent, ${place} is not a valid address. Set a sender such as mail@example.org under Admin → Server-Einstellungen or via SMTP_FROM.`;
}

/**
 * A panel value (server_settings.json) wins over the corresponding env var
 * per field — see the precedence-rule comment on ServerSettings in db.ts.
 * The whole config counts as "configured" only once host/user/pass are
 * present from either source; a field missing from both is empty.
 */
function getSmtpConfig(): SmtpConfig | null {
  const panel = getServerSettings().smtp;
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS } = process.env;
  const host = panel?.host || SMTP_HOST;
  const user = panel?.user || SMTP_USER;
  const pass = panel?.pass || SMTP_PASS;
  if (!host || !user || !pass) return null;
  const port = panel?.port || parseInt(SMTP_PORT ?? '587', 10);
  const { from } = pickSender(user);
  const secure = panel?.secure ?? (port === 465);
  return { host, port, user, pass, from, secure };
}

export function isEmailConfigured(): boolean {
  return getSmtpConfig() !== null;
}

/**
 * `headers` are extra message headers; the report mails use them for `List-Unsubscribe` and
 * `List-Unsubscribe-Post` (RFC 8058, #457). Names and values are built by the caller from
 * server-side data only, never from request input.
 */
export async function sendHtmlEmail(to: string, subject: string, html: string, headers?: Record<string, string>): Promise<void> {
  const cfg = getSmtpConfig();
  if (!cfg) throw new Error('E-Mail nicht konfiguriert. Bitte SMTP unter Admin → Server-Einstellungen oder als Umgebungsvariablen (SMTP_HOST, SMTP_USER, SMTP_PASS) setzen.');

  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
  });

  takeMailSlot();
  await transporter.sendMail({
    from: cfg.from,
    to,
    subject,
    html,
    ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
  });
}

/** Sends a test email using an inline config override (before it's saved),
 *  falling back to whatever is already configured for any field left out.
 *
 *  SECURITY: the stored/env password must never be reused against a
 *  *different* destination than the one it was configured for. Overriding
 *  `host` or `user` therefore requires `pass` to be supplied in the very
 *  same call — otherwise an admin bearer token alone (no knowledge of the
 *  real SMTP password) could redirect this test-send to an
 *  attacker-controlled host and have the server authenticate there with the
 *  real stored/env credential, exfiltrating it via the SMTP handshake. This
 *  was a review finding on PR #216 — see the regression tests in
 *  email.test.ts. */
export async function sendTestEmail(to: string, override?: Partial<SmtpConfig>): Promise<void> {
  const base = getSmtpConfig();
  let cfg: SmtpConfig | null;
  if (override) {
    const hostChanged = override.host !== undefined && override.host !== base?.host;
    const userChanged = override.user !== undefined && override.user !== base?.user;
    // Only fall back to the stored/env password when neither host nor user
    // actually changed — an explicit, non-empty override.pass always wins
    // regardless. A truthy check (not `!== undefined`) is deliberate: an
    // empty-string pass from a caller means "no override supplied" (the web
    // admin panel's password field already normalizes to `undefined` on
    // blank, but this must hold for any client, including one that sends a
    // literal `""`) — it must never itself count as "explicitly confirmed
    // empty password" and thus bypass the stored-password fallback guard.
    const pass = override.pass
      ? override.pass
      : (hostChanged || userChanged ? '' : base?.pass ?? '');
    // The same reasoning applies to turning TLS *off*: with an unchanged
    // host/user the stored password is reused, so honouring `secure: false`
    // would put that credential on the wire in the clear against the real
    // server. An explicit pass in the request is the caller confirming which
    // credential they are exposing; without it, a downgrade keeps the stored
    // setting. Raising security (secure: true) needs no such confirmation.
    const usingStoredPass = !override.pass;
    const downgradingTls = override.secure === false;
    const secure = usingStoredPass && downgradingTls
      ? (base?.secure ?? (override.port === 465))
      : (override.secure ?? base?.secure ?? (override.port === 465));
    cfg = {
      host: override.host || base?.host || '',
      port: override.port || base?.port || 587,
      user: override.user || base?.user || '',
      pass,
      from: override.from || base?.from || override.user || base?.user || '',
      secure,
    };
  } else {
    cfg = base;
  }
  if (!cfg || !cfg.host || !cfg.user || !cfg.pass) {
    throw new Error('SMTP-Konfiguration unvollständig — Host, Benutzer und Passwort erforderlich.');
  }
  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
  });
  // NOTE (checked, not changed - PR #216 review item 5's "does it echo
  // credentials back" question): no code path here ever places cfg.pass
  // into a thrown Error's message - nodemailer's connection/auth failures
  // ("Invalid login: 535 ...") surface the destination host/port and the
  // upstream SMTP server's own response text, not the credential we sent.
  // The AI providers do need masking; ai.ts does that where it builds the error.
  takeMailSlot();
  await transporter.sendMail({
    from: cfg.from,
    to,
    subject: '💅 Nagellacke — Test-E-Mail',
    html: '<p>Diese Test-E-Mail bestätigt, dass die SMTP-Konfiguration funktioniert.</p>',
  });
}
