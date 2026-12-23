# Checklist Estrutural das Lojas

Formulário de vistoria estrutural para os supervisores de loja e painel de resultados para a equipe de Facilities.

| Página | Quem usa | Acesso |
|---|---|---|
| `index.html` | Supervisores (link enviado por WhatsApp) | Público, sem login |
| `admin.html` | Administradores (Luiz, William) | E-mail e senha |

- **Hospedagem:** GitHub Pages (gratuito)
- **Banco de dados e fotos:** Supabase (plano gratuito atende)

---

## Passo 1: Criar o projeto no Supabase

1. Acesse **https://supabase.com**, crie uma conta e clique em **New project**.
2. Dê o nome `checklist-lojas`, crie uma senha do banco (guarde-a) e escolha a região **South America (São Paulo)**.
3. Aguarde o projeto ficar pronto (1 a 2 minutos).

## Passo 2: Criar as tabelas, as regras de segurança e a pasta de fotos

1. No menu lateral, abra **SQL Editor** e clique em **New query**.
2. Abra o arquivo `supabase/schema.sql` deste projeto, copie todo o conteúdo e cole no editor.
3. Clique em **Run**. Deve aparecer "Success".

O script faz o seguinte:
- cria a tabela de **lojas**, já com as 59 lojas;
- cria a tabela de **checklists** (as respostas);
- cria a tabela de **administradores**, já com os e-mails do Luiz e do William;
- cria o bucket privado de **fotos**;
- aplica as regras de segurança: o supervisor só consegue **enviar**; ler, alterar e apagar são permitidos apenas aos administradores.

## Passo 3: Criar os logins dos administradores

1. Abra **Authentication → Users → Add user → Create new user**.
2. Informe o e-mail `luiz.ferreira@portalnova.com.br`, uma senha e marque **Auto Confirm User**.
3. Repita para `william.rocha@portalnova.com.br`.
4. Abra **Authentication → Sign In / Providers** (ou **Settings**) e **desative "Allow new users to sign up"**. Assim ninguém consegue criar conta por conta própria.

> Só entra no painel quem tem login **e** está na tabela `admins`. Para incluir outro administrador, crie o usuário (item 2) e adicione o e-mail em **Table Editor → admins**.

Se esquecer a senha, use **"Esqueci minha senha"** na tela de login. Para o link do e-mail funcionar, configure em **Authentication → URL Configuration**:
- em **Site URL**, o endereço do painel, por exemplo `https://SEU-USUARIO.github.io/checklist-lojas/admin.html`;
- em **Redirect URLs**, esse mesmo endereço.

## Passo 4: Ligar o site ao Supabase

1. Abra **Project Settings → API** (ou **API Keys**).
2. Copie a **Project URL** e a chave pública, que pode aparecer como **anon public** ou **publishable**.
3. Abra o arquivo `config.js` deste projeto e substitua os dois valores:

```js
SUPABASE_URL: "https://abcdefghijk.supabase.co",
SUPABASE_ANON_KEY: "eyJhbGciOi...",
```

> A chave pública pode ficar no site, porque as regras de segurança do Passo 2 é que protegem os dados. **Nunca** use a chave `service_role` / `secret` no `config.js`.

## Passo 5: Publicar no GitHub Pages

1. Crie uma conta em **https://github.com** (se ainda não tiver).
2. Clique em **New repository**, use o nome `checklist-lojas` e escolha **Public** (o plano gratuito do Pages exige repositório público). Clique em **Create repository**.
3. Na página do repositório, clique em **uploading an existing file**, arraste **todo o conteúdo** desta pasta (arquivos e pastas) e clique em **Commit changes**.
4. Abra **Settings → Pages**. Em **Source**, escolha **Deploy from a branch**; em **Branch**, escolha `main` e a pasta `/ (root)`. Clique em **Save**.
5. Em 1 a 2 minutos, os links ficam disponíveis:
   - **Supervisores:** `https://SEU-USUARIO.github.io/checklist-lojas/checklist.html` (a página inicial do site é o Facilities Facinho)
   - **Painel:** `https://SEU-USUARIO.github.io/checklist-lojas/admin.html`

> O repositório público mostra o código, mas não os dados. As respostas e as fotos ficam no Supabase, protegidas.

## Passo 6: Testar antes de enviar

1. Abra o link dos supervisores no celular, preencha uma loja de teste e envie.
2. Abra o painel, entre com seu login e confira se a loja aparece em "Concluídas".
3. Para apagar o teste, abra o Supabase em **Table Editor → checklists**, selecione a linha e clique em **Delete**.

---

## Opcional: e-mail de confirmação a cada checklist

