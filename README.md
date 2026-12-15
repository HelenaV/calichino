# Calichino – Offline-Vokabeltrainer (PWA) · v1

Salvadorianisches Spanisch (Caliche), lateinamerikanische Alltagsausdrücke und unregelmäßige Verben (nur tú/usted/ustedes, **kein vos**).
Reines HTML/CSS/JS, kein Build-Schritt, keine CDNs. Läuft nach dem ersten Öffnen komplett offline.

## Struktur
```
index.html            App-Shell (Home, Session, Fertig-Bildschirm), iOS-Meta-Tags
styles.css            Dunkles, warmes Theme (Amber/Orange, keine Blau-Akzente), Safe-Area-Insets
js/app.mjs            Logik: Laden der Pakete, Stufen/Intervalle, MC, Umdrehkarten, Wischen, Vorlesen, Backup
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
- `near` = die nächste echte Falle (Nachbarwort, konkurrierende Zeitform, typischer Rechtschreibfehler). `wrong` + `wrong2` = weitere echte Fallen aus demselben Feld, nicht grammatische Varianten der richtigen Antwort und keine Platzhalter wie „(falsch)“.

## Neue Karten hinzufügen (z. B. aus dem Notizbuch)
1. Neue Datei `tools/src/notizbuch-01.txt` anlegen (Format unten) und in `PACKS` in `tools/build_packs.py` eine Zeile ergänzen, z. B.
   `('notizbuch-01', 'notizbuch-01', 'wortschatz', 'Notizbuch 1', 'notizbuch')`.
2. `python3 tools/build_packs.py` → validiert (Marker, 4 verschiedene Optionen je Richtung, keine Duplikate, kein vos) und schreibt `data/`.
3. `data/` neu hochladen. Fertig: `index.json` wird vom Service Worker *network-first* geholt, neue/geänderte Pakete
   (`?v=<rev>`) werden beim nächsten Öffnen mit Netz geladen und offline gecacht. Die App zeigt „Neu: …“.
   Nur bei Änderungen an `index.html`, `styles.css`, `js/*.mjs`, `sw.js` oder `icons/` die `CACHE_VERSION` in `sw.js` erhöhen.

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
Drei sichtbare Stufen, intern mit Schritten, damit der Abstand auch innerhalb einer Stufe wächst:

| Stufe | Schritt | nächste Wiederholung | Form |
|---|---|---|---|
| Neu | 1 | +1 Tag | Multiple Choice (Ankersatz); Wendungen Abrufen: Satzbausteine |
| Neu | 2 | +3 Tage | wie Schritt 1 |
| Festigen | 3 | +1 Woche | Umdrehkarte (wechselnde Sätze); Wendungen Abrufen: Satzbausteine |
| Festigen | 4 | +2 Wochen | wie Schritt 3 |
| Sitzt | 5 | +1 Monat | Umdrehkarte |
| Sitzt | 6 | +3 Monate | Umdrehkarte |
| Sitzt | 7 | +6 Monate, dann alle 6 Monate | Umdrehkarte |

- Richtig / „Gewusst“ (rechts wischen, auch ohne Umdrehen) → +1 Schritt. Falsch / „Nochmal“ (links) → −1 Schritt (min. 1), fällig morgen, und in der Runde wiederholt (knapp daneben nach 2 Karten, keine Ahnung nach 4). Wiederholungen in derselben Runde ändern die Stufe nicht nochmal.
- Jede Karte hat zwei getrennt geführte Seiten mit eigener Stufe/Fälligkeit/Aussortiert-Status: **Verstehen** (ES→DE, passiv) und **Abrufen** (DE→ES, aktiv). Die Abrufen-Seite wird erst neu, wenn die Verstehen-Seite gelernt, eingestuft oder aussortiert ist (frühestens am Folgetag nach der Einführung). Verbkarten zeigen bei DE→ES Infinitiv · Zeit · Person.
- „Schnell einstufen“ und „Kenn ich sowieso / Ziemlich sicher“ wirken nur auf die Seite, die gerade gefragt wird (beim Einstufen immer Verstehen).
- Kartentypen (`type`): **Wort** (ein Begriff) oder **Wendung** (ganzer Ausdruck = Lernziel). Quelle: Zeile `Y: Wort|Wendung`, sonst automatisch (mehrere Wörter ohne Artikel → Wendung).
- Fortschritt: localStorage `calichino.state.v1`, Format v3 (`cards[id] = {p:{s:Schritt 1–7,…}, a:{…}}`). Ältere Stände (und alte Sicherungen beim Laden) werden migriert: v1 → v2 (Stufe auf beide Seiten kopiert, alte „Kenn ich sowieso“ nur auf Verstehen), v2 → v3 (alte Stufe 1–6 = Schritt 1–6, Fälligkeit bleibt; die alten Intervalle waren genau diese). Eine unveränderte Kopie des alten Stands bleibt als `calichino.state.v1.backup-v2` im Gerät.
- Neue Karte: **„Kenn ich sowieso“** = für immer aussortiert (in „Aussortiert“ auf dem Home-Bildschirm wiederherstellbar), **„Ziemlich sicher“** = Anfang von „Sitzt“ (Schritt 5, Wiedervorlage in ~1 Monat). Beides zählt nicht zum Tageslimit.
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
Bei Änderungen an `index.html`, `styles.css`, `js/*.mjs`, `sw.js` oder `icons/` zusätzlich `CACHE_VERSION` in `sw.js` erhöhen.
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
- 929 Karten.
- Themenplanung für künftige Pakete: `tools/THEMEN-ROADMAP.md`.

## Quellen & Werkzeuge (`tools/`)
- `tools/src/*.txt`: Kartenquellen. `@ Begriff | Bedeutung`, dann `ES:`/`DE:` (je 4 Optionen), `S:` (Satz ES || DE, Ziel in `[[ ]]`), darunter optional `V:` (weitere richtige Fassungen des markierten Teils, mit `;` getrennt, ersetzen den Text zwischen `[[ ]]`) und `B:` (zusätzlicher langer Satz nur für den Satzbau, 6–10 Kacheln, ebenfalls mit `V:`), `N:` Notiz, optional `Y:` Typ, `R:` Rang, `H:` Herleitung, `I:` Ton, `T:` Tags (`caliche`, `latam`, `derb`, `vulgär`, `passiv`). Dateien `literatur-*.txt` sind automatisch nur passiv.
- `python3 tools/build_packs.py` baut `data/` und prüft alles (mit `--check` nur prüfen). Themen und ihre Zuordnung stehen in `THEMES` im Skript.
- `python3 tools/herleitungen.py` trägt die gepflegten Herleitungen (H:) in die Quellen ein.
- `cd tools/tests && npm install && npm test`: Browsertests (puppeteer-core, lokales Chrome, `CHROME=` für einen anderen Pfad). `log.test.mjs` prüft das Nutzungs-Log.
- `python3 tools/analyze_log.py calichino-log-YYYY-MM-DD.json`: wertet ein exportiertes Nutzungs-Log aus (Trefferquote je Thema, langsamste und häufig falsche Karten, typische Fehler wie Zeitform oder ll/y/l, Nutzung nach Tag und Uhrzeit, Abbrüche). Das Log bleibt auf dem iPhone und wird nie von selbst verschickt; der Export liegt unter Mehr → Log exportieren.
- `python3 tools/es_stress.py`: Silben und Betonung im Spanischen; prüft, ob zwei Schreibweisen gleich klingen (dio/dió ja, dío/dio nein). Der Lint in `lint_distractors.py` verbietet gleich klingende Akzent-Varianten als falsche Option.

## Versionen
Jedes Release ist ein Commit mit einem annotierten Tag `vX.Y.Z`. `APP_VERSION` in `js/version.mjs` und `CACHE_VERSION` in `sw.js` werden mitgezogen.

## v1.12.26 – Umbau Schritt 1–3 (ohne sichtbare Änderung)
- Charakterisierungstests (Lerntag ab 03:00, Planer, Speichern, Sichern/Laden), Offline-Test und Test, dass `sw.js` alle Module cacht.
- App als ES-Module: `js/main.mjs` (Einstieg), `js/app.mjs`, `js/version.mjs`.
- `js/storage/`: Fortschritt laden/speichern und Sicherungen. Unlesbarer Fortschritt wird als `calichino.state.v1.recovery-<Zeit>` aufbewahrt statt überschrieben, vor einem Import bleibt `calichino.state.v1.before-import`, ein fehlgeschlagener Import meldet sich und ändert nichts.

## v1.12.23 – Korrekturen aus dem Testen

- **Inhalt:** sin querer (por accidente gilt auch), ¿qué le damos?, receta (falsche Notiz entfernt), consulta = Arzttermin (cita gilt auch), estoy rendida (völlig erschöpft, Notiz „stärker als estar cansado“), derecho statt todo recto (directo und todo recto gelten auch), „Nimm, hier ist dein Stück Kuchen“ (ten = nimm), ver/Indefinido („Nunca vi tanta lluvia como esa tarde de tormenta“, deutsches Perfekt „habe … gesehen“ als Antwort, he visto gilt auch), motorista als Hauptwort (conductor gilt auch), Pedo-Witz aus den Notizen, echar-Hinweise bei puse/poner, la candela in „Mi estilo de vida“ entfernt (la vela bleibt in Lumbre, das Thema hat 30 Karten).
- **Futuro:** Präsens und ir a + Infinitiv gelten als richtig, wo sie den Sinn nicht ändern. Auf den Vermutungskarten (ser, querer, saber, venir, caber, haber) zählt das Präsens nicht, die Notiz erklärt kurz warum („Vermutung → Futur“); die Vermutungssätze („¿Será que va a llover hoy?“, „Tú sabrás lo que haces“) sind wieder drin. Andere Futuro-Sätze sind Zusagen oder Ankündigungen.
- **Glossen:** vier Karten mit einer kurzen Wortzeile (la pala, el aventón, estar regalado, la horneada).
- **Fehler:** Antwortseite zeigt nach Zurück/Vor immer den vollständigen Satz und „Weiter“ (`answer-navigation.test.mjs`).
- **Prüfung:** neuer Lint `lint_synonym_traps.py` (ein auf einer Karte gültiges Wort ist nie Falle auf einer anderen); neuer `ID:`-Eintrag in den Quellen hält Karten-IDs stabil, wenn eine Überschrift sich ändert.

## v1.12.22 – Thema „Mi estilo de vida“ und Karte 21

- **Neues Thema „Mi estilo de vida“** (🌞, 30 Karten, `tools/src/themen-vida.txt`): wenig Kunstlicht und Bildschirme am Abend, Morgensonne, Sonnenbaden und Bräune, Barfußlaufen, Strahlung und Funkmasten. Wort- und Wendungskarten sind getrennt; alle Wendungen haben eine wörtlich-Zeile. Einige Sätze spielen am Marktstand.
- Vokabeln u. a.: la antena, la antena de celular, la torre de telefonía, la radiación, los campos electromagnéticos, poner el celular en modo avión, el cable de red (auch cable Ethernet), el wifi, tomar el sol, asolearse, caminar descalza sobre la tierra, la grama, bien bronceada / bien quemada (Kompliment gegen Sonnenbrand), ¡ya está bien grandecito!. *Chuña* bleibt die eine Caliche-Karte und kommt nur als Kontext im Satz bei „la grama“ vor.
- **Karte 21** (`antes de llamarla`): der Satz mit doppeltem Objekt ist ersetzt durch „Mi tía no contesta; para llamarla uso el teléfono de la tienda.“
- Test: `tools/tests/v1122.test.mjs`.

## v1.12.21 – Objektpronomen (lo/la/le, Stellung, se lo), „Usted: le“ und chuña

- **Neue Pakete unter „Modi“:** **Objektpronomen** (31 Satzkarten, nur Deutsch→Spanisch, 6 Einführungsseiten) und **Usted: le** (7 belegte höfliche Wendungen, 2 Einführungsseiten). Quellen: `tools/src/modo-pronomen.txt`, `tools/src/modo-ustedle.txt`.
- **Inhalt Objektpronomen:** direkt (la veo, lo visito, los invito, las espero) gegen indirekt (le hablo, le digo, le doy …); Verben mit anderem Fall als im Deutschen (ayudar → la ayudo, escuchar → lo escucho, llamar → la llamo, preguntar → le pregunto, pedir → le pido, gustar → le gusta); Stellung (la puedo llamar = puedo llamarla; angehängt: antes de llamarla, dámela; davor: no me lo digas); se lo (se lo doy, se la mando, se los presto, díselo); usted als direktes Objekt: verla / verlo, la conozco. Mittelamerikanischer Gebrauch, kein Leísmo.
- **Usted: le:** ¿Le ayudo?, No le quiero molestar, Le espero aquí, Le llamo mañana, Le saludo, Le acompaño, Le atiendo. Auf diesen Karten zählt auch lo/la (`OK:`); die Notiz sagt, dass le höflicher klingt.
- **Beide Wortstellungen:** Positionskarten akzeptieren beide per `OK:` (Mehrfachwahl), im Satzbau-Modus per `V:`-Varianten. Dafür darf der Satzbau jetzt auch bei Karten mit `OK:` laufen, wenn jeder Satz die andere Form als `V:` führt (Kartenfeld `bv`).
- Modo-Karten erscheinen nie in den allgemeinen Neu-/Wiederholungsrunden und nicht im Einstufungstest.
- **Caliche:** neue Vokabelkarte `chuña` (barfuß; Adjektiv, El Salvador/Honduras).
- Test: `tools/tests/v1121.test.mjs`; `scan-all.mjs` überspringt Karten ohne Spanisch→Deutsch-Seite.

## v1.12.20 – schlanke Konjugations-Antwort, Zurück zur Frage, wörtlich geprüft, Nacken/Hals

- **Konjugation, Antwortseite:** Urteil · großer deutscher Satz · kleiner spanischer Satz · eine Zeile `Infinitiv · Zeit` (z. B. `poder · futuro`) · die fünf Formen in einer Reihe wie ein Gedicht (yo, tú, él, nosotros, ellos), ohne Pronomen und ohne Tabellenüberschrift; die gefragte Form ist dezent hervorgehoben. Die Glosse („podremos = wir werden können") entfällt. Imperativ: tú, usted, nosotros, ustedes in einer Reihe, der verneinte Imperativ mit „no …". „Im Wechsel" behält die Signalzeile.
- **Zeit-Hinweise** (gleicher Satz auf allen Karten einer Zeit, z. B. „Fürs Zukünftige sagt man im Alltag oft das Präsens …") erscheinen nur bei den ersten zwei Begegnungen mit dieser Zeit (Zähler pro Zeit in `localStorage`, Schlüssel `calichino.tenseNotes`). Kartenspezifische Regeln („Stamm vom yo …") bleiben immer sichtbar.
- **Zurück:** auf einer Antwortseite zeigt der erste Druck dieselbe Karte als Frage (nur Ansicht: Optionen in Originalreihenfolge, deine Wahl und die richtige Antwort markiert; bei Satzbau dein gebauter Satz, bei Signalwörter deine Auswahl). Es wird nichts neu gewertet, kein Antwort-Log, kein SRS-Eintrag. „Weiter" führt zur Antwortseite zurück; der zweite Druck geht zur vorigen Karte.
- **Wörtlich:** alle ~350 „wörtlich"-Zeilen geprüft; falsche Bedeutungen, Wortarten, Zeitenangaben und erzwungene Wörtlichkeit korrigiert, wo unsicher vereinfacht oder „Herkunft unsicher".
- **Startseite:** passt wieder auf 375×667 ohne Scrollen, auch wenn die Zahl bei „Gemerkt“ angezeigt wird. Der Modi-Knopf („Subjuntivo · Imperativo · Condicional“) sitzt jetzt in einer schmalen Zeile mit Trennlinie im Konjugations-Block; der Zähler steht neben „Gemerkt“ statt darunter.
- **Körperteile:** `el cuello` = der Nacken (der Hals wird akzeptiert), Notiz zu la garganta; `el estómago` mit Hinweis auf „Bauch".
- Tests: `tools/tests/v1120.test.mjs` (neu), `conj.test.mjs` und `v19.test.mjs` angepasst.

## v1.12.19 – Modi: Einführung und Pakete für Subjuntivo, Imperativo, Condicional, Signalwörter und Im Wechsel

- **Neu (Wunsch der Lernerin, 9. Dez.):** Unter dem Konjugationsblock auf der Startseite gibt es den Einstieg **„Subjuntivo · Imperativo · Condicional ›“**. Er öffnet die Seite **Modi** mit fünf eigenen Konjugationspaketen, in dieser Reihenfolge:
  1. **Subjuntivo** (30 Karten: regelmäßige Verben zuerst, dann ser, ir, estar, tener, hacer …)
  2. **Signalwörter Subjuntivo** (30 Karten, neuer Kartentyp)
  3. **Imperativo** (30 Karten: regelmäßig bejaht → regelmäßig verneint → unregelmäßig bejaht → unregelmäßig verneint)
  4. **Condicional** (30 Karten: regelmäßig → Stämme tendr-, har-, dir-, podr-, saldr-, pondr-, vendr-, querr-, sabr-, habr-)
  5. **Im Wechsel** (30 Karten, die alle drei Formen mischen)
- **Einführung:** Jedes Paket hat eine kurze, geblätterte Einführung auf Deutsch (Subjuntivo, Imperativo, Condicional je 4 Seiten: wozu, Auslöser bzw. Bildung, Beispiele; Signalwörter 2 Seiten mit den Auslöser-Gruppen; Im Wechsel 1 Seite). Sie erscheint automatisch beim ersten Öffnen eines Pakets und lässt sich danach über den Knopf **Intro** in der Paketzeile wieder öffnen. Jede Seite passt bei 375×667 ohne Scrollen.
- **Signalwörter Subjuntivo (neuer Kartentyp):** Vier kurze Sätze, das Verb steht als Infinitiv in einer Lücke. Man tippt jeden Satz an, der den Subjuntivo braucht, und bestätigt mit **Prüfen**. Meist brauchen 2 von 4 ihn, manchmal 1 oder 3. Die Auflösung zeigt zu jedem Satz das Signalwort, ob er den Subjuntivo braucht, und einen kurzen Grund. Ganz richtig = bestanden; genau ein Satz falsch = „Fast richtig“ (bestanden, halber Abstand bis zur nächsten Wiederholung); mehr = falsch.
- **Im Wechsel:** Jeder Satz macht durch sein Signal genau eine der drei Formen richtig (z. B. *quiere que*, *¡…!*, *si + tuviera*). Die Optionen sind dasselbe Verb in den konkurrierenden Formen, immer auch der Indikativ Präsens. Die Auflösung nennt die Form und das Signal im Satz („Signal **quiere que** · Wunsch … → **Subjuntivo**“).
- **Altes Konjugationspaket:** Die 40 Karten mit Subjuntivo, Imperativo und Condicional sind aus `tools/src/verben-01.txt` in die neuen Pakete umgezogen und behalten ihre IDs (z. B. `v-ser-subjuntivo-el-ella`), der Lernfortschritt bleibt also erhalten. Der allgemeine Konjugationsblock bietet keine neuen Formen dieser drei Modi mehr an, seine Wiederholungen enthalten aber weiterhin alle fälligen Verbformen und Signalwörter-Karten. Neue IDs: `vw-…` (Im Wechsel), `g-…` (Signalwörter).
- **Gleiche Person in allen Optionen:** In den Modi-Paketen sind alle vier Optionen Formen desselben Verbs in derselben Person (z. B. *gustaría / gustará / gustaba / gusta*). Neuer Test `tools/tests/lint_person.py`.
- **Tabelle:** Verneinter Imperativ hat eine eigene Tabelle „Imperativo negativo“ (no + Subjuntivo: no toques / no toque / no toquemos / no toquen).
- **„wörtlich“-Zeile bei Wendungen:** Auf der Auflösung jeder Wendungs-/Redewendungs-Karte, deren Teile nicht von selbst durchsichtig sind, steht eine kurze Zeile *wörtlich: ni = nicht einmal · modo (Nomen) = Art, Weise → „nicht mal eine Weise“*: Wortart und Grundbedeutung der Schlüsselwörter (Verb mit Infinitiv, Nomen, Adjektiv, Präposition …), dann die wörtliche Lesung. Ist die Herkunft unklar oder nur Volksetymologie, steht dort „Herkunft unsicher“, nichts wird erfunden. Die Zeilen liegen in `tools/src/woertlich.txt` (`karten-id | Text`; `karten-id | =` = wörtlich schon durchsichtig oder reine Grammatik; Karten mit eigener Herleitung `H:` brauchen keine Zeile) und werden von `build_packs.py` in das Feld `lit` der Karte eingebaut. Der Build bricht ab, wenn eine Wendungs-Karte weder Zeile noch `=` noch Herleitung hat; `tools/tests/lint_woertlich.py` prüft dasselbe. Der Anpassungsschritt (`fitKonjAnswer`) gilt jetzt auch für Seiten mit wörtlich-Zeile oder Herleitung.
- **Tests:** `tools/tests/modos.test.mjs` (Pakete, Reihenfolge, Tabellen, Einführung, Signalwörter-Bewertung, Fortschritt umgezogener Karten) und `tools/tests/lint_modos.py`; `scan-all.mjs` prüft zusätzlich alle Einführungsseiten und die 30 Signalwörter-Karten.

## v1.12.18 – Konjugations-Auflösungen ohne Überlauf

- **Behoben:** 4 Konjugations-Auflösungen (ser Indefinido él/ella, tener Futuro tú, poder/salir Futuro nosotros) liefen bei 375×667 um 4–18 px über den Antwortbereich, wenn drei Antwortkacheln stehen blieben (falscher Griff plus zwei richtige). Die Schrift-Stufen des Anpassungsschritts (`fitKonjAnswer`) endeten bei 11 px für Notiz und Tabellenformen und reichten dann nicht mehr.
- **Allgemein gelöst:** Nach den Schrift-Stufen folgen zwei „enge“ Stufen (`ktight`, `ktight2`), die nur Abstände im Antwortbereich verkleinern (Innenabstand oben, Abstände von Begriffszeile, Notiz, Tabelle, Verwandten-Zeile, Reihenabstand der Tabelle). Die Schriftgrößen bleiben wie bisher (Formen mindestens 11 px). Die ganze Tabelle mit markierter Form bleibt erhalten, keine neue Farbe, kein Scrollen.

## v1.12.17 – Automatischer Log-Upload auf wangenrot.de

- **Neu:** Die App schickt ihr Nutzungs-Log automatisch an den eigenen Webspace der Besitzerin (`POST https://wangenrot.de/calichino/api/log.php`, nur an diese Adresse, nirgends sonst). Nur wenn online, höchstens ein erfolgreicher Upload pro lokalem Tag, und nur Einträge, die neuer sind als der letzte erfolgreiche Upload.
- **Auslöser:** App-Start, das `online`-Ereignis und `visibilitychange` → sichtbar (jeweils 1,5 s verzögert, ohne die Oberfläche zu blockieren). Alle Auslöser laufen durch dieselbe Prüfung: online, heute noch kein erfolgreicher Upload, keine 429-Sperre.
- **Hochwassermarke:** Gespeichert in `localStorage` (`calichino.log.uploaded`, mit Speichermodus). Sie wird nur nach HTTP 201 weitergesetzt, jedes Stück für sich. IndexedDB nummeriert die Einträge über seinen Schlüssel; der localStorage-Ersatz bekommt dieselbe Nummerierung (`k`).
- **Stückelung:** Der Body bleibt höchstens 400 KB (Servergrenze 512 KB); große Logs werden in Stücke geteilt, die Reihenfolge bleibt erhalten.
- **Fehler:** still. Netzwerkfehler → beim nächsten Online-Sein erneut; 429 → `Retry-After` wird beachtet (mindestens 60 s), nie sofort erneut; andere Fehler → beim nächsten Auslöser. Keine Meldung in der Oberfläche.
- **Body:** `{app_version, device_id, sent_at, entries}`. `device_id` ist eine `crypto.randomUUID()`, einmal erzeugt und in `localStorage` gespeichert; `entries` sind die Log-Ereignisse ohne das interne Feld `k`.
- **Nur auf der Live-Adresse:** Gesendet wird nur, wenn die Seite unter `https://helenav.github.io` läuft (nur dieser Origin ist beim Server erlaubt); auf localhost und in Tests wird nichts gesendet.
- **Service Worker:** bearbeitet nur GET-Anfragen der eigenen Herkunft, der POST wird weder abgefangen noch gespeichert.
- **Test `tools/tests/upload.test.mjs`** (in `npm test`, `fetch` ist nachgebaut, nichts verlässt den Rechner): Payload-Zuordnung, Stückelung, Hochwassermarke, Tagesgrenze, 429, Netzfehler, offline.

## v1.12.16 – Verwandten-Zeilen und neue Karten „Synonyme finden“

- **Neu (Wunsch der Lernerin, 7./8. Dez.):** Ähnliche Ausdrücke sind jetzt einmal für das ganze Deck erfasst, in `tools/src/synonyme.txt`: 36 Gruppen (es decir / o sea, ahora / ahorita, dinero / pisto / plata, trabajo / chamba, niño / cipote / bicho, tener ganas de / querer, enojado / bravo / enojón, ¿qué onda? / ¿qué tal? …). Jedes Mitglied hat eine kurze deutsche Nuance (neutral vs. Caliche, gesprochen vs. schriftlich, jung vs. älter, Beiklang) und, wenn es eine Karte hat, die Karten-id. Nur echter salvadorianischer oder lateinamerikanischer Gebrauch.
- **Verwandten-Zeile:** Auf der Auflösung jeder Karte, deren Ziel zu einer Gruppe gehört (53 Karten), steht unter der Notiz eine kurze Zeile „≈ o sea · locker, gesprochen“. Genannt wird der häufigste Verwandte (das erste andere Mitglied der Gruppe). Gruppen mit zwei Karten verweisen gegenseitig aufeinander; in größeren Gruppen verweist die Karte des Verwandten wieder in dieselbe Gruppe. Die Zeile steht nach der Notiz (auch bei langen Notizen nur eine kurze Zeile) und in der Satzbau-Auflösung. Alles wird beim Bauen in `card.sib` geschrieben, die App rät nichts.
- **Neuer Kartentyp „Synonyme finden“ (Stapel „≈ Synonyme“, 33 Karten, nur Verstehen-Seite):** Oben der deutsche Ausdruck (z. B. „Geld“), darunter 4–6 spanische Kacheln, 1–3 passen. Mehrfachauswahl (Kachel antippen = an/aus, orange umrandet, kein Blau), dann „Prüfen“. Alles richtig und nichts falsch = **Richtig**; eine fehlt oder eine zu viel = **Fast richtig!** (wie im Satzbau: zählt als bestanden, nächster Abstand halb so lang, kein Fehlversuch); schlechter = **Falsch** (zurück, kommt in der Sitzung wieder). Die Auflösung listet jeden passenden Ausdruck mit seiner Nuance, eine vergessene Kachel als „fehlte“, falsche Griffe kurz durchgestrichen. Kacheln sind kleingeschrieben und ohne Satzzeichen, nur ¿? und ¡! bleiben. Fallen sind Ausdrücke mit ähnlichem Klang oder gleichem Thema (z. B. pista, moneda, precio zu „Geld“), nie echte Synonyme: `build_packs.py` prüft sie gegen die Gruppen.
- **Einbindung:** Neue Karten, Wiederholung, Serie, Statistik und Log wie bei den anderen Stapeln (Log: `cardType: Synonyme`, `verdict`, `missed`, `extra`). Stapel-Chip „≈ Synonyme“ auf dem Startbildschirm (wird bei bestehenden Ständen automatisch eingeschaltet). Der Einstufungstest nimmt sie nicht.
- **Quellformat `synonyme.txt`:** `== gruppen-id | deutsche Bedeutung`, darunter je Mitglied `Ausdruck | Nuance (≤ 44 Zeichen) | Karten-id oder -`. Karten: `@@ deutscher Ausdruck | gruppen-id`, `FIT: …` (1–3 Mitglieder, mit `;` getrennt), `X: …` (Fallen). Ausgabe: `data/packs/synonyme-01.json` und `data/synonyme.json` (nur für Tests).
- **Tests:** neuer `tools/tests/synonym.test.mjs` (in `npm test`): alle Karten-ids der Mitglieder existieren, Gruppen ≥ 2 Mitglieder, Verwandten-Zeilen stimmen und sind gegenseitig, Karten haben 1–3 passende und 4–6 Kacheln, keine Doppelten, keine echten Synonyme unter den Fallen, Bewertung (alles richtig, eine fehlt, eine zu viel, schlechter), Planung (7 statt 14 Tage), Neu-Sitzung, Pfeil zurück, Stapel-Chip, Verwandten-Zeile auf der Auflösung. `scan-syn.mjs` prüft Frage- und Auflösungsseiten aller Synonym-Karten (264 Seiten, 0 Überläufe bei 375×667); `ONLY=… node scan-all.mjs` für die 53 Karten mit Verwandten-Zeile (0 Überläufe), `scan-builder.mjs` weiterhin 0.

## v1.12.15 – Nachsichtigerer Satzbau: Varianten, „Fast richtig!“, längere Sätze

- **Neu (Wunsch der Lernerin, 8. Dez.):** Beim Satzbauen zählen jetzt mehrere natürliche Fassungen als richtig, und wer nur eine Kleinigkeit falsch macht, bekommt „Fast richtig!“ statt „Falsch“. Alles ist Daten plus feste Regeln, keine KI auf dem Handy.
- **Varianten (`V:`):** Unter einem `S:`- oder `B:`-Satz stehen weitere richtige Fassungen des markierten Teils, z. B. `Acabo de verlo` zu `Lo acabo de ver`, `anda de mal humor` zu `está de mal humor`, `¡Qué día tan aburrido!` zu `¡Qué día más aburrido!`, optionales `yo`/`tú`, `por favor, en efectivo`, `muy` statt `bien`. `build_packs.py` prüft: keine Wiederholung einer Fassung, höchstens 3 Varianten, höchstens 2 neue Wörter gegenüber der Hauptfassung, höchstens 12 Kacheln, kein vos, gleiche Groß-/Kleinschreibung wie die Markierung. Die Kachelreihe enthält automatisch alle Wörter, die irgendeine Fassung braucht (Test: jede Variante ist aus den Kacheln baubar). Die Lösung zeigt die Hauptfassung; hat sie eine Variante gebaut, steht darunter „Auch richtig: …“.
- **„Fast richtig!“:** Vergleich Wort für Wort (klein, ohne Satzzeichen) mit der nächsten erlaubten Fassung. Abstand genau 1 (eine falsche, fehlende oder überzählige Kachel, oder zwei Nachbarn vertauscht) ergibt „Fast richtig!“ in warmem Orange (kein Rot, kein Blau). Ihr Satz bleibt stehen, die abweichende Stelle ist orange markiert (fehlendes Wort: gestrichelte Lücke), darüber eine kurze Zeile („Hier fehlt ein Wort“ …), darunter der richtige Satz. Abstand 0 = Richtig, ab 2 = Falsch wie bisher. Bei Zielen mit nur 1–2 Kacheln gibt es kein „Fast richtig“ (dort wäre jeder Fehler „fast“).
- **Planung:** „Fast richtig“ gilt als bestanden (Stufe +1, Runde und Serie zählen, kommt in dieser Sitzung nicht zurück, Statistik „richtig“), aber der nächste Abstand ist halb so lang wie bei einer sauberen Antwort (Stufe 3→4: 7 statt 14 Tage; mindestens 1 Tag). Es zählt nicht als Fehlversuch. Im Log: `verdict: almost`, `variant`.
- **Wie Schwierigkeit beim Satzbau funktioniert (Befund):** Der Satzbau erscheint nur bei Wendungen in Wiederholungen auf Stufe 1–4 (Neu/Festigen); darüber sind es Umdreh-Karten. Bisher wählte er den Satz nur reihum nach Wiederholungszähler, nie nach Stufe; fast alle Bauziele waren 1–4 Kacheln lang (216 Sätze: 1, 544: 2, 414: 3, 197: 4, nur 19 mit 5 oder mehr).
- **Länge jetzt nach Stufe:** Stufe 1–2 (bei schweren Karten, Rang 4–5, ab Stufe 2 schon die längere) nehmen die kurzen Sätze der Karte. Ab Stufe 3 gilt: hat die Karte einen langen `B:`-Satz, kommt der (6–10 Kacheln, ganze Satzteile); sonst der Satz mit dem längsten Bauziel. 22 neue lange Sätze auf vorhandenen Karten (Vokabeln und Wendungen aus dem Bestand, nur für den Satzbau; sie erscheinen nicht als Lückensatz).
- **Tests:** neuer `tools/tests/forgiving.test.mjs` (in `npm test`): Varianten richtig, Fehlerarten falsche/fehlende/überzählige Kachel und Nachbartausch → „Fast richtig“ mit markierter Stelle, Abstand 2 → Falsch, kurze Ziele ohne „fast“, Planung (7 Tage statt 14, kein Fehlversuch, keine Wiederholung), Farbe nicht blau, Länge nach Stufe, jede Variante baubar, 10-Kacheln-Sätze ohne Scrollen, Pfeil zurück. `scan-builder.mjs` prüft jetzt kurze und lange Sätze, alle „Fast richtig“-Ergebnisse und alle „Auch richtig“-Ergebnisse bei 375×667 (Ergebnis: 0 Überläufe).
- Einmalskript der Inhalte: `tools/content/add_variants_1_12_15.py`.

## v1.12.14 – Ganze Konjugationstabelle auf der Konjugations-Auflösung

- **Neu (Wunsch der Lernerin, 8. Dez.):** Auf der Auflösungsseite jeder Konjugationskarte steht ganz unten die vollständige Konjugation dieses Verbs in dieser Zeit: yo, tú, él/ella/usted, nosotros, ellos/ustedes (kein vos, kein vosotros). Die abgefragte Form ist orange markiert. Beispiel *querer · Futuro*: yo querré, tú querrás, **él/ella/usted querrá**, nosotros querremos, ellos/ustedes querrán.
- **Imperativo:** vier Felder tú, usted, nosotros, ustedes; yo entfällt (es gibt keinen yo-Imperativ).
- **Angeheftete Pronomen:** Steht in der Karte eine Form mit Pronomen (dígame, deme), zeigt das markierte Feld beide: „diga / dígame“, „dé / deme“.
- **Erzeugung beim Bauen:** `tools/conj_tables.py`, aufgerufen von `tools/build_packs.py`, schreibt `verb.table` in die Daten. Die App rät nichts zur Laufzeit. Ein regelbasierter Konjugator (regelmäßig, Stammwechsel, orthografische Wechsel, starke Indefinido-Stämme, Futurstämme) wird durch von Hand geschriebene Paradigmen für alle 32 Verben des Konjugationspakets überschrieben. Reflexive Verben bekommen ihre Pronomen (me levanto …, levántate, levantémonos); auch „irse“ wird als reflexiv erkannt.
- **Layout ohne Scrollen (375×667):** Die Zeile „Futuro: zukünftige Handlung …“ ist bei Konjugationskarten nicht mehr separat, sondern die kleine graue Überschrift der Tabelle („Futuro – zukünftige Handlung oder Vermutung“). Die Tabelle ist ein Raster mit 3 Spalten × 2 Reihen; in jedem Feld steht das Pronomen klein und grau über der Form (Form ~13 px, Pronomen ~10 px). Reicht das nicht, verkleinert ein Anpassungsschritt nur auf Konjugations-Auflösungen die Schrift von Notizen und Tabelle stufenweise (Formen bis mindestens 11 px); die großen Sätze bleiben unverändert. Der Hinweis „Update geladen“ ist ein `position:fixed`-Toast, der nach 2,6 s verschwindet; er liegt über dem Inhalt und verschiebt nichts.
- **Test `tools/tests/conj.test.mjs`** (in `npm test`): alle 103 Konjugationskarten haben eine Tabelle mit den richtigen Reihen, die Antwort steht im markierten Feld, 18 gespeicherte Tabellen stimmen mit von Hand geprüften unregelmäßigen Formen überein, die Tabelle ist der letzte Block, und alle 103 Auflösungen passen bei 375×667 ohne Scrollen.

## v1.12.13 – Sprichwörter auf Bedeutungsebene

- **Neu (Lernerin):** Im Thema 📜 Sprichwörter (30 Karten) ist jetzt das **ganze** Sprichwort im spanischen Satz markiert. Die vier Optionen sind deutsche Bedeutungen oder deutsche Entsprechungen (z. B. „Jeder hat so seine Marotte“, „Besser spät als nie“). Die drei Fallen sind plausible oder lustige Fehldeutungen, meist andere echte deutsche Sprichwörter. Wort-für-Wort-Übersetzungen werden nicht mehr abgefragt.
- **Nur ES→DE:** Die Karten sind mit `T: passiv` markiert, die spanischen Optionen (ES:) sind entfernt. Damit gibt es keine Wortkacheln und keine Abrufen-Seite mehr für dieses Thema.
- **Notizen:** kurz auf Deutsch, was das Sprichwort bedeutet und wie/wann man es sagt (ermutigend, tröstend, scherzhaft, vorwurfsvoll …), plus die wörtliche Lesart, wo sie hilft. „Lo que no mata, engorda“: scherzhafte, ermutigende Ausrede, etwas trotzdem zu essen; die Kennzeichnung „ironisch“ ist entfernt.
- **Linter:** `lint_distractors.py` überspringt für das Thema refranes die Prüfung auf Längen-Ausreißer (ganze Sprichwörter sind naturgemäß unterschiedlich lang).

- **Satzbau-Kacheln (Lernerin):** Alle Kacheln, auch die Fallen, sind kleingeschrieben und ohne Satzzeichen (¿ ? ¡ ! , . ; : und Anführungszeichen). Großschreibung und Satzzeichen verrieten sonst Anfang und Ende. Geprüft wird der normalisierte Text in der richtigen Reihenfolge; welche von zwei gleichen Kacheln benutzt wird, spielt keine Rolle. Die Auflösung zeigt den Satz danach richtig geschrieben.
- **Feste Frage-/Ausrufezeichen (Lernerin):** Steht direkt am zu bauenden Teil ein ¿ / ¡ bzw. ? / !, bleibt es als feste Klammer im Antwortfeld stehen, und die Kacheln kommen dazwischen.
- **Fehler „no me hace caso“ (Lernerin):** Der Satzbau verglich die Kacheln mit dem **ganzen** spanischen Satz und bot alle Satzwörter als Kacheln an, obwohl nur „no me hace caso“ markiert war. Die Vermutung der Lernerin stimmte. Jetzt gilt: Gebaut wird genau der markierte spanische Teil. Der Rest des spanischen Satzes steht als fester Text in normaler Schreibweise vor bzw. nach dem Kachel-Platz, z. B. „Le digo que se ponga un suéter pero [ no me hace caso ]“ (Kommas und Punkte erst in der Auflösung). Fallen-Kacheln wiederholen keine Wörter, die schon als fester Kontext dastehen.
- **Markierungen zusammengeführt:** 14 spanische Sätze hatten zwei getrennte Markierungen; sie sind jetzt eine zusammenhängende Markierung, damit das Bauziel eindeutig ist. Bei „¿De quién es la culpa?“ war nur „Wessen Schuld“ markiert, jetzt der ganze deutsche Satz.
- **Neuer Test `tools/tests/builder.test.mjs`:** Kacheln kleingeschrieben/ohne Satzzeichen, Bauziel = markierter Teil, doppelte Kacheln zählen, ¿/¡-Klammern, Abgleich ganze/teilweise Markierung DE↔ES über alle 1440 Satzbau-Sätze, plus die Karte der Lernerin „e-hacer-caso“ in der Oberfläche.

## v1.12.12 – Fallen aus Sicht der Lernenden, Häkchen nach jeder Wiederholung

- **Fallen-Prinzip (Lernerin):** Eine Falle ist das, was jemand rät, der das spanische Wort noch nicht kennt – aus dem Satz, dem Klang oder dem Thema. Sie passt zur Situation, ist aber kein Synonym, keine Unterart und kein Nachbar, den nur jemand wählt, der das Wort schon kennt (also nicht „Schnauze“ für *nariz*, nicht „Schädel“ für *cabeza*). Fallen aus derselben Kategorie sind gut, wenn sie wirklich ein anderes Wort sind (z. B. *tos*: Schnupfen, Schluckauf, Schwindel). Absurde Fallen, die niemand raten würde (Hut für Bart, Brot für Fass), machen die Karte zu leicht und wurden ersetzt.
- **Überarbeitet:** u. a. Körper, Werkzeug, Behälter, Kleidung, Tiere, Caliche, Hunde 2, Gesundheit 2, Bus, Verkehr, Wendungen. Beispiele: *el barril* → das Becken / das Regal / das Glas; *va pues* → vielleicht / keine Ahnung / lieber nicht; *la olla* (Satz jetzt „olla grande“).
- **ilusionar:** Falle „macht mir Hoffnung“ (Synonym) → „macht mich müde“.
- **Bewusste Kontraste** (eine Falle ist die Lösung eines anderen Satzes derselben Karte) bleiben unverändert.
- **Häkchen:** Jede abgeschlossene Wiederholungsrunde bringt das Wiederholungs-Häkchen, auch wenn noch Karten fällig sind. Neuer Test `tools/tests/reviewcheck.test.mjs` (sucht sich einen freien Port ab 8820).

## v1.12.11 – Mehrere richtige Antworten + Thema „Beides geht"

- **Prinzip:** Sind zwei Varianten wirklich üblich, nimmt die Karte beide an – und die Notiz erklärt den Unterschied. „Genau eine richtige Antwort" gilt weiter beim Erfinden neuer Fallen; eine echte Alltagsvariante wird aber nicht gestrichen, sondern angenommen.
- **Quellformat:** Zeile `OK: estuvo` (bis zu 2 Optionen, müssen unter den 3 anderen Optionen stehen). `build_packs.py` verlangt dann eine Notiz (≥ 12 Zeichen) und speichert `mc.de_es.accept`. Gilt für alle Karten, die als Lückensatz mit 4 Optionen gespielt werden (Konjugation, Thema-Karten). Der Satzbau (Kacheln) wird bei solchen Karten übersprungen.
- **In der App:** Tippt sie eine angenommene Option, zählt die Karte als richtig (auch für die Wiederholung). Alle angenommenen Optionen werden grün; die nicht getippte trägt ein kleines „auch richtig". Bei einem Fehler bleiben ihre Wahl und beide richtigen Optionen stehen (kein Scrollen bei 375×667, kein Blau).
- **Linter:** Angenommene Alternativen gelten nicht als Synonym-/Form-Problem. Alle anderen Optionen werden weiter geprüft; die Notiz darf beide Formen nennen.
- **Umgestellt (Konjugation):** *fue/estuvo* (Urteil über ein Fest, jetzt mit drei passenden Sätzen) und neun Futuro-Karten mit Präsens als zweiter richtiger Antwort (*tendrás/tienes, haré/hago, podremos/podemos, diré/digo, vendrán/vienen, pondré/pongo, saldremos/salimos, cabrán/caben, habrá/hay*).
- **Neues Thema 🗣️ Beides geht (30 Karten, `themen-beides.txt`):** fue/estuvo, estuvimos hablando, voy a + Infinitiv/Präsens, acabo de/recién, le/les bei Plural, olvidé/se me olvidó, por la/en la mañana, ahora/ahorita, quisiera/quiero, podría/puede u. a. Eine Karte (*fue en … Veranstaltung*) bleibt bewusst nur mit *ser*.

## v1.12.10 – Verlaufsform in Konjugationssätzen

- **Auslöser:** „Esa tarde hablamos una hora, pero nunca supe su nombre.“ klingt im Ohr natürlicher mit Gerundium. Bei begrenzter Dauer steht das Indefinido der Verlaufsform (*estuvimos hablando una hora*); bei unterbrochener Kulisse das Imperfecto (*estábamos hablando cuando sonó el teléfono*).
- Alle 103 Konjugationskarten (100 Verb-Karten + 3 aus dem Kindheitsthema) gelesen. Nur dort geändert, wo ein Muttersprachler klar die Verlaufsform wählen würde – und nur beim Kontextverb, nicht beim Zielwort.
- Drei Sätze: *hablamos una hora* → *estuvimos hablando una hora*; *Esperamos al técnico todo el día* → *Estuvimos esperando …*; *Buscaron al perro toda la tarde* → *Estuvieron buscando …*. Deutsch jeweils mit *am Reden* / *am Warten* / *auf der Suche*.
- **ser/estar am Veranstaltungsort:** Die Lernerin tippte bei „El concierto de anoche fue en el Estadio Cuscatlán …“ auf *estuvo* (Ort). Der Satz ist richtig: Ort einer Veranstaltung = *ser* (stattfinden), Ort von Dingen oder Personen = *estar*. Die Karte hat jetzt genau diese Notiz (statt „Gleiche Form wie ir“), die Falle *estuvo* statt der erfundenen Form *fuió*, und der erste Satz ist ebenfalls ein Veranstaltungsort („Ayer la fiesta fue en la casa comunal …“), damit *estuvo* in keinem Satz der Karte auch gelten kann. Im übrigen Deck gibt es keine weitere Konjugationskarte, in der *ser* den Ort einer Veranstaltung markiert.


## v1.12.9 – Konjugation: nur eine Antwort ist richtig

- **Auslöser:** „Wir waren sehr zufrieden mit dem Verkauf“ ließ *estábamos* und *estuvimos* zu. Deutsches Präteritum/Perfekt passt auf Imperfecto, Indefinido und das Perfekt mit *haber*; der Satz muss also selbst entscheiden.
- **Prinzip (alle 100 Verb-Karten gelesen, 43 Karten angepasst, ~90 Sätze):** Jeder Satz bekommt einen kurzen zweiten Teil, der die Handlung beschreibt – Imperfecto = Kulisse („…zufrieden mit dem Verkauf, **als der Käufer anrief**“), Indefinido = abgeschlossenes Ereignis („Ayer … y los repartió esa tarde“, „de repente“, „El lunes …“). Keine künstlichen Signalwörter im Satz.
- **Weitere Paare:** Subjuntivo-Sätze mit „cuando + Gewohnheit“ (kippt in den Indicativo) durch klare Auslöser ersetzt (*ojalá*, *quiero que*, *cualquier … que*); Futuro-Sätze mit „¿Cuánto será?“ präzisiert.
- **Notizen:** `Akzent: …`, „darum steht yo im Satz“ und reine Stamm-Wiederholungen entfernt; es bleiben nur echte Sprachhinweise.
- **Neuer Test:** `tools/tests/lint_konj_tense.py` (in `npm test`) verlangt in jedem Indefinido-/Imperfecto-Satz der Verb-Karten einen Kontext (Zeitpunkt, Folge, *cuando*/*mientras*, *de niña* …). Er prüft nur den Text; ob der Kontext wirklich passt, wurde von Hand gelesen.

