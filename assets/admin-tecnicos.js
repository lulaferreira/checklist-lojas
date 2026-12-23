// Painel do checklist — técnicos e ordens de serviço do plano de ação.
// O técnico recebe pelo WhatsApp o link pessoal (tecnico.html#t=TOKEN) e entra com o PIN
// (4 últimos dígitos do celular). Aqui o administrador direciona itens, confere e aprova.
const OS_ST = { enviado:["Enviado","st-afazer"], visualizado:["Visualizado","st-validacao"], problema:["Problema reportado","pr-alta"],
  conferencia:["Aguardando conferência","pr-media"], devolvido:["Devolvido ao técnico","st-andamento"], aprovado:["Aprovado","st-ok"], cancelado:["Cancelado","st-cancel"] };
S.tecs = []; S.os = {}; S.osTodas = [];
const dlgT = $("#dlg");
function abrirDlgT(html){ dlgT.innerHTML = html; if (!dlgT.open) dlgT.showModal(); dlgT.scrollTop = 0; }
function fecharDlgT(){ if (dlgT.open) dlgT.close(); dlgT.innerHTML = ""; }
dlgT.addEventListener("click", e=>{ if (e.target.closest("[data-close]")) fecharDlgT(); });
const digT = s => String(s||"").replace(/\D/g,"");
const foneBR = s => { const d = digT(s); return d.length>=10 ? `(${d.slice(0,2)}) ${d.slice(2,-4)}-${d.slice(-4)}` : s; };
const tecDe = id => S.tecs.find(t=>t.id===id) || {nome:"—", celular:"", token:""};
const linkTec = t => location.origin + location.pathname.replace(/[^/]*$/,"") + "tecnico.html#t=" + t.token;
const waLink = (cel, txt) => `https://wa.me/55${digT(cel)}?text=${encodeURIComponent(txt)}`;
const hojeT = () => new Date().toLocaleDateString("en-CA");
const fmtDT = ts => ts ? new Date(ts).toLocaleString("pt-BR",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}) : "";

async function carregarTecnicos(){
  const [t, o] = await Promise.all([sb.from("tecnicos").select("*").order("nome"), sb.from("os_tecnico").select("*").order("enviado_em",{ascending:false}).limit(5000)]);
  if (t.error){ S.semTecnicos = true; return; }
  S.tecs = t.data||[]; S.osTodas = o.data||[]; S.os = {};
  const cids = [...new Set(S.osTodas.map(x=>x.compromisso_id).filter(Boolean))], fids = [...new Set(S.tecs.map(x=>x.fornecedor_id).filter(Boolean))];
  const [cp, fo, lj] = await Promise.all([
    cids.length ? sb.from("compromissos").select("id,numero,status").in("id", cids) : {data:[]},
    fids.length ? sb.from("fornecedores").select("id,nome,documento,pix,banco,conta").in("id", fids) : {data:[]},
    sb.from("lojas").select("nome,centro_custo")]);
  S.comp = Object.fromEntries((cp.data||[]).map(c=>[c.id,c])); S.forn = Object.fromEntries((fo.data||[]).map(f=>[f.id,f]));
  S.lojaCC = Object.fromEntries((lj.data||[]).map(l=>[l.nome,l.centro_custo]));
  const ccs = [...new Set(Object.values(S.lojaCC).filter(Boolean))];
  const cc = ccs.length ? await sb.from("centros_custo").select("codigo,descricao").in("codigo", ccs) : {data:[]};
  S.ccDesc = Object.fromEntries((cc.data||[]).map(c=>[c.codigo,c.descricao]));
  for (const x of S.osTodas){ const k = keyOf(x.checklist_id, x.item); if (x.status!=="cancelado" && !S.os[k]) S.os[k] = x; }
}
function celTecnico(k){
  if (S.semTecnicos) return '<span class="muted">—</span>';
  const o = S.os[k], ac = S.acoes[k];
  if (!o || (o.status==="aprovado" && ac && ac.status!=="concluido")){
    if (ac && ac.status==="concluido") return '<span class="muted">—</span>';
    return `<button class="btn small" data-dir="${esc(k)}">Direcionar</button>`;
  }
  const [t,c] = OS_ST[o.status]||[o.status,""];
  if (o.status==="aprovado" && o.compromisso_id){ const cp = S.comp[o.compromisso_id]; const ct = cp ? (COMP_ST[cp.status]||cp.status) : "faturado";
    return `<button class="linkbtn" data-os="${o.id}" style="text-align:left"><span class="pill st-ok">Faturado${cp?` nº ${cp.numero}`:""}</span><div class="note" style="margin-top:3px">${esc(ct)}</div></button>`; }
  return `<button class="linkbtn" data-os="${o.id}" style="text-align:left"><span class="pill ${c}">${t}</span><div class="note" style="margin-top:3px">${esc(tecDe(o.tecnico_id).nome)}</div></button>`;
}
$("#t-plano").addEventListener("click", e=>{
  const d = e.target.closest("[data-dir]"); if (d){ e.preventDefault(); direcionar(d.dataset.dir); return; }
  const o = e.target.closest("[data-os]"); if (o){ e.preventDefault(); abrirOS(o.dataset.os); }
});
function itemDe(k){ const [cid,item] = k.split("|"); const s = S.rows.find(r=>r.id===cid), q = QMAP[item], a = s?.respostas?.[item] || {}; return { cid, item, s, q, a }; }

