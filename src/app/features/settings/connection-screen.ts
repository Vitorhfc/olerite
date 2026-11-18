import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { DataService } from '../../core/data/data.service';
import { SupabaseService } from '../../core/data/supabase.service';
import { SupabaseConfigService } from '../../core/config/supabase-config.service';
import { ToastService } from '../../shared/notifications/toast.service';
import { HeaderActionsDirective, PageHeaderComponent } from '../../shared/components/primitives';
import { IconComponent } from '../../shared/components/icon';

interface ProbeResult {
  ok: boolean;
  message: string;
}

@Component({
  selector: 'olerite-connection',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, PageHeaderComponent, HeaderActionsDirective, IconComponent],
  styles: [
    `
      .form-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
        align-items: center;
      }
      .guide ol {
        margin: 0;
        padding-left: 22px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        font-size: 0.88rem;
        color: var(--ink-soft);
      }
      .guide ol li::marker {
        color: var(--brand-600);
        font-weight: 700;
      }
      .snippet {
        display: block;
        font-family: var(--mono);
        font-size: 0.78rem;
        background: var(--brand-50);
        border: 1px solid var(--line);
        border-radius: var(--radius-sm);
        padding: 10px 12px;
        white-space: pre;
        overflow-x: auto;
        color: var(--brand-900);
        margin-top: 8px;
      }
      .path {
        font-family: var(--mono);
        font-size: 0.8rem;
        background: var(--sage);
        border-radius: 6px;
        padding: 1px 6px;
        color: var(--brand-900);
      }
      .modes {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
        gap: 14px;
      }
      .mode-col {
        border: 1px solid var(--line);
        border-radius: var(--radius-sm);
        padding: 14px 16px;
        background: var(--panel-alt);
      }
      .mode-col h3 {
        margin-bottom: 8px;
      }
      .mode-col ul {
        margin: 0;
        padding-left: 18px;
        display: flex;
        flex-direction: column;
        gap: 6px;
        font-size: 0.84rem;
        color: var(--ink-soft);
      }
      .status-line {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 9px 0;
        border-bottom: 1px solid var(--line);
        font-size: 0.86rem;
      }
      .status-line:last-of-type {
        border-bottom: none;
      }
      .status-key {
        color: var(--muted);
        font-weight: 600;
        font-size: 0.78rem;
        text-transform: uppercase;
        letter-spacing: 0.05em;
      }
    `,
  ],
  template: `
    <olerite-page-header
      eyebrow="Configuração"
      icon="conexao"
      title="Conexão com o Supabase"
      description="O app funciona sem banco, em memória (demonstração). Informe aqui as credenciais do seu projeto para passar a salvar tudo no Postgres com RLS."
    >
      <a class="btn btn-ghost" oleriteHeaderActions routerLink="/painel">
        <olerite-icon name="painel" [size]="15" />
        Voltar ao painel
      </a>
    </olerite-page-header>

    <div class="split">
      <div class="stack">
        <section class="card">
          <h2 style="margin-bottom: 14px">Credenciais do projeto</h2>
          <form class="stack-sm" (ngSubmit)="save()">
            <label class="field">
              <span class="field-label">Project URL</span>
              <input
                class="input mono"
                type="text"
                name="url"
                [(ngModel)]="url"
                placeholder="https://abcdefghijklmn.supabase.co"
                autocomplete="url"
                spellcheck="false"
              />
            </label>

            <label class="field">
              <span class="field-label">Anon / publishable key (chave pública)</span>
              <input
                class="input mono"
                type="text"
                name="anonKey"
                [(ngModel)]="anonKey"
                placeholder="sb_publishable_... ou eyJhbGciOiJIUzI1NiIs... (formato antigo)"
                spellcheck="false"
              />
              <span class="hint">
                A anon/publishable key é pública por design: ela identifica o projeto. A proteção real dos dados vem das
                políticas de RLS aplicadas pelas migrations, não desta chave. Não cole aqui a
                <span class="mono">sb_secret_...</span> (service role): ela ignora a RLS e não pertence ao app.
              </span>
            </label>

            <div class="form-actions">
              <button class="btn btn-primary" type="submit" [disabled]="!dirty() && config.isConfigured()">
                <olerite-icon name="check" [size]="15" />
                Salvar
              </button>
              <button class="btn btn-soft" type="button" (click)="test()" [disabled]="testing()">
                @if (testing()) {
                  <span class="spinner"></span>
                } @else {
                  <olerite-icon name="conexao" [size]="15" />
                }
                Testar conexão
              </button>
              <button class="btn btn-danger" type="button" (click)="clear()">
                <olerite-icon name="lixeira" [size]="15" />
                Limpar configuração
              </button>
            </div>
          </form>

          @if (probeResult()) {
            <div class="banner" [class]="probeResult()!.ok ? 'banner-success' : 'banner-danger'" style="margin-top: 16px">
              <olerite-icon [name]="probeResult()!.ok ? 'check' : 'alerta'" [size]="16" />
              <span>{{ probeResult()!.message }}</span>
            </div>
          }

          @if (config.fromEnvironment) {
            <div class="banner banner-warning" style="margin-top: 16px">
              <olerite-icon name="alerta" [size]="16" />
              <div>
                Este build já carrega credenciais em <span class="path">src/environments/environment.ts</span>. O valor
                salvo neste navegador tem precedência sobre ele: salvando aqui, a tela passa a usar o que você digitou.
                Para remover as chaves do build, edite o arquivo de environment.
              </div>
            </div>
          }
        </section>

        <section class="card guide">
          <h2 style="margin-bottom: 6px">Passo a passo até o banco funcionar</h2>
          <p class="hint" style="margin-bottom: 14px">
            migrations em <span class="path">E:/Projeto/projeto soft 2/supabase/migrations</span>
          </p>
          <ol>
            <li>
              No painel do Supabase, abra (ou crie) o projeto e vá em <strong>Project Settings → API Keys</strong>. Copie
              o <strong>Project URL</strong> e a <strong>anon public key</strong> e cole nos campos acima.
            </li>
            <li>
              Abra o <strong>SQL Editor</strong> e execute as migrations em ordem numérica — ou, com a CLI, link o
              repositório e rode <span class="path">supabase db push</span>:
              <ul style="margin: 6px 0 0 0; padding-left: 18px; gap: 4px">
                <li><span class="path">0001_identity_and_rls.sql</span> — perfis, empresas, membros, funções auxiliares e RLS habilitada.</li>
                <li><span class="path">0002</span> — tabelas de domínio (projetos, funcionários, ponto, parâmetros, rubricas, folhas, linhas, itens, importações).</li>
                <li><span class="path">0004</span> — <em>grants</em>: sem ele a API devolve <span class="mono">42501 permission denied</span> antes de a RLS ser consultada.</li>
                <li><span class="path">0003</span> — seed de demonstração, opcional para produção e <strong>depois</strong> de criar o usuário do passo 3.</li>
              </ul>
            </li>
            <li>
              Crie o primeiro usuário em <strong>Authentication → Users → Add user</strong> (e-mail + senha, com
              autoconfirm), pois ele precisa de uma linha em <span class="path">profiles</span> para existir no schema.
            </li>
            <li>
              Crie a empresa e vincule o usuário a ela em <span class="path">company_members</span> — sem essa linha as
              políticas RLS devolvem listas vazias e o app parecerá conectado, porém sem dados:
              <code class="snippet">insert into companies (name, fiscal_day, hour_divisor)
values ('Minha Empresa', 30, 180);

insert into company_members (company_id, user_id, role)
values ('&lt;id da empresa&gt;', '&lt;id do usuário&gt;', 'owner');</code>
            </li>
            <li>
              Clique em <strong>Testar conexão</strong>. Em caso de sucesso a base é recarregada e o selo acima passa a
              mostrar <em>Supabase conectado</em> com o host do projeto.
            </li>
          </ol>
        </section>

        <section class="card">
          <h2 style="margin-bottom: 10px">Diferenças entre os modos</h2>
          <div class="modes">
            <div class="mode-col">
              <h3>Demonstração</h3>
              <ul>
                <li>Dados em memória com a empresa Vértex Serviços e os holerites de ago/set/out 2026.</li>
                <li>Salvam na sessão atual apenas: recarregar a página desfaz tudo.</li>
                <li>Login dispensado; qualquer acesso entra como usuário de demonstração.</li>
                <li>Botão "Restaurar dados" recomeça o cenário original.</li>
              </ul>
            </div>
            <div class="mode-col">
              <h3>Supabase conectado</h3>
              <ul>
                <li>Toda gravação vai ao Postgres via upsert; leitura completa ao sincronizar.</li>
                <li>Você entra com usuário real criado no Authentication do projeto.</li>
                <li>RLS limita cada usuário à sua empresa e ao papel em company_members.</li>
                <li>Trocar as credenciais recria o cliente sem recarregar a página.</li>
              </ul>
            </div>
          </div>
        </section>
      </div>

      <aside class="stack">
        <section class="card">
          <h2 style="margin-bottom: 10px">Estado atual</h2>
          <div class="status-line">
            <span class="status-key">Modo</span>
            @if (data.mode() === 'supabase') {
              <span class="badge badge-success badge-dot">Supabase conectado</span>
            } @else {
              <span class="badge badge-neutral badge-dot">Demonstração (em memória)</span>
            }
          </div>
          <div class="status-line">
            <span class="status-key">Host</span>
            <span class="mono small">{{ supabase.host() ?? '—' }}</span>
          </div>
          <div class="status-line">
            <span class="status-key">Credenciais no build</span>
            <span class="small">{{ config.fromEnvironment ? 'Sim (environment.ts)' : 'Não' }}</span>
          </div>
          <div class="status-line">
            <span class="status-key">Última sincronização</span>
            <span class="small">{{ syncLabel() }}</span>
          </div>
          @if (data.error()) {
            <div class="banner banner-danger" style="margin-top: 12px">
              <olerite-icon name="alerta" [size]="16" />
              <span>{{ data.error() }}</span>
            </div>
          }
        </section>

        <section class="card">
          <h2 style="margin-bottom: 6px">Dados da base atual</h2>
          <p class="hint" style="margin-bottom: 12px">
            {{ baseSummary() }}
          </p>
          <div class="stack-sm">
            <button class="btn btn-soft" type="button" (click)="reload()" [disabled]="data.loading()">
              <olerite-icon name="reload" [size]="15" />
              {{ data.loading() ? 'Recarregando…' : 'Recarregar dados' }}
            </button>
            <button class="btn btn" type="button" (click)="resetDemo()">
              <olerite-icon name="document" [size]="15" />
              Restaurar dados da demonstração
            </button>
          </div>
        </section>

        <section class="card card--tinted">
          <h2 style="margin-bottom: 6px">Dica</h2>
          <p class="small soft">
            Se o teste falhar com <span class="mono">relation "companies" does not exist</span>, faltam as migrations.
            Com <span class="mono">42501 / permission denied</span> em tabela que já existe, falta o
            <span class="path">0004_grants.sql</span> — o privilégio da role é checado antes da política RLS.
            Com <span class="mono">401/403</span> depois de entrar, o usuário ainda não está em
            <span class="path">company_members</span>. Nunca cole a <span class="mono">sb_secret_…</span> aqui: ela
            ignora a RLS; a conexão usa só URL + anon/publishable key.
          </p>
        </section>
      </aside>
    </div>
  `,
})
export class ConnectionScreenComponent {
  readonly config = inject(SupabaseConfigService);
  readonly supabase = inject(SupabaseService);
  readonly data = inject(DataService);
  private readonly toast = inject(ToastService);

