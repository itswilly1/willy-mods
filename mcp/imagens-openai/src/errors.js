/** An error whose message is ready for the user: in Portuguese, saying what to do. */
export class UserError extends Error {
  /** @param {{ mayBeCharged?: boolean }} [options] */
  constructor(message, { mayBeCharged = false } = {}) {
    super(message);
    this.mayBeCharged = mayBeCharged;
  }
}

/** Last line of defense: nothing that looks like a key leaves the server. */
export function redact(text) {
  return String(text).replace(/sk-[A-Za-z0-9_*.-]{4,}/g, 'sk-[oculta]');
}

export function describe(error) {
  if (error instanceof UserError) return redact(error.message);
  if (error?.code === 'EPERM' || error?.code === 'EACCES') {
    return redact(
      `O macOS não deixou acessar ${error.path ?? 'um arquivo'}. Abra Ajustes do Sistema > Privacidade e Segurança > ` +
        'Arquivos e Pastas, libere Documentos e Mesa para o Claude e reabra o app.',
    );
  }
  if (error?.code === 'ENOSPC') return 'O disco está cheio. Libere espaço e tente de novo.';
  return redact(`Erro inesperado no servidor de imagens: ${error?.message ?? error}. Tente de novo; se repetir, reabra o app do Claude.`);
}