function direcionar(k, trocar){
  const { cid, item, s, q, a } = itemDe(k); if (!s || !q) return;
  const ativos = S.tecs.filter(t=>t.ativo);
  if (!ativos.length){ setStatus("Cadastre um técnico na aba Técnicos antes de direcionar.","warn"); return; }
  abrirDlgT(`<form id="f-dir" novalidate>
    <div class="dlg-h"><h2>Direcionar item ao técnico</h2><button type="button" class="btn small" data-close>Fechar</button></div>
    <div class="dlg-b">
      <p style="margin:0 0 12px"><b>${esc(s.loja)}</b> · <span class="mono muted">${item}</span> ${esc(q.t)}<br><span class="note">${esc(a.obs||"")}${a.urg?` · urgência: ${esc(URG_LABEL[a.urg]||a.urg)}`:""} · ${(a.fotos||[]).length} foto(s) da vistoria</span></p>
      <div class="fgrid">
        <label>Técnico *<select name="tec">${ativos.map(t=>`<option value="${t.id}">${esc(t.nome)}${t.regiao?" · "+esc(t.regiao):""}</option>`).join("")}</select></label>
        <label>Prazo<input type="date" name="prazo" value="${(()=>{const d=new Date(); d.setDate(d.getDate()+(a.urg==="imediato"?2:a.urg==="d30"?15:30)); return d.toLocaleDateString("en-CA");})()}"></label>
        <label class="wall">Orientação para o técnico<textarea name="ori" rows="3" maxlength="1500" placeholder="O que fazer, com quem falar na loja, material…"></textarea></label>
      </div>
    </div>
    <div class="dlg-f"><span class="note" id="dir-msg" style="margin-right:auto"></span><button type="button" class="btn" data-close>Cancelar</button><button class="btn primary" type="submit">Salvar e preparar WhatsApp</button></div>
  </form>`);
  $("#f-dir").addEventListener("submit", async e=>{ e.preventDefault(); const f = e.target, msg = $("#dir-msg");
    f.querySelectorAll("button").forEach(b=>b.disabled = true); msg.textContent = "Salvando…";
    if (trocar){ const { error } = await sb.from("os_tecnico").update({ status:"cancelado", decidido_em:new Date().toISOString() }).eq("id", trocar); if (error){ msg.textContent = "Não foi possível trocar o técnico."; f.querySelectorAll("button").forEach(b=>b.disabled=false); return; } }
    const row = { checklist_id:cid, item, loja:s.loja, item_texto:q.t, obs_vistoria:a.obs||null, urgencia:a.urg||null, fotos_vistoria:a.fotos||[], tecnico_id:f.tec.value, prazo:f.prazo.value||null, orientacao:f.ori.value.trim()||null };
    const { data, error } = await sb.from("os_tecnico").insert(row).select().single();
    if (error){ f.querySelectorAll("button").forEach(b=>b.disabled = false); msg.textContent = /duplicate|unique/i.test(error.message) ? "Este item já está direcionado. Atualize a página." : "Não foi possível salvar: " + error.message; return; }
    const ac = S.acoes[k]; if (!ac || ac.status==="nao_iniciado"){ const r = {checklist_id:cid, item, status:"agendado", valor:ac?.valor??null, fornecedor:tecDe(row.tecnico_id).nome, data_prevista:row.prazo, data_conclusao:null}; const up = await sb.from("acoes").upsert(r,{onConflict:"checklist_id,item"}).select().single(); if (!up.error) S.acoes[k] = up.data; }
    await carregarTecnicos(); renderPlano(); telaWhats(data, "novo");
  });
}
function textoWhats(o, tipo){
  const t = tecDe(o.tecnico_id), p = t.nome.split(" ")[0], prazo = o.prazo ? o.prazo.split("-").reverse().join("/") : "a combinar";
  const pin = "No primeiro acesso, digite os 4 últimos números do seu celular.";
  if (tipo==="devolvido") return `Olá, ${p}! O serviço da *${o.loja}* (${o.item_texto}) voltou para você ajustar:\n"${o.motivo_devolucao||""}"\nVeja no seu painel: ${linkTec(t)}`;
  if (tipo==="link") return `Olá, ${p}! Este é o seu painel de serviços do Facilities Portal. Guarde este link:\n${linkTec(t)}\n${pin}`;
  return `Olá, ${p}! Você tem um novo serviço do Facilities Portal:\n*${o.loja}*: ${o.item_texto}\nPrazo: ${prazo}\nVeja os detalhes no seu painel: ${linkTec(t)}\n${pin}`;
}
function telaWhats(o, tipo){
  const t = tecDe(o.tecnico_id), txt = textoWhats(o, tipo);
  abrirDlgT(`<div class="dlg-h"><h2>Enviar pelo WhatsApp</h2><button class="btn small" data-close>Fechar</button></div>
    <div class="dlg-b"><div class="alert ok" style="margin-bottom:12px">Item direcionado para <b>${esc(t.nome)}</b>. Agora envie a mensagem para ele.</div>
      <div style="background:#d9fdd3;border-radius:10px;padding:12px;white-space:pre-wrap;color:#11192c;font-size:14px">${esc(txt)}</div>
      <p class="note">Celular: ${esc(foneBR(t.celular))}. O botão abre o seu WhatsApp com a mensagem pronta; é só apertar enviar.</p></div>
    <div class="dlg-f"><button class="btn" id="cp-msg">Copiar mensagem</button><a class="btn primary" style="background:#1f9d55;border-color:#1f9d55" href="${esc(waLink(t.celular, txt))}" target="_blank" rel="noopener">Abrir WhatsApp</a></div>`);
  $("#cp-msg").onclick = async ()=>{ try{ await navigator.clipboard.writeText(txt); $("#cp-msg").textContent = "Copiada"; }catch(e){ $("#cp-msg").textContent = "Não foi possível copiar"; } };
}

