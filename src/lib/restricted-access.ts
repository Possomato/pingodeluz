/**
 * Acesso restrito à equipe, usado na homologação (teste.pingodeluz.com).
 *
 * Liga com `RESTRICT_TO_ADMINS=true` no ambiente da aplicação (só na
 * `loja-teste` do Dokploy). Com ela ligada, o proxy só deixa passar quem
 * está logado e tem `users.is_admin`. Na produção a variável não existe e
 * nada muda.
 */
export function isRestrictionEnabled(value: string | undefined): boolean {
  return value === 'true';
}

/**
 * Caminhos que continuam abertos com a trava ligada: as telas de login, o
 * retorno do OAuth e as rotas de API (o webhook do Mercado Pago e o cron têm
 * autenticação própria — assinatura e segredo).
 */
const OPEN_EXACT = ['/perfil', '/admin/login', '/auth/callback', '/robots.txt'];
const OPEN_PREFIX = ['/api/'];

export function isOpenPath(pathname: string): boolean {
  return OPEN_EXACT.includes(pathname) || OPEN_PREFIX.some((p) => pathname.startsWith(p));
}