## v1.12.8 – Neues Thema: lo, la, le & se lo

- Neues Thema „lo, la, le & se lo“ mit 30 Karten (Wendungen, ganze Sätze, kein vos, keine Spanien-Varianten). Es erscheint in der Themenliste wie alle anderen und kommt auch als „Thema des Tages“ dran.
- Im Mittelpunkt steht der Unterschied **wen? (lo/la/los/las)** gegen **wem? (le/les)**: `Lo vi` (ihn gesehen) gegen `Le hablé` (mit ihm gesprochen), dazu `gustar`/`doler` immer mit `le`, `le` auch als „Ihnen“.
- `le` wird vor `lo/la/los/las` zu `se` (`se lo doy`, nie „le lo“), dazu `te lo`.
- Stellung: vor dem konjugierten Verb (`se lo voy a dar`), hinten am Infinitiv und Gerundium (`voy a dárselo`, `bañándolo`), hinten am bejahten Imperativ (`dáselo`, `dímela`), davor beim verneinten (`no se lo digas`).
- Verdopplung: beim indirekten Objekt normal (`Le digo a Juan`, `Ponle la correa al perro`); beim direkten Objekt nur, wenn das Nomen vorne steht (`El suéter, póntelo`) oder nach einem Komma folgt (`Lo vi, el partido`); nie `se lo ponga un suéter`.
- Die Falle ist immer ein falsches oder falsch gestelltes Pronomen, mit gleicher Form in allen Optionen. `lint_distractors.py` prüft bei diesen Karten die Nomen-Kongruenz nicht, weil lo/la/los/las ja absichtlich nebeneinander stehen.

