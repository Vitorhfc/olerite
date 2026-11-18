import { Injectable, computed, inject } from '@angular/core';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { SupabaseConfigService } from '../config/supabase-config.service';

/**
 * Mantém um único cliente por credencial. Trocar a configuração na tela de Conexão
 * recria o cliente sem recarregar a página.
 */
@Injectable({ providedIn: 'root' })
export class SupabaseService {
  private readonly config = inject(SupabaseConfigService);
  private client: SupabaseClient | null = null;
  private cacheKey = '';

  readonly isReady = computed(() => this.config.isConfigured());
  readonly host = computed(() => {
    try {
      return new URL(this.config.settings().url).host;
    } catch {
      return null;
    }
  });

  get(): SupabaseClient | null {
    if (!this.config.isConfigured()) return null;
    const { url, anonKey } = this.config.settings();
    const key = `${url}|${anonKey}`;
    if (!this.client || this.cacheKey !== key) {
      this.client = createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
      this.cacheKey = key;
    }
    return this.client;
  }

  /** Testa a conexão lendo uma coluna que existe em qualquer configuração correta do schema. */
  async probe(): Promise<{ ok: boolean; message: string }> {
    const client = this.get();
    if (!client) return { ok: false, message: 'URL ou anon key inválidos.' };
    try {
      // head:true vira HTTP HEAD, cujo corpo é descartado: o texto do erro (42501) se perde.
      const { error } = await client.from('companies').select('id').limit(1);
      if (error) return { ok: false, message: `${error.message || 'Servidor respondeu sem detalhe.'} (código ${error.code ?? '?'})` };
      return { ok: true, message: 'Conexão estabelecida com o schema do Olerite.' };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'Falha de rede.' };
    }
  }
}
