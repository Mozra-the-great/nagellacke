# Erster Start — API-Schlüssel einrichten

Am einfachsten: die Web-App öffnen und ein Konto registrieren. Das **erste Konto wird automatisch Admin**, auch bei abgeschalteter Registrierung. Den API-Schlüssel brauchst du dann nicht.

Der Schlüssel ist der zweite Weg, zum Beispiel wenn kein Konto Admin ist. Er wird beim ersten Start erzeugt und liegt in einer Datei, die nur der Dienst und root lesen können. Im Log steht nur ihr Pfad, nie der Schlüssel selbst:

```bash
# Installation mit install.sh
sudo cat /opt/nagellacke/v3/server/data/.api_key

# Container (DATA_DIR=/data)
docker exec <container> cat /data/.api_key
```

Diesen Schlüssel in der App unter **Mehr → Admin** ins Feld „API-Schlüssel“ eintragen. Damit richtest du **einmalig** ein Admin-Konto ein (Benutzername + Passwort, mindestens 8 Zeichen); danach genügt die normale Anmeldung, und der Schlüssel wird für die Verwaltung nicht mehr gebraucht. Er wird im Browser gespeichert.

> **⚠️ Dieser Schlüssel ist ein De-facto-Root-Credential, kein normaler API-Key.**
> Er schaltet (wie ein Admin-Konto) `/api/update/apply` frei — das zieht ungeprüft den aktuellen `origin/main`,
> installiert Dependencies (inkl. `postinstall`-Skripten) und baut/startet die App neu.
> Wer den Schlüssel hat, kann effektiv beliebigen Code auf dem Server zur Ausführung
> bringen. Genauso vertraulich behandeln wie ein root-Passwort — nicht in Screenshots,
> Chats oder Tickets teilen. (#73)

## Schlüssel rotieren

Der Schlüssel läuft nicht ab. Er autorisiert `/api/update/apply` — und damit
das Ausführen beliebigen Repo-Codes auf dem Host — deshalb ist ein Leak wie ein
verlorener Shell-Zugang zu behandeln. Nach einem verlorenen Gerät, einem
geteilten Browser oder einfach turnusmäßig rotieren:

```bash
# Variante 1 — im laufenden Betrieb, mit dem aktuellen Schlüssel.
# Antwortet mit dem neuen Schlüssel; der alte ist ab sofort ungültig.
curl -X POST http://localhost:3000/api/admin/api-key/rotate \
  -H "X-Api-Key: $ALTER_SCHLUESSEL"

# Variante 2 — ohne den aktuellen Schlüssel (z. B. wenn er verloren ist).
# Erfordert Shell-Zugriff; der Server legt beim Start eine neue Datei an.
sudo rm /opt/nagellacke/v3/server/data/.api_key
sudo systemctl restart nagellacke-v3
sudo cat /opt/nagellacke/v3/server/data/.api_key
```

Danach den neuen Schlüssel in der App unter **Mehr → Admin** eintragen. Mit einem Admin-Konto rotierst du den Schlüssel im Tab **Admin → API-Schlüssel & Update → API-Schlüssel rotieren**.
Ist der Schlüssel älter als 180 Tage, weist der Server beim Start darauf hin.

---

Weiter: [Sync einrichten](sync.md) · [Datenspeicherung & Backup](datenspeicherung.md)
