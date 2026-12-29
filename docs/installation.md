# Installation & Updates

## Installation

```bash
sudo bash <(curl -fsSL https://raw.githubusercontent.com/Mozra-the-great/nagellacke/main/install.sh)
```

Benötigt **Debian/Ubuntu**. Node.js (24.11 oder neuer aus der 24er-Linie, oder ab 26) richtet das Skript bei Bedarf selbst ein. Nach der Installation erreichbar unter **http://SERVER-IP:3000**

## Update einspielen

**In der App (Admin-Konto):** Tab **Admin → API-Schlüssel & Update → Update prüfen → Update installieren** (zur Bestätigung ist das Passwort nötig). Der Server holt den aktuellen Stand von `main`, baut neu und startet sich selbst neu; den Fortschritt zeigt die App. Ohne Admin-Konto geht es auch über **Mehr → Admin** (Abschnitt für den API-Schlüssel), siehe [Erster Start](erste-schritte.md).

**Manuell:**
```bash
sudo bash /opt/nagellacke/install.sh
```

Daten bleiben dabei **immer erhalten**.

### Node.js 24 erforderlich

Server und Build brauchen **Node.js 24.11 oder neuer aus der 24er-Linie, oder Node.js ab 26**. Mit Node 24.0 bis 24.10 und mit Node 25 lassen sich die Build-Werkzeuge nicht installieren. `install.sh` erkennt eine unpassende Node-Version, stellt die NodeSource-Paketquelle auf 24.x um und aktualisiert Node; liegt danach noch eine andere Installation (nvm, `/usr/local/bin`) vor dem apt-Paket im PATH, oder ist Node 25 als Paket installiert, bricht es mit einer klaren Meldung ab. Die Daten bleiben unberührt.

**Bestehende Installation mit einer älteren Node-Version (auch 24.0 bis 24.10):** Das Update in der App bricht ab, der laufende Server bleibt dabei in Betrieb. Neuere App-Versionen prüfen das vorab im Schritt „Node.js-Version prüfen“ und ändern nichts; bis einschließlich 3.7.0 endet das Update erst im Schritt „Abhängigkeiten installieren“ mit `EBADENGINE`, und die App zeigt danach schon die neue Versionsnummer an, obwohl noch die alte läuft. In beiden Fällen einmal per Hand auf dem Server:

```bash
sudo git -C /opt/nagellacke fetch origin main
sudo git -C /opt/nagellacke reset --hard origin/main
sudo bash /opt/nagellacke/install.sh
```

Wer Node selbst verwaltet (nvm, eigenes Paket), installiert eine passende Version selbst und sorgt dafür, dass `/usr/bin/node` darauf zeigt, denn der systemd-Dienst startet genau dieses Binary.

## Container-Deployment (Docker)

`v3/Dockerfile` ist der alternative Weg für eigenständige Cloud-Hosts (so läuft
die öffentliche Instanz `nailvault.de`). Das Image enthält bewusst nur das
Build-Ergebnis, kein git und keinen Checkout — **das Update in der App
funktioniert dort nicht** und wird deshalb auch nicht angeboten. Die App zeigt
stattdessen an, dass dieses Deployment über das Image aktualisiert wird; neue
Versionen erkennt sie trotzdem.

Welche App-Version dort läuft, ist **fest gepinnt** (Release-Tag oder Commit) und wird außerhalb dieses Repos im Deployment verwaltet; ein Update ist dort eine bewusste Änderung dieses Pins, nicht ein Pull von `main`. Wer das Image selbst betreibt, baut es aus dem gewünschten Stand neu (`docker compose up -d --build`).

Die Daten liegen im Volume (`DATA_DIR=/data`) und bleiben davon unberührt.

Setzt das Deployment einen Fork ein, zeigt `NAGELLACKE_REPO=owner/repo` die
Update-Prüfung auf das richtige Repository; ohne die Variable prüft sie
`Mozra-the-great/nagellacke`.

## Nützliche Befehle

```bash
systemctl status nagellacke-v3
systemctl restart nagellacke-v3
journalctl -u nagellacke-v3 -f
```

---

Weiter: [Erster Start — API-Schlüssel einrichten](erste-schritte.md) · [Sync einrichten](sync.md)
