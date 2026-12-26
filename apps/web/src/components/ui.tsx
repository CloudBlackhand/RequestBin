'use client';

import { Check, Copy, Loader2, Moon, Sun } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

const variants: Record<Variant, string> = {
  primary: 'bg-accent text-accent-fg hover:bg-accent-hover shadow-card',
  secondary: 'bg-surface text-fg border border-line-strong hover:bg-surface-2 shadow-card',
  ghost: 'text-fg-muted hover:bg-surface-3 hover:text-fg',
  danger: 'bg-surface text-danger border border-line-strong hover:bg-danger-soft shadow-card',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  loading,
  className = '',
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: 'sm' | 'md' | 'lg' | 'icon-sm' | 'icon-md';
  loading?: boolean;
}) {
  const sizes = {
    sm: 'h-7 px-2.5 text-xs',
    md: 'h-8 px-3 text-[13px]',
    lg: 'h-11 px-6 text-sm',
    'icon-sm': 'size-7 text-xs',
    'icon-md': 'size-8 text-[13px]',
  };
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${sizes[size]} ${variants[variant]} ${className}`}
    >
      {loading && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    el.remove();
    return ok;
  }
}

export function CopyButton({
  text,
  label = 'Copy',
  variant = 'secondary',
  size = 'sm',
  iconOnly,
  className,
}: {
  text: string | (() => string);
  label?: string;
  variant?: Variant;
  size?: 'sm' | 'md';
  iconOnly?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onClick = async () => {
    if (await copyToClipboard(typeof text === 'function' ? text() : text)) {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    }
  };
  return (
    <Button
      variant={variant}
      size={iconOnly ? (size === 'md' ? 'icon-md' : 'icon-sm') : size}
      onClick={onClick}
      className={className}
      aria-label={iconOnly ? `${label}${copied ? ' (copied)' : ''}` : undefined}
      title={iconOnly ? label : undefined}
    >
      {copied ? (
        <Check className="size-3.5 text-success" aria-hidden />
      ) : (
        <Copy className="size-3.5" aria-hidden />
      )}
      {!iconOnly && <span aria-live="polite">{copied ? 'Copied' : label}</span>}
    </Button>
  );
}

export function MethodBadge({ method, size = 'sm' }: { method: string; size?: 'sm' | 'lg' }) {
  const key = method.toLowerCase();
  const known = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head'].includes(key);
  const color = `var(--m-${known ? key : 'options'})`;
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded font-mono font-semibold tracking-wide ${
        size === 'lg' ? 'h-6 px-2 text-xs' : 'h-[18px] w-[58px] text-[10px]'
      }`}
      style={{ color, background: `color-mix(in oklab, ${color} 13%, transparent)` }}
    >
      {method}
    </span>
  );
}

export function Logo({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-semibold tracking-tight ${className}`}>
      <svg viewBox="0 0 24 24" className="size-5 text-accent" aria-hidden fill="none">
        <rect x="3" y="3" width="18" height="18" rx="5" stroke="currentColor" strokeWidth="2" />
        <path
          d="M7.5 9.5h9M7.5 12.5h6M7.5 15.5h3"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
      RequestBin
    </span>
  );
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<'light' | 'dark' | null>(null);
  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  }, []);
  const toggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('requestbin:theme', next);
    } catch {
      /* storage unavailable: theme applies for this session only */
    }
    setTheme(next);
  };
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      onClick={toggle}
      aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      title="Toggle theme"
    >
      {theme === 'dark' ? (
        <Sun className="size-4" aria-hidden />
      ) : (
        <Moon className="size-4" aria-hidden />
      )}
    </Button>
  );
}

export function Dialog({
  open,
  onClose,
  title,
  wide,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  wide?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => onClose(), [onClose]);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus();
    };
  }, [open, close]);
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4 backdrop-blur-[2px]"
      onMouseDown={close}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
        className={`rb-pop max-h-[90dvh] w-full overflow-y-auto rounded-xl border border-line bg-surface p-5 shadow-pop ${wide ? 'max-w-xl' : 'max-w-sm'}`}
      >
        <h2 className="text-base font-semibold">{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  onConfirm,
  onCancel,
  busy,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  return (
    <Dialog open={open} onClose={onCancel} title={title}>
      <p className="mt-1.5 text-[13px] text-fg-muted">{description}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onCancel} data-autofocus>
          Cancel
        </Button>
        <Button
          onClick={onConfirm}
          loading={busy}
          className="!border-transparent !bg-danger !text-white hover:opacity-90"
        >
          {confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`rb-skeleton rounded ${className}`} aria-hidden />;
}

export function Spinner({ className = '' }: { className?: string }) {
  return <Loader2 className={`animate-spin ${className}`} aria-hidden />;
}