Envia um e-mail para Luiz e William com a loja, o supervisor, a nota e a lista de problemas, sempre que chegar um checklist novo. Usa o serviço **Resend** (gratuito até 3.000 e-mails por mês).

1. Crie uma conta em **https://resend.com**.
2. Em **Domains**, adicione `portalnova.com.br` e peça à TI para cadastrar no DNS os registros que o Resend mostrar.
   > Sem domínio verificado, o Resend só envia para o e-mail da própria conta.
3. Em **API Keys**, crie uma chave.
4. No Supabase, abra **Edge Functions → Deploy a new function → Via Editor** e use o nome `notificar-checklist`. Cole o conteúdo de `supabase/functions/notificar-checklist/index.ts`, **desative "Verify JWT"** e clique em **Deploy**.
5. Em **Edge Functions → Secrets**, cadastre:

| Nome | Valor |
|---|---|
| `RESEND_API_KEY` | a chave do Resend |
| `EMAIL_REMETENTE` | `Checklist Lojas <checklist@portalnova.com.br>` |
| `EMAIL_DESTINO` | `luiz.ferreira@portalnova.com.br,william.rocha@portalnova.com.br` |
| `PAINEL_URL` | o link do painel |
| `WEBHOOK_SECRET` | um texto aleatório longo (ex.: gere uma senha de 30 caracteres) |

6. Abra **Database → Webhooks → Create a new hook** e configure:
   - **Nome:** `checklist-recebido`
   - **Tabela:** `checklists`
   - **Evento:** marque **Insert**
   - **Tipo:** **HTTP Request**, método **POST**
   - **URL:** `https://SEU-PROJETO.supabase.co/functions/v1/notificar-checklist`
   - **HTTP Headers:** adicione `x-webhook-secret` com o mesmo valor do `WEBHOOK_SECRET`
7. Envie um checklist de teste e confira se o e-mail chegou.

---

## Manutenção

- **Adicionar, renomear ou desativar loja:** no Supabase, em **Table Editor → lojas**. Para tirar uma loja do formulário sem apagar o histórico, desmarque `ativa`. O nome renomeado é atualizado automaticamente nos checklists já enviados.
- **Alterar perguntas:** edite `assets/checklist.js` (lista `CATS`) e envie o arquivo de novo ao GitHub.
- **Reenvio da mesma loja:** o painel considera sempre o envio mais recente de cada loja. Os anteriores ficam guardados no banco.
- **Exportar:** os botões do painel geram CSV que abre no Excel (separador `;`).

## Estrutura dos arquivos

```
index.html                         formulário do supervisor
admin.html                         login e painel do administrador
config.js                          URL e chave pública do Supabase  ← editar
assets/checklist.js                perguntas e cálculos compartilhados
assets/form.js                     lógica do formulário
assets/admin.js                    lógica do painel
assets/style.css                   visual
assets/vendor/supabase-2.58.0.js   biblioteca do Supabase (local)
supabase/schema.sql                banco, segurança, lojas e admins  ← rodar no SQL Editor
supabase/functions/notificar-checklist/index.ts   e-mail de confirmação (opcional)
```

---

## Atualização 02: plano de ação com status, valores e relatório de gastos

**O que mudou no painel (`admin.html`):**
- **Abas:** Visão geral · Plano de ação · Gastos e relatórios.
- **Plano de ação:** para cada item com problema, você define o **status** (Não iniciado, Agendado, Em andamento, Concluído), o **valor do serviço**, o **prestador** e a **data prevista**. Tudo é salvo automaticamente, com registro de quem alterou e quando. Ao marcar "Concluído", a data de conclusão é gravada sozinha.
- **Conformidade atual:** cada ação concluída passa a contar como item conforme. A tabela "Conformidade por loja e área" e as notas das lojas sobem conforme os serviços são concluídos. A nota original da vistoria continua visível para comparação.
- **Gastos e relatórios:**
  - **Filtros:** loja, área, status, urgência e período (pela data da vistoria ou pela data de conclusão).
  - **Totais:** valor total, gasto (concluído), em execução e a iniciar.
  - **Gráfico de pizza:** agrupa por status, área, urgência, loja ou prestador.
  - **Gráfico de barras:** agrupa por loja, área, status, urgência, prestador ou mês de conclusão.
  - **Medida dos gráficos:** valor em R$ ou quantidade de ações.
  - **Tabelas:** resumo por área e por loja.
  - **Exportação:** relatório em CSV.

