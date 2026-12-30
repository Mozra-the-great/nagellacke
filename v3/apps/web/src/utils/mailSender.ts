import type { AdminSettings } from './admin';

type SmtpSettings = AdminSettings['smtp'];

export interface MailSenderWarning {
  title: string;
  /** Which sender is in force and where it comes from. */
  cause: string;
  /** What the administrator can do about it. */
  remedy: string;
}

const ORIGIN = {
  panel: 'Er ist hier in den Server-Einstellungen gespeichert.',
  env: 'Er kommt aus der Umgebungsvariable SMTP_FROM.',
  user: 'Es ist der SMTP-Benutzer, den der Server nimmt, weil kein Absender eingetragen ist.',
};

/** What to tell an administrator while the server has a sender it cannot send mail with (#554), else null. */
export function mailSenderWarning(smtp: SmtpSettings | undefined): MailSenderWarning | null {
  if (!smtp?.fromProblem || !smtp.fromSource) return null;
  return {
    title: 'Der Server kann keine E-Mails versenden.',
    cause: `${smtp.fromProblem} ${ORIGIN[smtp.fromSource]}`,
    remedy: 'Bitte unter „Absender (From)“ eine Adresse wie mail@example.org oder Name <mail@example.org> eintragen und speichern'
      + (smtp.fromSource === 'env' ? ', oder SMTP_FROM berichtigen und den Server neu starten.' : '.'),
  };
}

/** Hint in the empty sender field: the SMTP user if the server really sends as that, else an example. */
export function mailSenderPlaceholder(smtp: SmtpSettings | undefined): string {
  return smtp?.fromSource === 'user' && !smtp.fromProblem && smtp.effectiveFrom ? smtp.effectiveFrom : 'nagellacke@example.com';
}
