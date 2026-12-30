# Changelog

Alle nennenswerten Änderungen werden hier dokumentiert.
Format orientiert sich an [Keep a Changelog](https://keepachangelog.com/de/1.0.0/), Versionierung nach [Semantic Versioning](https://semver.org/lang/de/).

---

## [Unreleased]

### Hinzugefügt

- Umzugshinweis (standardmäßig aus): Läuft ein Server künftig unter einer anderen Adresse, trägt ein Admin sie unter „Admin → Server-Einstellungen“ ein, auf Wunsch mit Datum. Die Web-App zeigt dann auf der bisherigen Adresse allen einen Hinweis, auch vor der Anmeldung. Wer ohne Konto arbeitet, dessen Sammlung nur im Browser liegt, kann sie direkt dort als ZIP exportieren und bekommt die Schritte für den Import auf der neuen Adresse. Der Hinweis lässt sich einklappen und jederzeit wieder öffnen; ein geändertes Datum oder der Umzug selbst klappt ihn wieder auf.
- Server: Optionales Tageslimit für alle ausgehenden E-Mails zusammen (`MAIL_DAILY_LIMIT`, standardmäßig aus). Die bisherigen Grenzen gelten pro Konto, Adresse oder IP; viele neue Konten konnten den Server trotzdem beliebig viele Mails verschicken lassen. Das ist ein Problem, wenn der Mailanbieter nur wenige Mails am Tag erlaubt oder andere Postfächer dasselbe Kontingent nutzen. Gezählt wird jeder Versuch über gleitende 24 Stunden, auch über Neustarts hinweg. Ist das Limit erreicht, sagen Bericht, Bestätigungsmail und Testmail das (429); Registrieren und Anmelden gehen weiter. Admin → Server-Einstellungen zeigt den Stand.
- Admin → Server-Einstellungen warnt, wenn der Server mit dem eingestellten Absender keine E-Mails versenden kann (#554). Seit `nodemailer` 11 muss er eine gültige Adresse sein; bisher fiel das erst bei einer Testmail oder im Protokoll auf. Die Warnung nennt den wirksamen Absender, woher er kommt (Admin-Panel, `SMTP_FROM` oder SMTP-Benutzer) und was zu tun ist. Ein neuer ungültiger Absender wird beim Speichern mit einer Erklärung abgelehnt (400); ein schon gespeicherter hindert das Speichern anderer Einstellungen nicht. Beim Start schreibt der Server dazu eine Zeile ins Protokoll, ohne den Wert zu nennen. `GET /api/admin/settings` liefert dafür `smtp.effectiveFrom`, `smtp.fromSource` und `smtp.fromProblem`.
- Mutationstests mit StrykerJS (#498) für die Module, bei denen ein unbemerkter Fehler Zugriff öffnen oder Daten verlieren würde: `mergeData()` und die Löschmarker-Bereinigung in `@nagellacke/core`, im Server Foto-Token und -Zugriff (`photoToken`, `canAccessPhoto()`, `canonicalUsername()`), Re-Auth, Registrierungs-Proof-of-Work, Passkeys, Konto-Mails, Berichtsempfänger und Abbestellung, SSRF-Filter, Bild-Metadaten, Log-Maskierung und Aufbewahrung. Mutanten, die kein Test bemerkt, wurden mit Tests erschlagen (rund 650 Überlebende am Anfang, jetzt 0, 100 % in jedem Modul); wirklich gleichwertige sind mit Begründung im Code ausgenommen. `npm run test:mutation` in `v3/`; in der CI läuft auf Pull Requests ein Job `mutation` (nur die geänderten Dateien des Umfangs, kein Pflicht-Check) und wöchentlich `mutation.yml` über den ganzen Umfang.

### Behoben

- Sicherheit: `minimatch` von 11.0.10 auf 11.0.31 angehoben (#552, GHSA-p9q2-3w37-w9wr). Bis 11.0.24 konnte ein präpariertes Suchmuster den Prozess sekundenlang blockieren. Im Server kommt das Paket nur über `@fastify/static` → `glob` vor und bekommt keine Muster aus Anfragen; die Anhebung ist Vorsorge. Dazu `qs` 6.17.2 (GHSA-q8mj-m7cp-5q26, GHSA-6pq8-jhm2-2vcw) per `overrides`, nur in den Werkzeugen für Mutationstests.
- Sicherheit: `nodemailer` von 10.6.7 auf 11.1.0 angehoben (#550). Der neue Adress-Parser liest einen Wert nur noch als Adresse, wenn er vollständig eine ist; vorher konnte aus einem fehlerhaften Wert eine Adresse bei einer anderen Domain werden (unter anderem GHSA-ppgq-hq5v-jvjg). Die eigene Adressprüfung des Servers lehnte die bekannten Formen für Empfänger schon ab. **Beim Update prüfen:** Der SMTP-Absender (Admin → Server-Einstellungen oder `SMTP_FROM`, ohne Angabe der SMTP-Benutzer) muss eine gültige Adresse sein, also `mail@example.org` oder `Name <mail@example.org>`. Sonst schlägt jeder Versand mit `EENVELOPE` („Invalid sender“) fehl; bisher ging eine solche Mail ohne Absender hinaus. Die Test-E-Mail im Admin-Bereich zeigt den Fehler an.
- Web-App: Nach einem Neuladen der Seite fehlten auf der zuerst angezeigten Seite alle Fotos, bis man einen anderen Bereich öffnete. Die Seite fragte nach dem Foto-Token, bevor die Sitzung wiederhergestellt war, und danach nie wieder. Aus demselben Grund zeigte „Mehr“, bei langsamer Verbindung direkt nach dem Neuladen geöffnet, das Anmeldeformular, obwohl man angemeldet war.
- KI-Assistenz: Ein KI-Job, den ein Neustart des Servers unterbrochen hat, blieb für immer auf „läuft“. Beim Start beendet der Server solche Jobs jetzt mit einer verständlichen Fehlermeldung; wartende Jobs laufen wie bisher weiter. Unterbrochene Jobs starten nicht von selbst neu, weil Smart-Cart Vorschläge sonst doppelt hinzufügen könnte.
- Smart-Cart: Dauert die Recherche länger als 3 Minuten, meldet die Web-App keinen Fehler mehr, sondern sagt, dass der Server weiterarbeitet, wann die Vorschläge erscheinen und dass ein zweiter Start sie verdoppeln kann.
- KI-Assistenz: Eine Anfrage an OpenRouter oder Gemini bricht jetzt nach 120 Sekunden ab. Bisher galt nur das Limit der HTTP-Schicht (je 300 Sekunden für Kopf und Inhalt der Antwort); weil Jobs nacheinander laufen, blockierte ein hängender Anbieter so lange die Jobs aller Konten. Der Job endet mit einer verständlichen Fehlermeldung, der nächste startet sofort.
- Sicherheit: Fehlertexte der KI-Anbieter werden bereinigt, bevor sie im Job gespeichert, über die API ausgegeben oder beim Verbindungstest angezeigt werden (#400). Bisher galt das nur für den Gemini-Schlüssel in einer Fehlerantwort; bei OpenRouter fehlte es, und Fehler der HTTP-Schicht gingen ungeprüft durch: War ein Schlüssel mit Zeilenumbruch eingefügt, stand er vollständig in der Fehlermeldung des Jobs, die auch Konten ohne Admin-Rechte sehen. Jetzt werden der Schlüssel (auch URL-kodiert oder vom Anbieter gekürzt) und Bearer-Angaben durch `[REDACTED]` ersetzt; bei Zeitüberschreitung, Verbindungsfehler oder unlesbarer Antwort nennt die Meldung nur noch den Fehlercode. Weiterleitungen der Anbieter-Adressen werden abgelehnt, weil der Gemini-Schlüssel sonst an den fremden Host mitginge. Schon gespeicherte Fehlertexte bleiben, bis sie aus den letzten 200 Jobs fallen: Wer eine Job-Fehlermeldung mit dem eigenen Schlüssel gesehen hat, sollte ihn beim Anbieter erneuern.
- Sicherheit: `@fastify/jwt` von 10.2.9 auf 10.2.10 angehoben (CVE-2026-157213 / GHSA-c76c-2mq5-6g7m). Bis 10.2.9 gilt jedes Token als gültig, auch ein gefälschtes, wenn der Schlüssel eine Funktion ist und `jwt.verify()` mit Callback aufgerufen wird. Der Server ist davon nicht betroffen: er registriert das Plugin mit einem festen `JWT_SECRET` und nutzt nur `request.jwtVerify()` und `jwt.verify(token)` ohne Callback. Die Anhebung ist Vorsorge.
- Barrierefreiheit: Die Hauptnavigation der Web-App zeigt den geöffneten Bereich jetzt auch Screenreadern an (`aria-current="page"` am aktiven Button, `<nav aria-label="Hauptnavigation">`). Optisch war er nur an einem 10-%-Weißschimmer erkennbar; jetzt zusätzlich weißer Rahmen, weißer Balken unter der Beschriftung (Kontrast etwa 13:1 zur Füllung, 20:1 zum Header) und fette Schrift, ohne dass die Buttons beim Wechsel springen. Auf Impressum, Datenschutz und Mail-Link-Seiten ist kein Bereich als aktuell markiert. Der Sync-Fehler-Punkt am „Mehr“-Button ist jetzt ein benanntes Bild (`role="img"`), damit sein `aria-label` auch vorgelesen wird (#527).
- Sicherheit: `fastify` von 5.12.9 auf 5.12.10 angehoben (CVE-2026-154395 / GHSA-7qrp-hgc9-5878). Bis 5.12.9 gab Fastify die Nutzdaten eines Stream-Response (offener Dateideskriptor, gepufferter Speicher) nicht frei, wenn ein HTTP/2-Client den Stream mit `RST_STREAM` abbrach. Nur Server mit `http2: true` sind betroffen; `buildApp()` setzt kein `http2`, der Server spricht nur HTTP/1.1 (TLS und HTTP/2 enden am Reverse-Proxy davor). Die Anhebung ist Vorsorge, falls das je umgestellt wird. Der Mindestversions-Test in `requestTimeouts.test.ts` verlangt jetzt 5.12.10.
- Sicherheit: `fastify` von 5.12.8 auf 5.12.9 angehoben (CVE-2026-135218 / GHSA-5jx6-q7gq-p2vm, CVE-2026-133326 / GHSA-xf8g-mcp2-r5vm, CVE-2026-147697, CVE-2026-147708). Fastify hielt jeden Chunk eines Request-Bodys bis zum Ende im Speicher (`bodyLimit` zählt Bytes, nicht Chunks), und `requestTimeout`/`connectionTimeout` standen auf 0 (nie): ein Client, der einen Body in 1-Byte-Chunks tröpfelt, konnte den Heap des Servers mit wenigen Verbindungen füllen, ohne Anmeldung. Zusätzlich setzt `buildApp()` jetzt `requestTimeout` und `connectionTimeout` auf je 120 s (`SERVER_TIMEOUTS`; ein 15-MiB-Foto-Upload schafft das noch bei etwa 1 Mbit/s) und prüft alle 5 s statt alle 30 s auf abgelaufene Anfragen. CVE-2026-133326 (Handler läuft nach abgelehntem Auth-Hook weiter, wenn ein späterer asynchroner Hook I/O macht) trifft die Routen nicht: jede Route hat genau eine Auth-Funktion als letzten `preHandler`/`onRequest`-Hook, danach folgt nur der Handler; `handlerTimeout` und `addSchema` kommen nicht vor. Tests: `requestTimeouts.test.ts` (Mindestversion, Werte, ein Request mit nie fertigem Body wird gekappt).
- Sicherheit: Fotos unter `/photos/` kommen jetzt mit `Cache-Control: private, no-cache` statt `public, max-age=0`. Sie liegen hinter der Zugriffsprüfung; ein Shared Cache (CDN, Reverse-Proxy) durfte sie bisher speichern und weiterreichen. Der Browser behält sie weiter und prüft per ETag nach (304, die Zugriffsprüfung läuft dabei jedes Mal). SPA-Shell und Assets bleiben unverändert (#514).
- Sicherheit: `@fastify/busboy` von 3.2.2 auf 3.2.7 angehoben (CVE-2026-135275 / GHSA-5mv5-vr5f-hmvr). Bis 3.2.6 blieb eine Multipart-Anfrage ohne Antwort hängen, wenn ihr letzter Teil übersprungen wurde (fehlende oder ungültige `Content-Disposition`, oder über einem Limit) und etwa einen Stream-Puffer groß war; ohne Anmeldung ließ sich so der Server lahmlegen. `@fastify/multipart` 10.1.9 erlaubt `^3.0.0`, daher nur die Lockdatei aktualisiert. Die Foto-Uploads des Servers laufen als JSON und berühren den Parser nicht; ein Regressionstest (`multipartHang.test.ts`) bricht bei einer hängenden Anfrage nach 5 s ab.
- Sicherheit: `minimatch` im Lockfile von 11.0.4 auf 11.0.10 angehoben (`npm audit` meldete hohe Schwere; das Lockfile war außerdem inkonsistent, `glob` 14.0.7 verlangt `^11.0.5`). Betroffen ist nur ein transitiver Build-Baum (`@fastify/static` → `glob`, Stryker); kein Verhaltensunterschied (#513).
- Sicherheit: Die Zugriffsprüfung für `/photos/` akzeptiert nur noch einen flachen Dateinamen `<name>.<ext>` (kleingeschriebene Bild-Endung, kein Punkt am Anfang) auf dem unveränderten Pfad: keine Unterverzeichnisse, keine Prozent-Kodierung, auch nicht `%2F` oder `%2E`. Alles andere antwortet vor jeder Anmeldeprüfung mit 404. Bisher dekodierte der Hook mit `decodeURIComponent`, `@fastify/static` aber mit `decodeURI`, sodass der geprüfte und der ausgelieferte Name auseinanderlaufen konnten. Die vom Server vergebenen Namen (`<uuid>.<ext>`) sind unverändert (#515).

### Geändert

- **Mindestversion von Node.js richtiggestellt: 24.11 oder neuer aus der 24er-Linie, oder ab 26.** Angegeben war „ab 24.0“, die Build-Werkzeuge verlangen aber seit 3.5.0 mehr und schließen Node 25 aus. Mit Node 24.0 bis 24.10 schlug das Update deshalb schon bisher fehl, allerdings erst, nachdem der neue Quellcode ausgecheckt war. Künftige Updates prüfen die Node-Version vorher, ändern bei einer unpassenden nichts und nennen die nötige Version; `install.sh` aktualisiert jetzt auch ein zu altes Node 24. **Beim Update prüfen:** Node-Versionen unter 24.11 und Node 25 werden nicht unterstützt. Auf einer solchen Installation bricht das Update in der App ab; sie muss einmal von Hand aktualisiert werden, die Schritte stehen in `docs/installation.md` (Abschnitt „Node.js 24 erforderlich“). Das Docker-Image ist nicht betroffen.
- Vorbereitung für die Umstellung der Web-App auf Svelte 5 und den Baukasten `kern` (#468). An der Oberfläche ändert sich noch nichts, der Build ist unverändert. Installation und Update laden dafür eine zusätzliche Datei von github.com (öffentlich, ohne Anmeldung, per Prüfsumme in `package-lock.json` festgelegt). Wer den ausgehenden Netzzugriff des Servers einschränkt, muss neben `github.com` auch `release-assets.githubusercontent.com` erlauben.
- Sicherheit: Der Server schreibt seinen API-Schlüssel beim ersten Start nicht mehr ins Log, sondern nennt nur die Datei (`data/.api_key`, im Container `/data/.api_key`) und wie man sie liest. Der Schlüssel ist ein De-facto-Root-Zugang, und das Log ist auch über `GET /api/logs` abrufbar. Für die Einrichtung wird er nicht gebraucht: Das erste registrierte Konto ist automatisch Admin. **Bestehende Installationen:** Der Schlüssel kann noch in alten Logs stehen; wer sie weitergibt oder zentral sammelt, sollte ihn rotieren (Admin → API-Schlüssel & Update).
- CI: `claude-review` ist jetzt ein gestaffelter Claude-Review. Agenten mit festem
  Modell in `.claude/agents/review-*.md`: Haiku-Triage, Sonnet für CLAUDE.md- und
  Doku-Prüfung, zwei Opus-Bugsucher, ein Opus-Security-Reviewer nach Anthropics
  `/security-review` und ein Opus-Gegenprüfer je Befund; Sonnet orchestriert nur
  und postet. Ersetzt den Lauf des code-review-Plugins.
- CI: `claude-code-action` in `claude.yml` und `claude-code-review.yml` auf v1.0.284 gepinnt (Dependabot hatte den Review-Workflow still auf v1.0.273 zurückgestuft).
- Server: `@fastify/static` auf 11.0.0. Die neue Voreinstellung `dotfiles: 'ignore'` (Dateien und Ordner mit führendem Punkt wie `.env` oder `.git` liefert der Server nicht mehr aus, Antwort 404) ist für die Web-App und für `/photos/` jetzt ausdrücklich gesetzt und per Test abgesichert.
- CI: `claude-code-review.yml` setzt das Orchestrator-Modell als Alias `sonnet` statt als festgepinnte ID `claude-sonnet-5-5`; es folgt damit dem aktuellen Sonnet wie die Agenten unter `.claude/agents/`.

## [3.7.0] – 2026-11-19

### Hinzugefügt
- **Passwort ändern in der App (#480).** Bisher ließ sich das Passwort nur über „Passwort vergessen?“ ersetzen, und das braucht eine bestätigte E-Mail-Adresse; ein Konto ohne Adresse konnte ein bekannt gewordenes Passwort gar nicht wechseln. Einstellungen → Sicherheit hat jetzt „Passwort ändern“ (aktuelles Passwort, bei 2FA zusätzlich der Code, dann das neue zweimal). Danach sind alle anderen Sitzungen beendet, ein offener Reset-Link gilt nicht mehr, und eine bestätigte Adresse bekommt eine Info-Mail.

### Behoben
- **Fehler beim Mailversand schrieben die volle Empfängeradresse ins Protokoll (#481, Datenschutz).** SMTP-Ablehnungen (550, `EENVELOPE`) nennen meist den Empfänger, und das Protokoll ist für Admins über `GET /api/logs` lesbar. Jetzt maskiert der Server jede E-Mail-Adresse in seinen Protokollzeilen (`j***@example.org`) und protokolliert bei Mailfehlern den SMTP-Code statt des vollen Texts; auch die Zeilen zum geplanten Berichtsversand nennen den Empfänger nur noch maskiert.
- **Sicherheitsänderungen am Konto hinterließen keine Spur (#482).** Das Protokoll administrativer Aktionen vermerkte nur das Selbstlöschen eines Kontos. Jetzt stehen dort auch Adresse geändert oder entfernt, Passwort geändert oder zurückgesetzt, 2FA ein- oder ausgeschaltet, neue Wiederherstellungscodes und Passkey hinzugefügt oder entfernt, jeweils unter dem Konto selbst und ohne Adresse, Passkey-Namen oder Geheimnis.
- **Bestätigungsmails für die Konto-Adresse ließen sich beliebig oft an fremde Adressen schicken (#483).** Jede Adressänderung verschickte einen Bestätigungslink an die eingetragene Adresse, ohne Grenze pro Zieladresse; ein Wechsel A→B→A schickte jedes Mal neu. Jetzt gehen an eine Adresse höchstens 3 Bestätigungsmails in 24 Stunden (über alle Konten), und ein Konto kann seine Adresse höchstens 5-mal in 24 Stunden ändern. Außerdem bleibt die eigene Konto-Adresse als Berichtsempfänger nur noch dann ohne Frist im Berichtsplan, wenn sie bestätigt ist; eine unbestätigte wird wie jede andere nicht bestätigte Adresse 48 Stunden nach der letzten Bestätigungsmail aus dem Plan entfernt.
- **Andere Sitzungen blieben nach einer Adressänderung gültig (#480, Sicherheit).** Wer die Konto-Adresse änderte oder entfernte, ließ jede andere Sitzung bis zu 7 Tage (Access-Token) bzw. 30 Tage (Refresh-Token) weiterlaufen, auch die eines Angreifers. Jetzt beendet das Ändern oder Entfernen der Adresse alle anderen Sitzungen; die eigene läuft mit frischen Tokens weiter.
- **Passkeys ließen sich mit einem gestohlenen Sitzungs-Token anlegen und entfernen (#478, Sicherheit).** Ein Passkey meldet ohne Passwort und ohne 2FA-Code an und übersteht ein Zurücksetzen des Passworts; wer ein Access-Token hatte, konnte sich so dauerhaft einen eigenen Zugang einrichten. Hinzufügen und Entfernen verlangen jetzt das Passwort (und bei aktivem 2FA den Code), und die bestätigte Konto-Adresse bekommt bei beidem eine Info-Mail ohne Link. Die Hinweis-Mail bei einer Adressänderung rät jetzt auch, sich überall abzumelden und die Passkey-Liste zu prüfen, und beim Zurücksetzen des Passworts lassen sich alle Passkeys mit entfernen.
- **Passwort-Rückfragen ohne Kontosperre und ohne zweiten Faktor (#479, Sicherheit).** Adresse ändern oder entfernen, Konto löschen, 2FA ausschalten und Wiederherstellungscodes erzeugen fragten das Passwort nur mit einer Grenze pro IP ab; mit einem gestohlenen Token ließ sich das Passwort so über viele Adressen erraten, an der Anmeldesperre vorbei. Alle diese Rückfragen (und die neuen für Passkeys) laufen jetzt über eine gemeinsame Prüfung: falsche Passwörter zählen auf denselben Zähler wie die Anmeldung (10 Versuche, dann 15 Minuten Sperre, Antwort 429), und bei aktivem 2FA ist zusätzlich ein Code aus der Authenticator-App oder ein Wiederherstellungscode nötig. Die Web-App zeigt dafür neben jeder Passwort-Rückfrage ein Code-Feld, sobald 2FA an ist.
- **Die Konto-E-Mail ließ sich ohne Passwort ändern (#475, Sicherheit).** `PATCH /api/auth/me` nahm eine neue Adresse von jeder angemeldeten Sitzung an; wer ein Access-Token hatte (XSS, geteiltes Gerät, geleaktes Token), konnte die Adresse auf eine eigene setzen, sie bestätigen und das Passwort zurücksetzen, also das Konto dauerhaft übernehmen. Jetzt braucht eine **geänderte** Adresse das aktuelle Passwort im Body (`password`): Prüfung, Limit (5 je 15 Minuten) und Antwort (`403 {"error":"Passwort falsch"}`) wie bei `POST /api/auth/email/remove` und `POST /api/me/delete`. Wer dieselbe Adresse noch einmal speichert, braucht kein Passwort, es passiert nichts. Eine neue Adresse bleibt unbestätigt, bis ihr Link geöffnet wird; **alle offenen Links** (Passwort-Zurücksetzen, Bestätigung, samt `reset_sent_at`/`verify_sent_at`) werden mit der Änderung ungültig (`updateUserEmail()` in `db.ts`); eine **bestätigte alte Adresse bekommt eine Info-Mail** ohne Link und mit maskierter neuer Adresse (`emailChangedMail()`, `accountMail.ts`), die der Änderung nicht im Weg steht, wenn der Versand scheitert. Web: Wer eine andere Adresse eintippt, sieht darunter „Aktuelles Passwort“; „Adresse speichern“ bleibt ohne Passwort aus (`emailChangeNeedsPassword()`, `saveAccountEmail(email, password)` in `utils/account.ts`, keine neuen Komponenten, #468). **Verhaltensänderung für API-Clients:** `PATCH /api/auth/me` ohne `password` antwortet bei geänderter Adresse mit 403. Android ist eingefroren und setzt keine Adresse.

## [3.6.0] – 2026-11-18

### Hinzugefügt
- **Konto-E-Mail entfernen (#471, F116.5 b).** Die Konto-Adresse ließ sich ändern, aber nicht entfernen; wer die Einwilligung dahinter widerrufen wollte (Art. 7 Abs. 3 DSGVO), musste den Betreiber anschreiben. Einstellungen → Sync hat jetzt „Konto-E-Mail entfernen…“: eine Bestätigung mit deutlicher Warnung (ohne Adresse kein Zurücksetzen des Passworts) und Passwortabfrage. Der neue Endpunkt `POST /api/auth/email/remove` (JWT plus Passwort, 5 je 15 Minuten) entfernt Adresse, Verifizierungsstatus und alle offenen Verifizierungs- und Rücksetz-Links (`removeUserEmail()` in `db.ts`); ein Berichtsplan, der an diese Adresse ging, wird pausiert und sein Empfänger geleert. Anmelden per Benutzername, 2FA und Passkeys bleiben unverändert; eine neue Adresse lässt sich jederzeit wieder eintragen und ist bis zum Bestätigungslink unbestätigt. Web-Logik in `apps/web/src/utils/account.ts` (`removeAccountEmail()`, `removeEmailWarning()`), keine neuen Komponenten (#468).

### Behoben
- **Unbestätigte Berichtsempfänger blieben gespeichert (#470, F116.5 a).** Nach Ablauf des 48-Stunden-Bestätigungslinks (#449) bekam die Adresse zwar keine Berichte, blieb aber im Berichtsplan, bis der Kontoinhaber sie ersetzte oder das Konto gelöscht wurde. Der stündliche Retention-Job (`v3/server/src/retention.ts`, `purgeUnconfirmedRecipients()`) löscht jetzt jede Empfängeradresse, die 48 Stunden nach der letzten Bestätigungsmail oder Änderung noch unbestätigt ist (Plan pausiert, Bestätigungsfelder geleert, `confirmSeq` erhöht; die Zeitstempel der Mengenbegrenzungen bleiben). Unberührt bleiben bestätigte Empfänger, die eigene Konto-Adresse und Adressen, die sich über den Abmeldelink abgemeldet haben (#457). Ist `schedule.json` oder `users.json` nicht lesbar, ändert der Lauf nichts (`readScheduleStoreStrict()`/`readUsersStrict()` in `db.ts`); die Logs nennen nur Zahlen. Einstellungen → Berichte sagt dem Inhaber, warum das Feld leer ist (`recipient.expiredAt`, `expiredRecipientNotice()` in `apps/web/src/utils/reportRecipient.ts`).

## [3.5.0] – 2026-11-18

### Behoben
- **Nach dem Löschen eines Kontos durch einen Admin blieben dessen Daten für immer liegen (#463, F101.4).** `DELETE /api/admin/users/:username` entfernte den Login und benannte die Sammlung nur zu `data.json.deleted-<Zeitstempel>` um; die Fotodateien und die KI-Aufträge des Kontos blieben, und nichts räumte sie je auf. Jetzt gilt eine feste **Frist von 30 Tagen** (`ADMIN_DELETION_RETENTION_DAYS` in `src/retention.ts`): Der Server hält beim Löschen in `data/pending_deletions.json` fest, wann gelöscht wurde, welche Sammlungsdatei übrig ist und welche Fotos das Konto hochgeladen hatte (die Liste wird gelesen, **bevor** `deleteUser()` die Besitz-Einträge entfernt), und entfernt beides beim Start und danach stündlich, sobald die 30 Tage um sind; dann streicht er den Eintrag. Wiederholbar (eine schon fehlende Datei ist kein Fehler), ein fehlschlagender Eintrag hält die anderen nicht auf und wird beim nächsten Lauf erneut versucht. Ein Foto, das die Sammlung eines anderen Kontos noch verwendet, bleibt, auch wenn der Verweis erst nach dem Löschen entstand. Ein unter demselben Namen neu registriertes Konto erbt nichts (die KI-Aufträge des gelöschten Kontos werden sofort entfernt) und wird nie angefasst: nur die umbenannte Datei und die aufgezeichneten Fotodateien werden entfernt, nie das Verzeichnis oder die `data.json` des neuen Kontos. Alle Pfade werden aufgelöst und müssen unter dem Foto- bzw. Nutzerverzeichnis bleiben; Logs nennen weder Namen noch Pfade. **Für Betreiber:** Die 30 Tage beginnen mit dem Löschen, danach gibt es keine Wiederherstellung. Schon vorhandene `data.json.deleted-<Zeitstempel>`-Dateien aus früheren Löschungen werden beim ersten Start nach dem Zeitstempel im Namen entfernt (30 Tage nach diesem Zeitpunkt). Die Fotos solcher früherer Löschungen lassen sich nicht zuordnen (die Besitz-Einträge waren schon weg); sie räumt die Foto-Aufräumung ein (#465, siehe unten) ab, sobald die umbenannte Sammlung entfernt ist und die Dateien älter als 7 Tage sind. Siehe [docs/datenspeicherung.md](docs/datenspeicherung.md).
- **Gelöschte Einträge blieben für immer samt allen Angaben gespeichert (#464, F101.5).** Das Löschen eines Lacks, Stickers, einer Maniküre oder Kategorie setzt nur `deletedAt`; `mergeData()` behält den Eintrag, damit andere Geräte die Löschung erfahren, und nichts entfernte ihn je, weder auf dem Server noch in der lokalen Kopie der Web-App. Jetzt entfernt `purgeExpiredTombstones()` (`@nagellacke/core`, Konstante `TOMBSTONE_RETENTION_DAYS` = **90**) Markierungen ab dem 90. Tag (Tag 89 bleibt). Bewusst ein eigener Schritt nach dem Merge, nicht Teil von `mergeData()`, damit ein Sync die Löschung weiter transportiert und die gemeinsamen Fixtures in `fixtures/merge/` unverändert gelten. Angewendet: bei jedem Schreiben von `POST /api/sync` und `/api/sync/push`, beim Start und danach stündlich als Durchlauf über alle `data.json` des Servers (Rohdaten, Temp-Datei + Rename, eine nicht lesbare Datei bleibt unangetastet und wird gemeldet), in der Web-App beim Laden der lokalen Kopie (inkl. Zurückschreiben nach `localStorage`), nach jedem Sync, beim Import und in den Sync-Adaptern. Berichte, KI und Exporte ignorieren gelöschte Einträge wie bisher. **Bekannte Grenze:** Ein Gerät, das länger als 90 Tage offline war und einen gelöschten Eintrag noch als vorhanden kennt, lädt ihn beim nächsten Sync wieder hoch, die Löschung kommt dann zurück. **Fotos:** Die Foto-Datei eines gelöschten Eintrags löscht die Web-App schon beim Löschen selbst (nach dem Rückgängig-Fenster); der Server entfernt beim Streichen der Markierung keine Fotos, das bleibt ein eigenes Thema (jetzt #465, siehe nächster Eintrag).
- **Fotodateien, die kein Eintrag mehr verwendet, blieben für immer liegen (#465).** Löscht die Web-App einen Eintrag, löscht sie auch dessen Foto; schlägt dieses `DELETE /api/photos/...` fehl (offline, Fehler), blieb die Datei übrig, und auch das Entfernen alter Löschmarkierungen (#464) räumte sie nicht auf. Jetzt entfernt der bestehende Aufräum-Job (`sweepOrphanPhotos()` in `src/retention.ts`, beim Start und stündlich) Dateien in `data/photos/`, die in keiner Sammlung auf der Platte mehr vorkommen **und** älter als **7 Tage** sind (`ORPHAN_PHOTO_GRACE_DAYS`; ein Upload kommt vor dem Eintrag, der ihn referenziert, und ein Offline-Gerät kann den Sync lange zurückhalten). Als „verwendet“ zählt jeder Verweis in jeder Sammlung, auch von gelöschten Einträgen (Löschmarkierung bis Tag 90) und von der umbenannten Sammlung eines vom Admin gelöschten Kontos (`data.json.deleted-*`, bis Tag 30), außerdem die in `pending_deletions.json` vermerkten Fotos. Lässt sich eine Sammlung nicht lesen oder gibt es gar keine, wird in diesem Lauf nichts beurteilt. Angefasst werden nur normale Dateien im Foto-Verzeichnis mit Upload-Namen (`<id>.jpg|jpeg|png|webp|gif`, dazu veraltete `.tmp`-Reste abgebrochener Uploads), nie Symlinks, Verzeichnisse oder fremde Dateien; der Pfad wird geprüft und bleibt im Foto-Verzeichnis, der Besitz-Eintrag in `photo_owners.json` wird mit entfernt. Fotos ohne vermerkten Uploader (Uploads per `X-Api-Key`) werden wie alle anderen nach den Verweisen beurteilt. Wiederholbar, Logs nennen nur Anzahlen und Fehlercodes. **Für Betreiber:** Beim ersten Start nach dem Update werden alle schon vorhandenen verwaisten Fotos entfernt, die älter als 7 Tage sind; wer sie vorher sichten will, macht ein Backup von `data/photos/`. Siehe [docs/datenspeicherung.md](docs/datenspeicherung.md).
- **Berichtsmails hatten keinen Abmeldelink (#457).** Ein bestätigter Dritter konnte die Berichte nicht selbst beenden; die Bestätigungsseite verwies ihn an den Betreiber. Jetzt trägt **jede** Berichtsmail (geplant und „Jetzt senden“) einen **signierten Abmeldelink** im Fuß und die Header `List-Unsubscribe` und `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058; der One-Click-Header nur bei einer https-App-URL, auf einer http-LAN-Installation bleibt es beim normalen `List-Unsubscribe`). Das Token (`reportUnsubscribe.ts`) ist HMAC-SHA256 unter einem eigenen Schlüssel aus `JWT_SECRET` und trägt Konto und Adresse; es ist **bewusst ohne Ablauf und ohne Laufnummer**: ein Abmeldelink muss so lange funktionieren, wie die Mail existiert (alte Mails werden Monate später aufgeräumt), er kann nur Mails an genau diese Adresse von genau diesem Konto stoppen, und spätere Bestätigungsmails dürfen ihn nicht entwerten. Der öffentliche `POST /api/reports/unsubscribe` nimmt das One-Click-Formular der Mailclients (Token in der Query, in den Logs maskiert; der Formular-Parser gilt nur für diese Route) und den JSON-Aufruf der Seite; ein `GET` leitet auf die Seite `#/bericht-abbestellen?token=…` um. **Wirkung, idempotent:** der Zeitplan wird pausiert, die Bestätigung entfernt (eine noch offene Bestätigungsmail ist tot), und eine fremde Adresse wird als „abbestellt“ gemerkt, sodass der Besitzer sie weder per neuer Bestätigungsmail noch per Zeitplan (409), Sofort-Versand (403) oder alten Link erneut anschreiben kann. Bei der eigenen verifizierten Adresse wird nur pausiert; der Besitzer kann den Zeitplan wieder einschalten. Ein gültiges Token antwortet immer 200, auch beim zweiten Mal. **Der Kontoinhaber** erfährt es in den Einstellungen → Berichte (Hinweis „Der automatische Zeitplan ist pausiert …“, auch bei ausgeschaltetem Zeitplan), nicht per Mail: das Konto hat womöglich keine nutzbare Adresse, und eine Mail aus einem öffentlichen Endpunkt wäre eine weitere Mail, die man begrenzen müsste. Die Seite verlangt einen Knopfdruck statt beim Öffnen zu handeln, damit ein Mail-Scanner, der den Link rendert, nicht abbestellt. Der stündliche Job (jetzt `runReportSchedules()`) schickt einem Dritten keinen Bericht ohne App-URL, weil er dann keinen Abmeldelink mitgeben könnte. Die Bestätigungsmail und die Bestätigungsseite nennen den Abmeldelink statt „wende dich an den Betreiber“. Android ist eingefroren und unverändert.
- **„Jetzt per E-Mail senden“ schickte weiter an jede beliebige Adresse (#456).** `POST /api/reports/send` war nach #449 der gleiche Spam-Weg in kleinerer Dosis (10/Stunde pro IP) und der Empfänger erfuhr nie, woher die Mail kommt. Jetzt geht der Bericht nur noch an eine Adresse, die zugestimmt hat: die **verifizierte Adresse des eigenen Kontos** oder den **gerade bestätigten Berichtsempfänger** (`adHocTargets()`/`decideAdHocTarget()` in `reportRecipient.ts`, derselbe Status wie beim Zeitplan, also gilt eine ersetzte oder noch offene Adresse nicht). Jede andere Adresse bekommt `403` mit `code: "recipient-not-allowed"`, einem Grund (`not-allowed`, `recipient-pending`, `own-unverified`), einer verständlichen deutschen Meldung und der Liste der erlaubten Adressen; es wird nichts gesendet. Gesendet wird an die gespeicherte Schreibweise der Adresse, nicht an die getippte. Das Limit (10/Stunde) bleibt. `GET`/`POST /api/reports/schedule` liefern zusätzlich `sendTargets`. **Web:** statt eines freien Textfelds eine Auswahl der erlaubten Adressen; gibt es keine, steht dort, warum (Konto-Adresse nicht verifiziert, Empfänger nicht bestätigt, keine Adresse) und wie man eine freischaltet, und der Knopf bleibt aus. Android ist eingefroren und unverändert.
- **Der Empfänger des Berichtsplans wurde nicht bestätigt (#449).** Jedes angemeldete Konto konnte seinen Plan auf eine beliebige gültige Adresse richten, und der Server schickte ihr danach regelmäßig Mails: ein Spam-Weg gegen Dritte, die nie zugestimmt hatten und auch nie erfuhren, woher die Mails kommen (Art. 14 DSGVO). Jetzt gilt ein Double-Opt-in: Eine neue oder geänderte Adresse bekommt eine Bestätigungsmail mit einem **signierten, 48 Stunden gültigen Link** (HMAC-SHA256, getrennter Schlüssel aus `JWT_SECRET`; der Token trägt Konto, Adresse und eine Laufnummer, die bei jeder Änderung und jeder neuen Mail steigt, sodass nur der neueste Link zählt und ein Link für eine ersetzte Adresse tot ist), und der Bericht geht erst nach dem Klick hinaus. Die Mail nennt das anfragende Konto, was gesendet würde, was gespeichert wird und dass ohne Bestätigung nichts passiert. Der Link ist eine Hash-Route (`#/bericht-bestaetigen?token=…`), damit er nicht in Server-Logs landet; die Seite bestätigt per `POST /api/reports/schedule/confirm` (öffentlich, der Empfänger hat kein Konto). **Grenzen, serverseitig:** höchstens 5 Änderungen der Empfängeradresse pro Konto und 24 Stunden; höchstens 5 Bestätigungsmails pro Konto und 24 Stunden, mindestens 2 Minuten Abstand; und höchstens 3 Bestätigungsmails pro Zieladresse und 24 Stunden **über alle Konten hinweg** (im Speicher, begrenzt), damit nicht viele Konten dieselbe Adresse fluten; ein abgelehnter Wechsel wird nicht gespeichert (429). **Bestehende Pläne (`migrateScheduleRecipients()`, beim Start, idempotent):** Läuft ein Plan an die eigene, verifizierte Adresse des Kontos, gilt er als bestätigt und läuft weiter (die Bestätigung wird gespeichert). Jeder andere bestehende Empfänger gilt als unbestätigt und **pausiert**, bis der Besitzer ihn unter Einstellungen → Berichte bestätigen lässt; der Server schreibt beim Start bewusst niemanden an, denn das wäre selbst eine ungebetene Mail an die Adresse aus der alten Einstellung. Der stündliche Versand überspringt unbestätigte Pläne und meldet das einmal pro Konto im Log. **Web:** Einstellungen → Berichte zeigt unter „Senden an“ den Zustand (bestätigt, ausstehend mit „Bestätigungsmail erneut senden“, geänderte Adresse, Server ohne Mailversand) in einer Live-Region. Neue Routen: `POST /api/reports/schedule/confirm` (öffentlich) und `POST /api/reports/schedule/confirmation` (erneut senden); `GET`/`POST /api/reports/schedule` liefern zusätzlich `recipient` (`status`: `none`/`pending`/`confirmed`) und `confirmationAvailable`. **Verhaltensänderung:** Wer einen Plan an eine fremde Adresse eingerichtet hatte, muss sie einmal bestätigen lassen. Nicht betroffen ist „Jetzt per E-Mail senden“ (`POST /api/reports/send`), das weiterhin an die eingegebene Adresse geht; Android ist eingefroren. Erreicht nailvault.de und die Instanzen erst mit dem nächsten Rollout.
- **Hochgeladene Fotos behielten ihre EXIF-/XMP-Metadaten (#451).** Fotos wurden Byte für Byte gespeichert und wieder ausgeliefert, samt GPS-Position, Gerätehersteller und -modell, Aufnahmezeit, XMP, IPTC, JPEG-Kommentaren, eingebetteten Vorschaubildern und den Anhängen, die manche Handys hinter das Bild schreiben. Jetzt entfernt der Server beim Upload (`POST /api/photos`) alles außer dem, was zum korrekten Anzeigen nötig ist. Das passiert **auf Container-Ebene, ohne die Bilddaten zu dekodieren oder neu zu kodieren**: kein Qualitätsverlust, kein Rechen- und Speicherbedarf einer Bildbibliothek auf dem 1-GB-Host und keine native Abhängigkeit (sharp/libvips wurde bewusst nicht aufgenommen). JPEG: APPn, Kommentare und Daten nach dem Bildende fallen weg, erhalten bleiben ICC-Profil, Adobe-Marker und der JFIF-Kopf (ohne dessen Vorschaubild). PNG: Text-, Zeit-, eXIf- und unbekannte Zusatzchunks fallen weg, Farb-, Transparenz-, Dichte- und Animationschunks bleiben. WebP: EXIF und XMP fallen weg, VP8X-Flags werden angepasst. **Die Ausrichtung bleibt erhalten:** der Orientation-Wert wird vorher gelesen und als minimaler Ein-Tag-EXIF-Block (ohne Ort, Gerät oder Zeit) zurückgeschrieben, sodass hochkant aufgenommene Fotos nicht kippen. Der Typ wird am Inhalt erkannt, nicht am gemeldeten `mimeType`. Eine Datei mit Bild-Kopfzeile, die kein wohlgeformtes JPEG/PNG/WebP ist, wird mit 400 abgelehnt statt ungeprüft gespeichert; dasselbe gilt für das öffentlich ausgelieferte Branding-Logo. **Migration beim Start (`stripStoredPhotos()`, `photoMigration.ts`, einmalig):** bereits gespeicherte Fotos werden auf dieselbe Weise bereinigt. Sie ist idempotent (eine bereits saubere Datei wird nicht angefasst), absturzsicher (temporäre Datei, dann Umbenennen), betrifft nur Metadaten und nie die Pixel, lässt jede nicht verarbeitbare Datei unverändert und listet sie, und verhindert nie den Start des Servers. Das Ergebnis steht in `data/photo_metadata.json` (gescannt, umgeschrieben, unverändert, fehlgeschlagen); solange die Datei existiert, läuft die Migration nicht erneut; löscht man sie, läuft sie beim nächsten Start noch einmal. **Hinweis für Betreiber:** die Originale werden dabei überschrieben (das ist der Zweck); wer sie behalten will, sichert `data/photos/` vor dem Update. Nur Server; Android ist eingefroren. Erreicht nailvault.de und die Instanzen erst mit dem nächsten Rollout.
- **Foto-Zugriffs-Tokens (`?t=`) standen im Anfrage-Log (#450).** Fastify schreibt zu jeder Anfrage die vollständige URL ins Log, und `/photos/<datei>?t=<token>` trägt das signierte Token in der Query. Wer das Log lesen konnte (journald, Log-Weiterleitung, Support-Auszug), konnte ein noch gültiges Token wiederverwenden; die Dateitokens aus Berichts-Mails leben länger als die Sitzungs-Tokens. Jetzt maskiert der Logger den Wert tokenartiger Query-Parameter (`t`, `token`, `access_token`, `api_key`, `key`, `sig`, `signature`, `password`, `secret`, `jwt` und alles, was `token`, `secret`, `passw`, `session` o. ä. im Namen trägt) mit `[REDACTED]`, an jeder Stelle, an der eine URL ins Log gelangt: im `req`-Serializer („incoming request"), in Freitext-Meldungen (Fastifys „Route … not found") und in Fehlertext, Stack und `cause` geloggter Fehler (`FST_ERR_BAD_URL` wiederholt die URL). Andere Parameter (`lines`, `period`, …) bleiben lesbar. Neu: `v3/server/src/logRedact.ts`; `buildApp()` nimmt für Tests optional einen `logStream` an. **Hinweis für Betreiber:** bereits geschriebene Logzeilen werden nicht nachträglich bereinigt; die Tokens in alten Zeilen laufen ab oder werden mit „Überall abmelden" bzw. einer Schlüsselrotation ungültig. Nur Server. Erreicht nailvault.de und die Instanzen erst mit dem nächsten Rollout.
- **Benutzernamen unterscheiden Groß- und Kleinschreibung nicht mehr (#445).** Bisher ließ sich `ALICE` neben `alice` registrieren: zwei Konten mit getrennten Tokens, also Doppelgänger für Admin-Listen und Berichtsmails, und auf Dateisystemen ohne Unterscheidung von Groß- und Kleinschreibung (macOS, Windows, manche Mounts) zeigten `users/alice/` und `users/ALICE/` auf dasselbe Verzeichnis, sodass beide Konten eine `data.json` teilten. Jetzt werden Namen in kanonischer Form verglichen und gespeichert: Unicode NFKC, dann Kleinbuchstaben (volle Breite wie `ＡＬＩＣＥ` fällt damit auf `alice`). Registrierung und Admin-Anlegen antworten bei einer Variante eines vorhandenen Namens mit `409`, der Login funktioniert mit jeder Schreibweise (der Fehlversuch-Zähler gehört weiter zum einen Konto), das Datenverzeichnis leitet sich vom kanonischen Namen ab, und `createUser()` lehnt Duplikate selbst als letzte Absicherung ab. Die Längengrenze von 64 Zeichen gilt für die kanonische Form, die auch ins JWT wandert. Es gibt weiterhin keine Zeichen-Allowlist, damit bestehende Konten erreichbar bleiben. Bereits ausgestellte Tokens mit alter Schreibweise bleiben gültig. **Migration beim Start (`migrateUsernamesToCanonical()`, idempotent, läuft vor allen anderen):** Konten mit Großbuchstaben werden auf ihre kleingeschriebene Form umbenannt, samt `users/<name>/`, Schlüsseln in `schedule.json`, Besitzern in `photo_owners.json` und KI-Aufträgen; `users.json` wird zuletzt geschrieben, ein Abbruch mittendrin wird beim nächsten Start fortgesetzt. **Kollisionen werden nie stillschweigend zusammengeführt:** Gibt es schon zwei Konten, die sich nur durch Schreibweise unterscheiden, oder würde ein altes Datenverzeichnis in ein vorhandenes kanonisches mit eigener `data.json` fallen, startet der Server nicht, nennt alle betroffenen Namen und ändert nichts; der Betreiber benennt oder löscht dann von Hand (`users.json`, `users/`) und startet neu. **Verhaltensänderung:** Angezeigte Benutzernamen sind danach klein geschrieben. Nur Server; Android ist eingefroren. Erreicht nailvault.de und die Instanzen erst mit dem nächsten Rollout.
- **Unbekannte Pfade unter `/photos/` lieferten die Web-App (200) statt 404 (#435).** Für Admin und `X-Api-Key` kam bei einem Foto-Pfad, den es nicht gibt, die `index.html` der SPA mit `200 OK`, Byte für Byte dieselbe wie bei `GET /`; der Fallback für Client-Routen fing den Pfad ab, wie schon bei `/api/*` (#67). Ein Datenleck war das nicht (die Seite ist die öffentliche SPA-Hülle, Dateiinhalte wurden nicht ausgeliefert), aber ein fehlendes Foto sah für Clients und Werkzeuge wie ein gültiges Ergebnis aus. Jetzt antworten `/photos`, `/photos/` und jeder unbekannte Pfad darunter mit `404 {"error":"Not found"}`; geprüft wird auf dem normalisierten Pfad (ohne Query, Prozent-Kodierung aufgelöst, doppelte Schrägstriche am Anfang zusammengezogen), sodass `//photos/x` oder `/%70hotos/x` nicht an der Prüfung vorbeikommen. Unverändert: ohne Anmeldung `401`, fremde Konten `403`, vorhandene Fotos `200` für `X-Api-Key`, Admin-Bearer und signiertes `?t=`-Token, Traversal-Varianten liefern keine Dateiinhalte, echte SPA-Routen bekommen weiter die Hülle. Nur Server, Web; Android ist eingefroren. Erreicht Server erst mit dem nächsten Rollout.
- **`glob` und `minimatch` im Server auf gepatchte Versionen angehoben (#432).** `npm audit --omit=dev` meldete zwei moderate Advisories, beide nur über `@fastify/static` im Produktionsbaum: `glob` bis 14.0.1 (GHSA-3g3m-2fjr-6pw4, Abbruch per `AbortSignal` hebelt die Begrenzung aus und lässt nach dem Timeout weiter im Dateisystem laufen) und `minimatch` vor 11.0.1 (GHSA-g3hv-75wg-m249, Denial of Service durch aufgeblähte Glob-Teile). `@fastify/static` 10.1.8 ist die neueste Version und verlangt noch `glob` ^13, also gibt es kein Update, das das behebt; der Vorschlag von `npm audit fix --force` (Downgrade auf 6.12.0) ist keiner. `v3/package.json` setzt deshalb `overrides` für `glob` (^14.0.2, aufgelöst 14.0.3) und `minimatch` (^11.0.2, aufgelöst 11.0.4); die einzige Nutzung, `glob('**/**', { cwd, follow, nodir, dot, ignore })` in `@fastify/static`, ist API-gleich, und beide Pakete laufen unter Node 24. Erreichbar war die Lücke ohnehin kaum: der Server registriert `@fastify/static` ohne `wildcard: false`, also ruft das Plugin `glob` zur Laufzeit gar nicht auf. Gegengeprüft gegen den gebauten Server (SPA, `/photos/*` mit Schlüssel, Token und Bearer, Traversal-Versuche): Antworten vorher und nachher identisch. `npm audit` meldet danach 0 Schwachstellen. `npm ls` zeigt für `glob` wegen einer npm-Eigenheit mit `overrides` in Workspaces (auch in einem minimalen Testprojekt reproduziert) `invalid` an; `npm ci` und der Build sind davon nicht betroffen. Erreicht Server erst mit dem nächsten Rollout.
- **Abhängigkeiten mit bekannten Sicherheitslücken aktualisiert (#409).** `npm audit` meldete im Server sechs Advisories: `fastify` (Umgehung der Header-Validierung über die Schreibweise von `propertyNames`), `nodemailer` (der Adress-Parser macht aus Kommentar- oder Anzeigetext zusätzliche Empfänger) sowie die transitiven `fast-uri` und `ip-address`. Jetzt `fastify` 5.12.7, `nodemailer` 10.2.1, `fast-uri` 3.1.9/4.2.3 und `ip-address` 10.7.5 (dazu `@vitest/mocker` 4.1.12, nur Entwicklung); `npm audit` meldet nichts mehr. Außerdem lehnt die Adressprüfung für Konto- und Berichts-Adressen jetzt Leerzeichen und `, ; < > ( ) [ ] " : \` ab: bisher ließ sich bei der Registrierung eine Adresse wie `a@x.org,b@y.org` eintragen, und die Bestätigungs- und Reset-Mails gingen dann auch an die zweite. Neu: Dependabot prüft das npm-Workspace `v3/` wöchentlich (Minor/Patch gruppiert). Wirkt auf nailvault.de erst mit dem nächsten Image.
- **Ausgehende KI-/Suchanfragen des Servers gehärtet (#401).** Die SearXNG-Adresse (Admin → KI-Assistenz) wurde ohne jede Einschränkung vom Server abgerufen; wer Admin-Rechte hatte oder erlangte, konnte so interne Ziele ansprechen lassen (Docker-Netz, Cloud-Metadaten `169.254.169.254`, LAN, CGNAT-Bereich). Jetzt ist nur noch `https://` erlaubt, Zugangsdaten in der URL werden abgelehnt, und der Host wird beim Verbindungsaufbau aufgelöst und geprüft: Loopback, private (RFC 1918), Link-Local-, CGNAT-, Unique-Local-, Multicast-, unspezifizierte und reservierte Adressen (IPv4 und IPv6, auch IPv4-in-IPv6) werden abgelehnt. Weil die geprüfte Adresse auch die verbundene ist, hilft DNS-Rebinding nicht; Weiterleitungen werden von Hand verfolgt (höchstens 3) und jede Station neu geprüft. Dazu Timeout (12 s) und ein Größenlimit von 2 MiB für die Antwort. Die Adresse wird schon beim Speichern geprüft (400 mit Begründung), maßgeblich bleibt die Prüfung beim Abruf. **Verhaltensänderung:** Eine SearXNG-Instanz im LAN, im Docker-Netz oder per `http://` wird nicht mehr abgerufen; sie muss öffentlich per `https://` erreichbar sein. Außerdem sendet der Gemini-Aufruf den API-Schlüssel jetzt im Header `x-goog-api-key` statt als `?key=` in der URL (URLs landen leichter in Fehlermeldungen, Proxy- und Client-Logs), und ein Fehlertext des Anbieters wird vor dem Speichern im Job um den Schlüssel bereinigt. Neu: `v3/server/src/outbound.ts`.
- **Hinter einem Reverse-Proxy teilten sich alle Nutzer ein Rate-Limit.** Fastify lief ohne `trustProxy`, also war `request.ip` im Container-Betrieb (nailvault.de hinter einem Reverse-Proxy) für jede Anfrage die Adresse des Proxys: ein Bucket pro Route für alle (zum Beispiel 10 Logins je 15 Minuten für die ganze Instanz, 60 Token-Erneuerungen je Stunde), und im Anfrage-Log stand nie eine Client-Adresse. Neue Umgebungsvariable `TRUST_PROXY`: kommagetrennte Liste von IP-Adressen und CIDR-Bereichen der Proxys, deren `X-Forwarded-For` geglaubt wird. Ohne Wert bleibt alles wie bisher (richtig für `install.sh`, das direkt auf `0.0.0.0` lauscht). `true`, Hop-Zahlen und `/0`-Bereiche lehnt der Server beim Start ab, damit sich die Adresse nicht per Header fälschen lässt und ein Tippfehler die Limits nicht stillschweigend aushebelt. Wirkt erst, wenn der Betreiber die Variable setzt. (#397)
- **CI**: `claude.yml` startet nur noch bei `@claude`-Erwähnungen von `OWNER`, `MEMBER` oder `COLLABORATOR` (Job-`if:` auf `author_association`). Bisher prüfte der Workflow nur die Erwähnung, sodass jede Fremd-Erwähnung auf dem öffentlichen Repo einen Runner startete; die Schreibrechte-Prüfung der Action bleibt als zweite Schicht.
- **Android erklärt jetzt, wenn der Server Foto-Uploads oder KI abgeschaltet hat.** Beim ZIP-Import landeten vom Server abgelehnte Fotos im allgemeinen Hinweis „Sync konfiguriert?"; jetzt heißt es, dass der Server keine Foto-Uploads annimmt, und nach der ersten Ablehnung werden die übrigen Fotos gar nicht erst versucht. Das Ergebnis von KI-Auto-Fill wurde bisher verworfen, sodass ein am Server abgeschalteter oder erfolgloser Auftrag aussah wie einer, der noch läuft; Sammlung und Wunschliste zeigen es jetzt als kurze Meldung an, im Fehlerfall mit dem Grund vom Server. (#324, Schritt S22)
- **Nach einem Neuladen verschwand der Admin-Tab.** Die Rollenabfrage lief beim Start, bevor die Web-App das Refresh-Cookie gegen ein Access-Token getauscht hatte (#299). Die Sitzung überlebte den Reload, der Admin-Tab nicht. Die Rolle wird jetzt nach der Wiederherstellung der Sitzung erneut abgefragt.
- **Android: Berichte und KI-Funktionen erneuerten ein abgelaufenes Token nicht.** `ReportsClient` und `AiClient` schickten das beim Erstellen gelesene Token fest mit, und nach Ablauf des Access-Tokens scheiterte jeder Aufruf mit 401, bis zufällig ein Sync das Token erneuerte. Beide laufen jetzt über `ServerSession`: Bei einem 401 wird einmal erneuert und einmal wiederholt, wie beim Sync. (#349)
- **Kaum sichtbarer Tastatur-Fokus in der Web-App.** Außer der Navigation und den Textfeldern zeigte kein Bedienelement einen erkennbaren Fokusrahmen; der Browser-Standard hatte vor dem dunklen Hintergrund einen Kontrast von etwa 1,05:1. Alle Buttons, Links und fokussierbaren Elemente bekommen jetzt den 2-px-Rahmen der Navigation (Kontrast etwa 11:1). (#346)
- **Barrierefreiheit:** Das Smart-Cart-Eingabefeld und das Feld „Neue Kategorie" in der Web-App haben jetzt einen zugänglichen Namen (#357), das Smart-Cart-Feld unter Android ein bleibendes Label (#358). Die beiden Datumsfelder unter Android (Tagebuch, Berichte) waren als deaktiviert markiert, und TalkBack bietet deaktivierte Elemente nicht zur Bedienung an. Sie bleiben jetzt aktiv und schreibgeschützt und haben einen beschrifteten Knopf, der die Datumsauswahl öffnet. (#359)
- Android: Das Tagebuch filterte Wunschlisten-Lacke über einen Textvergleich mit dem Enum-Namen statt über die Enum-Konstante selbst. (#350)
- **Android löschte Fotos auf dem Sync-Ziel nie.** Alle fünf Adapter implementieren `deletePhoto()`, aufgerufen wurde es nirgends — weder beim Löschen eines Lacks, Stickers oder einer Maniküre noch beim Ersetzen eines Fotos. Die App merkt sich solche Dateinamen jetzt und löscht sie nach dem nächsten erfolgreichen Sync auf Server, Nextcloud, Google Drive, OneDrive oder Dropbox — erst nachdem die Löschung selbst synchronisiert ist, und nur, wenn kein lebender Datensatz das Foto nach dem Abgleich wieder verwendet. Ein fehlgeschlagener Löschversuch bricht den Sync nicht ab und wird bis zu dreimal wiederholt. (#348)
- **Beim Löschen eines Lacks, Stickers oder einer Maniküre blieb das Foto auf dem Server liegen.** Der Sync-Adapter schickte bei jedem Aufruf `Content-Type: application/json`, auch beim `DELETE /api/photos/…` ohne Body, und Fastify lehnt einen leeren JSON-Body mit 400 ab. Die Web-App verschluckte den Fehler, weil sie das Löschen als „best effort" behandelt, und der Adapter prüfte die Antwort gar nicht erst. Der Header fehlt jetzt bei Anfragen ohne Body, ein abgelehntes Löschen wirft einen Fehler, und die Web-App protokolliert ihn in der Konsole. (#344)
- **„Abmelden" meldete nicht wirklich ab.** Der Knopf in Einstellungen → Sync räumte nur den Zustand der Seite auf: Der Admin-Tab samt zuvor geladener Werte blieb sichtbar, bis man die Seite neu lud, und das httpOnly-Refresh-Cookie aus #299 blieb für seine vollen 30 Tage gültig im Browser, denn ein Skript kann es nicht löschen. Der neue Endpunkt `POST /api/auth/logout` löscht das Cookie für dieses Gerät, die Web-App ruft ihn beim Abmelden auf, fragt die Rolle neu ab und verwirft den zwischengespeicherten Foto-Token. Andere Geräte bleiben angemeldet; dafür gibt es weiterhin `logout-all`. (#345)
- **Der Server setzte keinerlei Sicherheits-Header.** Die Web-App, die eine install.sh-Installation selbst ausliefert, ließ sich von jeder fremden Seite in einen `<iframe>` einbetten (Clickjacking). Jede Antwort trägt jetzt `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'; base-uri 'self'; object-src 'none'`, `X-Content-Type-Options: nosniff` und `Referrer-Policy: no-referrer`. HSTS setzt der Server bewusst nicht, das ist Sache des TLS-Proxys davor. (#355)
- **Jeder angemeldete Account konnte die Fotos jedes anderen abrufen.** `GET /photos/:filename` prüfte nur, *ob* ein gültiges Bearer-JWT oder ein gültiger Foto-Token vorlag, nicht, wem das Foto gehört — und einen Sitzungs-Token (`GET /api/photos/token`) kann sich jeder Account selbst ausstellen. Wer einen fremden Dateinamen kannte, bekam das Bild. Zugleich reichte die Besitzprüfung aus #343 nicht: sie fragte nur, ob ein eigener Datensatz den Dateinamen referenziert, und einen solchen Datensatz kann jeder Account per Sync anlegen. Der Server merkt sich jetzt beim Upload, wer ein Foto hochgeladen hat (`data/photo_owners.json`, beim ersten Start aus den vorhandenen Datensätzen befüllt), und genau das entscheidet über Lesen, Löschen und die signierten Bild-Links in Berichts-Mails. Referenzen zählen nur noch bei Fotos ohne bekannten Uploader (per `X-Api-Key` hochgeladen). Admins und der `X-Api-Key` erreichen weiterhin jedes Foto. Nebeneffekt: ein hochgeladenes, noch nirgends verwendetes Foto kann sein Uploader jetzt selbst löschen. (#352)
- **Der Berichtsplan war eine einzige Einstellung für den ganzen Server.** Jeder angemeldete Account konnte über `GET /api/reports/schedule` die Berichts-E-Mail-Adresse eines anderen lesen und sie mit `POST` überschreiben, und Einstellungen → Sync zeigte die Adresse des Vorgängers vorausgefüllt an. `schedule.json` hält jetzt einen Plan pro Account, beide Routen sehen nur den eigenen, und der stündliche Versand arbeitet jeden Plan für sich ab. Ein vorhandener Plan wird beim Start dem Account zugeordnet, der ihn zuletzt gespeichert hat. (#353)
- **`DELETE /api/photos/:filename` hatte gar keine Besitzprüfung.** Jeder authentifizierte Account — admin oder nicht — konnte das Foto eines beliebigen anderen Nutzers löschen, sofern er den (zufällig generierten, aber nicht anderweitig geschützten) Dateinamen kannte; verifiziert mit zwei unabhängigen Accounts, bei denen `bob` `alice`s Foto per `DELETE` entfernen konnte. Es gibt keine eigene Besitz-Tabelle für Fotos — der Endpunkt prüft jetzt stattdessen (`userOwnsPhoto()` in `db.ts`), ob der angeforderte Dateiname in einem der eigenen Datensätze des aufrufenden Nutzers (Lack, Sticker, Maniküre — inklusive weich gelöschter, da der Undo-Snackbar-Flow des Web-Apps `deletedAt` setzt und synct, *bevor* er den Foto-Löschaufruf macht) tatsächlich referenziert wird, und verlangt sonst `403`. Admins dürfen weiterhin jedes Foto löschen; der `X-Api-Key`-Pfad bleibt unverändert (bereits ein root-artiges Credential, wie beim Upload). (#343)
- **Das Selbst-Update legte den kompletten Server lahm, solange es lief.** `runUpdate()` trieb seine Schritte mit `spawnSync` an, was den Node-Event-Loop für die gesamte Dauer blockiert — der Server konnte in dieser Zeit *keine* Anfrage beantworten, auch nicht das `GET /api/update/status`, das in #335 genau dafür eingeführt wurde, dass die Oberfläche zusehen kann. Auf der Test-Instanz gemessen: 30,5 s zwischen `startedAt` und `finishedAt`, und kein einziger Poll in diesem Fenster bekam eine Antwort. Die Statusdatei war bei jedem Schritt korrekt geschrieben — nur lesen konnte sie niemand. Die Schrittanzeige (`Update läuft — Schritt 4/8: Paket core bauen`) war damit nicht falsch, sondern unerreichbar: in der Praxis stand die ganze Zeit der Platzhalter „Update gestartet…", gefolgt vom Endzustand. Die Schritte laufen jetzt über das asynchrone `child_process.spawn`, `runUpdate()` ist `async`; der Event-Loop dreht weiter und die Polls landen zwischen den Schritten. Der zweite, größere Effekt war ohnehin nicht die Anzeige: der gesamte Server war für die Dauer des Updates weg, auf der Test-Box 30 s, auf einer langsameren Maschine mit kaltem `node_modules` eher Minuten statt der wenigen Sekunden, die der Neustart allein kostet. Zusätzlich protokolliert jeder Schritt seinen Start ins Journal, damit ein Betreiber ohne Admin-Oberfläche mitlesen kann — die Statusdatei ist admin-geschützt. Ein Schritt, der sein Timeout überschreitet, wird jetzt hart beendet und meldet das als Grund, statt als exit-code-loser Fehlschlag ohne `stderr` zu erscheinen. (#338)
- **Das Container-Deployment meldete sich als „aktuell", obwohl es drei Releases zurücklag.** `GET /api/update/check` leitete Owner/Repo aus `git remote get-url origin` ab und kehrte bei einem Fehlschlag früh mit `updateAvailable: false` zurück. Im Image (`v3/Dockerfile`) scheitert dieser Aufruf zwangsläufig: `node:20-alpine` enthält kein `git`, und `APP_ROOT` ist dort kein Checkout, sondern `/`. Beide Oberflächen rendern `updateAvailable: false` als „Version 3.3.0 — aktuell", also ununterscheidbar von „du bist auf dem neuesten Stand" — so blieb `nailvault.de` monatelang unbemerkt veraltet. Welches Repository geprüft wird, ist statische Information und braucht kein git: `detectDeployment()` ermittelt es jetzt aus `NAGELLACKE_REPO`, sonst aus `git remote`, sonst aus einer Konstanten. Eine Container-Instanz sieht neue Versionen damit korrekt. (#340)

### Hinzugefügt
- **Server-Image aus GitHub Actions (GHCR).** Neuer Workflow `server-image.yml` baut `v3/Dockerfile` bei jedem Push auf `main` (Pfade `v3/**`) und auf Knopfdruck, prüft das Image (Node 24, läuft als `nagellacke`, `/api/version`, `/api/instance-config` und `/` antworten 200) und veröffentlicht es als `ghcr.io/mozra-the-great/nagellacke-server` mit den Tags `sha-<7 Zeichen>` (wird nie überschrieben) und `main`. Nur `linux/amd64`, passend zum Host der öffentlichen Instanz. Damit baut nailvault.de nicht mehr selbst — der Build auf dem 1-GB-Host dauerte über 20 Minuten und hat ihn einmal eingefroren; der Host zieht künftig das fertige Image. Für ein Rollback-Image baut der Workflow per `ref`-Eingabe auch einen älteren Commit von `main`. Dependabot schlägt `@types/node` ab Major 25 nicht mehr vor, solange die Laufzeit Node 24 ist. (#420, #397)
- **Farbraster auch im Einkaufswagen (Web).** Der Einkaufswagen (Wunschliste) hat denselben Umschalter „Karten / Farbraster“ und dieselben Kacheln wie die Sammlung, gruppiert nach Farbfamilie; ein Klick öffnet weiter den Detaildialog. Die Wahl ist dieselbe wie in der Sammlung und wird pro Gerät gemerkt. (#375)
- **Farbraster in der Lackliste (Web).** Neben „Karten“ gibt es die Ansicht „Farbraster“: große runde Farbmuster auf ruhigen Kacheln, die Marke klein und grau, der Name fett und zentriert, darunter die Sterne. Die Lacke stehen unter Überschriften nach Farbfamilie (Rottöne, Rosatöne, Orangetöne, Gelbtöne, Grüntöne, Blautöne, Lilatöne, Brauntöne, Weiß & Nude, Grau & Schwarz, Metallic & Glitzer), innerhalb einer Gruppe von hell nach dunkel. Die Familie wird aus der gespeicherten Farbe und dem Finish abgeleitet (Regeln in `colorFamily.ts`); Metallic, Chrome, Glitter und Holographic landen unabhängig von der Farbe in „Metallic & Glitzer“. Suche und Filter gelten wie in der Kartenansicht, ein Klick öffnet den bekannten Detaildialog. Der Umschalter ist ein Button-Paar mit `aria-pressed`, die Wahl wird pro Gerät gemerkt, Standard bleibt „Karten“. Die Sortierauswahl entfällt im Raster, weil es eine feste Reihenfolge hat. Android bleibt unverändert. (#328)
- **Serverweite Schalter für Foto-Uploads und KI-Funktionen** unter Admin → Server-Einstellungen, dazu der Schalter „Öffentliche Instanz". Beide Funktionsschalter werden serverseitig durchgesetzt, nicht nur in der Oberfläche ausgeblendet: Ist der Foto-Schalter aus, lehnt `POST /api/photos` neue Uploads mit 403 ab, auch per API-Schlüssel; vorhandene Fotos bleiben sichtbar und löschbar. Ist der KI-Schalter aus, lehnen die KI-Endpunkte neue Aufträge mit 403 ab, und die Warteschlange hält bereits eingereihte an, statt Anbieter-Kontingent zu verbrauchen. Der neue öffentliche Endpunkt `GET /api/instance-config` meldet die Schalter an die Web-App. Die Web-App liest den Endpunkt beim Start und nach jeder Anmeldung. Sie blendet Auto-Fill, Smart-Cart und die KI-Einstellungen aus, wenn der Server KI abgeschaltet hat, und zeigt im Foto-Feld einen Hinweis statt des Upload-Knopfs, wenn Uploads gesperrt sind. Auf einer öffentlichen Instanz entfällt der Knopf „Jetzt syncen". Ein älterer Server ohne diesen Endpunkt ändert an der Oberfläche nichts. Rechtstexte und die Einleitungsseite des öffentlichen Modus folgen in späteren Schritten. (#324, Schritte S1–S5, S7, S10)
- **Branding unter Admin → Branding:** Wählbar sind die Vorlagen „Nail Lacquer" (wie bisher) und „NailVault" mit einem Platzhalter-Schriftzug oder ein eigenes Branding mit Name, Untertitel, Akzentfarbe, Logo (PNG, JPEG oder WebP) und Einleitungstext, samt Vorschau. Name und Logo erscheinen im Kopf der Web-App, der Titel im Browser-Tab und im Bericht; die Akzentfarbe setzt nur die Primärfarbe. Gespeichert wird in `data/branding.json`, getrennt von den Server-Einstellungen, weil sie öffentlich ausgeliefert wird. Ein Logo prüft der Server an seinen eigenen Dateisignaturen; SVG wird abgelehnt, weil es auf dieser Origin Skript ausführen könnte. (#324, Schritte S6, S8, S9)
- **Impressum und Datenschutzerklärung pro Instanz** unter Admin → Rechtstexte, als reiner Text: Leerzeilen trennen Absätze, Web- und E-Mail-Adressen werden verlinkt. Die Seiten sind unter `#/impressum` und `#/datenschutz` direkt verlinkbar und ohne Anmeldung erreichbar. Ein gepflegter Text bekommt einen Link in der Fußzeile; ohne Rechtstexte sieht die App aus wie bisher. Die Texte liegen in `data/legal.json` und werden nie als HTML gerendert. (#324, Schritte S11, S12)
- **Sicherheitsprüfung bei der Registrierung** (Admin → Server-Einstellungen, standardmäßig aus): Vor dem Anlegen eines Kontos rechnet das Gerät eine kleine Rechenaufgabe, die der Server ausgibt und signiert. Im Browser dauert das weniger als eine Sekunde und läuft in einem Web Worker, damit die Seite bedienbar bleibt. Für massenhaft angelegte Konten wird es dagegen teuer. Es gibt keinen Captcha-Anbieter, keine Anfrage an Dritte und keine personenbezogenen Daten; jede gelöste Aufgabe gilt genau einmal und eine Minute lang. Die Android-App löst die Aufgabe ebenfalls, damit sie mit eingeschaltetem Schalter weiter registrieren kann. Unter dem Registrierformular der Web-App stehen jetzt Links zu Impressum und Datenschutz, sofern gepflegt. Das allererste Konto eines Servers ist ausgenommen. (#324, Schritte S13, S14)
- **Einleitungsseite auf öffentlichen Instanzen.** Wer die Web-App einer öffentlichen Instanz ohne Anmeldung öffnet, sieht zuerst den Einleitungstext aus Admin → Branding (ohne gepflegten Text eine allgemeine Beschreibung der App) und wählt zwischen zwei Wegen. Der erste ist Anmelden oder Konto erstellen, im selben Formular wie unter Einstellungen → Sync. Der zweite ist, ohne Konto nur im Browser weiterzuarbeiten; die Seite sagt vorher, was das kostet. Ein Hinweisstreifen hält diese Wahl umkehrbar. Legt jemand danach ein Konto an oder meldet sich an, während im Browser schon Einträge liegen, fragt die App vor dem ersten Sync, ob die lokale Sammlung ins Konto übernommen oder verworfen werden soll. Bis zur Antwort synchronisiert nichts, auch nicht nach einem Neuladen. Auf einer privaten Installation ändert sich nichts. (#324, Schritte S15, S16)
- **Passwort vergessen?** Im Anmeldeformular lässt sich ein Link zum Zurücksetzen per Mail anfordern, mit Benutzername oder E-Mail-Adresse. Der Link gilt eine Stunde und nur einmal. Das neue Passwort beendet alle bisherigen Sitzungen und Foto-Links des Kontos und hebt eine Anmeldesperre nach Fehlversuchen auf. Die Antwort ist immer dieselbe, ob es das Konto gibt oder nicht. Angeboten wird das nur, wenn der Server Mails versenden kann und eine App-URL kennt; der Server speichert nur einen Hash des Tokens. (#324, Schritte S17, S18)
- **Konto-E-Mail und Bestätigung.** Bei der Registrierung lässt sich optional eine E-Mail-Adresse angeben, und unter Einstellungen → Sync lässt sie sich jetzt überhaupt setzen und ändern; bisher gab es dafür nur den Endpunkt, keine Oberfläche. Eine neue Adresse bekommt einen Bestätigungslink (24 Stunden gültig, „Bestätigungsmail erneut senden" einmal pro Stunde). Nur eine bestätigte Adresse kann ein Passwort zurücksetzen; sonst funktionieren Konten ohne Bestätigung vollständig. (#324, Schritt S19)
- **Eigene Daten herunterladen und Konto selbst löschen** unter Einstellungen → Sync. „Meine Kontodaten herunterladen" liefert alles, was der Server über das Konto speichert, als JSON: Kontodaten, Sammlung und Berichtsplan, ohne Passwort-Hash oder andere Geheimnisse (`GET /api/me/export`). „Konto löschen…" verlangt das Passwort und das Eintippen des Benutzernamens und löscht dann endgültig: Sammlung, Berichtsplan, KI-Aufträge und die Fotos, die dieses Konto hochgeladen hat und die kein anderes Konto verwendet (`POST /api/me/delete`). Optional wird auch die Kopie im Browser geleert. Der letzte Admin kann sich nicht löschen, solange es andere Konten gibt; die Admin-Löschung bleibt wie bisher wiederherstellbar. (#324, Schritte S20, S21)
- **Passkeys als dritter Anmeldeweg** neben Passwort und 2FA, freiwillig. Unter Einstellungen → Sicherheit lassen sich Passkeys mit Namen anlegen, auflisten und einzeln entfernen; im Anmeldeformular steht dann „Mit Passkey anmelden", ohne Benutzernamen. Ein Passkey verlangt Fingerabdruck, Gesicht oder Geräte-PIN und ersetzt damit auch den 2FA-Code. Das Passwort bleibt immer gültig, auch ohne Passkeys. Die Domain, an die Passkeys gebunden sind, ergibt sich aus der App-URL und lässt sich unter Admin → Server-Einstellungen auf eine übergeordnete Domain erweitern; das Panel warnt, dass ein Domainwechsel alle bestehenden Passkeys unbrauchbar macht, und entfernt veraltete auf Knopfdruck. Passkeys brauchen HTTPS (oder localhost): Eine Installation unter reinem `http://` (etwa per LAN-IP) blendet den Bereich aus und nennt den Grund. Die Android-App bleibt vorerst bei Passwort und 2FA. Neue Server-Abhängigkeit: `@simplewebauthn/server`. (#228)
- **„Von allen Geräten abmelden"** in Einstellungen → Sync. Beendet alle Sitzungen des Kontos und macht alle bisher erzeugten Foto-Links ungültig; der Endpunkt `POST /api/auth/logout-all` war bisher nur per API erreichbar. (#347)
- **Server-Log im Admin-Bereich.** Lädt auf Knopfdruck die letzten 100, 200 oder 500 Zeilen des Journals über `GET /api/logs`. (#356)

### Geändert
- **Projektseite im Stil von Flower-Designs neu gestaltet (#443, ersetzt #444).** `docs/index.html` und `docs/privacy-policy.html` nutzen Creme- und Waldgrüntöne, Figtree, runde Bedienelemente und flache Pflanzenmotive ohne Schatten; das Skizzenbuch-Aussehen (`sketch.css`, `sketch.js`, Caveat) entfällt. Figtree (400/500/600/800) liegt als woff2 im Repo, es gibt keine Anfrage an Google Fonts oder andere Dritte. Dunkles Theme folgt `prefers-color-scheme`, Deutsch/Englisch auch auf der Datenschutzseite. Ein Tipp auf einen Lack im Regal klappt Notiz und Trage-Zähler auf. Von der alten Seite bleibt nur das Einblenden beim Scrollen (aus bei `prefers-reduced-motion`); Umdreh-Karten und Hero-Stillleben sind entfallen. Der Text der Datenschutzerklärung ist unverändert (nur ins Englische übertragen). Nur Web/Docs, Android bleibt eingefroren.
- **Laufzeit: Node.js 24 (LTS) statt Node 20 (#420).** Node 20 ist seit April 2026 ohne Support und blockierte Updates von `@fastify/static`, `tsup` und `@types/node`. Betroffen sind `v3/Dockerfile` (`node:24-alpine`), die CI, `install.sh` (samt `v3/server/install.sh`), `engines` (`>=24.0.0`) und die Doku; dazu `@fastify/static` 10.1.8, `tsup` 9 und `@types/node` 24, und die Dependabot-Sperren dafür sind aufgehoben. **Für Self-Hoster:** `install.sh` hebt Node auf 24 an (NodeSource 24.x) oder bricht mit einer klaren Meldung ab, wenn eine andere Installation im PATH vorgeht. Das Update in der App läuft auf einem Server mit Node 20/22 nicht mehr durch: `v3/.npmrc` setzt `engine-strict`, der Schritt „Abhängigkeiten installieren“ bricht mit `EBADENGINE` ab, der laufende Server bleibt unverändert. Dann einmal per Hand `sudo git -C /opt/nagellacke fetch origin main && sudo git -C /opt/nagellacke reset --hard origin/main && sudo bash /opt/nagellacke/install.sh` ausführen, siehe `docs/installation.md`. Wirkt auf nailvault.de erst mit dem nächsten Image.
- **CI**: `claude.yml` und `claude-code-review.yml` auf den gehärteten Stand der Vorlage `repo-template-public` gebracht. Beide haben `permissions: {}` auf Workflow-Ebene (die Job-Rechte bleiben minimal wie bisher), prüfen als ersten Schritt, ob `CLAUDE_CODE_OAUTH_TOKEN` gesetzt ist, und werden ohne Secret grün übersprungen statt rot (der Job `claude-review` heißt unverändert so und wird bei Dependabot-PRs weiter übersprungen). `claude.yml` begrenzt die Werkzeuge der Action auf eine Allowlist (`--allowedTools Skill,Bash,Read,Edit,Write,Grep,Glob`); `claude-action` ist auf v1.0.248, `checkout` auf v7.0.1, `upload-artifact` auf v7.0.2 (jeweils Commit-SHA mit Versionskommentar), und `${{ steps.*.outputs.* }}` steht nicht mehr direkt in `run:`, sondern wird über `env` übergeben. Neu: `.github/dependabot.yml` hält die gepinnten Actions wöchentlich aktuell (7 Tage Cooldown; npm bleibt bei den Security-Updates, Android ist eingefroren).
- **Projektseite nennt die Web-App als Plattform (F24).** `docs/index.html` führt "Android" nicht mehr als Plattform auf, sondern "Web-App im Browser"; ein Hinweis erklärt, dass die Android-App eingestellt (eingefroren) ist, mit Link auf den Code (Tag `android-final`). Die Zusagen "alles offline nutzbar" und "deine Daten bleiben bei dir" sind durch das ersetzt, was die Web-App belegbar tut (Sammlung lokal im Browser, Sync optional, keine Werbung, keine Drittanbieter) – die Web-App hat keinen Service Worker. In den Einstellungen verweist der Hinweis zu Google Drive/OneDrive/Dropbox nicht mehr auf die Android-App, deren OAuth-Anmeldung ebenfalls nie fertig wurde.
- **Repo aufgeräumt (#380).** Der Audit-Plan `ToFixPlan.md` und die Play-Store-Studie `RoadToDeploy.md` liegen jetzt unter `docs/archive/`; `v3/README.md`, `ARCHITECTURE.md`, `SECURITY.md` und die Anleitungen unter `docs/` wurden an den tatsächlichen Stand angepasst (Admin-JWT, tokengeschützte Fotos, Update-Pipeline, Android eingefroren, Pfade in der Oberfläche).
- **Die native Android-App ist eingefroren (EOL), nicht gelöscht.** Weiterentwickelt wird nur noch die Web-App plus Server; es gab keine aktiven Android-Nutzer, daher kein Hinweis in der App. `android/` bleibt unverändert im Repo, der letzte gepflegte Stand ist als Tag `android-final` markiert. Stillgelegt wurden: der CI-Job `build-android` (läuft nur noch bei Repo-Variable `ANDROID_ENABLED=true`; als Required Check bleibt er eingetragen, ein übersprungener Job zählt als bestanden), der Release-Workflow `android-release.yml` (nur noch manuell, Tag-Trigger auskommentiert) und alle offenen Android-Issues (`status/wontfix`, die Analysen bleiben erhalten). Signing-Secrets, Keystore, Workflows, Server-Endpunkte und Sync-Code sind unverändert. Neu: [docs/android-wieder-aufnehmen.md](docs/android-wieder-aufnehmen.md) mit Secrets, Keystore-Ort, den von Android genutzten Server-Routen und der Schritt-für-Schritt-Anleitung zum Wiedereinschalten. (#372)
- **Die App-URL lässt sich jetzt im Admin-Panel setzen und wirkt sofort.** Bisher las der Server `APP_URL` nur beim Start und zeigte den Panel-Wert bloß an. Jetzt gilt der Panel-Wert, sonst `APP_URL`, bei jedem Mailversand ohne Neustart. Er wird geprüft: nur http(s), ohne Query und Fragment. (#324, Schritt S17)
- **Breite Bildschirme:** Die Web-App wächst ab 1600 px und 2200 px Fensterbreite in Stufen mit (bis 1900 px statt fest 1100 px), die Raster für Lacke, Sticker, Tagebuch und Einkaufswagen bekommen dadurch mehr Spalten. Einstellungen und Admin bleiben als Formulare bei ihrer bisherigen Breite. (#323) Die Landing-Page (`docs/`) wächst ebenso mit und vergrößert auf sehr breiten Bildschirmen die Schrift. (#322)
- **Die Update-Prüfung sagt jetzt, ob dieses Deployment sich überhaupt selbst aktualisieren kann.** Neu in der Antwort von `GET /api/update/check`: `selfUpdate: 'supported' | 'unsupported'` samt Begründung. Fehlt `git` oder ist `APP_ROOT` kein Checkout, blenden Admin-Bereich und Einstellungen → Sync den Knopf „Update installieren" aus und zeigen stattdessen an, worüber dieses Deployment aktualisiert wird — ein Knopf, der nur in Schritt 1 scheitern kann, ist schlechter als gar keiner. `POST /api/update/apply` antwortet in dem Fall mit **409**, statt einen Lauf zu starten, dessen erstes `git fetch` garantiert mit `ENOENT` stirbt; das ist der Rückhalt für Aufrufer mit API-Schlüssel, die die Oberfläche nicht benutzen. Die Erkennung wird pro Prozess einmal geprüft — weder die Verfügbarkeit von git noch der Checkout-Status können sich zur Laufzeit ändern. Ältere Server senden das Feld nicht; die Oberflächen behandeln es als optional und verhalten sich dann wie bisher. (#340)
- **`docs/installation.md` dokumentiert den Update-Weg für das Container-Deployment** (`git -C src fetch` + `reset --hard` + `docker compose up -d --build`) und die Variable `NAGELLACKE_REPO` für Forks. (#340)

## [3.4.2] – 2026-09-11

### Behoben
- **Das Selbst-Update lief auf keiner systemd-Installation durch — und meldete trotzdem Erfolg.** Drei voneinander unabhängige Fehler, von denen jeder einzelne genügte, und die alle in einer Entwickler-Shell unsichtbar blieben, weil dort jeder Schritt sauber durchläuft. Erstens brach `git pull origin main` sofort ab: `install.sh` und ein automatisierter Deploy führen beide `npm install` im Checkout aus, das schreibt `package-lock.json` um, und ein Pull verweigert danach dauerhaft die Arbeit („Your local changes would be overwritten by merge"). Ein Deployment-Verzeichnis ist keine Arbeitskopie, der Abgleich läuft jetzt über `git fetch` + `git reset --hard FETCH_HEAD` — nur nachverfolgte Dateien, das Datenverzeichnis ist ohnehin gitignoriert. Zweitens setzt die systemd-Unit `NODE_ENV=production`, npm liest das als `--omit=dev` und *entfernt* dabei `tsup`/`vite`/`typescript` — exakt die Binaries, die die folgenden vier Build-Schritte aufrufen. Auf dem Server stand dazu ein einziges `sh: 1: tsup: not found` im Journal, zurück blieben neue Quellen, keine Toolchain und das alte `dist/` im Betrieb. Die Kindprozesse laufen jetzt ohne `NODE_ENV`, und `npm install` bekommt zusätzlich `--include=dev`. Drittens antwortet `POST /api/update/apply` mit `{ ok: true }`, *bevor* der erste Schritt läuft — jeder Fehlschlag sah in der Oberfläche aus wie ein gestartetes Update. Jeder Schritt wird jetzt in `data/update_state.json` protokolliert und über den neuen, admin-geschützten Endpunkt **`GET /api/update/status`** ausgeliefert; beide Oberflächen pollen ihn und zeigen am Ende die neue Version oder den gescheiterten Schritt samt `stderr`. Einschränkung: die Schritte laufen weiterhin über `spawnSync` und blockieren damit den Event-Loop, sodass der Endpunkt *während* eines Updates nicht antwortet — die Anzeige des gerade laufenden Schritts erscheint deshalb praktisch nie, das Ergebnis dagegen zuverlässig (#338). Weil die Statusdatei im `DATA_DIR` liegt, überlebt sie den absichtlichen Neustart am Ende eines erfolgreichen Updates. Ein `running`-Zustand, der älter als 20 Minuten ist, wird als fehlgeschlagen gemeldet statt endlos weiterzudrehen — ein vom OOM-Killer beendeter Build schreibt nie einen Endzustand. (#335)
- **Einstellungen → Sync prüfte das Ergebnis des Update-Aufrufs überhaupt nicht.** Ein abgelehnter API-Schlüssel oder ein ausgeschöpftes Rate-Limit wurde dort als „Update gestartet" angezeigt, weil `res.ok` nie abgefragt wurde. (#335)
- **Ein Update, das scheiterte, während der Admin-Tab geschlossen war, hinterließ keine Spur.** Die Oberfläche übernahm beim Laden nur einen *laufenden* Lauf; der Poll, der Fehler behandelt, startet in dem Fall nie. Der letzte fehlgeschlagene Versuch wird jetzt beim Öffnen der Admin-Seite angezeigt und bleibt stehen, bis der nächste Versuch ihn überschreibt. (#335)

### Geändert
- **Der Web-Build wird beim Update über ein Staging-Verzeichnis ausgetauscht** statt `public/` zuerst zu löschen und dann hineinzukopieren — ein Kopiervorgang, der auf halber Strecke abbrach (volle Platte), ließ die Web-App vorher mit 404 zurück. Fehlt der Build ganz, bricht das Update jetzt mit einer Meldung ab, statt den Server kommentarlos auf einem gescheiterten `build:web` neu zu starten. (#335)

## [3.4.1] – 2026-09-11

### Behoben
- **Sicherheit: `nodemailer` auf 9.1.1 angehoben** (vorher 9.0.5), was vier offene High-Advisories schließt: `resolveContent()` umging über die Legacy-Signatur `disableFileAccess`/`disableUrlAccess`, zwei Wege, die Empfänger-Domain-Prüfung auszuhebeln (IDN/Punycode sowie RFC-5322-Kommentare), und quadratische Laufzeit im `addressparser`. Reine Lockfile-Änderung — `^9.0.3` in `server/package.json` deckte die Version bereits ab.
- **Foto-Upload scheiterte dauerhaft mit einem nackten `401`, sobald ein veralteter API-Schlüssel im Browser lag.** `authHeaders()` bevorzugte `X-Api-Key` bedingungslos, und serverseitig betrachtet `requireApiKeyOrJwt` einen mitgeschickten Schlüssel als die einzige Anmeldung, die es prüft — ein toter Schlüssel konnte damit eine völlig gültige Server-Session überstimmen, ohne Fallback, ohne Refresh und ohne verwertbare Fehlermeldung. Ein 401 auf einen schlüssel-authentifizierten Foto-Request wird jetzt auf dem JWT wiederholt; der abgelehnte Schlüssel wird für den Rest der Sitzung nicht mehr gesendet, statt bei jedem Request eine Runde zu verbrennen. Bleibt nur der Schlüssel übrig, nennt die neue `ApiKeyInvalidError` den tatsächlichen Auslöser („API-Schlüssel ist ungültig — in den Einstellungen entfernen oder erneuern"), weil „Sitzung abgelaufen" hier aktiv in die Irre führt: ein Schlüssel läuft nicht ab und neu anmelden hilft nicht. Ursache für den veralteten Schlüssel war meist die Rotation im Admin-Panel — `rotateApiKey()` entfernt den Schlüssel jetzt aus dem `localStorage` des rotierenden Browsers, statt genau den liegen zu lassen, den der Aufruf gerade entwertet hat. Bewusst entfernt und nicht durch den frischen ersetzt: Rotation existiert, um eine geleakte Kopie zu verbrennen, und der Admin-Bereich ist ohnehin nur mit Admin-Session erreichbar. Ein abgelehnter Schlüssel wird außerdem in den Einstellungen als solcher ausgewiesen, und der zwischengespeicherte Foto-Token wird mitverworfen — er ist serverseitig mit dem Schlüssel signiert und hätte die Fotoanzeige sonst bis zu eine Stunde weiter auf 401 laufen lassen, obwohl der Upload schon wieder funktioniert. (#330)
- **Fotos zielten im Cross-Origin-Betrieb („Eigener Server", Container-Deployment) auf den Web-Origin statt auf den Server.** `photos.ts`/`photoToken.ts` waren die letzten Module mit nackten relativen Pfaden; Upload, Token-Abruf, Refresh und die `<img>`-Quellen laufen jetzt wie `admin.ts` und `SettingsPage.tsx` über die konfigurierte `serverUrl`. Der API-Schlüssel im Browser hat mit `utils/apiKey.ts` außerdem genau einen Besitzer, statt an vier Stellen direkt aus dem `localStorage` gelesen zu werden. (#330)
- **Sicherheit: Das Rate-Limit auf `GET /api/photos/token` war wirkungslos.** Die Route stand rund 20 Zeilen *über* `register(rateLimitPlugin, …)` — mitten in den CORS-Kommentar gespleißt, der dadurch im Satz abbrach —, und `@fastify/rate-limit` liest die `config.rateLimit` einer Route in einem `onRoute`-Hook, der nur für danach registrierte Routen feuert. Die Deklaration stand also da und tat nichts: 70 Requests, kein einziger 429. Die Route liegt jetzt bei den übrigen `/api/photos*`-Endpunkten unterhalb der Plugins, beide Kommentare sind wieder ganz, und ein Regressionstest fährt den Limiter über sein Maximum — bisher deckte kein einziger Test einen Limiter ab, weshalb eine tote Konfiguration unbemerkt bleiben konnte. CORS war entgegen erstem Verdacht nie betroffen (globale Hooks, und Fastify baut die Route-Kette erst bei `ready()`), was das Übersehen erklärt. (#332)

## [3.4.0] – 2026-09-07

### Hinzugefügt
- **Self-Registration in der Web-App**: Das Login/Sync-Formular zeigt jetzt ein Registrieren-Feld, sobald der Server das erlaubt. Ob Registrierung offen ist, entscheidet ein zentraler `registrationOpen()`-Helfer auf dem Server (ein in `data/server_settings.json` gespeicherter Wert aus dem Admin-Panel gewinnt, `ALLOW_REGISTRATION` bleibt Fallback) und wird über den bewusst öffentlichen Endpunkt `GET /api/auth/registration-status` (`{ allowed, firstUser }`) abgefragt, bevor überhaupt jemand eingeloggt ist. Antwortet der Server nicht oder mit `allowed: false`, bleibt die Box wie bisher reiner Login — ältere Server verhalten sich also unverändert. (#295)
- **`v3/Dockerfile` + `.dockerignore`**: Multi-Stage-Docker-Build (Builder baut core/sync/web/server via `npm ci` + den bestehenden `build:*`-Scripts, Runtime-Stage kopiert nur `node_modules`, `packages/*` und `server/` in ein schlankes `node:20-alpine`-Image, non-root User, `EXPOSE 3000`, `VOLUME /data`). Der bisherige `install.sh`-Weg (systemd, `/opt/nagellacke`) bleibt für self-hosted LAN-Installs unverändert der primäre Weg — das Dockerfile ist für Cloud-/Container-Hosts gedacht, die eigene Instanz eigenständig betreiben (kein Zugriff auf `v3/server/data/` einer nativen Installation). (#321)
- **Fotos verlangen einen signierten, ablaufenden Zugriffs-Token** statt öffentlich unter `/photos/*` erreichbar zu sein. Der Handler sitzt jetzt hinter `requirePhotoAccess`, das `X-Api-Key`, ein Bearer-Access-JWT oder einen signierten `?t=`-Query-Token akzeptiert (HMAC über einen aus `JWT_SECRET` abgeleiteten Schlüssel) — Letzteres, weil `<img>`-Tags und Mail-Clients keine Header mitschicken können. Es gibt einen Session-Token für alle Fotos (`GET /api/photos/token`, Standard-TTL 1 h) und einen dateigebundenen Token für Report-E-Mails (Standard-TTL 30 Tage); beide werden über `token_version` entwertet, sodass `POST /api/auth/logout-all` auch ausgegebene Foto-Links unbrauchbar macht. (#285)
- **DE/EN-Umschalter auf der GH-Pages-Landingpage.** (#250)
- CI baut ab sofort das Android-Modul auf jedem Pull Request (`build-android`-Job: `testDebugUnitTest` dann `assembleDebug`, JVM-Unit-Tests ohne Emulator, HTML-Testreport als Artifact bei Fehlschlag) — vorher deckte die Pipeline nur Web/Server ab, ein kaputter Android-Build fiel erst beim Release auf. (#302)
- **`fixtures/merge/*.json`** ist jetzt der von Web/Server und Android gemeinsam gelesene Testvertrag für `mergeData()`/`Merge.kt`: beide Testsuiten laufen gegen dieselben Rohdaten, damit die beiden Merge-Implementierungen nicht mehr unbemerkt auseinanderdriften können, während auf beiden Seiten weiterhin alle Tests grün sind.

### Geändert
- **Web: Der Sync-Refresh-Token liegt jetzt in einem httpOnly-Cookie** (`nl_refresh`, `Path=/api/auth`) statt im JSON-Body. Die Web-App hält den Access-Token nur noch im Modulspeicher und persistiert kein Token mehr in `localStorage`; ein Reload holt sich über das Cookie beim Start einen frischen Access-Token, ohne dass das wie ein Logout aussieht. Tokens, die eine ältere Version noch in `localStorage` abgelegt hatte, werden einmalig übernommen und danach entfernt. Ein cookie-authentifizierter Refresh liefert bewusst nur `{ token }` zurück, nie einen neuen Refresh-Token — Android ist unbetroffen, da es weiterhin `refreshToken` im Body sendet und beide Tokens zurückbekommt. (#307)
- **Android: Der Foto-Zugriffs-Token wird jetzt geräteweit zwischen Adaptern geteilt** (`PhotoTokenCache`, prozessweit, schlüssel nach Server-URL) statt in einem Instanzfeld gehalten zu werden — der Adapter, der den Token mintet (SyncManager), war nie derselbe, der ihn zum Anzeigen braucht, wodurch vorher jedes Thumbnail mit 401 fehlschlug. Wird geleert, sobald sich die angemeldete Identität ändert. (#305)
- **Android: OAuth-Client-IDs (Google Drive/OneDrive/Dropbox) kommen jetzt aus `BuildConfig`**, gespeist über Umgebungsvariablen bzw. `local.properties`, statt als Platzhalter im Quellcode zu stehen — der eigentliche OAuth-Connect-Flow bleibt weiterhin unimplementiert (Buttons deaktiviert). (#291)
- **Android: Sync-Netzwerkaufrufe laufen nicht mehr auf dem Main-Thread.** (#290)
- Landingpage-Hero überarbeitet, totes Lack-Studio-CSS entfernt; Studio-Illustration durch Farbmuster ersetzt. (#303, #296)

### Behoben
- **Sicherheit:** `GET /api/auth/registration-status` behandelte ein absichtlich leeres Server-URL-Feld wie ein fehlendes und zeigte die Registrierungsoption fälschlich an bzw. verbarg sie fälschlich, je nach Zustand. (#325)
- **Sicherheit (Android):** `resolveWithin` lehnt jetzt absolute Foto-Dateinamen aus dem Sync ab, statt sie unverändert in die lokale Pfadbildung einfließen zu lassen.
- **Sicherheit:** `ai_jobs.json` erhält verschärfte Dateiberechtigungen; ein Timing-Seitenkanal beim Login wurde geschlossen. (#292)
- **Sicherheit:** 2FA-Deaktivierung wird jetzt abgelehnt, wenn 2FA für den Account nie aktiviert war. (#288)
- **Sicherheit:** Benutzernamen sind jetzt längenbegrenzt, um Accounts vor einem durch überlange Header ausgelösten HTTP-431 zu schützen. (#287)
- **Sicherheit:** Datei-Rechte, E-Mail-Versand, Login-Lockout und `npm audit`-Funde aus einem gezielten QA-Durchlauf gehärtet. (#262)
- `POST /api/ai/settings` prüft die String-Felder jetzt zur Laufzeit statt sie ungeprüft anzunehmen. (#306)
- Doppelt gezählter Untertitel im Header sowie ein Mobile-Overflow in der Admin-Benutzerliste behoben. (#304)
- Admin-API-Key-Rotation und Benutzer-Löschung schlugen immer mit 400 fehl. (#260)
- „Speichern"-Button im Sticker-Formular bleibt deaktiviert, solange der Name leer ist. (#261)
- Standard-Finish eines Stickers folgt jetzt derselben Voreinstellung wie überall sonst. (#293)
- Ein literaler JSON-`null`-Body wird jetzt mit 4xx statt mit einem 500 beantwortet. (#289)
- Die Suche nach einer Zahl ließ die Sammlungsansicht abstürzen. (#286)
- Barrierefreiheit: Color-from-Photo-Werkzeug war per Tastatur nicht bedienbar und hatte keinen Fokus-Trap. (#266)
- Barrierefreiheit: verschachtelte interaktive Steuerelemente brachen die Screenreader-Navigation in Listenzeilen. (#265)
- Barrierefreiheit: Lösch-Rückgängig-Snackbar pausiert jetzt ihr automatisches Ausblenden bei Hover/Fokus (WCAG 2.2.1). (#264)
- Ein beschädigtes lokales Sammlungsobjekt wurde vorher still geleert statt einen Fehler zu melden. (#263)
- Foto-Upload zeigt jetzt eine klare „Sitzung abgelaufen"-Meldung statt eines nackten 401. (#267)
- Sechs kleinere UI/UX-Politur-Fixes in der Web-App. (#294)

## [3.3.0] – 2026-08-15

Finale 3.3.0, promotet von rc.2. Gegenüber rc.2 keine funktionalen Änderungen — nur die Relizenzierung unter GNU GPL v3.0 und eine unter Versionskontrolle gestellte Feature-/QA-Checkliste (`docs/FEATURES.md`).

## [3.3.0-rc.2] – 2026-08-14

Zweiter Release-Kandidat für 3.3.0. Enthält alles aus rc.1 plus das Admin-Panel, TOTP-2FA, mehrere Finish-Werte pro Lack auf allen Plattformen sowie die Aufarbeitung eines vollständigen Audit-Durchlaufs über Server, Web und Android.

### Hinzugefügt
- **Mehrere Finish-Werte pro Lack** (Web, Server, Android): `Polish.finish` ist jetzt eine Liste statt eines Einzelwerts — ein Lack kann z. B. „Top Coat" **und** „Glitter" gleichzeitig tragen. Die Finish-Auswahl ist auf allen Plattformen eine Mehrfachauswahl (Chip-Gruppe); Filter, Suche, Statistiken und Berichte zählen jeden Finish, den ein Lack trägt. Bestehende Daten werden beim ersten Start automatisch umgestellt — die Web-App zeigt dazu einen einmaligen Hinweis mit Rückgängig-Funktion, die Android-App legt vor der Room-Migration (v2 → v3) eine Sicherungskopie der Datenbank an. (#192, #197, #214)
- **Opt-in Zwei-Faktor-Authentifizierung (TOTP)** für Sync-Konten: Einrichtung unter Einstellungen → Sicherheit mit QR-Code und Recovery-Codes, zweistufiger Login, Sperre nach zu vielen Fehlversuchen. Vollständig freiwillig — bestehende Konten ohne 2FA verhalten sich unverändert. Die Android-App unterstützt den 2FA-Login noch nicht (#227). (#174)
- **Echtes Admin-Panel, alle Server-Einstellungen aus der Web-App erreichbar**: neue Rolle `admin`/`user` je Benutzerkonto, gated per JWT statt des rohen `X-Api-Key`. Der erste registrierte Account wird automatisch Admin (bei einem Neustart eines bestehenden Servers ebenso — `migrateFirstUserToAdmin()`); alternativ tauscht `POST /api/admin/bootstrap` den `X-Api-Key` einmalig gegen ein Admin-Konto ein. Neue Seite „Admin" (nur für Admins sichtbar) mit Benutzerverwaltung (anlegen/Rolle ändern/löschen), Server-Einstellungen (Registrierung, SMTP inkl. Testmail, KI-Anbieter inkl. Verbindungstest), API-Schlüssel-Rotation, Update-Installation und Audit-Log. Neuer Store `data/server_settings.json`: ein im Panel gesetzter Wert (SMTP, Registrierung) überschreibt die entsprechende Umgebungsvariable, die weiterhin als Fallback dient. (#173)
- **Web: Fehlergrenze (Error Boundary)** um jeden Tab und um die gesamte App. Ein einzelner beschädigter Datensatz zeigt jetzt eine Fallback-Ansicht mit „Neu laden" und „Lokale Daten zurücksetzen" (Letzteres hinter einer Rückfrage), statt die komplette Oberfläche verschwinden zu lassen. Die Navigation bleibt bedienbar, sodass Einstellungen und Export erreichbar bleiben. (#218)
- **Android: automatische Token-Erneuerung.** Läuft das Access-Token ab (Standard 7 Tage), erneuert die App es bei einem 401 selbstständig über `POST /api/auth/refresh` und wiederholt die Anfrage einmal. Vorher schlug der Sync ab diesem Zeitpunkt dauerhaft und wortlos fehl, bis man sich manuell neu anmeldete. (#220)
- **Android: `http://`-Server-URLs funktionieren wieder.** Ohne Netzwerk-Sicherheitskonfiguration blockierte Android jede Klartext-Verbindung, obwohl die App eine Warnung dafür anzeigte — das self-hosted LAN-Deployment war damit gar nicht nutzbar. Das Speichern einer `http://`-URL verlangt jetzt eine ausdrückliche Bestätigung. (#221)
- **Anleitungen unter `docs/`**: Installation, Erste Schritte, Sync, Datenspeicherung und Entwicklung sind eigene Seiten; die README ist von 233 auf 48 Zeilen geschrumpft und verweist nur noch. (#213)

### Geändert
- **`POST /api/ai/settings` erfordert jetzt eine Admin-Rolle** statt eines beliebigen eingeloggten Kontos — vorher konnte jedes registrierte Haushaltsmitglied den KI-Anbieter/die API-Schlüssel für alle ändern; bewusste Verschärfung im Zuge von #173, nicht nur eine Nebenwirkung.
- `GET /api/update/check`, `GET /api/logs` und `POST /api/admin/api-key/rotate` akzeptieren jetzt zusätzlich zum `X-Api-Key` ein Admin-JWT (additiv, `X-Api-Key` funktioniert unverändert weiter). `POST /api/update/apply` akzeptiert ein Admin-JWT nur zusammen mit einer frischen Passwort-Bestätigung im Request-Body — das schützt gezielt vor einem gestohlenen Bearer-Token ohne Kenntnis des Passworts (z. B. per XSS exfiltriert), nicht vor jemandem, der das Passwort kennt (der könnte sich einfach neu einloggen); dieser Endpunkt bleibt als dokumentierte RCE-Fläche (`git pull` + `npm install`) bewusst strenger.
- **Android: Beschriftungen der Navigationsleiste gekürzt** — „Wunschliste" → „Wünsche", „Tagebuch" → „Buch". Bei sechs Einträgen bleiben je rund 64dp, in denen die vollen Wörter mitten im Wort umbrachen. Die vollständigen Namen bleiben als Bedienhilfen-Beschriftung und in der Titelzeile jedes Bildschirms erhalten. (#240)
- **Android: Fotos sind vom Android-Backup ausgenommen**, die Sammlungsdatenbank bewusst nicht. Auto-Backup begrenzt eine App auf 25 MB; ein Fotoarchiv sprengt das und lässt das gesamte Backup fehlschlagen. Die Datenbank bleibt enthalten, weil sie ohne eingerichteten Sync beim Gerätewechsel sonst ersatzlos verloren wäre. (#223)
- **Android: Touch-Ziele auf 48dp vergrößert** — der „Foto entfernen"-Knopf und die Sterne-Bewertung waren nur so groß wie ihr Symbol. (#224)

Restart-pflichtige Einstellungen (`PORT`, `ALLOWED_ORIGIN`, `SERVICE_NAME`, `JWT_SECRET`, `DATA_DIR`, `NODE_ENV`, `APP_URL`) sind im Admin-Panel weiterhin nur informativ sichtbar, nicht live editierbar — siehe Begründung in der Server-Einstellungen-Sektion und in der PR-Beschreibung von #173.

### Behoben
- **Sicherheit: ein Token vor der 2FA-Prüfung öffnete Admin-Routen.** `requireAdmin` und zwei verwandte Guards prüften die Token-Version, aber nicht den Token-**Typ**. Ein `mfa`-Challenge-Token wird ausgestellt, *bevor* der zweite Faktor geprüft ist — damit galt ein halb abgeschlossener 2FA-Login als vollwertige Admin-Berechtigung, über `requireApiKeyOrAdminReconfirm` bis hin zu `POST /api/update/apply` (`git pull` + `npm install` auf dem Host). Gefunden beim Zusammenführen von #216 mit der 2FA-Arbeit. (#173/#174)
- **Sicherheit: `POST /api/admin/bootstrap` umging 2FA.** Für ein Konto mit aktiviertem TOTP wurden echte Tokens ausgestellt, wo `/api/auth/login` nur einen Challenge liefert. Jetzt liefert auch dieser Pfad den Challenge; die Rollen-Beförderung bleibt, der zweite Faktor schützt die Sitzung. Zusätzlich prüft der Pfad bei einem existierenden Benutzernamen jetzt das Passwort. (#173/#174)
- **Sicherheit: SMTP-Testversand konnte das gespeicherte Passwort preisgeben.** Der Host-Override war frei änderbar, während `pass` still auf den gespeicherten Wert zurückfiel — ein Admin-Token allein genügte, um den Server zu einer Anmeldung mit dem echten Passwort bei einem fremden Host zu bewegen. Host-/Benutzer-Override verlangt jetzt ein explizit mitgeschicktes Passwort. Ebenso wird ein TLS-Downgrade (`secure: false`) bei unverändertem Host ignoriert, solange kein Passwort mitgeschickt wird — sonst ginge das gespeicherte Passwort im Klartext über die Leitung. (Review-Funde zu #216)
- **Sicherheit: leerer `.api_key` wurde als gültiger Schlüssel akzeptiert.** `crypto.timingSafeEqual` hält zwei leere Puffer für gleich, wodurch eine zero-byte-Datei einen leeren `X-Api-Key`-Header akzeptiert hätte. Der Server startet in diesem Fall nicht mehr. (Review-Fund zu #216)
- **Datenverlust beim Sync verhindert:** `mergeData()` normalisiert `finish` jetzt zentral. Ein alter Client oder ein Cloud-Backup von vor der Umstellung konnte einen Einzelwert statt einer Liste liefern; per last-write-wins gewann dieser Eintrag, wurde gespeichert — und ließ danach jede Ansicht abstürzen, die über die Liste iteriert. Betraf Web-Sync, `POST /api/sync`, `POST /api/sync/push` und alle vier Cloud-Adapter. (#192)
- **Server: `POST /api/sync` und `/api/sync/push` prüfen die Nutzlast.** Vorher gab es nur eine Typannahme ohne Laufzeitprüfung: ein Feld als Zeichenkette statt als Liste wurde zeichenweise durchlaufen und als Datenmüll dauerhaft in die Sammlung geschrieben. Ungültige Nutzlasten werden jetzt mit 400 abgelehnt, bevor irgendetwas zusammengeführt wird. (#217)
- **Android: Tagebuch-Verknüpfungen überstehen Umbenennungen.** `PolishRef` trägt jetzt eine `id`, und die Auflösung greift zuerst darauf zurück (Name + Marke nur noch als Rückfall für Altdaten). Vorher verschwand ein Lack aus einem Eintrag, sobald er auf einem anderen Gerät umbenannt oder beim Import neu nummeriert wurde. (#219)
- **Android: Foto-Dateinamen aus dem Sync werden geprüft.** Namen aus fremden Daten flossen ungeprüft in die lokale Pfadbildung; ein Name mit `..` hätte aus dem Foto-Verzeichnis herausführen können. Noch nicht ausnutzbar, aber die Absicherung musste vor der Verdrahtung des Löschpfads stehen. (#222)
- **Android: verwaiste Fotos werden aufgeräumt.** Nach dem Löschen blieb die Bilddatei für immer liegen — `PhotoRepository.delete()` hatte keinen Aufrufer. Der Cleanup läuft nach erfolgreichem Sync und schont bewusst Tombstones (deren Fotos noch gebraucht werden) sowie Dateien der letzten 24 Stunden (ein gerade importiertes Foto in einem offenen Formular). (#226)
- **Android: Foto-Uploads erhalten die passende Dateiendung** statt immer `.jpg`, unabhängig vom tatsächlichen Bildtyp. (#225)

### Hinweise für Betreiber
- Beim ersten Start nach dem Update wird der zuerst registrierte Account automatisch zum Admin. Passiert nichts weiter, bleibt alles beim Alten — jeder bisherige `X-Api-Key`-Pfad funktioniert unverändert.
- Die Umstellung der Finish-Werte läuft automatisch. Ein Rückgängigmachen ist in der Web-App über den einmaligen Hinweis möglich; Android legt vor der Datenbank-Migration eine Sicherungskopie an.

---

## [3.3.0-rc.1] – 2026-08-08

Erste Vorabversion von 3.3.0. Fünf Fixes plus eine Verbesserung aus einem gezielten Bugfix-Durchlauf über die Web-App und den Server.

### Hinzugefügt
- **Web: Smart-Cart zeigt Fortschritt und KI-Recherche-Verlauf**: das Losschicken der Smart-Cart-KI zeigte bisher nur einen deaktivierten Button mit statischem Text „KI recherchiert…" für bis zu 180 Sekunden. Jede Tool-Aufruf-Runde wird jetzt laufend auf dem Job persistiert (`AiJob.trace`) statt erst am Ende, `pollAiJob` meldet jeden Poll statt nur den letzten, und die Oberfläche zeigt einen Spinner plus ein aufklappbares Panel mit den bisherigen Suchanfragen. (#185)

### Fixed
- **Web: Finish-Dropdown am PC unlesbar (weißer Text auf weißem Hintergrund)**: der aufgeklappten `<select>`-Optionsliste fehlte ein `color-scheme`, obwohl die App reines Dark-Theme ist — Browser rendern native Formularelemente dadurch mit ihrer hellen Standardpalette. `color-scheme: dark` auf `:root` behebt das für alle `<select>`-Felder der App, nicht nur „Finish". (#193)
- **Web: Farbige Top Coats (und andere Mehrwort-Finishes) wurden schwarz angezeigt**: die SVG-Flaschendarstellung baut ihre Gradient-Element-IDs direkt aus dem Finish-Wert — „Top Coat", „Base Coat" und „Gel Look" enthalten ein Leerzeichen, das in einer Element-ID ungültig ist. Die resultierende `url(#...)`-Referenz löste sich nicht auf, `fill` fiel still auf seinen SVG-Startwert Schwarz zurück statt auf die tatsächliche Lackfarbe. Bestätigt durch Pixel-Abgleich eines betroffenen Screenshots gegen den gespeicherten Hex-Wert. Alle einwortigen Finishes waren nie betroffen. (#191)
- **Web: Statistik zählte Wunschlisten- und „Nicht mehr da"-Lacke mit**: Farbpalette, KPI „Lacke", „Nach Finish", „Top-Marken" und „Bestbewertet" liefen über alle nicht gelöschten Lacke statt nur über tatsächlich besessene (`status === 'ok'`) — analog zum bereits gefixten Header-Zähler. „Nach Status" zeigt weiterhin absichtlich alle Status. (#190)
- **Web: Wunschlisten-Lacke in der Übersicht visuell nicht von besessenen zu unterscheiden**: einziger Unterschied war eine leichte Opacity-Abstufung, im Foto-Modus (Standardansicht) gar keine. Neues, immer sichtbares 🛒-Badge auf der Karte, oben links neben dem Mengen-Badge gestapelt (oben rechts ist durch den Lösch-Button belegt). (#186)

Alle Fixes samt genauer Root-Cause pro Issue: [#185](https://github.com/Mozra-the-great/nagellacke/issues/185), [#186](https://github.com/Mozra-the-great/nagellacke/issues/186), [#190](https://github.com/Mozra-the-great/nagellacke/issues/190), [#191](https://github.com/Mozra-the-great/nagellacke/issues/191), [#193](https://github.com/Mozra-the-great/nagellacke/issues/193).

### Ausstehend
- **#192 (Mehrfachauswahl bei „Finish")** ist bewusst nicht Teil dieser Vorabversion: die Web/Server-Seite ist fertig, die Android-App braucht noch eine eigene Room-Migration. Folgt als eigener Zyklus.

## [3.2.0] – 2026-08-07

Finale 3.2.0, gegenüber rc.5 vier weitere Fixes aus einem zweiten, vollständigen QA-Durchlauf über die Web-App (Chrome-Extension, echte Server-Interaktion statt nur Code-Review).

### Fixed
- **Web: Tagebuch-Lackauswahl verwechselte gleichnamige Lacke**: das Formular führte die Auswahl über `PolishRef` (`{name, brand, color}` — ohne `id`) statt über die Lack-id, dadurch waren zwei Lacke mit gleichem Namen/Marke in der Sammlung ununterscheidbar; das Anhaken des zweiten hob stattdessen den ersten wieder auf, statt einen zweiten Eintrag hinzuzufügen. Formularstatus läuft jetzt über `selectedPolishIds: string[]`, `PolishRef`s werden erst beim Speichern aus der aktuellen Auswahl gebaut — analog zur bereits korrekten Android-Implementierung. (#176)
- **Web: Sync-Konfiguration wurde ohne Validierung gespeichert**: „Speichern" akzeptierte Server-Sync ohne Token und Nextcloud ohne Zugangsdaten anstandslos, der anschließende automatische Sync-Versuch beim nächsten Laden schlug dann bei jedem Start mit einer kryptischen Fehlermeldung fehl. `saveConfig()` prüft jetzt vor dem Speichern auf vollständige Zugangsdaten und zeigt bei fehlenden Feldern eine konkrete Fehlermeldung statt eines falschen „✓ Gespeichert"; OAuth-Anbieter (Google Drive/OneDrive/Dropbox), die auf der Web-App nur ein Platzhalter sind, zeigen jetzt ebenfalls eine Fehlermeldung statt still durchzufallen. (#177)
- **Web: Foto-Upload ohne konfigurierten Sync scheiterte mit unerklärtem „401"**: der Foto-Button in Lack-, Sticker- und Tagebuch-Formular war immer aktiv, obwohl die Foto-Endpunkte serverseitig zwingend einen API-Key oder Server-Sync-Token verlangen (`requireApiKeyOrJwt`) — im Standardzustand „Kein Sync" scheiterte jeder Upload mit einem rohen `Upload fehlgeschlagen (401)`. Neues `hasPhotoUploadAuth()` prüft dieselbe Bedingung wie der Server und deaktiviert den Button mit erklärendem Hinweistext, analog zum bestehenden Gating von KI-Auto-Fill. (#180)
- **Web: Header-Zähler „Flaschen gesamt" zählte Wunschliste- und „Nicht mehr da"-Lacke mit**: `totalCount` summierte `count` über alle Lacke unabhängig vom Status, während der danebenstehende „vorhanden"-Zähler korrekt nur `status === 'ok'` zählte — ein reiner Wunschlisten-Eintrag erhöhte damit die Anzahl vermeintlich besessener Flaschen. Beide Zähler filtern jetzt einheitlich auf `status === 'ok'`. (#182)

## [3.2.0-rc.5] – 2026-08-07

### Hinzugefügt
- **Android: „Farbe aus Foto" im Lack-Formular**: Port von `ColorFromPhoto.tsx` — Foto auswählen, per Tippen oder Ziehen eine Farbe daraus picken, als Lackfarbe übernehmen. Die Bild-Box wird exakt auf das Seitenverhältnis der Bitmap gezwungen, damit `ContentScale.Fit` sie ohne Letterboxing ausfüllt — Tipp-Position lässt sich dadurch per einfacher linearer Skalierung auf Bildpixel abbilden, ohne Versatz durch Balken berücksichtigen zu müssen. Farbextraktion arbeitet mit reiner Bit-Arithmetik statt `android.graphics.Color`, damit sie ohne Robolectric mit JUnit testbar ist. (#147)
- **Android: Export/Import der Sammlung als ZIP**: gleiches Format wie `SettingsPage.tsx` — `data.json` (komplette Sammlung, seit #141 dieselben Feldnamen wie `@nagellacke/core`) plus `photos/`-Ordner. Import führt die Daten per `mergeData()` mit der lokalen Sammlung zusammen (wie beim Sync) statt sie zu überschreiben. Fotos lassen sich nur über einen konfigurierten Sync-Anbieter sichtbar machen — nichts in der App löst einen bloßen lokalen Dateinamen außerhalb eines offenen Formulars auf —, deshalb werden importierte Fotos beim jeweiligen Anbieter hochgeladen statt nur lokal abgelegt; ohne konfigurierten Sync zählen sie als fehlgeschlagen statt unsichtbare Referenzen anzulegen. Export liest Fotos zuerst lokal, sonst vom aktuellen Sync-Anbieter (derselbe Pfad, den die App auch sonst zur Anzeige nutzt) und überspringt mit Zähler, was sich nicht auflösen lässt. Dateiauswahl läuft über den Storage-Access-Framework-Picker, keine Speicher-Berechtigung nötig. (#146)
- **Android: KI-Funktionen (Auto-Fill, Smart-Cart, KI-Einstellungen)**: Client für die bestehenden `/api/ai/*`-Endpunkte. Auto-Fill-Checkbox im Lack-Formular (nur für neue Lacke, bei aktivem Server-Sync) ermittelt Farbe & Finish über einen Hintergrund-Job; Smart-Cart-Prompt in der Wunschliste fügt Vorschläge serverseitig zum Warenkorb hinzu und synct danach. Neue KI-Einstellungen-Sektion (Anbieter, Modell, Schlüssel, Websuche-Backend) — alles hinter einem lokalen „KI-Funktionen"-Schalter in Darstellung, der die komplette KI-Oberfläche ausblendet statt nur auszugrauen. Serverfehler (inkl. erschöpftem Kontingent) werden mit dem tatsächlichen Fehlertext des Servers angezeigt, nicht als generischer HTTP-Status. Auto-Fill-Ergebnisse werden auf den frisch aus der DB gelesenen Datensatz angewendet statt auf eine veraltete Kopie, damit ein parallel bearbeiteter Eintrag nicht überschrieben wird und die Änderung beim nächsten Sync nicht durch Last-Write-Wins verloren geht. (#148)
- **Android: Wochen-/Monatsberichte**: neuer Berichte-Abschnitt in den Einstellungen, analog zum Web. `ReportGenerator.kt` ist ein Kotlin-Port von `report.ts`s `generateReport()` (gleiches HTML/CSS, gleiche Kennzahlen) und läuft komplett lokal — „Bericht erstellen" öffnet ihn in einem WebView, ohne Serveranfrage. Bei aktivem Server-Sync zusätzlich: Bericht per E-Mail senden und automatischer Zeitplan (wöchentlich/monatlich), beides über die bestehenden `/api/reports/*`-Endpunkte mit dem vorhandenen JWT. Fotos werden nur eingebettet, wenn der aktuelle Sync-Anbieter eine auflösbare URL liefert (Server: ja; Nextcloud/OneDrive/Dropbox brauchen einen Auth-Header, den ein einfaches `<img>`-Tag im WebView nicht mitschicken kann — die Bilder fallen dort still weg statt kaputt anzuzeigen, wie beim Web-Original auch über `onerror`). (#149)
- **Android: Wunschliste als eigener Tab**: sechster Tab neben Lacke/Sticker/Tagebuch/Statistik/Mehr, analog `CartPage.tsx` im Web. Zeigt alle Lacke mit `status == Wish` als Grid (wiederverwendet die bestehende `PolishCard`), Detailansicht mit „Bearbeiten" und „Gekauft ✓" (setzt Status zurück auf `Ok`), FAB zum Hinzufügen (neuer Lack startet direkt mit Status Wunschliste). Der Status selbst existierte bereits (`PolishStatus.Wish`, im `PolishFormSheet` setzbar) — es fehlte nur die Gesamtansicht. (#144)
- **Android: Sticker und einzelne Fotoslots im Tagebuch**: das Tagebuch-Formular hat jetzt einen Sticker-Picker (analog zum Lack-Picker) und vier einzelne Fotofelder (Finger rechts/links, Daumen rechts/links) statt der bisherigen flachen Foto-Liste — Aufbau und Beschriftung entsprechen `DiaryPage.tsx` im Web. Beim Speichern werden `polishRefs` und `stickerRefs` jetzt aus der aktuellen Auswahl neu gebaut (inklusive Name/Marke/Farbe bzw. Sticker-Farben), zusätzlich zu den bestehenden `polishIds`/`stickers`-Listen — damit landet nichts mehr nur einseitig in einem der beiden Felder. (#145)

### Fixed
- **Web: Farbfeld-Input im Lack-Formular hatte kein zugängliches Label**: `<input type="color">` stand nur neben einem visuellen `<span>Farbe</span>`, ohne `<label>` oder `aria-label` — Screenreader kündigten einen unbenannten Color-Picker an. `aria-label="Farbe"` ergänzt. (#158)
- **Web: Selbstgehostete App lud Fonts bei jedem Seitenaufruf von Google**: trotz Self-Hosting-Anspruch (eigene JWT/API-Key-Auth, sonst keine Drittanbieter im Code) holte die App ihre Schriften unbedingt von `fonts.googleapis.com`/`fonts.gstatic.com` — jeder Besuch leakte die IP an Google, und Installationen hinter restriktivem Egress (Pi-hole-Standardblockliste, abgeschottetes LAN) fielen stillschweigend auf System-Fonts zurück. `Playfair Display`/`Inter` waren im Code nie referenziert und wurden ganz gestrichen; `Cormorant Garamond`/`Jost` (die tatsächlich genutzten Familien) liegen jetzt als selbstgehostete woff2 samt OFL-Lizenztexten unter `public/fonts/`, eingebunden über eigene `@font-face`-Regeln mit auf die Variable-Font-Dateien passenden Weight-Ranges (300–700 / 100–900), damit z. B. 600er-Schrift nicht als unechtes Fake-Bold gerendert wird. (#159)
- **Android: KI-Auto-Fill beim Anlegen eines neuen Lacks tat nichts**: `NagellackeRepository.addPolish()` überschrieb die vom Formular vergebene `id` immer mit einer neu generierten — die ViewModels riefen `aiAssistant.runAutofill(p.id, …)` aber mit der ursprünglichen, nie persistierten id auf, wodurch der spätere Lookup nie traf und das KI-Ergebnis stillschweigend verworfen wurde. `addPolish()` übernimmt jetzt die vom Aufrufer vergebene id, wie es an jeder anderen Stelle der App bereits Konvention ist. (#160)
- **Android: Datumsauswahl im Tagebuch lag einen Tag daneben**: die Umrechnung zwischen dem lokalen ISO-Datum und Compose Material3s `selectedDateMillis` (dokumentiert als UTC-Mitternacht) lief über `SimpleDateFormat(Locale.getDefault())`, also die Gerätezeitzone — für Zeitzonen vor UTC (z. B. CET/CEST) öffnete sich der Picker auf dem falschen Tag und konnte beim Bestätigen das gespeicherte Datum stillschweigend um einen Tag verschieben. Umgestellt auf `java.time` (`LocalDate`/`ZoneOffset.UTC`), analog zum bereits korrekten Berichts-Datumspicker in `SettingsScreen.kt`. (#161)
- **Android: ZIP-Import meldete fehlgeschlagene Foto-Uploads als Erfolg**: `uploadPhoto()` prüfte in keinem der vier Sync-Adapter den HTTP-Antwortstatus, bevor es ein `PhotoUploadResult` zurückgab — ein fehlgeschlagener Upload (falsche Zugangsdaten, fehlender WebDAV-Ordner, Kontingent, transientes 5xx) sah identisch zu einem erfolgreichen aus, obwohl `ExportImportRepository` fehlgeschlagene Uploads bereits korrekt über eine geworfene Exception als `photosFailed` zählt. Alle vier Adapter prüfen jetzt `response.isSuccessful`, analog zu `NextcloudAdapter.sync()` (#116); die drei OAuth-Adapter (aktuell noch nicht in der Oberfläche aktivierbar) erhielten zusätzlich den fehlenden `ensureFreshAccessToken()`-Aufruf vor dem Upload. (#162)
- **Android: Foto-Vorschau im Bearbeiten-Formular kaputt für nur remote vorhandene Fotos**: `PhotoPickerField` löste jeden Dateinamen unbedingt zu einer lokalen `file://`-URI auf — korrekt für ein frisch aufgenommenes Foto, aber ein von einem anderen Gerät synctes Foto wird nirgends in der App lokal heruntergeladen. Das Bearbeiten eines Lacks/Stickers/Tagebucheintrags mit einem fremden Foto zeigte ein leeres Bild, obwohl dieselbe Datei in der Übersicht korrekt angezeigt wird. `PhotoPickerField` prüft jetzt per neuem `PhotoRepository.exists()`, ob die Datei lokal liegt, und fällt sonst auf denselben Remote-Auflösungspfad (`rememberPhotoModel`/`PhotoResolution`) zurück, den die Übersicht bereits nutzt. (#163)
- **Android: „Verbindung trennen" löschte die gespeicherten Zugangsdaten nicht**: `SyncConfigStore.clearConfig()` löschte per `saveConfig(null)` nur den Schlüssel `provider` — Server-Token, Nextcloud-Passwort und OAuth-Tokens blieben unverändert in den `EncryptedSharedPreferences` stehen, obwohl „Verbindung trennen" das naheliegend erwarten lässt. `clearConfig()` löscht jetzt synchron (`commit()` statt `apply()`, damit ein Prozessabbruch direkt danach die Daten nicht überleben lässt) alle gespeicherten Schlüssel. (#164)
- **Android: Sync verlor Sticker und einzelne Finger-Fotos aus Maniküren**: `Manicure` auf Android kannte weder `polishRefs`, `stickers` und `stickerRefs` noch die vier benannten Fotoslots (`fingerRight`/`fingerLeft`/`thumbRight`/`thumbLeft`) — unbekannte Felder wurden beim Sync-Deserialisieren kommentarlos verworfen (`ignoreUnknownKeys = true`), und da der Merge record-level last-write-wins arbeitet, ersetzte jede auf Android bearbeitete Maniküre den vollständigen Web-Datensatz durch eine unvollständige Kopie. Modell um die fehlenden Felder erweitert (Room-Migration `MIGRATION_1_2`, keine `fallbackToDestructiveMigration`), `photos` liest jetzt sowohl das aktuelle Objektformat als auch alte flache Foto-Arrays. Die Oberfläche für Sticker und einzelne Fotoslots bleibt Teil von #139; dieser Fix deckt nur Modell, Persistenz und Sync ab. (#141)
- **Projektseite: die Hand im Lack-Studio war als Hand nicht zu erkennen**: die Handfläche war ein abgerundetes Rechteck, auf das vier identische Finger-Kopien (`#fingerTpl`) geklebt waren — weil jeder Finger seine eigene geschlossene Kontur zeichnete, ließen die Überlappungen dunkle Tintenschlitze zwischen den Fingern stehen, und der Daumen war ein flaches Paddel ohne Daumenballen. Neu gezeichnet als **eine** geschlossene Kontur über Daumen, Ballen, Handgelenk, Handfläche und alle vier Finger, erzeugt aus einem parametrischen Modell; die Zwickel sind Falten statt Schnitte, Knöchel, Gelenkfalten und Sehnen liegen als Strichzeichnung darüber. Farb- und Finish-Umschaltung des Studios unverändert. (#133)
- **Projektseite: die Hero-Illustration zeigte nicht erkennbar, was sie zeigen soll**: der Pinsel bestand aus einem Stiel, einem grauen Kästchen und vier abstehenden Strichen, die Fläschchen schwebten auf unzusammenhängenden Höhen ohne Standfläche, die Kaffeetasse hing mit abgelöster Untertasse in der Ecke, und die Pfeilspitze der Notiz „Lieblingslack" lag hinter dem Fläschchen, auf das sie zeigen sollte. Die Szene steht jetzt vollständig auf einer gezeichneten Tischplatte mit Kontaktschatten; aus dem Eckplatz wurde ein geöffnetes Fläschchen mit gerade herausgezogenem Pinsel, und die Notiz landet wieder auf dem Fläschchen. (#135)

---

## [3.2.0-rc.4] – 2026-07-31

### Hinzugefügt
- **Web-Recherche läuft jetzt auf dem eigenen Server**: statt der kostenpflichtigen Websuche der Anbieter (OpenRouter berechnet ~$0.005 pro Anfrage auch bei einem `:free`-Modell, Gemini-Grounding ist gar nicht im Free-Tier) stellt der Server die Suchanfrage selbst und bietet sie dem Modell als Werkzeug `web_search` an — für beide Wire-Formate (OpenAI-kompatibel und Gemini `functionDeclarations`). Backend wählbar: DuckDuckGo (ohne Einrichtung), eigene SearXNG-Instanz, Brave oder aus. Tool-Aufrufe sind normale Completions, „nur kostenlose Modelle" bleibt damit kostenlos **und** recherchiert. Schlägt die Suche fehl, antwortet die KI aus eigenem Wissen und der Vorschlag wird als ungeprüft gekennzeichnet. (#86)

### Fixed
- **KI: Websuche wurde trotz „nur kostenlose Modelle" abgerechnet**: `plugins:[{id:'web'}]` kostete pro Anfrage, auch auf einem `:free`-Modell, und der Fallback erkannte OpenRouters `403 Key limit exceeded` nicht — der Job starb hart, obwohl unbezahlte Aufrufe auf demselben Key weiterliefen. (#125)
- **KI: Smart-Cart verlangte Belege, die es ohne Websuche nicht geben kann**: der Prompt forderte „nur durch Recherche bestätigte Produkte", während keine Recherche stattfand — das Modell erfand daraufhin plausible Artikelnummern, die als Kaufliste im Warenkorb landeten. Prompts beschreiben jetzt den tatsächlichen Modus, `num` bleibt im Zweifel leer, und ungeprüfte Vorschläge sind markiert. (#126)

---

## [3.2.0-rc.3] – 2026-07-31

### Fixed
- **KI: „nur kostenlose Modelle" hängte `:free` an OpenRouters eigene Router**: `:free` ist ein Variant-Suffix auf einem Provider-Modell (`deepseek/deepseek-r1:free`). OpenRouters eigene Router sind keine Provider-Modelle, das Suffix erzeugte also ungültige IDs wie `openrouter/auto:free` und `openrouter/free:free`. Betroffen waren damit beide realistischen Konfigurationen — der App-Default `openrouter/auto` und `openrouter/free`, OpenRouters eigener Free-Models-Router. Router werden jetzt auf `openrouter/free` abgebildet statt suffigiert; Provider-Modelle behalten die `:free`-Variante, bereits suffigierte IDs bleiben unverändert. (#86)

---

## [3.2.0-rc.2] – 2026-07-31

### Fixed
- **KI: Fallback ohne Websuche, wenn das Suchkontingent fehlt**: alle KI-Funktionen fordern eine Web-Recherche an, aber weder OpenRouter noch Gemini enthalten die Websuche im kostenlosen Kontingent — derselbe Request lief ohne Suche mit 200 durch und mit Suche in einen 429. Auto-Fill und Smart-Cart schlugen damit genau mit den Schlüsseln fehl, mit denen die meisten anfangen, und die Fehlermeldung („Kontingent überschritten") zeigte auf den API-Key statt auf das Such-Add-on. Ein geerdeter Aufruf, der mit 429/402 scheitert, wird jetzt einmal ohne Such-Tool wiederholt und aus dem Modellwissen beantwortet; alle anderen Fehler bleiben unverändert. (#86)

---

## [3.2.0-rc.1] – 2026-07-30

### Sicherheit
- **Android: HTTP-Logging-Interceptor nicht mehr in Release-Builds aktiv**: `ServerAdapter` und `NextcloudAdapter` fügten `HttpLoggingInterceptor(Level.BASIC)` bedingungslos hinzu, wodurch jede Sync-Anfrage auch in Produktions-Builds ins Logcat geschrieben wurde. Bei Nextcloud steckt der Nextcloud-Benutzername in der WebDAV-Basis-URL und wurde damit bei jedem Sync geloggt. Der Interceptor wird jetzt nur noch in Debug-Builds registriert (`BuildConfig.DEBUG`). (#94)
- **systemd-Service läuft nicht mehr als root**: `install.sh` legt jetzt einen dedizierten Systembenutzer `nagellacke` an, dem das komplette Installationsverzeichnis gehört (`User=`/`Group=` in der Unit). Das Selbst-Update (`POST /api/update/apply`) rief bisher `systemctl restart` auf sich selbst auf, was Root-Rechte gebraucht hätte — stattdessen beendet sich der Prozess jetzt einfach selbst (`process.exit(0)`), `Restart=always` in der Unit startet ihn automatisch neu. Ein geleakter oder erratener Admin-API-Key gibt einem Angreifer damit nur noch Rechte innerhalb `/opt/nagellacke`, nicht mehr Root-RCE auf dem Host. (#71)
- **Hinweis**: die Produktionsinstanz wird nicht über `install.sh` deployt, sondern über separates Infrastruktur-Tooling (privates Repo), das die systemd-Unit unabhängig schreibt. Dieser Fix hier deckt den dokumentierten manuellen Install-Weg ab; der Infrastruktur-Teil braucht eine eigene, von einem Menschen geprüfte Änderung (Live-Service, siehe Kommentar auf #71).
- **GitHub Actions auf Commit-SHAs gepinnt**: alle Third-Party-Actions in `.github/workflows/*.yml` (`actions/checkout`, `actions/setup-java`, `actions/setup-node`, `actions/upload-artifact`, `actions/configure-pages`, `actions/upload-pages-artifact`, `actions/deploy-pages`, `gradle/actions/setup-gradle`, `anthropics/claude-code-action`) referenzierten bisher mutable Tags (`@v4`, `@v1`, …) statt gepinnter SHAs — ein kompromittiertes Tag hätte unbemerkt anderen Code ausführen können. Jetzt `@<sha> # v<version>`, SHAs gegen die GitHub-API verifiziert. (#78)
- **NodeSource-Setup ohne curl-pipe-bash**: `install.sh` verifizierte das Node.js-20-Setup-Skript bisher nicht und unterdrückte stdout/stderr komplett (`| bash - > /dev/null 2>&1`), was auch einen MITM'ten oder fehlgeschlagenen Download verschleiert hätte. Jetzt NodeSource's dokumentierte signierte-apt-Repo-Methode (GPG-Key holen, `signed-by`-Repo eintragen, `apt-get install`) statt Remote-Skript-Ausführung. (#75)
- **CORS fällt in Produktion nicht mehr unbemerkt auf Wildcard zurück**: `ALLOWED_ORIGIN` defaultete bisher überall auf `"*"` und warnte nur. Server startet jetzt nicht mehr, wenn `NODE_ENV=production` gesetzt ist und `ALLOWED_ORIGIN` fehlt (`install.sh` setzt `NODE_ENV=production` in der systemd-Unit). Lokale Entwicklung (`npm run dev`) bleibt unverändert permissiv. Aktuell nicht ausnutzbar (kein `credentials: true`, Auth ist Header-basiert), aber ein Fail-Closed-Default ist billiger als ein zukünftiges stilles Fehlverhalten. (#76)
- **JWT-Revocation-Mechanismus**: JWTs waren bisher nur über ihr 30-Tage-Ablaufdatum begrenzt — kein Logout, keine Widerrufsliste, einzige Möglichkeit alle Sessions zu invalidieren war ein globaler `JWT_SECRET`-Rotationswechsel (loggt alle User gleichzeitig aus). Jeder Token trägt jetzt eine `tokenVersion`, die bei jeder JWT-Prüfung gegen die aktuell im User-Datensatz gespeicherte Version geprüft wird (`token_version` in `users.json`, neuer `db.ts`-Helper `bumpTokenVersion`). Neuer Endpoint `POST /api/auth/logout-all` (JWT-geschützt) erhöht die Version und invalidiert damit sofort jedes zuvor ausgestellte Token für diesen User — z. B. nach einem verlorenen/gestohlenen Gerät. (#77)
- **API-Key-Vertrauensgrenze dokumentiert**: `/api/update/apply` zieht ungeprüft den aktuellen `origin/main`-HEAD (kein Signatur-/Tag-Pinning) und führt `npm install` inkl. beliebiger `postinstall`-Skripte aus — der `X-Api-Key` ist damit faktisch ein Root-/RCE-Credential, keine normale API-Key. Jetzt prominent in README, CLAUDE.md und im Code selbst dokumentiert. Tag-Pinning statt `main` wäre eine zusätzliche Härtung, ist aber eine bewusste Produktentscheidung und hier nicht umgesetzt. (#73)
- **Pro-Benutzer-Datentrennung**: `getData()`/`setData()` arbeiteten auf einer einzigen globalen `data.json` ohne jeden Benutzerbezug — jedes registrierte Konto las und schrieb dieselbe Sammlung, und `POST /api/sync/push` konnte die Daten eines anderen Kontos ohne Merge und ohne Warnung komplett ersetzen. Sammlungen liegen jetzt unter `data/users/<user>/data.json`, aufgelöst aus dem Benutzernamen im JWT; Benutzernamen werden vor dem Dateisystemzugriff prozent-escaped (`../../etc` bleibt im Datenverzeichnis). Eine bestehende globale `data.json` wird beim Start dem zuerst registrierten Konto zugeordnet und zu `data.json.pre-user-isolation` umbenannt; die Migration ist idempotent. Alle anderen Konten starten leer und müssen von einem Gerät mit lokalen Daten neu syncen. Fotos bleiben bewusst in einem gemeinsamen Verzeichnis. (#87)
- **Kürzere JWT-Laufzeit + Refresh-Flow**: Access-Tokens laufen jetzt nach 7 statt 30 Tagen ab (`JWT_ACCESS_TTL`), dazu ein 30-Tage-Refresh-Token (`JWT_REFRESH_TTL`) und `POST /api/auth/refresh`. Der Web-Client erneuert bei einem 401 transparent und wiederholt die Anfrage einmal. Refresh-Tokens tragen die `tokenVersion`, werden also von `/api/auth/logout-all` mit widerrufen; Access-Tokens sind als `typ: 'access'` markiert und am Refresh-Endpoint abgelehnt. httpOnly-Cookies scheiden aus, weil die Android-App Bearer-Header nutzt und die Web-App cross-origin deploybar ist. (#109)
- **Journal-Zugriff auf die eigene Unit begrenzt**: `install.sh` steckte den Service-Benutzer in die Gruppe `systemd-journal`, was Lesezugriff auf das *gesamte* System-Journal gibt (andere Dienste, Auth-Logs, Kernel) statt nur auf die eigenen Logs. Ersetzt durch eine sudoers-Regel, die exakt den einen `journalctl`-Aufruf des Endpoints erlaubt, vor dem Aktivieren mit `visudo -cf` geprüft wird; die alte Gruppenmitgliedschaft wird beim Update entfernt. (#110)
- **Admin-API-Key rotierbar**: neuer Endpoint `POST /api/admin/api-key/rotate` (mit dem aktuellen Key autorisiert) ersetzt den Schlüssel im laufenden Betrieb, ohne Shell-Zugriff auf den Host. Bewusst kein automatischer Ablauf — der Key ist der einzige Zugang zu den Admin-Endpoints. Ab 180 Tagen weist der Server beim Start auf die Rotation hin; beide Wege sind jetzt im README dokumentiert. (#108)
- **AI-Job-Abfrage auf den Eigentümer beschränkt**: `GET /api/ai/jobs/:id` gab jeden Job an jeden authentifizierten Aufrufer heraus, obwohl ein Job den Smart-Cart-Prompt und die Rechercheergebnisse seines Eigentümers enthält.

### Hinzugefügt
- **Einkaufswagen-Tab mit KI-Assistenz**: neuer Tab für geplante Käufe (Lacke mit `status: 'wish'`), inkl. Hinzufügen aus der bestehenden Sammlung oder als neuer Eintrag, „Gekauft"-Aktion und Löschen mit Undo. Dazu **KI Auto-Fill** (Toggle im Lack-Formular: die KI recherchiert Farbe und Finish im Hintergrund) und **Smart-Cart** (Prompt-Feld, das die Sammlung analysiert, reale Produkte recherchiert und validierte Treffer in den Warenkorb legt). Anbieter wahlweise **OpenRouter** (mit „nur kostenlose Modelle"-Schalter) oder **Gemini / Google AI Studio** direkt, konfigurierbar unter Einstellungen → KI-Assistenz. Hintergrundjobs laufen serverseitig in einer persistierten Queue. (#86)
- **Globaler Schalter zum Abschalten aller KI-Funktionen**: Einstellungen → Darstellung → „KI-Funktionen". Ausgeschaltet werden Auto-Fill-Toggle, Smart-Cart und der komplette KI-Einstellungsbereich gar nicht erst gerendert — nichts wird nur ausgegraut. (#99)
- **Android: Foto-Auswahl in allen drei Formularen**: Lack-, Sticker- und Tagebuch-Formular haben jetzt einen Foto-Picker (Android Photo Picker, ohne Laufzeitberechtigung) mit Vorschau und Entfernen-Button — `PhotoRepository.importPhoto()` war vollständig implementiert, aber von der UI aus nie erreichbar. Die ungenutzte `CAMERA`-Berechtigung wurde aus dem Manifest entfernt. (#89)

### Fixed
- **Android: Hex-Farbwert ohne führendes `#` korrumpierte den Lack-Eintrag**: `isValidHex()` akzeptierte 6-stellige Hex-Werte auch ohne `#`, wurde aber unverändert gespeichert — die Vorschau im Formular normalisierte den Wert zwar korrekt, aber jede andere Stelle (Karten, Statistik, Sticker, Tagebuch), die `polish.color` direkt mit `Color.parseColor()` rendert, warf dabei eine Exception und fiel auf die Default-Farbe zurück. `PolishFormSheet.kt` normalisiert den Wert jetzt beim Speichern (`normalizeHex()` in `domain/Color.kt`), sodass nur noch `#`-präfixierte Werte persistiert/synced werden. (#91)
- **Android**: `AuthorizationService`-Instanzen aus dem OAuth-Sign-in-Flow (`OAuthHelper.kt`, `SettingsScreen.kt`) wurden nie disposed, wodurch jeder Anmeldeversuch (auch wiederholte, z.B. nach einem OAuth-Fehler) eine gebundene Custom-Tabs-Service-Verbindung leakte. Beide Stellen rufen `dispose()` jetzt, sobald der jeweilige Service nicht mehr gebraucht wird. (#95)
- **CORS blockierte cross-origin DELETE/PATCH**: `@fastify/cors` setzt `methods` per Default auf die Zeichenkette `'GET,HEAD,POST'` und leitet sie *nicht* aus den registrierten Routen ab. Jeder Preflight meldete daher nur diese drei Methoden, sodass Browser `DELETE /api/photos/:filename` und `PATCH /api/auth/me` gar nicht erst abschickten, sobald Web-App und API auf verschiedenen Origins laufen (GitHub Pages oder eine „Eigener Server"-URL auf einem anderen Host). Sichtbar wurde das nur als still verwaiste Fotodateien auf dem Server. (#112)
- **„Wochenbericht" statt „Wochesbericht"**: `${periodLabel}sbericht` baute das Kompositum über ein gemeinsames „s" — für „Monatsbericht" korrekt, für die Wochenausgabe falsch. Betraf Server- und Web-Report-Generator, also E-Mail-Report, In-App-Vorschau und PDF-Export. (#114)
- **Schnell aufeinanderfolgende Löschungen verloren die Foto-Bereinigung**: eine zweite Löschung innerhalb des 3-Sekunden-Undo-Fensters ersetzte den Snackbar-State und verwarf dabei die `commitFn` des ersten Eintrags, dessen Foto damit dauerhaft auf dem Server verwaiste. Der ausscheidende Snack gilt jetzt als implizit bestätigt und seine Bereinigung wird vorher ausgeführt. (#113)
- **Android: Bearbeiten verwarf Felder, die im Formular fehlen**: Lack-, Sticker- und Tagebuch-Formulare bauten beim Speichern ein komplett neues Objekt, wodurch `count`, `photos` und `photo` auf ihre Defaults zurückfielen. Sie kopieren jetzt den bestehenden Eintrag und überschreiben nur die tatsächlich bearbeiteten Felder. (#115)
- **Android: Sync-Schreibfehler wurden ignoriert, OAuth-Tokens nie erneuert**: kein Adapter prüfte `response.isSuccessful` nach dem Upload, und ein fehlgeschlagener *Lesevorgang* fiel auf „local wins" zurück — ein abgelaufenes Token konnte die Remote-Daten so still mit dem lokalen Stand überschreiben, während die UI Erfolg meldete. Schreibvorgänge werden jetzt geprüft, nur ein echtes „noch nicht vorhanden" darf als leerer Remote-Stand durchgehen, und die drei OAuth-Provider erneuern ihr Access-Token über den gespeicherten Refresh-Token. (#116)
- **Android: Sync verwarf parallele lokale Änderungen**: `syncNow()` überschrieb Room nach dem Netzwerk-Roundtrip mit dem Snapshot von *vor* der Anfrage. Der lokale Stand wird jetzt erneut gelesen und eingemischt. (#88)
- **Android: Fotos nur beim Provider „Server" sichtbar**: `photoBaseUrl()` gab für alle anderen Provider `null` zurück. Foto-URLs werden jetzt über den jeweiligen Adapter aufgelöst (Server, Nextcloud, OneDrive, Dropbox, inkl. nötigem Auth-Header); Google Drive braucht ein asynchrones File-ID-Lookup und zeigt stattdessen einen expliziten „nicht unterstützt"-Hinweis statt still auf die Flaschengrafik zurückzufallen. (#90)

---

## [3.1.1] – 2026-07-11

### Sicherheit
- **Path Traversal in `DELETE /api/photos/:filename` geschlossen**: der Dateiname wurde ungeprüft in einen Dateisystempfad eingesetzt, wodurch `../`-Sequenzen Zugriff außerhalb des Foto-Verzeichnisses erlaubten. (#46)
- **Rate-Limiting auf Login verschärft**: `@fastify/rate-limit` ersetzt die bisherige Eigenimplementierung und schließt eine Brute-Force-Lücke beim Login. (#50)
- **Dependabot #20 (esbuild dev-server arbitrary file read, GHSA-g7r4-m6w7-qqqr) geprüft, kein Fix möglich**: `esbuild@0.27.7` kommt transitiv über `vite@8.1.4` und `tsup@8.5.1` (`v3/package-lock.json`). Ein `overrides`-Zwang auf `esbuild@^0.28.1` löst den Advisory zwar auf, bricht aber `npm run build:web` — vite 8s internes rolldown-Bundling ist an seine gepinnte esbuild-Version gekoppelt und wirft beim Build (`rolldown-build-*.mjs`, `Object.build`). Betrifft nur den Dev-Server (`vite dev`/`tsup`/`tsx`), nie den Produktions-Build. Alert bis zu einem vite-Patch-Release mit esbuild ≥0.28.1 als "no fix available" dismissen. (#48)
- **CI**: `android-release`-Workflow auf Least-Privilege-Permissions umgestellt. (#47)

### Fixed
- **Web sync never triggered**: logging in via "Eigener Server" only stored the JWT in local React state, never in the persisted `SyncConfig` — `useAppData.sync()` reads from `localStorage`, so `ServerAdapter` threw on missing `serverToken` (silently swallowed) and no `/api/sync` request ever fired after login or "Jetzt syncen". Login now persists the token and triggers an immediate sync. Also fixes the "Eingeloggt" state not surviving a page reload. (#41)
- **Spurious sync error after logout**: logout used to persist an empty `serverToken` instead of clearing the sync config, so the next page load's auto-sync threw and showed a "Sync-Fehler" banner even though the user intentionally logged out. Logout now clears the persisted config entirely.
- **Nextcloud-Sync-Warnung**: Hinweis in den Sync-Einstellungen, das eigene Nextcloud-Konto-Passwort nicht direkt zu verwenden. (#52)
- **Android Release-Build**: R8-Minification schlug fehl (`Missing class com.google.errorprone.annotations.Immutable`, transitiv über Tink/`androidx.security.crypto`) — `-dontwarn`-Regel ergänzt. (#53)
- **Android**: Sync-Anbieter-Auswahl in den Einstellungen rendierte kaputt — die Chip-Row hatte keinen Scroll-Modifier, wodurch bei 5 Anbietern die letzten Chips als leere, überlange Pillen dargestellt wurden. Jetzt horizontal scrollbar. (#56)
- **Web**: "Speichern" im Lack-Formular reagierte bei leerem Namen ohne jede Rückmeldung — zeigt jetzt eine sichtbare Validierungsmeldung statt still nichts zu tun. (#57)
- **Web**: Zähler ("1 Lacke", "1 Einträge") verwenden jetzt die korrekte Singular-/Pluralform. (#58)
- **CI**: `claude-review` GitHub Action refused to run whenever `claude[bot]` pushed a follow-up commit to a PR it opened, failing with "Workflow initiated by non-human actor". Added `allowed_bots: 'claude[bot]'`.

### Changed
- **Major Dependency-Updates** für Server und Web: Fastify 4 → 5 (inkl. CVE-2026-33806-Fix), Vite 5 → 8, Vitest 1 → 4, sowie zugehörige `@fastify/*`-Plugins und `uuid` 9 → 11. (#37)

### Added
- **Play-Store-Release-Infrastruktur** für Android: Signing-Config (env-var-gated), `android-release`-Workflow für `android-v*`-Tags, Datenschutzerklärungs-Entwurf. (#38)

---

## [3.1.0] – 2026-06-20

### Added
- **Weekly/monthly reports**: Beautiful self-contained HTML report with cover page, statistics (top finishes, top brands), new polish cards, new sticker cards, and a manicure diary. Opens in a new tab → Ctrl+P → Save as PDF.
- **Email delivery**: Send a report directly from Settings via SMTP. Configure via `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`; optional `SMTP_PORT`, `SMTP_FROM`, `APP_URL`.
- **Automatic scheduler**: Weekly (every Monday 08:00 UTC) or monthly (1st of month 08:00 UTC) automatic email. Configurable under Settings → Berichte.
- **New JWT-protected server endpoints**: `GET /api/auth/me`, `PATCH /api/auth/me`, `GET /api/reports/preview`, `POST /api/reports/send` (rate-limited 10/hr), `GET /api/reports/schedule`, `POST /api/reports/schedule`.
- Server-side report generator uses absolute photo URLs via `APP_URL` env var so images render correctly in email clients.

### Fixed
- Report email requests use Bearer token even when an API key is also stored in localStorage — avoids 401 on JWT-only endpoints.
- SMTP errors return a sanitised 502 to the client instead of leaking raw SMTP error messages.
- ISO date strings parsed as local midnight to avoid off-by-one week in UTC-negative timezones.
- Disabling the report schedule no longer overwrites the stored recipient email address.

---

## [3.0.4] – 2026-06-17

### Sicherheit
- **Auth-Bypass geschlossen**: `requireApiKey` / `requireJwt` / `requireApiKeyOrJwt` fehlten `return` vor `reply.send()` — Fastify-Lifecycle konnte nach 401 weiterlaufen (K-2)
- **Rate-Limiting repariert**: `request.routerPath` war in Fastify 4 `undefined` → alle Routes teilten ein Bucket (H-1)
- **Foto-Upload: Body-Limit auf 15 MB** angehoben; Fastify-Default (1 MB) hat Handy-Fotos blockiert (H-5)
- **CORS-Warning** beim Start wenn `ALLOWED_ORIGIN` nicht gesetzt; `install.sh` enthält nun Platzhalter mit Hinweis (H-4)

### Behoben
- **React-Hook-Crash**: `useMemo` in NailBottle stand nach Early-Return → "Rendered fewer hooks" beim Foto-Toggle (K-1)
- **Datenverlust**: v2-Maniküreeinträge mit `polishes: string[]` hatten beim Bearbeiten leere Lackauswahl (H-3)
- **Sync-Push**: Fehlgeschlagener Push meldete trotzdem `success: true` (H-2)
- **Orphan-Fotos**: Gelöschte Lacke/Sticker/Maniküren räumen ihre Fotos jetzt serverseitig auf (M-4)
- **hexToHue**: Kurze Hex-Codes (`#fff`), leere Strings und `rgba()`-Werte crashten die Farbsortierung (M-3)
- **SVG-Gradient-IDs**: `Math.random()` erzeugte bei jedem Render neue IDs → Gradients in StrictMode instabil (M-1)
- **git pull --autostash** in `install.sh` verhindert Fehler bei lokalen Änderungen (L-11)
- Korrupte `data.json`/`users.json` werden jetzt geloggt statt still ignoriert (L-12)

### Hinzugefügt
- **Undo-Snackbar**: Löschen von Lacken, Stickern und Tagebucheinträgen ist 3 Sekunden lang rückgängig machbar (K-4)
- **Leere-Zustände**: Kollektion, Sticker, Tagebuch zeigen freundliche Meldung bei 0 Einträgen (H-8)
- **Sync-Fehler-Indikator**: Roter Punkt auf „◈ Mehr"-Button wenn Auto-Sync fehlschlägt (H-9)
- **Such-Clear-Button**: × in Kollektion- und Sticker-Suche (H-10)

### Barrierefreiheit / UX
- Alle drei Modals: `role="dialog"`, `aria-modal`, `aria-labelledby`, Escape-Taste, Focus-Trap (K-5)
- Modal-Schließ-Buttons: `aria-label="Schließen"` (K-6)
- Delete-Buttons auf Touch-Screens sichtbar (`@media hover:none`, Opacity 55 %) (K-3)
- Karten, Tagebucheinträge, Sticker-Items per Tastatur erreichbar (`role="button"`, `tabIndex`, `onKeyDown`) (M-2)
- Nav-Pills auf Mobilgeräten ≥ 44 px Höhe; kein Overflow auf 320-px-Screens (H-6)
- WCAG-AA-Kontrast: `appSubtitle`, `navBtn`, Placeholder, `.count`, `.brand` angehoben (H-7)
- Filter-Selects und Such-Inputs mit `aria-label` (H-10, H-11)
- Stern-Bewertung: `role="group"`, `aria-label`, `aria-pressed` (M-8)
- Nur noch ein `<h1>` pro Seite (App-Titel); Seitentitel auf `<h2>` geändert (M-6)
- Import-Button als echtes `<button>` statt `<label>` (M-11)
- `confirm()` / `alert()` in Settings durch Inline-Dialoge ersetzt (M-5)
- `aria-required` + Hilfstext für Nextcloud-App-Token (M-12)
- `aria-live`-Region für Login-Status in Settings (M-9)
- Focus-visible-Ringe auf Nav-Buttons und Formular-Inputs (L-2, L-3)
- `background-attachment: fixed` entfernt (iOS Safari Repaints) (L-1)
- Alle Schließen-Icons auf `✕` (U+2715) vereinheitlicht (L-10)

---

## [3.0.1] – 2026-06-03

### Geändert
- Interne Version auf 3.0.1 angehoben; Update-Check-Testrelease zur Verifikation der Update-Pipeline

---

## [3.0.0] – 2026-06-03

### Hinzugefügt
- **Native Android-App** (Expo React Native ~51, React Native 0.74, Expo Router, Material Design 3)
- Fünf Tabs: Lacke, Sticker, Tagebuch, Statistik, Mehr
- Play-Store-Build via EAS (Package-ID `de.nagellacke.app`)
- Datenpersistenz: `expo-file-system`; Sync-Config: `expo-secure-store` (verschlüsselt)
- Primärfarbe Pink (`#c2185b`), Light + Dark Mode
- Android-Permissions: Kamera, Storage, Internet

---

## [2.2.9] – 2026-06-02

### Behoben
- JWT-Auth für alle Admin-Endpunkte (`/api/update/check`, `/api/update/apply`, `/api/logs`) einheitlich durchgesetzt
- Update-Check im v3-Server: 10-Sekunden-Timeout verhindert hängende GitHub-API-Anfragen

---

## [2.2.8] – 2026-06-02

### Geändert
- `POST /api/data` akzeptiert jetzt alternativ JWT (Bearer Token) statt nur API-Key — ermöglicht Hybrid-Betrieb für v2-PWA und v3-Clients gleichzeitig

---

## [2.2.7] – 2026-06-02

### Behoben
- Sync-sichere IDs für alle Items: `generateId()` (Timestamp + 5-stelliger Zufallsstring) ersetzt `Date.now()` als alleinigen Identifier
- Backfill beim Laden: Items ohne `id`-Feld erhalten beim Serverstart automatisch eine stabile ID

---

## [2.2.6] – 2026-06-02

### Hinzugefügt
- **SyncPanel** in der v2-Oberfläche: Cloud-Sync direkt in der Web-UI konfigurierbar (Server-URL, Username, Passwort)
- Sync-Endpunkte `/api/auth/register`, `/api/auth/login`, `/api/sync` im v3-Server

### Behoben
- Update-Pipeline deployt jetzt die v3-Web-App (`apps/web/dist`) statt des alten v2-Frontends
- Upgrade-auf-v3-Button wird ausgeblendet, wenn v3 bereits installiert ist

---

## [2.2.5] – 2026-06-02

### Geändert
- Interne Version auf 2.2.5 angehoben; `backend/package.json` und `server.js` synchronisiert

---

## [2.2.4] – 2026-06-02

### Behoben
- v3-Installer: Nginx-Timeout-Problem bei langen Build-Vorgängen behoben; verbessertes Fehler-Feedback
- Service-Worker: Cache-Name-Versioning stellt sicher, dass neue Releases alte Assets ersetzen
- A11Y-Fixes in mehreren Komponenten

---

## [2.2.3] – 2026-06-02

### Behoben
- Service-Worker: Race-Condition beim Cache-Update nach Neustart beseitigt
- Export: Toast-Feedback bei erfolgreichem Export

---

## [2.2.2] – 2026-06-02

### Geändert
- Upgrade-auf-v3-Button direkt ins `UpdatePanel` integriert (kein separates Component mehr nötig)

---

## [2.2.1] – 2026-06-02

### Behoben
- Export: ArrayBuffer-Bug beim base64-Einbetten von Fotos in die JSON-Datei behoben
- V3UpgradePanel wird wieder korrekt gerendert und ist sichtbar

---

## [2.2.0] – 2026-06-02

### Hinzugefügt
- **v3 Sync-Server** als eigenständiges Ziel neben v2 (Fastify + TypeScript, npm-Workspace-Monorepo)
- **Upgrade-Pfad v2 → v3**: automatische Datenmigration (data.json + Fotos + API-Key), kein manueller Eingriff nötig
- Monorepo-Pakete: `@nagellacke/core` (Typen, Logic, Merge-Algorithmus), `@nagellacke/sync` (5 Sync-Adapter)
- Sync-Adapter: Server (JWT), Google Drive, OneDrive, Nextcloud (WebDAV), Dropbox

### Behoben
- Export: alle Fotos werden korrekt base64-eingebettet (ArrayBuffer-Fix)

---

## [2.1.9] – 2026-05-29

### Hinzugefügt
- Statistiken: Sticker-Auswertung (nach Typ, nach Marke)
- Statistiken: Tagebuch-Auswertung (häufigste verwendete Lacke, häufigste verwendete Sticker)
- Aktive View (Nagellack / Sticker / Tagebuch / Stats) wird nach Browser-Refresh wiederhergestellt (`localStorage`)

### Behoben
- Filter-Leiste nur noch in der Nagellack-Ansicht sichtbar, nicht in anderen Tabs
- Bearbeiten von Tagebuch-Einträgen war nicht möglich

---

## [2.1.8] – 2026-05-29

### Geändert
- Tagebuch: **4 Foto-Slots** pro Eintrag (Finger rechts, Finger links, Daumen rechts, Daumen links)
- `photos`-Objekt (`{fingerRight, fingerLeft, thumbRight, thumbLeft}`) ersetzt das alte einzelne `photo`-Feld
- Rückwärtskompatibilität: alte Einträge mit `photo`-Feld werden automatisch migriert

---

## [2.1.7] – 2026-05-29

### Geändert
- **PhotoPicker** (Kamera/Galerie-Dropdown) einheitlich in PolishForm: sowohl Farbpicker-Foto als auch Flaschenfoto nutzen den gleichen Picker

---

## [2.1.6] – 2026-05-29

### Behoben
- Kamera-Input auf Android öffnete sich nicht: Foto-Inputs von `display:none` auf opacity-basiertes Hiding umgestellt (`position:absolute; width:0.1px; opacity:0`)
- `.click()` wird vor `setOpen(false)` aufgerufen — korrekte User-Gesture-Behandlung auf Android erforderlich

---

## [2.1.5] – 2026-05-29

### Hinzugefügt
- Fehler-Feedback (Toast) bei fehlgeschlagenem Foto-Upload

### Geändert
- PhotoPicker (Kamera/Galerie-Dropdown) auch in `StickerPage` und `DiaryPage` einheitlich eingesetzt
- `type="button"` auf alle expliziten Buttons in `StickerFormFields` gesetzt (verhindert unbeabsichtigtes Form-Submit)

### Behoben
- API-Schlüssel-Warnung in Sticker-Formularen fehlte

---

## [2.1.4] – 2026-05-28

### Geändert
- Sticker: Foto wird standardmäßig angezeigt (war vorher ausgeblendet)
- Farb-Editor: „Mehrfarbig"-Option hinzugefügt (Regenbogen-Gradient als visuelles Indikator)
- PolishForm: Foto-Farbpicker auf einen Button reduziert — nativer Android-Chooser öffnet sich

---

## [2.1.3] – 2026-05-28

### Behoben
- Mobile Nav-Overlap: `.header-nav` CSS-Klasse statt Inline-`marginLeft:auto`; Media-Query überschreibt auf Mobilgeräten zu voller Breite und Linksbündigkeit

---

## [2.1.2] – 2026-05-28

### Behoben
- Update-Polling: erkennt Server-Downtime via `downCount`; Fallback-Hard-Reload nach 45 Sekunden (statt lautlosem Hängen)

---

## [2.1.1] – 2026-05-28

### Geändert
- Nav-Label „Nagellack" statt „Kollektion"

### Behoben
- Mobile Nav-Layout (Header-Überlappung)
- Update-Cache-Fix: `localStorage` wird vor dem Update-Apply geleert, damit der SW sofort die neue Version lädt
- Sticker-Auswahl im Tagebuch-Formular funktioniert wieder

---

## [2.1.0] – 2026-05-28

### Hinzugefügt
- **Nail-Sticker-Inventar**: neuer Nav-Tab „Sticker"
- Felder: Name, Marke, Stil (Freitext mit Vorschlägen), Typ (6 Optionen: Full Cover, Akzent, Nail Wrap, 3D, Folie, Slider), Farben (Multi-Color-Editor, bis 10 Farben, Hex + Transparent-Option), Status, Bewertung, Foto, Notizen
- `data.stickers`-Array in `data.json` (automatische Migration älterer Daten)

---

## [2.0.0] – 2026-05-28

### Hinzugefügt
- **Flaschenfoto** pro Lack: Foto hochladen via Kamera oder Galerie; Canvas-Resize auf max. 800×600 px → Base64 → `data/photos/`
- Foto-Toggle auf der Karte: zwischen SVG-Grafik und echtem Foto umschalten (alle 4 Karten-Layouts)
- **Maniküre-Tagebuch**: neue dritte View mit Einträgen (Datum, Lacke aus Kollektion, Notizen, optionales Foto)
- Navigation auf 3 Buttons erweitert (Nagellack / Tagebuch / Statistiken)
- Backend: `POST /api/photos` (Upload) und `DELETE /api/photos/:filename` (Löschen)
- `data.manicures`-Array in `data.json`

---

## [1.9.0] – 2026-05-28

### Hinzugefügt
- **Code-Split**: `App.jsx` aufgeteilt in `themes.js`, `constants.js`, `utils.js` und 5 Komponentendateien
- **Timestamps**: `createdAt`/`updatedAt` pro Lack; neue Sortieroptionen „Neueste zuerst" / „Älteste zuerst"
- **Batch-Erweiterung**: Marke, Finish und Kategorie im Stapel-Modus setzen
- **Import-Merge-Modus**: beim Import wählbar zwischen „Ersetzen" (alles überschreiben) und „Zusammenführen" (bestehende Daten behalten)
- **PWA**: `manifest.json`, Service Worker (Cache-First-Strategie, `/api/` ausgenommen), SVG-Icons (192 + 512 px)

---

## [1.8.0] – 2026-05-27

### Hinzugefügt
- **Tastatur-Shortcuts**: `/` oder `f` für Suche, `n` für Neuer Lack, `Esc` zum Schließen
- **Theme „System"**: folgt automatisch `prefers-color-scheme: dark`
- **Duplikat-Detektor**: warnt beim Anlegen eines neuen Lacks, wenn ein Lack mit ähnlichem Farbton (±15° Hue) und gleichem Finish bereits existiert
- **Update-Check-Cache**: Ergebnis wird 10 Minuten gecacht (verhindert GitHub-Rate-Limit bei häufigem Öffnen der Einstellungen)

### Behoben
- `PolishForm`-Key-Bug: Formular zeigte beim erneuten Öffnen manchmal Werte des vorherigen Lacks

---

## [1.7.3] – 2026-05-27

### Hinzugefügt
- **Accessibility**: `aria-live`, `aria-atomic`, `aria-expanded`, `aria-pressed`, `aria-current`, `aria-label` auf allen interaktiven Elementen; Fokus-Ringe; Landmark-Elemente (`<main>`, `<nav>`, `<header>`); `htmlFor`/`id`-Verbindungen bei Labels

### Behoben
- Kontrast-Fixes in allen 6 Themes (WCAG AA erfüllt)
- Rating-Bug: Sternebewertung wurde beim Öffnen des Bearbeitungsformulars nicht korrekt vorbelegt

---

## [1.7.2] – 2026-05-27

### Hinzugefügt
- **Sternebewertung** (1–5 Sterne) pro Lack; Sortierung nach Bewertung; Top-Bewertet-Liste in den Statistiken
- Farbklick in der Statistik-Farbpalette: springt direkt zum entsprechenden Lack in der Kollektion und selektiert ihn

---

## [1.7.1] – 2026-05-27

### Geändert
- Theme-spezifische **Karten-Layouts**: Flasche (bottle), Blob, Stripe (horizontal, einspaltig), Row (Liste)
- Theme-spezifische **Filter-Layouts**: Pills, Underline, Block-Glow

---

## [1.7.0] – 2026-05-27

### Hinzugefügt
- **Theme-Switcher**: 6 vollständige Designs mit eigenen Fonts, Farb-Tokens, Border-Radii und Shadows
  - Dark Luxury (Standard), Candy Pop, Warm Vintage, Neon Nightclub, Clean White, Forest Dark
- Theme-Auswahl in `localStorage` gespeichert

---

## [1.6.2] – 2026-05-27

### Behoben
- Kamera-Button öffnet auf Mobilgeräten direkt die Rückkamera (`capture="environment"` Attribut)

---

## [1.6.1] – 2026-05-27

### Hinzugefügt
- **Foto-Farbpicker**: Bild mit Kamera aufnehmen oder aus Galerie laden, auf eine Stelle tippen → Farbe wird direkt ins Farbfeld übernommen (Canvas API `getImageData`)

---

## [1.6.0] – 2026-05-27

### Hinzugefügt
- **API-Key-Authentifizierung**: alle Schreiboperationen erfordern `X-Api-Key`-Header
- Automatische Key-Generierung beim ersten Start (`crypto.randomBytes(24)`), Datei-Mode 0o600
- **In-Memory Rate-Limiting** ohne externe Bibliothek: IP-basiert, verschiedene Limits pro Route
- **Magic-Bytes-Validierung** für Foto-Uploads (JPEG/PNG/WebP erkennbar; kein MIME-Type-Spoofing)
- **Atomic Write** für `data.json`: schreibt zuerst in `.tmp`, dann `fs.renameSync` → kein korruptes File bei Absturz

---

## [1.5.0] – 2026-05-27

### Hinzugefügt
- **Eigene Kategorien**: direkt im Bearbeitungsformular anlegen und löschen
- **Notizen**: Freitext-Feld pro Lack (Kaufdatum, Bewertung, Erinnerungen)
- **Stapelaktionen (Batch-Modus)**: mehrere Lacke gleichzeitig auswählen und Status setzen oder löschen
- **Undo**: Löschungen 5 Sekunden lang rückgängig machen
- **Export / Import**: vollständiges Backup als JSON (alle Felder)
- Erweiterte Sortieroptionen

---

## [1.4.0] – 2026-05-27

### Hinzugefügt
- **15 Finish-Typen** mit Icons: Classic, Shimmer, Glitter, Metallic, Chrome, Matte, Satin, Duochrome, Holographic, Jelly, Neon, Magnetic, Gel Look, Top Coat, Base Coat
- **36 Marken-Vorschläge** (Autocomplete im Formular)
- Dynamische Filter nach Finish und Kategorie

---

## [1.3.0] – 2026-05-27

### Hinzugefügt
- **Statistiken-Seite**: Übersicht nach Marken, Finish-Typen, Status, Kategorien und Farbpalette (nach Farbton sortiert)

---

## [1.2.0] – 2026-05-27

### Geändert
- **Multi-Brand-Support**: Marke als eigenes Feld (vorher war alles im Namensfeld)

---

## [1.1.0] – 2026-05-26

### Hinzugefügt
- **System-Log-Viewer**: `journalctl`-Ausgabe live in der App abrufbar (GET `/api/logs`)

---

## [1.0.0] – 2026-05-26

### Hinzugefügt
- Erste Version: Lacke anlegen, bearbeiten, löschen mit Name, Farbe (Hex-Picker) und Status
- Suche nach Name
- **In-App-Update-System**: GitHub-API-Check + `git pull` + `npm run build` + `systemctl restart` per Knopfdruck
- `install.sh`: Einzeilen-Installer für Debian/Ubuntu (Node.js 20, systemd-Service, Port 3000)
- Automatischer Neustart bei Absturz (`Restart=always` in systemd)
