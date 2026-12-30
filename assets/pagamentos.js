// Aprovação de pagamentos — Facilities
// Perfis (tabela pg_perfis): admin (Luiz) vê e edita tudo, orçamento e dashboard;
// lancador (Willian) lança e edita só os próprios; aprovador (Mariana) aprova/reprova/devolve na esteira.
// As regras valem no banco (RLS + funções pg_*); a tela só reflete o que cada perfil pode fazer.
const sb = makeClient();
const BK = "pagamentos";
const ST = {
  rascunho:{t:"Rascunho", cls:"neutral"}, aguardando:{t:"Aguardando aprovação", cls:"warn"}, aprovado:{t:"Aprovado", cls:"ok"},
  devolvido:{t:"Devolvido para ajuste", cls:"bad"}, reprovado:{t:"Reprovado", cls:"bad"}, pago:{t:"Pago", cls:"ok"}
};
const FORMAS = ["PIX","Boleto","Transferência","Outro"];
const MESES_C = ["Jan","Fev","Mar","Abr","Mai","Jun","Jul","Ago","Set","Out","Nov","Dez"];
const D = { papel:null, uid:null, email:"", cc:[], contas:[], forn:[], comp:[], orc:[], ext:[] };
/* lançamentos externos de realizado: exclusivos do Luiz (a regra também está no banco) */
const DONO_EXT = "luiz.ferreira@portalnova.com.br";
const fornDispensa = id => !!D.forn.find(f=>f.id===id)?.dispensa_aprovacao;
const podeExt = () => isAdmin() && String(D.email).toLowerCase() === DONO_EXT;
const ANO_ORC0 = Math.max(2027, new Date().getFullYear()), ATE_ORC0 = new Date().getFullYear() < ANO_ORC0 ? 12 : new Date().getMonth()+1; /* orçamento vale a partir de 2027 */
const UI = { tab:null, busca:"", fSt:"", cad:"centros", buscaCad:"", ano:ANO_ORC0, orcCC:"", sel:new Set(),
  an:{ano:ANO_ORC0, ate:ATE_ORC0, cc:""},
  db:{de:"", ate:"", cc:"", conta:"", forn:"", inclAguard:false}, charts:{}, loading:false };

/* ---------- utilitários ---------- */
const brl = v => v==null || v==="" ? "—" : Number(v).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const brlIn = v => v==null || v==="" ? "" : Number(v).toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2});
const parseBRL = s => { s = String(s??"").replace(/[^\d,.-]/g,""); if (!s) return null; if (s.includes(",")) s = s.replace(/\./g,"").replace(",","."); else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g,""); const n = Number(s); return isFinite(n) && n>=0 ? Math.round(n*100)/100 : NaN; };
const r2 = n => Math.round(n*100)/100;
const hojeISO = () => new Date().toLocaleDateString("en-CA");
const fmtD = iso => iso ? String(iso).slice(0,10).split("-").reverse().join("/") : "—";
const addMonthsISO = (iso, m) => { const [y,mo,d] = iso.split("-").map(Number); const dt = new Date(Date.UTC(y, mo-1+m, 1)); const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth()+1, 0)).getUTCDate(); dt.setUTCDate(Math.min(d,last)); return dt.toISOString().slice(0,10); };
const addDaysISO = (iso,n) => { const dt = new Date(iso+"T12:00:00Z"); dt.setUTCDate(dt.getUTCDate()+n); return dt.toISOString().slice(0,10); };
const uuid = () => crypto.randomUUID();
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const ccNome = c => { const x = D.cc.find(i=>i.codigo===c); return x ? `${x.codigo} - ${x.descricao}` : c; };
const ctNome = c => { const x = D.contas.find(i=>i.codigo===c); return x ? `${x.codigo} - ${x.descricao}` : c; };
const fornDe = id => D.forn.find(f=>f.id===id) || {nome:"—"};
const pill = s => `<span class="pill ${ST[s]?.cls||"neutral"}">${ST[s]?.t||s}</span>`;
const isAdmin = () => D.papel==="admin", isLanc = () => D.papel==="lancador", isAprov = () => D.papel==="aprovador";
const docDigitos = s => String(s||"").replace(/\D/g,"");
function validaCPF(c){ c = docDigitos(c); if (c.length!==11 || /^(\d)\1+$/.test(c)) return false; let s=0; for(let i=0;i<9;i++) s+=+c[i]*(10-i); let d=(s*10)%11%10; if(d!==+c[9]) return false; s=0; for(let i=0;i<10;i++) s+=+c[i]*(11-i); d=(s*10)%11%10; return d===+c[10]; }
function validaCNPJ(c){ c = docDigitos(c); if (c.length!==14 || /^(\d)\1+$/.test(c)) return false; const calc = n => { const w = n===12?[5,4,3,2,9,8,7,6,5,4,3,2]:[6,5,4,3,2,9,8,7,6,5,4,3,2]; let s=0; for(let i=0;i<n;i++) s+=+c[i]*w[i]; const r=s%11; return r<2?0:11-r; }; return calc(12)===+c[12] && calc(13)===+c[13]; }
function mascaraDoc(el){ el.addEventListener("input", ()=>{ const d = docDigitos(el.value).slice(0,14);
  el.value = d.length<=11 ? d.replace(/(\d{3})(\d)/,"$1.$2").replace(/(\d{3})\.(\d{3})(\d)/,"$1.$2.$3").replace(/\.(\d{3})(\d{1,2})$/,".$1-$2")
    : d.replace(/^(\d{2})(\d)/,"$1.$2").replace(/^(\d{2})\.(\d{3})(\d)/,"$1.$2.$3").replace(/\.(\d{3})(\d)/,".$1/$2").replace(/(\d{4})(\d)/,"$1-$2"); }); }
function setStatus(html, kind){ $("#status").innerHTML = html ? `<div class="alert ${kind||"warn"}" style="margin-bottom:16px">${html}</div>` : ""; }
function show(v){ for (const id of ["login","senha","app"]) $("#v-"+id).hidden = id!==v; $("#userbar").hidden = v!=="app"; $("#tabs").hidden = v!=="app"; }
function baixarBlob(blob, nome){ const url = URL.createObjectURL(blob), a = document.createElement("a"); a.href = url; a.download = String(nome).normalize("NFD").replace(/[̀-ͯ]/g,""); document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url), 2000); }
function baixarCSV(nome, rows){ const q = v => `"${String(v??"").replace(/"/g,'""')}"`; baixarBlob(new Blob(["﻿" + rows.map(r=>r.map(q).join(";")).join("\r\n")],{type:"text/csv;charset=utf-8"}), nome + "-" + hojeISO() + ".csv"); }
const numCSV = v => v==null || v==="" ? "" : Number(v).toFixed(2).replace(".",",");

// Mensagens claras para os erros das funções do banco
function explicarErro(e, padrao){
  const msg = String(e?.message||""), code = String(e?.code||"");
  console.error(e);
  const m = {
    RATEIO_DIFERENTE:"A soma do rateio não bate com o valor total.", PARCELAS_DIFERENTES:"A soma das parcelas não bate com o valor total.",
    RATEIO_VAZIO:"Inclua pelo menos uma linha de rateio (centro de custo, conta e valor).", PARCELAS_VAZIAS:"Inclua pelo menos uma data de pagamento.",
    RATEIO_INVALIDO:"Algum centro de custo ou conta contábil do rateio não é válido. Escolha um item da lista.",
    VALOR_INVALIDO:"Informe um valor total maior que zero.", JA_APROVADO:"Este compromisso já foi aprovado e não pode mais ser editado por você.",
    JA_PAGO:"Este compromisso já está pago e não pode ser editado.", TEM_PARCELA_PAGA:"Há parcela marcada como paga. Desmarque a parcela antes de editar ou excluir.",
    MOTIVO_OBRIGATORIO:"Escreva o motivo para reprovar ou devolver.", SEM_PERMISSAO:"Seu usuário não tem permissão para esta ação.",
    NAO_APROVADO:"Só é possível marcar como pago um compromisso aprovado.", STATUS_INVALIDO:"Este compromisso não está mais aguardando aprovação.",
    NAO_ENCONTRADO:"Este compromisso não foi encontrado. Clique em Atualizar."
  };
  for (const k in m) if (msg.includes(k)) return m[k] + (k.endsWith("DIFERENTE")||k.endsWith("DIFERENTES") ? " " + msg.replace(/^.*?: /,"") .replace(/(\d+)\.(\d{2})/g,(x,a,b)=>Number(a+"."+b).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})) : "");
  if (code==="PGRST202" || /function .* does not exist|Could not find the function/i.test(msg)) return "O banco ainda não tem o sistema de pagamentos. Rode os arquivos migracao-07-pagamentos.sql e migracao-07b-plano-de-contas.sql no SQL Editor do Supabase.";
  if (code==="23505") return "Já existe um cadastro com este CPF/CNPJ ou código.";
  if (/jwt|token|expired/i.test(msg)) return "Sua sessão expirou. Clique em Sair e entre de novo.";
  if (/payload too large|maximum allowed size|exceeded/i.test(msg)) return "O arquivo é grande demais. O limite é de 25 MB.";
  if (/mime|not supported/i.test(msg)) return "Tipo de arquivo não aceito. Envie PDF, JPG ou PNG.";
  if (/failed to fetch|network|load failed/i.test(msg)) return "Sem conexão com o servidor. Verifique a internet e tente de novo.";
  return `${padrao} Detalhe técnico: ${msg || code || "desconhecido"}`;
}

