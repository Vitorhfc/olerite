import { Injectable, computed, inject, signal } from '@angular/core';
import { type Session } from '@supabase/supabase-js';
import { SupabaseService } from '../data/supabase.service';
import { demoCompany } from '../data/demo-data';
import type { UserSession } from '../domain/models';

type AuthStatus = 'unknown' | 'signedIn' | 'signedOut';

const DEMO_USER: UserSession = {
  id: 'demo-user',
  email: 'demo@olerite.app',
  fullName: 'Usuário de demonstração',
  companyId: demoCompany.id,
  role: 'admin',
};

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly supabase = inject(SupabaseService);

  readonly status = signal<AuthStatus>('unknown');
  readonly user = signal<UserSession | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  readonly isSignedIn = computed(() => this.status() === 'signedIn');
  readonly isDemo = computed(() => this.user()?.id === DEMO_USER.id);

  async bootstrap(): Promise<void> {
    const client = this.supabase.get();
    if (!client) {
      // Sem Supabase, o acesso à demonstração só ocorre após ação explícita no login.
      this.user.set(null);
      this.status.set('signedOut');
      return;
    }
    const { data } = await client.auth.getSession();
    this.applySession(data.session);
    client.auth.onAuthStateChange((_event, session) => this.applySession(session));
  }

  async signIn(email: string, password: string): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const client = this.supabase.get();
      if (!client) {
        this.error.set('Configure o Supabase ou escolha explicitamente a demonstração.');
        return false;
      }
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (error) {
        this.error.set(friendly(error.message));
        return false;
      }
      return true;
    } finally {
      this.busy.set(false);
    }
  }

  async signOut(): Promise<void> {
    const client = this.supabase.get();
    if (client) await client.auth.signOut();
    this.status.set(client ? 'signedOut' : 'unknown');
    this.user.set(null);
    await this.bootstrap();
  }

  /** Entra na demonstração sem tocar no Supabase. */
  enterDemo(): void {
    this.user.set(DEMO_USER);
    this.status.set('signedIn');
  }

  private applySession(session: Session | null): void {
    if (!session?.user) {
      this.status.set('signedOut');
      this.user.set(null);
      return;
    }
    this.status.set('signedIn');
    this.user.set({
      id: session.user.id,
      email: session.user.email ?? '',
      fullName: (session.user.user_metadata?.['full_name'] as string) ?? session.user.email ?? 'Usuário',
      // A associação à empresa e o papel devem vir de membership/RLS no backend.
      // Não conceder empresa ou papel administrativo por inferência no cliente.
      companyId: '',
      role: 'viewer',
    });
  }
}

function friendly(message: string): string {
  if (/invalid login credentials/i.test(message)) return 'E-mail ou senha não conferem.';
  if (/email not confirmed/i.test(message)) return 'Confirme o e-mail antes de entrar.';
  return message;
}
