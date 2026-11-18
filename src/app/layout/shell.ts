import { ChangeDetectionStrategy, Component, HostListener, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../core/auth/auth.service';
import { DataService } from '../core/data/data.service';
import { SupabaseService } from '../core/data/supabase.service';
import { IconComponent } from '../shared/components/icon';
import { ToasterComponent } from '../shared/components/toaster';

interface NavItem {
  label: string;
  path: string;
  icon: string;
  /** Chave de módulo: bate com o trecho da rota e com [data-module] do CSS. */
  module: string;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const GROUPS: NavGroup[] = [
  { label: 'Visão', items: [{ label: 'Painel', path: '/painel', icon: 'painel', module: 'painel' }] },
  {
    label: 'Operação',
    items: [
      { label: 'Projetos', path: '/projetos', icon: 'projetos', module: 'projetos' },
      { label: 'Funcionários', path: '/funcionarios', icon: 'funcionarios', module: 'funcionarios' },
      { label: 'Ponto e horas', path: '/ponto', icon: 'ponto', module: 'ponto' },
      { label: 'Cálculo da folha', path: '/folha', icon: 'folha', module: 'folha' },
    ],
  },
  {
    label: 'Método',
    items: [
      { label: 'Regras e parâmetros', path: '/regras', icon: 'regras', module: 'regras' },
      { label: 'Planilhas', path: '/planilhas', icon: 'planilhas', module: 'planilhas' },
    ],
  },
  { label: 'Acesso', items: [{ label: 'Conexão', path: '/conexao', icon: 'conexao', module: 'conexao' }] },
];

const FLAT: NavItem[] = GROUPS.flatMap((group) => group.items);

/** Rotas fora do menu herdam rótulo e acento do módulo pai. */
const EXTRA: Record<string, { label: string; module: string }> = {
  holerite: { label: 'Holerite', module: 'folha' },
};

const RAIL_KEY = 'olerite.nav.rail';

@Component({
  selector: 'app-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, IconComponent, ToasterComponent],
  styles: [
    `
      :host {
        display: block;
        min-height: 100vh;
      }
      .shell {
        --sw: var(--sidebar-width);
        display: grid;
        grid-template-columns: var(--sw) minmax(0, 1fr);
        min-height: 100vh;
      }
      .shell.rail {
        --sw: var(--sidebar-rail);
      }

      /* ---------------------------------------------------------------- barra */
      .side {
        grid-column: 1;
        background: linear-gradient(180deg, #0f3226, #0c2a20 55%, #0f3226);
        color: #d5eadd;
        display: flex;
        flex-direction: column;
        gap: 14px;
        padding: 14px 12px 12px;
        position: sticky;
        top: 0;
        height: 100vh;
        z-index: 40;
        transition: width 0.18s ease;
      }
      .side-top {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 2px 4px 0;
        min-height: 40px;
      }
      .mark {
        width: 34px;
        height: 34px;
        border-radius: 11px;
        background: linear-gradient(140deg, #8adbb2, #2f9b6e);
        display: grid;
        place-items: center;
        color: #08221a;
        flex: none;
      }
      .brand {
        min-width: 0;
        line-height: 1.15;
      }
      .brand-name {
        font-weight: 700;
        letter-spacing: -0.02em;
        font-size: 1.02rem;
        color: #f2fbf6;
      }
      .brand-sub {
        font-size: 0.66rem;
        color: #93c1ad;
        letter-spacing: 0.06em;
        text-transform: uppercase;
      }
      .fold {
        margin-left: auto;
        flex: none;
        width: 30px;
        height: 30px;
        display: grid;
        place-items: center;
        border-radius: 9px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.05);
        color: #cfe6db;
        cursor: pointer;
      }
      .fold:hover {
        background: rgba(255, 255, 255, 0.12);
        color: #fff;
      }
      .rail .brand {
        display: none;
      }
      .rail .side-top {
        /* o botão de expandir continua acessível no modo rail: sem ele não há volta */
        flex-direction: column;
        align-items: center;
        gap: 6px;
        padding: 2px 0 0;
      }
      .rail .fold {
        margin-left: 0;
      }

      /* ---------------------------------------------------------------- nav */
      nav {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        overflow-x: hidden;
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding-right: 2px;
        scrollbar-width: thin;
      }
      .nav-group {
        font-size: 0.65rem;
        text-transform: uppercase;
        letter-spacing: 0.11em;
        font-weight: 700;
        color: #6f9d88;
        padding: 12px 10px 5px;
      }
      .rail .nav-group {
        padding: 10px 0 4px;
        font-size: 0;
        display: flex;
        align-items: center;
      }
      .rail .nav-group::after {
        content: '';
        height: 1px;
        background: rgba(255, 255, 255, 0.12);
        flex: 1;
      }
      .nav-link {
        display: flex;
        align-items: center;
        gap: 11px;
        padding: 9px 11px;
        min-height: 40px;
        border-radius: 11px;
        color: #cfe6db;
        font-size: 0.86rem;
        font-weight: 520;
        text-decoration: none;
        position: relative;
        flex: none;
        transition: background 0.14s ease, color 0.14s ease;
      }
      .nav-link olerite-icon {
        flex: none;
        opacity: 0.86;
      }
      .nav-link:hover {
        background: rgba(255, 255, 255, 0.07);
        color: #fff;
        text-decoration: none;
      }
      .nav-link:focus-visible {
        outline: none;
        box-shadow: 0 0 0 2px #0f3226, 0 0 0 4px var(--accent);
      }
      .nav-link.active {
        background: rgba(255, 255, 255, 0.11);
        color: #fff;
      }
      .nav-link.active::before {
        content: '';
        position: absolute;
        left: -12px;
        top: 8px;
        bottom: 8px;
        width: 3px;
        border-radius: 0 3px 3px 0;
        background: var(--accent);
      }
      .nav-label {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .rail .nav-link {
        justify-content: center;
        padding: 9px 0;
      }
      .rail .nav-label {
        display: none;
      }

      /* ---------------------------------------------------------------- rodapé */
      .side-foot {
        border-top: 1px solid rgba(255, 255, 255, 0.11);
        padding-top: 11px;
        display: flex;
        flex-direction: column;
        gap: 9px;
        font-size: 0.76rem;
        color: #9fc7b3;
      }
      .mode {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 6px 9px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.09);
        color: #e6f5ec;
        font-size: 0.72rem;
        min-width: 0;
      }
      .mode.live {
        background: rgba(138, 219, 178, 0.2);
      }
      .mode span {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .rail .side-foot {
        align-items: center;
      }
      .rail .mode span,
      .rail .who-text {
        display: none;
      }
      .who {
        display: flex;
        align-items: center;
        gap: 9px;
        color: #e6f5ec;
        min-width: 0;
      }
      .who-text {
        min-width: 0;
        line-height: 1.25;
      }
      .who-text div:first-child {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .avatar {
        width: 30px;
        height: 30px;
        border-radius: 50%;
        background: rgba(255, 255, 255, 0.16);
        display: grid;
        place-items: center;
        font-size: 0.76rem;
        font-weight: 660;
        flex: none;
      }

      /* ---------------------------------------------------------------- topo */
      .main {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }
      .top {
        height: var(--topbar-height);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 0 24px;
        border-bottom: 1px solid var(--line);
        background: rgba(255, 255, 255, 0.82);
        backdrop-filter: blur(10px);
        position: sticky;
        top: 0;
        z-index: 30;
      }
      .crumbs {
        display: flex;
        align-items: center;
        gap: 9px;
        font-size: 0.84rem;
        color: var(--muted);
        min-width: 0;
      }
      .crumbs strong {
        color: var(--brand-900);
        font-weight: 620;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .crumb-dot {
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: var(--accent);
        flex: none;
      }
      .menu-btn {
        display: none;
        width: 36px;
        height: 36px;
        border-radius: 10px;
        border: 1px solid var(--line-strong);
        background: var(--panel);
        color: var(--brand-900);
        place-items: center;
        cursor: pointer;
        flex: none;
      }
      .ghost-btn {
        border: 1px solid var(--line-strong);
        background: var(--panel);
        color: var(--ink-soft);
        border-radius: 999px;
        padding: 7px 12px;
        min-height: 36px;
        font: inherit;
        font-size: 0.8rem;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        white-space: nowrap;
      }
      .ghost-btn:hover {
        background: var(--brand-50);
        border-color: var(--brand-300);
      }
      .err {
        max-width: 40vw;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .content {
        padding: var(--content-pad);
        display: flex;
        flex-direction: column;
        gap: var(--gap-lg);
        width: 100%;
        max-width: var(--content-max);
        margin: 0 auto;
      }

      /* ---------------------------------------------------------------- drawer */
      .scrim {
        display: none;
      }
      @media (max-width: 900px) {
        .shell,
        .shell.rail {
          grid-template-columns: minmax(0, 1fr);
        }
        .side {
          position: fixed;
          inset: 0 auto 0 0;
          width: min(286px, 88vw);
          transform: translateX(-102%);
          transition: transform 0.2s ease;
          box-shadow: var(--shadow-lg);
        }
        .side.open {
          transform: none;
        }
        .shell.rail .brand,
        .shell.rail .nav-label,
        .shell.rail .nav-group,
        .shell.rail .mode span,
        .shell.rail .who-text,
        .shell.rail .fold {
          display: revert;
        }
        .shell.rail .nav-link {
          justify-content: flex-start;
          padding: 9px 11px;
        }
        .shell.rail .side-top {
          flex-direction: row;
          align-items: center;
          gap: 10px;
          justify-content: flex-start;
          padding: 2px 4px 0;
        }
        .shell.rail .fold {
          margin-left: auto;
        }
        .scrim {
          display: block;
          position: fixed;
          inset: 0;
          background: rgba(10, 34, 26, 0.42);
          z-index: 35;
          opacity: 0;
          pointer-events: none;
          transition: opacity 0.2s ease;
        }
        .scrim.show {
          opacity: 1;
          pointer-events: auto;
        }
        .menu-btn {
          display: grid;
        }
        .top {
          padding: 0 14px;
        }
        .content {
          padding: 16px;
          gap: var(--gap);
        }
      }
      @media (max-width: 560px) {
        .crumbs .sep,
        .crumbs .app {
          display: none;
        }
        .err {
          display: none;
        }
        .hide-sm {
          display: none;
        }
        .content {
          padding: 12px;
        }
      }
    `,
  ],
  template: `
    <div class="shell" [attr.data-module]="module()" [class.rail]="rail()">
      <div class="scrim" [class.show]="open()" (click)="closeDrawer()"></div>

      <aside class="side" [class.open]="open()" aria-label="Menu principal">
        <div class="side-top">
          <span class="mark"><olerite-icon name="folha" [size]="19" [stroke]="1.9" /></span>
          <div class="brand">
            <div class="brand-name">Olerite</div>
            <div class="brand-sub">valores de pagamento</div>
          </div>
          <button
            type="button"
            class="fold"
            (click)="toggleRail()"
            [attr.aria-pressed]="rail()"
            [attr.title]="rail() ? 'Expandir menu' : 'Recolher menu'"
            [attr.aria-label]="rail() ? 'Expandir menu' : 'Recolher menu'"
          >
            <olerite-icon name="seta" [size]="15" [style.transform]="rail() ? 'none' : 'rotate(180deg)'" />
          </button>
        </div>

        <nav>
          @for (group of groups; track group.label) {
            <div class="nav-group">{{ group.label }}</div>
            @for (item of group.items; track item.path) {
              <a
                class="nav-link"
                [attr.data-module]="item.module"
                [routerLink]="item.path"
                [title]="item.label"
                routerLinkActive="active"
                (click)="closeDrawer()"
              >
                <olerite-icon [name]="item.icon" [size]="17" />
                <span class="nav-label">{{ item.label }}</span>
              </a>
            }
          }
        </nav>

        <div class="side-foot">
          <span class="mode" [class.live]="!isDemo()">
            <olerite-icon [name]="isDemo() ? 'document' : 'conexao'" [size]="13" />
            <span>{{ isDemo() ? 'Modo demonstração' : supabaseHost() }}</span>
          </span>
          <div class="who">
            <span class="avatar">{{ initials() }}</span>
            <div class="who-text">
              <div>{{ auth.user()?.fullName }}</div>
              <div>{{ companyName() }}</div>
            </div>
          </div>
        </div>
      </aside>

      <div class="main">
        <header class="top">
          <div class="row" style="min-width:0">
            <button type="button" class="menu-btn" (click)="openDrawer()" aria-label="Abrir menu">
              <olerite-icon name="painel" [size]="17" />
            </button>
            <div class="crumbs">
              <span class="crumb-dot" aria-hidden="true"></span>
              <span class="app">Olerite</span>
              <olerite-icon class="sep" name="seta" [size]="13" />
              <strong>{{ currentLabel() }}</strong>
            </div>
          </div>
          <div class="row" style="justify-content:flex-end">
            @if (data.error()) {
              <span class="badge badge-danger badge-dot err" [title]="data.error()">{{ data.error() }}</span>
            }
            <button type="button" class="ghost-btn" (click)="reload()" [disabled]="data.loading()">
              <olerite-icon name="reload" [size]="14" />
              <span class="hide-sm">{{ data.loading() ? 'Sincronizando…' : 'Sincronizar' }}</span>
            </button>
            <button type="button" class="ghost-btn" (click)="signOut()" aria-label="Sair">
              <olerite-icon name="sair" [size]="14" />
              <span class="hide-sm">Sair</span>
            </button>
          </div>
        </header>

        <main class="content">
          <router-outlet />
        </main>
      </div>
    </div>
    <olerite-toaster />
  `,
})
export class ShellComponent implements OnInit, OnDestroy {
  readonly groups = GROUPS;
  readonly auth = inject(AuthService);
  readonly data = inject(DataService);
  private readonly supabase = inject(SupabaseService);
  private readonly router = inject(Router);

  private unsub?: { unsubscribe: () => void };
  readonly currentLabel = signal('Painel');
  readonly module = signal('painel');
  readonly open = signal(false);
  readonly rail = signal(readRail());

  supabaseHost = this.supabase.host;

  ngOnInit(): void {
    this.unsub = this.router.events.subscribe((event) => {
      if ('urlAfterRedirects' in event) this.syncFromUrl(String(event.urlAfterRedirects));
    });
    // A navegação inicial termina antes deste subscribe: sem esta leitura, o rótulo e o
    // acento de módulo ficariam em "Painel" ao abrir /ponto direto pela barra de endereço.
    this.syncFromUrl(this.router.url);
    if (!this.data.db().companies.length) void this.data.load();
  }

  private syncFromUrl(url: string): void {
    const segment = url.split('/')[1] ?? '';
    const entry = FLAT.find((item) => item.path === `/${segment}`) ?? EXTRA[segment];
    this.currentLabel.set(entry?.label ?? 'Painel');
    this.module.set(entry?.module ?? 'painel');
    this.open.set(false);
  }

  ngOnDestroy(): void {
    this.unsub?.unsubscribe();
  }

  toggleRail(): void {
    const next = !this.rail();
    this.rail.set(next);
    try {
      localStorage.setItem(RAIL_KEY, next ? '1' : '0');
    } catch {
      /* modo anônimo: a preferência fica só na sessão */
    }
  }

  openDrawer(): void {
    this.open.set(true);
  }

  closeDrawer(): void {
    this.open.set(false);
  }

  @HostListener('window:keydown.escape')
  onEscape(): void {
    this.closeDrawer();
  }

  isDemo(): boolean {
    return this.data.mode() === 'demo';
  }

  companyName(): string {
    return this.data.db().companies[0]?.name ?? 'Sem empresa carregada';
  }

  initials(): string {
    const name = this.auth.user()?.fullName ?? '';
    return name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('');
  }

  async reload(): Promise<void> {
    await this.data.load();
  }

  async signOut(): Promise<void> {
    await this.auth.signOut();
    await this.router.navigate(['/entrar']);
  }
}

function readRail(): boolean {
  try {
    return localStorage.getItem(RAIL_KEY) === '1';
  } catch {
    return false;
  }
}
