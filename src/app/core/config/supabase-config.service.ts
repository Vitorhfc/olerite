import { Injectable, computed, signal } from '@angular/core';
import { environment } from '../../../environments/environment';

export interface SupabaseSettings {
  url: string;
  anonKey: string;
}

const STORAGE_KEY = 'olerite.supabase.settings';

/**
 * Credenciais podem vir do arquivo de environment (build) ou da tela de Conexão
 * (localStorage) — assim a demonstração roda sem commitar chave em repositório.
 */
@Injectable({ providedIn: 'root' })
export class SupabaseConfigService {
  private readonly stored = readStored();

  readonly settings = signal<SupabaseSettings>(this.stored ?? {
    url: environment.supabase?.url ?? '',
    anonKey: environment.supabase?.anonKey ?? '',
  });

  readonly isConfigured = computed(() => {
    const { url, anonKey } = this.settings();
    return isHttpsUrl(url) && anonKey.trim().length > 20;
  });

  /** true quando o arquivo de environment já traz credenciais. */
  readonly fromEnvironment = !!(environment.supabase?.url && environment.supabase?.anonKey);

  save(settings: SupabaseSettings): void {
    const clean = { url: settings.url.trim(), anonKey: settings.anonKey.trim() };
    this.settings.set(clean);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    } catch {
      /* modo anônimo: segue apenas em memória */
    }
  }

  clear(): void {
    this.settings.set({ url: '', anonKey: '' });
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignora */
    }
  }
}

function readStored(): SupabaseSettings | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SupabaseSettings>;
    if (typeof parsed.url === 'string' && typeof parsed.anonKey === 'string') {
      return { url: parsed.url, anonKey: parsed.anonKey };
    }
    return null;
  } catch {
    return null;
  }
}

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:';
  } catch {
    return false;
  }
}