  url = this.config.settings().url;
  anonKey = this.config.settings().anonKey;

  readonly testing = signal(false);
  readonly probeResult = signal<ProbeResult | null>(null);

  dirty(): boolean {
    const saved = this.config.settings();
    return this.url.trim() !== saved.url || this.anonKey.trim() !== saved.anonKey;
  }

  save(): void {
    this.config.save({ url: this.url, anonKey: this.anonKey });
    this.probeResult.set(null);
    this.toast.success('Configuração salva no navegador.');
  }

  /** "Testar" usa o que está no formulário: salvar antes do probe evita testar credencial antiga. */
  async test(): Promise<void> {
    if (this.dirty()) this.save();
    this.testing.set(true);
    this.probeResult.set(null);
    try {
      const result = await this.supabase.probe();
      this.probeResult.set(result);
      if (result.ok) {
        await this.data.load();
        this.toast.success('Conexão verificada; dados sincronizados.');
      } else {
        this.toast.error('A verificação da conexão falhou.');
      }
    } finally {
      this.testing.set(false);
    }
  }

  async clear(): Promise<void> {
    this.config.clear();
    this.url = '';
    this.anonKey = '';
    this.probeResult.set(null);
    await this.data.load();
    this.toast.info('Credenciais removidas. O app voltou ao modo demonstração.');
  }

  async reload(): Promise<void> {
    await this.data.load();
    const error = this.data.error();
    if (error) this.toast.error(`Falha ao sincronizar: ${error}`);
    else this.toast.success('Dados recarregados.');
  }

  resetDemo(): void {
    this.data.resetDemo();
    this.toast.success('Cenário de demonstração restaurado (empresa Vértex Serviços, ago–out/2026).');
  }

  syncLabel(): string {
    const at = this.data.lastSync();
    return at ? at.toLocaleString('pt-BR') : 'nunca';
  }

  baseSummary(): string {
    const db = this.data.db();
    const company = db.companies[0]?.name ?? 'sem empresa';
    return `Carregado agora: ${company}, ${db.employees.length} funcionários, ${db.projects.length} projetos, ${db.runs.length} folhas e ${db.lines.length} linhas.`;
  }
}
