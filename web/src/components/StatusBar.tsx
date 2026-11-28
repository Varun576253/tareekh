import type { Copy } from '../i18n';

export function StatusBar({ labels: t }: { labels: Copy }) {
  return (
    <footer className="status-bar quiet-demo-bar" data-testid="demo-status">
      <span>{t.synthetic}</span>
    </footer>
  );
}
