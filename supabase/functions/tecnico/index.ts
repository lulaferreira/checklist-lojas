// Supabase Edge Function: painel do técnico (tecnico.html), sem login.
// O técnico se identifica pelo link pessoal (token) + PIN (4 últimos dígitos do celular).
// Ações: entrar, visualizar, upload (URLs assinadas para fotos), concluir, problema.
// Avisos por e-mail (conta facilities@, mesmos secrets MS_* do notificar-pagamentos) para
// CHECKLIST_AVISOS (padrão: Luiz e Willian) quando o técnico visualiza, reporta problema ou conclui.
import { createClient } from "jsr:@supabase/supabase-js@2";

const env = (k: string, padrao = "") => (Deno.env.get(k) ?? "").trim() || padrao;
const REMETENTE = env("PAGAMENTOS_REMETENTE", "facilities@portalnova.com.br");
const AVISOS = env("CHECKLIST_AVISOS", "luiz.ferreira@portalnova.com.br,willian.rocha@portalnova.com.br").split(/[,;]/).map((s) => s.trim()).filter(Boolean);
const PAINEL = env("CHECKLIST_PAINEL_URL", "https://lulaferreira.github.io/checklist-lojas/admin.html");
const ATIVOS = ["enviado", "visualizado", "problema", "conferencia", "devolvido"];
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const brl = (v: unknown) => v == null ? "—" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dig = (s: string) => String(s || "").replace(/\D/g, "");