**Como instalar a atualização (5 minutos):**
1. No Supabase, abra **SQL Editor → New query**, cole o conteúdo de `supabase/migracao-02-plano-de-acao.sql` e clique em **Run**. O script não apaga nenhum dado.
2. No GitHub, abra o repositório `checklist-lojas` → **Add file → Upload files** e envie estes arquivos, mantendo as pastas:
   - `admin.html`
   - `assets/admin.js`
   - `assets/style.css`
   - `assets/vendor/chart-4.4.4.umd.js` (novo)
   - `supabase/schema.sql` e `supabase/migracao-02-plano-de-acao.sql` (só para manter o histórico)
3. Clique em **Commit changes**, espere 1 a 2 minutos e recarregue o painel com **Ctrl+F5**.

> Não envie o `config.js` de novo se o seu já estiver preenchido. Ele não mudou.

---

## Atualização 03: controle de contratos de locação (`contratos.html`)

Página nova, com o mesmo login do painel do checklist. Os dois painéis têm um link um para o outro no topo.

**Abas:**
- **Contratos:**
  - Painel com contratos vigentes e quantos vencem em até 6 meses, em até 12 meses e já venceram.
  - Lista dos vencidos e dos que vencem nos próximos 60 dias.
  - Lista completa, com busca e filtros.
  - Botão **Novo contrato**: loja, tempo de contrato e garantia vêm do cadastro; o locador é preenchido na hora; também tem valor da garantia (caução), status, locação, condomínio, IPTU, outros tributos, reajuste, observação e PDF do contrato.
  - Ao clicar num contrato, abrem as abas **Dados** e **Aditivo**. Ao registrar um aditivo (novo valor, novo prazo, nova data de vencimento e PDF), o contrato é atualizado e o histórico fica guardado.
- **Cadastro:**
  - **Lojas:** endereço campo a campo, com busca por CEP; regional; nova fachada e logo interna (Sim/Não); foto com data de inserção.
  - **Garantias** e **Tempo de contrato:** editáveis.
- **Minutas padrão:**
  - Envie o seu modelo em Word (.docx) com os campos entre chaves, como `{LOCADOR_NOME}`.
  - Escolha um contrato ou uma loja para preencher os campos automaticamente, edite o que quiser e gere a minuta pronta (.docx).
  - Valor por extenso e data por extenso já saem prontos.
- **Relatórios:**
  - **Filtros:** regional, UF, cidade, status, garantia, prazo, índice, padrão visual e período de vencimento.
  - **Totais:** custo mensal e anual, aluguel médio e caução.
  - **Gráficos:** pizza e barras configuráveis.
  - **Exportação:** CSV.

### Como instalar

1. **Banco:** no Supabase, abra **SQL Editor → New query**, cole `supabase/migracao-03-contratos.sql` e clique em **Run**. O script não apaga dados.
2. **Site:** no GitHub, abra **Add file → Upload files** e envie o conteúdo da pasta da atualização, mantendo as pastas. Clique em **Commit changes**.
3. Abra `https://SEU-USUARIO.github.io/checklist-lojas/contratos.html` e entre com o seu login.

### Como preparar uma minuta padrão no Word

Troque os dados variáveis do seu contrato por campos entre chaves, em maiúsculas e sem espaços. Exemplo:

> LOCADOR: **{LOCADOR_NOME}**, inscrito no CPF/CNPJ sob nº {LOCADOR_DOCUMENTO}, … aluguel mensal de R$ {VALOR_LOCACAO} ({VALOR_LOCACAO_EXTENSO}) …

**Campos preenchidos automaticamente:**
- **Loja:** `{LOJA}`, `{LOJA_ENDERECO}`, `{LOJA_LOGRADOURO}`, `{LOJA_NUMERO}`, `{LOJA_COMPLEMENTO}`, `{LOJA_BAIRRO}`, `{LOJA_CIDADE}`, `{LOJA_UF}`, `{LOJA_CEP}`
- **Locador:** `{LOCADOR_NOME}`, `{LOCADOR_TIPO}`, `{LOCADOR_DOCUMENTO}`, `{LOCADOR_RG}`, `{LOCADOR_REPRESENTANTE}`, `{LOCADOR_EMAIL}`, `{LOCADOR_TELEFONE}`, `{LOCADOR_ENDERECO}`, `{LOCADOR_BANCO}`, `{LOCADOR_AGENCIA}`, `{LOCADOR_CONTA}`, `{LOCADOR_PIX}`
- **Contrato:** `{PRAZO}`, `{PRAZO_MESES}`, `{DATA_INICIO}`, `{DATA_FIM}`, `{VALOR_LOCACAO}`, `{VALOR_LOCACAO_EXTENSO}`, `{VALOR_CONDOMINIO}`, `{VALOR_IPTU}`, `{OUTROS_TRIBUTOS}`, `{GARANTIA}`, `{VALOR_GARANTIA}`, `{VALOR_GARANTIA_EXTENSO}`, `{INDICE_REAJUSTE}`, `{MULTA_RESCISORIA}`, `{DATA_HOJE}`, `{DATA_HOJE_EXTENSO}`

