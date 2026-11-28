# Ligar o SBCadastro ao Google Drive (custo zero)

Tempo: ~15 minutos, uma única vez. Não precisa de cartão de crédito.

## Antes de começar

- **Uma conta Google para a loja.** Os **3 PCs têm de entrar com a mesma conta**.
  Os dados ficam no Drive dessa conta. Os 15 GB grátis sobram: 1 000 produtos ocupam menos de 1 MB.
- **O endereço do app:** <https://matheusmoura9301168-netizen.github.io/SBCadastro/>. O Google só aceita o login a partir de um endereço `https://`.
  Aberto como ficheiro (`file://`), o app funciona, mas não sincroniza.

## Passo a passo no Google Cloud Console

1. Entre em <https://console.cloud.google.com> com a conta Google da loja.
2. **Criar projeto**: no topo, clique no seletor de projetos → **Novo projeto** → nome `SBCadastro` → **Criar**.
   Quando perguntar por faturação, **não ative**: a API do Drive é gratuita.
3. **Ativar a API do Drive**: menu ☰ → **APIs e serviços** → **Biblioteca** → procure **Google Drive API** → **Ativar**.
4. **Ecrã de consentimento** (menu ☰ → **Google Auth Platform**, ou "Tela de permissão OAuth"):
   - **Branding**: nome do app `SBCadastro`; e-mail de suporte e e-mail do programador = a conta da loja.
     **Não carregue logótipo.** Com logótipo, o Google exige uma verificação demorada.
   - **Público-alvo (Audience)**: **Externo**. Depois clique em **Publicar app** (passar para "Em produção").
     Como o app só pede a permissão `drive.file` (não sensível), o Google **não** exige verificação.
     *Alternativa:* deixar em "Teste" e adicionar a conta da loja em **Utilizadores de teste**.
   - **Acesso a dados (Data Access)** → **Adicionar ou remover escopos** → marque
     `https://www.googleapis.com/auth/drive.file` ("Ver, editar, criar e excluir apenas os arquivos do Google Drive que você usa com este app") → **Atualizar** → **Guardar**.
5. **Criar o ID do cliente**: **Clientes (Clients)** → **Criar cliente**:
   - Tipo de aplicação: **Aplicação Web**
   - Nome: `SBCadastro Web`
   - **Origens JavaScript autorizadas** → **Adicionar URI**:
     - `https://matheusmoura9301168-netizen.github.io` (**só a origem**: sem `/SBCadastro` e sem barra final)
     - (opcional, para testes no PC do programador) `http://localhost:5173`
   - **URIs de redirecionamento**: deixe vazio.
   - **Criar** → copie o **ID do cliente** (termina em `.apps.googleusercontent.com`).
     O "segredo do cliente" **não é usado**: não o partilhe nem o coloque no app.

## Colocar o ID no app

Escolha uma das opções:

- **Recomendado:** abra `js/config.js`, cole o ID entre as aspas e publique de novo.
  Os 3 PCs passam a usá-lo automaticamente:
  ```js
  window.SBCADASTRO_CLIENT_ID = "1234567890-abc...apps.googleusercontent.com";
  ```
- **Ou**, em cada PC: **Configurações → Google Drive → ID do cliente OAuth** → colar.

## Primeiro uso em cada PC

1. Abra o app pelo endereço publicado. No Chrome/Edge clique em **Instalar** (ícone ⊕ na barra de endereço).
   Fica com ícone na área de trabalho e abre em janela própria.
2. **Configurações → Google Drive → Conectar e sincronizar**. Entre com a **conta da loja** e autorize.
3. Dê um nome ao PC (ex.: "Balcão", "Escritório").

A partir daí:

- **Cada alteração é gravada na hora no PC**, mesmo sem internet.
- **Envio:** cerca de 1 minuto depois da última alteração, e ao fechar ou minimizar a janela.
- **Receção:** as alterações dos outros PCs chegam a cada 3 minutos (configurável) e ao voltar à janela.
- **Ctrl+S** sincroniza na hora.
- **Backups no Drive:** é feita uma cópia por dia em `SBCadastro/Backups`, e o app guarda as últimas 30.
- **Fotos:** ficam em `SBCadastro/Fotos`, com acesso de leitura por link, para as outras contas que usam os dados compartilhados também as verem. Cada PC guarda uma cópia local.

## Dar acesso a outras contas Google

Cada pessoa pode usar a **sua própria conta Google** em vez da conta da loja. Só tem acesso quem você convidar.

**Uma vez, no Google Cloud Console** (projeto SBCadastro):

1. ☰ → **APIs e serviços** → **Biblioteca** → procure **Google Picker API** → **Ativar**.
2. ☰ → **APIs e serviços** → **Credenciais** → **+ Criar credenciais** → **Chave de API**.
3. Clique na chave criada → **Restrições do aplicativo: Sites** → adicione
   `https://matheusmoura9301168-netizen.github.io/*`.
   Em **Restrições de API**, escolha **Restringir chave** → marque só **Google Picker API** → **Salvar**.
4. Cole a chave em `js/config.js` (`window.SBCADASTRO_API_KEY = "..."`) e publique.

**Para cada pessoa nova:**

1. **Dono dos dados:** no Google Drive, botão direito na pasta **SBCadastro** → **Compartilhar** →
   coloque o e-mail da pessoa como **Editor**.
2. **A pessoa:** abre o SBCadastro → **Configurações → Google Drive → Usar dados compartilhados…** →
   entra com a conta dela → no seletor, **Compartilhados comigo → SBCadastro → sbcadastro-dados.json**.

Para **tirar o acesso**, remova a pessoa do compartilhamento da pasta. Na sincronização seguinte, o app dela
avisa que perdeu o acesso.

Quem usa dados compartilhados tem os backups diários na pasta `SBCadastro/Backups` do **próprio** Drive.
Se o app estiver em modo "Teste" no Console, cada conta precisa estar também em **Usuários de teste**.

## Limitação da versão gratuita

O login do Google dura cerca de **1 hora** por sessão. Quando expira, o botão de sincronização na barra lateral
fica dourado com "Entrar no Google Drive": **1 clique** renova o login, e normalmente não é preciso escrever a senha.
Enquanto isso, nada se perde: as alterações ficam no PC e são enviadas no clique seguinte.

## Problemas comuns

| Mensagem | Causa / solução |
|---|---|
| `Error 400: origin_mismatch` / "redirect_uri_mismatch" | O endereço do app não está em **Origens JavaScript autorizadas**, ou tem caminho/barra final. Use só `https://dominio`. |
| "Acesso bloqueado: o app não concluiu a verificação" | O app está em "Teste" e a conta não está em **Utilizadores de teste**. Adicione-a ou publique o app (passo 4). |
| "O navegador bloqueou a janela de login" | Permita pop-ups para o endereço do app (ícone na barra de endereço). |
| Um PC não vê os produtos dos outros | Esse PC entrou com **outra conta Google**. Entre com a conta da loja, ou use **Usar dados compartilhados…** (ver acima). |
| "Sem acesso aos dados compartilhados" | O dono removeu o compartilhamento ou mudou para leitor. Compartilhe de novo como **Editor**, ou desvincule. |
| O seletor não abre / "The API developer key is invalid" | Falta ativar a **Google Picker API**, ou a chave em `js/config.js` está errada ou restrita a outro site. |
