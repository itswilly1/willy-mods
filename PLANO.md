# Plano

Mods do Claude Code do marketplace `willy-mods`. Cada mod fica em `plugins/<nome>` e é listado em `.claude-plugin/marketplace.json` e na tabela do `README.md`.

Servidores MCP do app do Claude ficam em `mcp/<nome>`, fora do marketplace. O `mcp/imagens-openai` é cópia do commit `b0bbefb` de `~/Developer/web/mcp-imagens`, que é o que o app usa.

## Onde paramos

*Atualizado em 2026-12-25.*

### Pronto nesta sessão

- `c55b340` e `62d68ef`: **`openai-image` 0.1.1** (nova skill). Gera e edita imagens pela API da OpenAI, com a chave do usuário.
  - O script é `skills/openai-image/scripts/image.py`, em Python, só com a biblioteca padrão. O modelo padrão é o `gpt-image-2.6-sunburst`.
  - A chave fica no Keychain, item `openai-api-key`. O `key check` confere a chave sem custo.
  - Chega às 3 contas por symlink em `skills/`, como o `end-go`. Não instale como plugin: duplicaria.
  - Testada de verdade com uma imagem em `medium` (US$ 0,044). O `edit` só foi testado com a API simulada.
- Fora deste repositório: o `CLAUDE.md` global aponta para a skill, e a nota `GitHub.md` do Vault lista os repositórios e os mods. Um mod novo entra também nessa lista.

Antes desta sessão: `abre-pasta` 0.1.0 (`9d7ccba`), `painel-sessao` 0.1.0 (`8789bfa`) e `screenshot-peek` 0.3.0 (`7bb49d6`).

### Pela metade

- Nada no código.
- Não há registro da conferência visual do `abre-pasta` e do `painel-sessao` numa sessão real.

### Decisões

Do usuário:
- `openai-image`: sempre perguntar a qualidade antes de gerar, com `medium` como padrão. Fica neste repositório, junto dos mods.
- Os projetos que só existem no Mac continuam sem repositório no GitHub.
- O botão abre a **pasta**, não o arquivo.
- O `screenshot-peek` mantém o `abrir` como estava e ganha o `pasta`.
- O painel é **por sessão**, com as seções Arquivos, Verificação, Git, Prints e Links.
- A ideia do painel com todas as sessões (o armazenamento comum, `$.store`) ficou para depois.
- O usuário quer mods leves, que não gravem arquivos nos projetos.

Minhas (o usuário ainda não opinou):
- `openai-image`: mostra o custo de cada qualidade na pergunta, nunca sobrescreve um arquivo e envia as imagens de referência com nome neutro. Os preços estão fixos no script, conferidos em 2026-12-25.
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

Conferir na tela o botão do `abre-pasta`, numa resposta que cita um caminho, e o `/sessao` (as abas, o `diff`, o `ver`, as miniaturas). Depois, corrigir o que estiver estranho.

### Comandos para conferir

```
claude plugin validate plugins/<mod>   # também faz o type-check (erros TS aparecem como aviso)
claude plugin test plugins/<mod>
claude plugin validate .               # o marketplace
python3 -B plugins/openai-image/test/test_image.py   # a skill, sem rede nem Keychain
```

Último resultado:
- 2026-12-25: `validate` ✔ no `openai-image` e no marketplace; testes do `openai-image` 7/7.
- 2026-11-22: abre-pasta 8/8, painel-sessao 10/10.

Depois de mudar um mod já instalado:
1. Suba o `version` no `plugin.json`.
2. Rode `claude plugin marketplace update willy-mods`.
3. Rode `claude plugin update <mod>@willy-mods`.
4. Reinicie o Claude Code.

Um mod novo se instala com `claude plugin install <mod>@willy-mods --scope user`.

### No ar

- Nada foi enviado: os commits desde o `9141005` estão só no Mac (`git log @{u}..HEAD`).
- O `abre-pasta` e o `painel-sessao` estão instalados só na conta pessoal; os outros mods, nas 3.

### Depende do usuário

- Testar o `abre-pasta` e o `/sessao` na tela.
- Decidir se os botões do `abre-pasta` ficam em cor fraca ou normal.
- Decidir se o painel deve abrir sozinho em tela cheia.
- Pedir o push, quando quiser.
