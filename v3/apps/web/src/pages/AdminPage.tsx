import { useEffect, useId, useState } from 'react';
import {
  listUsers, createUser, setUserRole, deleteUser,
  getSettings, saveSettings, testSmtp, testAi,
  getAuditLog, checkUpdate, applyUpdate, getUpdateStatus, rotateApiKey, getServerLogs,
} from '../utils/admin';
import type { AdminUser, AdminSettings, AuditEntry, Role, UpdateInfo, UpdateProgress } from '../utils/admin';
import { mailSenderPlaceholder, mailSenderWarning } from '../utils/mailSender';
import { saveAiSettings } from '../utils/ai';
import type { AiProvider, SearchBackend } from '../utils/ai';
import BrandingSection from '../components/BrandingSection';
import LegalSection from '../components/LegalSection';
import styles from './SettingsPage.module.css';

type Status = 'idle' | 'loading' | 'saved' | 'error';

/** An An/Aus segmented switch, the pattern "Registrierung erlauben" already uses. */
function OnOffField({ label, source, value, onChange, help }: {
  label: string;
  source?: 'panel' | 'env' | 'default';
  value: boolean;
  onChange: (value: boolean) => void;
  help?: string;
}) {
  // A group, not a <label>: a label wrapping the buttons names the first one after the
  // whole label text, so a screen reader announced "An" as "KI-Funktionen erlauben…".
  const id = useId();
  return (
    <div className={styles.field} role="group" aria-labelledby={`${id}-label`}>
      <span id={`${id}-label`}>{label} <span className={styles.fieldHint}>({source ? sourceBadge(source) : '…'})</span></span>
      <div className={styles.segmented}>
        <button type="button" aria-pressed={value} className={`${styles.segBtn} ${value ? styles.segBtnActive : ''}`} onClick={() => onChange(true)}>An</button>
        <button type="button" aria-pressed={!value} className={`${styles.segBtn} ${!value ? styles.segBtnActive : ''}`} onClick={() => onChange(false)}>Aus</button>
      </div>
      {help && <p className={styles.fieldHelpText}>{help}</p>}
    </div>
  );
}

function sourceBadge(source: 'panel' | 'env' | 'default'): string {
  if (source === 'panel') return 'aus Admin-Panel';
  if (source === 'env') return 'aus Umgebungsvariable';
  return 'nicht gesetzt';
}