## v1.12.7 – Satzbau-Fallen nur noch zur Wendung

- Bei den Wortkacheln (Satz bauen) kommen die zusätzlichen Steine nur noch aus der markierten Wendung, nicht aus dem Rest des Satzes. Ein „lo“ aus „Le digo“ ist keine Falle mehr, wenn die Wendung „no me hace caso“ heißt.
- Der Beispielsatz lautet jetzt natürlicher: „Le digo que se ponga un suéter, pero no me hace caso.“
- Die Prüfung in den Tests stellt sicher, dass keine Extra-Kachel aus einem Tausch im Umgebungssatz stammt.

## v1.12.6 – Lösungen passen in die Lücke: gleiche Form, ganze Sätze, klare Perspektive

- **Gleiche Form bei allen Optionen:** Steht der Artikel oder das Possessivpronomen schon im Satz, haben die Optionen keinen (zum Beispiel `Su pedido` → „pedido ; entrega ; pecado ; peatón“). Auch Großschreibung, Satzzeichen, Klammer-Zusätze, `se`/`sich` und Singular/Plural verraten die Lösung nicht mehr. Klammer-Hinweise wie „Mistkerl (vulgär)“ standen nur bei der richtigen Option und sind weg.
- **Die Lösung ergibt einen ganzen Satz:** Nichts ist doppelt (`a el` → `al`, `un/este/tanto` + Artikel, Präposition + Präposition) und nichts fehlt. Die Fallen passen grammatisch genauso in die Lücke, nur die Bedeutung stimmt nicht: richtiges Geschlecht und Zahl (`una sonrisa torcida`, nicht „chueco“), richtige Person, kein Infinitiv in einer Lücke für eine konjugierte Form, kein `¿?` mitten in der Lücke.
- **Zweite richtige Antworten raus:** Wo eine Falle ein Synonym war (zum Beispiel `ponte trucha`/`ponte buzo`, `la olla`/`la cacerola`, `cabal`/`simón`, `vigilar`/`custodiar`), ist sie durch eine echte Falle ersetzt, oft mit Klang oder wörtlicher Lesart.
- **Wer spricht, und über wen?** Verwandtschaftswörter stehen jetzt mit Possessiv, damit die Perspektive klar ist: `Su padrino le pagó los estudios un tiempo.` / „Ihr Pate hat ihr eine Zeit lang die Ausbildung bezahlt.“ Dazu `Mi suegra`, `Mi cuñado`, `Mi compadre`. `compadre`/`comadre` ist das Verhältnis zwischen Eltern und Pate; in El Salvador ist es auch der lockere „Kumpel“.
- **Neue Prüfungen in `lint_distractors.py`:** Artikel-/Formgleichheit, Auffälligkeit bei Großschreibung/Satzzeichen/Klammern/Reflexiv, Dopplung an den Lückenrändern, Geschlecht und Zahl gegenüber Artikel, Nomen und Adjektiv, Adjektiv-Kongruenz, Satzgrenzen. Dazu `es_gender.json` als kleines Nomenlexikon.
- **Umfang:** 686 Karten haben neue oder angepasste Optionen, 61 Karten einen geänderten Beispielsatz. 257 Karten hätten die neuen Prüfungen in v1.12.5 nicht bestanden, jetzt sind es 0. Grenzen: Die Prüfung erkennt keine Synonyme von selbst; die Synonyme habe ich beim Durchlesen der de_es-Karten gefunden. Bei es_de wird nur die Formgleichheit geprüft.