async function abrirOS(id){
  let o = S.osTodas.find(x=>x.id===id); if (!o) return;
  const t = tecDe(o.tecnico_id), k = keyOf(o.checklist_id, o.item);
  const urls = {}; if ((o.fotos||[]).length){ const { data } = await sb.storage.from("servicos").createSignedUrls(o.fotos, 3600); (data||[]).forEach(d=>{ if (d.signedUrl) urls[d.path] = d.signedUrl; }); }
  const antes = (o.fotos_vistoria||[]).map(p=>S.fotoUrl[p]).filter(Boolean);
  const [st,c] = OS_ST[o.status]||[o.status,""];
  const linha = (rot, v) => v ? `<div><span class="eyebrow">${rot}</span><div>${v}</div></div>` : "";
  abrirDlgT(`<div class="dlg-h"><div><span class="eyebrow">${esc(o.loja)} · item ${esc(o.item)}</span><h2 style="margin-top:2px">${esc(o.item_texto)}</h2></div><span class="row" style="gap:6px"><span class="pill ${c}">${st}</span><button class="btn small" data-close>Fechar</button></span></div>
    <div class="dlg-b">
      <div class="atv-meta">${linha("Técnico", esc(t.nome))}${linha("Prazo", o.prazo?o.prazo.split("-").reverse().join("/"):"—")}${linha("Enviado", fmtDT(o.enviado_em))}${linha("Visualizado", fmtDT(o.visualizado_em)||"ainda não")}${o.concluido_em?linha("Concluído", fmtDT(o.concluido_em)):""}</div>
      ${o.orientacao ? `<p class="atv-desc"><b>Orientação:</b> ${esc(o.orientacao)}</p>` : ""}
      ${o.status==="problema" ? `<div class="alert bad" style="margin-top:12px"><b>Problema reportado:</b> ${esc(o.problema_tipo)}${o.problema_texto?` · ${esc(o.problema_texto)}`:""} <span class="note">(${fmtDT(o.problema_em)})</span></div>` : ""}
      ${o.status==="devolvido" ? `<div class="alert warn" style="margin-top:12px"><b>Devolvido ao técnico:</b> ${esc(o.motivo_devolucao||"")}</div>` : ""}
      ${["conferencia","aprovado"].includes(o.status) || (o.fotos||[]).length ? `<div class="fsec"><h3>Serviço informado pelo técnico</h3>
        <div class="grid2" style="gap:14px">
          <div><span class="eyebrow">Antes (vistoria)</span><div class="thumbs" style="margin-top:6px">${antes.map(u=>`<a href="${esc(u)}" target="_blank" rel="noopener"><figure><img src="${esc(u)}" alt="Antes"></figure></a>`).join("")||'<span class="note">sem fotos</span>'}</div></div>
          <div><span class="eyebrow">Depois (técnico)</span><div class="thumbs" style="margin-top:6px">${(o.fotos||[]).map(p=>urls[p]?`<a href="${esc(urls[p])}" target="_blank" rel="noopener"><figure><img src="${esc(urls[p])}" alt="Depois"></figure></a>`:"").join("")}</div></div>
        </div>
        <p style="margin:10px 0 0">Valor informado: <b>${brl(o.valor_informado)}</b>${o.observacao?` · "${esc(o.observacao)}"`:""}</p>
        ${o.status==="aprovado" ? `<p class="note">Aprovado por ${esc(o.decidido_por||"")} em ${fmtDT(o.decidido_em)} · valor aprovado ${brl(o.valor_aprovado)}</p>` : ""}
      </div>` : ""}
      ${o.status==="conferencia" ? `<div class="fsec"><h3>Conferência</h3><div class="fgrid">
          <label>Valor aprovado (R$)<input id="os-valor" inputmode="decimal" value="${o.valor_informado!=null?Number(o.valor_informado).toLocaleString("pt-BR",{minimumFractionDigits:2}):""}"></label>
          <label class="w2">Motivo (só para devolver)<input id="os-motivo" maxlength="500" placeholder="Ex.: faltou a foto da placa acesa"></label></div></div>` : ""}
    </div>
    <div class="dlg-f"><span class="note" id="os-msg" style="margin-right:auto"></span>
      ${!["aprovado","cancelado"].includes(o.status) ? `<button class="btn small" id="os-cancelar">Cancelar direcionamento</button><button class="btn small" id="os-trocar">Trocar técnico</button><a class="btn small" href="${esc(waLink(t.celular, textoWhats(o, o.status==="devolvido"?"devolvido":"novo")))}" target="_blank" rel="noopener">Reenviar WhatsApp</a>` : ""}
      ${o.status==="conferencia" ? `<button class="btn" id="os-devolver">Devolver ao técnico</button><button class="btn primary" id="os-aprovar">Aprovar e concluir item</button>` : ""}
    </div>`);
  const msg = $("#os-msg"), quem = $("#user-email").textContent;
  $("#os-trocar") && ($("#os-trocar").onclick = ()=>direcionar(k, o.id));
  $("#os-cancelar") && ($("#os-cancelar").onclick = async ()=>{ const { error } = await sb.from("os_tecnico").update({ status:"cancelado", decidido_em:new Date().toISOString(), decidido_por:quem }).eq("id", o.id);
    if (error){ msg.textContent = "Não foi possível cancelar."; return; } fecharDlgT(); await carregarTecnicos(); renderPlano(); setStatus("Direcionamento cancelado. O item saiu do painel do técnico.","ok"); });
  $("#os-devolver") && ($("#os-devolver").onclick = async ()=>{ const mot = $("#os-motivo").value.trim(); if (!mot){ msg.style.color = "var(--bad)"; msg.textContent = "Escreva o motivo da devolução."; $("#os-motivo").focus(); return; }
    const { data, error } = await sb.from("os_tecnico").update({ status:"devolvido", motivo_devolucao:mot, novo:true, decidido_em:new Date().toISOString(), decidido_por:quem }).eq("id", o.id).select().single();
    if (error){ msg.textContent = "Não foi possível devolver."; return; } await carregarTecnicos(); renderPlano(); telaWhats(data, "devolvido"); });
  $("#os-aprovar") && ($("#os-aprovar").onclick = async ()=>{ const v = parseBRL($("#os-valor").value); if (v==null || Number.isNaN(v)){ msg.style.color = "var(--bad)"; msg.textContent = "Informe o valor aprovado."; return; }
    $("#os-aprovar").disabled = true; msg.textContent = "Aprovando…";
    const { error } = await sb.from("os_tecnico").update({ status:"aprovado", valor_aprovado:v, decidido_em:new Date().toISOString(), decidido_por:quem }).eq("id", o.id);
    if (error){ $("#os-aprovar").disabled = false; msg.textContent = "Não foi possível aprovar."; return; }
    const ac = acaoDe(o.checklist_id, o.item);
    const r = { checklist_id:o.checklist_id, item:o.item, status:"concluido", valor:v, fornecedor:t.nome.slice(0,120), data_prevista:ac.data_prevista||o.prazo, data_conclusao:hojeT() };
    const up = await sb.from("acoes").upsert(r,{onConflict:"checklist_id,item"}).select().single(); if (!up.error) S.acoes[k] = up.data;
    fecharDlgT(); await carregarTecnicos(); renderPlano(); setStatus(`Serviço aprovado: ${esc(o.loja)} · ${brl(v)}. O item foi concluído no plano de ação.`,"ok"); });
}
function abrirOSdaURL(){ const id = new URLSearchParams(location.search).get("os"); if (!id || S._osAberta===id) return; S._osAberta = id; if (S.osTodas.find(x=>x.id===id)){ abrirAba("plano"); abrirOS(id); } }

