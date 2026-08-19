// Cloudflare Pages Function — responde a GET y POST en /api/orders
// Necesita un KV Namespace vinculado con el nombre "PACKING_KV" (ver instrucciones de deploy).

const KEY = 'orders-state';
const EMPTY_STATE = { orders: {}, trackingIndex: {}, closedIds: [] };

export async function onRequestGet(context) {
  const raw = await context.env.PACKING_KV.get(KEY);
  const state = raw ? JSON.parse(raw) : EMPTY_STATE;
  return Response.json(state);
}

export async function onRequestPost(context) {
  let incoming = {};
  try {
    incoming = await context.request.json();
  } catch (e) {
    return new Response('JSON inválido', { status: 400 });
  }


  const incomingOrders = incoming.orders || {};
  const incomingTracking = incoming.trackingIndex || {};
  const incomingClosed = Array.isArray(incoming.closedIds) ? incoming.closedIds : [];
  // removedIds: usado por el botón "Reiniciar". A diferencia de closedIds, esto NO se guarda
  // como un bloqueo permanente — solo se aplica una vez, ahora, para sacar del pool pedidos
  // que se descartaron sin llegar a empacarse. Si más adelante se vuelven a cargar desde un
  // PDF, pueden reaparecer con total normalidad.
  const incomingRemoved = Array.isArray(incoming.removedIds) ? incoming.removedIds : [];
  // clearClosedIds: acción explícita y separada del reinicio diario normal. Borra TODO el
  // historial de "pedidos cerrados" del servidor — pensada para limpiar datos de prueba,
  // NO para el uso diario real (en producción, un pedido cerrado debe seguir bloqueado
  // para siempre, así que esto solo se dispara desde un botón aparte con más fricción).
  const clearClosedIds = incoming.clearClosedIds === true;

  const raw = await context.env.PACKING_KV.get(KEY);
  const current = raw ? JSON.parse(raw) : EMPTY_STATE;

  // Unimos los cerrados de ambos lados: una vez cerrado en cualquier dispositivo, cerrado para
  // siempre — EXCEPTO si se pidió explícitamente vaciar todo el historial (clearClosedIds).
  const closedSet = clearClosedIds ? new Set() : new Set([...(current.closedIds || []), ...incomingClosed]);

  // Unimos los pedidos de ambos lados (lo que ya había + lo que llega ahora).
  const mergedOrders = { ...current.orders, ...incomingOrders };
  const mergedTracking = { ...current.trackingIndex, ...incomingTracking };

  // Cualquier pedido ya cerrado se excluye del pool, venga de donde venga.
  Object.keys(mergedOrders).forEach(id => {
    if (closedSet.has(id)) delete mergedOrders[id];
  });
  Object.keys(mergedTracking).forEach(track => {
    if (closedSet.has(mergedTracking[track])) delete mergedTracking[track];
  });

  // Pedidos reseteados: se sacan del pool ahora, pero no quedan bloqueados para siempre.
  incomingRemoved.forEach(id => { delete mergedOrders[id]; });
  Object.keys(mergedTracking).forEach(track => {
    if (incomingRemoved.includes(mergedTracking[track])) delete mergedTracking[track];
  });

  const merged = { orders: mergedOrders, trackingIndex: mergedTracking, closedIds: Array.from(closedSet) };
  await context.env.PACKING_KV.put(KEY, JSON.stringify(merged));
  return Response.json(merged);
}
