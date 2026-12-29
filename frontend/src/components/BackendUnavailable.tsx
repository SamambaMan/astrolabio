import { useTranslation } from 'react-i18next';

interface BackendUnavailableProps {
  /** Re-attempts the failed operation (reference load, chart request or ingress fetch). */
  onRetry?: () => void;
  /** Compact variant for narrow slots (input panel, ingress tab): hides the detail line. */
  compact?: boolean;
}

/**
 * Friendly degradation state shown when the backend cannot be reached or
 * answers outside the contract (offline, dev-proxy 5xx/HTML, missing route).
 * Never a crash and never an empty wheel — the user gets an explanation and,
 * where a request can be retried, a retry button.
 */
export function BackendUnavailable({ onRetry, compact = false }: BackendUnavailableProps) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      data-testid="backend-unavailable"
      className={
        compact
          ? 'flex flex-col items-start gap-2 rounded-xl border border-gold-500/50 bg-gold-500/10 p-3 text-xs text-gold-100'
          : 'mx-auto flex max-w-lg flex-col items-center gap-3 rounded-2xl border border-gold-500/50 bg-night-950/60 p-6 text-center'
      }
    >
      <p className={compact ? 'font-semibold text-gold-200' : 'font-display text-xl text-gold-200'}>
        <span aria-hidden="true" className="mr-2">
          ⚠
        </span>
        {t('errors.backendUnavailableTitle')}
      </p>
      <p
        className={
          compact ? 'leading-relaxed text-gold-100/90' : 'text-sm leading-relaxed text-night-200'
        }
      >
        {t('errors.backendUnavailable')}
      </p>
      {!compact && (
        <p className="text-xs leading-relaxed text-night-400">
          {t('errors.backendUnavailableDetail')}
        </p>
      )}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-1 rounded-lg border border-gold-400 bg-gold-500/20 px-4 py-2 text-xs font-semibold text-gold-100 hover:bg-gold-500/30"
        >
          {t('common.retry')}
        </button>
      )}
    </div>
  );
}
