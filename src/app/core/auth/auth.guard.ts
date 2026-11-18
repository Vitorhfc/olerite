import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

/** Garante que a sessão (real ou de demonstração) foi resolvida antes de abrir o app. */
export const authGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  // inject() só vale enquanto o guard está no contexto de injeção: depois do await ele falha
  // com NG0203, que é exatamente o caminho do usuário deslogado em modo Supabase.
  const router = inject(Router);
  if (auth.status() === 'unknown') await auth.bootstrap();
  if (auth.isSignedIn()) return true;
  return router.createUrlTree(['/entrar']);
};
