export function plain(s) { return String(s).replace(/\[\[|\]\]/g, ''); }
export function marked(s) { return (String(s).match(/\[\[(.+?)\]\]/g) || []).map(x => x.slice(2, -2)).join(' '); }
export function norm(s) { return String(s).toLowerCase().replace(/[¡!¿?.,;:()]/g, '').replace(/\s+/g, ' ').trim(); }
