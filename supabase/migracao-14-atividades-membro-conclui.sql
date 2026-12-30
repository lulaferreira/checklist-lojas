-- Migração 14: o membro (Willian) também pode marcar "Concluída"; o gestor (Luiz) recebe e-mail
-- a cada atualização do membro: mudança de status, andamento registrado e conclusão.
-- Cancelar e reabrir continuam só com o gestor.

create or replace function public.atv_antes() returns trigger language plpgsql security definer set search_path = public as $f$
begin
  if tg_op = 'INSERT' then
    new.criado_por := coalesce(auth.jwt()->>'email', new.criado_por);
    if new.status = 'cancelada' and coalesce(public.atv_papel(),'') <> 'gestor' then raise exception 'SO_GESTOR_CANCELA'; end if;
  else
    new.numero := old.numero; new.criado_por := old.criado_por; new.criado_em := old.criado_em;
    if new.status is distinct from old.status and (new.status = 'cancelada' or old.status in ('concluida','cancelada'))
       and coalesce(public.atv_papel(),'') <> 'gestor' then
      raise exception 'SO_GESTOR_CONCLUI';
    end if;
  end if;
  new.concluida_em := case when new.status = 'concluida' then coalesce(case when tg_op='UPDATE' then old.concluida_em end, current_date) else null end;
  new.atualizado_em := now();
  return new;
end $f$;

create or replace function public.atv_avisar(aid uuid, ev text, quem text, txt text default null, nanexos int default 0) returns void
language plpgsql security definer set search_path = public as $f$
declare seg text;
begin
  select valor into seg from config_privada where chave = 'notificar_atividades_segredo';
  perform net.http_post(url := 'https://faabliorzfeaqhqlnogo.supabase.co/functions/v1/notificar-atividades',
    body := jsonb_build_object('id', aid, 'evento', ev, 'por', quem, 'texto', txt, 'anexos', nanexos),
    headers := jsonb_build_object('Content-Type','application/json','x-webhook-secret', seg), timeout_milliseconds := 30000);
exception when others then raise warning 'notificar-atividades: %', sqlerrm;
end $f$;
revoke all on function public.atv_avisar(uuid, text, text, text, int) from public, anon, authenticated;

create or replace function public.atv_depois() returns trigger language plpgsql security definer set search_path = public as $f$
declare quem text := coalesce(auth.jwt()->>'email', 'sistema'); ev text; txt text;
  membro boolean := coalesce(public.atv_papel(),'') = 'membro';
  rot jsonb := '{"a_fazer":"A fazer","em_andamento":"Em andamento","aguardando_terceiro":"Aguardando terceiro","aguardando_validacao":"Aguardando validação","concluida":"Concluída","cancelada":"Cancelada"}';
begin
  if tg_op = 'INSERT' then
    insert into atividade_eventos (atividade_id, por, tipo, texto) values (new.id, quem, 'sistema', 'criou a atividade' || case when new.responsavel <> quem then ' para ' || atv_nome(new.responsavel) else '' end);
    if new.responsavel <> quem then ev := 'nova'; end if;
  else
    if new.status is distinct from old.status then
      insert into atividade_eventos (atividade_id, por, tipo, texto) values (new.id, quem, 'sistema', 'mudou o status para ' || (rot->>new.status));
      if new.status = 'aguardando_validacao' then ev := 'validacao';
      elsif membro and new.status = 'concluida' then ev := 'concluida';
      elsif membro then ev := 'atualizacao'; txt := 'Status alterado de "' || (rot->>old.status) || '" para "' || (rot->>new.status) || '".';
      end if;
      if new.status in ('concluida','em_andamento') and old.status = 'aguardando_validacao' and new.responsavel <> quem and not membro then
        ev := case when new.status='concluida' then 'validada' else 'retornada' end; end if;
    end if;
    if new.responsavel is distinct from old.responsavel then
      insert into atividade_eventos (atividade_id, por, tipo, texto) values (new.id, quem, 'sistema', 'passou a atividade para ' || atv_nome(new.responsavel));
      if new.responsavel <> quem then ev := 'nova'; end if;
    end if;
    if new.prazo is distinct from old.prazo then
      insert into atividade_eventos (atividade_id, por, tipo, texto) values (new.id, quem, 'sistema', 'alterou o prazo para ' || coalesce(to_char(new.prazo,'DD/MM/YYYY'),'sem prazo'));
    end if;
  end if;
  if ev is not null then perform public.atv_avisar(new.id, ev, quem, txt); end if;
  return new;
end $f$;

-- andamento registrado pelo membro -> e-mail ao gestor
create or replace function public.atve_depois() returns trigger language plpgsql security definer set search_path = public as $f$
begin
  if new.tipo = 'nota' and coalesce(public.atv_papel(),'') = 'membro' then
    perform public.atv_avisar(new.atividade_id, 'atualizacao', new.por, nullif(trim(coalesce(new.texto,'')),''), coalesce(array_length(new.anexos,1),0));
  end if;
  return new;
end $f$;
drop trigger if exists atividade_eventos_depois on public.atividade_eventos;
create trigger atividade_eventos_depois after insert on public.atividade_eventos for each row execute function public.atve_depois();