Qualquer outro campo que você criar (ex.: `{TESTEMUNHA_1}`) aparece em branco para preencher na hora. O arquivo `exemplo-modelo-minuta.docx` mostra todos os campos em uso.

### Alerta de vencimento por e-mail (60 dias antes)

Todo dia às 8h, o sistema verifica os contratos que entraram na janela de 60 dias e envia **um e-mail** para Luiz e William com a lista. Cada contrato é avisado uma vez por data de vencimento; se um aditivo mudar o vencimento, ele volta a ser monitorado.

1. **Resend:** siga os itens 1 a 3 da seção "Opcional: e-mail de confirmação" (conta, domínio verificado pela TI e chave da API).
2. **Função:** no Supabase, abra **Edge Functions → Deploy a new function → Via Editor**. Use o nome `alerta-vencimentos`, cole `supabase/functions/alerta-vencimentos/index.ts`, **desative "Verify JWT"** e clique em **Deploy**.
3. **Secrets**, em **Edge Functions → Secrets** (os já criados para o checklist valem para as duas funções):

| Nome | Valor |
|---|---|
| `RESEND_API_KEY` | a chave do Resend |
| `EMAIL_REMETENTE` | `Contratos Facilities <contratos@portalnova.com.br>` |
| `EMAIL_DESTINO` | `luiz.ferreira@portalnova.com.br,william.rocha@portalnova.com.br` |
| `CRON_SECRET` | um texto aleatório longo (ex.: gere uma senha de 30 caracteres) |
| `CONTRATOS_URL` | o link da página `contratos.html` |

4. **Agendamento:**
   1. Abra `supabase/agendar-alerta-vencimentos.sql`.
   2. Troque `TROQUE_PELO_CRON_SECRET` pelo mesmo valor do `CRON_SECRET`.
   3. Rode o script no **SQL Editor**.
   4. Para conferir, abra **Integrations → Cron** (ou **Database → Cron Jobs**). O job `alerta-vencimentos-diario` deve aparecer na lista.

---

## Atualização 04: novos campos no cadastro de lojas

Campos novos na ficha da loja (aba **Cadastro → Lojas** em `contratos.html`):
- **Cód. Help!** e **CNPJ**, preenchidos manualmente. O CNPJ ganha pontuação sozinho enquanto você digita.
- **Origem**, com as opções Repasse CB, Repasse Franqueado e Loja Nova.
- **Data de abertura**.

Eles também aparecem:
- **na lista de lojas:** origem e data de abertura; a busca encontra lojas pelo código ou pelo CNPJ;
- **no detalhe do contrato;**
- **nos Relatórios:** filtro e gráficos por origem, e as colunas na exportação;
- **nas minutas:** `{LOJA_CNPJ}`, `{LOJA_CODIGO_HELP}`, `{LOJA_ORIGEM}` e `{LOJA_DATA_ABERTURA}`.

**Instalar:**
1. Rode `supabase/migracao-04-lojas-dados.sql` no SQL Editor do Supabase.
2. Envie `assets/contratos.js` ao GitHub, na pasta `assets`.

---

## Atualização 05: padrão visual das lojas nos relatórios

Na aba **Relatórios** de `contratos.html`, entrou a seção **Padrão visual das lojas**. Ela conta **lojas** (não contratos) e respeita os filtros de regional, UF, cidade, origem, fachada e logo:
- **Totais:** novo padrão completo (nova fachada e logo interna), nova fachada, logo interna e lojas sem informação.
- **Gráficos de pizza:** um de **Fachada** e um de **Logo interna**.
- **Tabela por regional:** quantidade e percentual de cada item.
- **Lojas fora do novo padrão:** lista com o que falta em cada uma, com exportação em CSV.

**Instalar:** envie `assets/contratos.js` e `assets/style.css` ao GitHub. Não há mudança no banco.

---

## Atualização 06: locatário no contrato e titularidade nos relatórios

**No contrato,** em **Novo contrato** / **Editar**, entrou a seção **Locatário (titular do contrato)**:
- **Titularidade:** NOVAR, Pessoa física (sócio) ou Outra empresa do grupo.
- **Nome / Razão social**, **CPF / CNPJ** (com pontuação automática) e **Endereço completo**.

O locatário aparece no detalhe do contrato e na lista de contratos. Nas minutas, os campos são `{LOCATARIO_NOME}`, `{LOCATARIO_DOCUMENTO}`, `{LOCATARIO_ENDERECO}` e `{LOCATARIO_TIPO}`.

