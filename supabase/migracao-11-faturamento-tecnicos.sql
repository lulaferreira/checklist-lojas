-- =====================================================================
--  Atualização 11 — Faturamento dos serviços de técnicos (checklist → pagamentos)
--  (já aplicada no projeto em 23/12/2026)
-- =====================================================================
alter table public.tecnicos add column if not exists fornecedor_id uuid references public.fornecedores(id);
alter table public.os_tecnico add column if not exists compromisso_id uuid references public.compromissos(id) on delete set null;
create index if not exists os_tecnico_comp on public.os_tecnico(compromisso_id);
alter table public.lojas add column if not exists centro_custo text references public.centros_custo(codigo);

-- Pré-cadastro de fornecedor para cada técnico (CPF/CNPJ e dados bancários completados depois)
insert into public.fornecedores (nome, tipo, ativo)
select t.nome, 'PF', true from public.tecnicos t
where t.fornecedor_id is null and not exists (select 1 from public.fornecedores f where upper(f.nome) = upper(t.nome));
update public.tecnicos t set fornecedor_id = f.id from public.fornecedores f where t.fornecedor_id is null and upper(f.nome) = upper(t.nome);

-- Centro de custo de cada loja (pelo nome; 6 ajustadas manualmente)
update public.lojas l set centro_custo = c.codigo
from public.centros_custo c
where l.centro_custo is null and c.analitico and c.ativo
  and upper(regexp_replace(translate(c.descricao,'ÁÀÂÃÉÊÍÓÔÕÚÇáàâãéêíóôõúç','AAAAEEIOOOUCaaaaeeiooouc'), '\s+', ' ', 'g'))
    = upper(regexp_replace(translate(l.nome,'ÁÀÂÃÉÊÍÓÔÕÚÇáàâãéêíóôõúç','AAAAEEIOOOUCaaaaeeiooouc'), '\s+', ' ', 'g'));
update public.lojas set centro_custo = v.cc from (values ('HELP BARRO PRETO','03.03.04.02'),('HELP FLORESTA','03.03.04.03'),
  ('HELP SANTO AMARO - SCHMIDT','03.03.03.09'),('HELP SANTO ANDRÉ NAÇÕES','03.03.03.57'),('HELP VILA LINDA','03.03.03.59'),
  ('HELP SALVADOR - MIGUEL CALMON','03.03.02.16')) v(n,cc) where lojas.nome = v.n and lojas.centro_custo is null;
