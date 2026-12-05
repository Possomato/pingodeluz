/**
 * Origem pública (o endereço que a pessoa vê no navegador) de uma requisição.
 *
 * Na VPS a loja roda atrás do Traefik, e o `request.url` de uma rota traz o
 * endereço interno do container (`http://0.0.0.0:3000`). Redirecionar com ele
 * manda a pessoa para um endereço que não existe. O proxy informa o endereço
 * real em `X-Forwarded-Host` / `X-Forwarded-Proto`; sem proxy (dev local),
 * vale a origem da própria requisição.
 */
export function publicOrigin(request: Request): string {
  const own = new URL(request.url);
  const host = first(request.headers.get('x-forwarded-host'));
  if (!host || !/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return own.origin;

  const proto = first(request.headers.get('x-forwarded-proto'));
  const scheme = proto === 'http' || proto === 'https' ? proto : own.protocol.replace(':', '');
  return `${scheme}://${host}`;
}

function first(value: string | null): string | undefined {
  return value?.split(',')[0]?.trim() || undefined;
}
