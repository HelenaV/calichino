#!/usr/bin/env python3
"""One-off (v1.12.15): adds V: (accepted variants) and B: (long build sentences) to tools/src/*.txt.
Idempotent: skips lines that are already there."""
import json, glob, re, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]
cards = {}
for f in sorted(glob.glob(str(ROOT / 'data/packs/*.json'))):
    d = json.load(open(f)); 
    for c in (d['cards'] if isinstance(d, dict) and 'cards' in d else d): cards[c['id']] = c

V = {  # card id: {sentence index: [variants]}   (variant = replacement for the text between [[ ]])
 't-acabar-de': {0: ['Yo acabo de llegar'], 1: ['Acabo de verlo']},
 't-sentirse-decepcionado': {0: ['Yo me siento decepcionado']},
 't-estar-emocionado': {1: ['Yo estoy emocionada']},
 't-tener-miedo': {2: ['Yo tengo miedo']},
 't-estar-agobiado': {1: ['Yo estoy agobiada']},
 't-perder-el-bus': {2: ['Yo perdí el bus']},
 't-estar-ocupado': {1: ['Yo estoy ocupada']},
 't-estar-resfriado': {0: ['Yo estoy resfriada']},
 't-tener-sueno': {0: ['Yo tengo sueño']},
 'e-estar-harto-de': {0: ['Yo estoy harta de']},
 'e-echar-de-menos': {0: ['Yo echo de menos'], 1: ['Tú echas de menos']},
 'e-estar-de-acuerdo': {0: ['Yo estoy de acuerdo']},
 'e-tener-razon': {0: ['Tú tienes razón']},
 'e-tener-ganas-de': {0: ['Yo tengo ganas de'], 2: ['Tú tienes ganas de']},
 'e-quedarse-con': {0: ['Yo me quedo con']},
 'e-llevar-zeit': {0: ['Yo llevo tres años']},
 'w-quedamos-en': {0: ['Nosotros quedamos en']},
 't-confiar-en': {0: ['Yo confío en ti']},
 't-seguir-gerundio': {1: ['Tú sigues trabajando']},
 't-me-alegra': {1: ['Yo me alegro']},
 'e-estar-hasta-la-coronilla': {0: ['Yo estoy hasta la coronilla']},
 'w-sacar-la-cuenta': {1: ['Yo saqué la cuenta']},
 't-estar-harto': {0: ['Yo ya estoy harto', 'Estoy harto ya']},
 't-usted-sabe-si': {0: ['¿Sabe usted si', '¿Sabe si'], 2: ['¿Sabes si', '¿Sabes tú si']},
 't-cuanto-llevas-aqui': {1: ['¿Cuánto lleva aquí']},
 't-no-es-culpa-de-ella': {0: ['No es su culpa']},
 'e-tomar-el-pelo': {0: ['Me tomas el pelo']},
 'e-llover-a-cantaros': {0: ['llueve a cántaros']},
 'e-estar-en-las-mismas': {0: ['estamos en las mismas'], 1: ['seguimos en las mismas']},
 't-estar-de-mal-humor': {0: ['anda de mal humor'], 1: ['está de mal humor']},
 't-estar-de-buen-humor': {0: ['anda de buen humor']},
 't-es-el-colmo': {0: ['¡esto es el colmo!'], 2: ['¡Es el colmo!']},
 't-eres-un-sol': {1: ['usted es un sol']},
 't-que-dia-mas-aburrido': {0: ['¡Qué día tan aburrido!'], 1: ['muy aburrido'], 2: ['¡Qué película tan aburrida!']},
 'c-ser-chucho': {1: ['es muy chucho'], 2: ['es muy chucho']},
 't-ser-bien-vivo': {0: ['es muy viva'], 1: ['es muy vivo']},
 't-todo-galan': {1: ['muy galana']},
 't-estar-surtido': {0: ['está muy surtido']},
 't-tener-cuidado-con-el-fuego': {1: ['tener cuidado con el fuego'], 2: ['También tenga cuidado con']},
 't-esperamos-se-encuentre-bien': {0: ['Esperamos que se encuentre muy bien'], 1: ['Espero se encuentre bien']},
 't-la-tarjeta-de-debito': {0: ['tarjeta de débito'], 1: ['tarjeta de débito']},
 't-la-tarjeta-de-credito': {0: ['tarjeta de crédito'], 2: ['tarjeta de crédito']},
 't-en-efectivo-por-favor': {0: ['por favor, en efectivo']},
}

