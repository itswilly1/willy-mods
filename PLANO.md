# Plano

Mods do Claude Code do marketplace `willy-mods`. Cada mod fica em `plugins/<nome>` e é listado em `.claude-plugin/marketplace.json` e na tabela do `README.md`.

## Onde paramos

*Atualizado em 2026-11-22.*

### Pronto nesta sessão

- `9d7ccba`: **`abre-pasta` 0.1.0** (novo) e **`screenshot-peek` 0.2.0**.
  - `abre-pasta`: embaixo de cada resposta que cita um arquivo ou uma pasta que existe, põe um botão `pasta <nome>` que abre o Finder com o arquivo selecionado (`open -R`). Se o caminho for de uma pasta, abre a própria pasta.
  - `screenshot-peek`: a miniatura ganhou um botão `pasta` ao lado do `abrir`.
- `8789bfa`: **`painel-sessao` 0.1.0** (novo). O `/sessao` abre um painel ao lado do chat com:
  - **Verificação:** o último build, teste, lint, tipos e validate, com ✔/✘, as contagens e um botão `ver`.
  - **Git:** a branch, o que está sem commit e os commits da sessão.
  - **Abas:** Arquivos (`abrir`, `pasta` e `diff` desde o começo da sessão), Prints (miniaturas) e Links (URLs das respostas).
- Os três estão instalados no escopo de usuário a partir desta pasta. Ainda não foram vistos numa sessão real, só nos testes.

### Pela metade

- Nada no código.
- Falta a conferência visual dos três mods depois de reiniciar o Claude Code.

### Decisões

Do usuário:
- O botão abre a **pasta**, não o arquivo.
- O `screenshot-peek` mantém o `abrir` como estava e ganha o `pasta`.
- O painel é **por sessão**, com as seções Arquivos, Verificação, Git, Prints e Links.
- A ideia do painel com todas as sessões (o armazenamento comum, `$.store`) ficou para depois.
- O usuário quer mods leves, que não gravem arquivos nos projetos.

Minhas (o usuário ainda não opinou):
- `abre-pasta`:
  - O botão fica no fim do bloco da resposta, e não no próprio caminho, porque um link clicável só funcionaria em tela cheia.
  - Blocos de código e URLs são ignorados.
  - Aparecem até 4 botões, em cor fraca.
  - Não aparece no celular nem em blocos de resumo.
- `painel-sessao`:
  - Só abre pelo `/sessao`, sem abrir sozinho. No `session.start`, o mod não sabe se o terminal está em tela cheia, e no modo normal o painel apareceria no meio da tela.
  - Verificação e Git ficam no alto; as abas ficam embaixo, porque crescem.
  - Faz miniaturas próprias em `$TMPDIR/painel-sessao`, geradas só quando a aba Prints aparece. Não aproveita as do `screenshot-peek`.
  - Os horários usam o fuso de `date +%z`.
  - O diff compara com o HEAD do começo da sessão. Um arquivo que o git não conhece aparece inteiro como novo.
  - Os links vêm só da resposta final de cada turno da conversa principal (`turn.complete`), fora dos blocos de código.
  - A verificação reconhece o tipo de comando por regex. Se a saída contar falhas, marca ✘ mesmo que o status tenha saído 0 por causa de `| tail`.
  - O git é relido depois de Write, Edit e de um Bash que não seja só leitura. Não roda em loop.
  - O estado fica só em `$.state`, na memória da sessão.

### Próximo passo

Reiniciar o Claude Code e conferir três coisas: o botão do `abre-pasta` numa resposta que cita um caminho, o `pasta` no `screenshot-peek` e o `/sessao` (as abas, o `diff`, o `ver`, as miniaturas). Depois, corrigir o que estiver estranho.

### Comandos para conferir

```
claude plugin validate plugins/<mod>   # também faz o type-check (erros TS aparecem como aviso)
claude plugin test plugins/<mod>
claude plugin validate .               # o marketplace
```

Último resultado (2026-11-22):
- `validate`: ✔ nos três mods, com 0 erros TS.
- `test`: abre-pasta 8/8, screenshot-peek 6/6, painel-sessao 10/10.

Depois de mudar um mod já instalado:
1. Suba o `version` no `plugin.json`.
2. Rode `claude plugin marketplace update willy-mods`.
3. Rode `claude plugin update <mod>@willy-mods`.
4. Reinicie o Claude Code.

Um mod novo se instala com `claude plugin install <mod>@willy-mods --scope user`.

### No ar

- Nada foi enviado. Há três commits à frente do `origin/main`: `9141005` (da sessão anterior), `9d7ccba` e `8789bfa`.
- Localmente, os mods instalados leem direto de `plugins/`.

### Depende do usuário

- Reiniciar e testar os três mods na tela.
- Decidir se os botões do `abre-pasta` ficam em cor fraca ou normal.
- Decidir se o painel deve abrir sozinho em tela cheia.
- Pedir o push, quando quiser.
