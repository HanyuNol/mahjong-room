interface StatusBannerProps {
  message: string | null;
  onDismiss: () => void;
}

export function StatusBanner({ message, onDismiss }: StatusBannerProps) {
  if (message === null) return null;
  return (
    <div className="error-banner" role="alert" data-testid="error-banner">
      <span className="error-banner-text">{message}</span>
      <button
        type="button"
        className="error-banner-dismiss"
        data-testid="error-dismiss"
        aria-label="关闭提示"
        onClick={onDismiss}
      >
        关闭
      </button>
    </div>
  );
}
