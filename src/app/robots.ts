import type { MetadataRoute } from 'next';

const PRODUCAO = 'https://pingodeluz.com';
const BASE = process.env.NEXT_PUBLIC_SITE_URL ?? PRODUCAO;

export default function robots(): MetadataRoute.Robots {
  // Homologação (teste.pingodeluz.com) e afins: nada é indexado, para não
  // competir com a loja de verdade nas buscas.
  if (BASE !== PRODUCAO) {
    return { rules: { userAgent: '*', disallow: '/' } };
  }

  return {
    rules: {
      userAgent: '*',
      allow: '/',
      // Áreas privadas ou sem valor de busca.
      disallow: ['/admin', '/api', '/checkout', '/carrinho', '/perfil', '/confirmacao', '/pedido'],
    },
    sitemap: `${BASE}/sitemap.xml`,
  };
}
