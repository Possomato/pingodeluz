import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicOrigin } from '../public-origin';

function req(url: string, headers: Record<string, string> = {}) {
  return new Request(url, { headers });
}

test('atrás do proxy, usa o host e o protocolo que o proxy informa', () => {
  const r = req('http://0.0.0.0:3000/auth/callback?code=x', {
    'x-forwarded-host': 'pingodeluz.com',
    'x-forwarded-proto': 'https',
  });
  assert.equal(publicOrigin(r), 'https://pingodeluz.com');
});

test('sem proxy (dev local), usa a origem da própria requisição', () => {
  assert.equal(publicOrigin(req('http://localhost:3000/auth/callback')), 'http://localhost:3000');
});

test('com vários proxies na frente, vale o primeiro valor da lista', () => {
  const r = req('http://0.0.0.0:3000/', {
    'x-forwarded-host': 'pingodeluz.com, interno:3000',
    'x-forwarded-proto': 'https, http',
  });
  assert.equal(publicOrigin(r), 'https://pingodeluz.com');
});

test('host encaminhado inválido cai na origem da requisição', () => {
  const r = req('http://localhost:3000/', { 'x-forwarded-host': 'evil.com/caminho' });
  assert.equal(publicOrigin(r), 'http://localhost:3000');
});