async function tokenMicrosoft() {
  const r = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(env("MS_TENANT_ID"))}/oauth2/v2.0/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env("MS_CLIENT_ID"), client_secret: env("MS_CLIENT_SECRET"), scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Microsoft recusou o acesso: " + (j.error_description || j.error || r.status));
  return j.access_token as string;
}
async function avisar(assunto: string, titulo: string, corpo: string, osId: string) {
  try {
    const token = await tokenMicrosoft();
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#11192c;max-width:640px"><div style="height:4px;background:#ea572d"></div>
      <h2 style="margin:14px 0 10px;font-size:18px">${titulo}</h2>${corpo}
      <p style="margin-top:18px"><a href="${esc(PAINEL)}?os=${esc(osId)}" style="background:#ea572d;color:#fff;padding:9px 16px;border-radius:6px;text-decoration:none;font-weight:bold">Abrir no plano de ação</a></p>
      <p style="color:#888;font-size:12px;margin-top:18px">E-mail automático do Facilities Facinho — checklist das lojas.</p></div>`;
    await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(REMETENTE)}/sendMail`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: { subject: assunto, body: { contentType: "HTML", content: html }, toRecipients: AVISOS.map((a) => ({ emailAddress: { address: a } })) }, saveToSentItems: true }),
    });
  } catch (e) { console.error("aviso", e); }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  const b = await req.json().catch(() => ({}));
  const tok = String(b.token ?? ""), pin = dig(b.pin ?? "");
  if (tok.length < 20) return json({ erro: "LINK_INVALIDO" }, 401);
  const { data: t } = await sb.from("tecnicos").select("*").eq("token", tok).maybeSingle();
  if (!t || !t.ativo) return json({ erro: "LINK_INVALIDO" }, 401);
  if (t.bloqueado_ate && new Date(t.bloqueado_ate) > new Date()) return json({ erro: "BLOQUEADO" }, 429);
  if (pin.length !== 4 || pin !== dig(t.celular).slice(-4)) {
    const falhas = (t.pin_falhas ?? 0) + 1;
    await sb.from("tecnicos").update({ pin_falhas: falhas >= 8 ? 0 : falhas, bloqueado_ate: falhas >= 8 ? new Date(Date.now() + 30 * 60e3).toISOString() : null }).eq("id", t.id);
    return json({ erro: falhas >= 8 ? "BLOQUEADO" : "PIN_INCORRETO" }, 401);
  }
  if (t.pin_falhas) await sb.from("tecnicos").update({ pin_falhas: 0 }).eq("id", t.id);
  const primeiroNome = t.nome.split(" ")[0];

  const minhaOS = async (id: string) => {
    const { data } = await sb.from("os_tecnico").select("*").eq("id", id).eq("tecnico_id", t.id).maybeSingle();
    return data;
  };
  const resumo = (o: Record<string, unknown>) => `<table style="border-collapse:collapse">
    <tr><td style="padding:3px 12px 3px 0;color:#666">Loja</td><td><b>${esc(o.loja)}</b></td></tr>
    <tr><td style="padding:3px 12px 3px 0;color:#666">Item</td><td>${esc(o.item)} · ${esc(o.item_texto)}</td></tr>
    <tr><td style="padding:3px 12px 3px 0;color:#666">Técnico</td><td>${esc(t.nome)}</td></tr></table>`;

  switch (String(b.acao)) {
    case "entrar": {
      const desde = new Date(Date.now() - 45 * 864e5).toISOString();
      const { data: os } = await sb.from("os_tecnico").select("*").eq("tecnico_id", t.id).or(`status.in.(${ATIVOS.join(",")}),and(status.eq.aprovado,decidido_em.gte.${desde})`).order("prazo", { ascending: true, nullsFirst: false });
      const lista = os ?? [];
      const nomes = [...new Set(lista.map((o) => o.loja))];
      const { data: lojas } = nomes.length ? await sb.from("lojas").select("nome,logradouro,numero,complemento,bairro,cidade,uf").in("nome", nomes) : { data: [] };
      const assinar = async (bucket: string, paths: string[]) => {
        const out: Record<string, string> = {}; const p = [...new Set(paths.filter(Boolean))]; if (!p.length) return out;
        const { data } = await sb.storage.from(bucket).createSignedUrls(p, 6 * 3600); (data ?? []).forEach((d) => { if (d.signedUrl && d.path) out[d.path] = d.signedUrl; }); return out;
      };
      const cids = [...new Set(lista.map((o) => o.compromisso_id).filter(Boolean))];
      const { data: comps } = cids.length ? await sb.from("compromissos").select("id,status").in("id", cids) : { data: [] };
      const PAG: Record<string, string> = { rascunho: "em lançamento", aguardando: "em aprovação", devolvido: "em lançamento", aprovado: "aprovado", pago: "pago", reprovado: "em análise" };
      const pagDe = (id: string | null) => { const c = (comps ?? []).find((x) => x.id === id); return c ? PAG[c.status] ?? c.status : null; };
      const fv = await assinar("fotos", lista.flatMap((o) => o.fotos_vistoria ?? []));
      const fs = await assinar("servicos", lista.flatMap((o) => o.fotos ?? []));
      return json({
        tecnico: { nome: t.nome, primeiro: primeiroNome },
        itens: lista.map((o) => {
          const l = (lojas ?? []).find((x) => x.nome === o.loja);
          const end = l ? [[l.logradouro, l.numero].filter(Boolean).join(", "), l.complemento, l.bairro, [l.cidade, l.uf].filter(Boolean).join("/")].filter(Boolean).join(" · ") : "";
          return { id: o.id, loja: o.loja, endereco: end, item: o.item, item_texto: o.item_texto, obs_vistoria: o.obs_vistoria, urgencia: o.urgencia, orientacao: o.orientacao, prazo: o.prazo,
            status: o.status, novo: o.novo, motivo_devolucao: o.motivo_devolucao, valor_informado: o.valor_informado, valor_aprovado: o.valor_aprovado, observacao: o.observacao,
            problema_tipo: o.problema_tipo, problema_texto: o.problema_texto, concluido_em: o.concluido_em, pagamento: pagDe(o.compromisso_id),
            fotos_vistoria: (o.fotos_vistoria ?? []).map((p: string) => fv[p]).filter(Boolean), fotos: (o.fotos ?? []).map((p: string) => fs[p]).filter(Boolean) };
        }),
      });
    }
    case "visualizar": {
      const o = await minhaOS(String(b.id)); if (!o) return json({ erro: "NAO_ENCONTRADO" }, 404);
      const patch: Record<string, unknown> = { novo: false };
      const primeira = o.status === "enviado" && !o.visualizado_em;
      if (o.status === "enviado") { patch.status = "visualizado"; patch.visualizado_em = new Date().toISOString(); }
      await sb.from("os_tecnico").update(patch).eq("id", o.id);
      if (primeira) await avisar(`${primeiroNome} visualizou: ${o.loja} · ${o.item}`, `${esc(primeiroNome)} visualizou o serviço`, resumo(o), o.id);
      return json({ ok: true });
    }
    case "upload": {
      const o = await minhaOS(String(b.id)); if (!o || !["visualizado", "enviado", "problema", "devolvido"].includes(o.status)) return json({ erro: "NAO_PERMITIDO" }, 400);
      const n = Math.max(1, Math.min(8, Number(b.qtd) || 1)), urls = [];
      for (let i = 0; i < n; i++) {
        const path = `${o.id}/${Date.now()}-${i}-${crypto.randomUUID().slice(0, 6)}.jpg`;
        const { data, error } = await sb.storage.from("servicos").createSignedUploadUrl(path);
        if (error || !data) return json({ erro: "UPLOAD" }, 500);
        urls.push({ path: data.path, token: data.token });
      }
      return json({ urls });
    }
    case "concluir": {
      const o = await minhaOS(String(b.id)); if (!o || !["visualizado", "enviado", "problema", "devolvido"].includes(o.status)) return json({ erro: "NAO_PERMITIDO" }, 400);
      const valor = Number(b.valor), fotos = (Array.isArray(b.fotos) ? b.fotos : []).map(String).filter((p: string) => p.startsWith(o.id + "/")).slice(0, 12);
      if (!isFinite(valor) || valor < 0) return json({ erro: "VALOR" }, 400);
      if (!fotos.length) return json({ erro: "SEM_FOTO" }, 400);
      await sb.from("os_tecnico").update({ status: "conferencia", concluido_em: new Date().toISOString(), valor_informado: Math.round(valor * 100) / 100, observacao: String(b.observacao ?? "").slice(0, 2000) || null, fotos, novo: false, motivo_devolucao: null }).eq("id", o.id);
      await avisar(`Conferir serviço: ${o.loja} · ${o.item} · ${brl(valor)}`, `${esc(primeiroNome)} concluiu o serviço e aguarda sua conferência`,
        resumo(o) + `<p>Valor informado: <b>${brl(valor)}</b> · ${fotos.length} foto(s)</p>${b.observacao ? `<p style="background:#f5f6f8;padding:10px 12px;border-radius:6px">${esc(b.observacao)}</p>` : ""}`, o.id);
      return json({ ok: true });
    }
    case "problema": {
      const o = await minhaOS(String(b.id)); if (!o || !["visualizado", "enviado", "devolvido", "problema"].includes(o.status)) return json({ erro: "NAO_PERMITIDO" }, 400);
      const tipo = String(b.tipo ?? "Outro").slice(0, 60), texto = String(b.texto ?? "").slice(0, 2000);
      await sb.from("os_tecnico").update({ status: "problema", problema_tipo: tipo, problema_texto: texto || null, problema_em: new Date().toISOString(), novo: false }).eq("id", o.id);
      await avisar(`Problema reportado: ${o.loja} · ${o.item}`, `${esc(primeiroNome)} reportou um problema`, resumo(o) + `<p><b>${esc(tipo)}</b>${texto ? `: ${esc(texto)}` : ""}</p>`, o.id);
      return json({ ok: true });
    }
  }
  return json({ erro: "ACAO" }, 400);
});