## v1.12.5 – Ablenker-Runde 3: alle Karten durchgesehen

- Jede Karte (außer den Konjugationen in verben-01) wurde einzeln mit der Ratemethode geprüft: Kontext, Klang, Wörtlichkeit. 383 Karten haben neue Fallen, vor allem in Wortschatz, Literatur, Caliche, Behörden, Seile, Stimmungen, Gesundheit, Hunde und Wünsche.
- Viele Karten teilten sich bisher dieselben Platzhalter-Fallen (zum Beispiel „gefleckt, flauschig, zahm“ bei Verben, „Quaddeln“ bei der Apotheke). Diese sind durch passende Fallen ersetzt, damit nie zwei Antworten stimmen (zum Beispiel Glühbirne/foco/bombillo, jagen/Wachhund, Notstand/Ausnahmezustand).
- Beispiele: `la factura` → „die Fraktur“, `los alaridos` → „die Alarmanlagen“, `echar los perros` → „geht mit ihr Gassi“, `el tambo` und `¡qué clavo!` → „so ein Nagel“, `arañar` → „spinnen“.

## v1.12.4 – Ablenker-Runde 2: Fallen aus Kontext, Klang und Wörtlichkeit

- 62 weitere Karten in Caliche, Wendungen, Kaputt, Risse, Ausbüxen, Stimmungen, Früchte und Handlungen haben neue Fallen. Wo eine falsche Option in Wahrheit auch richtig war (Gürteltier/armadillo, Bier/cerveza, Vielleicht/quizá, Eimer/cubo und viele mehr), ist sie ersetzt.
- Neue Fallen entstehen aus dem Raten ohne Wortkenntnis: Klang (`la birria` → „das Birnenkompott“), wörtlich (`costar un ojo de la cara` → „kostet ein blaues Auge“), Kontext (`estar emocionado` → „ist schwanger“, falscher Freund).

