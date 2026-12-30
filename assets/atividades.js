// Gestão de atividades — Facilities Facinho (exclusivo Luiz e Willian)
// Regras no banco (supabase/migracao-09-atividades.sql): só membros de atv_membros veem e editam;
// o membro também conclui (migracao-14: o gestor recebe e-mail a cada atualização do membro); só o gestor cancela, reabre e exclui. Histórico de status/prazo/responsável é gravado pelo banco.
const sb = makeClient();
const BK = "atividades";
const TIPOS = ["Manutenção","Orçamento/Compras","Contratos","Pagamentos","Vistoria","Administrativo","Outros"];
const ST = {
  a_fazer:{t:"A fazer", c:"st-afazer"}, em_andamento:{t:"Em andamento", c:"st-andamento"}, aguardando_terceiro:{t:"Aguardando terceiro", c:"st-terceiro"},
  aguardando_validacao:{t:"Aguardando validação", c:"st-validacao"}, concluida:{t:"Concluída", c:"st-ok"}, cancelada:{t:"Cancelada", c:"st-cancel"}
};
const ABERTOS = ["a_fazer","em_andamento","aguardando_terceiro","aguardando_validacao"];
const PR = { alta:{t:"Alta", c:"pr-alta"}, media:{t:"Média", c:"pr-media"}, baixa:{t:"Baixa", c:"pr-baixa"} };
const D = { email:"", papel:null, membros:[], atv:[], ev:[], lojas:[] };
const UI = { busca:"", resp:"", status:"abertas", tipo:"" };

const hoje = () => new Date().toLocaleDateString("en-CA");
const addDias = n => { const d = new Date(); d.setDate(d.getDate()+n); return d.toLocaleDateString("en-CA"); };
const fmtD = iso => iso ? String(iso).slice(0,10).split("-").reverse().join("/") : "—";
const fmtDH = ts => { const d = new Date(ts); return d.toLocaleDateString("pt-BR") + " às " + d.toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}); };
const nome = e => D.membros.find(m=>m.email.toLowerCase()===String(e||"").toLowerCase())?.nome.split(" ")[0] || (String(e||"").startsWith("sistema") ? "Sistema" : String(e||"").split("@")[0]);
const gestor = () => D.papel==="gestor";
const atrasada = a => ABERTOS.includes(a.status) && a.prazo && a.prazo < hoje();
const pillSt = s => `<span class="pill ${ST[s]?.c||""}">${ST[s]?.t||s}</span>`;
const pillPr = p => `<span class="pill ${PR[p]?.c||""}">${PR[p]?.t||p}</span>`;
function setStatus(html, kind){ $("#status").innerHTML = html ? `<div class="alert ${kind||"warn"}" style="margin-bottom:16px">${html}</div>` : ""; }
function erro(e, padrao){ console.error(e); const m = String(e?.message||"");
  if (m.includes("SO_GESTOR_CONCLUI") || m.includes("SO_GESTOR_CANCELA")) return "Só o Luiz pode cancelar ou reabrir uma atividade.";
  if (/jwt|expired/i.test(m)) return "Sua sessão expirou. Clique em Sair e entre de novo.";
  if (/row-level security|permission/i.test(m)) return "Seu usuário não tem permissão para esta ação.";
  if (/failed to fetch|network/i.test(m)) return "Sem conexão com o servidor. Verifique a internet e tente de novo.";
  return `${padrao} Detalhe técnico: ${m || "desconhecido"}`; }

