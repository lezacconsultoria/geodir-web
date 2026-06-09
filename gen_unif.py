"""Regenera src/lib/unificacionCalles.ts desde UNIFICACION-DE-CALLES.csv.

Uso: python gen_unif.py
Correr cuando el cliente actualice el CSV de unificación de calles.
Las claves se normalizan igual que aplicarUnificacion() en src/lib/geo.ts:
MAYUSCULAS, sin acentos, espacios colapsados.
"""
import csv, sys, re, unicodedata
sys.stdout.reconfigure(encoding='utf-8')

def norm(s):
    s = unicodedata.normalize('NFD', s.upper())
    s = ''.join(c for c in s if unicodedata.category(c) != 'Mn')
    return re.sub(r'\s+', ' ', s).strip()

m = {}
total = 0
colis = 0
with open('UNIFICACION-DE-CALLES.csv', encoding='utf-8-sig', newline='') as fh:
    r = csv.reader(fh)
    next(r)  # header INCORRECTA,CORRECTA
    for row in r:
        if len(row) < 2:
            continue
        inc, cor = row[0].strip(), row[1].strip()
        if not inc or not cor:
            continue
        k = norm(inc)
        if not k:
            continue
        if k in m and m[k] != cor:
            colis += 1
        m[k] = cor
        total += 1

print('filas:', total, '| claves unicas:', len(m), '| colisiones (last-wins):', colis)

def esc(x):
    return x.replace('\\', '\\\\').replace('"', '\\"')

with open('src/lib/unificacionCalles.ts', 'w', encoding='utf-8') as out:
    out.write('// AUTO-GENERADO desde UNIFICACION-DE-CALLES.csv (regla 13 del prompt v2).\n')
    out.write('// Claves normalizadas: MAYUSCULAS, sin acentos, espacios colapsados.\n')
    out.write('// Regenerar con gen_unif.py si cambia el CSV. NO editar a mano.\n')
    out.write('export const UNIFICACION_CALLES: Record<string, string> = {\n')
    for k in sorted(m):
        out.write('  "%s": "%s",\n' % (esc(k), esc(m[k])))
    out.write('};\n')

print('escrito src/lib/unificacionCalles.ts')