## v1.12.3 – Notizen nur noch bei Bedarf, witzigere Fallen

- **Notizen:** Eine Notiz steht nur noch da, wenn sie wirklich etwas erklärt: Salvadorianisches, eine überraschende Zweitbedeutung, eine Grammatikfalle oder eine echte Herkunft. Sonst bleibt das Feld leer. Von 1510 Karten haben 1088 keine Notiz mehr, 412 wurden gekürzt oder umgeschrieben, 10 blieben unverändert. Die Notiztexte sind von 186.000 auf 19.000 Zeichen geschrumpft.
- Raus sind: Wiederholung des Hauptworts, Hinweise auf Spanien, Lebensratschläge („Wichtig: nie Wasser in brennendes Öl“) und Wörter aus anderen Karten.
- Neuer Lint `tools/tests/lint_notes.py` (läuft in `npm test`): meldet Spanien-Bezüge, Ratschläge und Füllsätze, Notizen, die mit dem Hauptwort beginnen oder es definieren, fremde Glossen („X = Y“ für ein Wort, das nicht auf der Karte steht) und Notizen über einer Zeile. Eine leere Notiz ist erlaubt.
- **Ablenker:** 200 Karten haben neue, kreativere Fallen nach dem Dreiklang Kontext, Klang, wörtliche Übersetzung (Beispiele: `tapa` → „der Tapir“, `la llave` → „der Notenschlüssel“, `le dio un toque` → „hat einen Kuss bekommen“). Dabei sind weitere zweite richtige Antworten (Synonyme wie Kelle/Schöpfkelle, Dach/tejado, Hose/saya) verschwunden.

