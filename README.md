# Calichino – Offline-Vokabeltrainer (PWA) · v1

Salvadorianisches Spanisch (Caliche), lateinamerikanische Alltagsausdrücke und unregelmäßige Verben (nur tú/usted/ustedes, **kein vos**).
Reines HTML/CSS/JS, kein Build-Schritt, keine CDNs. Läuft nach dem ersten Öffnen komplett offline.

## Struktur
```
index.html            App-Shell (Home, Session, Fertig-Bildschirm), iOS-Meta-Tags
styles.css            Dunkles, warmes Theme (Amber/Orange, keine Blau-Akzente), Safe-Area-Insets
app.js                Logik: Laden der Pakete, Stufen/Intervalle, MC, Umdrehkarten, Wischen, Vorlesen, Backup
sw.js                 Service Worker (App-Shell + alle Pakete vorab gecacht)
manifest.json         PWA-Manifest
icons/                apple-touch-icon (180), 192, 512, 512-maskable
data/index.json       Paketliste (wird erzeugt)
data/packs/*.json     Kartenpakete (werden erzeugt)
tools/src/*.txt       Quelltexte der Karten (gut lesbares Blockformat)
tools/build_packs.py  Baut + validiert data/ aus tools/src/
```
`tools/` wird nicht vom Service Worker gecacht und muss nicht mit hochgeladen werden.

## Datenformat
`data/index.json`
```json
{ "app": "calichino", "format": 1,
  "packs": [ { "id": "verben-01", "file": "packs/verben-01.json", "deck": "verben",
               "title": "Unregelmäßige Verben 1", "source": "calichino-v1", "count": 120, "rev": "a1b2c3d4" } ] }
```
Ein Paket `data/packs/<id>.json` = `{ pack, deck, title, source, cards: [...] }`. Eine Karte:
```json
{
  "id": "v-tener-indefinido-nosotros",          // stabil! Fortschritt hängt an der id
  "deck": "verben",                              // verben | wortschatz | caliche
  "term": "tuvimos", "meaning": "wir hatten",
  "verb": { "inf": "tener", "tense": "Indefinido", "person": "nosotros" },   // nur Verbkarten
  "tags": ["caliche", "derb"],                   // optional (caliche, latam, derb, vulgär, essen …)
  "rank": 2,                                     // 1 = sehr häufig/leicht … 5 = selten/schwer (aus build_packs.py)
  "anchor": { "es": "Ayer [[tuvimos]] mucha clientela.", "de": "Gestern [[hatten]] wir viel Kundschaft." },
  "alts":   [ { "es": "…[[tuvimos]]…", "de": "…[[mussten]]…" }, { "es": "…", "de": "…" } ],
  "note": "Erklärung: Gebrauch, Register, Caliche-Hinweis …",
  "mc": {
    "de_es": { "correct": "tuvimos", "near": "tenimos", "wrong": "vinimos", "wrong2": "venimos" },
    "es_de": { "correct": "hatten",  "near": "haben",   "wrong": "kamen",   "wrong2": "kommen" }
  }
}
```
- `[[…]]` markiert das Zielwort (im Satz hervorgehoben bzw. als Lücke bei DE→ES).
- `mc.de_es.correct` muss exakt dem markierten Text im spanischen Ankersatz entsprechen (wird geprüft).
- `near` = Fast-richtig-Variante (falsche Person/Zeit/Endung, Schreibfehler), `wrong` + `wrong2` = klar falsches Wort + Ähnlich-Variante davon.

## Neue Karten hinzufügen (z. B. aus dem Notizbuch)
1. Neue Datei `tools/src/notizbuch-01.txt` anlegen (Format unten) und in `PACKS` in `tools/build_packs.py` eine Zeile ergänzen, z. B.
   `('notizbuch-01', 'notizbuch-01', 'wortschatz', 'Notizbuch 1', 'notizbuch')`.
2. `python3 tools/build_packs.py` → validiert (Marker, 4 verschiedene Optionen je Richtung, keine Duplikate, kein vos) und schreibt `data/`.
3. `data/` neu hochladen. Fertig: `index.json` wird vom Service Worker *network-first* geholt, neue/geänderte Pakete
   (`?v=<rev>`) werden beim nächsten Öffnen mit Netz geladen und offline gecacht. Die App zeigt „Neu: …“.
   Nur wenn sich `index.html/styles.css/app.js/sw.js/icons` ändern, `CACHE_VERSION` in `sw.js` erhöhen.

Blockformat (`tools/src/*.txt`, Leerzeile zwischen Karten, `#` = Kommentar):
```
@ tener | Indefinido | nosotros | wir hatten        ← Verbkarte: inf | Zeit | Person | Bedeutung
ES: tuvimos ; tenimos ; vinimos ; venimos           ← richtig ; knapp daneben ; falsch ; falsch-ähnlich (für DE→ES)
DE: hatten ; haben ; kamen ; kommen                 ← dasselbe für ES→DE
S: Ayer [[tuvimos]] mucha clientela. || Gestern [[hatten]] wir viel Kundschaft.   ← 1. S = Ankersatz
S: … || …                                           ← 2–3 weitere Kontextsätze
S: … || …
T: caliche, derb                                    ← optional
N: Erklärung …

@ chivo | super, cool                               ← Wortschatz/Caliche: Begriff | Bedeutung
…
```
Die Karten-id wird aus Begriff bzw. Verb/Zeit/Person abgeleitet (`v-…`, `w-…`, `c-…`) und bleibt stabil, solange diese gleich bleiben.
Skalierung: Pakete à 100–300 Karten; ~4000 Karten ≈ 15–25 Pakete, ca. 4–6 MB JSON – unproblematisch für Cache und localStorage-Fortschritt (~60 Byte/Karte).

