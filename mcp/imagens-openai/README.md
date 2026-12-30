# imagens-openai

Servidor MCP local (só stdio, nenhuma porta aberta) que gera e edita imagens com a API da OpenAI no app do Claude.

| Ferramenta | O que faz |
|---|---|
| `gerar_imagem` | Cria uma imagem a partir de um prompt |
| `editar_imagem` | Igual, com imagens de referência do Mac |
| `ver_imagem` | Mostra a prévia pelo id ou pelo caminho |
| `gastos` | Total de hoje e do mês, em US$ |

## Onde fica cada coisa

| O quê | Onde |
|---|---|
| Imagens | `~/Documents/Tresdezim/Kits de aniversário/Imagens OpenAI/` |
| Teto diário (`teto_diario_usd`) | `~/Library/Application Support/imagens-openai/config.json` (vale na hora, sem reiniciar) |
| Gastos | `~/Library/Application Support/imagens-openai/gastos.csv` |
| Chave | Keychain, item `openai-api-key` (o mesmo da skill `openai-image`) |
| Registro no app | `~/Library/Application Support/Claude/claude_desktop_config.json`, em `mcpServers` |

Os dados ficam fora do projeto porque o nginx serve `~/Developer/web` na porta 8080.

## Como funciona

- Depois de 40 segundos, a geração devolve um id e continua em segundo plano enquanto o app estiver aberto.
- Antes de cada pedido, o custo estimado entra na conta do teto, junto com os pedidos em andamento. Depois, vale o custo pelos tokens da resposta.
- Se o app fechar no meio, ou a resposta vier sem os tokens, o CSV recebe a estimativa, marcada como `estimativa`.
- Modelo e preços ficam em `src/openai.js` e `src/costs.js`.

## Testes

`npm test` usa uma OpenAI simulada: não gasta nada e não lê a chave.