## v1.12.2 – eindeutig falsche, kreative Ablenker

- Alle 1510 Karten sind darauf geprüft, dass nur eine Option eine gültige Übersetzung des Satzes ist. 123 Karten hatten synonyme oder umschriebene Zweitantworten (zum Beispiel bei „se fue la luz“ gleichzeitig „der Strom ist weg“, „der Strom ist ausgefallen“ und „es gibt einen Stromausfall“). Die sind ersetzt.
- Die neuen Fallen bleiben im selben Feld und in derselben Form, nutzen aber wörtliche Übersetzungen, falsche Freunde, Nachbarsituationen und Humor. Bei „se fue la luz“ stehen jetzt „die Lampe ist kaputt gegangen“, „Christus, das Licht hat uns verlassen“ und „es hat nur geblitzt“.
- Auf Karten vom Deutschen ins Spanische bleibt das Tippen zum Aufdecken, aber der Hinweis „Tippen zum Aufdecken“ ist weg: einmal verstanden, nur noch störend.
- Der Lint (`tools/tests/lint_distractors.py`) erkennt fast gleiche Formulierungen und bekannte Synonympaare sowie bloße Verneinungen der richtigen Antwort. Der Geschlechtsabgleich gilt nur noch für kurze Nominalphrasen, damit ganze Sätze wie „die Lampe ist kaputt gegangen“ neben „der Strom ist ausgefallen“ stehen dürfen.

