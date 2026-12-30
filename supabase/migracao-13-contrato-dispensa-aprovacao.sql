-- Migração 13: fornecedores com contrato aprovado (ex.: Correios, Vivo, Unidas, Verisure)
-- dispensam a aprovação: ao enviar, o compromisso já fica "aprovado" e vai direto ao financeiro.
-- Só o administrador marca/desmarca essa opção no fornecedor.

alter table public.fornecedores add column if not exists dispensa_aprovacao boolean not null default false;
alter table public.compromissos add column if not exists aprovado_auto boolean not null default false;

-- só o admin pode marcar a dispensa (o lançador cadastra fornecedor, mas não pode marcar)
create or replace function public.pg_fornecedor_guarda() returns trigger language plpgsql security definer set search_path = public as $f$
begin
  if coalesce(public.pg_papel(),'') <> 'admin' and auth.uid() is not null then
    if tg_op = 'INSERT' and new.dispensa_aprovacao then raise exception 'SEM_PERMISSAO' using errcode = '42501'; end if;
    if tg_op = 'UPDATE' and new.dispensa_aprovacao is distinct from old.dispensa_aprovacao then raise exception 'SEM_PERMISSAO' using errcode = '42501'; end if;
  end if;
  return new;
end $f$;
drop trigger if exists fornecedores_guarda on public.fornecedores;
create trigger fornecedores_guarda before insert or update on public.fornecedores for each row execute function public.pg_fornecedor_guarda();

-- e-mail: aprovação automática também avisa o financeiro
create or replace function public.pg_notificar_email() returns trigger language plpgsql security definer set search_path = public as $f$
declare ev text; seg text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
  ev := case new.status when 'aguardando' then 'enviado' when 'aprovado' then 'aprovado'
                        when 'devolvido' then 'devolvido' when 'reprovado' then 'reprovado' end;
  if ev is null then return new; end if;
  if ev in ('aprovado','devolvido','reprovado') and not (ev = 'aprovado' and new.aprovado_auto)
     and (tg_op = 'INSERT' or old.status <> 'aguardando') then return new; end if;
  select valor into seg from public.config_privada where chave = 'notificar_pagamentos_segredo';
  perform net.http_post(
    url := 'https://faabliorzfeaqhqlnogo.supabase.co/functions/v1/notificar-pagamentos',
    body := jsonb_build_object('id', new.id, 'evento', ev),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', seg),
    timeout_milliseconds := 60000);
  return new;
exception when others then
  raise warning 'notificar-pagamentos: %', sqlerrm;
  return new;
end $f$;

create or replace function public.pg_salvar_compromisso(p jsonb) returns uuid language plpgsql security definer set search_path = public as $f$
declare
  papel text := public.pg_papel();
  quem  text := coalesce(auth.jwt() ->> 'email','');
  cid   uuid := nullif(p->>'id','')::uuid;
  atual public.compromissos;
  total numeric(14,2) := round((p->>'valor_total')::numeric, 2);
  soma_r numeric(14,2); soma_p numeric(14,2);
  enviar boolean := coalesce((p->>'enviar')::boolean, false);
  dispensa boolean;
  auto_txt constant text := 'contrato aprovado (dispensa aprovação)';
  novo_status text; acao text; r jsonb; i int := 0; seg text;