# B: long build sentences (6-10 tiles) on existing Wendung cards, optional variants
B = {
 'e-tener-ganas-de': ('Con este frío [[tengo ganas de comer una sopa de gallina]].', 'Bei dieser Kälte [[habe ich Lust, eine Hühnersuppe zu essen]].', ['yo tengo ganas de comer una sopa de gallina']),
 'e-tener-razon': ('[[Tienes razón, la verdad es que está muy caro]].', '[[Du hast recht, es ist wirklich sehr teuer]].', ['La verdad es que tienes razón, está muy caro']),
 'e-echar-de-menos': ('[[Echo de menos el pan alemán de mi pueblo]], pero aquí hay pupusas.', '[[Ich vermisse das deutsche Brot aus meinem Dorf]], aber hier gibt es Pupusas.', ['Yo echo de menos el pan alemán de mi pueblo']),
 't-desde-hace': ('[[Vivo en El Salvador desde hace tres años]] y me encanta.', '[[Ich lebe seit drei Jahren in El Salvador]] und liebe es.', ['Desde hace tres años vivo en El Salvador', 'Yo vivo en El Salvador desde hace tres años']),
 't-aunque-subjuntivo': ('[[Mañana abro el puesto aunque llueva a cántaros]].', '[[Morgen mache ich den Stand auf, auch wenn es in Strömen regnet]].', ['Aunque llueva a cántaros, mañana abro el puesto']),
 't-para-que-subjuntivo': ('[[Se lo repito despacio para que lo entienda bien]].', '[[Ich wiederhole es Ihnen langsam, damit Sie es gut verstehen]].', []),
 't-a-menos-que': ('[[Vamos a la playa el sábado, a menos que llueva]].', '[[Wir fahren am Samstag an den Strand, es sei denn, es regnet]].', ['A menos que llueva, vamos a la playa el sábado']),
 't-dejar-de': ('[[Por fin dejó de llover y salió el sol]].', '[[Endlich hat es aufgehört zu regnen und die Sonne kam heraus]].', []),
 't-no-funciona': ('[[El ventilador no funciona desde que se fue la luz]].', '[[Der Ventilator geht nicht mehr, seit der Strom ausgefallen ist]].', []),
 't-esta-vencido': ('[[Este yogur está vencido desde hace dos días]].', '[[Dieser Joghurt ist seit zwei Tagen abgelaufen]].', []),
 't-tan-como': ('[[Mi gato es tan bravo como el perro del vecino]].', '[[Meine Katze ist so wild wie der Hund des Nachbarn]].', []),
 't-se-ve-que': ('[[Se ve que el perro tiene mucha hambre]].', '[[Man sieht, dass der Hund großen Hunger hat]].', []),
 't-sacar-dinero': ('[[Tengo que sacar dinero antes de ir al mercado]].', '[[Ich muss Geld abheben, bevor ich auf den Markt gehe]].', ['Antes de ir al mercado tengo que sacar dinero', 'Yo tengo que sacar dinero antes de ir al mercado']),
 't-recargar-saldo': ('[[Tengo que recargar saldo en la tienda de la esquina]].', '[[Ich muss im Laden an der Ecke Guthaben aufladen]].', []),
 't-hace-viento': ('[[Hoy hace mucho viento y la ropa se seca rápido]].', '[[Heute ist es sehr windig und die Wäsche trocknet schnell]].', []),
 'e-meter-la-pata': ('[[Metí la pata cuando le pregunté por su trabajo]].', '[[Ich bin ins Fettnäpfchen getreten, als ich ihn nach seiner Arbeit fragte]].', ['Cuando le pregunté por su trabajo, metí la pata']),
 'e-echar-la-culpa': ('[[Siempre me echa la culpa de todo lo que pasa]].', '[[Er gibt mir immer die Schuld an allem, was passiert]].', ['Me echa siempre la culpa de todo lo que pasa']),
 't-estar-resfriado': ('[[Estoy resfriada desde ayer y tengo la nariz tapada]].', '[[Ich bin seit gestern erkältet und meine Nase ist zu]].', ['Desde ayer estoy resfriada y tengo la nariz tapada']),
 'e-quedarse-de-brazos-cruzados': ('[[No me voy a quedar de brazos cruzados esperando]].', '[[Ich werde nicht tatenlos herumsitzen und warten]].', ['No voy a quedarme de brazos cruzados esperando']),
 't-menos-mal': ('[[Menos mal que trajo paraguas porque está lloviendo muy fuerte]].', '[[Zum Glück haben Sie einen Schirm mitgebracht, denn es regnet sehr stark]].', []),
 't-ir-por': ('[[Mi mamá fue por pan a la pulpería]] y ya vuelve.', '[[Meine Mama ist Brot in den kleinen Laden holen gegangen]] und kommt gleich.', []),
 't-cuanto-vale': ('[[¿Cuánto vale la docena de huevos en el mercado?]]', '[[Was kostet das Dutzend Eier auf dem Markt?]]', ['¿Cuánto vale en el mercado la docena de huevos?']),
}

src = {p: p.read_text(encoding='utf-8') for p in sorted((ROOT / 'tools/src').glob('*.txt'))}
def locate(es):
    for p, t in src.items():
        for m in re.finditer(r'^S: ' + re.escape(es) + r' \|\|', t, re.M):
            return p, m
    return None, None

miss = []
for cid, d in V.items():
    c = cards.get(cid)
    if not c: miss.append(cid); continue
    sents = [c['anchor']] + c['alts']
    for idx, vs in d.items():
        es = sents[idx]['es']
        p, m = locate(es)
        if not p: miss.append(f'{cid}#{idx}'); continue
        t = src[p]
        eol = t.index('\n', m.start())
        nxt = t[eol + 1:eol + 4]
        if nxt.startswith('V:'): continue   # already done
        src[p] = t[:eol + 1] + 'V: ' + ' ; '.join(vs) + '\n' + t[eol + 1:]

for cid, (es, de, vs) in B.items():
    c = cards.get(cid)
    if not c: miss.append(cid); continue
    p, m = locate(c['anchor']['es'])
    if not p: miss.append(cid); continue
    t = src[p]
    if f'B: {es} ||' in t: continue
    # end of this block = next blank line after the anchor line
    end = t.find('\n\n', m.start())
    if end < 0: end = len(t.rstrip('\n'))
    add = f'\nB: {es} || {de}' + (f'\nV: {" ; ".join(vs)}' if vs else '')
    src[p] = t[:end] + add + t[end:]
for p, t in src.items(): p.write_text(t, encoding='utf-8')
print('missing:', miss)
