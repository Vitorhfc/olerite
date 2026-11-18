import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ToastService } from '../notifications/toast.service';

@Component({
  selector: 'olerite-toaster',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      :host {
        position: fixed;
        right: 22px;
        bottom: 22px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        z-index: 90;
        max-width: min(420px, calc(100vw - 44px));
      }
      .toast {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        padding: 12px 14px;
        border-radius: var(--radius);
        box-shadow: var(--shadow-lg);
        background: var(--panel);
        border: 1px solid var(--line);
        font-size: 0.86rem;
        animation: slide 0.18s ease;
      }
      .toast.success {
        border-color: #b9e5cd;
        background: var(--success-soft);
        color: var(--success);
      }
      .toast.error {
        border-color: #f0c8bd;
        background: var(--danger-soft);
        color: var(--danger);
      }
      .toast.info {
        border-color: #c3e2ee;
        background: var(--info-soft);
        color: var(--info);
      }
      .mark {
        font-weight: 700;
      }
      button {
        border: none;
        background: transparent;
        color: inherit;
        cursor: pointer;
        font-size: 1rem;
        line-height: 1;
        padding: 0 2px;
      }
      @keyframes slide {
        from {
          opacity: 0;
          transform: translateY(8px);
        }
      }
    `,
  ],
  template: `
    @for (toast of toasts(); track toast.id) {
      <div class="toast" [class]="toast.kind" role="status">
        <span class="mark">{{ icon(toast.kind) }}</span>
        <span class="grow">{{ toast.message }}</span>
        <button type="button" (click)="dismiss(toast.id)" aria-label="Fechar aviso">×</button>
      </div>
    }
  `,
})
export class ToasterComponent {
  private readonly toastService = inject(ToastService);
  readonly toasts = this.toastService.toasts;

  icon(kind: string): string {
    return kind === 'success' ? '✓' : kind === 'error' ? '!' : 'i';
  }

  dismiss(id: number): void {
    this.toastService.dismiss(id);
  }
}
