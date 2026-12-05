import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRestrictionEnabled, isOpenPath } from '../restricted-access';

test('a trava só liga com RESTRICT_TO_ADMINS=true', () => {
  assert.equal(isRestrictionEnabled('true'), true);
  assert.equal(isRestrictionEnabled(undefined), false);
  assert.equal(isRestrictionEnabled(''), false);
  assert.equal(isRestrictionEnabled('false'), false);
});

test('login, retorno do OAuth e rotas de API ficam abertos', () => {
  for (const p of ['/perfil', '/admin/login', '/auth/callback', '/api/webhooks/mercadopago',
    '/api/cron/expire-orders', '/robots.txt']) {
    assert.equal(isOpenPath(p), true, p);
  }
});

test('loja, checkout e painel ficam fechados', () => {
  for (const p of ['/', '/produto/caminho-das-rosas', '/checkout', '/admin', '/admin/pedidos',
    '/perfilx', '/auth/outra', '/apix']) {
    assert.equal(isOpenPath(p), false, p);
  }
});