**Nos Relatórios:**
- **Seção "Titularidade dos contratos":** quantos contratos estão em nome da NOVAR, de sócio (PF) e de outra empresa do grupo, com o custo mensal de cada grupo; e quantos locadores são pessoa física ou pessoa jurídica. Tem gráficos de pizza e tabelas.
- **Filtros novos:** **Locatário (titular)** e **Locador** (pessoa física ou jurídica).
- **Gráficos de Distribuição e Comparativo:** também agrupam por locatário e por tipo de locador.
- **Exportação CSV:** inclui os dados do locatário.

**Instalar:**
1. Rode `supabase/migracao-06-locatario.sql` no SQL Editor do Supabase.
2. Envie `assets/contratos.js` ao GitHub.

---

## Atualização 07: mensagens de erro mais claras

Quando algo impede o salvamento de um contrato, aditivo ou loja, a página agora explica o motivo. Por exemplo: um campo que ainda não existe no banco, a sessão expirada, um arquivo grande demais ou um tipo de arquivo não aceito. Antes, ela mostrava só "verifique a internet".

**Instalar:** envie `assets/contratos.js` ao GitHub.

---

## Atualização 08: aprovação de pagamentos (`pagamentos.html`)

Sistema de compromissos de pagamento com esteira de aprovação, orçamento e dashboard. Cada pessoa vê uma tela diferente, conforme o perfil:

| Perfil | Quem | O que vê e faz |
|---|---|---|
| Administrador | luiz.ferreira@portalnova.com.br | Todos os compromissos (lança, edita, exclui, marca parcelas como pagas), esteira (só acompanha), cadastros, orçamento, análise de orçamento e dashboard |
| Lançador | willian.rocha@portalnova.com.br | Só os próprios compromissos (lança, edita enquanto não aprovado, envia) e fornecedores (consulta e cadastra) |
| Aprovadora | mariana@portalnova.com.br | Esteira de aprovação: aprova, devolve ou reprova (com motivo), um a um ou em lote; consulta os demais compromissos |

As regras são travadas no banco: mesmo que alguém tente acessar por fora da tela, o Supabase só entrega o que o perfil permite.

**Compromisso:**
- **Campos:** fornecedor, descrição, nº da NF, valor total, forma de pagamento.
- **Rateio:** cada linha tem centro de custo + conta contábil + valor, e a soma precisa bater com o total.
- **Datas de pagamento:** uma ou várias parcelas, também somando o total.
- **Anexos:** NF/recibo, boleto e fotos de antes e depois, todos opcionais.
- **Status:** Rascunho → Aguardando aprovação → Aprovado → Pago, mais Devolvido para ajuste e Reprovado.
- **Proteções:** se você editar algo já aprovado, volta para aprovação; NF repetida do mesmo fornecedor gera alerta; tudo fica no histórico.

**Cadastros:**
- **Centros de custo:** 254 itens, da planilha do financeiro.
- **Contas contábeis:** só despesas operacionais (05) e investimentos (08).
- Só os itens de último nível ("Lançável") aparecem no lançamento.
- **Fornecedores:** com validação de CPF/CNPJ, dados bancários, PIX e cartão CNPJ/RG.

**Orçamento e análise:**
- **Orçamento:** por conta contábil e mês, no geral ou por centro de custo. Dá para colar do Excel.
- **Realizado:** pelo **regime de caixa**, ou seja, cada parcela entra no mês do pagamento, rateada proporcionalmente.

**Ainda não incluído:**
- arquivo de importação no layout do financeiro: depende da planilha base do financeiro.

### Como instalar

1. **Banco**, no Supabase, em **SQL Editor**:
   1. rode `supabase/migracao-07-pagamentos.sql`;
   2. depois rode `supabase/migracao-07b-plano-de-contas.sql`, que carrega os centros de custo e as contas.
2. **Login da Mariana:** em **Authentication → Users → Add user**, crie `mariana@portalnova.com.br` com senha provisória e **Auto Confirm User** marcado. Você e o Willian já têm login.
3. **Site:** abra `https://lulaferreira.github.io/checklist-lojas/pagamentos.html`.

**Para mudar quem tem acesso:** use a tabela `pg_perfis` (Table Editor). O campo `papel` aceita `admin`, `lancador` ou `aprovador`.

**Centros de custo para confirmar:** a planilha do financeiro tem dois códigos usados duas vezes, 02.01.04 (ASG / PORTAL MATRIZ GERAL) e 02.01.07 (SRCOB / QUALIDADE). Foi carregado o primeiro nome de cada um, com aviso na observação.

---

