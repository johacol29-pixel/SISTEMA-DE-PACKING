// Cloudflare Pages Function — responde a GET y POST en /api/catalog
// Usa el mismo KV Namespace que /api/orders.js ("PACKING_KV").
//
// Estado en KV: { codigo: { productos: ["nombre1", "nombre2", ...] } }
// Un mismo código de barras puede tener varios nombres asociados (variantes de
// texto que genera Mercado Libre, u otro idioma) — al escanear, cualquiera de
// esos nombres matchea correctamente contra el pedido

const KEY = 'catalog-state';

function normalize(s) {
  return (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export async function onRequestGet(context) {
  const raw = await context.env.PACKING_KV.get(KEY);
  return Response.json(raw ? JSON.parse(raw) : {});
}

export async function onRequestPost(context) {
  let incoming = {};
  try {
    incoming = await context.request.json();
  } catch (e) {
    return new Response('JSON inválido', { status: 400 });
  }

  // "catalog": códigos/nombres a sumar (unión, nunca pisa lo que ya había).
  const incomingCatalog = incoming.catalog || {};
  // "removedAliases": [{ code, nombre }] — borra un nombre puntual de un código.
  const removedAliases = Array.isArray(incoming.removedAliases) ? incoming.removedAliases : [];
  // "removedCodes": [code, ...] — borra el código entero con todos sus nombres.
  const removedCodes = Array.isArray(incoming.removedCodes) ? incoming.removedCodes : [];

  const raw = await context.env.PACKING_KV.get(KEY);
  const current = raw ? JSON.parse(raw) : {};

  // Partimos de una copia profunda del estado actual del servidor.
  const merged = {};
  Object.keys(current).forEach(code => {
    const productos = Array.isArray(current[code] && current[code].productos) ? current[code].productos : [];
    merged[code] = { productos: [...productos] };
  });

  // Sumamos los nombres que llegan, por código, sin duplicar (comparando normalizado).
  Object.keys(incomingCatalog).forEach(code => {
    const entry = incomingCatalog[code];
    const productos = Array.isArray(entry && entry.productos) ? entry.productos : [];
    if (!merged[code]) merged[code] = { productos: [] };
    const existingNorms = new Set(merged[code].productos.map(normalize));
    productos.forEach(nombre => {
      const norm = normalize(nombre);
      if (norm && !existingNorms.has(norm)) {
        merged[code].productos.push(nombre);
        existingNorms.add(norm);
      }
    });
  });

  // Los borrados explícitos se aplican al final, así siempre ganan sobre cualquier
  // suma que haya llegado en el mismo request o en requests previos.
  removedAliases.forEach(({ code, nombre }) => {
    if (!merged[code]) return;
    const norm = normalize(nombre);
    merged[code].productos = merged[code].productos.filter(p => normalize(p) !== norm);
    if (merged[code].productos.length === 0) delete merged[code];
  });
  removedCodes.forEach(code => { delete merged[code]; });

  await context.env.PACKING_KV.put(KEY, JSON.stringify(merged));
  return Response.json(merged);
}
