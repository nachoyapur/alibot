// infracciones.js: aviso de publicaciones pausadas o moderadas por Mercado Libre (pedido de Tobias, 28/12/2026).
// Cada 15 minutos lee /moderations/infractions de la cuenta y manda al grupo INFRACCIONES_CHAT (número o nombre del
// grupo de Telegram, por ejemplo "alibot general") las infracciones nuevas, con el motivo y el link. La primera vez
// solo guarda las que ya había, para no mandar avisos viejos. Solo lee: no cambia nada en Mercado Libre.

export function makeInfracciones({ mlGet, sendTelegram }) {
  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const plano = h => String(h || '').replace(/<\/(div|p|li)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\n{2,}/g, '\n').trim();

  async function chat(env) {
    const c = String(env.INFRACCIONES_CHAT || '').trim();
    if (!c) return null;
    if (/^-?\d+$/.test(c)) return c;
    const seen = JSON.parse((await env.KV.get('chats_seen')) || '{}');
    const n = c.toLowerCase();
    const ids = Object.keys(seen);
    const id = ids.find(k => String(seen[k]).trim().toLowerCase() === n) || ids.find(k => String(seen[k]).toLowerCase().includes(n));
    if (!id) console.error(`infracciones: no encuentro el grupo "${c}" (escribile algo al bot en ese grupo)`);
    return id || null;
  }

  async function tick(env, forzar = false) {
    const seller = String(env.ML_SELLER_ID || '277039120');
    const r = await mlGet(env, `/moderations/infractions/${seller}?limit=20&offset=0`);
    const lista = (r && r.infractions) || [];
    const raw = await env.KV.get('infr_vistas');
    const vistas = new Set(raw ? JSON.parse(raw) : []);
    const nuevas = lista.filter(x => !vistas.has(String(x.id)));
    if (!nuevas.length) return { nuevas: 0 };
    const primera = raw === null && !forzar;
    if (!primera) {
      const dest = await chat(env);
      for (const x of nuevas.slice(0, 10).reverse()) {
        const id = String(x.related_item_id || x.element_id || '');
        let it = null;
        try { if (/^MLA\d+$/.test(id)) it = await mlGet(env, `/items/${id}?attributes=id,title,status,sub_status,permalink`); } catch (e) {}
        const estado = it ? (it.status === 'paused' ? '⏸ Pausada' : it.status === 'active' ? '✅ Sigue activa' : it.status) + ((it.sub_status || []).length ? ` (${it.sub_status.join(', ')})` : '') : '';
        const link = (it && it.permalink) || (id ? `https://articulo.mercadolibre.com.ar/${id.replace('MLA', 'MLA-')}` : '');
        const txt = `🚫 <b>Mercado Libre moderó una publicación</b>\n${esc(it ? it.title : id)}\n${id}${estado ? ' · ' + estado : ''}\n\n<b>Motivo:</b> ${esc(x.reason || x.filter_subgroup || 'sin motivo')}\n${esc(plano(x.remedy)).slice(0, 500)}\n${link}`;
        await sendTelegram(env, txt, {}, dest);
      }
    }
    for (const x of lista) vistas.add(String(x.id));
    await env.KV.put('infr_vistas', JSON.stringify([...vistas].slice(-500)));
    return { nuevas: nuevas.length, avisadas: primera ? 0 : Math.min(nuevas.length, 10) };
  }

  return { tick };
}