/* ---------- arquivos ---------- */
function reduzirFoto(file){
  if (!/^image\//.test(file.type)) return Promise.resolve(file);
  return new Promise(res=>{ const img = new Image(), url = URL.createObjectURL(file);
    img.onload = ()=>{ const k = Math.min(1, 1800/Math.max(img.width,img.height)), c = document.createElement("canvas"); c.width = Math.round(img.width*k); c.height = Math.round(img.height*k);
      c.getContext("2d").drawImage(img,0,0,c.width,c.height); URL.revokeObjectURL(url); c.toBlob(b=>res(b||file),"image/jpeg",0.82); };
    img.onerror = ()=>{ URL.revokeObjectURL(url); res(file); }; img.src = url; });
}
async function enviarArquivo(pasta, file){
  const isImg = /^image\//.test(file.type), blob = isImg ? await reduzirFoto(file) : file;
  const ext = isImg ? "jpg" : (file.name.split(".").pop()||"pdf").toLowerCase().replace(/[^a-z0-9]/g,"");
  const path = `${pasta}/${Date.now()}-${Math.random().toString(36).slice(2,7)}.${ext}`;
  const { error } = await sb.storage.from(BK).upload(path, blob, { contentType: isImg ? "image/jpeg" : (file.type||"application/octet-stream") });
  if (error) throw error; return path;
}
async function urls(paths){ const out = {}; paths = [...new Set(paths.filter(Boolean))]; if (!paths.length) return out;
  const { data } = await sb.storage.from(BK).createSignedUrls(paths, 3600); (data||[]).forEach(d=>{ if (d.signedUrl) out[d.path] = d.signedUrl; }); return out; }

/* ---------- diálogo ---------- */
const dlg = $("#dlg");
function abrirDlg(html){ dlg.innerHTML = html; if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; }
function fecharDlg(){ if (dlg.open) dlg.close(); dlg.innerHTML = ""; }
dlg.addEventListener("click", e=>{ if (e.target.closest("[data-close]")) fecharDlg(); });

/* ---------- carga ---------- */
async function iniciar(){
  const { data:{ session } } = await sb.auth.getSession();
  if (!session){ $("#v-fora").hidden = false; return; }
  D.email = session.user.email; $("#user-email").textContent = D.email; $("#userbar").hidden = false;
  const { data:papel } = await sb.rpc("atv_papel"); D.papel = papel || null;
  if (!D.papel){ $("#fora-t").textContent = "Acesso restrito"; $("#fora-d").textContent = "A gestão de atividades é exclusiva do setor de Facilities (Luiz e Willian)."; $("#v-fora").hidden = false; return; }
  $("#v-app").hidden = false;
  $("#f-status").innerHTML = `<option value="abertas">Abertas</option><option value="atrasadas">Atrasadas</option>${Object.entries(ST).map(([k,v])=>`<option value="${k}">${v.t}</option>`).join("")}<option value="">Todas</option>`;
  $("#f-tipo").innerHTML += TIPOS.map(t=>`<option>${t}</option>`).join("");
  await carregar();
  $("#f-resp").innerHTML = `<option value="">Todos os responsáveis</option>` + D.membros.map(m=>`<option value="${esc(m.email)}">${esc(m.nome)}</option>`).join("");
  const ab = new URLSearchParams(location.search).get("id"); if (ab){ const a = D.atv.find(x=>String(x.numero)===ab || x.id===ab); if (a) abrir(a.id); }
}
async function carregar(){
  const [m, a, e, l] = await Promise.all([
    sb.from("atv_membros").select("*").order("nome"),
    sb.from("atividades").select("*").order("numero",{ascending:false}),
    sb.from("atividade_eventos").select("id,atividade_id,tipo,anexos"),
    D.lojas.length ? {data:D.lojas} : sb.from("lojas").select("nome,ativa").order("nome")]);
  if (a.error){ setStatus(erro(a.error, "Não foi possível carregar as atividades."),"bad"); return; }
  D.membros = m.data||[]; D.atv = a.data||[]; D.ev = e.data||[]; D.lojas = (l.data||[]).filter(x=>x.ativa!==false);
  $("#dl-lojas").innerHTML = D.lojas.map(x=>`<option value="${esc(x.nome)}">`).join("");
  render();
}

/* ---------- lista ---------- */
function filtradas(){
  const q = UI.busca.trim().toLowerCase();
  return D.atv.filter(a=>{
    if (UI.resp && a.responsavel!==UI.resp) return false;
    if (UI.tipo && a.tipo!==UI.tipo) return false;
    if (UI.status==="abertas" && !ABERTOS.includes(a.status)) return false;
    if (UI.status==="atrasadas" && !atrasada(a)) return false;
    if (UI.status && !["abertas","atrasadas"].includes(UI.status) && a.status!==UI.status) return false;
    if (q && !`${a.numero} ${a.titulo} ${a.descricao||""} ${a.loja||""} ${a.tipo}`.toLowerCase().includes(q)) return false;
    return true;
  }).sort((x,y)=>{ const ax = ABERTOS.includes(x.status), ay = ABERTOS.includes(y.status);
    if (ax!==ay) return ax ? -1 : 1;
    if (ax) return (x.prazo||"9999").localeCompare(y.prazo||"9999") || ({alta:0,media:1,baixa:2}[x.prioridade]-{alta:0,media:1,baixa:2}[y.prioridade]) || y.numero-x.numero;
    return (y.concluida_em||y.atualizado_em||"").localeCompare(x.concluida_em||x.atualizado_em||""); });
}
function render(){
  const h = hoje(), ab = D.atv.filter(a=>ABERTOS.includes(a.status)), mes = h.slice(0,7);
  const atr = ab.filter(atrasada).length, sem = ab.filter(a=>a.prazo && a.prazo>=h && a.prazo<=addDias(7)).length;
  const val = ab.filter(a=>a.status==="aguardando_validacao").length;
  $("#kpis").innerHTML = `
    <div class="kpi k-laranja"><span class="eyebrow">Abertas</span><div class="v">${ab.length}</div><span class="s">${ab.filter(a=>a.responsavel===D.email).length} com você</span></div>
    <div class="kpi k-vermelho"><span class="eyebrow">Atrasadas</span><div class="v" style="color:${atr?"var(--bad)":"var(--ink)"}">${atr}</div><span class="s">prazo vencido</span></div>
    <div class="kpi"><span class="eyebrow">Vencem em 7 dias</span><div class="v">${sem}</div><span class="s">${val} aguardando validação</span></div>
    <div class="kpi k-verde"><span class="eyebrow">Concluídas no mês</span><div class="v">${D.atv.filter(a=>a.status==="concluida" && (a.concluida_em||"").startsWith(mes)).length}</div><span class="s">${new Date().toLocaleDateString("pt-BR",{month:"long"})}</span></div>`;
  const L = filtradas();
  $("#tbody").innerHTML = L.length ? L.map(a=>{
    const evs = D.ev.filter(e=>e.atividade_id===a.id), notas = evs.filter(e=>e.tipo==="nota").length, anx = evs.reduce((t,e)=>t+(e.anexos||[]).length,0);
    const sub = (a.subtarefas||[]), feitas = sub.filter(s=>s.ok).length, fech = !ABERTOS.includes(a.status), atr = atrasada(a);
    const info = [notas?`${notas} andamento${notas>1?"s":""}`:"", anx?`${anx} anexo${anx>1?"s":""}`:"", sub.length?`${feitas}/${sub.length} subtarefas`:""].filter(Boolean).join(" · ");
    return `<tr data-id="${a.id}" class="${atr?"atrasada":""} ${fech?"fechada":""}">
      <td class="mono">${a.numero}</td><td>${esc(nome(a.responsavel))}</td><td>${esc(a.tipo)}</td>
      <td><b>${esc(a.titulo)}</b>${info?`<div class="sub">${info}</div>`:""}</td><td>${esc(a.loja||"—")}</td>
      <td>${fech?"":pillPr(a.prioridade)}</td>
      <td>${a.status==="concluida"?`<span class="pill st-ok">Concluída ${fmtD(a.concluida_em).slice(0,5)}</span>`:pillSt(a.status)}</td>
      <td class="${atr?"venc-atraso":""}">${fmtD(a.prazo)}${atr?'<div class="sub" style="color:var(--bad)">atrasada</div>':""}</td></tr>`; }).join("")
    : `<tr><td colspan="8"><div class="empty" style="margin:8px 0">${D.atv.length ? "Nenhuma atividade para este filtro." : "Nenhuma atividade ainda. Clique em \"+ Nova atividade\" para criar a primeira."}</div></td></tr>`;
  $("#tbody").querySelectorAll("tr[data-id]").forEach(tr=>tr.onclick = ()=>abrir(tr.dataset.id));
}

/* ---------- criar / editar ---------- */
function formAtividade(a){
  const novo = !a;
  abrirDlg(`<form id="f-atv" novalidate>
    <div class="dlg-h"><h2>${novo?"Nova atividade":"Editar atividade nº "+a.numero}</h2><button type="button" class="btn small" data-close>Fechar</button></div>
    <div class="dlg-b"><div class="fgrid">
      <label class="wall">Atividade *<input name="titulo" maxlength="160" value="${esc(a?.titulo||"")}" placeholder="Ex.: Trocar a mola da porta de vidro"></label>
      <label>Responsável *<select name="responsavel">${D.membros.map(m=>`<option value="${esc(m.email)}" ${(a?a.responsavel:(gestor()?(D.membros.find(x=>x.papel!=="gestor")?.email):D.email))===m.email?"selected":""}>${esc(m.nome)}</option>`).join("")}</select></label>
      <label>Tipo *<select name="tipo">${TIPOS.map(t=>`<option ${a?.tipo===t?"selected":""}>${t}</option>`).join("")}</select></label>
      <label>Prioridade<select name="prioridade">${Object.entries(PR).map(([k,v])=>`<option value="${k}" ${(a?.prioridade||"media")===k?"selected":""}>${v.t}</option>`).join("")}</select></label>
      <label>Prazo<input type="date" name="prazo" value="${a?.prazo||""}"></label>
      <label class="w2">Loja (opcional)<input name="loja" list="dl-lojas" value="${esc(a?.loja||"")}" placeholder="Digite para buscar"></label>
      <label class="wall">Detalhes<textarea name="descricao" rows="4" maxlength="4000" placeholder="O que precisa ser feito, contatos, observações">${esc(a?.descricao||"")}</textarea></label>
    </div></div>
    <div class="dlg-f"><span class="note" id="fa-msg" role="status" style="margin-right:auto"></span>
      ${!novo && gestor() ? `<button type="button" class="btn" id="fa-excluir" style="color:var(--bad)">Excluir</button>` : ""}
      <button type="button" class="btn" data-close>Cancelar</button><button class="btn primary" type="submit">${novo?"Criar atividade":"Salvar"}</button></div>
  </form>`);
  const f = $("#f-atv");
  f.addEventListener("submit", async e=>{ e.preventDefault(); const msg = $("#fa-msg");
    const p = { titulo:f.titulo.value.trim(), responsavel:f.responsavel.value, tipo:f.tipo.value, prioridade:f.prioridade.value, prazo:f.prazo.value||null, loja:f.loja.value.trim()||null, descricao:f.descricao.value.trim()||null };
    if (p.titulo.length < 3){ msg.style.color = "var(--bad)"; msg.textContent = "Escreva o que precisa ser feito."; return; }
    f.querySelectorAll("button").forEach(b=>b.disabled = true); msg.style.color = ""; msg.textContent = "Salvando…";
    const r = novo ? await sb.from("atividades").insert(p).select().single() : await sb.from("atividades").update(p).eq("id", a.id).select().single();
    f.querySelectorAll("button").forEach(b=>b.disabled = false);
    if (r.error){ msg.style.color = "var(--bad)"; msg.textContent = erro(r.error, "Não foi possível salvar."); return; }
    await carregar(); abrir(r.data.id); });
  $("#fa-excluir") && ($("#fa-excluir").onclick = ()=>{ const b = $("#fa-excluir");
    b.outerHTML = `<span class="row" style="gap:6px"><span class="note">Excluir a atividade nº ${a.numero} e todo o histórico?</span><button type="button" class="btn small" id="fa-sim" style="color:var(--bad)">Excluir de vez</button></span>`;
    $("#fa-sim").onclick = async ()=>{ const { error } = await sb.from("atividades").delete().eq("id", a.id);
      if (error){ $("#fa-msg").textContent = erro(error, "Não foi possível excluir."); return; } fecharDlg(); await carregar(); setStatus(`Atividade nº ${a.numero} excluída.`,"ok"); }; });
}

/* ---------- tarefa aberta ---------- */
async function abrir(id){
  const a = D.atv.find(x=>x.id===id); if (!a) return;
  const { data:evs } = await sb.from("atividade_eventos").select("*").eq("atividade_id", id).order("em",{ascending:false});
  const ev = evs||[], links = await urls(ev.flatMap(e=>e.anexos||[]));
  const fech = !ABERTOS.includes(a.status), atr = atrasada(a), sub = a.subtarefas||[];
  const opcoes = Object.entries(ST).filter(([k])=> gestor() || k!=="cancelada" || k===a.status);
  const podeMudar = gestor() || !fech;
  const av = e => { const n = nome(e.por); return `<div class="atv-av ${e.tipo==="sistema"?"sis":String(e.por).toLowerCase()===D.membros.find(m=>m.papel==="gestor")?.email?"ges":""}">${e.tipo==="sistema"?"⟳":esc(n.charAt(0))}</div>`; };
  abrirDlg(`<div class="dlg-h"><div><span class="eyebrow">Atividade nº ${a.numero} · ${esc(a.tipo)}${a.loja?" · "+esc(a.loja):""}</span><h2 style="margin-top:2px">${esc(a.titulo)}</h2></div>
      <span class="row" style="gap:6px"><button class="btn small" id="at-editar">Editar</button><button class="btn small" data-close>Fechar</button></span></div>
    <div class="dlg-b">
      <div class="atv-meta">
        <div><span class="eyebrow">Responsável</span><b>${esc(nome(a.responsavel))}</b></div>
        <div><span class="eyebrow">Prazo</span><b class="${atr?"venc-atraso":""}">${fmtD(a.prazo)}${atr?" (atrasada)":""}</b></div>
        <div><span class="eyebrow">Prioridade</span>${pillPr(a.prioridade)}</div>
        <div><span class="eyebrow">Status</span>${podeMudar ? `<select id="at-status" class="atv-stsel">${opcoes.map(([k,v])=>`<option value="${k}" ${a.status===k?"selected":""}>${v.t}</option>`).join("")}</select>` : pillSt(a.status)}</div>
      </div>
      ${a.status==="aguardando_validacao" && gestor() ? `<div class="alert warn row" style="justify-content:space-between;gap:10px;margin-top:12px"><span><b>${esc(nome(a.responsavel))}</b> pediu a sua validação.</span>
        <span class="row" style="gap:6px"><button class="btn small" id="at-devolver">Devolver para andamento</button><button class="btn small primary" id="at-validar">Validar e concluir</button></span></div>` : ""}
      ${a.status==="concluida" ? `<div class="alert ok" style="margin-top:12px">Concluída em ${fmtD(a.concluida_em)}.</div>` : ""}
      ${a.descricao ? `<p class="atv-desc">${esc(a.descricao)}</p>` : ""}
      <div class="fsec"><div class="sec-h" style="margin-bottom:6px"><h3 style="margin:0">Subtarefas${sub.length?` · ${sub.filter(s=>s.ok).length} de ${sub.length}`:""}</h3></div>
        <div id="at-sub">${sub.map((s,i)=>`<label class="atv-subi"><input type="checkbox" data-i="${i}" ${s.ok?"checked":""} ${fech&&!gestor()?"disabled":""}><span class="${s.ok?"feito":""}">${esc(s.t)}</span><button type="button" class="linkbtn" data-rmsub="${i}" aria-label="Remover subtarefa">✕</button></label>`).join("") || '<p class="note" style="margin:0">Nenhuma subtarefa.</p>'}</div>
        <form id="at-subf" class="row" style="gap:6px;margin-top:8px;flex-wrap:nowrap"><input id="at-subt" placeholder="Nova subtarefa, ex.: pedir 3 orçamentos" maxlength="160"><button class="btn small" type="submit">Adicionar</button></form></div>
      <div class="fsec"><h3>Andamento</h3>
        <form id="at-nota" class="atv-comp">
          <textarea id="at-txt" rows="2" maxlength="4000" placeholder="Registrar andamento: o que foi feito, retorno do fornecedor, próximos passos…"></textarea>
          <div class="row" style="gap:8px;justify-content:space-between"><span class="row" style="gap:8px"><label class="btn small file-btn"><span>Foto ou arquivo</span><input type="file" id="at-arq" multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx"></label><span class="note" id="at-arqn"></span></span>
            <button class="btn primary small" type="submit" id="at-reg">Registrar</button></div>
          <span class="note" id="at-msg" role="status"></span>
        </form>
        <div class="atv-tl">${ev.map(e=>`<div class="atv-ev ${e.tipo}">${av(e)}<div style="flex:1;min-width:0">
          ${e.tipo==="sistema" ? `<span class="note"><b style="color:var(--ink)">${esc(nome(e.por))}</b> ${esc(e.texto)} · ${fmtDH(e.em)}</span>`
            : `<div><b>${esc(nome(e.por))}</b> <span class="note">· ${fmtDH(e.em)}</span></div>${e.texto?`<div class="atv-txt">${esc(e.texto)}</div>`:""}
               ${(e.anexos||[]).length ? `<div class="thumbs" style="margin-top:6px">${e.anexos.map(p=>/\.(jpe?g|png|webp|gif)$/i.test(p) && links[p] ? `<a href="${esc(links[p])}" target="_blank" rel="noopener"><figure><img src="${esc(links[p])}" alt="Foto do andamento"></figure></a>` : `<a href="${esc(links[p]||"#")}" target="_blank" rel="noopener" class="btn small">${esc(p.split(".").pop().toUpperCase())}</a>`).join("")}</div>` : ""}`}
        </div></div>`).join("")}</div>
      </div>
    </div>`);
  const atualizar = async (patch, ok)=>{ const { error } = await sb.from("atividades").update(patch).eq("id", a.id);
    if (error){ setStatus(erro(error, "Não foi possível atualizar."),"bad"); fecharDlg(); return; } await carregar(); abrir(a.id); if (ok) setStatus(ok,"ok"); };
  $("#at-editar").onclick = ()=>formAtividade(a);
  $("#at-status") && ($("#at-status").onchange = e=>{
    if (e.target.value==="concluida" && !gestor()){
      // membro concluindo: pede confirmação na própria tela (depois de concluída, só o Luiz reabre)
      const sel = e.target, box = document.createElement("div");
      box.className = "alert warn"; box.style.marginTop = "8px";
      box.innerHTML = `Concluir a atividade? Depois disso só o Luiz pode reabrir. <span class="row" style="gap:6px;margin-top:6px"><button type="button" class="btn small primary" id="at-conc-sim">Sim, concluir</button><button type="button" class="btn small" id="at-conc-nao">Cancelar</button></span>`;
      sel.parentElement.appendChild(box); sel.disabled = true;
      $("#at-conc-sim").onclick = ()=>atualizar({status:"concluida"}, `Atividade nº ${a.numero} concluída. O Luiz foi avisado por e-mail.`);
      $("#at-conc-nao").onclick = ()=>{ box.remove(); sel.disabled = false; sel.value = a.status; };
      return;
    }
    atualizar({status:e.target.value});
  });
  $("#at-validar") && ($("#at-validar").onclick = ()=>atualizar({status:"concluida"}, `Atividade nº ${a.numero} validada e concluída.`));
  $("#at-devolver") && ($("#at-devolver").onclick = ()=>{ $("#at-txt").focus(); $("#at-txt").placeholder = "Escreva o que falta antes de devolver e clique em Registrar…"; UI.devolver = a.id; });
  $("#at-sub").addEventListener("change", e=>{ const i = e.target.dataset.i; if (i==null) return; const s = JSON.parse(JSON.stringify(sub)); s[+i].ok = e.target.checked; atualizar({subtarefas:s}); });
  $("#at-sub").addEventListener("click", e=>{ const b = e.target.closest("[data-rmsub]"); if (!b) return; e.preventDefault(); const s = sub.filter((_,i)=>i!==+b.dataset.rmsub); atualizar({subtarefas:s}); });
  $("#at-subf").addEventListener("submit", e=>{ e.preventDefault(); const t = $("#at-subt").value.trim(); if (!t) return; atualizar({subtarefas:[...sub, {t, ok:false}]}); });
  $("#at-arq").onchange = e=>{ const n = e.target.files.length; $("#at-arqn").textContent = n ? `${n} arquivo(s) selecionado(s)` : ""; };
  $("#at-nota").addEventListener("submit", async e=>{ e.preventDefault(); const txt = $("#at-txt").value.trim(), files = [...$("#at-arq").files], msg = $("#at-msg");
    if (!txt && !files.length){ msg.style.color = "var(--bad)"; msg.textContent = "Escreva o andamento ou anexe uma foto."; return; }
    $("#at-reg").disabled = true; msg.style.color = ""; msg.textContent = files.length ? "Enviando arquivos…" : "Registrando…";
    try{ const anexos = []; for (const f of files) anexos.push(await enviarArquivo(a.id, f));
      const { error } = await sb.from("atividade_eventos").insert({ atividade_id:a.id, texto:txt||null, anexos, tipo:"nota" }); if (error) throw error;
      if (UI.devolver===a.id){ UI.devolver = null; await atualizar({status:"em_andamento"}, `Atividade nº ${a.numero} devolvida para andamento.`); return; }
      await carregar(); abrir(a.id);
    }catch(err){ $("#at-reg").disabled = false; msg.style.color = "var(--bad)"; msg.textContent = erro(err, "Não foi possível registrar."); } });
}

/* ---------- eventos ---------- */
$("#f-busca").oninput = e=>{ UI.busca = e.target.value; render(); };
$("#f-resp").onchange = e=>{ UI.resp = e.target.value; render(); };
$("#f-status").onchange = e=>{ UI.status = e.target.value; render(); };
$("#f-tipo").onchange = e=>{ UI.tipo = e.target.value; render(); };
$("#btn-nova").onclick = ()=>formAtividade(null);
$("#btn-atualizar").onclick = ()=>carregar();
$("#btn-sair").onclick = async ()=>{ await sb.auth.signOut(); location.href = "./"; };
iniciar();
