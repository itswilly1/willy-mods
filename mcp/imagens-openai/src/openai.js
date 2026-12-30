import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { UserError, redact } from './errors.js';

const API = 'https://api.openai.com/v1';
const KEYCHAIN_SERVICE = 'openai-api-key';
// Node's fetch gives up on its own after 300 s without headers. OpenAI says up to 2 minutes.
export const TIMEOUT_MS = 290_000;

/** Same model as the openai-image skill. Checked against the official docs on 2026-12-30. */
export const MODEL = 'gpt-image-2.6-sunburst';

const run = promisify(execFile);

/** Reads the key from the macOS Keychain, the same item the openai-image skill uses. */
export async function readKey() {
  let key;
  try {
    const { stdout } = await run('/usr/bin/security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w']);
    key = stdout.trim();
  } catch {
    throw new UserError(
      `Não consegui ler a chave da OpenAI no Keychain (item ${KEYCHAIN_SERVICE}). Desbloqueie o Mac e tente de novo. ` +
        `Se o item não existir, rode no Terminal: security add-generic-password -a "$USER" -s ${KEYCHAIN_SERVICE} -w`,
    );
  }
  // A malformed key would show up inside the error fetch throws for an invalid header.
  if (!/^sk-[A-Za-z0-9_-]{20,}$/.test(key)) {
    throw new UserError(
      `O item ${KEYCHAIN_SERVICE} do Keychain não tem uma chave da OpenAI válida. ` +
        `Grave de novo no Terminal: security add-generic-password -U -a "$USER" -s ${KEYCHAIN_SERVICE} -w`,
    );
  }
  return key;
}

function buildBody({ prompt, size, quality, background, references }) {
  const fields = { model: MODEL, prompt, size, quality, background, output_format: 'png', n: 1 };
  if (!references.length) {
    return { path: '/images/generations', body: JSON.stringify(fields), headers: { 'Content-Type': 'application/json' } };
  }
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, String(value));
  for (const { data, mimeType, extension } of references) {
    // A neutral file name: the real one may say something about a client.
    form.append('image[]', new Blob([data], { type: mimeType }), `image.${extension}`);
  }
  return { path: '/images/edits', body: form, headers: {} };
}

/** Makes one image. No automatic retry: each attempt may be charged. */
export async function requestImage(params, { key, fetch }) {
  const { path, body, headers } = buildBody(params);
  let response;
  let payload;
  try {
    response = await fetch(API + path, {
      method: 'POST',
      headers: { ...headers, Authorization: `Bearer ${key}` },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    payload = await response.json().catch((error) => {
      if (error instanceof SyntaxError) return null;
      throw error;
    });
  } catch (error) {
    throw networkError(error);
  }
  if (!response.ok) throw apiError(response, payload?.error);
  const image = payload?.data?.[0]?.b64_json;
  if (!image) {
    throw new UserError('A OpenAI respondeu sem a imagem. Tente de novo.', { mayBeCharged: true });
  }
  return { image: Buffer.from(image, 'base64'), usage: payload.usage };
}

const NEVER_SENT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

function networkError(error) {
  if (error?.name === 'TimeoutError') {
    return new UserError(
      `A OpenAI não respondeu em ${Math.round(TIMEOUT_MS / 60_000)} minutos. Tente de novo com qualidade menor ou um prompt mais simples.`,
      { mayBeCharged: true },
    );
  }
  if (NEVER_SENT.has(error?.cause?.code)) {
    return new UserError('Não consegui conectar à OpenAI. Confira a internet e tente de novo. Nada foi cobrado.');
  }
  return new UserError('A conexão com a OpenAI caiu no meio do pedido. Confira a internet e tente de novo.', { mayBeCharged: true });
}

function apiError(response, detail) {
  const code = detail?.code ?? detail?.type ?? '';
  const said = detail?.message ? ` A OpenAI disse: "${redact(detail.message)}"` : '';
  const requestId = response.headers.get('x-request-id');
  const suffix = requestId ? ` [${requestId}]` : '';
  const { status } = response;

  // The 401 message repeats part of the key, so it is never quoted.
  if (status === 401) {
    return new UserError(
      `A OpenAI recusou a chave. Crie outra em platform.openai.com/api-keys e grave no Terminal: security add-generic-password -U -a "$USER" -s ${KEYCHAIN_SERVICE} -w${suffix}`,
    );
  }
  if (code === 'insufficient_quota' || code === 'billing_hard_limit_reached') {
    return new UserError(`A conta da OpenAI está sem crédito ou bateu no limite. Veja em platform.openai.com/settings/organization/billing.${suffix}`);
  }
  if (status === 429) return new UserError(`Muitos pedidos seguidos na OpenAI. Espere um minuto e tente de novo.${suffix}`);
  if (status === 403) {
    return new UserError(
      `A conta não tem acesso ao modelo ${MODEL}. Verifique a organização em platform.openai.com/settings/organization/general.${said}${suffix}`,
    );
  }
  if (code === 'model_not_found' || status === 404) {
    return new UserError(
      `O modelo ${MODEL} não está disponível. Confira o nome atual em developers.openai.com/api/docs/guides/image-generation e ajuste src/openai.js.${said}${suffix}`,
    );
  }
  if (code === 'moderation_blocked') {
    return new UserError(`O filtro de segurança da OpenAI bloqueou o pedido. Mude o prompt ou as imagens de referência e tente de novo.${said}${suffix}`);
  }
  if (status >= 500) return new UserError(`A OpenAI está com problema (erro ${status}). Espere alguns minutos e tente de novo.${suffix}`);
  return new UserError(`A OpenAI não aceitou o pedido (erro ${status}). Ajuste o prompt ou as imagens e tente de novo.${said}${suffix}`);
}
