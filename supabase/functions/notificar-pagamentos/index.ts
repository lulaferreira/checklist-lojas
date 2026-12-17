// Supabase Edge Function: e-mails do módulo de pagamentos, enviados pela conta Microsoft 365
// facilities@portalnova.com.br (Microsoft Graph, sem senha da caixa).
// Disparada pelo gatilho do banco (supabase/migracao-08-emails-pagamentos.sql) quando o status muda:
//   enviado   -> aprovadora (pg_perfis papel = aprovador)
//   aprovado  -> financeiro, com planilha de rateio, NF e boleto anexados; cópia para quem lançou
//   devolvido / reprovado -> quem lançou, com o motivo
// Cada envio (ou falha) fica registrado no histórico do compromisso.
//
// Secrets (Edge Functions > Secrets):
//   MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET   (registro de aplicativo no Entra ID, permissão Mail.Send)
//   PAGAMENTOS_REMETENTE  opcional, padrão facilities@portalnova.com.br
//   EMAIL_FINANCEIRO      opcional, padrão financeiro@portalnova.com.br (vários: separe por vírgula)
//   PAGAMENTOS_URL        opcional, padrão https://lulaferreira.github.io/checklist-lojas/pagamentos.html
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY já existem automaticamente.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { gerarPlanilhaRateio } from "./planilha.ts";

