// Painel do técnico (sem login): link pessoal tecnico.html#t=TOKEN + PIN (4 últimos dígitos do celular).
// Fala só com a Edge Function "tecnico", que valida o acesso e grava as respostas.
const CFG = window.CHECKLIST_CONFIG || {};
const FN = CFG.SUPABASE_URL + "/functions/v1/tecnico";
const sb = makeClient();
const TOKEN = (location.hash.match(/t=([a-f0-9]+)/i) || [])[1] || "";
const KPIN = "tecpin_" + TOKEN.slice(0, 12);
const S = { pin: "", itens: [], tec: null, aberto: null, fotos: [] };
const PROBLEMAS = ["Preciso de material", "Loja fechada / sem acesso", "Não é minha especialidade", "Outro"];
const ST = { enviado:["Novo","st-andamento"], visualizado:["A fazer","st-afazer"], problema:["Problema reportado","pr-alta"], devolvido:["Devolvido","pr-alta"], conferencia:["Em conferência","st-validacao"], aprovado:["Aprovado","st-ok"] };
const hoje = () => new Date().toLocaleDateString("en-CA");
const fmtD = iso => iso ? String(iso).slice(0,10).split("-").reverse().join("/") : "—";
const brl = v => v==null ? "—" : Number(v).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const parseBRL = s => { s = String(s??"").replace(/[^\d,.-]/g,""); if (!s) return NaN; if (s.includes(",")) s = s.replace(/\./g,"").replace(",","."); else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g,""); return Number(s); };
const lerLocal = k => { try{ return localStorage.getItem(k) || ""; }catch(e){ return ""; } };
const gravarLocal = (k,v) => { try{ v ? localStorage.setItem(k,v) : localStorage.removeItem(k); }catch(e){} };
function setStatus(html, kind){ $("#status").innerHTML = html ? `<div class="alert ${kind||"warn"}" style="margin-bottom:12px">${html}</div>` : ""; }
function ver(v){ for (const id of ["pin","erro","lista","item"]) $("#v-"+id).hidden = id!==v; window.scrollTo(0,0); }

async function api(acao, dados={}){
  const r = await fetch(FN, { method:"POST", headers:{ "Content-Type":"application/json", apikey: CFG.SUPABASE_ANON_KEY }, body: JSON.stringify({ acao, token:TOKEN, pin:S.pin, ...dados }) });
  const j = await r.json().catch(()=>({ erro:"REDE" }));
  if (!r.ok || j.erro) { const e = new Error(j.erro || "ERRO"); e.code = j.erro; throw e; }
  return j;
}
function tratarErro(e){
  if (e.code==="PIN_INCORRETO"){ gravarLocal(KPIN,""); S.pin=""; ver("pin"); $("#pin-err").textContent = "Número incorreto. Digite os 4 últimos números do seu celular."; $("#pin-err").hidden = false; return true; }
  if (e.code==="BLOQUEADO"){ gravarLocal(KPIN,""); ver("erro"); $("#erro-txt").textContent = "Muitas tentativas erradas. Aguarde 30 minutos e tente de novo."; return true; }
  if (e.code==="LINK_INVALIDO"){ gravarLocal(KPIN,""); ver("erro"); return true; }
  return false;
}
async function carregar(){
  try{ const j = await api("entrar"); S.itens = j.itens; S.tec = j.tecnico; gravarLocal(KPIN, S.pin);
    $("#tec-ola").textContent = "Olá, " + j.tecnico.primeiro; setStatus("");
    const alvo = (location.hash.match(/i=([a-f0-9-]+)/i)||[])[1];
    if (S.aberto && S.itens.find(x=>x.id===S.aberto)) abrir(S.aberto); else if (alvo && S.itens.find(x=>x.id===alvo)){ abrir(alvo); } else lista();
  }catch(e){ if (!tratarErro(e)) setStatus("Sem conexão. Verifique a internet e toque em atualizar.","bad"); }
}

