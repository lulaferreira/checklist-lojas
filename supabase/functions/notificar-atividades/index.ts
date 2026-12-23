// Supabase Edge Function: e-mails do módulo de atividades (Facilities Facinho), pela conta
// Microsoft 365 facilities@portalnova.com.br. Disparada pelo gatilho do banco
// (supabase/migracao-09-atividades.sql):
//   nova       -> responsável (atividade criada/passada para ele por outra pessoa)
//   validacao  -> gestor(es) (o responsável pediu validação)
//   validada   -> responsável (o gestor concluiu)
//   retornada  -> responsável (o gestor devolveu para "Em andamento")
// Usa os mesmos secrets do notificar-pagamentos: MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET.
import { createClient } from "jsr:@supabase/supabase-js@2";

const env = (k: string, padrao = "") => (Deno.env.get(k) ?? "").trim() || padrao;
const REMETENTE = env("PAGAMENTOS_REMETENTE", "facilities@portalnova.com.br");
const LINK = env("ATIVIDADES_URL", "https://lulaferreira.github.io/checklist-lojas/atividades.html");
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const dataBR = (d?: string | null) => d ? d.slice(0, 10).split("-").reverse().join("/") : "sem prazo";
const PRIOR: Record<string, string> = { alta: "Alta", media: "Média", baixa: "Baixa" };

async function tokenMicrosoft() {
  const r = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(env("MS_TENANT_ID"))}/oauth2/v2.0/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env("MS_CLIENT_ID"), client_secret: env("MS_CLIENT_SECRET"), scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Microsoft recusou o acesso: " + (j.error_description || j.error || r.status));
  return j.access_token as string;
}
async function enviar(para: string[], assunto: string, html: string) {
  const token = await tokenMicrosoft();
  const r = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(REMETENTE)}/sendMail`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ message: { subject: assunto, body: { contentType: "HTML", content: html }, toRecipients: para.map((a) => ({ emailAddress: { address: a } })) }, saveToSentItems: true }),
  });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(`Microsoft não enviou (${r.status}): ${j?.error?.message ?? ""}`); }
}
const moldura = (titulo: string, corpo: string) => `<div style="font-family:Arial,sans-serif;font-size:14px;color:#11192c;max-width:640px">
  <div style="height:4px;background:#ea572d"></div><h2 style="margin:14px 0 10px;font-size:18px">${titulo}</h2>${corpo}
  <p style="margin-top:18px"><a href="${esc(LINK)}" style="background:#ea572d;color:#fff;padding:9px 16px;border-radius:6px;text-decoration:none;font-weight:bold">Abrir atividades</a></p>
  <p style="color:#888;font-size:12px;margin-top:18px">E-mail automático do Facilities Facinho — gestão de atividades.</p></div>`;
const linha = (k: string, v: string) => `<tr><td style="padding:4px 12px 4px 0;color:#666">${k}</td><td style="padding:4px 0">${v}</td></tr>`;

Deno.serve(async (req) => {
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  const { data: cfg } = await sb.from("config_privada").select("valor").eq("chave", "notificar_atividades_segredo").maybeSingle();
  if (!cfg?.valor || req.headers.get("x-webhook-secret") !== cfg.valor) return new Response("não autorizado", { status: 401 });
  const body = await req.json().catch(() => ({}));
  const { data: a } = await sb.from("atividades").select("*").eq("id", body.id).maybeSingle();
  if (!a) return new Response("atividade não encontrada", { status: 404 });
  const { data: membros } = await sb.from("atv_membros").select("*");
  const nome = (e: string) => (membros ?? []).find((m) => m.email.toLowerCase() === String(e).toLowerCase())?.nome?.split(" ")[0] ?? String(e).split("@")[0];
  const quem = nome(body.por);
  const resumo = `<table style="border-collapse:collapse;margin-top:6px">${linha("Atividade", `<b>nº ${a.numero} · ${esc(a.titulo)}</b>`)}${linha("Tipo", esc(a.tipo))}${a.loja ? linha("Loja", esc(a.loja)) : ""}${linha("Prioridade", PRIOR[a.prioridade] ?? a.prioridade)}${linha("Prazo", dataBR(a.prazo))}</table>${a.descricao ? `<p style="background:#f5f6f8;padding:10px 12px;border-radius:6px;white-space:pre-wrap">${esc(a.descricao)}</p>` : ""}`;
  let para: string[] = [], assunto = "", titulo = "", intro = "";
  switch (String(body.evento)) {
    case "nova": para = [a.responsavel]; assunto = `Nova atividade nº ${a.numero}: ${a.titulo}`; titulo = "Você tem uma nova atividade"; intro = `${esc(quem)} direcionou esta atividade para você.`; break;
    case "validacao": para = (membros ?? []).filter((m) => m.papel === "gestor").map((m) => m.email); assunto = `Validar atividade nº ${a.numero}: ${a.titulo}`; titulo = "Atividade aguardando sua validação"; intro = `${esc(quem)} concluiu e pediu a sua validação.`; break;
    case "validada": para = [a.responsavel]; assunto = `Atividade nº ${a.numero} concluída`; titulo = "Atividade validada e concluída"; intro = `${esc(quem)} validou e concluiu a atividade.`; break;
    case "retornada": para = [a.responsavel]; assunto = `Atividade nº ${a.numero} voltou para andamento`; titulo = "Atividade voltou para andamento"; intro = `${esc(quem)} não validou e devolveu a atividade para "Em andamento". Veja o andamento no sistema.`; break;
    default: return new Response("evento desconhecido", { status: 400 });
  }
  para = para.filter((e) => e && e.toLowerCase() !== String(body.por).toLowerCase());
  if (!para.length) return new Response("sem destinatário");
  try {
    await enviar(para, assunto, moldura(titulo, `<p>${intro}</p>${resumo}`));
    await sb.from("atividade_eventos").insert({ atividade_id: a.id, por: "sistema (e-mail)", tipo: "sistema", texto: `e-mail enviado para ${para.join(", ")}` });
    return new Response("ok");
  } catch (e) {
    await sb.from("atividade_eventos").insert({ atividade_id: a.id, por: "sistema (e-mail)", tipo: "sistema", texto: `falha ao enviar e-mail: ${(e as Error).message}` });
    return new Response(String((e as Error).message), { status: 502 });
  }
});