## Atualização 09: planilha de rateio para o financeiro

No detalhe de cada compromisso (para o administrador e a aprovadora, em qualquer status depois do rascunho), o botão **Baixar planilha de rateio (Excel)** gera o arquivo no **modelo de importação do financeiro**:
- **Abas:** RATEIOS, PLANOS DE CONTAS e CENTROS DE CUSTO, igual ao modelo original.
- **Conteúdo:** a aba RATEIOS vem preenchida com uma linha por item do rateio: plano de contas, centro de custo e valor.
- **Textos:** são copiados exatamente das listas do próprio modelo (ex.: `05.01.00.019 - MANUTENÇÃO DO IMÓVEL / LIMPEZA`), para o sistema do financeiro reconhecer na importação.

O modelo usado fica em `assets/modelo-importacao-rateio.xlsx`. Se o financeiro mudar o modelo ou as listas, substitua esse arquivo pelo novo com o mesmo nome.

Essa mesma planilha vai anexada automaticamente ao e-mail que o financeiro recebe em cada compromisso aprovado (veja a Atualização 10).

---

## Atualização 10: e-mails automáticos dos pagamentos (Microsoft 365)

Os e-mails saem da conta **facilities@portalnova.com.br**, pela própria Microsoft 365 da empresa. Não é preciso a senha da caixa e não há mudança no DNS. As mensagens ficam em **Itens Enviados** do facilities@.

| Quando | Quem recebe | Conteúdo |
|---|---|---|
| Compromisso enviado para aprovação | Aprovadora (papel `aprovador` em `pg_perfis`) | Resumo, parcelas, rateio e link do sistema |
| Compromisso aprovado | Financeiro, com cópia para quem lançou | Dados bancários/PIX, parcelas, rateio, planilha de importação, NF e boleto anexados |
| Devolvido ou reprovado | Quem lançou | Motivo |

- **Histórico:** cada envio, ou falha de envio, aparece no histórico do compromisso como "sistema (e-mail)".
- **Anexos grandes:** acima de cerca de 3 MB, a NF ou o boleto vão como link de download válido por 30 dias.
- **Sem bloqueio:** se o e-mail falhar, o lançamento ou a aprovação acontecem normalmente.

**Peças:**
- `supabase/migracao-08-emails-pagamentos.sql`: gatilho no banco que chama o serviço quando o status muda (já aplicado).
- `supabase/functions/notificar-pagamentos/`: serviço que monta e envia o e-mail (já publicado, sem "Verify JWT").

**Configuração na Microsoft (uma vez, com conta de administrador):**
1. Em **entra.microsoft.com → Aplicativos → Registros de aplicativo → Novo registro**, crie "Portal - E-mails de pagamentos" (somente contas desta organização).
2. **Não** dê o Mail.Send pelo Entra. A permissão de envio é dada só pelo Exchange, travada no facilities@, com os comandos de PowerShell abaixo.
3. Em **Certificados e segredos → Novo segredo do cliente**, copie o **Valor**, que aparece uma vez só.
4. Anote também o **ID do diretório (tenant)** e o **ID do aplicativo (cliente)**, que ficam na página "Visão geral".

**No Supabase**, em **Edge Functions → Secrets**, cadastre:

| Nome | Valor |
|---|---|
| `MS_TENANT_ID` | ID do diretório (tenant) |
| `MS_CLIENT_ID` | ID do aplicativo (cliente) |
| `MS_CLIENT_SECRET` | valor do segredo do cliente |
| `EMAIL_FINANCEIRO` | opcional, padrão `financeiro@portalnova.com.br`; separe vários por vírgula |
| `PAGAMENTOS_REMETENTE` | opcional, padrão `facilities@portalnova.com.br` |

**Situação atual (17/12/2026): configurado e testado.**
- **Aplicativo:** "Portal - Facilities(pagamento)", com ID do aplicativo `b8575121-76f3-42e9-9bc0-7fa607ffe14e`.
- **Supabase:** os secrets `MS_TENANT_ID`, `MS_CLIENT_ID` e `MS_CLIENT_SECRET` estão cadastrados.
- **Trava no facilities@:** está feita no Exchange (RBAC para aplicativos), com o escopo "Somente facilities" e a função "Application Mail.Send". O teste `Test-ServicePrincipalAuthorization` deu InScope = True para facilities@.
- **Permissão aberta removida:** o Mail.Send foi revogado e removido das Permissões de APIs do Entra. Ficou só o User.Read. **Não adicione o Mail.Send de volta no Entra**: ele libera o envio como qualquer pessoa da empresa e anula a trava.