## Lernlogik
| Stufe | Form | nächste Wiederholung |
|---|---|---|
| 1 | Multiple Choice (Ankersatz) | in derselben Runde nochmal, dann morgen |
| 2 | Multiple Choice (Ankersatz) | +3 Tage |
| 3 | Umdrehkarte (wechselnde Kontextsätze) | +1 Woche |
| 4 | Umdrehkarte | +2 Wochen |
| 5 | Umdrehkarte | +1 Monat |
| 6 | gemeistert | +3 Monate, danach alle 6 Monate |

- Richtig / „Gewusst“ (rechts wischen, auch ohne Umdrehen) → +1 Stufe. Falsch / „Nochmal“ (links) → −1 Stufe (min. 1), fällig morgen, und in der Runde wiederholt (knapp daneben nach 2 Karten, keine Ahnung nach 4). Wiederholungen in derselben Runde ändern die Stufe nicht nochmal.
- Jede Karte hat zwei getrennt geführte Seiten mit eigener Stufe/Fälligkeit/Aussortiert-Status: **Verstehen** (ES→DE, passiv) und **Abrufen** (DE→ES, aktiv). Die Abrufen-Seite wird erst neu, wenn die Verstehen-Seite gelernt, eingestuft oder aussortiert ist (frühestens am Folgetag nach der Einführung). Verbkarten zeigen bei DE→ES Infinitiv · Zeit · Person.
- „Schnell einstufen“ und „Kenn ich sowieso / Ziemlich sicher“ wirken nur auf die Seite, die gerade gefragt wird (beim Einstufen immer Verstehen).
- Kartentypen (`type`): **Wort** (ein Begriff) oder **Wendung** (ganzer Ausdruck = Lernziel). Quelle: Zeile `Y: Wort|Wendung`, sonst automatisch (mehrere Wörter ohne Artikel → Wendung).
- Fortschritt: localStorage `calichino.state.v1`, Format v2 (`cards[id] = {p:{…}, a:{…}}`); v1-Stände werden beim Start migriert (Stufe auf beide Seiten kopiert, alte „Kenn ich sowieso“ nur auf Verstehen).
- Neue Karte: **„Kenn ich sowieso“** = für immer aussortiert (in „Aussortiert“ auf dem Home-Bildschirm wiederherstellbar), **„Ziemlich sicher“** = sofort Stufe 6 (Wiedervorlage in ~3 Monaten). Beides zählt nicht zum Tageslimit.
- **Schnell einstufen**: 40 unbekannte Karten am Stück durchwischen (Lernen / Ziemlich sicher / Kenn ich sowieso) – für den großen Wortschatz gedacht.
- Neue Karten und „Schnell einstufen“ kommen nach `rank` sortiert (leicht/häufig zuerst), gemischt über die Stapel. Ranks: Verben automatisch aus Verbhäufigkeit + Zeit, sonst Listen `RANK` in `tools/build_packs.py` (Standard 3).
- Absolute A1/A2-Basics wurden entfernt (Liste in `tools/removed-a1a2.txt`, wiederherstellbar).
- Ein „Tag“ beginnt um 03:00 Uhr. Neue Karten pro Tag: Standard 15 (Home, ±5). Neue Karten werden aus allen gewählten Stapeln gemischt.

## Speicher & Backup
Fortschritt in `localStorage` (`calichino.state.v1`). „Fortschritt sichern“ teilt/lädt eine JSON-Datei, „Sicherung laden“ ersetzt den Stand.

## Lokal testen
`python3 -m http.server 8765` im Ordner, dann `http://localhost:8765/`. (Service Worker braucht https oder localhost.)

## Veröffentlichung (GitHub Pages)
Live: https://helenav.github.io/calichino/ · Repo: https://github.com/HelenaV/calichino (Branch `main`, Root).
Update: Karten in `tools/src/` ändern → `python3 tools/build_packs.py` → `git add -A && git commit -m "…" && git push`.
Bei Änderungen an index.html/styles.css/app.js/sw.js/icons zusätzlich `CACHE_VERSION` in `sw.js` erhöhen.
`tools/` ist per `.gitignore` nicht im Repo (liegt nur auf der Box unter /workspace/calichino-app/tools).

