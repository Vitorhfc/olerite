import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  Directive,
  ElementRef,
  HostListener,
  inject,
  input,
  output,
} from '@angular/core';
import { ORIGIN_LABELS, type ParameterOrigin } from '../../core/domain/models';
import { IconComponent } from './icon';

/** Marcador de posição para projetar conteúdo nos blocos do modal. */
@Directive({ selector: '[oleriteModalFooter]' })
export class ModalFooterDirective {}

@Directive({ selector: '[oleriteHeaderActions]' })
export class HeaderActionsDirective {}

@Component({
  selector: 'olerite-page-header',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  styles: [
    `
      :host {
        display: block;
      }
      .head {
        display: flex;
        align-items: flex-end;
        justify-content: space-between;
        gap: var(--gap);
        flex-wrap: wrap;
      }
      .title {
        display: flex;
        align-items: flex-start;
        gap: 13px;
        min-width: 0;
      }
      .mark {
        width: 40px;
        height: 40px;
        border-radius: 13px;
        flex: none;
        display: grid;
        place-items: center;
        background: var(--accent-soft);
        color: var(--accent-ink);
        border: 1px solid var(--accent-line);
      }
      .text {
        min-width: 0;
      }
      .eyebrow {
        display: flex;
        align-items: center;
        gap: 7px;
        font-size: 0.7rem;
        text-transform: uppercase;
        letter-spacing: 0.11em;
        font-weight: 680;
        color: var(--accent-ink);
        margin-bottom: 3px;
      }
      .eyebrow::before {
        content: '';
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: var(--accent);
        flex: none;
      }
      .desc {
        color: var(--ink-soft);
        font-size: 0.89rem;
        margin-top: 5px;
        max-width: 74ch;
      }
      @media (max-width: 720px) {
        .head {
          align-items: flex-start;
        }
        .head-actions {
          justify-content: flex-start;
        }
      }
    `,
  ],
  template: `
    <header class="head">
      <div class="title">
        @if (icon()) {
          <span class="mark" aria-hidden="true"><olerite-icon [name]="icon()" [size]="19" /></span>
        }
        <div class="text">
          @if (eyebrow()) {
            <div class="eyebrow">{{ eyebrow() }}</div>
          }
          <h1>{{ title() }}</h1>
          @if (description()) {
            <p class="desc">{{ description() }}</p>
          }
        </div>
      </div>
      <div class="head-actions">
        <ng-content select="[oleriteHeaderActions]" />
      </div>
    </header>
  `,
})
export class PageHeaderComponent {
  readonly title = input('');
  readonly eyebrow = input('');
  readonly description = input('');
  readonly icon = input('');
}

@Component({
  selector: 'olerite-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      .icon-btn {
        border: none;
        background: transparent;
        font-size: 1.25rem;
        line-height: 1;
        color: var(--muted);
        cursor: pointer;
        width: 32px;
        height: 32px;
        display: grid;
        place-items: center;
        border-radius: 8px;
      }
      .icon-btn:hover {
        background: var(--brand-50);
        color: var(--brand-800);
      }
    `,
  ],
  template: `
    <div class="overlay" (click)="onBackdrop($event)">
      <div
        class="modal"
        tabindex="-1"
        role="dialog"
        aria-modal="true"
        [attr.aria-label]="title()"
        [class.modal--wide]="size() === 'wide'"
        [class.modal--narrow]="size() === 'narrow'"
      >
        <header class="modal-header">
          <div>
            <h2>{{ title() }}</h2>
            @if (subtitle()) {
              <p class="muted small">{{ subtitle() }}</p>
            }
          </div>
          <button type="button" class="icon-btn" (click)="closed.emit()" aria-label="Fechar">×</button>
        </header>
        <div class="modal-body">
          <ng-content />
        </div>
        <footer class="modal-footer">
          <ng-content select="[oleriteModalFooter]" />
        </footer>
      </div>
    </div>
  `,
})
export class ModalComponent implements AfterViewInit {
  readonly title = input('');
  readonly subtitle = input('');
  readonly size = input<'normal' | 'wide' | 'narrow'>('normal');
  readonly closed = output<void>();
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);

  ngAfterViewInit(): void {
    // aria-modal sem foco dentro do diálogo deixa o Tab na página de trás.
    const box = this.el.nativeElement.querySelector('.modal') as HTMLElement | null;
    box?.focus();
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closed.emit();
  }

  onBackdrop(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.closed.emit();
  }
}

@Component({
  selector: 'olerite-empty',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="empty">
      <div class="empty-icon">{{ icon() }}</div>
      <strong>{{ title() }}</strong>
      @if (description()) {
        <p class="small">{{ description() }}</p>
      }
      <ng-content />
    </div>
  `,
})
export class EmptyStateComponent {
  readonly icon = input('○');
  readonly title = input('Nada por aqui');
  readonly description = input('');
}

@Component({
  selector: 'olerite-stat',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      :host {
        display: block;
      }
      .card {
        height: 100%;
      }
      .card[data-tone='success'] {
        background: linear-gradient(160deg, var(--success-soft), var(--panel) 70%);
      }
      .card[data-tone='warning'] {
        background: linear-gradient(160deg, var(--warning-soft), var(--panel) 70%);
      }
      .card[data-tone='info'] {
        background: linear-gradient(160deg, var(--info-soft), var(--panel) 70%);
      }
      .card[data-tone='lavender'] {
        background: linear-gradient(160deg, var(--lavender), var(--panel) 70%);
      }
    `,
  ],
  template: `
    <article class="card" [attr.data-tone]="tone()">
      <div class="stat">
        <span class="stat-label">{{ label() }}</span>
        <span class="stat-value">{{ value() }}</span>
        @if (hint()) {
          <span class="stat-hint">{{ hint() }}</span>
        }
      </div>
    </article>
  `,
})
export class StatCardComponent {
  readonly label = input('');
  readonly value = input('');
  readonly hint = input('');
  readonly tone = input<'neutral' | 'success' | 'warning' | 'info' | 'lavender'>('neutral');
}

@Component({
  selector: 'olerite-origin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="badge" [class]="variant()" [title]="label()">{{ label() }}</span>`,
})
export class OriginChipComponent {
  readonly origin = input<ParameterOrigin>('manual');

  label(): string {
    return ORIGIN_LABELS[this.origin()];
  }

  variant(): string {
    switch (this.origin()) {
      case 'receipt':
        return 'badge-success';
      case 'specification':
        return 'badge-info';
      case 'inferred':
        return 'badge-lav';
      case 'imported':
        return 'badge-warning';
      default:
        return 'badge-neutral';
    }
  }
}
