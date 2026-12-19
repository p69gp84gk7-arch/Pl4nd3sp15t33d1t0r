/**
 * Fiche d'un parcours d'orientation, à imprimer : pour chaque point (départ,
 * balises, arrivée), sa description, la distance depuis le point précédent,
 * le cumul et sa position GPS.
 */
import { type Course, courseLengths, courseSequence, formatDistance, type OrientPoint } from './course';

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

function markHtml(pt: OrientPoint, course: Course): string {
  const color = course.color;
  if (pt.kind === 'start') return `<span class="m start" style="--c:${color}"></span>`;
  if (pt.kind === 'finish') return `<span class="m finish" style="--c:${color}"></span>`;
  const shape = course.style.markShape === 'square' ? ' square' : '';
  return `<span class="m control${shape}" style="--c:${color};color:${course.style.numColor}">${pt.num ?? '?'}</span>`;
}

/** Position lisible : 42.79512° N, 0.55723° E. */
export function formatPosition([lon, lat]: number[]): string {
  const f = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(5)}° ${v >= 0 ? pos : neg}`;
  return `${f(lat, 'N', 'S')}, ${f(lon, 'E', 'O')}`;
}

export function courseSheetHtml(course: Course, date = new Date()): string {
  const seq = courseSequence(course);
  const { legs, total } = courseLengths(course);
  let cum = 0;
  const rows = seq
    .map((pt, i) => {
      const leg = i > 0 ? legs[i - 1] : undefined;
      if (leg !== undefined) cum += leg;
      const label = pt.name ?? (pt.kind === 'start' ? 'Départ' : pt.kind === 'finish' ? 'Arrivée' : '');
      return `<tr>
  <td class="c">${markHtml(pt, course)}</td>
  <td>${esc(label)}${pt.note ? `<div class="note">${esc(pt.note)}</div>` : ''}</td>
  <td class="r">${leg === undefined ? '' : formatDistance(leg)}</td>
  <td class="r">${leg === undefined ? '' : formatDistance(cum)}</td>
  <td class="pos">${formatPosition(pt.coord)}</td>
</tr>`;
    })
    .join('\n');
  const day = date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><title>${esc(course.name)} — fiche du parcours</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
body{font:14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:#222;margin:24px;max-width:900px}
h1{font-size:22px;margin:0 0 4px;display:flex;align-items:center;gap:10px}
h1 .dot{width:16px;height:16px;border-radius:50%;background:${course.color};display:inline-block}
.sub{color:#666;margin:0 0 16px}
table{border-collapse:collapse;width:100%}
th,td{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:middle}
th{font-size:12px;text-transform:uppercase;letter-spacing:.03em;color:#555;border-bottom:2px solid #999}
td.r,th.r{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
td.c{width:40px;text-align:center}
td.pos{font-size:12px;color:#555;white-space:nowrap;font-variant-numeric:tabular-nums}
.note{font-size:12px;color:#666}
.m{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;box-sizing:border-box;font-weight:700;font-size:13px;color:#fff}
.m.control{border-radius:50%;background:var(--c);-webkit-print-color-adjust:exact;print-color-adjust:exact}
.m.control.square{border-radius:5px}
.m.start{width:0;height:0;border-left:14px solid transparent;border-right:14px solid transparent;border-bottom:24px solid var(--c)}
.m.finish{border-radius:50%;border:3px solid var(--c);box-shadow:inset 0 0 0 4px #fff,inset 0 0 0 7px var(--c)}
.total{margin-top:12px;font-weight:600}
.print{margin:16px 0;padding:8px 14px;font:inherit;cursor:pointer}
@media print{.print{display:none}body{margin:10mm}}
</style></head><body>
<h1><span class="dot"></span>${esc(course.name)}</h1>
<p class="sub">Parcours d’orientation — ${course.controls.length} balise${course.controls.length > 1 ? 's' : ''} — ${esc(day)}</p>
<button class="print" onclick="print()">Imprimer</button>
<table>
<thead><tr><th>N°</th><th>Description</th><th class="r">Tronçon</th><th class="r">Cumul</th><th>Position GPS</th></tr></thead>
<tbody>
${rows || '<tr><td colspan="5">Aucune balise.</td></tr>'}
</tbody></table>
<p class="total">Longueur à vol d’oiseau : ${formatDistance(total)}</p>
</body></html>`;
}
