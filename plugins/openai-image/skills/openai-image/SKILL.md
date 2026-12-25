---
name: openai-image
description: Gera e edita imagens (foto, ilustração, arte, textura, mockup, fundo transparente) pela API da OpenAI, com a chave do usuário. Use quando a tarefa precisar de uma imagem que não dá para fazer bem com código (SVG, HTML/CSS), ou quando o usuário pedir uma imagem gerada por IA ou pela OpenAI. Não use para ícones simples, logos geométricos, gráficos e diagramas, que ficam melhores em código.
argument-hint: [o que a imagem deve mostrar]
---

Script: `python3 "${CLAUDE_SKILL_DIR}/scripts/image.py"` (só biblioteca padrão, macOS).

## Antes de gerar

Cada imagem é cobrada na conta do usuário. Nunca gere sem o OK dele.

1. Rode o comando completo com `--dry-run`: ele valida as opções e estima o custo sem chamar a API.
2. Mostre em poucas linhas: o que vai gerar, quantas imagens e o tamanho. Se for enviar uma imagem de referência, diga qual: ela vai para os servidores da OpenAI.
3. Pergunte sempre qual qualidade o usuário quer, com o custo estimado de cada uma (`low`, `medium`, `high`, `xhigh`, `max`) e `medium` como a recomendada. Se ele só disser "ok" sem escolher, use `medium`. Se já disse a qualidade no pedido, só confirme o custo.
4. Espere a resposta. Ela vale para aquele lote; uma nova rodada pede outra, a não ser que o usuário tenha aprovado um limite.

## Comandos

```
image.py generate --prompt "..." --out /caminho/nome.png [opções]
image.py edit --image ref.png [--image outra.png] [--mask mascara.png] --prompt "..." --out /caminho/nome.png [opções]
image.py key check            # confere a chave e o acesso ao modelo, sem custo
image.py key import ARQUIVO   # copia OPENAI_API_KEY=... do arquivo para o Keychain, sem mostrar a chave
```

| Opção | Valores | Padrão |
|---|---|---|
| `--model` | `gpt-image-2.6-sunburst` (detalhe), `gpt-image-2.6-flare` (rápido, mesmo preço) | sunburst |
| `--quality` | `low`, `medium`, `high`, `xhigh`, `max` | `medium` |
| `--size` | `1024x1024`, `1536x1024`, `1024x1536` ou `LxA` (múltiplos de 16, lado até 3840, proporção até 3:1) | `1024x1024` |
| `--background` | `auto`, `opaque`, `transparent` (png ou webp) | `auto` |
| `--n` | 1 a 10 | 1 |
| `--prompt-file` | arquivo com o prompt, no lugar de `--prompt` | |

O formato sai da extensão de `--out`: `.png`, `.jpg` ou `.webp`. O script nunca sobrescreve um arquivo. Dê ao comando um timeout de 600000 ms: qualidade alta demora.

## Como trabalhar

- Quando a composição ainda for incerta, sugira um rascunho em `low` antes da versão final.
- Grave no scratchpad da sessão. Leve para o projeto só a imagem que o usuário aprovar, no lugar onde o projeto guarda imagens.
- No prompt, diga assunto, estilo, enquadramento, luz, cores e o que deve ficar de fora. Texto dentro da imagem vai entre aspas, exatamente como deve aparecer.
- Depois de gerar, abra a imagem com Read e confira antes de mostrar: texto escrito certo, mãos, bordas, fundo. Diga os defeitos que achar.
- Para mudar um detalhe de uma imagem pronta, use `edit` com ela em vez de gerar do zero.
- Informe o custo real que o script imprime no fim.

## A chave

Fica no Keychain, no item `openai-api-key`. Nunca a leia, imprima, grave em arquivo nem peça que o usuário a cole na conversa. Se ela faltar, peça que o usuário rode numa janela do Terminal:

```
security add-generic-password -a "$USER" -s openai-api-key -w
```

Se a API recusar o acesso ao modelo, a organização talvez precise de verificação no painel da OpenAI.

Preços e modelos conferidos em 2026-12-25 em https://developers.openai.com/api/docs/guides/image-generation. Se a API disser que o modelo não existe, consulte essa página e atualize o script.
