---
description: Começa um projeto (novo, ou que ainda não tem registro): o plano, o CLAUDE.md e o ícone
argument-hint: [nome do projeto ou observação]
disable-model-invocation: true
allowed-tools: Bash(git rev-parse *) Bash(git status *) Bash(git log *) Bash(pwd) Bash(date *) Bash(/bin/ls *)
---

O usuário está começando um projeto, ou trazendo para o jeito dele de trabalhar um projeto que já existe sem registro. Deixe-o pronto para as próximas sessões (`/go` no começo de cada uma, `/end` no fim): um plano com "Onde paramos", um `CLAUDE.md` curto e verdadeiro. Não escreva o código do app aqui: isso é o passo seguinte, com plano.

Observação do usuário (pode estar vazia): $ARGUMENTS

Pasta do projeto: !`git rev-parse --show-toplevel 2>/dev/null || pwd`

Data de hoje: !`date +%F`

O que há na pasta: !`/bin/ls -A 2>/dev/null | head -40`

Últimos commits: !`git log --oneline -5 2>/dev/null`

O que está sem commit: !`git status --short 2>/dev/null | head -20`

## Passos, nesta ordem

1. **De onde o projeto parte.** Pelo que há na pasta, é um destes três casos; diga qual numa frase antes de seguir:
   - **Novo:** pasta vazia ou quase. Siga as instruções do usuário sobre onde cada tipo de projeto fica; se a pasta atual não é o lugar certo, pergunte antes de criar outra.
   - **Existe, sem registro:** há código, mas falta o `PLANO.md` ou o `CLAUDE.md`. Leia só o necessário para descrevê-lo (o README, o manifesto de dependências, a árvore de pastas, os scripts): não leia o projeto inteiro.
   - **Já tem tudo** (plano com "Onde paramos" e `CLAUDE.md`): não refaça nada. Diga que é caso de `/go` e pare.

2. **Pergunte o mínimo, de uma vez.** Só o que não dá para tirar da pasta nem da observação: o nome, o que é em uma frase e para quem, o tipo (site, app, extensão…) e se vai para alguma loja. Não pergunte o que as instruções do usuário já respondem (idioma, onde fica, servidor local).

3. **O registro no código.** Crie o que falta, sem sobrescrever o que existe:
   - `PLANO.md`: as decisões já tomadas (uma tabela curta), um **"Onde paramos"** com a data de hoje (o que existe, o próximo passo, um só, e os comandos para conferir, se já houver), "Em aberto" e "Depois".
   - `CLAUDE.md`: o que o projeto é, em um parágrafo; a linha `@PLANO.md`; a estrutura **só do que existe hoje**; as regras que o usuário já deu; os comandos de desenvolver, testar e build que funcionam (rode-os para conferir; não invente os que ainda não existem). Curto: ele é lido em toda conversa. Se já existe um, só acrescente o que falta.
   - O ícone do projeto e o que mais as instruções do usuário pedem para todo projeto (por exemplo `.claude/icon`).
   - Sem `git`: `git init` e um `.gitignore` do tipo de projeto.

4. **Confira.** `git status`. Rode o teste e o build só se já existirem.

5. **Commit.** Um commit do registro inicial, no idioma e no estilo do repositório. Sem push, a não ser que o usuário peça; nunca deploy nem publicação.

## No fim, responda só isto

- **O que foi criado**, em itens curtos com o caminho (e o que já existia e ficou como estava).
- **O que ficou vazio** e depende de você preencher ou decidir.
- **Próximo passo**, numa frase, com a sua recomendação.
- Termine com uma pergunta direta, por exemplo "Começo pelo esboço da primeira tela?".