/* ---------- arquivos ---------- */
function reduzirFoto(file){
  if (!/^image\//.test(file.type)) return Promise.resolve(file);
  return new Promise(res=>{ const img = new Image(), url = URL.createObjectURL(file);
    img.onload = ()=>{ const k = Math.min(1, 1800/Math.max(img.width,img.height)); const c = document.createElement("canvas"); c.width = Math.round(img.width*k); c.height = Math.round(img.height*k); c.getContext("2d").drawImage(img,0,0,c.width,c.height); URL.revokeObjectURL(url); c.toBlob(b=>res(b||file),"image/jpeg",0.85); };
    img.onerror = ()=>{ URL.revokeObjectURL(url); res(file); }; img.src = url; });
}
async function enviarArquivo(pasta, file){
  const isImg = /^image\//.test(file.type), blob = isImg ? await reduzirFoto(file) : file;
  const ext = isImg ? "jpg" : (file.name.split(".").pop()||"pdf").toLowerCase();
  const path = `${pasta}/${Date.now()}-${Math.random().toString(36).slice(2,7)}.${ext}`;
  const { error } = await sb.storage.from(BK).upload(path, blob, { contentType: isImg ? "image/jpeg" : file.type, upsert:false });
  if (error) throw error; return path;
}
async function urlsAssinadas(paths){
  const out = {}; paths = [...new Set(paths.filter(Boolean))]; if (!paths.length) return out;
  const { data } = await sb.storage.from(BK).createSignedUrls(paths, 3600);
  (data||[]).forEach(d=>{ if (d.signedUrl) out[d.path] = d.signedUrl; }); return out;
}
async function abrirArquivo(path){
  const w = window.open("", "_blank");
  const { data, error } = await sb.storage.from(BK).createSignedUrl(path, 900);
  if (error || !data){ if (w) w.close(); setStatus("Não foi possível abrir o arquivo.","bad"); return; }
  if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
}

/* ---------- diálogo ---------- */
const dlg = $("#dlg");
function abrirDlg(html){ dlg.innerHTML = html; if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; }
function fecharDlg(){ if (dlg.open) dlg.close(); dlg.innerHTML = ""; }
dlg.addEventListener("click", e=>{ if (e.target.closest("[data-close]")) fecharDlg(); });

/* ---------- autenticação ---------- */
$("#f-login").addEventListener("submit", async e=>{
  e.preventDefault();
  const email = $("#lg-email").value.trim(), senha = $("#lg-senha").value, err = $("#lg-err"), b = $("#lg-btn");
  if (!email || !senha){ err.textContent = "Informe e-mail e senha."; err.hidden = false; return; }
  b.disabled = true; b.textContent = "Entrando…";
  const { error } = await sb.auth.signInWithPassword({ email, password: senha });
  b.disabled = false; b.textContent = "Entrar";
  if (error){ err.textContent = error.message==="Invalid login credentials" ? "E-mail ou senha incorretos." : "Não foi possível entrar. Tente novamente."; err.hidden = false; return; }
  err.hidden = true; $("#lg-senha").value = ""; entrar();
});
$("#lg-esqueci").onclick = async ()=>{
  const email = $("#lg-email").value.trim(), err = $("#lg-err");
  if (!email){ err.textContent = "Digite seu e-mail no campo acima e clique de novo em \"Esqueci minha senha\"."; err.hidden = false; return; }
  await sb.auth.resetPasswordForEmail(email, { redirectTo: location.href.split("#")[0].split("?")[0] });
  err.hidden = true; setStatus("Se este e-mail tiver acesso, você vai receber um link para criar uma nova senha.","ok");
};
$("#f-senha").addEventListener("submit", async e=>{
  e.preventDefault(); const a = $("#ns-1").value, b2 = $("#ns-2").value, err = $("#ns-err");
  if (a.length < 8){ err.textContent = "A senha precisa ter pelo menos 8 caracteres."; err.hidden = false; return; }
  if (a !== b2){ err.textContent = "As duas senhas não são iguais."; err.hidden = false; return; }
  const { error } = await sb.auth.updateUser({ password: a });
  if (error){ err.textContent = "Não foi possível salvar a senha. Peça um novo link e tente de novo."; err.hidden = false; return; }
  history.replaceState(null,"",location.pathname); setStatus("Senha alterada.","ok"); entrar();
});
$("#btn-sair").onclick = async ()=>{ await sb.auth.signOut(); location.reload(); };
$("#btn-atualizar").onclick = ()=>carregar();

async function entrar(){
  const { data:{ session } } = await sb.auth.getSession();
  if (!session){ show("login"); return; }
  D.uid = session.user.id; D.email = session.user.email; $("#user-email").textContent = D.email;
  const { data:papel, error } = await sb.rpc("pg_papel");
  if (error){ show("login"); setStatus(explicarErro(error, "Não foi possível verificar seu acesso."),"bad"); return; }
  if (!papel){ await sb.auth.signOut(); show("login"); setStatus("Seu usuário não tem acesso ao sistema de pagamentos. Peça para ser incluído na tabela pg_perfis.","bad"); return; }
  D.papel = papel; $("#navlinks").hidden = !isAdmin();
  const ORC = window.MODULO==="orcamento";
  if (ORC && !isAdmin()){ show("login"); setStatus("O módulo de orçamento é restrito ao administrador. <a href=\"./\">Voltar ao início</a>.","bad"); return; }
  const abas = ORC ? [["orcamento","Orçamento"],["analise","Análise de orçamento"],["orcdash","Dashboard"]].concat(podeExt() ? [["externo","Lançamentos externos"]] : [])
    : isAdmin() ? [["cadastro","Cadastro"],["compromissos","Compromissos"],["esteira","Esteira de aprovação"],["dashboard","Dashboard"]]
    : isLanc() ? [["compromissos","Meus compromissos"],["fornecedores","Fornecedores"]] : [["esteira","Esteira de aprovação"],["consulta","Consultar compromissos"]];
  $("#tabs").innerHTML = abas.map(([k,l])=>`<button role="tab" data-tab="${k}">${l}${k==="esteira"?'<span class="cont" id="cont-esteira" hidden></span>':""}</button>`).join("");
  $("#tabs").querySelectorAll("[data-tab]").forEach(b=>b.onclick = ()=>abrirAba(b.dataset.tab));
  UI.tab = (!ORC && isAdmin()) ? "compromissos" : abas[0][0]; setStatus(""); show("app"); abrirAba(UI.tab); carregar();
}
function abrirAba(t){ UI.tab = t; $("#tabs").querySelectorAll("[data-tab]").forEach(b=>b.setAttribute("aria-selected", b.dataset.tab===t)); render(); }
function render(){
  Object.values(UI.charts).forEach(c=>c.destroy()); UI.charts = {};
  ({compromissos:renderCompromissos, esteira:renderEsteira, consulta:renderConsulta, cadastro:renderCadastro, fornecedores:()=>renderFornecedores($("#conteudo")),
    orcamento:renderOrcamento, analise:renderAnalise, dashboard:renderDashboard, orcdash:renderOrcDash, externo:renderExterno})[UI.tab]();
}

/* ---------- dados ---------- */
async function carregar(){
  if (UI.loading) return; UI.loading = true;
  const b = $("#btn-atualizar"); b.disabled = true; b.textContent = "Atualizando…";
  try{
    const qs = [
      sb.from("centros_custo").select("*").order("codigo"),
      sb.from("contas_contabeis").select("*").order("codigo"),
      sb.from("fornecedores").select("*").order("nome"),
      sb.from("compromissos").select("*, rateio:compromisso_rateio(*), parcelas:compromisso_parcelas(*), historico:compromisso_historico(*)").order("numero",{ascending:false}).limit(5000)
    ];
    const lj = await sb.from("lojas").select("nome,regional,centro_custo").eq("ativa", true).order("nome");
    D.lojas = (lj.data||[]).filter(l=>l.centro_custo);
    const lerOrc = async ()=>{ const out = []; for (let i=0;;i+=1000){ const { data, error } = await sb.from("orcamentos").select("*").order("id").range(i, i+999); if (error) return { error }; out.push(...data); if (data.length<1000) return { data:out }; } };
    if (isAdmin()) qs.push(lerOrc());
    const r = await Promise.all(qs);
    const erro = r.find(x=>x.error);
    if (erro){ setStatus(explicarErro(erro.error, "Não foi possível carregar os dados."),"bad"); return; }
    [D.cc, D.contas, D.forn, D.comp] = r.slice(0,4).map(x=>x.data||[]);
    D.orc = isAdmin() ? (r[4].data||[]) : [];
    D.ext = [];
    if (window.MODULO==="orcamento" && podeExt()){ for (let i=0;;i+=1000){ const { data, error } = await sb.from("orc_realizado_externo").select("*").order("id").range(i, i+999); if (error || !data){ break; } D.ext.push(...data); if (data.length<1000) break; } }
    D.comp.forEach(c=>{ c.rateio = (c.rateio||[]).sort((a,b)=>a.id-b.id); c.parcelas = (c.parcelas||[]).sort((a,b)=>a.numero-b.numero); c.historico = (c.historico||[]).sort((a,b)=>a.em.localeCompare(b.em)); });
    if (!D.cc.length) setStatus("Os centros de custo e as contas ainda não foram carregados. Rode o arquivo <b>migracao-07b-plano-de-contas.sql</b> no SQL Editor do Supabase.","warn"); else setStatus("");
    render(); contadorEsteira();
    const ed = new URLSearchParams(location.search).get("editar");
    if (ed && !UI._editou){ UI._editou = true; const c = D.comp.find(x=>x.id===ed); history.replaceState(null,"",location.pathname);
      if (c && ["rascunho","devolvido","aguardando"].includes(c.status) && (isAdmin() || (D.papel==="lancador" && c.lancado_por===D.uid))) formCompromisso(c); else if (c) abrirDetalhe(c.id); }
  }catch(e){ setStatus(explicarErro(e, "Não foi possível carregar os dados."),"bad"); }
  finally{ UI.loading = false; b.disabled = false; b.textContent = "Atualizar"; }
}
const proxParcela = c => c.parcelas.find(p=>!p.pago);
function ccCel(c){ const ccs = [...new Set(c.rateio.map(r=>r.centro_custo))];
  if (!ccs.length) return '<span class="muted">—</span>';
  if (ccs.length>1) return `Vários (${ccs.length})<div class="note">clique para ver o rateio</div>`;
  const x = D.cc.find(i=>i.codigo===ccs[0]); return `<span class="mono">${esc(ccs[0])}</span>${x?`<div class="note">${esc(x.descricao)}</div>`:""}`; }
function contadorEsteira(){ const el = $("#cont-esteira"); if (!el) return; const n = D.comp.filter(c=>c.status==="aguardando").length; el.textContent = n; el.hidden = !n; }

/* =====================================================================
   COMPROMISSOS (administrador vê todos; lançador vê os próprios)
   ===================================================================== */
function renderCompromissos(){
  UI._fb = barraFiltros(renderCompromissos);
  const el = $("#conteudo"), L = D.comp, hoje = hojeISO(), lim30 = addMonthsISO(hoje,1);
  const cont = s => L.filter(c=>c.status===s).length;
  const aPagar = L.filter(c=>c.status==="aprovado").flatMap(c=>c.parcelas.filter(p=>!p.pago));
  const ajustar = L.filter(c=>["devolvido","reprovado"].includes(c.status) && (isAdmin() || c.lancado_por===D.uid)).length;
  el.innerHTML = `
  <div class="kpis">
    <div class="kpi"><span class="eyebrow">Rascunhos</span><div class="v">${cont("rascunho")}</div><span class="s">ainda não enviados</span></div>
    <div class="kpi"><span class="eyebrow">Aguardando aprovação</span><div class="v" style="color:${cont("aguardando")?"var(--warn)":"var(--ink)"}">${cont("aguardando")}</div><span class="s">${brl(L.filter(c=>c.status==="aguardando").reduce((t,c)=>t+Number(c.valor_total),0))}</span></div>
    <div class="kpi"><span class="eyebrow">Para ajustar</span><div class="v" style="color:${ajustar?"var(--bad)":"var(--ink)"}">${ajustar}</div><span class="s">devolvidos ou reprovados</span></div>
    <div class="kpi"><span class="eyebrow">Aprovado a pagar</span><div class="v">${brl(aPagar.reduce((t,p)=>t+Number(p.valor),0))}</div><span class="s">${aPagar.filter(p=>p.vencimento<=lim30).length} parcela(s) nos próximos 30 dias</span></div>
  </div>
  <div class="panel">${UI._fb.html}<div class="toolbar">
    <input type="search" id="cp-busca" placeholder="Buscar fornecedor, descrição, NF ou nº" value="${esc(UI.busca)}" aria-label="Buscar">
    <select id="cp-st" aria-label="Status"><option value="">Todos os status</option>${Object.entries(ST).map(([k,v])=>`<option value="${k}" ${UI.fSt===k?"selected":""}>${v.t}</option>`).join("")}</select>
    <span class="note" id="cp-count"></span>
    <span class="row" style="gap:8px;margin-left:auto;flex-wrap:wrap">
      <button class="btn" id="cp-modelo" title="Planilha para lançar compromissos com muitas linhas de rateio">Baixar modelo de importação</button>
      <label class="btn file-btn" title="Carrega a planilha preenchida e abre o lançamento já pronto para conferir"><span>Importar planilha</span><input type="file" id="cp-importar" accept=".xlsx"></label>
      <button class="btn primary" id="cp-novo">Novo compromisso</button></span></div>
    <div class="scroll"><table><thead><tr><th>Nº</th><th>Lançamento</th><th>Centro de custo</th><th>Descrição</th><th class="num">Valor</th><th>Próx. pagamento</th><th>Status</th>${isAdmin()?"<th>Lançado por</th>":""}</tr></thead><tbody id="cp-tbody"></tbody></table></div>
  </div>`;
  $("#cp-busca").oninput = e=>{ UI.busca = e.target.value; tabelaComp(); };
  $("#cp-st").onchange = e=>{ UI.fSt = e.target.value; tabelaComp(); };
  UI._fb.bind();
  $("#cp-novo").onclick = ()=>formCompromisso(null);
  $("#cp-modelo").onclick = async ()=>{ const b = $("#cp-modelo"); b.disabled = true; b.textContent = "Gerando…";
    try{ await gerarModeloImportacao(); }catch(e){ console.error(e); setStatus("Não foi possível gerar o modelo. Tente de novo.","bad"); }
    b.disabled = false; b.textContent = "Baixar modelo de importação"; };
  $("#cp-importar").onchange = async e=>{ const file = e.target.files[0]; e.target.value = ""; if (file) importarPlanilha(file); };
  tabelaComp();
}
/* ---------- filtros (Compromissos, Consulta e Esteira) ---------- */
UI.f = { de:"", ate:"", base:"lancamento", loja:"", reg:"", forn:"" };
function filtrar(L){
  const f = UI.f, ccLoja = f.loja ? (D.lojas||[]).find(l=>l.nome===f.loja)?.centro_custo : null;
  const ccsReg = f.reg ? new Set((D.lojas||[]).filter(l=>l.regional===f.reg).map(l=>l.centro_custo)) : null;
  return L.filter(c=>{
    if (f.forn && c.fornecedor_id!==f.forn) return false;
    if (ccLoja && !c.rateio.some(r=>r.centro_custo===ccLoja)) return false;
    if (ccsReg && !c.rateio.some(r=>ccsReg.has(r.centro_custo))) return false;
    if (f.de || f.ate){
      const datas = f.base==="vencimento" ? c.parcelas.map(p=>p.vencimento) : [c.data_lancamento];
      if (!datas.some(d=>d && (!f.de || d>=f.de) && (!f.ate || d<=f.ate))) return false; }
    return true; });
}
function barraFiltros(onChange){
  const f = UI.f, regs = [...new Set((D.lojas||[]).map(l=>l.regional).filter(Boolean))].sort();
  const ativos = [f.de,f.ate,f.loja,f.reg,f.forn].filter(Boolean).length;
  const html = `<div class="ctl-row filt-row">
    <label>Período por<select id="ff-base"><option value="lancamento" ${f.base==="lancamento"?"selected":""}>Data de lançamento</option><option value="vencimento" ${f.base==="vencimento"?"selected":""}>Data de vencimento</option></select></label>
    <label>De<input type="date" id="ff-de" value="${f.de}"></label><label>Até<input type="date" id="ff-ate" value="${f.ate}"></label>
    <label>Regional<select id="ff-reg"><option value="">Todas</option>${regs.map(r=>`<option ${f.reg===r?"selected":""}>${esc(r)}</option>`).join("")}</select></label>
    <label>Loja<select id="ff-loja" style="max-width:230px"><option value="">Todas</option>${(D.lojas||[]).filter(l=>!f.reg||l.regional===f.reg).map(l=>`<option ${f.loja===l.nome?"selected":""}>${esc(l.nome)}</option>`).join("")}</select></label>
    <label>Fornecedor<select id="ff-forn" style="max-width:230px"><option value="">Todos</option>${D.forn.map(x=>`<option value="${x.id}" ${f.forn===x.id?"selected":""}>${esc(x.nome)}</option>`).join("")}</select></label>
    ${ativos?`<button class="btn small" id="ff-limpar" style="align-self:flex-end">Limpar filtros (${ativos})</button>`:""}</div>`;
  const bind = ()=>{ [["#ff-base","base"],["#ff-de","de"],["#ff-ate","ate"],["#ff-reg","reg"],["#ff-loja","loja"],["#ff-forn","forn"]].forEach(([id,k])=>{ const e = $(id); if (e) e.onchange = ev=>{ UI.f[k] = ev.target.value; if (k==="reg") UI.f.loja = ""; onChange(); }; });
    const l = $("#ff-limpar"); if (l) l.onclick = ()=>{ UI.f = { de:"", ate:"", base:"lancamento", loja:"", reg:"", forn:"" }; onChange(); }; };
  return { html, bind };
}
function tabelaComp(){
  const q = UI.busca.trim().toLowerCase();
  const L = filtrar(D.comp).filter(c=>(!UI.fSt || c.status===UI.fSt) && (!q || `${c.numero} ${fornDe(c.fornecedor_id).nome} ${c.descricao} ${c.numero_nf||""}`.toLowerCase().includes(q)));
  $("#cp-count").textContent = `${L.length} compromisso(s) · ${brl(L.reduce((t,c)=>t+Number(c.valor_total),0))}`;
  $("#cp-tbody").innerHTML = L.length ? L.map(c=>{ const p = proxParcela(c); return `<tr class="click" data-id="${c.id}">
    <td class="mono">${c.numero}</td><td>${fmtD(c.data_lancamento)}</td><td style="min-width:150px">${ccCel(c)}</td><td style="min-width:340px"><b>${esc(c.descricao)}</b><div class="note">${esc(fornDe(c.fornecedor_id).nome)}${c.numero_nf?` · NF ${esc(c.numero_nf)}`:""}</div></td><td class="num">${brl(c.valor_total)}</td>
    <td>${p?fmtD(p.vencimento):'<span class="muted">—</span>'}${c.parcelas.length>1?`<div class="note">${c.parcelas.filter(x=>x.pago).length}/${c.parcelas.length} pagas</div>`:""}</td>
    <td>${pill(c.status)}${c.aprovado_auto && c.status==="aprovado"?`<div class="note">automático (contrato)</div>`:""}${c.motivo && ["devolvido","reprovado"].includes(c.status)?`<div class="note" style="color:var(--bad);max-width:220px">${esc(c.motivo)}</div>`:""}</td>
    ${isAdmin()?`<td class="note">${esc(c.lancado_por_email.split("@")[0])}</td>`:""}</tr>`; }).join("")
    : `<tr><td colspan="8"><div class="empty" style="margin:8px 0">${D.comp.length ? "Nenhum compromisso para este filtro." : "Nenhum compromisso lançado ainda. Clique em <b>Novo compromisso</b>."}</div></td></tr>`;
  $("#cp-tbody").querySelectorAll("tr[data-id]").forEach(tr=>tr.onclick = ()=>abrirDetalhe(tr.dataset.id));
}

/* ---------- formulário do compromisso ---------- */
const listaCC = () => D.cc.filter(c=>c.analitico && c.ativo);
const listaCT = () => D.contas.filter(c=>c.analitico && c.ativo);
const rotulo = x => `${x.codigo} - ${x.descricao}`;
function codigoDe(texto, lista){ const t = String(texto||"").trim(); const x = lista.find(i=>rotulo(i)===t) || lista.find(i=>i.codigo===t.split(" ")[0]); return x?.codigo || null; }

function formCompromisso(c, pre){
  const b = c || pre || null;
  const novo = !c, pode = novo || isAdmin() || (isLanc() && c.lancado_por===D.uid && !["aprovado","pago"].includes(c.status));
  if (!pode){ abrirDetalhe(c.id); return; }
  if (c && c.parcelas.some(p=>p.pago)){ setStatus("Este compromisso tem parcela paga. Desmarque o pagamento antes de editar.","warn"); return; }
  if (!D.forn.length){ abrirDlg(`<div class="dlg-h"><h2>Novo compromisso</h2><button class="btn small" data-close>Fechar</button></div><div class="dlg-b"><p>Antes de lançar, cadastre pelo menos um fornecedor.</p><button class="btn primary" id="ir-forn">Cadastrar fornecedor</button></div>`); $("#ir-forn").onclick = ()=>formFornecedor(null, ()=>formCompromisso(null)); return; }
  const st = { rateio: b ? b.rateio.map(r=>({cc:r.centro_custo, ct:r.conta_contabil, valor:Number(r.valor)})) : [{cc:"",ct:"",valor:null}],
    parcelas: b ? b.parcelas.map(p=>({venc:p.vencimento, valor:Number(p.valor)})) : [{venc:"", valor:null}],
    nf:c?.nf_path||null, boleto:c?.boleto_path||null, antes:[...(c?.fotos_antes||[])], depois:[...(c?.fotos_depois||[])], pastaTmp:`${D.uid}/${uuid()}` };
  abrirDlg(`<form id="f-cp" novalidate>
  <div class="dlg-h"><h2>${pre?"Novo compromisso (importado da planilha)":novo?"Novo compromisso":"Editar compromisso nº "+c.numero}</h2><button type="button" class="btn small" data-close>Fechar</button></div>
  <div class="dlg-b">
    ${pre ? `<div class="alert ok" style="margin-bottom:14px">Planilha <b>${esc(pre.arquivo)}</b> carregada: ${pre.rateio.length} linha(s) de rateio somando <b>${brl(pre.rateio.reduce((t,r)=>t+r.valor,0))}</b>. Confira, anexe a NF e o boleto se já tiver e clique em <b>Enviar para aprovação</b>.${pre.avisos.length?`<ul style="margin:6px 0 0 18px">${pre.avisos.map(a=>`<li>${esc(a)}</li>`).join("")}</ul>`:""}</div>` : ""}
    ${c && c.status==="aprovado" ? `<div class="alert warn" style="margin-bottom:14px">Este compromisso já está aprovado. Ao salvar, ele volta para a aprovação da gestora.</div>` : ""}
    ${c && ["devolvido","reprovado"].includes(c.status) && c.motivo ? `<div class="alert bad" style="margin-bottom:14px"><b>${ST[c.status].t}:</b> ${esc(c.motivo)}</div>` : ""}
    <datalist id="dl-cc">${listaCC().map(x=>`<option value="${esc(rotulo(x))}">`).join("")}</datalist>
    <datalist id="dl-ct">${listaCT().map(x=>`<option value="${esc(rotulo(x))}">`).join("")}</datalist>
    <div class="fsec"><h3>Dados do pagamento</h3><div class="fgrid">
      <label>Data do lançamento<input value="${fmtD(c?.data_lancamento||hojeISO())}" disabled></label>
      <label class="w2">Fornecedor *<span class="row" style="gap:6px;flex-wrap:nowrap"><select name="fornecedor_id" style="flex:1;min-width:0"><option value="">Selecione o fornecedor</option>${D.forn.filter(f=>f.ativo||f.id===b?.fornecedor_id).map(f=>`<option value="${f.id}" ${b?.fornecedor_id===f.id?"selected":""}>${esc(f.nome)}</option>`).join("")}</select><button type="button" class="btn small" id="cp-novoforn" title="Cadastrar novo fornecedor">+ Novo</button></span></label>
      <label>Nº da nota fiscal / recibo<input name="numero_nf" value="${esc(b?.numero_nf||"")}" maxlength="40"></label>
      <label>Valor total (R$) *<input name="valor_total" inputmode="decimal" placeholder="0,00" value="${brlIn(b?.valor_total)}"></label>
      <label>Forma de pagamento<select name="forma_pagamento"><option value="">Selecione</option>${FORMAS.map(f=>`<option ${b?.forma_pagamento===f?"selected":""}>${f}</option>`).join("")}</select></label>
      <label class="wall">Descrição do serviço *<textarea name="descricao" rows="2" maxlength="2000" placeholder="O que foi feito, onde e por quê">${esc(b?.descricao||"")}</textarea></label>
    </div></div>

    <div class="fsec"><div class="sec-h" style="margin-bottom:6px"><h3 style="margin:0">Rateio por centro de custo e conta contábil *</h3>
      <span class="row" style="gap:6px"><button type="button" class="btn small" id="rt-dividir">Dividir igualmente</button><button type="button" class="btn small" id="rt-add">+ Linha de rateio</button></span></div>
      <p class="note" style="margin-top:0">Digite parte do código ou do nome para buscar. A soma precisa bater com o valor total.</p>
      <div id="rt-linhas"></div><div id="rt-soma" class="note" style="margin-top:6px"></div></div>

    <div class="fsec"><div class="sec-h" style="margin-bottom:6px"><h3 style="margin:0">Datas de pagamento *</h3>
      <span class="row" style="gap:6px"><button type="button" class="btn small" id="pc-gerar">Parcelar</button><button type="button" class="btn small" id="pc-add">+ Data</button></span></div>
      <div id="pc-linhas"></div><div id="pc-soma" class="note" style="margin-top:6px"></div></div>

    <div class="fsec"><h3>Anexos (opcionais)</h3><div class="fgrid">
      <div class="fld">Nota fiscal / recibo<div id="ax-nf"></div></div>
      <div class="fld">Boleto<div id="ax-boleto"></div></div>
      <div class="fld">Fotos do serviço: antes<div id="ax-antes"></div></div>
      <div class="fld">Fotos do serviço: depois<div id="ax-depois"></div></div>
    </div></div>
  </div>
  <div class="dlg-f"><span class="note" id="cp-msg" role="status" style="max-width:520px"></span><button type="button" class="btn" data-close>Cancelar</button>
    <button type="button" class="btn" id="cp-rascunho">Salvar rascunho</button><button class="btn primary" type="submit" id="cp-enviar">${c && c.status==="aguardando" ? "Salvar" : "Enviar para aprovação"}</button></div>
  </form>`);
  const f = $("#f-cp");
  const rotEnviar = ()=>{ const d = fornDispensa(f.fornecedor_id.value); $("#cp-enviar").textContent = d ? "Enviar ao financeiro" : (c && c.status==="aguardando" ? "Salvar" : "Enviar para aprovação");
    $("#cp-enviar").title = d ? "Fornecedor com contrato aprovado: não passa pela aprovação, vai direto ao financeiro." : ""; };
  rotEnviar(); f.fornecedor_id.addEventListener("change", rotEnviar);
  const total = () => parseBRL(f.valor_total.value) || 0;
  const desenharRateio = ()=>{
    $("#rt-linhas").innerHTML = st.rateio.map((r,i)=>`<div class="fgrid" style="grid-template-columns:minmax(0,2fr) minmax(0,2fr) minmax(110px,1fr) auto;align-items:end;margin-bottom:8px" data-rt="${i}">
      <label>Centro de custo<input list="dl-cc" data-k="cc" value="${esc(r.cc?ccNome(r.cc):"")}" placeholder="Ex.: 02.01.01 ou FACILITIES"></label>
      <label>Conta contábil<input list="dl-ct" data-k="ct" value="${esc(r.ct?ctNome(r.ct):"")}" placeholder="Ex.: manutenção"></label>
      <label>Valor (R$)<input data-k="valor" inputmode="decimal" value="${brlIn(r.valor)}" placeholder="0,00"></label>
      <button type="button" class="btn small" data-rm="${i}" ${st.rateio.length<2?"disabled":""} aria-label="Remover linha" style="margin-bottom:4px">✕</button></div>`).join("");
    somaRateio();
  };
  const somaRateio = ()=>{ const s = r2(st.rateio.reduce((t,r)=>t+(r.valor||0),0)), t = total(), dif = r2(t-s);
    $("#rt-soma").innerHTML = `Soma do rateio: <b>${brl(s)}</b> de ${brl(t)} ${t && dif!==0 ? `<span style="color:var(--bad)">· faltam ${brl(dif)}</span>` : t ? `<span style="color:var(--ok)">· confere</span>` : ""}`; };
  const desenharParcelas = ()=>{
    $("#pc-linhas").innerHTML = st.parcelas.map((p,i)=>`<div class="row" style="gap:8px;margin-bottom:8px;flex-wrap:nowrap" data-pc="${i}">
      <span class="mono note" style="min-width:24px">${i+1}ª</span>
      <input type="date" data-k="venc" value="${p.venc||""}" style="max-width:180px" aria-label="Data de pagamento">
      <input data-k="valor" inputmode="decimal" value="${brlIn(p.valor)}" placeholder="0,00" style="max-width:160px" aria-label="Valor da parcela">
      <button type="button" class="btn small" data-rmp="${i}" ${st.parcelas.length<2?"disabled":""} aria-label="Remover data">✕</button></div>`).join("");
    somaParcelas();
  };
  const somaParcelas = ()=>{ const s = r2(st.parcelas.reduce((t,p)=>t+(p.valor||0),0)), t = total(), dif = r2(t-s);
    $("#pc-soma").innerHTML = `Soma das datas: <b>${brl(s)}</b> de ${brl(t)} ${t && dif!==0 ? `<span style="color:var(--bad)">· faltam ${brl(dif)}</span>` : t ? `<span style="color:var(--ok)">· confere</span>` : ""}`; };
  $("#rt-linhas").addEventListener("change", e=>{ const row = e.target.closest("[data-rt]"); if (!row) return; const r = st.rateio[+row.dataset.rt], k = e.target.dataset.k;
    if (k==="cc"){ r.cc = codigoDe(e.target.value, listaCC()); e.target.style.borderColor = e.target.value && !r.cc ? "var(--bad)" : ""; if (r.cc) e.target.value = ccNome(r.cc); }
    if (k==="ct"){ r.ct = codigoDe(e.target.value, listaCT()); e.target.style.borderColor = e.target.value && !r.ct ? "var(--bad)" : ""; if (r.ct) e.target.value = ctNome(r.ct); }
    if (k==="valor"){ const v = parseBRL(e.target.value); r.valor = Number.isNaN(v) ? null : v; e.target.value = brlIn(r.valor); }
    somaRateio(); });
  $("#rt-linhas").addEventListener("click", e=>{ const b = e.target.closest("[data-rm]"); if (b){ st.rateio.splice(+b.dataset.rm,1); desenharRateio(); } });
  $("#rt-add").onclick = ()=>{ const ult = st.rateio[st.rateio.length-1]; const falta = r2(total() - st.rateio.reduce((t,r)=>t+(r.valor||0),0)); st.rateio.push({cc:"", ct:ult?.ct||"", valor: falta>0 ? falta : null}); desenharRateio(); };
  $("#rt-dividir").onclick = ()=>{ const t = total(), n = st.rateio.length; if (!t){ $("#cp-msg").textContent = "Informe o valor total primeiro."; return; }
    const base = Math.floor(t/n*100)/100; st.rateio.forEach((r,i)=>{ r.valor = i===n-1 ? r2(t - base*(n-1)) : base; }); desenharRateio(); };
  $("#pc-linhas").addEventListener("change", e=>{ const row = e.target.closest("[data-pc]"); if (!row) return; const p = st.parcelas[+row.dataset.pc];
    if (e.target.dataset.k==="venc") p.venc = e.target.value;
    else { const v = parseBRL(e.target.value); p.valor = Number.isNaN(v) ? null : v; e.target.value = brlIn(p.valor); }
    somaParcelas(); });
  $("#pc-linhas").addEventListener("click", e=>{ const b = e.target.closest("[data-rmp]"); if (b){ st.parcelas.splice(+b.dataset.rmp,1); desenharParcelas(); } });
  $("#pc-add").onclick = ()=>{ const ult = st.parcelas[st.parcelas.length-1]; const falta = r2(total() - st.parcelas.reduce((t,p)=>t+(p.valor||0),0));
    st.parcelas.push({venc: ult?.venc ? addMonthsISO(ult.venc,1) : "", valor: falta>0 ? falta : null}); desenharParcelas(); };
  $("#pc-gerar").onclick = ()=>{
    const box = $("#pc-soma"); box.innerHTML = `<span class="row" style="gap:6px">Dividir ${brl(total())} em <input id="pg-n" type="number" min="1" max="60" value="${Math.max(2,st.parcelas.length)}" style="width:70px;padding:6px"> parcelas mensais, a 1ª em <input id="pg-d" type="date" value="${st.parcelas[0]?.venc||hojeISO()}" style="width:auto;padding:6px"> <button type="button" class="btn small primary" id="pg-ok">Gerar</button></span>`;
    $("#pg-ok").onclick = ()=>{ const n = Math.max(1, Math.min(60, +$("#pg-n").value||1)), d0 = $("#pg-d").value, t = total();
      if (!t || !d0){ box.textContent = "Informe o valor total e a data da 1ª parcela."; return; }
      const base = Math.floor(t/n*100)/100; st.parcelas = Array.from({length:n}, (_,i)=>({venc:addMonthsISO(d0,i), valor: i===n-1 ? r2(t-base*(n-1)) : base})); desenharParcelas(); };
  };
  f.valor_total.addEventListener("input", ()=>{ somaRateio(); somaParcelas(); });
  f.valor_total.addEventListener("blur", ()=>{ const v = parseBRL(f.valor_total.value); if (!Number.isNaN(v)) f.valor_total.value = brlIn(v);
    if (st.rateio.length===1 && !st.rateio[0].valor){ st.rateio[0].valor = v; desenharRateio(); }
    if (st.parcelas.length===1 && !st.parcelas[0].valor){ st.parcelas[0].valor = v; desenharParcelas(); } });
  $("#cp-novoforn").onclick = ()=>{ const salvo = coletar(); formFornecedor(null, novoId=>{ formCompromisso(c); restaurar(salvo, novoId); }); };
  // anexos
  const desenharAnexo = async (id, key, multiplo) => {
    const box = $("#"+id), lista = multiplo ? st[key] : (st[key] ? [st[key]] : []);
    const urls = await urlsAssinadas(lista);
    box.innerHTML = `<div class="thumbs">${lista.map((p,i)=>`<figure>${/\.pdf$/i.test(p) ? `<a href="#" data-open="${esc(p)}" class="note">PDF</a>` : urls[p] ? `<img src="${esc(urls[p])}" alt="Anexo ${i+1}">` : "arquivo"}<button type="button" data-rmax="${key}" data-i="${i}" aria-label="Remover anexo">×</button></figure>`).join("")}</div>
      ${multiplo || !lista.length ? `<label class="btn small file-btn" style="align-self:flex-start;margin-top:6px"><span>${multiplo?"Adicionar foto":"Anexar arquivo"}</span><input type="file" data-up="${key}" ${multiplo?'accept="image/*" multiple':'accept="application/pdf,image/*"'}></label>` : ""}`;
  };
  const anexos = ()=>{ desenharAnexo("ax-nf","nf",false); desenharAnexo("ax-boleto","boleto",false); desenharAnexo("ax-antes","antes",true); desenharAnexo("ax-depois","depois",true); };
  f.addEventListener("click", e=>{ const rm = e.target.closest("[data-rmax]"); if (rm){ const k = rm.dataset.rmax; if (Array.isArray(st[k])) st[k].splice(+rm.dataset.i,1); else st[k] = null; anexos(); }
    const op = e.target.closest("[data-open]"); if (op){ e.preventDefault(); abrirArquivo(op.dataset.open); } });
  f.addEventListener("change", async e=>{ const k = e.target.dataset?.up; if (!k || !e.target.files.length) return;
    const msg = $("#cp-msg"); msg.style.color = ""; msg.textContent = "Enviando arquivo…";
    try{ for (const file of e.target.files){ const p = await enviarArquivo(st.pastaTmp, file); if (Array.isArray(st[k])) st[k].push(p); else st[k] = p; } msg.textContent = ""; }
    catch(err){ msg.style.color = "var(--bad)"; msg.textContent = explicarErro(err, "Não foi possível enviar o arquivo."); }
    anexos(); });
  const coletar = ()=>({ forn:f.fornecedor_id.value, nf:f.numero_nf.value, total:f.valor_total.value, forma:f.forma_pagamento.value, desc:f.descricao.value, st:JSON.parse(JSON.stringify(st)) });
  const restaurar = (s, fornId)=>{ const g = $("#f-cp"); if (!g) return; g.fornecedor_id.value = fornId || s.forn; g.numero_nf.value = s.nf; g.valor_total.value = s.total; g.forma_pagamento.value = s.forma; g.descricao.value = s.desc;
    Object.assign(st, s.st); desenharRateio(); desenharParcelas(); anexos(); };
  desenharRateio(); desenharParcelas(); anexos();
  const salvar = async (enviar, confirmarDup=false)=>{
    const msg = $("#cp-msg"), err = t=>{ msg.style.color = "var(--bad)"; msg.innerHTML = t; };
    const t = parseBRL(f.valor_total.value);
    if (!f.fornecedor_id.value) return err("Selecione o fornecedor.");
    if (!t || Number.isNaN(t)) return err("Informe o valor total.");
    if (f.descricao.value.trim().length < 3) return err("Descreva o serviço.");
    if (st.rateio.some(r=>!r.cc || !r.ct || !r.valor)) return err("Complete todas as linhas do rateio com centro de custo, conta e valor escolhidos da lista.");
    if (r2(st.rateio.reduce((s,r)=>s+r.valor,0)) !== t) return err("A soma do rateio precisa ser igual ao valor total.");
    if (st.parcelas.some(p=>!p.venc || !p.valor)) return err("Complete todas as datas de pagamento com data e valor.");
    if (r2(st.parcelas.reduce((s,p)=>s+p.valor,0)) !== t) return err("A soma das datas de pagamento precisa ser igual ao valor total.");
    const payload = { id:c?.id||null, fornecedor_id:f.fornecedor_id.value, descricao:f.descricao.value.trim(), numero_nf:f.numero_nf.value.trim(), valor_total:t,
      forma_pagamento:f.forma_pagamento.value, nf_path:st.nf, boleto_path:st.boleto, fotos_antes:st.antes, fotos_depois:st.depois,
      rateio:st.rateio.map(r=>({centro_custo:r.cc, conta_contabil:r.ct, valor:r.valor})), parcelas:st.parcelas.map(p=>({vencimento:p.venc, valor:p.valor})),
      enviar, confirmar_duplicada:confirmarDup };
    f.querySelectorAll("button").forEach(b=>b.disabled = true); msg.style.color = ""; msg.textContent = "Salvando…";
    const { data:id, error } = await sb.rpc("pg_salvar_compromisso", { p: payload });
    f.querySelectorAll("button").forEach(b=>b.disabled = false);
    if (error){
      if (/NF_DUPLICADA/.test(error.message||"")){ err(`Já existe um compromisso deste fornecedor com a NF ${esc(payload.numero_nf)}. <button type="button" class="linkbtn" id="dup-ok">Salvar mesmo assim</button>`); $("#dup-ok").onclick = ()=>salvar(enviar, true); return; }
      return err(explicarErro(error, "Não foi possível salvar."));
    }
    fecharDlg(); await carregar(); abrirDetalhe(id);
  };
  $("#cp-rascunho").onclick = ()=>salvar(false);
  f.onsubmit = e=>{ e.preventDefault(); salvar(true); };
}

/* ---------- detalhe ---------- */
async function abrirDetalhe(id){
  const c = D.comp.find(x=>x.id===id); if (!c) return;
  const fo = fornDe(c.fornecedor_id), meu = c.lancado_por===D.uid;
  const podeEditar = isAdmin() ? !c.parcelas.some(p=>p.pago) && c.status!=="pago" : isLanc() && meu && !["aprovado","pago"].includes(c.status);
  const podeEnviar = (isAdmin() || (isLanc() && meu)) && ["rascunho","devolvido","reprovado"].includes(c.status);
  const podeRecolher = (isAdmin() || (isLanc() && meu)) && c.status==="aguardando";
  const podeExcluir = isAdmin() ? !c.parcelas.some(p=>p.pago) : isLanc() && meu && ["rascunho","devolvido","reprovado"].includes(c.status);
  const podeDecidir = isAprov() && c.status==="aguardando";
  const podePagar = isAdmin() && ["aprovado","pago"].includes(c.status);
  const paths = [c.nf_path, c.boleto_path, ...c.fotos_antes, ...c.fotos_depois, ...c.parcelas.map(p=>p.comprovante_path), fo.documento_path];
  const urls = await urlsAssinadas(paths);
  const dd = (t,v) => `<div><dt>${t}</dt><dd>${v==null||v===""?"—":v}</dd></div>`;
  const arq = p => p ? (/\.pdf$/i.test(p) ? `<button type="button" class="btn small" data-open="${esc(p)}">Abrir PDF</button>` : urls[p] ? `<a href="${esc(urls[p])}" target="_blank" rel="noopener"><img class="thumb" src="${esc(urls[p])}" alt="Anexo"></a>` : "") : "—";
  const fotos = l => l.length ? `<div class="thumbs">${l.map((p,i)=>urls[p]?`<a href="${esc(urls[p])}" target="_blank" rel="noopener"><figure><img src="${esc(urls[p])}" alt="Foto ${i+1}"></figure></a>`:"").join("")}</div>` : "—";
  abrirDlg(`
  <div class="dlg-h"><div><span class="eyebrow">Compromisso nº ${c.numero} · lançado em ${fmtD(c.data_lancamento)}${isLanc()?"":" por "+esc(c.lancado_por_email)}</span><h2>${esc(fo.nome)} · ${brl(c.valor_total)} ${pill(c.status)}</h2></div>
    <button type="button" class="btn small" data-close>Fechar</button></div>
  <div class="dlg-b">
    ${c.motivo && ["devolvido","reprovado"].includes(c.status) ? `<div class="alert bad" style="margin-bottom:14px"><b>${ST[c.status].t} por ${esc(c.decidido_por||"")}:</b> ${esc(c.motivo)}</div>` : ""}
    <div class="fsec"><h3>Pagamento</h3><dl class="dl">
      ${dd("Descrição",esc(c.descricao))}${dd("Nota fiscal / recibo",esc(c.numero_nf))}${dd("Forma de pagamento",esc(c.forma_pagamento))}
      ${dd("Valor total",`<b>${brl(c.valor_total)}</b>`)}${c.decidido_por?dd(c.status==="aprovado"||c.status==="pago"?"Aprovado por":"Decidido por",`${esc(c.decidido_por)}<div class="note">${new Date(c.decidido_em).toLocaleString("pt-BR")}</div>`):""}</dl></div>
    <div class="fsec"><h3>Fornecedor</h3><dl class="dl">
      ${dd("Nome / Razão social",esc(fo.nome))}${dd("CPF / CNPJ",esc(fo.documento))}${dd("Banco",esc([fo.banco, fo.agencia&&"Ag. "+fo.agencia, fo.conta&&"Conta "+fo.conta, fo.tipo_conta].filter(Boolean).join(" · ")))}${dd("PIX",esc(fo.pix))}${dd("Endereço",esc(fo.endereco))}</dl></div>
    <div class="fsec"><div class="sec-h" style="margin-bottom:8px"><h3 style="margin:0">Rateio</h3>${(isAdmin()||isAprov()) && c.status!=="rascunho" ? `<span class="row" style="gap:8px"><span class="note" id="xl-msg"></span><button type="button" class="btn small" id="bt-xlsx">Baixar planilha de rateio (Excel)</button></span>` : ""}</div><div class="scroll"><table><thead><tr><th>Centro de custo</th><th>Conta contábil</th><th class="num">Valor</th><th class="num">%</th></tr></thead><tbody>
      ${c.rateio.map(r=>`<tr><td>${esc(ccNome(r.centro_custo))}</td><td>${esc(ctNome(r.conta_contabil))}</td><td class="num">${brl(r.valor)}</td><td class="num">${Math.round(r.valor/c.valor_total*1000)/10}%</td></tr>`).join("")}</tbody></table></div></div>
    <div class="fsec"><h3>Datas de pagamento</h3><div class="scroll"><table><thead><tr><th>Parcela</th><th>Vencimento</th><th class="num">Valor</th><th>Pagamento</th>${podePagar?"<th></th>":""}</tr></thead><tbody>
      ${c.parcelas.map(p=>`<tr><td>${p.numero}ª</td><td>${fmtD(p.vencimento)}</td><td class="num">${brl(p.valor)}</td>
        <td>${p.pago?`<span class="pill ok">Pago em ${fmtD(p.pago_em)}</span> ${p.comprovante_path?arq(p.comprovante_path):""}`:'<span class="pill neutral">A pagar</span>'}</td>
        ${podePagar?`<td style="white-space:nowrap">${p.pago?`<button type="button" class="btn small" data-despagar="${p.id}">Desmarcar</button>`:`<span class="row" style="gap:6px;flex-wrap:nowrap"><input type="date" data-pdata="${p.id}" value="${hojeISO()}" style="width:auto;padding:5px 8px;font-size:13px"><label class="btn small file-btn"><span>Comprovante</span><input type="file" data-pcomp="${p.id}" accept="application/pdf,image/*"></label><button type="button" class="btn small primary" data-pagar="${p.id}">Marcar pago</button></span>`}</td>`:""}</tr>`).join("")}</tbody></table></div><span class="note" id="pg-msg"></span></div>
    <div class="fsec"><h3>Anexos</h3><dl class="dl">${dd("Nota fiscal / recibo",arq(c.nf_path))}${dd("Boleto",arq(c.boleto_path))}${dd("Fotos: antes",fotos(c.fotos_antes))}${dd("Fotos: depois",fotos(c.fotos_depois))}</dl></div>
    <div class="fsec"><h3>Histórico</h3><ul class="lst">${c.historico.map(h=>`<li><b>${esc(h.acao)}</b>${h.detalhe?` · ${esc(h.detalhe)}`:""}<div class="note">${new Date(h.em).toLocaleString("pt-BR")} · ${esc(h.por||"")}</div></li>`).join("")}</ul></div>
    ${podeDecidir ? `<div class="fsec" id="decidir" style="border-top:1px solid var(--line);padding-top:14px"><h3>Sua decisão</h3>
      <label class="f">Motivo (obrigatório para reprovar ou devolver)<textarea id="dc-motivo" rows="2" placeholder="Ex.: falta a nota fiscal; valor acima do combinado"></textarea></label>
      <div class="row" style="margin-top:10px"><button type="button" class="btn primary" data-dec="aprovar">Aprovar</button><button type="button" class="btn" data-dec="devolver">Devolver para ajuste</button><button type="button" class="btn" data-dec="reprovar" style="color:var(--bad)">Reprovar</button><span class="note" id="dc-msg"></span></div></div>` : ""}
  </div>
  ${(podeEditar||podeEnviar||podeRecolher||podeExcluir) ? `<div class="dlg-f"><span class="confirm" id="del-area">${podeExcluir?`<button type="button" class="btn" id="bt-del" style="color:var(--bad)">Excluir</button>`:""}</span><span style="flex:1"></span><span class="note" id="dt-msg"></span>
    ${podeRecolher?`<button type="button" class="btn" id="bt-recolher">Recolher para rascunho</button>`:""}
    ${podeEditar?`<button type="button" class="btn ${podeEnviar?"":"primary"}" id="bt-edit">Editar</button>`:""}
    ${podeEnviar?`<button type="button" class="btn primary" id="bt-enviar">${fornDispensa(c.fornecedor_id)?"Enviar ao financeiro":"Enviar para aprovação"}</button>`:""}</div>` : ""}`);
  dlg.querySelectorAll("[data-open]").forEach(b=>b.onclick = e=>{ e.preventDefault(); abrirArquivo(b.dataset.open); });
  $("#bt-edit") && ($("#bt-edit").onclick = ()=>formCompromisso(c));
  $("#bt-xlsx") && ($("#bt-xlsx").onclick = async ()=>{ const m = $("#xl-msg"); m.style.color = ""; m.textContent = "Gerando…";
    try{ const f = await gerarPlanilhaRateio(c); m.textContent = f.length ? `Atenção: ${[...new Set(f)].join(", ")} não está na lista do modelo do financeiro.` : "Planilha gerada."; if (f.length) m.style.color = "var(--warn)"; }
    catch(e){ console.error(e); m.style.color = "var(--bad)"; m.textContent = "Não foi possível gerar a planilha."; } });
  $("#bt-enviar") && ($("#bt-enviar").onclick = async ()=>{ const payload = { id:c.id, fornecedor_id:c.fornecedor_id, descricao:c.descricao, numero_nf:c.numero_nf||"", valor_total:Number(c.valor_total), forma_pagamento:c.forma_pagamento||"",
      nf_path:c.nf_path, boleto_path:c.boleto_path, fotos_antes:c.fotos_antes, fotos_depois:c.fotos_depois, rateio:c.rateio.map(r=>({centro_custo:r.centro_custo, conta_contabil:r.conta_contabil, valor:Number(r.valor)})),
      parcelas:c.parcelas.map(p=>({vencimento:p.vencimento, valor:Number(p.valor)})), enviar:true, confirmar_duplicada:true };
    const { error } = await sb.rpc("pg_salvar_compromisso", { p: payload }); if (error){ $("#dt-msg").textContent = explicarErro(error, "Não foi possível enviar."); return; } await carregar(); abrirDetalhe(c.id); });
  $("#bt-recolher") && ($("#bt-recolher").onclick = async ()=>{ const { error } = await sb.rpc("pg_recolher", { cid:c.id }); if (error){ $("#dt-msg").textContent = explicarErro(error, "Não foi possível recolher."); return; } await carregar(); abrirDetalhe(c.id); });
  $("#bt-del") && ($("#bt-del").onclick = ()=>{ $("#del-area").innerHTML = `<span class="note" style="color:var(--bad)">Excluir o compromisso nº ${c.numero}?</span><button type="button" class="btn small" id="del-sim" style="color:var(--bad)">Sim, excluir</button><button type="button" class="btn small" id="del-nao">Cancelar</button>`;
    $("#del-nao").onclick = ()=>abrirDetalhe(c.id);
    $("#del-sim").onclick = async ()=>{ const { error } = await sb.rpc("pg_excluir", { cid:c.id }); if (error){ $("#dt-msg").textContent = explicarErro(error, "Não foi possível excluir."); return; } fecharDlg(); carregar(); }; });
  dlg.querySelectorAll("[data-dec]").forEach(b=>b.onclick = async ()=>{ const motivo = $("#dc-motivo").value.trim(), d = b.dataset.dec;
    if (d!=="aprovar" && !motivo){ $("#dc-msg").textContent = "Escreva o motivo para " + (d==="reprovar"?"reprovar.":"devolver."); $("#dc-msg").style.color = "var(--bad)"; return; }
    dlg.querySelectorAll("[data-dec]").forEach(x=>x.disabled = true);
    const { error } = await sb.rpc("pg_decidir", { ids:[c.id], decisao:d, motivo: motivo||null });
    if (error){ dlg.querySelectorAll("[data-dec]").forEach(x=>x.disabled = false); $("#dc-msg").textContent = explicarErro(error, "Não foi possível registrar."); return; }
    fecharDlg(); UI.sel.delete(c.id); carregar(); });
  dlg.querySelectorAll("[data-pagar]").forEach(b=>b.onclick = async ()=>{ const pid = +b.dataset.pagar, data = dlg.querySelector(`[data-pdata="${pid}"]`).value, file = dlg.querySelector(`[data-pcomp="${pid}"]`).files[0];
    b.disabled = true; $("#pg-msg").textContent = "Salvando…";
    try{ const comp = file ? await enviarArquivo(`${D.uid}/comprovantes`, file) : null;
      const { error } = await sb.rpc("pg_marcar_pago", { parcela:pid, pago:true, data_pagamento:data||null, comprovante:comp }); if (error) throw error;
      await carregar(); abrirDetalhe(c.id); }catch(e){ b.disabled = false; $("#pg-msg").textContent = explicarErro(e, "Não foi possível marcar como pago."); } });
  dlg.querySelectorAll("[data-despagar]").forEach(b=>b.onclick = async ()=>{ const { error } = await sb.rpc("pg_marcar_pago", { parcela:+b.dataset.despagar, pago:false });
    if (error){ $("#pg-msg").textContent = explicarErro(error, "Não foi possível desmarcar."); return; } await carregar(); abrirDetalhe(c.id); });
}

/* ---------- planilha de importação de rateio (modelo do financeiro) ---------- */
// Usa o arquivo original do financeiro (assets/modelo-importacao-rateio.xlsx): preenche a aba RATEIOS
// com o texto exato das listas do próprio modelo ("código - descrição"), para o sistema deles reconhecer.
function carregarScript(src){ return new Promise((ok,erro)=>{ if ([...document.scripts].some(x=>x.src.endsWith(src))) return ok(); const el = document.createElement("script"); el.src = src; el.onload = ok; el.onerror = erro; document.head.appendChild(el); }); }
async function gerarPlanilhaRateio(c){
  if (!window.ExcelJS) await carregarScript("assets/vendor/exceljs-4.4.0.min.js");
  const buf = await (await fetch("assets/modelo-importacao-rateio.xlsx", {cache:"no-cache"})).arrayBuffer();
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
  // Código repetido no modelo (ex.: 02.01.04 = ASG e PORTAL MATRIZ GERAL): usa a linha cujo nome bate com o cadastro
  const norm = x => String(x||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ").trim().toUpperCase();
  const lista = (nome, cad) => { const m = {}; const ws = wb.getWorksheet(nome); ws && ws.eachRow((row,i)=>{ if (i===1) return; const t = String(row.getCell(1).value??""); const cod = t.split(" - ")[0].trim(); if (!cod) return;
    const desc = norm(t.slice(t.indexOf(" - ")+3)), meu = norm(cad.find(x=>x.codigo===cod)?.descricao);
    if (!m[cod] || (desc===meu && norm(m[cod].slice(m[cod].indexOf(" - ")+3))!==meu)) m[cod] = t; }); return m; };
  const contas = lista("PLANOS DE CONTAS", D.contas), centros = lista("CENTROS DE CUSTO", D.cc), faltando = [];
  const ws = wb.getWorksheet("RATEIOS");
  for (let i = ws.rowCount; i > 1; i--) ws.spliceRows(i, 1);
  c.rateio.forEach((r,i)=>{
    const ct = contas[r.conta_contabil] || (faltando.push(r.conta_contabil), ctNome(r.conta_contabil));
    const cc = centros[r.centro_custo] || (faltando.push(r.centro_custo), ccNome(r.centro_custo));
    const row = ws.getRow(i+2); row.getCell(1).value = ct; row.getCell(2).value = cc; row.getCell(3).value = Number(r.valor);
    row.getCell(3).numFmt = '"R$" #,##0.00'; row.commit();
  });
  const out = await wb.xlsx.writeBuffer();
  const nome = `Rateio - No ${c.numero} - ${fornDe(c.fornecedor_id).nome}${c.numero_nf?" - NF "+c.numero_nf:""}.xlsx`.replace(/[\\/:*?"<>|]+/g,"-");
  baixarBlob(new Blob([out],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}), nome);
  return faltando;
}
/* ---------- importação de lançamento por planilha (muitas linhas de rateio) ---------- */
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const normTxt = x => String(x??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ").trim().toUpperCase();
const docDig = x => String(x||"").replace(/\D/g,"");
const rotForn = f => f.documento ? `${f.nome} | ${f.documento}` : f.nome;
async function gerarModeloImportacao(){
  if (!window.ExcelJS) await carregarScript("assets/vendor/exceljs-4.4.0.min.js");
  const wb = new ExcelJS.Workbook(); wb.creator = "Facilities Facinho";
  const ws = wb.addWorksheet("LANÇAMENTO", { views:[{ state:"frozen", ySplit:3, showGridLines:false }] });
  const li = wb.addWorksheet("LISTAS");
  const ccs = listaCC().map(rotulo), cts = listaCT().map(rotulo), fos = D.forn.filter(f=>f.ativo).map(rotForn).sort((a,b)=>a.localeCompare(b,"pt-BR"));
  li.columns = [{header:"CENTROS DE CUSTO",width:52},{header:"CONTAS CONTÁBEIS",width:52},{header:"FORNECEDORES",width:56},{header:"FORMAS DE PAGAMENTO",width:24}];
  const maxL = Math.max(ccs.length, cts.length, fos.length, FORMAS.length);
  for (let i=0;i<maxL;i++) li.addRow([ccs[i]??null, cts[i]??null, fos[i]??null, FORMAS[i]??null]);
  li.getRow(1).font = { bold:true, color:{argb:"FFFFFFFF"} }; li.getRow(1).fill = { type:"pattern", pattern:"solid", fgColor:{argb:"FF11192C"} };
  const NAVY = "FF11192C", LAR = "FFEA572D", CINZA = "FFF2F3F6", borda = { top:{style:"thin",color:{argb:"FFD9DCE3"}}, bottom:{style:"thin",color:{argb:"FFD9DCE3"}}, left:{style:"thin",color:{argb:"FFD9DCE3"}}, right:{style:"thin",color:{argb:"FFD9DCE3"}} };
  ws.columns = [{width:46},{width:52},{width:16},{width:12},{width:4},{width:44}];
  ws.pageSetup = { orientation:"landscape", fitToPage:true, fitToWidth:1, fitToHeight:0, paperSize:9 };
  ws.mergeCells("A1:D1"); Object.assign(ws.getCell("A1"), { value:"FACILITIES FACINHO · IMPORTAÇÃO DE LANÇAMENTO" });
  ws.getCell("A1").font = { bold:true, size:14, color:{argb:"FFFFFFFF"} }; ws.getCell("A1").fill = { type:"pattern", pattern:"solid", fgColor:{argb:NAVY} }; ws.getRow(1).height = 26; ws.getCell("A1").alignment = { vertical:"middle", indent:1 };
  ws.mergeCells("A2:D2"); ws.getCell("A2").value = "Preencha os campos em branco. Fornecedor, centro de custo, conta e forma de pagamento: escolha da lista (a seta aparece ao clicar na célula). Um lançamento por planilha.";
  ws.getCell("A2").font = { italic:true, size:9, color:{argb:"FF646C7A"} }; ws.getCell("A2").alignment = { wrapText:true }; ws.getRow(2).height = 28;
  const titulo = (r, t)=>{ const c = ws.getCell(`A${r}`); c.value = t; c.font = { bold:true, color:{argb:LAR}, size:11 }; };
  const rotuloCel = (r, t)=>{ const c = ws.getCell(`A${r}`); c.value = t; c.font = { bold:true, color:{argb:NAVY} }; c.fill = { type:"pattern", pattern:"solid", fgColor:{argb:CINZA} }; c.border = borda; };
  const campo = (r, merge=true)=>{ if (merge) ws.mergeCells(`B${r}:D${r}`); const c = ws.getCell(`B${r}`); c.border = borda; return c; };
  titulo(4, "DADOS DO PAGAMENTO");
  rotuloCel(5, "Fornecedor *"); campo(5).dataValidation = { type:"list", allowBlank:false, formulae:[`LISTAS!$C$2:$C$${fos.length+1}`], showErrorMessage:true, errorTitle:"Fornecedor", error:"Escolha um fornecedor da lista. Se não estiver, cadastre no sistema e baixe o modelo de novo." };
  rotuloCel(6, "Descrição do serviço *"); campo(6).alignment = { wrapText:true }; ws.getRow(6).height = 32;
  rotuloCel(7, "Nº da nota fiscal / recibo"); campo(7).numFmt = "@";
  rotuloCel(8, "Forma de pagamento"); campo(8).dataValidation = { type:"list", allowBlank:true, formulae:[`LISTAS!$D$2:$D$${FORMAS.length+1}`] };
  rotuloCel(9, "Valor total (R$)"); const vt = campo(9); vt.numFmt = '#,##0.00';
  ws.getCell("F9").value = "Em branco = soma do rateio"; ws.getCell("F9").font = { italic:true, size:9, color:{argb:"FF646C7A"} };
  titulo(11, "DATAS DE PAGAMENTO");
  ["Vencimento *","Valor (R$) *"].forEach((t,i)=>{ const c = ws.getRow(12).getCell(i+1); c.value = t; c.font = { bold:true, color:{argb:"FFFFFFFF"} }; c.fill = { type:"pattern", pattern:"solid", fgColor:{argb:NAVY} }; c.border = borda; });
  ws.getCell("F12").value = "Uma linha por data. Em branco = valor total numa data só."; ws.getCell("F12").font = { italic:true, size:9, color:{argb:"FF646C7A"} };
  for (let r=13;r<=24;r++){ const a = ws.getCell(`A${r}`), v = ws.getCell(`B${r}`); a.numFmt = "dd/mm/yyyy"; v.numFmt = "#,##0.00"; a.border = v.border = borda;
    a.dataValidation = { type:"date", operator:"greaterThan", allowBlank:true, formulae:[new Date(Date.UTC(2020,0,1))], showErrorMessage:true, error:"Digite uma data, por exemplo 10/01/2027." }; }
  titulo(26, "RATEIO");
  ws.getCell("B26").value = "Soma do rateio:"; ws.getCell("B26").alignment = { horizontal:"right" }; ws.getCell("B26").font = { bold:true, color:{argb:NAVY} };
  ws.getCell("C26").value = { formula:"SUM(C28:C527)" }; ws.getCell("C26").numFmt = "#,##0.00"; ws.getCell("C26").font = { bold:true, color:{argb:LAR} };
  ["Centro de custo *","Conta contábil *","Valor (R$)","% (opcional)"].forEach((t,i)=>{ const c = ws.getRow(27).getCell(i+1); c.value = t; c.font = { bold:true, color:{argb:"FFFFFFFF"} }; c.fill = { type:"pattern", pattern:"solid", fgColor:{argb:NAVY} }; c.border = borda; });
  ws.getCell("F27").value = "Informe o valor OU o % de cada linha (o % usa o valor total)."; ws.getCell("F27").font = { italic:true, size:9, color:{argb:"FF646C7A"} };
  for (let r=28;r<=527;r++){ const row = ws.getRow(r);
    row.getCell(1).dataValidation = { type:"list", allowBlank:true, formulae:[`LISTAS!$A$2:$A$${ccs.length+1}`], showErrorMessage:true, error:"Escolha o centro de custo da lista." };
    row.getCell(2).dataValidation = { type:"list", allowBlank:true, formulae:[`LISTAS!$B$2:$B$${cts.length+1}`], showErrorMessage:true, error:"Escolha a conta contábil da lista." };
    row.getCell(3).numFmt = "#,##0.00"; row.getCell(4).numFmt = '0.00"%"';
    if (r<=60) [1,2,3,4].forEach(i=>row.getCell(i).border = borda); }
  const out = await wb.xlsx.writeBuffer();
  baixarBlob(new Blob([out],{type:XLSX_MIME}), "Modelo de importacao - lancamento Facilities Facinho.xlsx");
}
async function importarPlanilha(file){
  setStatus("Lendo a planilha…","warn");
  try{
    if (!window.ExcelJS) await carregarScript("assets/vendor/exceljs-4.4.0.min.js");
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await file.arrayBuffer());
    const ws = wb.worksheets.find(w=>normTxt(w.name)==="LANCAMENTO") || wb.worksheets[0];
    const cv = v => (v && typeof v==="object" && !(v instanceof Date)) ? (v.result ?? v.text ?? (v.richText ? v.richText.map(t=>t.text).join("") : (v.hyperlink? v.text : null))) : v;
    const txt = v => { v = cv(v); return v==null ? "" : String(v).trim(); };
    const num = v => { v = cv(v); if (v==null || v==="") return null; if (typeof v==="number") return r2(v); const n = parseBRL(String(v).replace(/%/g,"")); return Number.isNaN(n) ? NaN : r2(n); };
    const data = v => { v = cv(v); if (v==null || v==="") return null;
      if (v instanceof Date) return v.toISOString().slice(0,10);
      if (typeof v==="number") return new Date(Date.UTC(1899,11,30) + v*864e5).toISOString().slice(0,10);
      const m = String(v).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/); if (m) return `${m[3].length===2?"20"+m[3]:m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`;
      return /^\d{4}-\d{2}-\d{2}$/.test(String(v).trim()) ? String(v).trim() : "INVALIDA"; };
    const erros = [], avisos = [], campos = {}; let linParc = 0, linRat = 0;
    ws.eachRow((row, r)=>{ const a = normTxt(cv(row.getCell(1).value));
      if (a.startsWith("FORNECEDOR")) campos.forn = txt(row.getCell(2).value);
      else if (a.startsWith("DESCRICAO")) campos.desc = txt(row.getCell(2).value);
      else if (a.startsWith("N") && a.includes("NOTA FISCAL")) campos.nf = txt(row.getCell(2).value);
      else if (a.startsWith("FORMA DE PAGAMENTO")) campos.forma = txt(row.getCell(2).value);
      else if (a.startsWith("VALOR TOTAL")) campos.total = num(row.getCell(2).value);
      else if (a.startsWith("VENCIMENTO") && !linParc) linParc = r;
      else if (a.startsWith("CENTRO DE CUSTO") && !linRat) linRat = r; });
    // fornecedor
    let fornecedor = null;
    if (!campos.forn) erros.push("Fornecedor não preenchido.");
    else { const d = docDig(campos.forn.split("|")[1]); fornecedor = (d && D.forn.find(f=>docDig(f.documento)===d)) || D.forn.find(f=>normTxt(f.nome)===normTxt(campos.forn.split("|")[0]));
      if (!fornecedor) erros.push(`Fornecedor "${campos.forn}" não encontrado no cadastro. Cadastre-o no sistema (ou escolha da lista do modelo) e importe de novo.`); }
    if (!campos.desc || campos.desc.length < 3) erros.push("Descrição do serviço não preenchida.");
    if (Number.isNaN(campos.total)) erros.push("Valor total inválido.");
    let forma = ""; if (campos.forma){ forma = FORMAS.find(x=>normTxt(x)===normTxt(campos.forma)) || ""; if (!forma) avisos.push(`Forma de pagamento "${campos.forma}" não reconhecida: escolha no formulário.`); }
    // rateio
    const rateio = [];
    if (!linRat) erros.push('Não encontrei a tabela de rateio (cabeçalho "Centro de custo"). Use o modelo baixado do sistema.');
    else { let vazias = 0;
      for (let r = linRat+1; r <= ws.rowCount && vazias < 20; r++){ const row = ws.getRow(r);
        const ccT = txt(row.getCell(1).value), ctT = txt(row.getCell(2).value), v = num(row.getCell(3).value), pc = num(row.getCell(4).value);
        if (!ccT && !ctT && v==null && pc==null){ vazias++; continue; } vazias = 0;
        const cc = codigoDe(ccT, listaCC()), ct = codigoDe(ctT, listaCT());
        if (!cc) erros.push(`Linha ${r}: centro de custo "${ccT||"(vazio)"}" não encontrado ou não liberado para lançamento.`);
        if (!ct) erros.push(`Linha ${r}: conta contábil "${ctT||"(vazia)"}" não encontrada ou não liberada para lançamento.`);
        if (Number.isNaN(v) || Number.isNaN(pc)) erros.push(`Linha ${r}: valor ou % inválido.`);
        else if (v==null && pc==null) erros.push(`Linha ${r}: informe o valor ou o %.`);
        rateio.push({ cc, ct, valor: (v!=null && !Number.isNaN(v)) ? v : null, pc: (v==null && pc!=null && !Number.isNaN(pc)) ? pc : null, linha:r }); } }
    if (linRat && !rateio.length) erros.push("O rateio está vazio.");
    // % → valor (exige valor total); diferença de arredondamento vai na maior linha em %
    const comPc = rateio.filter(x=>x.pc!=null);
    if (comPc.length){
      if (!campos.total) erros.push("Há linhas de rateio em %: preencha o Valor total.");
      else { comPc.forEach(x=>x.valor = r2(campos.total*x.pc/100));
        const dif = r2(campos.total - rateio.reduce((t,x)=>t+(x.valor||0),0));
        if (dif && Math.abs(dif) <= 0.05*comPc.length){ const m = comPc.reduce((a,b)=>b.valor>a.valor?b:a); m.valor = r2(m.valor+dif); avisos.push(`Ajuste de arredondamento de ${brl(dif)} na linha ${m.linha}.`); } } }
    const soma = r2(rateio.reduce((t,x)=>t+(x.valor||0),0)), total = campos.total || soma;
    if (!campos.total) avisos.push(`Valor total não informado: usei a soma do rateio (${brl(soma)}).`);
    else if (soma !== total && !erros.length) erros.push(`A soma do rateio (${brl(soma)}) é diferente do valor total (${brl(total)}). Diferença: ${brl(r2(total-soma))}.`);
    // datas
    const parcelas = [];
    if (linParc){ for (let r = linParc+1; r <= ws.rowCount; r++){ const row = ws.getRow(r); const a = normTxt(cv(row.getCell(1).value));
        if (a==="RATEIO" || r===linRat) break; const d = data(row.getCell(1).value), v = num(row.getCell(2).value);
        if (d==null && v==null) continue;
        if (d==="INVALIDA" || d==null) erros.push(`Linha ${r}: data de pagamento inválida.`);
        if (Number.isNaN(v)) erros.push(`Linha ${r}: valor da data de pagamento inválido.`);
        parcelas.push({ venc: d && d!=="INVALIDA" ? d : "", valor: v==null && parcelas.length===0 ? null : v }); } }
    if (parcelas.length===1 && parcelas[0].valor==null) parcelas[0].valor = total;
    if (!parcelas.length){ parcelas.push({ venc:"", valor: total }); avisos.push("Nenhuma data de pagamento na planilha: informe a data no formulário."); }
    else if (r2(parcelas.reduce((t,p)=>t+(p.valor||0),0)) !== total) avisos.push("A soma das datas de pagamento não bate com o valor total: ajuste no formulário.");
    if (erros.length){ setStatus("");
      abrirDlg(`<div class="dlg-h"><h2>A planilha tem pendências</h2><button class="btn small" data-close>Fechar</button></div>
        <div class="dlg-b"><p>Nada foi lançado. Corrija na planilha <b>${esc(file.name)}</b> e importe de novo:</p>
        <ul style="margin:8px 0 0 18px;line-height:1.6">${erros.slice(0,40).map(e=>`<li>${esc(e)}</li>`).join("")}${erros.length>40?`<li>… e mais ${erros.length-40} pendência(s).</li>`:""}</ul></div>
        <div class="dlg-f"><button class="btn primary" data-close>Entendi</button></div>`); return; }
    setStatus("");
    formCompromisso(null, { arquivo:file.name, avisos, fornecedor_id:fornecedor.id, descricao:campos.desc, numero_nf:campos.nf||"", valor_total:total, forma_pagamento:forma,
      rateio: rateio.map(x=>({ centro_custo:x.cc, conta_contabil:x.ct, valor:x.valor })), parcelas: parcelas.map(p=>({ vencimento:p.venc, valor:p.valor })) });
  }catch(e){ console.error(e); setStatus("Não foi possível ler a planilha. Confira se é o modelo .xlsx baixado do sistema.","bad"); }
}


/* =====================================================================
   ESTEIRA DE APROVAÇÃO
   ===================================================================== */
function renderEsteira(){
  const fb = barraFiltros(renderEsteira), totAg = D.comp.filter(c=>c.status==="aguardando").length;
  const el = $("#conteudo"), hoje = hojeISO(), L = filtrar(D.comp).filter(c=>c.status==="aguardando").sort((a,b)=>(proxParcela(a)?.vencimento||"9").localeCompare(proxParcela(b)?.vencimento||"9"));
  [...UI.sel].forEach(id=>{ if (!L.some(c=>c.id===id)) UI.sel.delete(id); });
  const sel = L.filter(c=>UI.sel.has(c.id)), aprov = isAprov(), totSel = sel.reduce((t,c)=>t+Number(c.valor_total),0);
  const urg = L.filter(c=>{ const p = proxParcela(c); return p && p.vencimento<=addDaysISO(hoje,7); }).length;
  const contaCel = c => { const cts = [...new Set(c.rateio.map(r=>r.conta_contabil))];
    if (!cts.length) return '<span class="muted">—</span>';
    if (cts.length>1) return `Várias (${cts.length})<div class="sub">clique para ver</div>`;
    const x = D.contas.find(i=>i.codigo===cts[0]); return `<span class="mono">${esc(cts[0])}</span>${x?`<div class="sub">${esc(x.descricao)}</div>`:""}`; };
  const vencCel = c => { const p = proxParcela(c); if (!p) return '<span class="muted">—</span>';
    const atr = p.vencimento < hoje; return `<span class="${atr?"venc-atraso":""}">${fmtD(p.vencimento)}</span>${atr?'<div class="sub" style="color:var(--bad)">vencido</div>':""}${c.parcelas.length>1?`<div class="sub">${c.parcelas.length} parcelas</div>`:""}`; };
  el.innerHTML = `
  <div class="kpis">
    <div class="kpi k-laranja"><span class="eyebrow">Aguardando aprovação</span><div class="v">${L.length}</div><span class="s">${brl(L.reduce((t,c)=>t+Number(c.valor_total),0))}</span></div>
    <div class="kpi k-vermelho"><span class="eyebrow">Vencidos ou em até 7 dias</span><div class="v" style="color:${urg?"var(--bad)":"var(--ink)"}">${urg}</div><span class="s">priorize estes</span></div>
    <div class="kpi"><span class="eyebrow">Aprovados hoje</span><div class="v">${D.comp.filter(c=>c.decidido_em && c.decidido_em.slice(0,10)===hoje && ["aprovado","pago"].includes(c.status)).length}</div><span class="s">${aprov?"por você":"pela gestora"}</span></div>
  </div>
  <div class="panel">${fb.html}
    ${totAg && L.length<totAg ? `<p class="note" style="margin:0 0 8px">Mostrando ${L.length} de ${totAg} pagamento(s) aguardando, pelo filtro.</p>` : ""}
    ${!L.length ? `<div class="empty">${totAg ? "Nenhum pagamento aguardando para este filtro." : "Nenhum pagamento aguardando aprovação."}</div>` : `
    <div class="es-bar">
      ${aprov ? `<span class="note" id="es-info">${sel.length ? `<b>${sel.length}</b> selecionado(s) · <b>${brl(totSel)}</b>` : "Marque os pagamentos que deseja aprovar."}</span>
        <button class="btn primary" id="es-aprovar" style="margin-left:auto" ${sel.length?"":"disabled"}>Aprovar selecionados</button>`
      : `<span class="note">Somente a gestora aprova. Aqui você acompanha o que está na fila dela.</span>`}
    </div>
    <div class="scroll"><table class="es-tab">
      <colgroup>${aprov?'<col style="width:44px">':""}<col style="width:44px"><col style="width:96px"><col style="width:150px"><col><col style="width:150px"><col style="width:110px"><col style="width:100px"><col style="width:108px"><col style="width:104px"></colgroup>
      <thead><tr>${aprov?`<th><input type="checkbox" id="es-todos" aria-label="Selecionar todos" ${sel.length===L.length?"checked":""}></th>`:""}<th>Nº</th><th>Lançamento</th><th>Centro de custo</th><th>Descrição</th><th>Conta contábil</th><th class="num">Valor</th><th>Vencimento</th><th>Status</th><th>Lançado por</th></tr></thead>
      <tbody>${L.map(c=>`<tr data-id="${c.id}" class="${UI.sel.has(c.id)?"sel":""}">
        ${aprov?`<td><input type="checkbox" data-sel="${c.id}" ${UI.sel.has(c.id)?"checked":""} aria-label="Selecionar compromisso ${c.numero}"></td>`:""}
        <td class="mono">${c.numero}</td><td>${fmtD(c.data_lancamento)}</td><td>${ccCel(c)}</td>
        <td><b>${esc(c.descricao)}</b><div class="sub">${esc(fornDe(c.fornecedor_id).nome)}${c.numero_nf?` · NF ${esc(c.numero_nf)}`:""}</div></td>
        <td>${contaCel(c)}</td><td class="num"><b>${brl(c.valor_total)}</b></td><td>${vencCel(c)}</td>
        <td><span class="pill warn">Aguardando</span></td><td class="note">${esc(c.lancado_por_email.split("@")[0])}</td></tr>`).join("")}</tbody>
    </table></div>
    <p class="note" style="margin:10px 0 0">Clique na linha para ver rateio, parcelas e anexos. Depois de aprovado, o pagamento sai desta lista e fica disponível em ${aprov?"Consultar compromissos":"Compromissos"}.</p>`}
    <span class="note" id="es-msg"></span>
  </div>`;
  fb.bind();
  el.querySelectorAll("tr[data-id]").forEach(row=>row.onclick = e=>{ if (e.target.closest("[data-sel]")) return; abrirDetalhe(row.dataset.id); });
  el.querySelectorAll("[data-sel]").forEach(cb=>{ cb.onclick = e=>e.stopPropagation(); cb.onchange = ()=>{ cb.checked ? UI.sel.add(cb.dataset.sel) : UI.sel.delete(cb.dataset.sel); renderEsteira(); }; });
  $("#es-todos") && ($("#es-todos").onchange = e=>{ L.forEach(c=> e.target.checked ? UI.sel.add(c.id) : UI.sel.delete(c.id)); renderEsteira(); });
  $("#es-aprovar") && ($("#es-aprovar").onclick = ()=>{
    const b = $("#es-aprovar"), ids = [...UI.sel];
    b.outerHTML = `<span class="confirm" style="margin-left:auto;display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="note">Aprovar ${ids.length} pagamento(s), total ${brl(totSel)}?</span><button class="btn primary small" id="es-sim">Confirmar aprovação</button><button class="btn small" id="es-nao">Cancelar</button></span>`;
    $("#es-nao").onclick = renderEsteira;
    $("#es-sim").onclick = async ()=>{ $("#es-sim").disabled = true; const { data:n, error } = await sb.rpc("pg_decidir", { ids, decisao:"aprovar", motivo:null });
      if (error){ $("#es-msg").textContent = explicarErro(error, "Não foi possível aprovar."); $("#es-sim").disabled = false; return; }
      UI.sel.clear(); await carregar(); setStatus(`${n} pagamento(s) aprovado(s). O financeiro recebe o e-mail de cada um.`,"ok"); };
  });
}
function renderConsulta(){
  const el = $("#conteudo"), fb = barraFiltros(renderConsulta);
  el.innerHTML = `<div class="panel">${fb.html}<div class="toolbar">
    <input type="search" id="cp-busca" placeholder="Buscar fornecedor, descrição, NF ou nº" value="${esc(UI.busca)}" aria-label="Buscar">
    <select id="cp-st" aria-label="Status"><option value="">Todos os status</option>${Object.entries(ST).filter(([k])=>k!=="rascunho").map(([k,v])=>`<option value="${k}" ${UI.fSt===k?"selected":""}>${v.t}</option>`).join("")}</select>
    <span class="note" id="cp-count"></span></div>
    <div class="scroll"><table><thead><tr><th>Nº</th><th>Lançamento</th><th>Centro de custo</th><th>Descrição</th><th class="num">Valor</th><th>Próx. pagamento</th><th>Status</th></tr></thead><tbody id="cp-tbody"></tbody></table></div></div>`;
  $("#cp-busca").oninput = e=>{ UI.busca = e.target.value; tabelaComp(); };
  $("#cp-st").onchange = e=>{ UI.fSt = e.target.value; tabelaComp(); };
  fb.bind(); tabelaComp();
}

/* =====================================================================
   CADASTRO (administrador) e FORNECEDORES (lançador)
   ===================================================================== */
function renderCadastro(){
  const el = $("#conteudo");
  el.innerHTML = `<nav class="subtabs">${[["centros","Centros de custo"],["contas","Contas contábeis"],["fornecedores","Fornecedores"]].map(([k,l])=>`<button data-cad="${k}" aria-selected="${UI.cad===k}">${l}</button>`).join("")}</nav><div id="cad-body"></div>`;
  el.querySelectorAll("[data-cad]").forEach(b=>b.onclick = ()=>{ UI.cad = b.dataset.cad; UI.buscaCad = ""; renderCadastro(); });
  if (UI.cad==="fornecedores") renderFornecedores($("#cad-body")); else cadPlano(UI.cad==="centros" ? "centros_custo" : "contas_contabeis");
}
function cadPlano(tabela){
  const body = $("#cad-body"), dados = tabela==="centros_custo" ? D.cc : D.contas, nomeItem = tabela==="centros_custo" ? "centro de custo" : "conta contábil";
  body.innerHTML = `<div class="panel">
    <p class="note" style="margin-top:0">${tabela==="contas_contabeis"?"Somente contas de despesas operacionais (05) e investimentos (08). ":""}Itens marcados como <b>Lançável</b> aparecem no lançamento; os demais são grupos. Desative o que não for mais usado. As alterações são salvas automaticamente.</p>
    <div class="toolbar"><input type="search" id="pl-busca" placeholder="Buscar código ou descrição" value="${esc(UI.buscaCad)}" aria-label="Buscar"><span class="note" id="pl-count"></span></div>
    <div class="scroll" style="max-height:560px;overflow-y:auto"><table><thead><tr><th>Código</th><th>Descrição</th><th>Observação</th><th>Lançável</th><th>Ativo</th><th></th></tr></thead><tbody id="pl-tbody"></tbody></table></div>
    <form id="f-pl" class="row" style="margin-top:14px" novalidate><input name="codigo" placeholder="Código (ex.: 02.01.09)" style="width:180px"><input name="descricao" placeholder="Descrição" style="flex:1;min-width:200px">
      <label class="row" style="gap:6px;font-size:13.5px"><input type="checkbox" name="analitico" checked style="width:auto"> Lançável</label><button class="btn primary" type="submit">Adicionar ${nomeItem}</button><span class="note" id="pl-msg"></span></form></div>`;
  const tab = ()=>{ const q = UI.buscaCad.trim().toLowerCase(), L = dados.filter(x=>!q || `${x.codigo} ${x.descricao} ${x.observacao||""}`.toLowerCase().includes(q));
    $("#pl-count").textContent = `${L.length} de ${dados.length}`;
    $("#pl-tbody").innerHTML = L.map(x=>`<tr data-cod="${esc(x.codigo)}" style="${x.analitico?"":"background:var(--sunk)"}"><td class="mono" style="padding-left:${10+(x.codigo.split(".").length-1)*10}px">${esc(x.codigo)}</td>
      <td><input class="ctl" data-f="descricao" value="${esc(x.descricao)}" style="min-width:220px;padding:6px 8px;font-size:13px;${x.analitico?"":"font-weight:600"}"></td>
      <td><input class="ctl" data-f="observacao" value="${esc(x.observacao||"")}" style="min-width:200px;padding:6px 8px;font-size:13px"></td>
      <td><input type="checkbox" data-f="analitico" ${x.analitico?"checked":""} aria-label="Lançável"></td><td><input type="checkbox" data-f="ativo" ${x.ativo?"checked":""} aria-label="Ativo"></td><td><span class="saved"></span></td></tr>`).join("") || `<tr><td colspan="6" class="muted">Nada encontrado.</td></tr>`;
  };
  $("#pl-busca").oninput = e=>{ UI.buscaCad = e.target.value; tab(); };
  $("#pl-tbody").addEventListener("change", async e=>{ const tr = e.target.closest("tr[data-cod]"); if (!tr) return; const msg = tr.querySelector(".saved"), cod = tr.dataset.cod;
    const row = { descricao:tr.querySelector('[data-f=descricao]').value.trim(), observacao:tr.querySelector('[data-f=observacao]').value.trim()||null, analitico:tr.querySelector('[data-f=analitico]').checked, ativo:tr.querySelector('[data-f=ativo]').checked };
    if (row.descricao.length<2){ msg.className = "saved err"; msg.textContent = "Descrição vazia"; return; }
    msg.className = "saved"; msg.textContent = "Salvando…";
    const { error } = await sb.from(tabela).update(row).eq("codigo", cod);
    if (error){ msg.className = "saved err"; msg.textContent = "Não salvo"; return; }
    Object.assign(dados.find(x=>x.codigo===cod), row); msg.textContent = "Salvo"; });
  $("#f-pl").onsubmit = async e=>{ e.preventDefault(); const f = e.target, codigo = f.codigo.value.trim(), descricao = f.descricao.value.trim(), msg = $("#pl-msg");
    if (!/^[\d.]+$/.test(codigo)){ msg.textContent = "O código deve ter só números e pontos."; return; }
    if (descricao.length<2){ msg.textContent = "Informe a descrição."; return; }
    const { error } = await sb.from(tabela).insert({ codigo, descricao, analitico:f.analitico.checked });
    if (error){ msg.textContent = error.code==="23505" ? "Este código já existe." : explicarErro(error, "Não foi possível adicionar."); return; }
    await carregar(); };
  tab();
}
function renderFornecedores(alvo){
  const q0 = UI.buscaCad;
  alvo.innerHTML = `<div class="panel"><div class="toolbar">
    <input type="search" id="fo-busca" placeholder="Buscar nome ou CPF/CNPJ" value="${esc(q0)}" aria-label="Buscar fornecedor">
    <span class="note" id="fo-count"></span><span class="row" style="gap:8px;margin-left:auto">${isAdmin()?`<button class="btn" id="fo-planilha" type="button">Baixar planilha de fornecedores</button><label class="btn" style="cursor:pointer">Importar planilha<input type="file" id="fo-imp" accept=".xlsx" hidden></label>`:""}<button class="btn primary" id="fo-novo">Novo fornecedor</button></span></div>
    <div class="scroll"><table><thead><tr><th>Nome / Razão social</th><th>CPF / CNPJ</th><th>Banco</th><th>PIX</th><th>Documento</th><th class="num">Compromissos</th></tr></thead><tbody id="fo-tbody"></tbody></table></div></div>`;
  const tab = ()=>{ const q = UI.buscaCad.trim().toLowerCase(), L = D.forn.filter(x=>!q || `${x.nome} ${x.documento||""} ${docDigitos(x.documento)}`.toLowerCase().includes(q));
    $("#fo-count").textContent = `${L.length} fornecedor(es)`;
    $("#fo-tbody").innerHTML = L.map(x=>`<tr class="click" data-id="${x.id}"><td><b>${esc(x.nome)}</b>${x.ativo?"":' <span class="pill neutral">inativo</span>'}${x.dispensa_aprovacao?' <span class="pill ok" title="Não passa pela aprovação: vai direto ao financeiro">contrato aprovado</span>':""}</td><td class="mono">${esc(x.documento||"—")}</td>
      <td>${esc([x.banco, x.agencia&&"Ag. "+x.agencia, x.conta&&"C/C "+x.conta].filter(Boolean).join(" · ")||"—")}</td><td>${esc(x.pix||"—")}</td><td>${x.documento_path?'<span class="pill ok">anexado</span>':'<span class="muted">—</span>'}</td>
      <td class="num">${D.comp.filter(c=>c.fornecedor_id===x.id).length}</td></tr>`).join("") || `<tr><td colspan="6"><div class="empty" style="margin:8px 0">Nenhum fornecedor cadastrado.</div></td></tr>`;
    $("#fo-tbody").querySelectorAll("tr[data-id]").forEach(tr=>tr.onclick = ()=>formFornecedor(D.forn.find(f=>f.id===tr.dataset.id))); };
  $("#fo-busca").oninput = e=>{ UI.buscaCad = e.target.value; tab(); };
  if ($("#fo-planilha")) $("#fo-planilha").onclick = ()=>planilhaFornecedores().catch(e=>alertaDlg("Não foi possível gerar a planilha: "+(e.message||e)));
  if ($("#fo-imp")) $("#fo-imp").onchange = e=>{ const f = e.target.files[0]; e.target.value = ""; if (f) importarFornecedores(f); };
  $("#fo-novo").onclick = ()=>formFornecedor(null);
  tab();
}
async function formFornecedor(fo, aoSalvar){
  const novo = !fo, ro = !novo && !isAdmin();
  const dis = ro ? "disabled" : "";
  const docUrl = fo?.documento_path ? (await urlsAssinadas([fo.documento_path]))[fo.documento_path] : null;
  abrirDlg(`<form id="f-fo" novalidate>
  <div class="dlg-h"><h2>${novo?"Novo fornecedor":esc(fo.nome)}</h2><button type="button" class="btn small" data-close>Fechar</button></div>
  <div class="dlg-b">${ro?`<p class="note" style="margin-top:0">Somente o administrador edita fornecedores. Se algum dado estiver errado, avise o Luiz.</p>`:""}
    <div class="fsec"><h3>Identificação</h3><div class="fgrid">
      <label class="w2">Nome / Razão social *<input name="nome" value="${esc(fo?.nome||"")}" maxlength="200" ${dis}></label>
      <label>Tipo<select name="tipo" ${dis}><option value="PJ" ${fo?.tipo!=="PF"?"selected":""}>Pessoa jurídica</option><option value="PF" ${fo?.tipo==="PF"?"selected":""}>Pessoa física</option></select></label>
      <label>CPF / CNPJ<input name="documento" value="${esc(fo?.documento||"")}" inputmode="numeric" maxlength="18" ${dis}></label>
      <label class="wall">Endereço completo<input name="endereco" value="${esc(fo?.endereco||"")}" ${dis}></label>
    </div></div>
    <div class="fsec"><h3>Dados bancários</h3><div class="fgrid">
      <label>Banco<input name="banco" value="${esc(fo?.banco||"")}" placeholder="Ex.: 341 - Itaú" ${dis}></label>
      <label>Agência<input name="agencia" value="${esc(fo?.agencia||"")}" ${dis}></label>
      <label>Conta<input name="conta" value="${esc(fo?.conta||"")}" ${dis}></label>
      <label>Tipo de conta<select name="tipo_conta" ${dis}>${["","Corrente","Poupança","Pagamento"].map(t=>`<option ${fo?.tipo_conta===t?"selected":""}>${t}</option>`).join("")}</select></label>
      <label class="w2">Chave PIX<input name="pix" value="${esc(fo?.pix||"")}" ${dis}></label>
    </div></div>
    <div class="fsec"><h3>Cartão CNPJ / RG</h3>
      ${fo?.documento_path ? (/\.pdf$/i.test(fo.documento_path) ? `<button type="button" class="btn small" data-open="${esc(fo.documento_path)}">Abrir documento (PDF)</button>` : docUrl ? `<a href="${esc(docUrl)}" target="_blank" rel="noopener"><img class="thumb" style="width:120px;height:90px" src="${esc(docUrl)}" alt="Documento"></a>` : "") : `<p class="note">Nenhum documento anexado.</p>`}
      ${ro?"":`<label class="btn small file-btn" style="display:inline-block;margin-top:8px"><span id="fo-doc-lbl">${fo?.documento_path?"Substituir documento":"Anexar documento"}</span><input type="file" name="doc" accept="application/pdf,image/*"></label>`}
    </div>
    ${isAdmin() ? `<div class="fsec"><label class="row" style="gap:8px;font-size:14px;align-items:flex-start;flex-wrap:nowrap"><input type="checkbox" name="dispensa" ${fo?.dispensa_aprovacao?"checked":""} style="width:auto;margin-top:3px;flex:none"> <span style="flex:1"><b>Contrato aprovado: dispensa aprovação</b><br><span class="note">Os compromissos deste fornecedor não passam pela aprovação: ao enviar, vão direto ao financeiro (com a planilha de rateio, NF e boleto).</span></span></label></div>` : (fo?.dispensa_aprovacao ? `<div class="fsec"><span class="pill ok">Contrato aprovado: vai direto ao financeiro</span></div>` : "")}
    ${isAdmin() && !novo ? `<div class="fsec"><label class="row" style="gap:6px;font-size:14px"><input type="checkbox" name="ativo" ${fo.ativo?"checked":""} style="width:auto"> Fornecedor ativo (desmarque para esconder dos novos lançamentos)</label></div>` : ""}
  </div>
  <div class="dlg-f"><span class="note" id="fo-msg" role="status"></span><button type="button" class="btn" data-close>${ro?"Fechar":"Cancelar"}</button>${ro?"":`<button class="btn primary" type="submit">Salvar fornecedor</button>`}</div></form>`);
  const f = $("#f-fo"); if (!ro) mascaraDoc(f.documento);
  dlg.querySelectorAll("[data-open]").forEach(b=>b.onclick = ()=>abrirArquivo(b.dataset.open));
  if (f.doc) f.doc.onchange = ()=>{ $("#fo-doc-lbl").textContent = f.doc.files[0] ? "Selecionado: " + f.doc.files[0].name : "Anexar documento"; };
  f.onsubmit = async e=>{
    e.preventDefault(); const msg = $("#fo-msg"), err = t=>{ msg.textContent = t; msg.style.color = "var(--bad)"; };
    const v = n => (f.elements[n]?.value||"").trim() || null;
    const row = { nome:v("nome"), tipo:v("tipo"), documento:v("documento"), endereco:v("endereco"), banco:v("banco"), agencia:v("agencia"), conta:v("conta"), tipo_conta:v("tipo_conta"), pix:v("pix") };
    if (!row.nome || row.nome.length<2) return err("Informe o nome ou razão social.");
    if (row.documento){ const d = docDigitos(row.documento); if (!(d.length===11 ? validaCPF(d) : d.length===14 ? validaCNPJ(d) : false)) return err("CPF ou CNPJ inválido. Confira os números."); }
    if (row.documento && D.forn.some(x=>x.id!==fo?.id && docDigitos(x.documento)===docDigitos(row.documento))) return err("Já existe um fornecedor com este CPF/CNPJ.");
    if (isAdmin() && !novo) row.ativo = f.ativo.checked;
    if (isAdmin()) row.dispensa_aprovacao = f.dispensa.checked;
    const id = fo?.id || uuid(); msg.style.color = ""; msg.textContent = "Salvando…";
    try{
      if (f.doc?.files[0]) row.documento_path = await enviarArquivo(`fornecedores/${id}`, f.doc.files[0]);
      const { error } = novo ? await sb.from("fornecedores").insert({ id, criado_por:D.email, ...row }) : await sb.from("fornecedores").update(row).eq("id", id);
      if (error) throw error;
      fecharDlg(); await carregar(); if (aoSalvar) aoSalvar(id);
    }catch(e2){ err(explicarErro(e2, "Não foi possível salvar o fornecedor.")); }
  };
}

/* =====================================================================
   ORÇAMENTO (administrador)
   ===================================================================== */
/* Contas que o módulo Orçamento mostra (definidas pelo Luiz em 29/12/2026) */
const ORC_CONTAS = new Set(["05.01.00.001","05.01.00.014","05.01.00.019","05.01.00.020","05.01.00.021","05.01.00.022","05.08.01.013","05.01.00.028","05.08.01.011","05.08.01.007","05.08.01.008","05.05.00.001","05.08.01.009","05.06.01.005","05.01.00.004","05.01.00.018","08.00.00.007","05.04.00.004","05.08.01.001","08.00.00.004"]);
const ehOrc = conta => ORC_CONTAS.has(conta);
function renderOrcamento(){
  const el = $("#conteudo"), contas = D.contas.filter(c=>c.analitico && c.ativo && ehOrc(c.codigo)), ano = UI.ano, cc = UI.orcCC || null;
  const val = (conta, mes) => cc ? D.orc.find(o=>o.ano===ano && o.mes===mes && o.conta_contabil===conta && o.centro_custo===cc)
    : { valor: D.orc.filter(o=>o.ano===ano && o.mes===mes && o.conta_contabil===conta).reduce((t,o)=>t+Number(o.valor),0) };
  const grupos = [...new Set(contas.map(c=>c.codigo.split(".").slice(0,2).join(".")))];
  const totMes = m => contas.reduce((t,c)=>t+Number(val(c.codigo,m)?.valor||0),0);
  el.innerHTML = `<div class="panel">
    <div class="toolbar"><label class="row" style="gap:6px">Ano <select id="or-ano">${[ano-1,ano,ano+1].map(a=>`<option ${a===ano?"selected":""}>${a}</option>`).join("")}</select></label>
      <label class="row" style="gap:6px">Centro de custo <select id="or-cc" style="max-width:360px"><option value="">Geral (soma de todos os centros)</option>${D.cc.filter(c=>c.analitico).map(c=>`<option value="${esc(c.codigo)}" ${UI.orcCC===c.codigo?"selected":""}>${esc(rotulo(c))}</option>`).join("")}</select></label>
      <span class="note">Total do ano: <b id="or-total">${brl(Array.from({length:12},(_,i)=>totMes(i+1)).reduce((a,b)=>a+b,0))}</b></span></div>
    <p class="note" style="margin-top:0">${!cc ? `<b>Visão geral:</b> soma de todos os centros de custo, só para consulta. Para lançar ou alterar valores, escolha um centro de custo acima.` : `Digite o valor orçado de cada conta por mês. Salva sozinho ao sair do campo. Dica: copie uma linha de 12 meses do Excel e cole no campo de janeiro. Use <b>→</b> para repetir o valor de janeiro nos outros meses. Para não somar em dobro, os valores ficam sempre por centro de custo.`}</p>
    <div class="scroll" style="max-height:620px;overflow:auto"><table style="font-size:12.5px"><thead><tr><th style="position:sticky;left:0;background:var(--surface);z-index:1">Conta contábil</th>${MESES_C.map(m=>`<th class="num">${m}</th>`).join("")}<th class="num">Total</th></tr></thead><tbody>
      ${grupos.map(g=>{ const gr = D.contas.find(c=>c.codigo===g); const filhas = contas.filter(c=>c.codigo.startsWith(g+"."));
        return `<tr><td colspan="14" style="background:var(--sunk);font-weight:700">${esc(gr?rotulo(gr):g)}</td></tr>` + filhas.map(c=>`<tr data-conta="${esc(c.codigo)}"><td style="position:sticky;left:0;background:var(--surface);min-width:240px">${esc(rotulo(c))} ${cc?`<button type="button" class="linkbtn" data-rep="${esc(c.codigo)}" title="Repetir janeiro nos outros meses" style="text-decoration:none">→</button>`:""}</td>
          ${Array.from({length:12},(_,i)=>!cc ? `<td class="num" style="white-space:nowrap">${Number(val(c.codigo,i+1).valor) ? brl(val(c.codigo,i+1).valor) : "—"}</td>` : `<td style="padding:4px"><input class="ctl money" data-mes="${i+1}" value="${brlIn(val(c.codigo,i+1)?.valor)}" inputmode="decimal" style="min-width:86px;width:86px;padding:5px 6px;font-size:12.5px" aria-label="${esc(c.descricao)} ${MESES_C[i]}"></td>`).join("")}
          <td class="num" data-tot><b>${brl(Array.from({length:12},(_,i)=>Number(val(c.codigo,i+1)?.valor||0)).reduce((a,b)=>a+b,0))}</b></td></tr>`).join(""); }).join("")}
    </tbody></table></div><span class="note" id="or-msg"></span></div>`;
  $("#or-ano").onchange = e=>{ UI.ano = +e.target.value; renderOrcamento(); };
  $("#or-cc").onchange = e=>{ UI.orcCC = e.target.value; renderOrcamento(); };
  const salvar = async (conta, mes, valor, inp)=>{
    const ex = val(conta, mes), msg = $("#or-msg");
    try{
      if (ex){ const { error } = await sb.from("orcamentos").update({ valor: valor||0 }).eq("id", ex.id); if (error) throw error; ex.valor = valor||0; }
      else if (valor){ const { data, error } = await sb.from("orcamentos").insert({ ano, mes, conta_contabil:conta, centro_custo:cc, valor }).select().single(); if (error) throw error; D.orc.push(data); }
      if (inp){ inp.style.borderColor = "var(--ok)"; setTimeout(()=>inp.style.borderColor = "", 900); }
      const tr = el.querySelector(`tr[data-conta="${CSS.escape(conta)}"]`); tr.querySelector("[data-tot]").innerHTML = `<b>${brl(Array.from({length:12},(_,i)=>Number(val(conta,i+1)?.valor||0)).reduce((a,b)=>a+b,0))}</b>`;
      $("#or-total").textContent = brl(Array.from({length:12},(_,i)=>totMes(i+1)).reduce((a,b)=>a+b,0)); msg.textContent = "";
    }catch(e){ msg.style.color = "var(--bad)"; msg.textContent = explicarErro(e, "Não foi possível salvar o orçamento."); if (inp) inp.style.borderColor = "var(--bad)"; }
  };
  el.querySelectorAll("tr[data-conta] input").forEach(inp=>{
    inp.addEventListener("change", ()=>{ const v = parseBRL(inp.value); if (Number.isNaN(v)){ inp.style.borderColor = "var(--bad)"; return; } inp.value = brlIn(v); salvar(inp.closest("tr").dataset.conta, +inp.dataset.mes, v, inp); });
    inp.addEventListener("paste", e=>{ const t = (e.clipboardData||window.clipboardData).getData("text"); const partes = t.trim().split(/\t|\r?\n/); if (partes.length<2) return;
      e.preventDefault(); const tr = inp.closest("tr"), m0 = +inp.dataset.mes;
      partes.slice(0, 13-m0).forEach((p,i)=>{ const alvo = tr.querySelector(`[data-mes="${m0+i}"]`); const v = parseBRL(p); if (alvo && !Number.isNaN(v)){ alvo.value = brlIn(v); salvar(tr.dataset.conta, m0+i, v, alvo); } }); });
  });
  el.querySelectorAll("[data-rep]").forEach(b=>b.onclick = ()=>{ const tr = b.closest("tr"), v = parseBRL(tr.querySelector('[data-mes="1"]').value);
    if (!v){ $("#or-msg").textContent = "Preencha janeiro primeiro."; return; }
    for (let m=2;m<=12;m++){ const alvo = tr.querySelector(`[data-mes="${m}"]`); alvo.value = brlIn(v); salvar(tr.dataset.conta, m, v, alvo); } });
}

/* ---------- realizado (regime de caixa): cada parcela no mês do pagamento, rateada proporcionalmente ---------- */
function lancamentosRealizados(incluirAguardando){
  const out = [];
  for (const c of D.comp){
    const realizado = ["aprovado","pago"].includes(c.status), emAprov = c.status==="aguardando";
    if (!realizado && !(incluirAguardando && emAprov)) continue;
    const tot = Number(c.valor_total);
    for (const p of c.parcelas){
      const data = p.pago && p.pago_em ? p.pago_em : p.vencimento;
      for (const r of c.rateio){
        out.push({ c, p, data, ano:+data.slice(0,4), mes:+data.slice(5,7), cc:r.centro_custo, conta:r.conta_contabil, fornecedor:c.fornecedor_id,
          valor: r2(Number(p.valor) * Number(r.valor) / tot), situacao: emAprov ? "aguardando" : p.pago ? "pago" : "a_pagar" });
      }
    }
  }
  return out;
}

/* realizado do módulo Orçamento: pagamentos aprovados/pagos + lançamentos externos importados pelo Luiz */
function realizadoOrc(incluirAguardando){
  return lancamentosRealizados(incluirAguardando).concat((D.ext||[]).map(e=>({ ext:true, data:`${e.ano}-${String(e.mes).padStart(2,"0")}-01`, ano:e.ano, mes:e.mes, cc:e.centro_custo, conta:e.conta_contabil, valor:Number(e.valor), situacao:"pago" })));
}

/* =====================================================================
   DASHBOARD DO ORÇAMENTO (módulo orcamento.html)
   ===================================================================== */
UI.od = { ano:ANO_ORC0, ate:ATE_ORC0, reg:"" };
function renderOrcDash(){
  const el = $("#conteudo"), a = UI.od;
  const regDe = cc => (D.lojas||[]).find(l=>l.centro_custo===cc)?.regional || (String(cc).startsWith("03.03") ? "Lojas (outras)" : "Matriz e áreas de apoio");
  const passa = cc => !a.reg || regDe(cc)===a.reg;
  const orc = D.orc.filter(o=>o.ano===a.ano && o.mes<=a.ate && passa(o.centro_custo) && ehOrc(o.conta_contabil));
  const real = realizadoOrc(false).filter(l=>l.ano===a.ano && l.mes<=a.ate && passa(l.cc) && ehOrc(l.conta));
  const O = r2(orc.reduce((t,x)=>t+Number(x.valor),0)), R = r2(real.reduce((t,x)=>t+x.valor,0));
  const pct = (r,o) => o ? Math.round(r/o*100) : null;
  const grp = (arrO, arrR, kO, kR, nome) => { const g = {};
    arrO.forEach(x=>{ const k = kO(x); (g[k] ||= {k, nome:nome(k), o:0, r:0}).o += Number(x.valor); });
    arrR.forEach(x=>{ const k = kR(x); (g[k] ||= {k, nome:nome(k), o:0, r:0}).r += x.valor; });
    return Object.values(g).map(x=>({...x, o:r2(x.o), r:r2(x.r)})); };
  const porReg = grp(orc, real, x=>regDe(x.centro_custo), x=>regDe(x.cc), k=>k).sort((x,y)=>y.o-x.o || y.r-x.r);
  const porCC = grp(orc, real, x=>x.centro_custo, x=>x.cc, ccNome);
  const estouros = porCC.filter(x=>x.r>x.o).sort((x,y)=>(y.r-y.o)-(x.r-x.o)).slice(0,10);
  const porGrupo = grp(orc, real, x=>x.conta_contabil.split(".").slice(0,2).join("."), x=>x.conta.split(".").slice(0,2).join("."), ctNome).sort((x,y)=>y.o-x.o);
  const barra = (r,o) => { const p = o ? Math.min(100, r/o*100) : (r?100:0), cor = !o ? "var(--muted)" : r/o>1 ? "var(--bad)" : r/o>0.85 ? "var(--warn)" : "var(--ok)";
    return `<span style="white-space:nowrap"><span style="display:inline-block;width:80px;height:8px;background:var(--sunk);border-radius:99px;overflow:hidden;vertical-align:middle"><i style="display:block;height:100%;width:${p}%;background:${cor}"></i></span> <span class="mono">${pct(r,o)==null?"—":pct(r,o)+"%"}</span></span>`; };
  const tab = (arr, t) => `<div class="scroll"><table><thead><tr><th>${t}</th><th class="num">Orçado</th><th class="num">Realizado</th><th class="num">Saldo</th><th>Execução</th></tr></thead><tbody>${arr.map(x=>`<tr><td>${esc(x.nome)}</td><td class="num">${brl(x.o)}</td><td class="num">${brl(x.r)}</td><td class="num" style="color:${x.o-x.r<0?"var(--bad)":"inherit"}">${brl(x.o-x.r)}</td><td>${barra(x.r,x.o)}</td></tr>`).join("") || '<tr><td colspan="5" class="muted">Sem dados.</td></tr>'}</tbody></table></div>`;
  const regs = [...new Set([...(D.lojas||[]).map(l=>l.regional).filter(Boolean), "Matriz e áreas de apoio"])].sort();
  el.innerHTML = `<div class="panel" style="margin-bottom:16px"><div class="ctl-row">
      <label>Ano<select id="od-ano">${[a.ano-1,a.ano,a.ano+1].map(y=>`<option ${y===a.ano?"selected":""}>${y}</option>`).join("")}</select></label>
      <label>Até o mês<select id="od-ate">${MESES_C.map((m,i)=>`<option value="${i+1}" ${a.ate===i+1?"selected":""}>${m}</option>`).join("")}</select></label>
      <label>Regional<select id="od-reg"><option value="">Todas</option>${regs.map(r=>`<option ${a.reg===r?"selected":""}>${esc(r)}</option>`).join("")}</select></label></div>
      <p class="note" style="margin:8px 0 0">Realizado vem do sistema de pagamentos (compromissos aprovados e pagos, regime de caixa, rateado por centro de custo e conta).</p></div>
    <div class="kpis">
      <div class="kpi"><span class="eyebrow">Orçado (jan a ${MESES_C[a.ate-1].toLowerCase()})</span><div class="v">${brl(O)}</div><span class="s">${a.reg?esc(a.reg):"todas as regionais"}</span></div>
      <div class="kpi k-laranja"><span class="eyebrow">Realizado</span><div class="v" style="color:${O&&R>O?"var(--bad)":"var(--ink)"}">${brl(R)}</div><span class="s">${pct(R,O)==null?"sem orçamento":pct(R,O)+"% do orçado"}</span></div>
      <div class="kpi"><span class="eyebrow">Saldo</span><div class="v" style="color:${O-R<0?"var(--bad)":"var(--ok)"}">${brl(O-R)}</div><span class="s">orçado − realizado</span></div>
      <div class="kpi k-vermelho"><span class="eyebrow">Centros acima do orçado</span><div class="v" style="color:${estouros.length?"var(--bad)":"var(--ink)"}">${porCC.filter(x=>x.r>x.o).length}</div><span class="s">de ${porCC.length} com movimento</span></div>
    </div>
    <div class="panel sec"><div class="sec-h"><h3>Orçado x realizado por grupo de conta</h3></div><div class="chart-box" style="height:260px"><canvas id="ch-od" role="img" aria-label="Orçado e realizado por grupo de conta"></canvas></div></div>
    <div class="grid2 sec"><div class="panel"><div class="sec-h"><h3>Por regional</h3></div>${tab(porReg,"Regional")}</div>
      <div class="panel"><div class="sec-h"><h3>Maiores estouros</h3><span class="note">centros de custo acima do orçado</span></div>${tab(estouros,"Centro de custo")}</div></div>`;
  $("#od-ano").onchange = e=>{ UI.od.ano = +e.target.value; renderOrcDash(); };
  $("#od-ate").onchange = e=>{ UI.od.ate = +e.target.value; renderOrcDash(); };
  $("#od-reg").onchange = e=>{ UI.od.reg = e.target.value; renderOrcDash(); };
  if (window.Chart && porGrupo.length) UI.charts.od = new Chart($("#ch-od"), { type:"bar", data:{ labels:porGrupo.map(x=>x.nome.length>28?x.nome.slice(0,27)+"…":x.nome), datasets:[
      { label:"Orçado", data:porGrupo.map(x=>x.o), backgroundColor:"#11192c", borderRadius:4, maxBarThickness:36, categoryPercentage:0.5, barPercentage:0.9 },
      { label:"Realizado", data:porGrupo.map(x=>x.r), backgroundColor:"#ea572d", borderRadius:4, maxBarThickness:36, categoryPercentage:0.5, barPercentage:0.9 }] },
    options:{ responsive:true, maintainAspectRatio:false, plugins:{ legend:{ position:"bottom" }, tooltip:{ callbacks:{ label:c=>`${c.dataset.label}: ${brl(c.raw)}` } } },
      scales:{ y:{ beginAtZero:true, ticks:{ maxTicksLimit:5, callback:v=> v>=1000 ? "R$ "+(v/1000).toLocaleString("pt-BR")+" mil" : "R$ "+v } }, x:{ grid:{ display:false } } } } });
}

/* =====================================================================
   ANÁLISE DE ORÇAMENTO (administrador)
   ===================================================================== */
function renderAnalise(){
  const el = $("#conteudo"), a = UI.an;
  const ccOk = x => !a.cc || x === a.cc;
  const orc = D.orc.filter(o=>o.ano===a.ano && o.mes<=a.ate && (!a.cc ? true : o.centro_custo===a.cc));
  const real = realizadoOrc(true).filter(l=>l.ano===a.ano && l.mes<=a.ate && ccOk(l.cc));
  const contas = D.contas.filter(c=>c.analitico && ehOrc(c.codigo));
  const linhas = contas.map(c=>{ const o = orc.filter(x=>x.conta_contabil===c.codigo).reduce((t,x)=>t+Number(x.valor),0);
    const rl = real.filter(x=>x.conta===c.codigo && x.situacao!=="aguardando").reduce((t,x)=>t+x.valor,0);
    const ag = real.filter(x=>x.conta===c.codigo && x.situacao==="aguardando").reduce((t,x)=>t+x.valor,0);
    return { c, o:r2(o), rl:r2(rl), ag:r2(ag) }; }).filter(x=>x.o||x.rl||x.ag);
  const T = linhas.reduce((t,x)=>({o:t.o+x.o, rl:t.rl+x.rl, ag:t.ag+x.ag}),{o:0,rl:0,ag:0});
  const pct = (rl,o) => o ? Math.round(rl/o*100) : null;
  const barra = (rl,o) => { const p = o ? Math.min(100, rl/o*100) : (rl?100:0), cor = !o ? "var(--muted)" : rl/o>1 ? "var(--bad)" : rl/o>0.85 ? "var(--warn)" : "var(--ok)";
    return `<span class="track" style="display:inline-block;width:90px;height:8px;background:var(--sunk);border-radius:99px;overflow:hidden;vertical-align:middle"><i style="display:block;height:100%;width:${p}%;background:${cor}"></i></span> <span class="mono">${pct(rl,o)==null?"sem orçamento":pct(rl,o)+"%"}</span>`; };
  const grupos = [...new Set(linhas.map(x=>x.c.codigo.split(".").slice(0,2).join(".")))];
  el.innerHTML = `
  <div class="panel" style="margin-bottom:16px"><div class="ctl-row">
    <label>Ano<select id="an-ano">${[a.ano-1,a.ano,a.ano+1].map(y=>`<option ${y===a.ano?"selected":""}>${y}</option>`).join("")}</select></label>
    <label>Até o mês<select id="an-ate">${MESES_C.map((m,i)=>`<option value="${i+1}" ${a.ate===i+1?"selected":""}>${m}</option>`).join("")}</select></label>
    <label>Centro de custo<select id="an-cc" style="max-width:360px"><option value="">Todos</option>${D.cc.filter(c=>c.analitico).map(c=>`<option value="${esc(c.codigo)}" ${a.cc===c.codigo?"selected":""}>${esc(rotulo(c))}</option>`).join("")}</select></label>
    <button class="btn small" id="an-exp" style="align-self:flex-end">Exportar (CSV)</button></div>
    ${(()=>{ const ex = real.filter(l=>l.ext && ehOrc(l.conta)).reduce((t,l)=>t+l.valor,0); return ex ? `<p class="note" style="margin:6px 0 0">O realizado inclui <b>${brl(ex)}</b> de lançamentos externos importados (ex.: faxina paga pelo financeiro).</p>` : ""; })()}
    <p class="note" style="margin:8px 0 0">Realizado pelo regime de caixa: cada parcela entra no mês do pagamento (ou do vencimento, se ainda não foi paga), rateada pelos centros e contas do compromisso. Considera compromissos aprovados e pagos. "Em aprovação" mostra o que ainda está com a gestora.</p></div>
  <div class="kpis">
    <div class="kpi"><span class="eyebrow">Orçado (jan a ${MESES_C[a.ate-1].toLowerCase()})</span><div class="v">${brl(T.o)}</div><span class="s">${a.cc?esc(ccNome(a.cc)):"todos os centros"}</span></div>
    <div class="kpi"><span class="eyebrow">Realizado</span><div class="v" style="color:${T.o && T.rl>T.o?"var(--bad)":"var(--ink)"}">${brl(T.rl)}</div><span class="s">${pct(T.rl,T.o)==null?"sem orçamento lançado":pct(T.rl,T.o)+"% do orçado"}</span></div>
    <div class="kpi"><span class="eyebrow">Em aprovação</span><div class="v">${brl(T.ag)}</div><span class="s">pode entrar no realizado</span></div>
    <div class="kpi"><span class="eyebrow">Saldo</span><div class="v" style="color:${T.o-T.rl<0?"var(--bad)":"var(--ok)"}">${brl(T.o-T.rl)}</div><span class="s">orçado − realizado</span></div>
  </div>
  <div class="panel sec"><div class="sec-h"><h3>Orçado x realizado por mês</h3></div><div class="chart-box"><canvas id="ch-mes" role="img" aria-label="Orçado e realizado por mês"></canvas></div>
    <div class="legend" style="flex-direction:row;gap:16px"><span class="row" style="gap:6px"><span class="sw" style="width:12px;height:12px;border-radius:3px;background:var(--c-na)"></span>Orçado</span><span class="row" style="gap:6px"><span class="sw" style="width:12px;height:12px;border-radius:3px;background:var(--c1)"></span>Realizado</span></div></div>
  <div class="panel sec"><div class="sec-h"><h3>Por conta contábil</h3></div>
    ${linhas.length ? `<div class="scroll"><table><thead><tr><th>Conta</th><th class="num">Orçado</th><th class="num">Realizado</th><th class="num">Em aprovação</th><th class="num">Saldo</th><th>Consumo</th></tr></thead><tbody>
      ${grupos.map(g=>{ const L = linhas.filter(x=>x.c.codigo.startsWith(g+".")), s = L.reduce((t,x)=>({o:t.o+x.o, rl:t.rl+x.rl, ag:t.ag+x.ag}),{o:0,rl:0,ag:0}), gr = D.contas.find(c=>c.codigo===g);
        return `<tr style="background:var(--sunk);font-weight:700"><td>${esc(gr?rotulo(gr):g)}</td><td class="num">${brl(s.o)}</td><td class="num">${brl(s.rl)}</td><td class="num">${brl(s.ag)}</td><td class="num">${brl(s.o-s.rl)}</td><td>${barra(s.rl,s.o)}</td></tr>`
          + L.map(x=>`<tr><td style="padding-left:22px">${esc(rotulo(x.c))}</td><td class="num">${brl(x.o)}</td><td class="num">${brl(x.rl)}</td><td class="num">${brl(x.ag)}</td><td class="num" style="color:${x.o-x.rl<0?"var(--bad)":"inherit"}">${brl(x.o-x.rl)}</td><td>${barra(x.rl,x.o)}</td></tr>`).join(""); }).join("")}
      <tr class="sum-row"><td>Total</td><td class="num">${brl(T.o)}</td><td class="num">${brl(T.rl)}</td><td class="num">${brl(T.ag)}</td><td class="num">${brl(T.o-T.rl)}</td><td>${barra(T.rl,T.o)}</td></tr></tbody></table></div>`
      : `<div class="empty">Sem orçamento nem gastos neste período. Lance o orçamento na aba <b>Orçamento</b>.</div>`}</div>`;
  $("#an-ano").onchange = e=>{ UI.an.ano = +e.target.value; renderAnalise(); };
  $("#an-ate").onchange = e=>{ UI.an.ate = +e.target.value; renderAnalise(); };
  $("#an-cc").onchange = e=>{ UI.an.cc = e.target.value; renderAnalise(); };
  $("#an-exp").onclick = ()=>baixarCSV("orcado-x-realizado-"+a.ano, [["Conta","Descrição","Orçado","Realizado","Em aprovação","Saldo","% consumido"]].concat(linhas.map(x=>[x.c.codigo,x.c.descricao,numCSV(x.o),numCSV(x.rl),numCSV(x.ag),numCSV(x.o-x.rl),pct(x.rl,x.o)??""])));
  if (!window.Chart) return;
  const om = Array.from({length:12},(_,i)=>r2(D.orc.filter(o=>o.ano===a.ano && o.mes===i+1 && (!a.cc || o.centro_custo===a.cc) && ehOrc(o.conta_contabil)).reduce((t,o)=>t+Number(o.valor),0)));
  const rm = Array.from({length:12},(_,i)=>r2(realizadoOrc(false).filter(l=>l.ano===a.ano && l.mes===i+1 && ccOk(l.cc) && ehOrc(l.conta)).reduce((t,l)=>t+l.valor,0)));
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily; Chart.defaults.color = cssVar("--muted");
  UI.charts.mes = new Chart($("#ch-mes"), { type:"bar", data:{ labels:MESES_C, datasets:[
      { label:"Orçado", data:om, backgroundColor:cssVar("--c-na"), borderRadius:4, maxBarThickness:22 },
      { label:"Realizado", data:rm, backgroundColor:cssVar("--c1"), borderRadius:4, maxBarThickness:22 } ] },
    options:{ responsive:true, maintainAspectRatio:false, plugins:{ legend:{display:false}, tooltip:{ callbacks:{ label:c=>` ${c.dataset.label}: ${brl(c.parsed.y)}` } } },
      scales:{ y:{ beginAtZero:true, grid:{color:cssVar("--chart-grid")}, border:{display:false}, ticks:{ maxTicksLimit:5, callback:v=> v>=1000 ? "R$ "+(v/1000).toLocaleString("pt-BR")+" mil" : "R$ "+v } }, x:{ grid:{display:false} } } } });
}

/* =====================================================================
   DASHBOARD (administrador)
   ===================================================================== */
function renderDashboard(){
  const el = $("#conteudo"), f = UI.db;
  if (!f.de){ const h = hojeISO(); f.de = h.slice(0,4)+"-01-01"; f.ate = h.slice(0,4)+"-12-31"; }
  const L = lancamentosRealizados(f.inclAguard).filter(l=>l.data>=f.de && l.data<=f.ate && (!f.cc||l.cc===f.cc) && (!f.conta||l.conta===f.conta) && (!f.forn||l.fornecedor===f.forn));
  const tot = r2(L.reduce((t,l)=>t+l.valor,0)), pago = r2(L.filter(l=>l.situacao==="pago").reduce((t,l)=>t+l.valor,0));
  const nComp = new Set(L.map(l=>l.c.id)).size;
  const hoje = hojeISO(), lim = addMonthsISO(hoje,1);
  const prox = D.comp.filter(c=>c.status==="aprovado").flatMap(c=>c.parcelas.filter(p=>!p.pago && p.vencimento<=lim).map(p=>({c,p}))).sort((a,b)=>a.p.vencimento.localeCompare(b.p.vencimento));
  const agrupa = (key, nome) => { const g = {}; for (const l of L){ const k = l[key]; g[k] = (g[k]||0) + l.valor; } return Object.entries(g).map(([k,v])=>({k, nome:nome(k), v:r2(v)})).sort((a,b)=>b.v-a.v); };
  const porCC = agrupa("cc", ccNome), porConta = agrupa("conta", ctNome), porForn = agrupa("fornecedor", id=>fornDe(id).nome);
  const porGrupo = (()=>{ const g = {}; for (const l of L){ const k = l.conta.split(".").slice(0,2).join("."); g[k] = (g[k]||0)+l.valor; } return Object.entries(g).map(([k,v])=>({k, nome:ctNome(k), v:r2(v)})).sort((a,b)=>b.v-a.v); })();
  const meses = (()=>{ const out = []; let d = f.de.slice(0,7); const fim = f.ate.slice(0,7); let guard = 0; while (d<=fim && guard++<60){ out.push(d); d = addMonthsISO(d+"-01",1).slice(0,7); } return out; })();
  const porMes = meses.map(m=>({k:m, nome:MESES_C[+m.slice(5,7)-1]+"/"+m.slice(2,4), v:r2(L.filter(l=>l.data.slice(0,7)===m).reduce((t,l)=>t+l.valor,0))}));
  const tabela = (arr, titulo) => `<div class="scroll" style="max-height:340px;overflow-y:auto"><table><thead><tr><th>${titulo}</th><th class="num">Valor</th><th class="num">%</th></tr></thead><tbody>${arr.map(x=>`<tr><td>${esc(x.nome)}</td><td class="num">${brl(x.v)}</td><td class="num">${tot?Math.round(x.v/tot*100):0}%</td></tr>`).join("")}</tbody></table></div>`;
  el.innerHTML = `
  <div class="panel" style="margin-bottom:16px"><div class="ctl-row">
    <label>De<input type="date" id="db-de" value="${f.de}"></label><label>Até<input type="date" id="db-ate" value="${f.ate}"></label>
    <label>Centro de custo<select id="db-cc" style="max-width:280px"><option value="">Todos</option>${D.cc.filter(c=>c.analitico).map(c=>`<option value="${esc(c.codigo)}" ${f.cc===c.codigo?"selected":""}>${esc(rotulo(c))}</option>`).join("")}</select></label>
    <label>Conta contábil<select id="db-conta" style="max-width:280px"><option value="">Todas</option>${D.contas.filter(c=>c.analitico).map(c=>`<option value="${esc(c.codigo)}" ${f.conta===c.codigo?"selected":""}>${esc(rotulo(c))}</option>`).join("")}</select></label>
    <label>Fornecedor<select id="db-forn" style="max-width:240px"><option value="">Todos</option>${D.forn.map(x=>`<option value="${x.id}" ${f.forn===x.id?"selected":""}>${esc(x.nome)}</option>`).join("")}</select></label>
    <label style="flex-direction:row;align-items:center;gap:6px;align-self:flex-end;padding-bottom:8px"><input type="checkbox" id="db-ag" ${f.inclAguard?"checked":""} style="width:auto"> Incluir em aprovação</label>
    <button class="btn small" id="db-exp" style="align-self:flex-end">Exportar lançamentos (CSV)</button></div>
    <p class="note" style="margin:8px 0 0">Valores pelo regime de caixa (data de pagamento de cada parcela), rateados por centro de custo e conta.</p></div>
  <div class="kpis">
    <div class="kpi"><span class="eyebrow">Gasto no período</span><div class="v">${brl(tot)}</div><span class="s">${nComp} compromisso(s)</span></div>
    <div class="kpi"><span class="eyebrow">Já pago</span><div class="v" style="color:var(--ok)">${brl(pago)}</div><span class="s">a pagar ${brl(r2(tot-pago))}</span></div>
    <div class="kpi"><span class="eyebrow">Próximos 30 dias</span><div class="v">${brl(prox.reduce((t,x)=>t+Number(x.p.valor),0))}</div><span class="s">${prox.length} parcela(s) aprovada(s)</span></div>
    <div class="kpi"><span class="eyebrow">Ticket médio</span><div class="v">${brl(nComp?tot/nComp:0)}</div><span class="s">por compromisso</span></div>
  </div>
  ${L.length ? `<div class="panel" style="margin-bottom:16px"><div class="sec-h"><h3>Gasto por mês</h3></div><div class="chart-box" style="height:240px"><canvas id="ch-mes" role="img" aria-label="Gasto por mês"></canvas></div></div>
  <div class="grid2">
    <div class="panel"><div class="sec-h"><h3>Por centro de custo</h3><span class="note">maiores 12</span></div><div class="chart-box tall" id="box-cc"><canvas id="ch-cc" role="img" aria-label="Gasto por centro de custo"></canvas></div><details style="margin-top:10px"><summary class="note" style="cursor:pointer">Ver tabela completa</summary>${tabela(porCC,"Centro de custo")}</details></div>
    <div class="panel"><div class="sec-h"><h3>Por grupo de conta</h3></div><div class="chart-box" style="height:240px"><canvas id="ch-grupo" role="img" aria-label="Gasto por grupo de conta"></canvas></div><div class="legend" id="lg-grupo"></div></div>
  </div>
  <div class="sec">
    <div class="panel"><div class="sec-h"><h3>Por conta contábil</h3><span class="note">maiores 12</span></div><div class="chart-box tall" id="box-ct"><canvas id="ch-ct" role="img" aria-label="Gasto por conta contábil"></canvas></div><details style="margin-top:10px"><summary class="note" style="cursor:pointer">Ver tabela completa</summary>${tabela(porConta,"Conta contábil")}</details></div>
  </div>` : `<div class="empty">Nenhum gasto aprovado neste período.</div>`}
  <div class="panel sec"><div class="sec-h"><h3>Próximos pagamentos (30 dias)</h3></div>
    ${prox.length ? `<div class="scroll"><table><thead><tr><th>Vencimento</th><th>Fornecedor</th><th>Descrição</th><th>Parcela</th><th class="num">Valor</th></tr></thead><tbody>${prox.map(x=>`<tr class="click" data-id="${x.c.id}"><td>${fmtD(x.p.vencimento)}${x.p.vencimento<hoje?' <span class="pill bad">vencida</span>':""}</td><td>${esc(fornDe(x.c.fornecedor_id).nome)}</td><td>${esc(x.c.descricao)}</td><td>${x.p.numero}/${x.c.parcelas.length}</td><td class="num">${brl(x.p.valor)}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">Nenhum pagamento aprovado vencendo nos próximos 30 dias.</p>`}</div>`;
  const bind = (id,k,cb)=>{ $(id).onchange = e=>{ UI.db[k] = cb ? e.target.checked : e.target.value; renderDashboard(); }; };
  bind("#db-de","de"); bind("#db-ate","ate"); bind("#db-cc","cc"); bind("#db-conta","conta"); bind("#db-forn","forn"); bind("#db-ag","inclAguard",true);
  el.querySelectorAll("tr[data-id]").forEach(tr=>tr.onclick = ()=>abrirDetalhe(tr.dataset.id));
  $("#db-exp").onclick = ()=>baixarCSV("lancamentos-pagamentos", [["Nº","Lançamento","Fornecedor","CPF/CNPJ","Descrição","NF","Status","Parcela","Data (caixa)","Centro de custo","Descrição CC","Conta contábil","Descrição conta","Valor rateado","Situação"]]
    .concat(L.map(l=>{ const fo = fornDe(l.fornecedor), cc = D.cc.find(x=>x.codigo===l.cc), ct = D.contas.find(x=>x.codigo===l.conta);
      return [l.c.numero, fmtD(l.c.data_lancamento), fo.nome, fo.documento||"", l.c.descricao, l.c.numero_nf||"", ST[l.c.status].t, `${l.p.numero}/${l.c.parcelas.length}`, fmtD(l.data), l.cc, cc?.descricao||"", l.conta, ct?.descricao||"", numCSV(l.valor), {pago:"Pago",a_pagar:"A pagar",aguardando:"Em aprovação"}[l.situacao]]; })));
  if (!L.length || !window.Chart) return;
  const muted = cssVar("--muted"), ink = cssVar("--ink"), grid = cssVar("--chart-grid"), surface = cssVar("--surface");
  const pal = ["--c1","--c2","--c3","--c4","--c5","--c6","--c7","--c8"].map(cssVar);
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily; Chart.defaults.color = muted;
  const tickBRL = v => v>=1000 ? "R$ "+(v/1000).toLocaleString("pt-BR")+" mil" : "R$ "+v;
  UI.charts.mes = new Chart($("#ch-mes"), { type:"bar", data:{ labels:porMes.map(x=>x.nome), datasets:[{ data:porMes.map(x=>x.v), backgroundColor:pal[0], borderRadius:4, maxBarThickness:28 }] },
    options:{ responsive:true, maintainAspectRatio:false, plugins:{ legend:{display:false}, tooltip:{ callbacks:{ label:c=>" "+brl(c.parsed.y) } } }, scales:{ y:{ beginAtZero:true, grid:{color:grid}, border:{display:false}, ticks:{ maxTicksLimit:5, callback:tickBRL } }, x:{ grid:{display:false} } } } });
  const barras = (id, boxId, arr) => { const A = arr.slice(0,12); $("#"+boxId).style.height = Math.max(200, A.length*30+50)+"px";
    UI.charts[id] = new Chart($("#"+id), { type:"bar", data:{ labels:A.map(x=>x.nome.length>42?x.nome.slice(0,40)+"…":x.nome), datasets:[{ data:A.map(x=>x.v), backgroundColor:pal[0], borderRadius:4, borderSkipped:"start", barThickness:16 }] },
      options:{ indexAxis:"y", responsive:true, maintainAspectRatio:false, plugins:{ legend:{display:false}, tooltip:{ callbacks:{ title:i=>A[i[0].dataIndex].nome, label:c=>" "+brl(c.parsed.x) } } },
        scales:{ x:{ beginAtZero:true, grid:{color:grid}, border:{display:false}, ticks:{ maxTicksLimit:5, maxRotation:0, callback:tickBRL } }, y:{ grid:{display:false}, ticks:{ color:ink, autoSkip:false, font:{size:11.5} } } } } }); };
  barras("ch-cc","box-cc",porCC); barras("ch-ct","box-ct",porConta);
  let G = porGrupo; if (G.length>8){ const rest = G.slice(7); G = G.slice(0,7).concat([{k:"outros", nome:`Outros (${rest.length})`, v:r2(rest.reduce((t,x)=>t+x.v,0))}]); }
  const cores = G.map((x,i)=> x.k==="outros" ? cssVar("--c-na") : pal[i%8]);
  $("#lg-grupo").innerHTML = G.map((x,i)=>`<div class="li"><span class="sw" style="background:${cores[i]}"></span><span>${esc(x.nome)}</span><span class="v">${brl(x.v)}</span><span class="pc">${tot?Math.round(x.v/tot*100):0}%</span></div>`).join("");
  UI.charts.grupo = new Chart($("#ch-grupo"), { type:"pie", data:{ labels:G.map(x=>x.nome), datasets:[{ data:G.map(x=>x.v), backgroundColor:cores, borderColor:surface, borderWidth:2, hoverOffset:6 }] },
    options:{ responsive:true, maintainAspectRatio:false, plugins:{ legend:{display:false}, tooltip:{ callbacks:{ label:c=>` ${c.label}: ${brl(c.parsed)}` } } } } });
}

/* ---------- início ---------- */
(async ()=>{
  if (!sb){ show("login"); setStatus("O sistema ainda não foi configurado: preencha o arquivo config.js.","bad"); $("#lg-btn").disabled = true; return; }
  sb.auth.onAuthStateChange(ev=>{ if (ev==="PASSWORD_RECOVERY"){ setStatus(""); show("senha"); } });
  if (/type=recovery/.test(location.hash)) return;
  entrar();
})();


/* =====================================================================
   LANÇAMENTOS EXTERNOS DE REALIZADO (módulo Orçamento, só o Luiz)
   Ex.: faxina paga pelo financeiro fora do sistema de pagamentos.
   Cada importação é um "lote": os valores SOMAM ao realizado da conta.
   ===================================================================== */
UI.ext = { prev:null, apagar:null, salvando:false };
const listaCTOrc = () => D.contas.filter(c=>c.analitico && ehOrc(c.codigo));
const MES_TXT = ["JAN","FEV","MAR","ABR","MAI","JUN","JUL","AGO","SET","OUT","NOV","DEZ"];
const compTxt = (ano, mes) => `${MES_TXT[mes-1]}/${ano}`;

async function modeloExterno(){
  if (!window.ExcelJS) await carregarScript("assets/vendor/exceljs-4.4.0.min.js");
  const wb = new ExcelJS.Workbook(); wb.creator = "Facilities Facinho";
  const ws = wb.addWorksheet("REALIZADO", { views:[{ state:"frozen", ySplit:3, showGridLines:false }] });
  const li = wb.addWorksheet("LISTAS");
  const ccs = listaCC().map(rotulo), cts = listaCTOrc().map(rotulo);
  li.columns = [{header:"CENTROS DE CUSTO",width:52},{header:"CONTAS CONTÁBEIS",width:56}];
  for (let i=0;i<Math.max(ccs.length,cts.length);i++) li.addRow([ccs[i]??null, cts[i]??null]);
  li.getRow(1).font = { bold:true, color:{argb:"FFFFFFFF"} }; li.getRow(1).fill = { type:"pattern", pattern:"solid", fgColor:{argb:"FF11192C"} };
  const NAVY = "FF11192C", borda = { top:{style:"thin",color:{argb:"FFD9DCE3"}}, bottom:{style:"thin",color:{argb:"FFD9DCE3"}}, left:{style:"thin",color:{argb:"FFD9DCE3"}}, right:{style:"thin",color:{argb:"FFD9DCE3"}} };
  ws.columns = [{width:14},{width:46},{width:50},{width:16},{width:44},{width:36}];
  ws.mergeCells("A1:F1"); ws.getCell("A1").value = "FACILITIES FACINHO · REALIZADO EXTERNO (soma ao realizado do orçamento)";
  ws.getCell("A1").font = { bold:true, size:14, color:{argb:"FFFFFFFF"} }; ws.getCell("A1").fill = { type:"pattern", pattern:"solid", fgColor:{argb:NAVY} }; ws.getRow(1).height = 26; ws.getCell("A1").alignment = { vertical:"middle", indent:1 };
  ws.mergeCells("A2:F2"); ws.getCell("A2").value = "Uma linha por valor. Competência no formato MM/AAAA (ex.: 01/2027). Centro de custo e conta: escolha da lista ou digite o código (ex.: 03.03.03.04). Também aceita colar direto do relatório do financeiro.";
  ws.getCell("A2").font = { italic:true, size:9, color:{argb:"FF646C7A"} }; ws.getCell("A2").alignment = { wrapText:true }; ws.getRow(2).height = 30;
  ["Competência *","Centro de custo *","Conta contábil *","Valor (R$) *","Descrição","Fornecedor"].forEach((t,i)=>{ const c = ws.getRow(3).getCell(i+1); c.value = t; c.font = { bold:true, color:{argb:"FFFFFFFF"} }; c.fill = { type:"pattern", pattern:"solid", fgColor:{argb:NAVY} }; c.border = borda; });
  for (let r=4;r<=1003;r++){ const row = ws.getRow(r);
    row.getCell(1).numFmt = "@";
    row.getCell(2).dataValidation = { type:"list", allowBlank:true, formulae:[`LISTAS!$A$2:$A$${ccs.length+1}`], showErrorMessage:false };
    row.getCell(3).dataValidation = { type:"list", allowBlank:true, formulae:[`LISTAS!$B$2:$B$${cts.length+1}`], showErrorMessage:false };
    row.getCell(4).numFmt = "#,##0.00";
    if (r<=40) [1,2,3,4,5,6].forEach(i=>row.getCell(i).border = borda); }
  const out = await wb.xlsx.writeBuffer();
  baixarBlob(new Blob([out],{type:XLSX_MIME}), "Modelo - realizado externo (orcamento).xlsx");
}

async function lerPlanilhaExterno(file){
  if (!window.ExcelJS) await carregarScript("assets/vendor/exceljs-4.4.0.min.js");
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets.find(w=>normTxt(w.name)==="REALIZADO") || wb.worksheets[0];
  const cv = v => (v && typeof v==="object" && !(v instanceof Date)) ? (v.result ?? v.text ?? (v.richText ? v.richText.map(t=>t.text).join("") : null)) : v;
  const txt = v => { v = cv(v); return v==null ? "" : String(v).trim(); };
  const num = v => { v = cv(v); if (v==null || v==="") return null; if (typeof v==="number") return r2(Math.abs(v)); const n = parseBRL(String(v).replace(/^-/,"")); return Number.isNaN(n) ? NaN : r2(n); };
  const comp = v => { v = cv(v); if (v==null || v==="") return null;
    let d = null;
    if (v instanceof Date) d = { ano:v.getUTCFullYear(), mes:v.getUTCMonth()+1 };
    else if (typeof v==="number" && v>20000) { const x = new Date(Date.UTC(1899,11,30) + v*864e5); d = { ano:x.getUTCFullYear(), mes:x.getUTCMonth()+1 }; }
    else { const t = normTxt(v); let m;
      if ((m = t.match(/^(\d{1,2})\/(\d{4})$/))) d = { mes:+m[1], ano:+m[2] };
      else if ((m = t.match(/^\d{1,2}\/(\d{1,2})\/(\d{4})$/))) d = { mes:+m[1], ano:+m[2] };
      else if ((m = t.match(/^(\d{4})-(\d{2})/))) d = { ano:+m[1], mes:+m[2] };
      else if ((m = t.match(/^([A-Z]{3})[A-Z]*[\/ -](\d{2,4})$/)) && MES_TXT.includes(m[1])) d = { mes:MES_TXT.indexOf(m[1])+1, ano:m[2].length===2 ? 2000+ +m[2] : +m[2] }; }
    return d && d.mes>=1 && d.mes<=12 && d.ano>=2020 && d.ano<=2100 ? d : "INVALIDA"; };
  // acha o cabeçalho (modelo do sistema ou relatório do financeiro)
  let hr = 0, col = {};
  ws.eachRow((row, r)=>{ if (hr) return; const h = {}; row.eachCell((c, i)=>{ h[normTxt(cv(c.value))] = i; });
    const k = Object.keys(h), ach = (...ps) => { const x = k.find(n=>ps.some(p=>n.startsWith(p))); return x ? h[x] : 0; };
    const ci = ach("COMPETENCIA","COMPENTENCIA"), cc = ach("CENTRO DE CUSTO"), ct = k.find(n=>n==="PLANO DE CONTAS") ? h["PLANO DE CONTAS"] : ach("CONTA CONTABIL","PLANO DE CONTAS"), va = k.find(n=>n==="VALOR") ? h["VALOR"] : ach("VALOR");
    if (ci && cc && ct && va){ hr = r; col = { ci, cc, ct, va, de:ach("DESCRICAO"), fo:ach("FORNECEDOR") }; } });
  if (!hr) return { erros:['Não encontrei o cabeçalho da planilha (colunas "Competência", "Centro de custo", "Conta contábil" e "Valor"). Use o modelo baixado aqui.'], linhas:[], avisos:[] };
  const erros = [], avisos = [], linhas = [], ccs = listaCC(), cts = listaCTOrc();
  let vazias = 0;
  for (let r = hr+1; r <= ws.rowCount && vazias < 30; r++){ const row = ws.getRow(r), g = i => i ? row.getCell(i).value : null;
    const cT = txt(g(col.ci)), ccT = txt(g(col.cc)), ctT = txt(g(col.ct)), v = num(g(col.va));
    if (!cT && !ccT && !ctT && v==null){ vazias++; continue; } vazias = 0;
    const cp = comp(g(col.ci)), cc = codigoDe(ccT, ccs), ct = codigoDe(ctT, cts);
    const e = [];
    if (!cp || cp==="INVALIDA") e.push(`competência "${cT||"(vazia)"}" inválida (use MM/AAAA)`);
    if (!cc) e.push(`centro de custo "${ccT||"(vazio)"}" não encontrado`);
    if (!ct) e.push(D.contas.some(c=>c.codigo===ctT.split(" ")[0]) ? `conta "${ctT}" não faz parte das contas do orçamento de Facilities` : `conta contábil "${ctT||"(vazia)"}" não encontrada`);
    if (v==null || Number.isNaN(v) || v<=0) e.push("valor vazio ou inválido");
    if (e.length){ erros.push(`Linha ${r}: ${e.join("; ")}.`); continue; }
    if (cp.ano < 2027) avisos.push(`Linha ${r}: competência ${compTxt(cp.ano,cp.mes)} é anterior a 2027 (o orçamento vale a partir de 2027).`);
    linhas.push({ ano:cp.ano, mes:cp.mes, conta_contabil:ct, centro_custo:cc, valor:v, descricao:txt(g(col.de)).slice(0,300) || null, fornecedor:txt(g(col.fo)).slice(0,200) || null, linha:r });
  }
  if (!linhas.length && !erros.length) erros.push("A planilha não tem nenhuma linha preenchida.");
  return { erros, avisos, linhas };
}

function renderExterno(){
  const el = $("#conteudo");
  if (!podeExt()){ el.innerHTML = `<div class="panel"><p class="note">Esta área é exclusiva do administrador do orçamento.</p></div>`; return; }
  const P = UI.ext.prev, nomeCT = c => { const x = D.contas.find(k=>k.codigo===c); return x ? rotulo(x) : c; }, nomeCC = c => { const x = D.cc.find(k=>k.codigo===c); return x ? rotulo(x) : c; };
  const porConta = L => { const g = {}; L.forEach(l=>{ (g[l.conta_contabil] ||= { n:0, v:0 }); g[l.conta_contabil].n++; g[l.conta_contabil].v += Number(l.valor); }); return Object.entries(g).sort((a,b)=>b[1].v-a[1].v); };
  // lotes já importados
  const lotes = {}; (D.ext||[]).forEach(e=>{ const l = (lotes[e.lote] ||= { lote:e.lote, arquivo:e.arquivo, em:e.importado_em, n:0, v:0, contas:new Set(), comps:new Set() }); l.n++; l.v += Number(e.valor); l.contas.add(e.conta_contabil); l.comps.add(e.ano*100+e.mes); });
  const LL = Object.values(lotes).sort((a,b)=>String(b.em).localeCompare(String(a.em)));
  const totExt = (D.ext||[]).reduce((t,e)=>t+Number(e.valor),0);
  el.innerHTML = `<div class="panel">
    <h2 style="margin-top:0">Lançamentos externos de realizado</h2>
    <p class="note" style="margin-top:0">Para valores pagos <b>fora do sistema de pagamentos</b> (ex.: faxina paga pelo financeiro). Cada importação <b>soma</b> ao realizado da conta, no mês da competência, junto com o que já veio dos pagamentos. Área exclusiva sua: nenhum outro usuário vê ou importa.</p>
    <div class="row" style="gap:8px;flex-wrap:wrap">
      <button class="btn" id="ex-modelo" type="button">Baixar modelo da planilha</button>
      <label class="btn primary" style="cursor:pointer">Importar planilha<input type="file" id="ex-arq" accept=".xlsx" hidden></label>
      <span class="note" id="ex-msg"></span>
    </div>
  </div>
  ${P ? `<div class="panel" id="ex-prev">
    <h3 style="margin-top:0">Conferência antes de somar · ${esc(P.arquivo)}</h3>
    ${P.erros.length ? `<div class="note" style="color:var(--bad);margin-bottom:8px"><b>${P.erros.length} problema(s)</b>: corrija a planilha e importe de novo. Nada foi gravado.<ul style="margin:6px 0 0 18px">${P.erros.slice(0,30).map(e=>`<li>${esc(e)}</li>`).join("")}${P.erros.length>30?`<li>… e mais ${P.erros.length-30}</li>`:""}</ul></div>` : ""}
    ${P.avisos.length ? `<div class="note" style="color:var(--warn);margin-bottom:8px">${P.avisos.slice(0,10).map(esc).join("<br>")}${P.avisos.length>10?`<br>… e mais ${P.avisos.length-10}`:""}</div>` : ""}
    ${P.linhas.length ? `<p style="margin:4px 0 10px"><b>${P.linhas.length}</b> linha(s) válida(s), somando <b>${brl(P.linhas.reduce((t,l)=>t+l.valor,0))}</b>.</p>
    <div class="scroll"><table><thead><tr><th>Conta contábil</th><th class="num">Linhas</th><th class="num">Valor a somar</th></tr></thead><tbody>
      ${porConta(P.linhas).map(([c,x])=>`<tr><td>${esc(nomeCT(c))}</td><td class="num">${x.n}</td><td class="num">${brl(x.v)}</td></tr>`).join("")}
    </tbody></table></div>
    <details style="margin-top:8px"><summary class="note" style="cursor:pointer">Ver as ${P.linhas.length} linhas</summary><div class="scroll" style="max-height:360px;overflow:auto"><table style="font-size:12.5px"><thead><tr><th>Competência</th><th>Centro de custo</th><th>Conta</th><th>Descrição</th><th class="num">Valor</th></tr></thead><tbody>
      ${P.linhas.slice(0,500).map(l=>`<tr><td>${compTxt(l.ano,l.mes)}</td><td>${esc(nomeCC(l.centro_custo))}</td><td>${esc(nomeCT(l.conta_contabil))}</td><td>${esc(l.descricao||"")}${l.fornecedor?`<div class="note">${esc(l.fornecedor)}</div>`:""}</td><td class="num">${brl(l.valor)}</td></tr>`).join("")}
    </tbody></table></div></details>` : ""}
    <div class="row" style="gap:8px;margin-top:12px">
      ${!P.erros.length && P.linhas.length ? `<button class="btn primary" id="ex-ok" type="button" ${UI.ext.salvando?"disabled":""}>${UI.ext.salvando?"Gravando…":"Confirmar e somar ao realizado"}</button>` : ""}
      <button class="btn" id="ex-cancel" type="button">Cancelar</button>
    </div>
  </div>` : ""}
  <div class="panel">
    <div class="toolbar"><h3 style="margin:0">Importações feitas</h3><span class="note">Total importado: <b>${brl(totExt)}</b></span></div>
    ${LL.length ? `<div class="scroll"><table><thead><tr><th>Importado em</th><th>Arquivo</th><th>Competências</th><th>Contas</th><th class="num">Linhas</th><th class="num">Valor</th><th></th></tr></thead><tbody>
      ${LL.map(l=>{ const cs = [...l.comps].sort(), ini = cs[0], fim = cs[cs.length-1], f = c => compTxt(Math.floor(c/100), c%100);
        return `<tr><td style="white-space:nowrap">${l.em ? new Date(l.em).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"}) : "—"}</td><td>${esc(l.arquivo||"—")}</td><td style="white-space:nowrap">${ini===fim ? f(ini) : `${f(ini)} a ${f(fim)}`}</td>
          <td>${[...l.contas].map(c=>esc(D.contas.find(k=>k.codigo===c)?.descricao || c)).join(", ")}</td><td class="num">${l.n}</td><td class="num"><b>${brl(l.v)}</b></td>
          <td><button class="btn" type="button" data-apagar="${esc(l.lote)}" style="${UI.ext.apagar===l.lote?"background:var(--bad);color:#fff;border-color:var(--bad)":""}">${UI.ext.apagar===l.lote?"Confirmar exclusão":"Excluir"}</button></td></tr>`; }).join("")}
    </tbody></table></div><p class="note">Importou algo errado? Exclua a importação inteira e importe a planilha corrigida.</p>` : `<p class="note">Nenhuma importação ainda.</p>`}
  </div>`;
  const msg = (t, cor) => { const m = $("#ex-msg"); m.style.color = cor || ""; m.textContent = t; };
  $("#ex-modelo").onclick = ()=>modeloExterno().catch(e=>msg("Não foi possível gerar o modelo: "+(e.message||e), "var(--bad)"));
  $("#ex-arq").onchange = async e=>{ const f = e.target.files[0]; if (!f) return; msg("Lendo a planilha…");
    try{ const r = await lerPlanilhaExterno(f); UI.ext.prev = { ...r, arquivo:f.name }; UI.ext.apagar = null; renderExterno(); $("#ex-prev")?.scrollIntoView({behavior:"smooth"}); }
    catch(err){ msg("Não consegui ler o arquivo. Confira se é uma planilha Excel (.xlsx). "+(err.message||""), "var(--bad)"); } };
  if ($("#ex-cancel")) $("#ex-cancel").onclick = ()=>{ UI.ext.prev = null; renderExterno(); };
  if ($("#ex-ok")) $("#ex-ok").onclick = async ()=>{
    if (UI.ext.salvando) return; UI.ext.salvando = true; renderExterno();
    const lote = uuid(), arq = P.arquivo, rows = P.linhas.map(({linha, ...l})=>({ ...l, lote, arquivo:arq }));
    try{
      for (let i=0;i<rows.length;i+=500){ const { error } = await sb.from("orc_realizado_externo").insert(rows.slice(i,i+500)); if (error) throw error; }
      const novos = []; for (let i=0;;i+=1000){ const { data, error } = await sb.from("orc_realizado_externo").select("*").eq("lote", lote).order("id").range(i,i+999); if (error) throw error; novos.push(...data); if (data.length<1000) break; }
      D.ext.push(...novos); UI.ext.prev = null; UI.ext.salvando = false; renderExterno();
      msg(`Pronto: ${novos.length} linha(s) somadas ao realizado (${brl(novos.reduce((t,e)=>t+Number(e.valor),0))}).`, "var(--ok)");
    }catch(err){
      await sb.from("orc_realizado_externo").delete().eq("lote", lote); // não deixa importação pela metade
      UI.ext.salvando = false; renderExterno(); msg(explicarErro(err, "Não foi possível gravar. Nada foi somado."), "var(--bad)");
    } };
  el.querySelectorAll("[data-apagar]").forEach(b=>b.onclick = async ()=>{ const lote = b.dataset.apagar;
    if (UI.ext.apagar !== lote){ UI.ext.apagar = lote; renderExterno(); setTimeout(()=>{ if (UI.ext.apagar===lote){ UI.ext.apagar = null; if (UI.tab==="externo") renderExterno(); } }, 6000); return; }
    b.disabled = true; b.textContent = "Excluindo…";
    const { error } = await sb.from("orc_realizado_externo").delete().eq("lote", lote);
    UI.ext.apagar = null;
    if (error){ renderExterno(); msg(explicarErro(error, "Não foi possível excluir."), "var(--bad)"); return; }
    D.ext = D.ext.filter(e=>e.lote!==lote); renderExterno(); msg("Importação excluída: os valores saíram do realizado.", "var(--ok)"); });
}


/* =====================================================================
   PLANILHA DE FORNECEDORES (só admin): baixa todos os cadastros, o Luiz
   completa os dados e importa de volta — atualiza e cadastra de uma vez.
   Célula em branco = mantém o que já está no sistema (nada é apagado).
   ===================================================================== */
const FO_COLS = [["ID (não alterar)",38],["Nome / Razão social *",40],["Tipo (PJ ou PF)",12],["CPF / CNPJ",22],["Endereço completo",48],["Banco",22],["Agência",11],["Conta",16],["Tipo de conta",15],["Chave PIX",30],["Contrato aprovado (SIM/NÃO)",16],["Ativo (SIM/NÃO)",12]];
const fmtDoc = s => { const d = docDigitos(s); return d.length===11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/,"$1.$2.$3-$4") : d.length===14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/,"$1.$2.$3/$4-$5") : String(s||"").trim(); };
function alertaDlg(t){ abrirDlg(`<div class="dlg-h"><h2>Atenção</h2><button type="button" class="btn small" data-close>Fechar</button></div><div class="dlg-b"><p>${esc(t)}</p></div>`); }

async function planilhaFornecedores(){
  if (!window.ExcelJS) await carregarScript("assets/vendor/exceljs-4.4.0.min.js");
  const wb = new ExcelJS.Workbook(); wb.creator = "Facilities Facinho";
  const ws = wb.addWorksheet("FORNECEDORES", { views:[{ state:"frozen", ySplit:3, xSplit:2, showGridLines:false }] });
  const NAVY = "FF11192C", LAR = "FFEA572D", borda = { top:{style:"thin",color:{argb:"FFD9DCE3"}}, bottom:{style:"thin",color:{argb:"FFD9DCE3"}}, left:{style:"thin",color:{argb:"FFD9DCE3"}}, right:{style:"thin",color:{argb:"FFD9DCE3"}} };
  ws.columns = FO_COLS.map(([,w])=>({ width:w }));
  ws.mergeCells(1,1,1,FO_COLS.length); ws.getCell("A1").value = "FACILITIES FACINHO · CADASTRO DE FORNECEDORES";
  ws.getCell("A1").font = { bold:true, size:14, color:{argb:"FFFFFFFF"} }; ws.getCell("A1").fill = { type:"pattern", pattern:"solid", fgColor:{argb:NAVY} }; ws.getRow(1).height = 26; ws.getCell("A1").alignment = { vertical:"middle", indent:1 };
  ws.mergeCells(2,1,2,FO_COLS.length); ws.getCell("A2").value = "Complete os dados e importe de volta em Pagamentos › Cadastro › Fornecedores › Importar planilha. Não altere a coluna ID. Célula em branco mantém o que já está no sistema. Para cadastrar um fornecedor novo, use uma linha nova com o ID vazio.";
  ws.getCell("A2").font = { italic:true, size:9, color:{argb:"FF646C7A"} }; ws.getCell("A2").alignment = { wrapText:true, vertical:"middle" }; ws.getRow(2).height = 32;
  FO_COLS.forEach(([t],i)=>{ const c = ws.getRow(3).getCell(i+1); c.value = t; c.font = { bold:true, color:{argb:"FFFFFFFF"} }; c.fill = { type:"pattern", pattern:"solid", fgColor:{argb: i===0 ? "FF646C7A" : NAVY} }; c.border = borda; c.alignment = { wrapText:true, vertical:"middle" }; });
  ws.getRow(3).height = 30;
  const L = [...D.forn].sort((a,b)=>a.nome.localeCompare(b.nome,"pt-BR"));
  L.forEach((f,i)=>{ const r = ws.getRow(4+i);
    [f.id, f.nome, f.tipo||"PJ", f.documento||"", f.endereco||"", f.banco||"", f.agencia||"", f.conta||"", f.tipo_conta||"", f.pix||"", f.dispensa_aprovacao?"SIM":"NÃO", f.ativo===false?"NÃO":"SIM"].forEach((v,k)=>{ const c = r.getCell(k+1); c.value = v; c.numFmt = "@"; c.border = borda; });
    r.getCell(1).font = { size:8, color:{argb:"FF9AA0AA"} };
    // destaca o que falta preencher
    [[4,f.documento],[6,f.banco],[7,f.agencia],[8,f.conta],[10,f.pix]].forEach(([k,v])=>{ if (!v) r.getCell(k).fill = { type:"pattern", pattern:"solid", fgColor:{argb:"FFFDECE6"} }; });
  });
  const ult = 4 + L.length + 200;
  for (let r = 4; r <= ult; r++){ const row = ws.getRow(r);
    row.getCell(3).dataValidation = { type:"list", allowBlank:true, formulae:['"PJ,PF"'] };
    row.getCell(9).dataValidation = { type:"list", allowBlank:true, formulae:['"Corrente,Poupança,Pagamento"'] };
    row.getCell(11).dataValidation = { type:"list", allowBlank:true, formulae:['"SIM,NÃO"'] };
    row.getCell(12).dataValidation = { type:"list", allowBlank:true, formulae:['"SIM,NÃO"'] };
    if (r >= 4 + L.length) for (let k=1;k<=FO_COLS.length;k++){ row.getCell(k).numFmt = "@"; if (r < 4 + L.length + 15) row.getCell(k).border = borda; } }
  const out = await wb.xlsx.writeBuffer();
  baixarBlob(new Blob([out],{type:XLSX_MIME}), `Fornecedores - Facilities Facinho ${hojeISO()}.xlsx`);
}

async function importarFornecedores(file){
  abrirDlg(`<div class="dlg-h"><h2>Importar fornecedores</h2><button type="button" class="btn small" data-close>Fechar</button></div><div class="dlg-b"><p class="note">Lendo a planilha…</p></div>`);
  let P;
  try{ P = await lerPlanilhaFornecedores(file); }
  catch(e){ $(".dlg-b", dlg).innerHTML = `<p style="color:var(--bad)">Não consegui ler o arquivo. Confira se é a planilha baixada aqui (.xlsx). ${esc(e.message||"")}</p>`; return; }
  const nNovo = P.ops.filter(o=>o.tipo==="novo").length, nAlt = P.ops.filter(o=>o.tipo==="alt").length;
  const ROT = { nome:"Nome", tipo:"Tipo", documento:"CPF/CNPJ", endereco:"Endereço", banco:"Banco", agencia:"Agência", conta:"Conta", tipo_conta:"Tipo de conta", pix:"PIX", dispensa_aprovacao:"Contrato aprovado", ativo:"Ativo" };
  const vv = v => v===true ? "SIM" : v===false ? "NÃO" : (v ?? "—");
  dlg.innerHTML = `<div class="dlg-h"><h2>Conferência · ${esc(file.name)}</h2><button type="button" class="btn small" data-close>Fechar</button></div>
  <div class="dlg-b">
    ${P.erros.length ? `<div class="alert bad" style="margin-bottom:12px"><b>${P.erros.length} linha(s) com problema</b> — corrija na planilha e importe de novo. Nada foi gravado.<ul style="margin:6px 0 0 18px">${P.erros.slice(0,40).map(e=>`<li>${esc(e)}</li>`).join("")}</ul></div>` : ""}
    <p><b>${nAlt}</b> fornecedor(es) para atualizar · <b>${nNovo}</b> novo(s) · ${P.iguais} sem alteração.</p>
    ${P.ops.length ? `<div class="scroll" style="max-height:52vh;overflow:auto"><table style="font-size:13px"><thead><tr><th></th><th>Fornecedor</th><th>O que muda</th></tr></thead><tbody>
      ${P.ops.map(o=>`<tr><td>${o.tipo==="novo"?'<span class="pill ok">novo</span>':'<span class="pill warn">atualizar</span>'}</td><td><b>${esc(o.row.nome || o.atual?.nome)}</b><div class="note">linha ${o.linha}</div></td>
        <td>${Object.keys(o.row).filter(k=>o.tipo==="novo" ? o.row[k]!=null && k!=="nome" : true).map(k=>`<div><span class="muted">${ROT[k]||k}:</span> ${o.tipo==="alt"?`<s class="muted">${esc(vv(o.atual[k]))}</s> → `:""}<b>${esc(vv(o.row[k]))}</b></div>`).join("") || "—"}</td></tr>`).join("")}
    </tbody></table></div>` : `<p class="note">Nenhuma alteração encontrada na planilha.</p>`}
  </div>
  <div class="dlg-f"><span class="note" id="fi-msg" role="status"></span><button type="button" class="btn" data-close>Cancelar</button>${!P.erros.length && P.ops.length ? `<button type="button" class="btn primary" id="fi-ok">Confirmar e gravar</button>` : ""}</div>`;
  dlg.querySelectorAll("[data-close]").forEach(b=>b.onclick = fecharDlg);
  if (!$("#fi-ok")) return;
  $("#fi-ok").onclick = async ()=>{
    const b = $("#fi-ok"), msg = $("#fi-msg"); b.disabled = true; let ok = 0; const falhas = [];
    for (const o of P.ops){
      msg.textContent = `Gravando ${ok+falhas.length+1} de ${P.ops.length}…`;
      const { error } = o.tipo==="novo" ? await sb.from("fornecedores").insert({ id:uuid(), criado_por:D.email, ativo:true, tipo:"PJ", ...o.row }) : await sb.from("fornecedores").update(o.row).eq("id", o.atual.id);
      if (error) falhas.push(`Linha ${o.linha} (${o.row.nome || o.atual?.nome}): ${explicarErro(error, "erro ao gravar")}`); else ok++;
    }
    await carregar();
    $(".dlg-b", dlg).innerHTML = `<div class="alert ${falhas.length?"warn":"ok"}"><b>${ok}</b> fornecedor(es) gravado(s).${falhas.length?`<ul style="margin:6px 0 0 18px">${falhas.map(f=>`<li>${esc(f)}</li>`).join("")}</ul>`:""}</div>`;
    $(".dlg-f", dlg).innerHTML = `<button type="button" class="btn primary" data-close>Fechar</button>`; dlg.querySelector("[data-close]").onclick = fecharDlg;
  };
}

async function lerPlanilhaFornecedores(file){
  if (!window.ExcelJS) await carregarScript("assets/vendor/exceljs-4.4.0.min.js");
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets.find(w=>normTxt(w.name)==="FORNECEDORES") || wb.worksheets[0];
  const cv = v => (v && typeof v==="object" && !(v instanceof Date)) ? (v.result ?? v.text ?? (v.richText ? v.richText.map(t=>t.text).join("") : (v.hyperlink ? v.text : null))) : v;
  const txt = v => { v = cv(v); return v==null ? "" : String(v).replace(/\s+/g," ").trim(); };
  let hr = 0; ws.eachRow((row, r)=>{ if (!hr && normTxt(cv(row.getCell(2).value)).startsWith("NOME")) hr = r; });
  if (!hr) throw new Error('Cabeçalho não encontrado (coluna "Nome / Razão social").');
  const erros = [], ops = []; let iguais = 0; const docsVistos = {};
  const simNao = (t, linha, campo) => { if (!t) return undefined; const n = normTxt(t); if (["SIM","S","X"].includes(n)) return true; if (["NAO","N"].includes(n)) return false; erros.push(`Linha ${linha}: "${campo}" deve ser SIM ou NÃO.`); return undefined; };
  for (let r = hr+1; r <= ws.rowCount; r++){
    const g = k => txt(ws.getRow(r).getCell(k).value);
    const vals = FO_COLS.map((_,k)=>g(k+1)); if (vals.every(v=>!v)) continue;
    const [id, nome0, tipo0, doc0, endereco, banco, agencia, conta, tconta0, pix, disp0, ativo0] = vals;
    const atual = id ? D.forn.find(f=>f.id===id) : null;
    if (id && !atual){ erros.push(`Linha ${r}: ID não encontrado no sistema (não altere a coluna ID; para novo fornecedor deixe o ID vazio).`); continue; }
    if (!atual && !nome0){ erros.push(`Linha ${r}: informe o nome do fornecedor.`); continue; }
    const row = {};
    if (nome0) row.nome = nome0.toUpperCase();
    if (tipo0){ const t = normTxt(tipo0); if (t.startsWith("PJ") || t.includes("JURID")) row.tipo = "PJ"; else if (t.startsWith("PF") || t.includes("FISIC")) row.tipo = "PF"; else erros.push(`Linha ${r}: tipo deve ser PJ ou PF.`); }
    if (doc0){ const d = docDigitos(doc0);
      if (!(d.length===11 ? validaCPF(d) : d.length===14 ? validaCNPJ(d) : false)) erros.push(`Linha ${r}: CPF/CNPJ "${doc0}" inválido.`);
      else { row.documento = fmtDoc(d); if (!row.tipo && !atual) row.tipo = d.length===11 ? "PF" : "PJ";
        const outro = D.forn.find(f=>f.id!==atual?.id && docDigitos(f.documento)===d);
        if (outro) erros.push(`Linha ${r}: o CPF/CNPJ ${row.documento} já pertence a "${outro.nome}".`);
        if (docsVistos[d]) erros.push(`Linha ${r}: CPF/CNPJ repetido na planilha (também na linha ${docsVistos[d]}).`); docsVistos[d] = r; } }
    if (endereco) row.endereco = endereco;
    if (banco) row.banco = banco;
    if (agencia) row.agencia = agencia;
    if (conta) row.conta = conta;
    if (tconta0){ const t = normTxt(tconta0); const m = t.startsWith("CORR") ? "Corrente" : t.startsWith("POUP") ? "Poupança" : t.startsWith("PAG") ? "Pagamento" : null; if (m) row.tipo_conta = m; else erros.push(`Linha ${r}: tipo de conta deve ser Corrente, Poupança ou Pagamento.`); }
    if (pix) row.pix = pix;
    const disp = simNao(disp0, r, "Contrato aprovado"); if (disp !== undefined) row.dispensa_aprovacao = disp;
    const atv = simNao(ativo0, r, "Ativo"); if (atv !== undefined) row.ativo = atv;
    if (!atual && !id){ const mesmoNome = D.forn.find(f=>normTxt(f.nome)===normTxt(row.nome||"")); if (mesmoNome) { erros.push(`Linha ${r}: já existe "${mesmoNome.nome}" no sistema. Para atualizar, use a linha dele (com o ID).`); continue; } }
    if (atual){ const at = { ...atual, dispensa_aprovacao: !!atual.dispensa_aprovacao, ativo: atual.ativo !== false };
      for (const k of Object.keys(row)) if ((row[k] ?? null) === (at[k] ?? null) || (k==="documento" && docDigitos(row[k])===docDigitos(at[k]))) delete row[k];
      if (!Object.keys(row).length){ iguais++; continue; } ops.push({ tipo:"alt", atual, row, linha:r }); }
    else ops.push({ tipo:"novo", row, linha:r });
  }
  return { erros, ops, iguais };
}
