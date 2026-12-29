interface LoadingLabelProps {
  label: string;
  className?: string;
}

/** Inline loading status (spinner + localized label) for slow backend computes. */
export function LoadingLabel({ label, className = '' }: LoadingLabelProps) {
  return (
    <span role="status" className={`inline-flex items-center gap-2 ${className}`}>
      <span
        aria-hidden="true"
        className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-aurora-400 border-t-transparent"
      />
      <span>{label}</span>
    </span>
  );
}