function lista(){
  S.aberto = null; const h = hoje();
  const fazer = S.itens.filter(i=>["enviado","visualizado","problema","devolvido"].includes(i.status))
    .sort((a,b)=> (b.status==="devolvido")-(a.status==="devolvido") || (b.novo-a.novo) || (a.prazo||"9999").localeCompare(b.prazo||"9999"));
  const conf = S.itens.filter(i=>i.status==="conferencia"), ok = S.itens.filter(i=>i.status==="aprovado");
  const atr = fazer.filter(i=>i.prazo && i.prazo<h).length;
  const card = i => { const venc = i.prazo && i.prazo<h && ["enviado","visualizado","problema","devolvido"].includes(i.status);
    const selo = i.status==="devolvido" ? `<span class="pill pr-alta">devolvido</span>` : i.novo ? `<span class="pill tec-novo">NOVO</span>` : venc ? `<span class="pill pr-alta">venceu ${fmtD(i.prazo).slice(0,5)}</span>` : i.status==="problema" ? `<span class="pill pr-media">problema</span>` : "";
    return `<button class="tec-it ${venc||i.status==="devolvido"?"alerta":i.novo?"novo":""}" data-id="${i.id}">
      <span class="tec-it-h"><b>${esc(i.loja)}</b>${selo}</span><span>${esc(i.item_texto)}</span>
      ${i.status==="devolvido"&&i.motivo_devolucao?`<span class="tec-mot">"${esc(i.motivo_devolucao)}"</span>`:""}
      ${["conferencia","aprovado"].includes(i.status) ? `<span class="note">${i.status==="aprovado"?"Aprovado":"Valor enviado"}: ${brl(i.valor_aprovado ?? i.valor_informado)}${i.status==="aprovado"?` · pagamento ${esc(i.pagamento||"a lançar")}`:""}</span>` : `<span class="note">Prazo: ${fmtD(i.prazo)}</span>`}</button>`; };
  $("#v-lista").innerHTML = `
    <div class="tec-kpis"><div><b>${fazer.length}</b><span>A fazer</span></div><div><b style="color:${atr?"var(--bad)":"inherit"}">${atr}</b><span>Atrasado</span></div><div><b>${conf.length}</b><span>Em conferência</span></div></div>
    ${fazer.length ? fazer.map(card).join("") : `<div class="tec-card" style="text-align:center"><b>Tudo em dia!</b><p class="note" style="margin:4px 0 0">Você não tem serviços pendentes agora.</p></div>`}
    ${conf.length ? `<h3 class="tec-sec">Em conferência (${conf.length})</h3>${conf.map(card).join("")}` : ""}
    ${ok.length ? `<h3 class="tec-sec">Aprovados recentemente</h3>${ok.map(card).join("")}` : ""}
    <button class="btn tec-btn" id="btn-atu" style="margin-top:14px">Atualizar</button>
    <p class="note" style="text-align:center;margin-top:14px">Dica: no navegador do celular, use "Adicionar à tela inicial" para abrir seus serviços como um aplicativo.</p>`;
  $("#v-lista").querySelectorAll("[data-id]").forEach(b=>b.onclick = ()=>abrir(b.dataset.id));
  $("#btn-atu").onclick = carregar;
  ver("lista");
}

