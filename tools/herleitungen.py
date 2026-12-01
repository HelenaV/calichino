# Herleitungen (H:) – nur gut belegte, ehrliche Herleitungen. Läuft idempotent über tools/src/*.txt.
import re, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from build_packs import slug, PREFIX
H = {
'e-a-lo-mejor': 'Wörtlich „aufs Beste (hin)“. Ursprünglich meinte man etwa „wenn es gut läuft, im günstigsten Fall“ – mit der Zeit ist die Bedeutung zu „womöglich, vielleicht“ verblasst. Weil man sich die Möglichkeit wie eine Tatsache vorstellt, folgt der Indikativ: a lo mejor llueve. „Im besten Fall“ heißt heute en el mejor de los casos.',
'e-por-si-acaso': 'por si = „für den Fall, dass“; acaso = „Zufall“ (a + caso, „auf den Fall“). Wörtlich also „für, falls es zufällig …“ → „für alle Fälle“.',
'e-valer-la-pena': 'Wörtlich „die Mühe wert sein“: pena heißt hier Mühe, Leid. Genau wie im Deutschen „das ist die Mühe wert“.',
'e-costar-un-ojo-de-la-cara': 'Wörtlich „ein Auge aus dem Gesicht kosten“ – so teuer, als müsste man mit einem Körperteil bezahlen. Vergleiche „das kostet mich den letzten Nerv“.',
'e-tomar-el-pelo': 'Wörtlich „jemandem das Haar nehmen“. Woher das Bild genau kommt, ist nicht sicher – merk es dir wie das deutsche „jemanden auf den Arm nehmen“.',
'e-meter-la-pata': 'Wörtlich „die Pfote/das Bein hineinstecken“ – Bild: mit dem Fuß genau dort hineintreten, wo man nicht hin sollte. Deutsch: ins Fettnäpfchen treten.',
'e-sacar-de-quicio': 'quicio ist die Stelle an der Tür, in der sich die Angel dreht. Eine Tür „aus dem quicio holen“ = sie aus den Angeln heben. Genau wie im Deutschen „jemanden aus den Angeln heben“ → aus dem Gleichgewicht bringen.',
'e-llover-a-cantaros': 'cántaro = großer Wasserkrug. Es regnet „krugweise“, als würde jemand Krüge vom Himmel ausschütten. Deutsch: es gießt wie aus Kübeln.',
'e-echar-de-menos': 'Wörtlich „als weniger / fehlend verbuchen“: man stellt fest, dass etwas fehlt – und vermisst es.',
'e-hacer-falta': 'falta = das Fehlen, der Mangel. „Einen Mangel machen“ → es fehlt, also ist es nötig: hace falta azúcar = es fehlt Zucker, wir brauchen Zucker.',
'e-ir-al-grano': 'grano = Korn. „Direkt zum Korn gehen“ und die Spreu weglassen. Das Gegenstück ist das salvadorianische hablar paja („Stroh reden“).',
'c-hablar-paja': 'paja = Stroh, Spreu. „Stroh reden“ = leeres Zeug ohne Korn. Gegenstück: ir al grano („zum Korn gehen“ = zur Sache kommen).',
'e-dar-una-vuelta': 'vuelta = Runde, Drehung. „Eine Runde geben“ – also eine Runde drehen, wie im Deutschen.',
'e-estar-a-punto-de': 'Wörtlich „am Punkt sein, zu …“ – genau an dem Punkt, an dem es gleich passiert. Deutsch: „auf dem Sprung sein“.',
'e-ni-hablar': 'Wörtlich „nicht einmal reden“ – darüber wird gar nicht erst gesprochen. Deutsch: „kommt nicht in Frage“.',
'e-de-repente': 'Von lateinisch repente = „plötzlich“. Steckt auch im Wort repentino (plötzlich, unerwartet).',
'e-caer-bien': 'Wörtlich „gut fallen“ – jemand „landet“ gut bei dir. Wie das deutsche „bei jemandem gut ankommen“. Darum auch mit Dativ wie gustar: me cae bien.',
'c-ponerse-las-pilas': 'Wörtlich „sich die Batterien einlegen“ – wie ein Spielzeug, das mit frischen Batterien wieder losflitzt.',
'c-echar-la-mano': 'Wörtlich „die Hand hinwerfen / hinstrecken“ – mit anfassen. Deutsch: „jemandem unter die Arme greifen“.',
'c-primero-dios': 'Wörtlich „zuerst Gott“: erst kommt, was Gott will, dann mein Plan. Gleiche Idee wie das deutsche „so Gott will“.',
'c-dios-se-lo-pague': 'Wörtlich „Gott möge es Ihnen bezahlen“ – ich kann es nicht vergelten, also soll Gott es tun. Genau das deutsche „Vergelt’s Gott“.',
'c-me-vale': 'Wörtlich „es ist mir (nichts) wert“. Kurzform von derben Varianten wie „me vale madre“ – deshalb nicht vor Kundschaft.',
'c-no-andar-pisto': 'andar = herumgehen. „Mit Geld herumgehen“ = Geld dabeihaben. So auch: ¿Andas carro? = Bist du mit dem Auto da?',
'c-que-onda': 'onda = Welle, Schwingung. „Was für eine Welle?“ – also welche Stimmung gerade herrscht. Deutsch etwa: „Was geht?“',
'c-cabal': 'cabal heißt ursprünglich „vollständig, genau im richtigen Maß“. Als Ausruf: „genau so!“',
'c-dar-jalon': 'jalar = ziehen, jalón = Ruck, Zug. „Einen Zug geben“ – jemanden ein Stück mitziehen, also mitnehmen.',
'e-hace-zeit': 'Wörtlich „es macht zwei Jahre“: hace dos años = die Zeit hat zwei Jahre „gemacht“, seit es passiert ist → vor zwei Jahren.',
'e-echar-la-culpa': 'Wörtlich „die Schuld (auf jemanden) werfen“ – wie das deutsche „jemandem die Schuld zuschieben“.',
'e-estar-harto-de': 'harto = satt (von hartarse = sich satt essen). „Satt von etwas sein“ – genau wie „etwas satthaben“.',
'e-dar-igual': 'Wörtlich „gleich ergeben“: egal, wie es ausgeht, es ergibt dasselbe.',
'e-ponerse-de-acuerdo': 'acuerdo / acordar geht auf lateinisch cor („Herz“) zurück: „zu einem Herzen kommen“ – sich einig werden. Verwandt mit cordial (herzlich).',
'e-llevarse-bien': 'llevar = tragen: „sich gut (miteinander) tragen“ – miteinander auskommen.',
'e-no-me-digas': 'Wörtlich „sag es mir nicht!“ – so unglaublich, dass man es kaum hören will. Deutsch: „Sag bloß!“',
'e-hacerse-el-loco': 'Wörtlich „sich zum Verrückten machen“ – so tun, als hätte man nichts mitbekommen. Wie hacerse el maje.',
'e-que-pena': 'pena = Leid, Kummer – und in Mittelamerika auch Scham. Darum heißt ¡qué pena! je nach Situation „wie schade“ oder „wie peinlich“.',
'e-por-fin': 'Wörtlich „durch das Ende / am Ende“ – endlich.',
'e-tener-razon': 'Wörtlich „Vernunft haben“ – die Vernunft ist auf deiner Seite.',
'e-estar-en-las-mismas': 'Wörtlich „in denselben (Umständen) sein“ – genauso weit wie vorher.',
'e-iba-a-infinitiv': 'Wörtlich „ich ging, um zu …“: die Vergangenheit von voy a + Infinitiv. Ich war schon unterwegs zu der Handlung – dann kam etwas dazwischen.',
'e-volver-a-infinitiv': 'volver = zurückkehren: „zur Handlung zurückkehren“ → etwas wieder tun.',
'e-quedarse-con': 'Wörtlich „mit etwas bleiben“ – du bleibst mit der Sache zurück, behältst sie also.',
'e-tener-que-ver-con': 'Wörtlich „etwas zu sehen haben mit“ – eine sichtbare Verbindung haben.',
'w-se-me-olvido': 'Wörtlich „es hat sich mir vergessen“ – Spanisch tut so, als sei die Sache von selbst aus dem Kopf gefallen; ich bin nur die Betroffene. Genauso: se me cayó (es ist mir runtergefallen).',
't-ojala': 'Aus dem Arabischen (aus der Zeit von al-Andalus): law šā’ allāh = „wenn Gott will“. Darum folgt wie bei einem Wunsch der Subjuntivo.',
't-que-dios-la-bendiga': 'bendecir = bien + decir, „Gutes sagen“ (lateinisch benedicere). Segnen heißt also wörtlich, jemandem Gutes zusprechen.',
't-buen-provecho': 'provecho = Nutzen, Gewinn. „Guten Nutzen!“ – möge das Essen Ihnen gut bekommen.',
't-con-permiso': 'Wörtlich „mit Erlaubnis“ – man nimmt sie sich höflich vorweg, wenn man vorbeigeht oder geht.',
't-pase-adelante': 'Wörtlich „gehen Sie nach vorn“ – also herein, weiter ins Haus.',
't-que-le-vaya-bien': 'Wörtlich „dass es Ihnen gut gehe“ – ir (gehen) wie im deutschen „Wie geht’s?“ und „Mach’s gut!“.',
't-a-la-vuelta': 'vuelta = Drehung. „Bei der Drehung“ – gleich nachdem man um die Ecke biegt.',
't-esta-regalado': 'Wörtlich „es ist geschenkt“ – so billig, als würde man es verschenken.',
't-espero-que': 'esperar heißt hoffen UND warten – beides schaut auf etwas, das noch nicht da ist. Deshalb folgt der Subjuntivo.',
}
seen = set()
for p in sorted((pathlib.Path(__file__).parent / 'src').glob('*.txt')):
    deck = None
    txt = p.read_text(encoding='utf-8')
    m = re.search(r'#\s*deck:\s*(\w+)', txt); deck = m.group(1) if m else None
    out = []
    lines = txt.split('\n'); i = 0
    while i < len(lines):
        l = lines[i]; out.append(l)
        if l.startswith('@') and deck:
            head = [x.strip() for x in l[1:].split('|')]
            if len(head) == 4: cid = None
            else: cid = f"{PREFIX[deck]}-{slug(head[0])}"
            # drop existing H: in this block
            j = i + 1
            block = []
            while j < len(lines) and lines[j].strip():
                if not lines[j].startswith('H:'): block.append(lines[j])
                j += 1
            if cid in H:
                # insert H: right before N:
                k = next((n for n, b in enumerate(block) if b.startswith('N:')), len(block))
                block.insert(k + 1, 'H: ' + H[cid]); seen.add(cid)
            out += block; i = j; continue
        i += 1
    p.write_text('\n'.join(out), encoding='utf-8')
missing = set(H) - seen
print('inserted', len(seen), 'missing', sorted(missing))
