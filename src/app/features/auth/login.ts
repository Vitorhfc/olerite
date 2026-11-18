import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { SupabaseConfigService } from '../../core/config/supabase-config.service';
import { IconComponent } from '../../shared/components/icon';

@Component({
  selector: 'olerite-login',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IconComponent],
  styles: [
    `
      :host {
        display: block;
        min-height: 100vh;
      }
      .wrap {
        display: grid;
        grid-template-columns: 1.05fr 0.95fr;
        min-height: 100vh;
      }
      .pitch {
        background: linear-gradient(150deg, #0f3325, #17493a 55%, #1f6b4f);
        color: #eaf7f0;
        padding: 54px 56px;
        display: flex;
        flex-direction: column;
        gap: 26px;
      }
      .pitch h1 {
        color: #fff;
        font-size: 2.1rem;
        max-width: 20ch;
      }
      .pitch p {
        color: #bcdccd;
        max-width: 46ch;
      }
      .features {
        display: grid;
        gap: 12px;
        margin-top: auto;
      }
      .feature {
        display: flex;
        gap: 12px;
        align-items: flex-start;
        background: rgba(255, 255, 255, 0.07);
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: var(--radius);
        padding: 13px 15px;
        font-size: 0.86rem;
      }
      .brand {
        display: flex;
        align-items: center;
        gap: 12px;
      }
      .mark {
        width: 40px;
        height: 40px;
        border-radius: 13px;
        background: linear-gradient(140deg, #86d9b0, #3aa277);
        display: grid;
        place-items: center;
        color: #0d2a1f;
      }
      .brand-name {
        font-size: 1.15rem;
        font-weight: 700;
      }
      .brand-sub {
        font-size: 0.74rem;
        color: #a7cdbc;
      }
      .form {
        display: grid;
        place-items: center;
        padding: 40px 28px;
      }
      .card {
        width: min(420px, 100%);
        display: flex;
        flex-direction: column;
        gap: 16px;
      }
      .or {
        display: flex;
        align-items: center;
        gap: 12px;
        color: var(--muted);
        font-size: 0.78rem;
      }
      .or::before,
      .or::after {
        content: '';
        flex: 1;
        height: 1px;
        background: var(--line);
      }
      @media (max-width: 900px) {
        .wrap {
          grid-template-columns: 1fr;
        }
        .pitch {
          padding: 34px 26px;
        }
        .features {
          display: none;
        }
      }
    `,
  ],
  template: `
    <div class="wrap">
      <section class="pitch">
        <div class="brand">
          <span class="mark"><olerite-icon name="folha" [size]="22" [stroke]="1.9" /></span>
          <div>
            <div class="brand-name">Olerite</div>
            <div class="brand-sub">gestão de funcionários e valores de pagamento</div>
          </div>
        </div>

        <div>
          <h1>A planilha de folha vira sistema, sem perder o hábito de conferir.</h1>
          <p style="margin-top:12px">
            Cada projeto tem seus funcionários ativos e seu próprio acerto. O sistema calcula o valor a pagar a partir do
            ponto apurado, guarda de onde veio cada regra e devolve a planilha pronta para exportar.
          </p>
        </div>

        <div class="features">
          <div class="feature">
            <olerite-icon name="relampago" [size]="17" />
            <span>Cálculo de horas, atrasos, DSR, INSS e FGTS com as fórmulas que já reproduzem os holerites.</span>
          </div>
          <div class="feature">
            <olerite-icon name="projetos" [size]="17" />
            <span>Parâmetros por projeto com override por funcionário e vigência por competência.</span>
          </div>
          <div class="feature">
            <olerite-icon name="planilhas" [size]="17" />
            <span>Importa o espelho de ponto e exporta a planilha no formato que a equipe já usa.</span>
          </div>
        </div>
      </section>

      <section class="form">
        <form class="card" (ngSubmit)="submit()">
          <div>
            <h2>Entrar</h2>
            @if (!supabase.isConfigured()) {
              <p class="muted small">
                O Supabase ainda não foi configurado neste ambiente. Você pode entrar na demonstração e conectar depois,
                na tela de Conexão.
              </p>
            }
          </div>

          @if (auth.error()) {
            <div class="banner banner-danger">
              <olerite-icon name="alerta" [size]="16" />
              <span>{{ auth.error() }}</span>
            </div>
          }

          <label class="field">
            <span class="field-label">E-mail</span>
            <input class="input" type="email" name="email" [(ngModel)]="email" autocomplete="username" placeholder="voce@empresa.com" />
          </label>

          <label class="field">
            <span class="field-label">Senha</span>
            <input class="input" type="password" name="password" [(ngModel)]="password" autocomplete="current-password" placeholder="••••••••" />
          </label>

          <button class="btn btn-primary" type="submit" [disabled]="auth.busy()">
            @if (auth.busy()) {
              <span class="spinner"></span>
            }
            Entrar com Supabase
          </button>

          <div class="or">ou</div>

          <button class="btn btn-soft" type="button" (click)="demo()">
            <olerite-icon name="document" [size]="15" />
            Abrir demonstração com os holerites analisados
          </button>

          <p class="hint">
            Na demonstração tudo fica em memória: nenhum lançamento é salvo. As competências agosto, setembro e outubro de
            2026 reproduzem os recibos do funcionário 039609.
          </p>
        </form>
      </section>
    </div>
  `,
})
export class LoginComponent {
  readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  readonly supabase = inject(SupabaseConfigService);

  email = '';
  password = '';

  async submit(): Promise<void> {
    const ok = await this.auth.signIn(this.email.trim(), this.password);
    if (ok) await this.router.navigate(['/painel']);
  }

  async demo(): Promise<void> {
    this.auth.enterDemo();
    await this.router.navigate(['/painel']);
  }
}