begin
  if papel not in ('admin','lancador') then raise exception 'SEM_PERMISSAO' using errcode = '42501'; end if;
  if total is null or total <= 0 then raise exception 'VALOR_INVALIDO'; end if;
  if jsonb_array_length(coalesce(p->'rateio','[]')) = 0 then raise exception 'RATEIO_VAZIO'; end if;
  if jsonb_array_length(coalesce(p->'parcelas','[]')) = 0 then raise exception 'PARCELAS_VAZIAS'; end if;
  select coalesce(sum(round((x->>'valor')::numeric,2)),0) into soma_r from jsonb_array_elements(p->'rateio') x;
  select coalesce(sum(round((x->>'valor')::numeric,2)),0) into soma_p from jsonb_array_elements(p->'parcelas') x;
  if soma_r <> total then raise exception 'RATEIO_DIFERENTE: rateio soma % e o total é %', soma_r, total; end if;
  if soma_p <> total then raise exception 'PARCELAS_DIFERENTES: parcelas somam % e o total é %', soma_p, total; end if;
  if exists (select 1 from jsonb_array_elements(p->'rateio') x
             where not exists (select 1 from centros_custo c where c.codigo = x->>'centro_custo' and c.analitico and c.ativo)
                or not exists (select 1 from contas_contabeis k where k.codigo = x->>'conta_contabil' and k.analitico and k.ativo)) then
    raise exception 'RATEIO_INVALIDO';
  end if;

  -- NF duplicada (mesmo fornecedor e número), exceto reprovados
  if nullif(trim(p->>'numero_nf'),'') is not null and not coalesce((p->>'confirmar_duplicada')::boolean,false) and exists (
       select 1 from compromissos c where c.fornecedor_id = (p->>'fornecedor_id')::uuid
         and lower(trim(c.numero_nf)) = lower(trim(p->>'numero_nf')) and c.status <> 'reprovado'
         and (cid is null or c.id <> cid)) then
    raise exception 'NF_DUPLICADA';
  end if;

  if cid is not null then
    select * into atual from compromissos where id = cid for update;
    if not found then raise exception 'NAO_ENCONTRADO'; end if;
    if papel = 'lancador' then
      if atual.lancado_por <> auth.uid() then raise exception 'SEM_PERMISSAO' using errcode = '42501'; end if;
      if atual.status in ('aprovado','pago') then raise exception 'JA_APROVADO'; end if;
    end if;
    if atual.status = 'pago' then raise exception 'JA_PAGO'; end if;
    if exists (select 1 from compromisso_parcelas where compromisso_id = cid and pago) then raise exception 'TEM_PARCELA_PAGA'; end if;
  end if;

  select coalesce(f.dispensa_aprovacao, false) into dispensa from fornecedores f where f.id = (p->>'fornecedor_id')::uuid;
  dispensa := coalesce(dispensa, false);

  novo_status := case when enviar and dispensa then 'aprovado'
                      when enviar then 'aguardando'
                      when cid is null then 'rascunho'
                      when atual.status = 'aprovado' and dispensa then 'aprovado'
                      when atual.status = 'aprovado' then 'aguardando'   -- editou depois de aprovado: volta para aprovação
                      when atual.status = 'aguardando' and dispensa then 'aprovado'
                      else atual.status end;

  if cid is null then
    insert into compromissos (lancado_por, lancado_por_email, fornecedor_id, descricao, numero_nf, valor_total, forma_pagamento,
                              status, enviado_em, nf_path, boleto_path, fotos_antes, fotos_depois, aprovado_auto, decidido_por, decidido_em)
    values (auth.uid(), quem, (p->>'fornecedor_id')::uuid, trim(p->>'descricao'), nullif(trim(p->>'numero_nf'),''), total, nullif(p->>'forma_pagamento',''),
            novo_status, case when novo_status in ('aguardando','aprovado') then now() end, nullif(p->>'nf_path',''), nullif(p->>'boleto_path',''),
            coalesce(array(select jsonb_array_elements_text(p->'fotos_antes')), '{}'), coalesce(array(select jsonb_array_elements_text(p->'fotos_depois')), '{}'),
            novo_status = 'aprovado', case when novo_status = 'aprovado' then auto_txt end, case when novo_status = 'aprovado' then now() end)
    returning id into cid;
    acao := case when novo_status='aprovado' then 'Lançado e aprovado automaticamente (contrato aprovado): enviado ao financeiro'
                 when novo_status='aguardando' then 'Lançado e enviado para aprovação' else 'Lançado como rascunho' end;
  else
    update compromissos set fornecedor_id = (p->>'fornecedor_id')::uuid, descricao = trim(p->>'descricao'), numero_nf = nullif(trim(p->>'numero_nf'),''),
      valor_total = total, forma_pagamento = nullif(p->>'forma_pagamento',''), nf_path = nullif(p->>'nf_path',''), boleto_path = nullif(p->>'boleto_path',''),
      fotos_antes = coalesce(array(select jsonb_array_elements_text(p->'fotos_antes')), '{}'),
      fotos_depois = coalesce(array(select jsonb_array_elements_text(p->'fotos_depois')), '{}'),
      status = novo_status, atualizado_em = now(),
      aprovado_auto = (novo_status = 'aprovado' and dispensa) or (novo_status = 'aprovado' and atual.aprovado_auto and atual.status = 'aprovado'),
      motivo = case when novo_status = 'aprovado' and dispensa then null else motivo end,
      enviado_em = case when novo_status in ('aguardando','aprovado') and atual.status not in ('aguardando','aprovado') then now() else enviado_em end,
      decidido_por = case when novo_status = 'aprovado' and dispensa then auto_txt
                          when novo_status='aguardando' and atual.status in ('aprovado','reprovado','devolvido') then null else decidido_por end,
      decidido_em  = case when novo_status = 'aprovado' and dispensa then now()
                          when novo_status='aguardando' and atual.status in ('aprovado','reprovado','devolvido') then null else decidido_em end
    where id = cid;
    acao := case when novo_status = 'aprovado' and dispensa and atual.status = 'aprovado' then 'Editado (contrato aprovado): reenviado ao financeiro'
                 when novo_status = 'aprovado' and dispensa then 'Aprovado automaticamente (contrato aprovado): enviado ao financeiro'
                 when atual.status = 'aprovado' then 'Editado após aprovação: voltou para aprovação'
                 when novo_status='aguardando' and atual.status <> 'aguardando' then 'Editado e enviado para aprovação'
                 else 'Editado' end;
    delete from compromisso_rateio where compromisso_id = cid;
    delete from compromisso_parcelas where compromisso_id = cid;
  end if;

  insert into compromisso_rateio (compromisso_id, centro_custo, conta_contabil, valor)
    select cid, x->>'centro_custo', x->>'conta_contabil', round((x->>'valor')::numeric,2) from jsonb_array_elements(p->'rateio') x;
  for r in select * from jsonb_array_elements(p->'parcelas') loop
    i := i + 1;
    insert into compromisso_parcelas (compromisso_id, numero, vencimento, valor) values (cid, i, (r->>'vencimento')::date, round((r->>'valor')::numeric,2));
  end loop;
  insert into compromisso_historico (compromisso_id, por, acao) values (cid, quem, acao);

  -- já estava aprovado e foi editado (contrato aprovado): o status não muda, então avisa o financeiro aqui
  if atual.id is not null and atual.status = 'aprovado' and novo_status = 'aprovado' and dispensa then
    select valor into seg from public.config_privada where chave = 'notificar_pagamentos_segredo';
    perform net.http_post(url := 'https://faabliorzfeaqhqlnogo.supabase.co/functions/v1/notificar-pagamentos',
      body := jsonb_build_object('id', cid, 'evento', 'aprovado'),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', seg), timeout_milliseconds := 60000);
  end if;
  return cid;
end $f$;