export default function AdminPage() {
  // ── Benutzer ──
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [usersStatus, setUsersStatus] = useState<Status>('idle');
  const [usersError, setUsersError] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<Role>('user');
  const [createStatus, setCreateStatus] = useState<Status>('idle');
  const [createError, setCreateError] = useState('');
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  const loadUsers = () => {
    setUsersStatus('loading');
    listUsers()
      .then((d) => { setUsers(d.users); setUsersStatus('idle'); })
      .catch((e: unknown) => { setUsersError(e instanceof Error ? e.message : 'Fehler'); setUsersStatus('error'); });
  };

  useEffect(loadUsers, []);

  const doCreateUser = async () => {
    setCreateStatus('loading');
    setCreateError('');
    try {
      await createUser({ username: newUsername, password: newPassword, role: newRole });
      setNewUsername('');
      setNewPassword('');
      setNewRole('user');
      setCreateStatus('saved');
      setTimeout(() => setCreateStatus('idle'), 2000);
      loadUsers();
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : 'Fehler');
      setCreateStatus('error');
    }
  };

  const doSetRole = async (username: string, role: Role) => {
    try {
      await setUserRole(username, role);
      loadUsers();
    } catch (e) {
      setUsersError(e instanceof Error ? e.message : 'Fehler');
    }
  };

  const doDeleteUser = async (username: string) => {
    try {
      await deleteUser(username);
      setPendingDelete(null);
      loadUsers();
    } catch (e) {
      setUsersError(e instanceof Error ? e.message : 'Fehler');
      setUsersStatus('error');
    }
  };

  const adminCount = users.filter((u) => u.role === 'admin').length;

  // ── Server-Einstellungen ──
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [allowRegistration, setAllowRegistration] = useState(false);
  const [photoUploadsEnabled, setPhotoUploadsEnabled] = useState(true);
  const [aiEnabled, setAiEnabled] = useState(true);
  const [publicInstance, setPublicInstance] = useState(false);
  const [registrationPow, setRegistrationPow] = useState(false);
  const [appUrl, setAppUrl] = useState('');
  const [webauthnRpId, setWebauthnRpId] = useState('');
  const [movingUrl, setMovingUrl] = useState('');
  const [movingDate, setMovingDate] = useState('');
  const [passkeyDropStatus, setPasskeyDropStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState(587);
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [smtpFrom, setSmtpFrom] = useState('');
  const [smtpSecure, setSmtpSecure] = useState(false);
  const [settingsSaveStatus, setSettingsSaveStatus] = useState<Status>('idle');
  const [settingsSaveError, setSettingsSaveError] = useState('');
  const [smtpTestEmail, setSmtpTestEmail] = useState('');
  const [smtpTestStatus, setSmtpTestStatus] = useState<Status>('idle');
  const [smtpTestError, setSmtpTestError] = useState('');

  // ── KI-Assistenz (moved here from SettingsPage.tsx, admin-only since #173) ──
  const [aiProvider, setAiProvider] = useState<AiProvider>('openrouter');
  const [aiOpenrouterModel, setAiOpenrouterModel] = useState('openrouter/auto');
  const [aiOpenrouterHasKey, setAiOpenrouterHasKey] = useState(false);
  const [aiOpenrouterFreeOnly, setAiOpenrouterFreeOnly] = useState(false);
  const [aiGeminiModel, setAiGeminiModel] = useState('gemini-flash-latest');
  const [aiGeminiHasKey, setAiGeminiHasKey] = useState(false);
  const [aiSearchBackend, setAiSearchBackend] = useState<SearchBackend>('duckduckgo');
  const [aiSearxngUrl, setAiSearxngUrl] = useState('');
  const [aiHasBraveKey, setAiHasBraveKey] = useState(false);
  const [aiTestStatus, setAiTestStatus] = useState<Status>('idle');
  const [aiTestError, setAiTestError] = useState('');
  const [aiTestModel, setAiTestModel] = useState('');

  const senderWarning = mailSenderWarning(settings?.smtp);

  const loadSettings = () => {
    getSettings().then((s) => {
      setSettings(s);
      setAllowRegistration(s.allowRegistration);
      // Absent on a server older than #324: keep the defaults, which is what it does.
      setPhotoUploadsEnabled(s.photoUploadsEnabled ?? true);
      setAiEnabled(s.aiEnabled ?? true);
      setPublicInstance(s.publicInstance ?? false);
      setRegistrationPow(s.registrationPow ?? false);
      setAppUrl(s.appUrl);
      setWebauthnRpId(s.webauthnRpId ?? '');
      setMovingUrl(s.movingNotice?.url ?? '');
      setMovingDate(s.movingNotice?.date ?? '');
      setSmtpHost(s.smtp.host);
      setSmtpPort(s.smtp.port);
      setSmtpUser(s.smtp.user);
      setSmtpFrom(s.smtp.from);
      setSmtpSecure(!!s.smtp.secure);
      setAiProvider(s.ai.provider);
      setAiOpenrouterModel(s.ai.openrouter.model);
      setAiOpenrouterHasKey(s.ai.openrouter.hasApiKey);
      setAiOpenrouterFreeOnly(s.ai.openrouter.freeOnly);
      setAiGeminiModel(s.ai.gemini.model);
      setAiGeminiHasKey(s.ai.gemini.hasApiKey);
      setAiSearchBackend(s.ai.webSearch.backend as SearchBackend);
      setAiSearxngUrl(s.ai.webSearch.searxngUrl);
      setAiHasBraveKey(s.ai.webSearch.hasBraveApiKey);
    }).catch(() => { /* offline — form stays empty, save still attempts */ });
  };

  useEffect(loadSettings, []);

  const saveServerSettings = async () => {
    setSettingsSaveStatus('loading');
    setSettingsSaveError('');
    try {
      await saveSettings({
        allowRegistration,
        photoUploadsEnabled,
        aiEnabled,
        publicInstance,
        registrationPow,
        // Only sent when changed, so saving the SMTP block never pins an env value into the panel.
        ...(settings && appUrl.trim() !== settings.appUrl ? { appUrl: appUrl.trim() } : {}),
        // Only a server that reports passkeys knows the field (#228).
        ...(settings?.passkeys ? { webauthnRpId: webauthnRpId.trim() } : {}),
        // Undefined on a server that does not know the field.
        ...(settings?.movingNotice !== undefined ? { movingNotice: { url: movingUrl.trim(), date: movingDate } } : {}),
        smtp: { host: smtpHost, port: smtpPort, user: smtpUser, pass: smtpPass || undefined, from: smtpFrom, secure: smtpSecure },
      });
      setSmtpPass('');
      setSettingsSaveStatus('saved');
      setTimeout(() => setSettingsSaveStatus('idle'), 2000);
      loadSettings();
    } catch (e) {
      setSettingsSaveError(e instanceof Error ? e.message : 'Fehler');
      setSettingsSaveStatus('error');
    }
  };

  const doTestSmtp = async () => {
    setSmtpTestStatus('loading');
    setSmtpTestError('');
    try {
      await testSmtp({
        toEmail: smtpTestEmail,
        host: smtpHost || undefined, port: smtpPort || undefined, user: smtpUser || undefined,
        pass: smtpPass || undefined, from: smtpFrom || undefined, secure: smtpSecure,
      });
      setSmtpTestStatus('saved');
      setTimeout(() => setSmtpTestStatus('idle'), 3000);
    } catch (e) {
      setSmtpTestError(e instanceof Error ? e.message : 'Fehler');
      setSmtpTestStatus('error');
    }
  };

  const [aiSaveStatus, setAiSaveStatus] = useState<Status>('idle');
  const [aiSaveError, setAiSaveError] = useState('');
  const [aiOpenrouterKey, setAiOpenrouterKey] = useState('');
  const [aiGeminiKey, setAiGeminiKey] = useState('');
  const [aiBraveKey, setAiBraveKey] = useState('');

  const saveAiConfig = async () => {
    setAiSaveStatus('loading');
    setAiSaveError('');
    try {
      await saveAiSettings({
        provider: aiProvider,
        openrouter: { apiKey: aiOpenrouterKey || undefined, model: aiOpenrouterModel || 'openrouter/auto', freeOnly: aiOpenrouterFreeOnly },
        gemini: { apiKey: aiGeminiKey || undefined, model: aiGeminiModel || 'gemini-flash-latest' },
        webSearch: { backend: aiSearchBackend, searxngUrl: aiSearxngUrl.trim(), braveApiKey: aiBraveKey || undefined },
      });
      if (aiOpenrouterKey) setAiOpenrouterHasKey(true);
      if (aiGeminiKey) setAiGeminiHasKey(true);
      if (aiBraveKey) setAiHasBraveKey(true);
      setAiOpenrouterKey('');
      setAiGeminiKey('');
      setAiBraveKey('');
      setAiSaveStatus('saved');
      setTimeout(() => setAiSaveStatus('idle'), 2000);
    } catch (e) {
      setAiSaveError(e instanceof Error ? e.message : 'Fehler');
      setAiSaveStatus('error');
    }
  };

  const doTestAi = async () => {
    setAiTestStatus('loading');
    setAiTestError('');
    setAiTestModel('');
    try {
      const result = await testAi(aiProvider);
      setAiTestModel(result.model);
      setAiTestStatus('saved');
    } catch (e) {
      setAiTestError(e instanceof Error ? e.message : 'Fehler');
      setAiTestStatus('error');
    }
  };

  // ── Update / API-Schlüssel ──
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateStatus, setUpdateStatus] = useState<'idle' | 'checking' | 'confirming' | 'updating' | 'done' | 'error'>('idle');
  const [updateError, setUpdateError] = useState('');
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null);
  const [runningVersion, setRunningVersion] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rotatedKey, setRotatedKey] = useState<string | null>(null);
  const [rotateStatus, setRotateStatus] = useState<Status>('idle');
  const [rotateError, setRotateError] = useState('');

  const doCheckUpdate = async () => {
    setUpdateStatus('checking');
    setUpdateError('');
    try {
      setUpdateInfo(await checkUpdate());
      setUpdateStatus('idle');
    } catch (e) {
      setUpdateError(e instanceof Error ? e.message : 'Fehler');
      setUpdateStatus('error');
    }
  };

  const doApplyUpdate = async () => {
    setUpdateStatus('updating');
    setUpdateError('');
    setUpdateProgress(null);
    try {
      await applyUpdate(confirmPassword);
      setConfirmPassword('');
      // Deliberately *not* 'done': the server accepted the job, it has not run
      // it. The poll below decides whether this ends in 'done' or 'error'.
    } catch (e) {
      setUpdateError(e instanceof Error ? e.message : 'Fehler');
      setUpdateStatus('error');
    }
  };

  // Adopt whatever the server knows about the last update on mount — an update
  // started in another tab, or the one that just restarted this server, would
  // otherwise leave no trace in the UI at all (#335).
  //
  // A finished-and-failed update has to be adopted here too, not just a running
  // one: the realistic way to miss a failure is to start the update, close the
  // tab, and come back after it died — the poll below never runs in that case,
  // because it only starts once this page is already in 'updating'. The banner
  // stays until the next attempt overwrites the state file, which is the point:
  // it means "you are still on the old version and here is why".
  useEffect(() => {
    getUpdateStatus()
      .then((status) => {
        setRunningVersion(status.version);
        setUpdateProgress(status.update);
        if (status.update?.phase === 'running') setUpdateStatus('updating');
        if (status.update?.phase === 'failed') {
          setUpdateError(`Letzter Update-Versuch fehlgeschlagen — ${status.update.step}: ${status.update.error ?? 'Fehlgeschlagen'}`);
          setUpdateStatus('error');
        }
      })
      .catch(() => { /* ignore */ });
  }, []);

  // While an update runs, poll for its outcome. Around the restart at the end
  // the request simply fails for a few seconds — expected, so it is swallowed
  // rather than turned into an error banner.
  useEffect(() => {
    if (updateStatus !== 'updating') return;
    const id = setInterval(() => {
      getUpdateStatus()
        .then((status) => {
          setRunningVersion(status.version);
          setUpdateProgress(status.update);
          if (status.update?.phase === 'success') setUpdateStatus('done');
          if (status.update?.phase === 'failed') {
            setUpdateError(`${status.update.step}: ${status.update.error ?? 'Fehlgeschlagen'}`);
            setUpdateStatus('error');
          }
        })
        .catch(() => { /* Server startet gerade neu */ });
    }, 4000);
    return () => clearInterval(id);
  }, [updateStatus]);

  const doRotateApiKey = async () => {
    setRotateStatus('loading');
    setRotateError('');
    try {
      const result = await rotateApiKey();
      setRotatedKey(result.apiKey);
      setRotateStatus('saved');
    } catch (e) {
      setRotateError(e instanceof Error ? e.message : 'Fehler');
      setRotateStatus('error');
    }
  };

  // ── Server-Log (#356) ── loaded on demand only: it is the one section that runs a
  // subprocess on the server, and a panel that shells out to journalctl on every open
  // would be a poor default.
  const [logLines, setLogLines] = useState(100);
  const [logs, setLogs] = useState<{ text: string; failed: boolean } | null>(null);
  const [logsStatus, setLogsStatus] = useState<Status>('idle');
  const [logsError, setLogsError] = useState('');

  const loadLogs = async () => {
    setLogsStatus('loading');
    setLogsError('');
    try {
      const d = await getServerLogs(logLines);
      setLogs({ text: d.logs, failed: !!d.error });
      setLogsStatus('idle');
    } catch (e) {
      setLogsError(e instanceof Error ? e.message : 'Fehler');
      setLogsStatus('error');
    }
  };

  // ── Audit-Log ──
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  useEffect(() => { getAuditLog().then((d) => setAudit(d.entries)).catch(() => { /* ignore */ }); }, []);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h2 className={styles.title}>Admin</h2>
      </header>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Benutzer</h2>
        {usersStatus === 'error' && <div className={styles.errorBanner}>{usersError}</div>}
        <div className={styles.catList}>
          {users.map((u) => (
            <div key={u.username} className={styles.catItem}>
              <span className={styles.catItemLabel}>
                {u.username} {u.role === 'admin' && <span className={styles.fieldHint}>(Admin)</span>}
                {u.email && <span className={styles.fieldHint}> · {u.email}</span>}
              </span>
              <div className={styles.btnRow} style={{ marginTop: 0 }}>
                {u.role === 'user' ? (
                  <button className={styles.syncBtn} onClick={() => void doSetRole(u.username, 'admin')}>Zu Admin machen</button>
                ) : (
                  <button
                    className={styles.syncBtn}
                    onClick={() => void doSetRole(u.username, 'user')}
                    disabled={adminCount <= 1}
                    title={adminCount <= 1 ? 'Der letzte Admin kann nicht entfernt werden' : undefined}
                  >Admin entfernen</button>
                )}
                {pendingDelete === u.username ? (
                  <>
                    <button className={styles.saveBtn} onClick={() => void doDeleteUser(u.username)}>Wirklich löschen</button>
                    <button className={styles.syncBtn} onClick={() => setPendingDelete(null)}>Abbrechen</button>
                  </>
                ) : (
                  <button
                    className={styles.catDeleteBtn}
                    onClick={() => setPendingDelete(u.username)}
                    disabled={u.role === 'admin' && adminCount <= 1}
                    aria-label={`${u.username} löschen`}
                  >✕</button>
                )}
              </div>
            </div>
          ))}
        </div>

        <h3 style={{ fontSize: 14, fontWeight: 600, margin: '16px 0 12px', color: 'var(--md-on-surface-variant)' }}>Neuen Benutzer anlegen</h3>
        <label className={styles.field}>
          <span>Benutzername</span>
          <input value={newUsername} onChange={(e) => setNewUsername(e.target.value)} autoComplete="off" />
        </label>
        <label className={styles.field}>
          <span>Passwort (min. 8 Zeichen)</span>
          <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" />
        </label>
        <label className={styles.field}>
          <span>Rolle</span>
          <div className={styles.segmented}>
            <button type="button" className={`${styles.segBtn} ${newRole === 'user' ? styles.segBtnActive : ''}`} onClick={() => setNewRole('user')}>Benutzer</button>
            <button type="button" className={`${styles.segBtn} ${newRole === 'admin' ? styles.segBtnActive : ''}`} onClick={() => setNewRole('admin')}>Admin</button>
          </div>
        </label>
        {createStatus === 'error' && <div className={styles.errorBanner}>{createError}</div>}
        <div className={styles.btnRow}>
          <button
            className={styles.saveBtn}
            onClick={() => void doCreateUser()}
            disabled={!newUsername || newPassword.length < 8 || createStatus === 'loading'}
          >
            {createStatus === 'loading' ? 'Anlegen…' : createStatus === 'saved' ? '✓ Angelegt' : 'Benutzer anlegen'}
          </button>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Server-Einstellungen</h2>

        <label className={styles.field}>
          <span>Registrierung erlauben <span className={styles.fieldHint}>({settings ? sourceBadge(settings.allowRegistrationSource) : '…'})</span></span>
          <div className={styles.segmented}>
            <button type="button" className={`${styles.segBtn} ${allowRegistration ? styles.segBtnActive : ''}`} onClick={() => setAllowRegistration(true)}>An</button>
            <button type="button" className={`${styles.segBtn} ${!allowRegistration ? styles.segBtnActive : ''}`} onClick={() => setAllowRegistration(false)}>Aus</button>
          </div>
        </label>

        <OnOffField
          label="Sicherheitsprüfung bei der Registrierung"
          source={settings?.registrationPowSource}
          value={registrationPow}
          onChange={setRegistrationPow}
          help="Lässt das Gerät vor jeder Registrierung etwa eine Sekunde rechnen. Für einen Menschen kaum spürbar, macht es massenhaft angelegte Konten teuer. Ohne Captcha-Anbieter und ohne Daten an Dritte. Gilt nicht für das allererste Konto."
        />

        <OnOffField
          label="Foto-Uploads erlauben"
          source={settings?.photoUploadsEnabledSource}
          value={photoUploadsEnabled}
          onChange={setPhotoUploadsEnabled}
          help="Aus sperrt nur neue Uploads, für alle Konten und auch per API-Schlüssel. Vorhandene Fotos bleiben sichtbar und lassen sich löschen."
        />
        <OnOffField
          label="KI-Funktionen erlauben"
          source={settings?.aiEnabledSource}
          value={aiEnabled}
          onChange={setAiEnabled}
          help="Aus nimmt keine neuen KI-Aufträge mehr an und hält bereits eingereihte an, bis die Funktion wieder eingeschaltet wird. Die Anbieter-Einstellungen bleiben erhalten."
        />
        <OnOffField
          label="Öffentliche Instanz"
          source={settings?.publicInstanceSource}
          value={publicInstance}
          onChange={setPublicInstance}
          help="Für einen Server, auf dem sich Fremde registrieren können. Wer die Web-App ohne Anmeldung öffnet, sieht zuerst eine Einleitungsseite mit dem Einleitungstext aus dem Branding und wählt dort zwischen Konto und lokalem Arbeiten im Browser. Außerdem entfällt der Knopf „Jetzt syncen“. Die Android-App ist davon nicht betroffen."
        />

        <h3 style={{ fontSize: 14, fontWeight: 600, margin: '16px 0 12px', color: 'var(--md-on-surface-variant)' }}>
          SMTP {settings && <span className={styles.fieldHint}>({sourceBadge(settings.smtp.source)})</span>}
        </h3>
        <label className={styles.field}>
          <span>Host</span>
          <input value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="smtp.example.com" />
        </label>
        <label className={styles.field}>
          <span>Port</span>
          <input type="number" value={smtpPort} onChange={(e) => setSmtpPort(Number(e.target.value))} />
        </label>
        <label className={styles.field}>
          <span>Benutzer</span>
          <input value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} />
        </label>
        <label className={styles.field}>
          <span>Passwort {settings?.smtp.hasPassword && <span className={styles.fieldHint}>(bereits gesetzt)</span>}</span>
          <input type="password" value={smtpPass} onChange={(e) => setSmtpPass(e.target.value)} placeholder={settings?.smtp.hasPassword ? '••••••••••••' : ''} />
        </label>
        <label className={styles.field}>
          <span>Absender (From)</span>
          <input
            value={smtpFrom}
            onChange={(e) => setSmtpFrom(e.target.value)}
            placeholder={mailSenderPlaceholder(settings?.smtp)}
            aria-invalid={senderWarning ? true : undefined}
            aria-describedby={senderWarning ? 'smtp-sender-warning' : undefined}
          />
        </label>
        {/* Always in the page, so that a warning that appears after saving is read out. */}
        <div role="status" id="smtp-sender-warning">
          {senderWarning && (
            <div className={styles.warningBanner}>
              <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <strong>{senderWarning.title}</strong> {senderWarning.cause} {senderWarning.remedy}
              </div>
            </div>
          )}
        </div>
        <label className={styles.field}>
          <span>TLS (Port 465)</span>
          <div className={styles.segmented}>
            <button type="button" className={`${styles.segBtn} ${smtpSecure ? styles.segBtnActive : ''}`} onClick={() => setSmtpSecure(true)}>An</button>
            <button type="button" className={`${styles.segBtn} ${!smtpSecure ? styles.segBtnActive : ''}`} onClick={() => setSmtpSecure(false)}>Aus</button>
          </div>
        </label>

        {settings?.mailLimit && (
          <p className={styles.fieldHelpText}>
            In den letzten 24 Stunden {settings.mailLimit.used} von höchstens {settings.mailLimit.limit} E-Mails versendet. Danach
            verschickt der Server keine weiteren, auch keine Testmails (Umgebungsvariable <code>MAIL_DAILY_LIMIT</code>).
          </p>
        )}

        <label className={styles.field}>
          <span>App-URL {settings && <span className={styles.fieldHint}>({sourceBadge(settings.appUrlSource)})</span>}</span>
          <input value={appUrl} onChange={(e) => setAppUrl(e.target.value)} placeholder="https://nagellack.example.de" inputMode="url" />
          <p className={styles.fieldHelpText}>
            Die öffentliche Adresse dieser Web-App. Daraus baut der Server die Links in Mails: Fotos in Berichten, Passwort
            zurücksetzen, Adresse bestätigen. Ohne sie gibt es kein „Passwort vergessen?“. Wirkt sofort nach dem Speichern;
            leer lassen, um auf die Umgebungsvariable <code>APP_URL</code> zurückzufallen.
          </p>
        </label>

        {settings?.passkeys && (
          <label className={styles.field}>
            <span>Passkey-Domain <span className={styles.fieldHint}>(optional)</span></span>
            <input value={webauthnRpId} onChange={(e) => setWebauthnRpId(e.target.value)} placeholder={settings.passkeys.rpId ?? 'example.de'} />
            <p className={styles.fieldHelpText}>
              Passkeys werden an eine Domain gebunden. Ohne Eintrag ist das der Host der App-URL
              {settings.passkeys.rpId ? <> (derzeit <code>{settings.passkeys.rpId}</code>)</> : null}; eine übergeordnete
              Domain lässt Passkeys auch auf weiteren Subdomains gelten. <strong>Wer die Domain oder den Host der App-URL
              ändert, macht alle bestehenden Passkeys unbrauchbar</strong> – sie lassen sich nicht umziehen, die Konten
              melden sich dann wieder mit Passwort an. Test- und Live-Instanz haben getrennte Passkeys.
              {settings.passkeys.problem ? <> Derzeit nicht nutzbar: {settings.passkeys.problem}</> : null}
            </p>
          </label>
        )}
        {settings?.passkeys && settings.passkeys.stale > 0 && (
          <div className={styles.warningBanner} style={{ gap: 12, flexWrap: 'wrap' }}>
            <span>{settings.passkeys.stale} von {settings.passkeys.total} gespeicherten Passkeys gehören zu einer früheren Domain und funktionieren nicht mehr.</span>
            <button
              type="button"
              className={styles.syncBtn}
              disabled={passkeyDropStatus === 'loading'}
              onClick={() => {
                setPasskeyDropStatus('loading');
                saveSettings({ dropStalePasskeys: true })
                  .then(() => { setPasskeyDropStatus('idle'); loadSettings(); })
                  .catch(() => setPasskeyDropStatus('error'));
              }}
            >
              {passkeyDropStatus === 'loading' ? 'Entferne…' : 'Veraltete Passkeys entfernen'}
            </button>
          </div>
        )}

        {settings?.movingNotice !== undefined && (
          <>
            <h3 style={{ fontSize: 14, fontWeight: 600, margin: '16px 0 12px', color: 'var(--md-on-surface-variant)' }}>Umzugshinweis</h3>
            <label className={styles.field}>
              <span>Neue Adresse <span className={styles.fieldHint}>(leer = kein Hinweis)</span></span>
              <input value={movingUrl} onChange={(e) => setMovingUrl(e.target.value)} placeholder="https://neu.example.de" inputMode="url" />
              <p className={styles.fieldHelpText}>
                Für den Fall, dass <strong>dieser Server</strong> künftig unter einer anderen Adresse läuft. Die Web-App zeigt dann
                allen auf der bisherigen Adresse einen Hinweis und hilft beim Export von Sammlungen, die nur im Browser
                liegen. Auf der neuen Adresse selbst erscheint er nicht. Sie sollte schon erreichbar sein, wenn du ihn
                einschaltest.
              </p>
            </label>
            <label className={styles.field}>
              <span>Umzugsdatum <span className={styles.fieldHint}>(optional)</span></span>
              <input type="date" value={movingDate} onChange={(e) => setMovingDate(e.target.value)} />
            </label>
          </>
        )}

        {settingsSaveStatus === 'error' && <div className={styles.errorBanner}>{settingsSaveError}</div>}
        <div className={styles.btnRow} style={{ marginBottom: 16 }}>
          <button className={styles.saveBtn} onClick={() => void saveServerSettings()} disabled={settingsSaveStatus === 'loading'}>
            {settingsSaveStatus === 'loading' ? 'Speichere…' : settingsSaveStatus === 'saved' ? '✓ Gespeichert' : 'Speichern'}
          </button>
        </div>

        <label className={styles.field}>
          <span>Test-E-Mail an</span>
          <input type="email" value={smtpTestEmail} onChange={(e) => setSmtpTestEmail(e.target.value)} placeholder="test@example.com" />
        </label>
        {smtpTestStatus === 'error' && <div className={styles.errorBanner}>{smtpTestError}</div>}
        {smtpTestStatus === 'saved' && <div className={styles.successBanner}>✓ Test-E-Mail gesendet</div>}
        <div className={styles.btnRow}>
          <button className={styles.syncBtn} onClick={() => void doTestSmtp()} disabled={!smtpTestEmail || smtpTestStatus === 'loading'}>
            {smtpTestStatus === 'loading' ? 'Sende…' : 'Testmail senden'}
          </button>
        </div>

      </section>

      <BrandingSection />

      <LegalSection />

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>KI-Assistenz</h2>
        <label className={styles.field}>
          <span>Anbieter</span>
          <div className={styles.segmented}>
            <button type="button" className={`${styles.segBtn} ${aiProvider === 'openrouter' ? styles.segBtnActive : ''}`} onClick={() => setAiProvider('openrouter')}>OpenRouter</button>
            <button type="button" className={`${styles.segBtn} ${aiProvider === 'gemini' ? styles.segBtnActive : ''}`} onClick={() => setAiProvider('gemini')}>Gemini</button>
          </div>
        </label>

        {aiProvider === 'openrouter' && (
          <>
            <label className={styles.field}>
              <span>OpenRouter API-Schlüssel {aiOpenrouterHasKey && <span className={styles.fieldHint}>(bereits gesetzt)</span>}</span>
              <input type="password" value={aiOpenrouterKey} onChange={(e) => setAiOpenrouterKey(e.target.value)} placeholder={aiOpenrouterHasKey ? '••••••••••••' : 'sk-or-…'} />
            </label>
            <label className={styles.field}>
              <span>Modell</span>
              <input value={aiOpenrouterModel} onChange={(e) => setAiOpenrouterModel(e.target.value)} />
            </label>
            <label className={styles.field}>
              <span>Nur kostenlose Modelle</span>
              <div className={styles.segmented}>
                <button type="button" className={`${styles.segBtn} ${aiOpenrouterFreeOnly ? styles.segBtnActive : ''}`} onClick={() => setAiOpenrouterFreeOnly(true)}>An</button>
                <button type="button" className={`${styles.segBtn} ${!aiOpenrouterFreeOnly ? styles.segBtnActive : ''}`} onClick={() => setAiOpenrouterFreeOnly(false)}>Aus</button>
              </div>
            </label>
          </>
        )}

        {aiProvider === 'gemini' && (
          <>
            <label className={styles.field}>
              <span>Gemini API-Schlüssel {aiGeminiHasKey && <span className={styles.fieldHint}>(bereits gesetzt)</span>}</span>
              <input type="password" value={aiGeminiKey} onChange={(e) => setAiGeminiKey(e.target.value)} placeholder={aiGeminiHasKey ? '••••••••••••' : 'AIza…'} />
            </label>
            <label className={styles.field}>
              <span>Modell</span>
              <input value={aiGeminiModel} onChange={(e) => setAiGeminiModel(e.target.value)} />
            </label>
          </>
        )}

        <label className={styles.field}>
          <span>Web-Recherche</span>
          <div className={styles.segmented}>
            <button type="button" className={`${styles.segBtn} ${aiSearchBackend === 'duckduckgo' ? styles.segBtnActive : ''}`} onClick={() => setAiSearchBackend('duckduckgo')}>DuckDuckGo</button>
            <button type="button" className={`${styles.segBtn} ${aiSearchBackend === 'searxng' ? styles.segBtnActive : ''}`} onClick={() => setAiSearchBackend('searxng')}>SearXNG</button>
            <button type="button" className={`${styles.segBtn} ${aiSearchBackend === 'brave' ? styles.segBtnActive : ''}`} onClick={() => setAiSearchBackend('brave')}>Brave</button>
            <button type="button" className={`${styles.segBtn} ${aiSearchBackend === 'off' ? styles.segBtnActive : ''}`} onClick={() => setAiSearchBackend('off')}>Aus</button>
          </div>
        </label>

        {aiSearchBackend === 'searxng' && (
          <label className={styles.field}>
            <span>SearXNG-Adresse</span>
            <input value={aiSearxngUrl} onChange={(e) => setAiSearxngUrl(e.target.value)} placeholder="https://searx.example.org" />
          </label>
        )}

        {aiSearchBackend === 'brave' && (
          <label className={styles.field}>
            <span>Brave Search API-Schlüssel {aiHasBraveKey && <span className={styles.fieldHint}>(bereits gesetzt)</span>}</span>
            <input type="password" value={aiBraveKey} onChange={(e) => setAiBraveKey(e.target.value)} placeholder={aiHasBraveKey ? '••••••••••••' : 'BSA…'} />
          </label>
        )}

        {aiSaveStatus === 'error' && <div className={styles.errorBanner}>{aiSaveError}</div>}
        <div className={styles.btnRow} style={{ marginBottom: 16 }}>
          <button className={styles.saveBtn} onClick={() => void saveAiConfig()} disabled={aiSaveStatus === 'loading'}>
            {aiSaveStatus === 'loading' ? 'Speichere…' : aiSaveStatus === 'saved' ? '✓ Gespeichert' : 'Speichern'}
          </button>
        </div>

        {aiTestStatus === 'error' && <div className={styles.errorBanner}>{aiTestError}</div>}
        {aiTestStatus === 'saved' && <div className={styles.successBanner}>✓ Verbindung erfolgreich ({aiTestModel})</div>}
        <div className={styles.btnRow}>
          <button className={styles.syncBtn} onClick={() => void doTestAi()} disabled={aiTestStatus === 'loading'}>
            {aiTestStatus === 'loading' ? 'Teste…' : 'Verbindung testen'}
          </button>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>API-Schlüssel &amp; Update</h2>

        {updateInfo && updateStatus !== 'error' && (
          <div className={styles.infoText}>
            Version {updateInfo.current}{updateInfo.updateAvailable ? ` → ${updateInfo.latestVersion} verfügbar` : ' — aktuell'}
          </div>
        )}
        {/* A deployment that can see the update but not install it says so here
            instead of offering a button that can only fail at step 1 (#340). */}
        {updateInfo?.selfUpdate === 'unsupported' && updateStatus !== 'error' && (
          <div className={styles.infoText}>
            {updateInfo.selfUpdateReason ?? 'Dieses Deployment aktualisiert über das Container-Image.'}
          </div>
        )}
        {updateStatus === 'updating' && (
          <div className={styles.infoText}>
            {updateProgress
              ? `Update läuft — Schritt ${updateProgress.stepIndex + 1}/${updateProgress.totalSteps}: ${updateProgress.step}`
              : 'Update gestartet…'}
          </div>
        )}
        {updateStatus === 'done' && (
          <div className={styles.successBanner}>
            Update auf Version {runningVersion} abgeschlossen — der Server startet jetzt neu.
          </div>
        )}
        {updateStatus === 'error' && <div className={styles.errorBanner}>{updateError}</div>}

        <div className={styles.btnRow} style={{ marginBottom: 12 }}>
          <button className={styles.syncBtn} onClick={() => void doCheckUpdate()} disabled={updateStatus === 'checking' || updateStatus === 'updating'}>
            {updateStatus === 'checking' ? 'Prüfe…' : 'Update prüfen'}
          </button>
          {updateInfo?.updateAvailable && updateInfo.selfUpdate !== 'unsupported' && updateStatus !== 'done' && updateStatus !== 'confirming' && (
            <button className={styles.saveBtn} onClick={() => setUpdateStatus('confirming')}>Update installieren</button>
          )}
        </div>
        {updateStatus === 'confirming' && (
          <div className={styles.confirmRow}>
            <span className={styles.confirmText}>Server neu starten? (~2 Min. nicht erreichbar) — Passwort zur Bestätigung:</span>
            <input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="current-password" />
            <button className={styles.saveBtn} onClick={() => void doApplyUpdate()} disabled={confirmPassword.length < 8}>Ja, installieren</button>
            <button className={styles.syncBtn} onClick={() => { setUpdateStatus('idle'); setConfirmPassword(''); }}>Abbrechen</button>
          </div>
        )}

        <h3 style={{ fontSize: 14, fontWeight: 600, margin: '16px 0 12px', color: 'var(--md-on-surface-variant)' }}>API-Schlüssel rotieren</h3>
        <p className={styles.fieldHelpText}>
          Erzeugt einen neuen root-API-Schlüssel und macht den alten sofort ungültig — z.B. nach einem Verdacht auf Kompromittierung.
        </p>
        {rotatedKey && (
          <div className={styles.warningBanner}>
            Neuer Schlüssel (nur jetzt sichtbar): <code>{rotatedKey}</code>
          </div>
        )}
        {rotateStatus === 'error' && <div className={styles.errorBanner}>{rotateError}</div>}
        <div className={styles.btnRow}>
          <button className={styles.syncBtn} onClick={() => void doRotateApiKey()} disabled={rotateStatus === 'loading'}>
            {rotateStatus === 'loading' ? 'Rotiere…' : 'Schlüssel rotieren'}
          </button>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Server-Log</h2>
        <p className={styles.fieldHelpText}>
          Die letzten Zeilen aus dem systemd-Journal dieses Dienstes. In einer Container-Installation gibt es kein
          Journal; dort steht das Log bei <code>docker logs</code>.
        </p>
        <div className={styles.btnRow} style={{ alignItems: 'flex-end' }}>
          <label className={styles.field} style={{ marginBottom: 0 }}>
            <span>Zeilen</span>
            <select value={logLines} onChange={(e) => setLogLines(Number(e.target.value))}>
              <option value={100}>100</option>
              <option value={200}>200</option>
              <option value={500}>500</option>
            </select>
          </label>
          <button className={styles.syncBtn} onClick={() => void loadLogs()} disabled={logsStatus === 'loading'}>
            {logsStatus === 'loading' ? 'Lade…' : logs ? 'Neu laden' : 'Log laden'}
          </button>
        </div>
        {logsStatus === 'error' && <div className={styles.errorBanner}>{logsError}</div>}
        {logs?.failed && <div className={styles.warningBanner}>Journal nicht lesbar: {logs.text}</div>}
        {logs && !logs.failed && (
          <pre
            tabIndex={0}
            aria-label="Server-Log"
            style={{
              maxHeight: 400, overflow: 'auto', marginTop: 12, padding: 12, fontSize: 11, lineHeight: 1.45,
              whiteSpace: 'pre-wrap', wordBreak: 'break-all', background: 'var(--md-surface-variant)',
              borderRadius: 'var(--radius-md)', color: 'var(--md-on-surface-variant)',
            }}
          >{logs.text || '(leer)'}</pre>
        )}
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Audit-Log</h2>
        <div className={styles.catList}>
          {audit.length === 0 && <div className={styles.catEmpty}>Noch keine Einträge</div>}
          {audit.map((e) => (
            <div key={`${e.ts}-${e.action}-${e.target ?? ''}`} className={styles.catItem}>
              <span>
                {new Date(e.ts).toLocaleString('de-DE')} — <strong>{e.actor}</strong>: {e.action}
                {e.target && ` (${e.target})`}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
