import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase-server';
import { publicOrigin } from '@/lib/public-origin';

/**
 * Retorno do OAuth. O perfil em `public.users` é criado por trigger no
 * banco, então aqui só resta trocar o código pela sessão.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  // Atrás do proxy, request.url é o endereço interno do container.
  const origin = publicOrigin(request);
  const code = searchParams.get('code');
  // Login bem-sucedido termina na home, não no perfil.
  const next = searchParams.get('next') ?? '/';

  // Só caminhos internos: um `next` absoluto viraria redirect aberto.
  const safeNext = next.startsWith('/') && !next.startsWith('//') ? next : '/';

  if (code) {
    const supabase = await createServerSupabaseClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}${safeNext}`);
    }
  }

  return NextResponse.redirect(`${origin}/perfil?error=auth`);
}
