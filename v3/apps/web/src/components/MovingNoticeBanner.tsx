import { useState } from 'react';
import type { AppData } from '@nagellacke/core';
import type { SyncProviderType } from '@nagellacke/sync';
import { downloadBackup } from '../utils/backup';
import { plural } from '../utils/plural';
import {
  hasLiveData, isMovingNoticeCollapsed, movingPhase, movingTitle, setMovingNoticeCollapsed, type MovingNotice,
} from '../utils/movingNotice';
import styles from './MovingNoticeBanner.module.css';

interface MovingNoticeBannerProps {
  notice: MovingNotice;
  data: AppData;
  /** Live records in this browser's collection. */
  entries: number;
  /** How this browser syncs, null = not at all. */
  provider: SyncProviderType | null;
}

type ExportState =
  | { status: 'idle' | 'busy' }
  | { status: 'done'; filename: string; skipped: number }
  | { status: 'error'; message: string };

/**
 * Tells everyone on the old address about the new one, above the page and not as a dialog: nothing
 * has to be decided right now. The one button folds it to its title line instead of removing it,
 * so it can always be opened again and keyboard focus stays where it is.
 *
 * With an account nothing needs to be carried over, the server is the same. Any other collection
 * is in this browser's storage for this address only, so it comes with the export and the steps.
 */
export default function MovingNoticeBanner({ notice, data, entries, provider }: MovingNoticeBannerProps) {
  const [collapsed, setCollapsed] = useState(() => isMovingNoticeCollapsed(notice));
  const [exported, setExported] = useState<ExportState>({ status: 'idle' });
  const phase = movingPhase(notice);
  const hasAccount = provider === 'server';
  const takeAlong = !hasAccount && hasLiveData(data);
  const link = <a href={notice.url}>{notice.url.replace(/^https?:\/\//, '')}</a>;

  const toggle = () => {
    setMovingNoticeCollapsed(notice, !collapsed);
    setCollapsed(!collapsed);
  };

  const doExport = async () => {
    setExported({ status: 'busy' });
    try {
      setExported({ status: 'done', ...await downloadBackup(data) });
    } catch (e) {
      setExported({ status: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <section className={styles.banner} aria-labelledby="moving-notice-title">
      <div className={styles.head}>
        <h2 id="moving-notice-title" className={styles.title}>{movingTitle(notice)}</h2>
        <button type="button" className={styles.toggle} aria-expanded={!collapsed} aria-controls="moving-notice-body" onClick={toggle}>
          {collapsed ? 'Details anzeigen' : 'Einklappen'}
        </button>
      </div>

      <div id="moving-notice-body" className={styles.body} hidden={collapsed}>
        <p>{phase === 'moved' ? 'Du findest sie jetzt unter' : 'Künftig findest du sie unter'} {link}.</p>

        {!takeAlong && (
          <p>
            {hasAccount ? 'Dein Konto und deine Sammlung sind' : 'Wenn du ein Konto hast, sind es und deine Sammlung'} dort
            dieselben: Melde dich mit deinem Benutzernamen und Passwort an. Passkeys gelten nur für die bisherige Adresse;
            lege dort bei Bedarf einen neuen an.
          </p>
        )}

        {takeAlong && (
          <>
            <p>
              <strong>Deine Sammlung{entries > 0 && ` (${plural(entries, 'Eintrag', 'Einträge')})`} liegt in diesem Browser
              und zieht nicht von selbst mit.</strong> So nimmst du sie mit:
            </p>
            <ol className={styles.steps}>
              <li>Exportiere sie hier als ZIP-Datei.</li>
              <li>Öffne die neue Adresse. Melde dich dort an oder wähle „Ohne Konto weiter“, falls du gefragt wirst.</li>
              <li>Tippe dort unter „Mehr“ im Abschnitt „Daten“ auf „Import“ und wähle die ZIP-Datei aus.</li>
            </ol>
            <p>
              {phase !== 'moved' && 'Trägst du danach hier noch etwas ein, wiederhole die Schritte; der neuere Stand gilt. '}
              {provider !== null && 'Den Sync richtest du dort neu ein. '}
              Persönliche Einstellungen wie die Ansicht wandern nicht mit.
            </p>
            <button type="button" className={styles.exportBtn} onClick={() => void doExport()} disabled={exported.status === 'busy'}>
              {exported.status === 'busy' ? 'Exportiere…' : 'Sammlung exportieren'}
            </button>
          </>
        )}

        {/* Always present, so a screen reader announces the result. */}
        <div role="status">
          {exported.status === 'done' && (
            <p className={exported.skipped > 0 ? styles.warning : styles.success}>
              Gespeichert als {exported.filename}, meist im Ordner „Downloads“.
              {exported.skipped > 0 && ` ${plural(exported.skipped, 'Foto fehlt', 'Fotos fehlen')} darin, weil der Server ${exported.skipped === 1 ? 'es' : 'sie'} nicht herausgegeben hat.`}
            </p>
          )}
          {exported.status === 'error' && <p className={styles.error}>Export fehlgeschlagen: {exported.message}</p>}
        </div>
      </div>
    </section>
  );
}