Comandos usados (PowerShell do Exchange Online, conta com Administrador do Exchange):
```powershell
Connect-ExchangeOnline -UserPrincipalName admin@portalnova.com.br
New-ServicePrincipal -AppId b8575121-76f3-42e9-9bc0-7fa607ffe14e -ObjectId 4b3fd352-bcde-4f79-b6c6-7b664767d7fd -DisplayName "Portal - Facilities(pagamento)"
New-ManagementScope -Name "Somente facilities" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'facilities@portalnova.com.br'"
New-ManagementRoleAssignment -App b8575121-76f3-42e9-9bc0-7fa607ffe14e -Role "Application Mail.Send" -CustomResourceScope "Somente facilities"
Test-ServicePrincipalAuthorization -Identity b8575121-76f3-42e9-9bc0-7fa607ffe14e -Resource facilities@portalnova.com.br
```
**Para trocar o remetente** por outra caixa: rode `Set-ManagementScope "Somente facilities" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'novo@portalnova.com.br'"` e mude o secret `PAGAMENTOS_REMETENTE` no Supabase.

**O segredo do cliente vence**, no prazo escolhido ao criar. Antes do vencimento, gere um novo e troque o `MS_CLIENT_SECRET`.

---

## Atualização 11: identidade visual Portal e nova esteira de aprovação

- **Cores da marca** no sistema de pagamentos: grafite-marinho #1A2332, laranja #F15A2A e vermelho #BE1119, com o logo no cabeçalho e na tela de login. Ficam em `assets/pagamentos-tema.css`, que só a página `pagamentos.html` usa (o checklist e os contratos continuam como estavam).
- **Logos:** `assets/logo-portal.png` (original, fundo transparente) e `assets/logo-portal-branco.png` (texto em branco, para fundo escuro).
- **Esteira de aprovação em tabela:** seleção, Nº, data de lançamento, descrição, conta contábil, valor, vencimento (com "vencido" em vermelho), status e lançado por. A caixa do cabeçalho seleciona todos para aprovar em lote. O que é aprovado sai da esteira e continua em Compromissos / Consultar compromissos. A aba mostra o número de pendentes.

---

## Atualização 12: identidade visual Portal no checklist e nos contratos

O formulário dos supervisores (`index.html`), o painel do checklist (`admin.html`) e os contratos (`contratos.html`) passam a usar o mesmo visual do sistema de pagamentos: cabeçalho grafite com o logo, abas no cabeçalho e botões em laranja. O estilo fica em `assets/tema-portal.css` (antes `pagamentos-tema.css`), compartilhado pelas quatro páginas. Não há mudança no banco.

---

## Atualização 13: Facilities Facinho (página inicial) e manual de marca

- **Página inicial (`index.html`) = Facilities Facinho**, a porta de entrada dos sistemas do setor: cartões para o checklist (sem login), painel do checklist, contratos e pagamentos, com os números do momento (checklists em 30 dias e ações em andamento; contratos vencendo em 60 dias e vencidos; pagamentos aguardando, valor na esteira e vencidos). Cada pessoa vê só os sistemas a que tem acesso. O login é o mesmo dos sistemas.
- **O formulário dos supervisores mudou de endereço:** agora é `checklist.html`.
- **Manual de marca aplicado em todas as páginas:** azul Portal #11192C, laranja Portal #EA572D, fonte Montserrat. O logo do cabeçalho de cada sistema e o botão "Início" voltam para a página inicial.
- Arquivos novos: `assets/inicio.js`, `assets/inicio.css`, `assets/logo-facilities-facinho.png`, `assets/icone-portal.png`.

---

## Atualização 14: importação de lançamento por planilha

Na aba **Compromissos** (administrador e lançador):
- **Baixar modelo de importação:** gera um .xlsx com as listas atuais de fornecedores, centros de custo e contas (só os liberados para lançamento) e formas de pagamento, com seleção por lista. Um lançamento por planilha: dados do pagamento, datas de pagamento e até 500 linhas de rateio (valor ou %).
- **Importar planilha:** confere fornecedor, centros de custo, contas, valores e datas. Se houver erro, nada é lançado e aparece a lista do que corrigir (com o número da linha). Se estiver certo, abre o formulário de novo compromisso já preenchido para conferir, anexar NF/boleto e enviar para aprovação.

---

## Atualização 15: Gestão de atividades e painel inicial por perfil