## v1.3 – Themen, Streak, getrennte Wiederholung, Herleitung
- **Thema des Tages** (`index.json → themes`): 16 Themenblöcke mit Emoji, Titel und Grammatik-Fokus. Jede Karte hat ein `themes`-Array. Das Thema rotiert täglich; auf der Startseite lässt sich für heute ein anderes wählen (`meta.themePick`).
- **Neu und Wiederholung sind getrennt**: „Neue Karten starten“ zeigt nur neue Karten aus dem Thema (bis „Neue Karten pro Runde“, ca. 20 Min.; ist das Thema leer, wird mit anderen neuen Karten aufgefüllt). „Wiederholung starten“ zeigt nur fällige Karten.
- **Streak** (`meta.days[tag] = {n, r}`, `meta.best`): Ein Tag zählt, sobald die Runde mit neuen Karten geschafft ist. Die Wiederholung bekommt ein eigenes ✓.
- **Herleitung** (`origin`, Quelle `H:`): wörtliche Bedeutung und Bedeutungsentwicklung als Eselsbrücke. Wird nur ausgefüllt, wenn die Herleitung gut belegt ist.

## v1.4 – aufgeräumtes Design
- Karten: nur der Satz als Hauptsache. Die Stufe zeigen dezente Punkte, oben rechts sitzen ☆ (merken) und 💬 (kopiert „Frage zu: …“ in die Zwischenablage). Tippen auf den spanischen Satz liest ihn vor („Langsam“ steht unter Mehr). Multiple Choice hat 4 Kacheln im 2×2-Raster.
- Alle Kartenansichten (MC, Umdrehen, Einstufen) passen ohne Scrollen auf 390×844 und 375×667. Das prüft `tools/tests/layout.test.mjs`. Listen und Einstellungen dürfen scrollen.
- Startseite: Streak, „Heute neu“ (Thema antippen = wechseln), „Wiederholung“ und unten eine Leiste mit Einstufen · Gemerkt · Mehr.
- Karten können `tone: "ironisch"` haben (Quelle `I:`). Auf der Rückseite steht dann „😉 ironisch gemeint“.

## v1.4.1 – ruhige Antwort
- Der Satz steht immer an derselben Stelle (Kopfzeile, reservierte Ergebniszeile, Satz). Antworten oder Umdrehen ändert nur, was darunter steht.
- Nach der Antwort erscheint über dem Satz ein großes Symbol, an der Form erkennbar (gefüllter Kreis mit ✓ = richtig, Ring mit ✗ = falsch/knapp daneben), lesbar auch mit Rotfilter und wenig Helligkeit.
- Von den vier Kacheln bleibt nur die richtige (bei Fehlern zusätzlich die eigene, durchgestrichen); Übersetzung und Erklärung blenden darunter ein.
- „Begriff = Bedeutung“ entfällt, wenn es nur die markierten Satzteile wiederholt. `tools/tests/scan-all.mjs` prüft alle Karten auf 375×667.

## v1.5.0 – Lernpakete, Literatur, 32 Themen
- Lernpakete: Vokabeln, Wendungen, Konjugation, Literatur (Feld `kind`). Caliche ist kein Paket mehr, sondern ein Icon (🫓) auf echten Salvadorianismen (`caliche: true`).
- `passiveOnly`: Literatur und Fachwörter (Amt, Bank, Zeitung) sowie vulgäre Wörter werden nur Spanisch → Deutsch abgefragt.
- Themen bestehen nur aus Vokabeln und Wendungen (Konjugationskarten werden beim Bauen herausgefiltert). Neue Themen aus dem Lernheft und Grok-Chat und eigener B2-/Caliche-Wortschatz: Schnüre & Stöcke, Boden, Ausbüxen, Geben/Nehmen, Hinstellen/Wegwerfen, Zeit, Kaputt & alle, Strom & Technik, Haus & Reparaturen, Amt & Bank, Satzverbinder, Sprichwörter, Körper, Kleine Sätze, Menschen, Verben, Wäsche & Kleidung. „Was gestern passiert ist“ ist in „Zeit“ aufgegangen.
- 929 Karten. Stufenlogik und Wiederholung unverändert.
- Themenplanung für künftige Pakete: `tools/THEMEN-ROADMAP.md`.

## Quellen & Werkzeuge (`tools/`)
- `tools/src/*.txt`: Kartenquellen. `@ Begriff | Bedeutung`, dann `ES:`/`DE:` (je 4 Optionen), `S:` (Satz ES || DE, Ziel in `[[ ]]`), `N:` Notiz, optional `Y:` Typ, `R:` Rang, `H:` Herleitung, `I:` Ton, `T:` Tags (`caliche`, `latam`, `derb`, `vulgär`, `passiv`). Dateien `literatur-*.txt` sind automatisch nur passiv.
- `python3 tools/build_packs.py` baut `data/` und prüft alles (mit `--check` nur prüfen). Themen und ihre Zuordnung stehen in `THEMES` im Skript.
- `python3 tools/herleitungen.py` trägt die gepflegten Herleitungen (H:) in die Quellen ein.
- `cd tools/tests && npm install && npm test`: Browsertests (puppeteer-core, lokales Chrome, `CHROME=` für einen anderen Pfad).

## Versionen
Jedes Release ist ein Commit mit einem annotierten Tag `vX.Y.Z`. `APP_VERSION` in `app.js` und `CACHE_VERSION` in `sw.js` werden mitgezogen.