## v1.12.1 – Streak zählt jede fertige Runde

- Eine abgeschlossene Runde hält den Streak, egal ob neue Karten, Wiederholung oder Konjugation.

## v1.12.0 – Aufdecken bei DE→ES, faire Akzente, pedir/tomar

- Bei Karten vom Deutschen ins Spanische (auch Konjugation und Satzbausteine) erscheint zuerst nur der deutsche Satz. Der spanische Lückentext und die Optionen kommen nach einem Tippen auf die Karte, mit dem Hinweis „Tippen zum Aufdecken“. So kannst du dir den ganzen Satz überlegen. Die Denkzeit bis zum Aufdecken und die Zeit bis zur Antwort werden getrennt im Nutzungs-Log festgehalten (`reveal`, Antwortzeit ab dem Aufdecken).
- Falsche Optionen, die sich von der Lösung nur durch einen geschriebenen Akzent unterscheiden, aber gleich klingen, sind verboten (dio/dió, vi/ví, fui/fuí, fue/fué, tú/tu, sé/se). Sie prüfen nicht das Gehör. Erlaubt und erwünscht bleibt ein Akzent auf der falschen Silbe, den man hört (dío vs dio, café vs cáfe, estábamos vs estabamos). Lint: `tools/es_stress.py`.
- Ähnlich klingende echte Wörter bleiben als Fallen erwünscht (etwa „pedo“ neben „pido“). „tomar“ heißt im Restaurant auch bestellen, vor allem bei Getränken; es ist deshalb keine falsche Option zu „pedir“. Die Karte zu „pido“ fragt nach „bitten um“, nicht nach einem Getränk an der Theke.
- Die Animation, die nach einer Antwort die Kacheln zusammenzieht, gilt nur noch für genau diese Karte. Wenn du schnell weitergehst oder die Sitzung verlässt, bleibt die nächste Karte unberührt.