- **`atividades.html`** (exclusivo Luiz e Willian, tabela `atv_membros`): lista com Nº, responsável, tipo, atividade, loja, prioridade, status e prazo; indicadores (abertas, atrasadas, vencem em 7 dias, concluídas no mês); filtros; tarefa aberta com subtarefas e linha do tempo de andamentos (texto, fotos e arquivos no bucket `atividades`). Status: A fazer, Em andamento, Aguardando terceiro, Aguardando validação, Concluída, Cancelada. Só o gestor (Luiz) conclui, cancela, reabre e exclui; a data de conclusão é preenchida sozinha.
- **Banco:** `supabase/migracao-09-atividades.sql` (já aplicada). Histórico automático de status, prazo e responsável.
- **E-mails** (Edge Function `notificar-atividades`, conta facilities@): atividade nova para o responsável; pedido de validação para o Luiz; validada ou devolvida para o responsável.
- **Facilities Facinho:** cada pessoa vê só os cartões que lhe competem. Mariana e Luiza: só pagamentos. Luiz e Willian: checklist, painel, contratos, pagamentos e atividades.

---

## Atualização 16: técnicos e ordens de serviço do plano de ação

- **Aba Técnicos** no painel do checklist: cadastro (nome, celular, região, ativo), "Enviar link" pelo WhatsApp, "Copiar link" e "Gerar novo link" (desativa o anterior).
- **Plano de ação → coluna Técnico:** "Direcionar" cria a ordem de serviço (técnico, prazo, orientação) e abre o WhatsApp com a mensagem pronta. Situações: enviado, visualizado, problema reportado, aguardando conferência, devolvido, aprovado, cancelado. Na conferência o administrador ajusta o valor e aprova (o item vira "Concluído" com o valor e o técnico como prestador) ou devolve com motivo.
- **Painel do técnico (`tecnico.html#t=...`)**, sem login: link pessoal + PIN (4 últimos dígitos do celular, pedido uma vez por aparelho; 8 erros bloqueiam por 30 min). Lista "Meus serviços", detalhe com fotos da vistoria e endereço, concluir (fotos + valor + observação) e reportar problema.
- **Banco:** `supabase/migracao-10-tecnicos.sql` (tabelas `tecnicos`, `os_tecnico`, bucket `servicos`). **Edge Function `tecnico`** valida o acesso e envia e-mail (facilities@) para Luiz e Willian quando o técnico visualiza, reporta problema ou conclui.

---

## Atualização 17: faturamento dos serviços de técnicos (checklist → pagamentos)

- **Aba "A faturar"** no painel do checklist: serviços de técnicos aprovados e ainda não faturados, agrupados por técnico. "Gerar compromisso" cria um **rascunho** no sistema de pagamentos: fornecedor = técnico, rateio por centro de custo da loja (`lojas.centro_custo`), conta 05.01.00.019, fotos de antes e depois copiadas como anexos, descrição com a descrição dos centros de custo (padrão do financeiro), vencimento provisório em 10 dias. O botão "Abrir no pagamentos" abre o rascunho para conferir, informar NF/vencimento e enviar para aprovação (`pagamentos.html?editar=ID`).
- Item faturado fica ligado ao compromisso (`os_tecnico.compromisso_id`); se o compromisso for reprovado ou excluído, volta para "A faturar". O painel do técnico mostra a situação do pagamento.
- Cada técnico tem um pré-cadastro de fornecedor (`tecnicos.fornecedor_id`); CPF/CNPJ e PIX/dados bancários são completados em Pagamentos → Cadastros.
- Banco: `supabase/migracao-11-faturamento-tecnicos.sql`.

---

## Atualização 18: contador de ocorrências atendidas

Aba **Gastos e relatórios** do painel do checklist ganhou o bloco **"Ocorrências atendidas"**: ocorrências solucionadas (itens concluídos em todos os checklists, inclusive vistorias antigas), em aberto (vistoria mais recente de cada loja), índice de atendimento, solucionadas via técnicos, e tabelas por regional (`lojas.regional`) e por loja com barras. Respeita os filtros de loja, área e urgência; "De/Até" conta as solucionadas pela data de conclusão.

---

## Atualização 19: filtros nos pagamentos, nova ordem das abas e módulo Orçamento

- **Pagamentos:** abas na ordem Cadastro · Compromissos · Esteira de aprovação · Dashboard (abre em Compromissos). Filtros de período (lançamento ou vencimento), regional, loja (pelo centro de custo da loja no rateio) e fornecedor em Compromissos, Consultar compromissos e Esteira. Dashboard sem o quadro "Por fornecedor".
- **Módulo Orçamento (`orcamento.html`, só administrador):** abas Orçamento (cadastro), Análise de orçamento e Dashboard (orçado x realizado por grupo de conta, por regional e maiores estouros). O realizado vem dos compromissos aprovados/pagos (regime de caixa). Reaproveita `assets/pagamentos.js` com `window.MODULO = "orcamento"`. Cartão próprio no Facilities Facinho.