/* ---------- Aba: Técnicos ---------- */
function renderTecnicos(){
  const el = $("#t-tecnicos");
  if (S.semTecnicos){ el.innerHTML = `<div class="empty">O cadastro de técnicos ainda não existe no banco (migracao-10-tecnicos.sql).</div>`; return; }
  const ab = id => S.osTodas.filter(o=>o.tecnico_id===id && ["enviado","visualizado","problema","devolvido"].includes(o.status)).length;
  const cf = id => S.osTodas.filter(o=>o.tecnico_id===id && o.status==="conferencia").length;
  el.innerHTML = `<div class="panel"><div class="sec-h"><h3>Técnicos</h3><button class="btn primary small" id="tec-novo">+ Novo técnico</button></div>
    <p class="note" style="margin-top:0">Cada técnico tem um link pessoal para o painel "Meus serviços". No primeiro acesso em cada celular ele digita os 4 últimos números do próprio celular. Se o link vazar ou o técnico sair, use "Gerar novo link".</p>
    <div class="scroll"><table class="plano"><thead><tr><th>Nome</th><th>Celular</th><th>Região</th><th class="num">A fazer</th><th class="num">Em conferência</th><th>Situação</th><th></th></tr></thead><tbody>
    ${S.tecs.map(t=>`<tr><td><b>${esc(t.nome)}</b></td><td class="mono">${esc(foneBR(t.celular))}${digT(t.celular).length!==11?' <span class="pill pr-alta" title="Celular com quantidade de dígitos diferente de 11">conferir nº</span>':""}</td><td>${esc(t.regiao||"—")}</td>
      <td class="num">${ab(t.id)}</td><td class="num">${cf(t.id)}</td><td>${t.ativo?'<span class="pill st-ok">Ativo</span>':'<span class="pill st-cancel">Inativo</span>'}</td>
      <td><span class="row" style="gap:6px;flex-wrap:nowrap"><a class="btn small" href="${esc(waLink(t.celular, textoWhats({tecnico_id:t.id},"link")))}" target="_blank" rel="noopener">Enviar link</a><button class="btn small" data-cp="${t.id}">Copiar link</button><button class="btn small" data-ed="${t.id}">Editar</button></span></td></tr>`).join("")}
    </tbody></table></div></div>`;
  $("#tec-novo").onclick = ()=>formTecnico(null);
  el.querySelectorAll("[data-ed]").forEach(b=>b.onclick = ()=>formTecnico(S.tecs.find(t=>t.id===b.dataset.ed)));
  el.querySelectorAll("[data-cp]").forEach(b=>b.onclick = async ()=>{ try{ await navigator.clipboard.writeText(linkTec(S.tecs.find(t=>t.id===b.dataset.cp))); b.textContent = "Copiado"; }catch(e){ b.textContent = "Erro"; } });
}
function formTecnico(t){
  abrirDlgT(`<form id="f-tec" novalidate><div class="dlg-h"><h2>${t?"Editar técnico":"Novo técnico"}</h2><button type="button" class="btn small" data-close>Fechar</button></div>
    <div class="dlg-b"><div class="fgrid">
      <label class="w2">Nome e sobrenome *<input name="nome" maxlength="80" value="${esc(t?.nome||"")}"></label>
      <label>Celular com DDD *<input name="cel" inputmode="tel" maxlength="20" value="${esc(t?foneBR(t.celular):"")}" placeholder="(81) 99999-9999"></label>
      <label>Região<input name="reg" maxlength="30" value="${esc(t?.regiao||"")}" placeholder="PE, SP…"></label>
      ${t?`<label style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" name="ativo" ${t.ativo?"checked":""} style="width:18px;height:18px"> Ativo</label>`:""}
    </div>
    ${t?`<div class="fsec"><h3>Link pessoal</h3><p class="note" style="margin-top:0">Gerar um novo link desativa o atual na hora. Depois envie o novo link ao técnico.</p><button type="button" class="btn small" id="tec-novolink">Gerar novo link</button></div>`:""}</div>
    <div class="dlg-f"><span class="note" id="tec-msg" style="margin-right:auto"></span><button type="button" class="btn" data-close>Cancelar</button><button class="btn primary" type="submit">Salvar</button></div></form>`);
  const f = $("#f-tec"), msg = $("#tec-msg");
  f.addEventListener("submit", async e=>{ e.preventDefault(); const cel = digT(f.cel.value);
    if (f.nome.value.trim().length<3){ msg.textContent = "Informe o nome e sobrenome."; return; }
    if (cel.length<10 || cel.length>11){ msg.textContent = "Celular inválido: use DDD + número (11 dígitos)."; return; }
    const row = { nome:f.nome.value.trim(), celular:cel, regiao:f.reg.value.trim()||null }; if (t) row.ativo = f.ativo.checked;
    const r = t ? await sb.from("tecnicos").update(row).eq("id", t.id) : await sb.from("tecnicos").insert(row);
    if (r.error){ msg.textContent = "Não foi possível salvar: " + r.error.message; return; }
    fecharDlgT(); await carregarTecnicos(); renderTecnicos(); });
  $("#tec-novolink") && ($("#tec-novolink").onclick = async ()=>{ const novo = Array.from(crypto.getRandomValues(new Uint8Array(24))).map(b=>b.toString(16).padStart(2,"0")).join("");
    const { error } = await sb.from("tecnicos").update({ token:novo }).eq("id", t.id);
    if (error){ msg.textContent = "Não foi possível gerar."; return; } await carregarTecnicos(); fecharDlgT(); renderTecnicos(); setStatus(`Novo link gerado para ${esc(t.nome)}. Clique em "Enviar link" para mandar ao técnico.`,"ok"); });
}

/* ---------- Aba: A faturar (serviços aprovados → compromisso de pagamento) ---------- */
const COMP_ST = { rascunho:"Rascunho no pagamentos", aguardando:"Aguardando aprovação", aprovado:"Pagamento aprovado", pago:"Pago", reprovado:"Reprovado", devolvido:"Devolvido para ajuste" };
const CONTA_PADRAO = "05.01.00.019";
const PAG_URL = location.pathname.replace(/[^/]*$/,"") + "pagamentos.html";
S.fatSel = new Set();
const aFaturar = o => o.status==="aprovado" && (!o.compromisso_id || S.comp[o.compromisso_id]?.status==="reprovado");
function renderFaturar(){
  const el = $("#t-faturar");
  if (S.semTecnicos){ el.innerHTML = `<div class="empty">Cadastro de técnicos indisponível.</div>`; return; }
  const L = S.osTodas.filter(aFaturar), grupos = {};
  L.forEach(o=>(grupos[o.tecnico_id] ||= []).push(o));
  [...S.fatSel].forEach(id=>{ if (!L.some(o=>o.id===id)) S.fatSel.delete(id); });
  const fat = S.osTodas.filter(o=>o.status==="aprovado" && o.compromisso_id && !aFaturar(o)).slice(0,30);
  const fornOk = f => f && f.documento && (f.pix || (f.banco && f.conta));
  el.innerHTML = `<div class="panel"><div class="sec-h"><h3>A faturar</h3></div>
    <p class="note" style="margin-top:0">Serviços de técnicos aprovados que ainda não viraram pagamento. Marque os itens de um técnico e clique em "Gerar compromisso": o lançamento é criado como <b>rascunho</b> no sistema de pagamentos, com o rateio por loja, a conta ${CONTA_PADRAO} e as fotos de antes e depois. Lá você confere, anexa a NF e envia para aprovação.</p>
    ${!L.length ? `<div class="empty">Nenhum serviço aprovado aguardando faturamento.</div>` : Object.entries(grupos).map(([tid, os])=>{
      const t = tecDe(tid), f = S.forn[t.fornecedor_id], sel = os.filter(o=>S.fatSel.has(o.id)), tot = sel.reduce((s,o)=>s+Number(o.valor_aprovado||0),0);
      return `<div class="fat-g"><div class="fat-h"><div><b>${esc(t.nome)}</b> <span class="note">· ${os.length} serviço(s) · ${brl(os.reduce((s,o)=>s+Number(o.valor_aprovado||0),0))}</span>
          ${fornOk(f) ? "" : `<div class="note" style="color:var(--warn)">Pré-cadastro de fornecedor: falta ${f?.documento?"":"CPF/CNPJ"}${!f?.documento && !(f?.pix||f?.conta)?" e ":""}${(f?.pix||f?.conta)?"":"PIX/dados bancários"}. Complete em Pagamentos → Cadastros → Fornecedores.</div>`}</div>
        <button class="btn primary small" data-gerar="${tid}" ${sel.length?"":"disabled"}>Gerar compromisso${sel.length?` (${sel.length} · ${brl(tot)})`:""}</button></div>
        <table class="plano"><thead><tr><th style="width:36px"><input type="checkbox" data-todos="${tid}" ${sel.length===os.length?"checked":""} aria-label="Selecionar todos de ${esc(t.nome)}"></th><th>Loja</th><th>Item</th><th>Centro de custo</th><th>Aprovado em</th><th class="num">Valor</th></tr></thead><tbody>
        ${os.map(o=>{ const cc = S.lojaCC[o.loja]; return `<tr><td><input type="checkbox" data-fsel="${o.id}" ${S.fatSel.has(o.id)?"checked":""} aria-label="Selecionar"></td><td>${esc(o.loja)}</td><td><span class="mono muted">${esc(o.item)}</span> ${esc(o.item_texto)}${o.compromisso_id?'<div class="note" style="color:var(--bad)">compromisso anterior reprovado</div>':""}</td>
          <td>${cc?`<span class="mono">${esc(cc)}</span><div class="note">${esc(S.ccDesc[cc]||"")}</div>`:'<span class="pill pr-alta">definir</span>'}</td><td>${o.decidido_em?new Date(o.decidido_em).toLocaleDateString("pt-BR"):"—"}</td><td class="num"><b>${brl(o.valor_aprovado)}</b></td></tr>`; }).join("")}</tbody></table></div>`; }).join("")}
    </div>
    ${fat.length ? `<div class="panel"><div class="sec-h"><h3>Faturados recentemente</h3></div><table class="plano"><thead><tr><th>Técnico</th><th>Loja</th><th>Item</th><th class="num">Valor</th><th>Pagamento</th></tr></thead><tbody>
      ${fat.map(o=>{ const cp = S.comp[o.compromisso_id]; return `<tr><td>${esc(tecDe(o.tecnico_id).nome)}</td><td>${esc(o.loja)}</td><td>${esc(o.item_texto)}</td><td class="num">${brl(o.valor_aprovado)}</td><td>${cp?`<a href="${PAG_URL}?editar=${cp.id}">nº ${cp.numero}</a> · ${esc(COMP_ST[cp.status]||cp.status)}`:"faturado"}</td></tr>`; }).join("")}</tbody></table></div>` : ""}`;
  el.querySelectorAll("[data-fsel]").forEach(c=>c.onchange = ()=>{ c.checked ? S.fatSel.add(c.dataset.fsel) : S.fatSel.delete(c.dataset.fsel); renderFaturar(); });
  el.querySelectorAll("[data-todos]").forEach(c=>c.onchange = ()=>{ grupos[c.dataset.todos].forEach(o=> c.checked ? S.fatSel.add(o.id) : S.fatSel.delete(o.id)); renderFaturar(); });
  el.querySelectorAll("[data-gerar]").forEach(b=>b.onclick = ()=>gerarCompromisso(b.dataset.gerar, grupos[b.dataset.gerar].filter(o=>S.fatSel.has(o.id))));
}
async function gerarCompromisso(tid, os){
  if (!os.length) return;
  const { data:papel } = await sb.rpc("pg_papel");
  if (!["admin","lancador"].includes(papel)){ setStatus("Seu usuário não pode lançar compromissos no sistema de pagamentos.","bad"); return; }
  const t = tecDe(tid);
  if (!t.fornecedor_id){ setStatus(`O técnico ${esc(t.nome)} não está ligado a um fornecedor. Fale com o administrador.`,"bad"); return; }
  const semCC = [...new Set(os.filter(o=>!S.lojaCC[o.loja]).map(o=>o.loja))];
  if (semCC.length){ await definirCCs(semCC); if (semCC.some(l=>!S.lojaCC[l])) return; }
  const tot = Math.round(os.reduce((s,o)=>s+Number(o.valor_aprovado||0),0)*100)/100;
  const porCC = {}; os.forEach(o=>{ const cc = S.lojaCC[o.loja]; porCC[cc] = Math.round(((porCC[cc]||0) + Number(o.valor_aprovado||0))*100)/100; });
  abrirDlgT(`<div class="dlg-h"><h2>Gerar compromisso</h2><button class="btn small" data-close>Fechar</button></div>
    <div class="dlg-b"><p style="margin-top:0">Fornecedor: <b>${esc(t.nome)}</b> · ${os.length} serviço(s) · total <b>${brl(tot)}</b></p>
      <table class="plano"><thead><tr><th>Centro de custo</th><th>Conta</th><th class="num">Valor</th></tr></thead><tbody>${Object.entries(porCC).map(([cc,v])=>`<tr><td><span class="mono">${esc(cc)}</span> ${esc(S.ccDesc[cc]||"")}</td><td class="mono">${CONTA_PADRAO}</td><td class="num">${brl(v)}</td></tr>`).join("")}</tbody></table>
      <p class="note">O lançamento será criado como <b>rascunho</b> no sistema de pagamentos, com as fotos de antes e depois anexadas e vencimento provisório em 10 dias. Lá você confere, informa NF e vencimento, anexa a nota e envia para a aprovação.</p></div>
    <div class="dlg-f"><span class="note" id="gc-msg" style="margin-right:auto"></span><button class="btn" data-close>Cancelar</button><button class="btn primary" id="gc-ok">Gerar rascunho</button></div>`);
  $("#gc-ok").onclick = async ()=>{ const b = $("#gc-ok"), msg = $("#gc-msg"); b.disabled = true;
    try{
      const { data:{ session } } = await sb.auth.getSession(); const uid = session.user.id, pasta = `${uid}/${crypto.randomUUID()}`;
      const copiar = async (bucket, paths, pref) => { const out = [];
        for (const p of paths){ const { data } = await sb.storage.from(bucket).createSignedUrl(p, 600); if (!data?.signedUrl) continue;
          const blob = await (await fetch(data.signedUrl)).blob(); const dest = `${pasta}/${pref}-${out.length+1}-${Date.now()}.jpg`;
          const up = await sb.storage.from("pagamentos").upload(dest, blob, { contentType: blob.type || "image/jpeg" }); if (!up.error) out.push(dest); }
        return out; };
      msg.textContent = "Copiando fotos…";
      const antes = await copiar("fotos", os.flatMap(o=>o.fotos_vistoria||[]).slice(0,20), "antes");
      const depois = await copiar("servicos", os.flatMap(o=>o.fotos||[]).slice(0,20), "depois");
      const venc = new Date(); venc.setDate(venc.getDate()+10);
      const nomeCC = o => S.ccDesc[S.lojaCC[o.loja]] || o.loja;   // descrição do centro de custo = padrão do financeiro
      const lojas = [...new Set(os.map(nomeCC))];
      const desc = `[Checklist] ${t.nome} – ${os.length} serviço(s): ${lojas.join(", ")}`.slice(0,300) + "\n" + os.map(o=>`• ${nomeCC(o)}: ${o.item_texto} (${brl(o.valor_aprovado)})`).join("\n");
      msg.textContent = "Criando o lançamento…";
      const { data:id, error } = await sb.rpc("pg_salvar_compromisso", { p: { fornecedor_id:t.fornecedor_id, descricao:desc.slice(0,2000), numero_nf:"", valor_total:tot, forma_pagamento:"PIX", enviar:false,
        nf_path:null, boleto_path:null, fotos_antes:antes, fotos_depois:depois,
        rateio:Object.entries(porCC).map(([cc,v])=>({ centro_custo:cc, conta_contabil:CONTA_PADRAO, valor:v })),
        parcelas:[{ vencimento:venc.toLocaleDateString("en-CA"), valor:tot }] } });
      if (error) throw error;
      const up = await sb.from("os_tecnico").update({ compromisso_id:id }).in("id", os.map(o=>o.id)); if (up.error) throw up.error;
      os.forEach(o=>S.fatSel.delete(o.id)); await carregarTecnicos(); renderFaturar();
      abrirDlgT(`<div class="dlg-h"><h2>Rascunho criado</h2><button class="btn small" data-close>Fechar</button></div>
        <div class="dlg-b"><div class="alert ok">Compromisso de <b>${brl(tot)}</b> para <b>${esc(t.nome)}</b> criado como rascunho no sistema de pagamentos.</div><p>Próximo passo: abrir o lançamento, conferir, informar a NF e o vencimento, anexar a nota e clicar em <b>Enviar para aprovação</b>.</p></div>
        <div class="dlg-f"><button class="btn" data-close>Depois</button><a class="btn primary" href="${PAG_URL}?editar=${id}">Abrir no pagamentos</a></div>`);
    }catch(e){ console.error(e); b.disabled = false; const m = String(e?.message||"");
      msg.style.color = "var(--bad)"; msg.textContent = /RATEIO_INVALIDO/.test(m) ? "Algum centro de custo ou a conta não está liberado para lançamento no pagamentos." : /SEM_PERMISSAO/.test(m) ? "Sem permissão para lançar no pagamentos." : "Não foi possível gerar: " + m; }
  };
}
async function definirCCs(lojas){
  const { data } = await sb.from("centros_custo").select("codigo,descricao").eq("analitico", true).eq("ativo", true).order("codigo");
  return new Promise(res=>{
    abrirDlgT(`<form id="f-cc"><div class="dlg-h"><h2>Centro de custo da loja</h2><button type="button" class="btn small" data-close>Fechar</button></div>
      <div class="dlg-b"><p style="margin-top:0">Escolha o centro de custo de cada loja. A escolha fica gravada para as próximas vezes.</p><div class="fgrid">
      ${lojas.map((l,i)=>`<label class="wall">${esc(l)}<select name="cc${i}"><option value="">Selecione…</option>${(data||[]).map(c=>`<option value="${esc(c.codigo)}">${esc(c.codigo)} - ${esc(c.descricao)}</option>`).join("")}</select></label>`).join("")}</div></div>
      <div class="dlg-f"><span class="note" id="cc-msg" style="margin-right:auto"></span><button type="button" class="btn" data-close>Cancelar</button><button class="btn primary" type="submit">Gravar e continuar</button></div></form>`);
    dlgT.addEventListener("close", ()=>res(), { once:true });
    $("#f-cc").addEventListener("submit", async e=>{ e.preventDefault(); const f = e.target;
      for (let i=0;i<lojas.length;i++){ const v = f["cc"+i].value; if (!v){ $("#cc-msg").textContent = "Escolha o centro de custo de todas as lojas."; return; }
        const { error } = await sb.from("lojas").update({ centro_custo:v }).eq("nome", lojas[i]); if (error){ $("#cc-msg").textContent = "Não foi possível gravar: " + error.message; return; } S.lojaCC[lojas[i]] = v; const d = (data||[]).find(c=>c.codigo===v); if (d) S.ccDesc[v] = d.descricao; }
      fecharDlgT(); });
  });
}