## v1.11.0 – lokales Nutzungs-Log

- Die App schreibt ein Nutzungs-Log nur auf diesem Gerät (IndexedDB, mit Auffangen in localStorage). Es geht nie von selbst irgendwohin, es gibt keine Analytics und keine Netzwerkanfragen dafür.
- Pro Ereignis stehen ein Zeitstempel in Ortszeit und eine kurze Beschreibung: App-Start und Update, Beginn und Ende einer Sitzung (oder Abbruch, auch wenn die App in den Hintergrund geht), gezeigte Karte, Antwort (gewählte Option, richtig/falsch, knapp daneben, Reaktionszeit, Reihenfolge der Kacheln), Satzbaustein-Versuche, Zurück-Pfeil, „Calichino fragen“ und Stufenwechsel.
- Unter Mehr: „Log exportieren“ (teilt die Datei `calichino-log-YYYY-MM-DD.json` über das iPhone-Teilen-Menü, sonst Download) und „Log löschen“ (mit Nachfrage). Angezeigt werden Anzahl der Einträge und ungefähre Größe. In der Datei stehen App-Version, Kartenanzahl und eine kurze Zusammenfassung, aber kein Name.
- Auswertung einer exportierten Datei: `python3 tools/analyze_log.py calichino-log-YYYY-MM-DD.json`. Tests: `tools/tests/log.test.mjs`.

## v1.10.1 – Ablenker in allen übrigen Themen, jeweils passend zum Satz

- Alle restlichen Themen sind Karte für Karte nachgebessert: jede falsche Option hat dieselbe Form und dasselbe Geschlecht wie die Lösung, ist ähnlich schwer, ergibt im Satz einen Sinn und kommt aus demselben Feld.
- Keine fest recycelten Brocken mehr, mit denen man die richtige Antwort ohne Wissen erraten konnte (etwa dieselbe drei Optionen auf jeder Karte eines Themas).
- Lint auf allen 1510 Karten weiterhin ohne Platzhalter, ohne falsches Geschlecht oder Zahl und ohne Ablenker, die die richtige Antwort enthalten.


## v1.6.0 – drei Stufen, Themen-Wiederholung, Satzbausteine, Konjugation
- Drei sichtbare Stufen (Neu · Festigen · Sitzt) statt 1–6, intern 7 Schritte (Tabelle oben). Bestehender Fortschritt wird ohne Verlust übernommen.
- Wiederholung nach Themen gruppiert: fällige Karten eines Themas kommen zusammen, und fast fällige Karten desselben Themas (Festigen/Sitzt, in den nächsten 3 Tagen) werden vorgezogen. Neue Karten und Wiederholungen bleiben getrennt.
- Satzbausteine (Abrufen-Seite von Wendungen, in Neu und Festigen): den spanischen Satz aus Wort-Kacheln antippen, dazu 2–4 knifflige Extra-Kacheln (falsche Form, falsche Präposition, Fast-Treffer). Danach großes ✓/✗ und der richtige Satz.
- Konjugation hat einen eigenen Block auf dem Startbildschirm: Lückensatz, die richtige Verbform aus 4 antippen. Erst die fälligen Formen (nach Verb sortiert), sonst eine Runde mit 12 neuen; zählt nicht zum Tageslimit neuer Karten. Konjugation ist nicht mehr in den normalen Runden.
- Neue Wendung: „le está costando la vida“.
- Tests: `tools/tests/v16.test.mjs` (Migration, Schritte, Themen-Gruppierung, Satzbausteine, Konjugation); `scan-builder.mjs` prüft alle Satzbaustein-Sätze auf 375×667.

## v1.10.0 – echte Übersetzungen, bessere Fallen, ehrliches „Knapp daneben“

- Keine Behauptungen mehr in den Notizen, was schon bekannt sei (die App kann das nicht wissen). 291 Notizen bereinigt; ein Test fängt solche Formulierungen ab.
- Deutsche Antworten sind echtes Deutsch, kein spanisches Lehnwort als „Übersetzung“ (el compadre = der Taufpate meines Kindes / der Vater meines Patenkinds, umgangssprachlich auch „mein enger Kumpel“; ebenso comadre, posada, piñata, curtido, riguas, loroco, atol, cadejo, jocote, torogoz). Der spanische Name steht in der Notiz.
- Ablenker: gleiche Wortart und Form, ähnlicher Schwierigkeitsgrad, passen in den Satz, auf der deutschen Seite nur deutsches Wortgut. Bei el bautizo am Samstag in der Kirche stehen jetzt die Hochzeit, die Erstkommunion und die Firmung.
- Notizen erklären nur, was zur Karte gehört. Hineingerutschte Glossen anderer Karten (convaleciente, un apuro auf el compadre; Torrejas auf el torogoz) sind entfernt. Lint: Form (Satz vs. Wortgruppe), spanische Wörter in deutschen Optionen, „schon bekannt“.
- „Knapp daneben“ gilt nur noch bei einer echten Nähe (Rechtschreibfalle oder sehr ähnliche Form), nicht allein weil die Option im Feld `near` steht. „mein Schwager“ zu „der Taufpate meines Kindes“ ist deshalb schlicht Falsch. In der Konjugation bleibt die konkurrierende Zeitform des gleichen Verbs eine knappe Antwort.

## v1.9.0 – bessere Ablenker, Sitzungskopf, keine Doppelkarten

- Alle Multiple-Choice-Ablenker überarbeitet: drei echte Fallen auf derselben grammatischen Höhe (Genus, Numerus, Wortart), aus demselben Feld. Keine Platzhalter mehr wie „(falsch)“ oder „(falsch, Plural)“.
- Rechtschreibfallen bei DE→ES, wo das spanische Wort typische Fallgruben hat (ll/l/y, r-Stellung, b/v …), z. B. mantequila, armadiyo, crocodilo. Neue Karten: el armadillo, el cocodrilo.
- Konjugation: Verb, Zeitform und Person stehen erst nach dem Antworten in der Erklärung. Die Auswahl mischt konkurrierende Zeitformen desselben Verbs und eine erfundene, typische Fehlform (fue / era / ha sido / fuió). Kurze Begründung, warum die Zeit passt.
- In der Runde steht oben Thema und Modus (Neu / Wiederholen). Eine richtig beantwortete Karte kommt in derselben Runde nicht wieder. Vorziehen gilt nicht für Karten, die heute schon dran waren, und nie für die Stufe Neu. Zurück-Pfeil zeigt beantwortete Karten noch einmal (nur zum Lesen).
- „regelmäßig“ im Sinne von Gewohnheit heißt jetzt „gewohnheitsmäßig“ (iba, veíamos).
- Tests: `tools/tests/v19.test.mjs` und `tools/tests/lint_distractors.py`.

## v1.8.0 – Themen auf rund 30 Karten

Alle bisher kleineren Themenblöcke wurden auf rund 30 Karten aufgefüllt, damit sich ein Thema wirklich durchdringen lässt: eigene Karten plus die schon zugeordneten aus anderen Paketen. Vier Themen, die bisher nur aus solchen zugeordneten Karten bestanden (In der Backstube, Gefühle & Tratsch, Mit Freunden, Arbeit & Pläne), haben jetzt auch eine eigene Datei. Kein Thema blieb absichtlich unter 30.

## v1.7.0 – zehn neue enge Themen
- Neue Themen: Küche; Werkzeug; Behälter; Löcher, Risse & Flecken; Verkehr & Auto; Einkaufen & Laden; Geld & Bezahlen; Gefühle genauer; Familie, Verwandtschaft & Feste; Licht & Feuer.
- Lernlogik unverändert (drei Stufen, thematische Wiederholung, Satzbausteine, Konjugation getrennt).

