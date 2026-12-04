# Nail Lacquer Kollektion

Persönliche Nagellack-Verwaltung als Self-hosted Web-App — läuft auf einem eigenen Server im Heimnetz, keine externe Cloud nötig. Mit optionalem Cloud-Sync.

> **Status:** Web-App und Server werden weiterentwickelt. Die **Android-App ist eingefroren (EOL seit 2026-10)** — Code unter `android/`, Tag `android-final`, Wiederaufnahme: [docs/android-wieder-aufnehmen.md](docs/android-wieder-aufnehmen.md).

![Version](https://img.shields.io/github/v/release/Mozra-the-great/nagellacke?color=pink) ![Stack](https://img.shields.io/badge/stack-React%20%2B%20Fastify%20%2B%20TypeScript-blueviolet) ![License](https://img.shields.io/badge/license-GPLv3-lightgrey)

### → **[Projektseite ansehen](https://mozra-the-great.github.io/nagellacke/)**

Überblick über die App, Farben direkt an der Hand ausprobieren, und die [Datenschutzerklärung](https://mozra-the-great.github.io/nagellacke/privacy-policy.html).

---

## Was die App kann

- **Lacksammlung verwalten** — Farbe, 15 Finish-Typen (auch mehrere pro Lack), Status, Bewertung, Notizen, eigene Kategorien und ein Foto pro Flasche
- **Farbe aus dem Foto ziehen** — Foto öffnen, auf die Farbe tippen, fertig; dazu eine Duplikat-Warnung bei ähnlichem Farbton und gleichem Finish
- **Wunschliste** mit „Gekauft ✓", Nail-Sticker-Inventar und ein **Maniküre-Tagebuch** mit vier Foto-Slots je Eintrag
- **Statistiken** nach Marke, Finish, Status und Farbpalette — plus Wochen- und Monatsberichte, auf Wunsch automatisch per E-Mail
- **Optionale KI-Hilfe** — Farbe und Finish automatisch ermitteln, Vorschläge für die Wunschliste; die Websuche läuft über den eigenen Server statt über kostenpflichtige Anbieter-Suche
- **Sync zwischen Geräten** — über den eigenen Server oder Nextcloud; jedes Konto hat seine eigene, private Sammlung, optional mit 2FA oder Passkeys
- **Android-App eingefroren (EOL seit 2026-10)** — Code unter `android/`, Tag `android-final`, [Wiederaufnahme](docs/android-wieder-aufnehmen.md); weiterentwickelt wird nur noch die Web-App
- **Export und Import** als vollständiges Backup inklusive aller Fotos

## Installation

```bash
sudo bash <(curl -fsSL https://raw.githubusercontent.com/Mozra-the-great/nagellacke/main/install.sh)
```

Debian/Ubuntu mit Node.js 24+, danach erreichbar unter `http://SERVER-IP:3000`.
→ **[Ausführliche Anleitung](docs/installation.md)**

## Dokumentation

| | |
|---|---|
| [Installation & Updates](docs/installation.md) | Installer, Update-Wege, systemd-Befehle |
| [Erste Schritte](docs/erste-schritte.md) | API-Schlüssel einrichten und rotieren |
| [Sync einrichten](docs/sync.md) | Konto anlegen, 2FA, Cloud-Anbieter |
| [Datenspeicherung & Backup](docs/datenspeicherung.md) | Wo was liegt, Backup und Export |
| [Entwicklung](docs/entwicklung.md) | Lokal starten, Builds, Tests, Repo-Struktur |
| [Android wieder aufnehmen](docs/android-wieder-aufnehmen.md) | Was beim Android-EOL stillgelegt wurde und wie man es wieder einschaltet |
| [Architektur](ARCHITECTURE.md) | Datenfluss, Module, Entscheidungen |
| [Archiv](docs/archive/README.md) | Überholte Planungsdokumente (Audit-Plan, Play-Store-Studie) |
| [Sicherheit](SECURITY.md) | Sicherheitshinweise und Meldeweg |
| [Änderungshistorie](CHANGELOG.md) | Was sich pro Version geändert hat |

## Lizenz

GNU General Public License v3.0 — siehe [LICENSE](LICENSE).

<!-- crv1 throwaway test, do not merge -->
