import styles from './MainNav.module.css';

export type Tab = 'collection' | 'cart' | 'stickers' | 'diary' | 'stats' | 'settings' | 'admin';

export interface NavItem {
  id: Tab;
  label: string;
}

interface Props {
  items: readonly NavItem[];
  /** The section on screen, or null while a standalone page (legal text, mail link)
   *  replaces the tab content: then no button may claim to be the current page. */
  current: Tab | null;
  onSelect: (id: Tab) => void;
  /** Shown as a dot on the "Mehr" button, where sync is configured. */
  syncError: string | null;
}

/**
 * The app's main navigation (#527). Each button swaps the whole content of <main>,
 * there is no tablist/tabpanel pairing and focus does not move between the buttons
 * with the arrow keys, so this is site navigation rather than an ARIA tab widget:
 * the button for the section on screen carries aria-current="page". The active
 * look hangs off that attribute (MainNav.module.css), so the two cannot drift apart.
 */
export default function MainNav({ items, current, onSelect, syncError }: Props) {
  return (
    <nav className={styles.navRow} aria-label="Hauptnavigation">
      {items.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          className={styles.navBtn}
          aria-current={current === id ? 'page' : undefined}
          onClick={() => onSelect(id)}
        >
          {id === 'settings' && syncError && (
            <span
              className={styles.syncErrorDot}
              role="img"
              title={`Sync-Fehler: ${syncError}`}
              aria-label="Sync-Fehler"
            />
          )}
          <span className={styles.navLabel} data-label={label}>{label}</span>
        </button>
      ))}
    </nav>
  );
}