function abrir(id){
  const i = S.itens.find(x=>x.id===id); if (!i) return lista();
  S.aberto = id; S.fotos = [];
  if (i.novo || i.status==="enviado"){ i.novo = false; if (i.status==="enviado") i.status = "visualizado"; api("visualizar",{id}).catch(()=>{}); }
  const pode = ["enviado","visualizado","problema","devolvido"].includes(i.status), atr = i.prazo && i.prazo<hoje() && pode;
  const mapa = i.endereco ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(i.loja+" "+i.endereco)}` : "";
  $("#v-item").innerHTML = `
    <button class="linkbtn tec-voltar" id="voltar">← Meus serviços</button>
    <div class="tec-card">
      <span class="tec-eyebrow2">${esc(i.loja)}</span>
      <h2 style="margin:2px 0 8px">${esc(i.item_texto)}</h2>
      ${i.status==="devolvido"&&i.motivo_devolucao ? `<div class="alert bad" style="margin-bottom:10px"><b>Devolvido:</b> ${esc(i.motivo_devolucao)}</div>` : ""}
      ${i.status==="problema" ? `<div class="alert warn" style="margin-bottom:10px">Você reportou: <b>${esc(i.problema_tipo)}</b>${i.problema_texto?` · ${esc(i.problema_texto)}`:""}. Aguarde o retorno do Facilities ou conclua se conseguir resolver.</div>` : ""}
      ${i.status==="conferencia" ? `<div class="alert ok" style="margin-bottom:10px">Serviço enviado para conferência: ${brl(i.valor_informado)}.</div>` : ""}
      ${i.orientacao ? `<div class="tec-lb">O que fazer</div><p class="tec-p">${esc(i.orientacao)}</p>` : ""}
      ${i.obs_vistoria ? `<div class="tec-lb">Observação da vistoria</div><p class="tec-p">${esc(i.obs_vistoria)}</p>` : ""}
      ${i.endereco ? `<div class="tec-lb">Endereço</div><p class="tec-p">${esc(i.endereco)} · <a href="${esc(mapa)}" target="_blank" rel="noopener">abrir no mapa</a></p>` : ""}
      <div class="tec-lb">Prazo</div><p class="tec-p" style="${atr?"color:var(--bad);font-weight:700":""}">${fmtD(i.prazo)}${atr?" (atrasado)":""}</p>
      ${i.fotos_vistoria.length ? `<div class="tec-lb">Fotos da vistoria</div><div class="tec-fotos">${i.fotos_vistoria.map(u=>`<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Foto da vistoria"></a>`).join("")}</div>` : ""}
      ${i.fotos.length ? `<div class="tec-lb">Fotos que você enviou</div><div class="tec-fotos">${i.fotos.map(u=>`<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Foto do serviço"></a>`).join("")}</div>` : ""}
    </div>
    ${pode ? `<div class="tec-card" id="bx-concluir">
        <h3 style="margin:0 0 8px">Concluir o serviço</h3>
        <div class="tec-lb">Fotos do serviço pronto *</div>
        <div class="tec-fotos" id="prev"></div>
        <label class="btn tec-btn file-btn" style="margin-top:6px"><span>Tirar foto / escolher</span><input type="file" id="fx" accept="image/*" multiple></label>
        <div class="tec-lb" style="margin-top:12px">Valor do serviço (R$) *</div>
        <input id="valor" inputmode="decimal" placeholder="0,00" class="tec-in">
        <div class="tec-lb" style="margin-top:12px">Observação</div>
        <textarea id="obs" rows="3" class="tec-in" placeholder="O que foi feito, peças trocadas…"></textarea>
        <div id="c-err" class="alert bad" hidden style="margin-top:10px"></div>
        <button class="btn primary tec-btn" id="enviar" style="margin-top:12px">Enviar para conferência</button>
      </div>
      <div class="tec-card">
        <h3 style="margin:0 0 8px">Reportar problema</h3>
        <div class="tec-chips">${PROBLEMAS.map(p=>`<button class="tec-chip" data-p="${esc(p)}">${esc(p)}</button>`).join("")}</div>
        <textarea id="ptxt" rows="2" class="tec-in" placeholder="Explique rapidamente (ex.: qual material falta)" style="margin-top:8px"></textarea>
        <div id="p-err" class="alert bad" hidden style="margin-top:8px"></div>
        <button class="btn tec-btn" id="reportar" style="margin-top:8px">Enviar problema</button>
      </div>` : ""}`;
  $("#voltar").onclick = ()=>{ history.replaceState(null,"","#t="+TOKEN); lista(); };
  if (!pode){ ver("item"); return; }
  let tipo = "";
  $("#v-item").querySelectorAll("[data-p]").forEach(b=>b.onclick = ()=>{ tipo = b.dataset.p; $("#v-item").querySelectorAll("[data-p]").forEach(x=>x.classList.toggle("on", x===b)); });
  const prev = ()=>{ $("#prev").innerHTML = S.fotos.map((f,k)=>`<figure><img src="${f.url}" alt="Foto ${k+1}"><button data-rm="${k}" aria-label="Remover foto">×</button></figure>`).join(""); };
  $("#prev").addEventListener("click", e=>{ const b = e.target.closest("[data-rm]"); if (!b) return; URL.revokeObjectURL(S.fotos[+b.dataset.rm].url); S.fotos.splice(+b.dataset.rm,1); prev(); });
  $("#fx").onchange = async e=>{ for (const f of e.target.files){ const blob = await reduzir(f); S.fotos.push({ blob, url: URL.createObjectURL(blob) }); } e.target.value = ""; prev(); };
  $("#enviar").onclick = async ()=>{ const err = $("#c-err"), v = parseBRL($("#valor").value), b = $("#enviar");
    if (!S.fotos.length){ err.textContent = "Tire pelo menos uma foto do serviço pronto."; err.hidden = false; return; }
    if (!isFinite(v) || v<0){ err.textContent = "Informe o valor do serviço, por exemplo 450,00."; err.hidden = false; return; }
    err.hidden = true; b.disabled = true; b.textContent = "Enviando fotos…";
    try{ const { urls } = await api("upload",{ id, qtd:S.fotos.length }); const paths = [];
      for (let k=0;k<S.fotos.length;k++){ const u = urls[k]; const { error } = await sb.storage.from("servicos").uploadToSignedUrl(u.path, u.token, S.fotos[k].blob, { contentType:"image/jpeg" }); if (error) throw error; paths.push(u.path); }
      b.textContent = "Enviando…"; await api("concluir",{ id, valor:v, observacao:$("#obs").value.trim(), fotos:paths });
      setStatus("Serviço enviado para conferência. Obrigado!","ok"); S.aberto = null; await carregar();
    }catch(e){ if (tratarErro(e)) return; b.disabled = false; b.textContent = "Enviar para conferência"; err.textContent = "Não foi possível enviar. Verifique a internet e tente de novo."; err.hidden = false; } };
  $("#reportar").onclick = async ()=>{ const err = $("#p-err"), b = $("#reportar");
    if (!tipo){ err.textContent = "Escolha o tipo de problema."; err.hidden = false; return; }
    err.hidden = true; b.disabled = true; b.textContent = "Enviando…";
    try{ await api("problema",{ id, tipo, texto:$("#ptxt").value.trim() }); setStatus("Problema enviado ao Facilities.","ok"); await carregar(); }
    catch(e){ if (tratarErro(e)) return; b.disabled = false; b.textContent = "Enviar problema"; err.textContent = "Não foi possível enviar. Tente de novo."; err.hidden = false; } };
  ver("item");
}
function reduzir(file){
  return new Promise(res=>{ const img = new Image(), url = URL.createObjectURL(file);
    img.onload = ()=>{ const k = Math.min(1, 1600/Math.max(img.width,img.height)), c = document.createElement("canvas"); c.width = Math.round(img.width*k); c.height = Math.round(img.height*k);
      c.getContext("2d").drawImage(img,0,0,c.width,c.height); URL.revokeObjectURL(url); c.toBlob(b=>res(b||file),"image/jpeg",0.8); };
    img.onerror = ()=>{ URL.revokeObjectURL(url); res(file); }; img.src = url; });
}

$("#f-pin").addEventListener("submit", e=>{ e.preventDefault(); const p = $("#pin").value.replace(/\D/g,"");
  if (p.length!==4){ $("#pin-err").textContent = "Digite os 4 números."; $("#pin-err").hidden = false; return; }
  $("#pin-err").hidden = true; S.pin = p; carregar(); });
if (!TOKEN) ver("erro");
else { S.pin = lerLocal(KPIN); if (S.pin) carregar(); else ver("pin"); }