const env = (k: string, padrao = "") => (Deno.env.get(k) ?? "").trim() || padrao;
const REMETENTE = env("PAGAMENTOS_REMETENTE", "facilities@portalnova.com.br");
const FINANCEIRO = env("EMAIL_FINANCEIRO", "financeiro@portalnova.com.br");
const LINK = env("PAGAMENTOS_URL", "https://lulaferreira.github.io/checklist-lojas/pagamentos.html");
const MODELO_URL = env("MODELO_RATEIO_URL", "https://lulaferreira.github.io/checklist-lojas/assets/modelo-importacao-rateio.xlsx");
const LIMITE_ANEXOS = 2_800_000; // a Microsoft aceita até ~3 MB de anexos por envio simples; acima disso vai link

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const brl = (v: unknown) => v == null ? "—" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBR = (d?: string | null) => d ? d.slice(0, 10).split("-").reverse().join("/") : "—";
const lista = (s: string) => s.split(/[,;]/).map((x) => x.trim()).filter(Boolean);
const nomeArquivo = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "-");
const tipoArquivo = (p: string) => {
  const e = p.split(".").pop()!.toLowerCase();
  return ({ pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" } as Record<string, string>)[e] ?? "application/octet-stream";
};

type Anexo = { name: string; contentType: string; bytes: Uint8Array };

async function tokenMicrosoft() {
  const tenant = env("MS_TENANT_ID"), id = env("MS_CLIENT_ID"), segredo = env("MS_CLIENT_SECRET");
  if (!tenant || !id || !segredo) throw new Error("Microsoft ainda não configurada (faltam MS_TENANT_ID, MS_CLIENT_ID ou MS_CLIENT_SECRET)");
  const r = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: segredo, scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Microsoft recusou o acesso: " + (j.error_description || j.error || r.status));
  return j.access_token as string;
}

async function enviar(para: string[], cc: string[], assunto: string, html: string, anexos: Anexo[] = []) {
  const token = await tokenMicrosoft();
  const end = (a: string) => ({ emailAddress: { address: a } });
  const r = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(REMETENTE)}/sendMail`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        subject: assunto,
        body: { contentType: "HTML", content: html },
        toRecipients: para.map(end),
        ccRecipients: cc.map(end),
        attachments: anexos.map((a) => ({ "@odata.type": "#microsoft.graph.fileAttachment", name: a.name, contentType: a.contentType, contentBytes: encodeBase64(a.bytes) })),
      },
      saveToSentItems: true,
    }),
  });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(`Microsoft não enviou (${r.status}): ${j?.error?.message ?? ""}`.trim());
  }
}

const moldura = (titulo: string, corpo: string) => `<div style="font-family:Arial,sans-serif;font-size:14px;color:#13201e;max-width:680px">
  <h2 style="margin:0 0 10px;font-size:18px">${titulo}</h2>${corpo}
  <p style="margin-top:18px"><a href="${esc(LINK)}" style="background:#0f6b5c;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none">Abrir o sistema de pagamentos</a></p>
  <p style="color:#888;font-size:12px;margin-top:18px">E-mail automático do sistema de pagamentos — Facilities.</p></div>`;
const linha = (k: string, v: string) => `<tr><td style="padding:4px 10px 4px 0;color:#666;vertical-align:top">${k}</td><td style="padding:4px 0">${v}</td></tr>`;

Deno.serve(async (req) => {
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  const { data: cfg } = await sb.from("config_privada").select("valor").eq("chave", "notificar_pagamentos_segredo").maybeSingle();
  if (!cfg?.valor || req.headers.get("x-webhook-secret") !== cfg.valor) return new Response("não autorizado", { status: 401 });

  const body = await req.json().catch(() => ({}));
  const evento = String(body.evento ?? "");

  // Teste: { evento: "teste", para: "alguem@portalnova.com.br" }
  if (evento === "teste") {
    try {
      await enviar(lista(String(body.para ?? REMETENTE)), [], "Teste — e-mails do sistema de pagamentos",
        moldura("Teste de envio", `<p>Se você recebeu esta mensagem, o envio pela conta ${esc(REMETENTE)} está funcionando.</p>`));
      return new Response("teste enviado");
    } catch (e) { return new Response(String((e as Error).message), { status: 502 }); }
  }

  const { data: c, error } = await sb.from("compromissos")
    .select("*, fornecedor:fornecedores(*), rateio:compromisso_rateio(*), parcelas:compromisso_parcelas(*)")
    .eq("id", body.id).maybeSingle();
  if (error || !c) return new Response("compromisso não encontrado", { status: 404 });

  const registrar = (acao: string, detalhe: string) =>
    sb.from("compromisso_historico").insert({ compromisso_id: c.id, por: "sistema (e-mail)", acao, detalhe });

  const f = c.fornecedor ?? {};
  const rateio = (c.rateio ?? []).sort((a: { id: number }, b: { id: number }) => a.id - b.id);
  const parcelas = (c.parcelas ?? []).sort((a: { numero: number }, b: { numero: number }) => a.numero - b.numero);
  const ccs = [...new Set(rateio.map((r: { centro_custo: string }) => r.centro_custo))] as string[];
  const cts = [...new Set(rateio.map((r: { conta_contabil: string }) => r.conta_contabil))] as string[];
  const [{ data: centros }, { data: contas }] = await Promise.all([
    sb.from("centros_custo").select("codigo, descricao").in("codigo", ccs),
    sb.from("contas_contabeis").select("codigo, descricao").in("codigo", cts),
  ]);
  const nome = (cad: { codigo: string; descricao: string }[] | null, cod: string) => { const x = cad?.find((i) => i.codigo === cod); return x ? `${x.codigo} - ${x.descricao}` : cod; };

  const resumo = `<table style="border-collapse:collapse;font-size:14px;margin-bottom:12px">
    ${linha("Nº", String(c.numero))}${linha("Fornecedor", `<b>${esc(f.nome)}</b>${f.documento ? ` · ${esc(f.documento)}` : ""}`)}
    ${linha("Descrição", esc(c.descricao))}${linha("Valor total", `<b>${brl(c.valor_total)}</b>`)}
    ${c.numero_nf ? linha("NF", esc(c.numero_nf)) : ""}${linha("Forma de pagamento", esc(c.forma_pagamento || "—"))}
    ${linha("Lançado por", esc(c.lancado_por_email))}</table>`;
  const tabParcelas = `<p style="margin:12px 0 4px"><b>Pagamento</b></p><table style="border-collapse:collapse;font-size:13px">
    ${parcelas.map((p: { numero: number; vencimento: string; valor: number }) => `<tr><td style="padding:3px 12px 3px 0">Parcela ${p.numero}</td><td style="padding:3px 12px 3px 0">${dataBR(p.vencimento)}</td><td style="padding:3px 0;text-align:right">${brl(p.valor)}</td></tr>`).join("")}</table>`;
  const tabRateio = `<p style="margin:12px 0 4px"><b>Rateio</b></p><table style="border-collapse:collapse;font-size:13px">
    ${rateio.map((r: { centro_custo: string; conta_contabil: string; valor: number }) => `<tr><td style="padding:3px 12px 3px 0">${esc(nome(centros, r.centro_custo))}</td><td style="padding:3px 12px 3px 0">${esc(nome(contas, r.conta_contabil))}</td><td style="padding:3px 0;text-align:right">${brl(r.valor)}</td></tr>`).join("")}</table>`;
  const titulo = `Nº ${c.numero} — ${f.nome ?? ""} — ${brl(c.valor_total)}`;

  try {
    if (evento === "enviado") {
      const { data: aprov } = await sb.from("pg_perfis").select("email").eq("papel", "aprovador");
      const para = (aprov ?? []).map((x) => x.email);
      if (!para.length) throw new Error("nenhuma aprovadora cadastrada");
      await enviar(para, [], `Aguardando sua aprovação: ${titulo}`,
        moldura("Pagamento aguardando sua aprovação", resumo + tabParcelas + tabRateio));
      await registrar("E-mail enviado para aprovação", para.join(", "));

    } else if (evento === "aprovado") {
      const banco = [f.banco && `Banco ${esc(f.banco)}`, f.agencia && `Ag. ${esc(f.agencia)}`, f.conta && `Conta ${esc(f.conta)}${f.tipo_conta ? ` (${esc(f.tipo_conta)})` : ""}`].filter(Boolean).join(" · ");
      const dadosPgto = `<p style="margin:12px 0 4px"><b>Dados para pagamento</b></p><table style="border-collapse:collapse;font-size:13px">
        ${linha("Favorecido", `${esc(f.nome)}${f.documento ? ` · ${esc(f.documento)}` : ""}`)}${banco ? linha("Conta", banco) : ""}${f.pix ? linha("PIX", esc(f.pix)) : ""}</table>`;

      const anexos: Anexo[] = [], links: string[] = [], avisos: string[] = [];
      let total = 0;
      // 1) planilha de rateio no modelo do financeiro
      try {
        const modelo = await (await fetch(MODELO_URL)).arrayBuffer();
        const { arquivo, faltando } = await gerarPlanilhaRateio(modelo, rateio, contas ?? [], centros ?? []);
        anexos.push({ name: nomeArquivo(`Rateio - No ${c.numero} - ${f.nome ?? ""}${c.numero_nf ? " - NF " + c.numero_nf : ""}.xlsx`), contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes: arquivo });
        total += arquivo.length;
        if (faltando.length) avisos.push(`Atenção: ${faltando.join(", ")} não está na lista do modelo de importação.`);
      } catch (e) { avisos.push("Não foi possível gerar a planilha de rateio; baixe-a pelo sistema."); console.error(e); }
      // 2) NF e boleto
      for (const [rotulo, caminho] of [["NF", c.nf_path], ["Boleto", c.boleto_path]] as [string, string | null][]) {
        if (!caminho) continue;
        const { data: blob } = await sb.storage.from("pagamentos").download(caminho);
        const ext = caminho.split(".").pop();
        const bytes = blob ? new Uint8Array(await blob.arrayBuffer()) : null;
        if (bytes && total + bytes.length <= LIMITE_ANEXOS) {
          anexos.push({ name: nomeArquivo(`${rotulo} - No ${c.numero}.${ext}`), contentType: tipoArquivo(caminho), bytes }); total += bytes.length;
        } else {
          const { data: s } = await sb.storage.from("pagamentos").createSignedUrl(caminho, 60 * 60 * 24 * 30);
          if (s?.signedUrl) links.push(`<a href="${esc(s.signedUrl)}">Baixar ${rotulo}</a> (link válido por 30 dias)`);
        }
      }
      const extras = (links.length ? `<p>${links.join("<br>")}</p>` : "") + avisos.map((a) => `<p style="color:#b35c00">${esc(a)}</p>`).join("");
      const para = lista(FINANCEIRO);
      const cc = [c.lancado_por_email].filter((x) => x && !para.includes(x));
      await enviar(para, cc, `Pagamento aprovado: ${titulo}`,
        moldura("Pagamento aprovado — pode programar", `<p>Aprovado por ${esc(c.decidido_por || "—")} em ${dataBR(c.decidido_em)}.</p>` + resumo + dadosPgto + tabParcelas + tabRateio + extras), anexos);
      await registrar("E-mail enviado ao financeiro", [...para, ...cc].join(", ") + ` · ${anexos.length} anexo(s)`);

    } else if (evento === "devolvido" || evento === "reprovado") {
      const dev = evento === "devolvido";
      await enviar([c.lancado_por_email], [], `${dev ? "Devolvido para ajuste" : "Reprovado"}: ${titulo}`,
        moldura(dev ? "Compromisso devolvido para ajuste" : "Compromisso reprovado",
          `<p style="background:#fff4e5;padding:10px;border-radius:6px"><b>Motivo:</b> ${esc(c.motivo || "—")}</p>` + resumo));
      await registrar(`E-mail de ${dev ? "devolução" : "reprovação"} enviado`, c.lancado_por_email);
    } else {
      return new Response("evento ignorado");
    }
    return new Response("ok");
  } catch (e) {
    const msg = String((e as Error).message ?? e);
    console.error(msg);
    await registrar("E-mail não enviado", msg.slice(0, 500));
    return new Response(msg, { status: 502 });
  }
});
