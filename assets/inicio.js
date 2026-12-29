// Facilities Facinho — página inicial: atalhos para os sistemas do setor, com o que precisa de atenção.
// Usa o mesmo login dos sistemas (a sessão vale para todas as páginas do site).
const sb = makeClient();
const ic = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const ICON = {
  checklist: ic('<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M8.5 11l2 2 4-4"/><path d="M8.5 17h7"/>'),
  painel:    ic('<rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M3.5 9h17"/><path d="M8 20V9"/><path d="M11.5 13.5h5"/><path d="M11.5 16.5h3"/>'),
  contratos: ic('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6"/><path d="M9 17h4"/>'),
  pagamentos:ic('<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6.5 9.5v.01M17.5 14.5v.01"/>'),
  orcamento:ic('<path d="M4 19V5"/><path d="M4 19h16"/><rect x="7" y="11" width="3" height="6" rx="1"/><rect x="12" y="7" width="3" height="10" rx="1"/><path d="M17 9l3-3"/>'),
  atividades:ic('<path d="M9 6h11"/><path d="M9 12h11"/><path d="M9 18h11"/><path d="M3.5 6l1.5 1.5L7.5 5"/><path d="M3.5 12l1.5 1.5L7.5 11"/><circle cx="5" cy="18" r="1.3"/>')
};
const seta = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
const hoje = () => new Date().toLocaleDateString("en-CA");
const somaDias = n => { const d = new Date(); d.setDate(d.getDate()+n); return d.toLocaleDateString("en-CA"); };
const fmt = n => Number(n||0).toLocaleString("pt-BR");
const brl = v => Number(v||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
$("#ano").textContent = new Date().getFullYear();

const S = {
  checklist:{ href:"checklist.html", t:"Checklist das lojas", d:"Formulário de vistoria estrutural preenchido pelos supervisores nas lojas.", ir:"Preencher checklist", tag:"pub" },
  painel:{ href:"admin.html", t:"Painel do checklist", d:"Resultados das vistorias, plano de ação e gastos por loja.", ir:"Abrir painel" },
  contratos:{ href:"contratos.html", t:"Contratos de locação", d:"Contratos, aditivos, garantias, minutas e relatórios das lojas.", ir:"Abrir contratos" },
  pagamentos:{ href:"pagamentos.html", t:"Aprovação de pagamentos", d:"Lançamentos, esteira de aprovação, orçamento e envio ao financeiro.", ir:"Abrir pagamentos" },
  orcamento:{ href:"orcamento.html", t:"Orçamento", d:"Orçamento por conta e centro de custo, orçado x realizado e relatórios.", ir:"Abrir orçamento" },
  atividades:{ href:"atividades.html", t:"Gestão de atividades", d:"Demandas do setor com prazo, andamento, fotos e validação.", ir:"Abrir atividades" }
};
function card(k, {nums=null, bloq=false}={}){
  const s = S[k];
  const n = nums ? `<div class="nums">${nums.map(x=>`<div class="num ${x.alerta&&x.v?"alerta":""} ${x.txt?"txt":""}"><b>${x.txt??fmt(x.v)}</b><span>${x.l}</span></div>`).join("")}</div>` : "";
  const tag = s.tag==="pub" ? `<span class="tag pub">Sem login</span>` : bloq ? `<span class="tag">Restrito</span>` : "";
  return `<${bloq?"div":"a href=\""+s.href+"\""} class="card ${bloq?"bloq":""}">${tag}<div class="ic">${ICON[k]}</div><h3>${s.t}</h3><p>${s.d}</p>${n}
    <span class="ir">${bloq?"Entre para acessar":s.ir+" "+seta}</span></${bloq?"div":"a"}>`;
}
function setStatus(html, kind){ $("#status").innerHTML = html ? `<div class="alert ${kind||"warn"}" style="margin-bottom:16px">${html}</div>` : ""; }

async function montar(){
  const { data:{ session } } = await sb.auth.getSession();
  if (!session){
    $("#hero-user").hidden = true; $("#v-login").hidden = false;
    $("#cards").innerHTML = card("checklist") + ["painel","contratos","pagamentos","orcamento","atividades"].map(k=>card(k,{bloq:true})).join("");
    return;
  }
  $("#v-login").hidden = true; $("#hero-user").hidden = false; $("#hu-email").textContent = session.user.email;
  const nome = (session.user.email.split("@")[0].split(".")[0]||"");
  $("#hero-ola").textContent = `Olá, ${nome.charAt(0).toUpperCase()+nome.slice(1)}! Aqui está o que precisa da sua atenção hoje.`; $("#hero-ola").hidden = false;
  $("#cards").innerHTML = '<p class="note">Carregando seus sistemas…</p>';
  const [adm, pap, atp] = await Promise.all([sb.rpc("is_admin"), sb.rpc("pg_papel"), sb.rpc("atv_papel")]);
  const isAdmin = !!adm.data, papel = pap.data || null, atvPapel = atp.data || null, partes = isAdmin ? [card("checklist")] : [];
  const tarefas = [];
  if (isAdmin){
    tarefas.push((async()=>{
      const [c30, ac] = await Promise.all([
        sb.from("checklists").select("id",{count:"exact",head:true}).gte("created_at", somaDias(-30)),
        sb.from("acoes").select("status",{count:"exact",head:true}).in("status",["agendado","em_andamento"])]);
      return ["painel", [{v:c30.count, l:"checklists nos últimos 30 dias"},{v:ac.count, l:"ações agendadas ou em andamento"}]];
    })());
    tarefas.push((async()=>{
      const { data } = await sb.from("contratos").select("data_fim,status").neq("status","encerrado");
      const L = data||[], h = hoje(), lim = somaDias(60);
      return ["contratos", [{v:L.filter(c=>c.data_fim && c.data_fim>=h && c.data_fim<=lim).length, l:"vencem em até 60 dias", alerta:true},
                            {v:L.filter(c=>c.data_fim && c.data_fim<h).length, l:"já vencidos", alerta:true},{v:L.length, l:"contratos ativos"}]];
    })());
  }
  if (papel){
    tarefas.push((async()=>{
      const { data } = await sb.from("compromissos").select("status,valor_total,lancado_por,parcelas:compromisso_parcelas(vencimento,pago)");
      const L = data||[], h = hoje(), ag = L.filter(c=>c.status==="aguardando");
      const venc = ag.filter(c=>(c.parcelas||[]).some(p=>!p.pago && p.vencimento<h)).length;
      if (papel==="lancador") return ["pagamentos", [{v:L.filter(c=>c.status==="devolvido").length, l:"devolvidos para ajuste", alerta:true},{v:ag.length, l:"aguardando aprovação"}]];
      return ["pagamentos", [{v:ag.length, l:"aguardando aprovação"},{txt:brl(ag.reduce((t,c)=>t+Number(c.valor_total),0)), l:"valor na esteira"},{v:venc, l:"vencidos na esteira", alerta:true}]];
    })());
  }
  if (papel==="admin"){
    tarefas.push((async()=>{
      const ano = Math.max(2027, new Date().getFullYear());
      const CT = ["05.01.00.001","05.01.00.014","05.01.00.019","05.01.00.020","05.01.00.021","05.01.00.022","05.08.01.013","05.01.00.028","05.08.01.011","05.08.01.007","05.08.01.008","05.05.00.001","05.08.01.009","05.06.01.005","05.01.00.004","05.01.00.018","08.00.00.007","05.04.00.004","05.08.01.001","08.00.00.004"];
      const lerOrc = async ()=>{ const out = []; for (let i=0;;i+=1000){ const { data } = await sb.from("orcamentos").select("valor").eq("ano", ano).in("conta_contabil", CT).order("id").range(i, i+999); out.push(...(data||[])); if (!data || data.length<1000) return { data:out }; } };
      const lerExt = async ()=>{ const out = []; for (let i=0;;i+=1000){ const { data } = await sb.from("orc_realizado_externo").select("valor").eq("ano", ano).in("conta_contabil", CT).order("id").range(i, i+999); out.push(...(data||[])); if (!data || data.length<1000) return out; } };
      const ext = await lerExt();
      const [o, c] = await Promise.all([lerOrc(),
        sb.from("compromissos").select("status,valor_total,rateio:compromisso_rateio(conta_contabil,valor),parcelas:compromisso_parcelas(valor,vencimento,pago,pago_em)").in("status",["aprovado","pago"])]);
      const orc = (o.data||[]).reduce((t,x)=>t+Number(x.valor||0),0);
      let real = ext.reduce((t,x)=>t+Number(x.valor||0),0);
      for (const x of (c.data||[])){
        const tot = Number(x.valor_total)||0; if (!tot) continue;
        const fr = (x.rateio||[]).filter(r=>CT.includes(r.conta_contabil)).reduce((t,r)=>t+Number(r.valor||0),0)/tot;
        if (!fr) continue;
        real += (x.parcelas||[]).filter(p=>String(p.pago&&p.pago_em?p.pago_em:p.vencimento).startsWith(String(ano))).reduce((t,p)=>t+Number(p.valor||0),0)*fr;
      }
      return ["orcamento", [{txt:brl(orc), l:`orçado em ${ano}`},{txt:brl(real), l:"realizado no ano"},{txt:orc?Math.round(real/orc*100)+"%":"—", l:"execução"}]];
    })());
  }
  if (atvPapel){
    tarefas.push((async()=>{
      const { data } = await sb.from("atividades").select("status,prazo,responsavel");
      const ab = (data||[]).filter(a=>["a_fazer","em_andamento","aguardando_terceiro","aguardando_validacao"].includes(a.status)), h = hoje();
      return ["atividades", [{v:ab.length, l:"atividades abertas"},{v:ab.filter(a=>a.prazo && a.prazo<h).length, l:"atrasadas", alerta:true},{v:ab.filter(a=>a.status==="aguardando_validacao").length, l:"aguardando validação"}]];
    })());
  }
  const res = await Promise.all(tarefas.map(p=>p.catch(e=>{ console.error(e); return null; })));
  const porK = Object.fromEntries(res.filter(Boolean));
  for (const k of ["painel","contratos"]) if (isAdmin) partes.push(card(k,{nums:porK[k]}));
  if (papel) partes.push(card("pagamentos",{nums:porK.pagamentos}));
  if (papel==="admin") partes.push(card("orcamento",{nums:porK.orcamento}));
  if (atvPapel) partes.push(card("atividades",{nums:porK.atividades}));
  $("#cards").innerHTML = partes.join("");
  if (!isAdmin && !papel && !atvPapel) setStatus("Seu usuário ainda não tem acesso aos sistemas restritos. Fale com o setor de Facilities.","warn");
}

$("#f-login").addEventListener("submit", async e=>{
  e.preventDefault();
  const email = $("#lg-email").value.trim(), senha = $("#lg-senha").value, err = $("#lg-err"), b = $("#lg-btn");
  if (!email || !senha){ err.textContent = "Informe e-mail e senha."; err.hidden = false; return; }
  b.disabled = true; b.textContent = "Entrando…";
  const { error } = await sb.auth.signInWithPassword({ email, password: senha });
  b.disabled = false; b.textContent = "Entrar";
  if (error){ err.textContent = error.message==="Invalid login credentials" ? "E-mail ou senha incorretos." : "Não foi possível entrar. Tente novamente."; err.hidden = false; return; }
  err.hidden = true; $("#lg-senha").value = ""; montar();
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
  history.replaceState(null,"",location.pathname); $("#v-senha").hidden = true; setStatus("Senha alterada.","ok"); montar();
});
$("#btn-sair").onclick = async ()=>{ await sb.auth.signOut(); location.reload(); };
sb.auth.onAuthStateChange(ev=>{ if (ev==="PASSWORD_RECOVERY"){ $("#v-login").hidden = true; $("#cards").innerHTML = ""; $("#v-senha").hidden = false; } });
if (!/type=recovery/.test(location.hash)) montar();
