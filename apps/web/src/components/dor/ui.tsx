"use client";

import React, { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2, RefreshCw, WifiOff, X } from "lucide-react";

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

// ─── Surfaces ────────────────────────────────────────────────────

export function Card({
  children,
  className,
  as: Tag = "section",
  ...rest
}: React.HTMLAttributes<HTMLElement> & { as?: "section" | "div" | "article" | "li" }) {
  return (
    <Tag className={cx("rounded-3xl border border-linen bg-white shadow-card", className)} {...rest}>
      {children}
    </Tag>
  );
}

export function SectionHeader({
  title,
  subtitle,
  action,
  id,
}: {
  title: string;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  id?: string;
}) {
  return (
    <div className="mb-4 flex items-end justify-between gap-4">
      <div>
        <h2 id={id} className="font-display text-xl font-semibold tracking-tight text-ink">
          {title}
        </h2>
        {subtitle && <p className="mt-0.5 text-sm text-stone">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

// ─── Buttons ─────────────────────────────────────────────────────

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "soft" | "success";
type ButtonSize = "sm" | "md" | "lg" | "xl";

const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-terra text-white hover:bg-terra-deep shadow-[0_8px_20px_-10px_rgb(196_85_59/0.8)]",
  secondary: "bg-white text-ink border border-linen hover:border-stone/40 hover:bg-sand/60",
  ghost: "text-ink-soft hover:bg-sand",
  danger: "bg-crimson text-white hover:bg-[#931c13] shadow-[0_8px_20px_-10px_rgb(180_35_24/0.8)]",
  soft: "bg-terra-soft text-terra-deep hover:bg-[#f3d8cc]",
  success: "bg-sage text-white hover:bg-[#336648]",
};

const SIZE: Record<ButtonSize, string> = {
  sm: "h-9 px-3.5 text-sm gap-1.5 rounded-xl",
  md: "h-11 px-5 text-[0.95rem] gap-2 rounded-2xl",
  lg: "h-14 px-6 text-lg gap-2.5 rounded-2xl",
  xl: "h-[4.5rem] px-7 text-xl gap-3 rounded-[1.6rem]",
};

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  className,
  children,
  disabled,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize; loading?: boolean }) {
  return (
    <button
      className={cx(
        "inline-flex select-none items-center justify-center font-semibold transition-all duration-150 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50",
        VARIANT[variant],
        SIZE[size],
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

// ─── Status ──────────────────────────────────────────────────────

export type Tone = "good" | "attention" | "critical" | "neutral" | "info" | "brand";

const TONE: Record<Tone, string> = {
  good: "bg-sage-soft text-sage",
  attention: "bg-amber-soft text-amber",
  critical: "bg-crimson-soft text-crimson",
  neutral: "bg-sand text-ink-soft",
  info: "bg-sky-soft text-sky",
  brand: "bg-terra-soft text-terra-deep",
};

export function Badge({ tone = "neutral", children, className }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold", TONE[tone], className)}>
      {children}
    </span>
  );
}

export function Dot({ tone = "neutral" }: { tone?: Tone }) {
  const color = { good: "bg-sage", attention: "bg-amber", critical: "bg-crimson", neutral: "bg-stone", info: "bg-sky", brand: "bg-terra" }[tone];
  return <span className={cx("inline-block h-2 w-2 shrink-0 rounded-full", color)} aria-hidden />;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-2xl bg-sand", className)} aria-hidden />;
}

export function LoadingCard({ lines = 3 }: { lines?: number }) {
  return (
    <Card className="space-y-3 p-6" aria-busy>
      <Skeleton className="h-5 w-1/3" />
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} className="h-4" />
      ))}
      <span className="sr-only">Loading…</span>
    </Card>
  );
}

export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  body?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-linen bg-cream/60 px-6 py-10 text-center">
      {icon && <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-sand text-stone">{icon}</div>}
      <p className="font-semibold text-ink">{title}</p>
      {body && <p className="mt-1 max-w-sm text-sm text-stone">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry, compact }: { message: string; onRetry?: () => void; compact?: boolean }) {
  return (
    <div
      role="alert"
      className={cx(
        "flex items-start gap-3 rounded-2xl border border-crimson/20 bg-crimson-soft/60 text-sm text-crimson",
        compact ? "p-3" : "p-4",
      )}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <p className="flex-1">{message}</p>
      {onRetry && (
        <button onClick={onRetry} className="inline-flex items-center gap-1 font-semibold underline-offset-2 hover:underline">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Retry
        </button>
      )}
    </div>
  );
}

export function PrivateState({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-linen bg-sand/60 p-4 text-sm text-ink-soft">
      <span aria-hidden>🔒</span>
      <p>{message}</p>
    </div>
  );
}

// ─── Forms ───────────────────────────────────────────────────────

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  children: (id: string) => React.ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-ink">
        {label}
      </label>
      {children(id)}
      {error ? <p className="text-xs font-medium text-crimson">{error}</p> : hint ? <p className="text-xs text-stone">{hint}</p> : null}
    </div>
  );
}

export const inputClass =
  "w-full rounded-2xl border border-linen bg-white px-4 py-3 text-[0.95rem] text-ink placeholder:text-stone/70 transition focus:border-terra focus:outline-none focus:ring-4 focus:ring-terra/10";

// ─── Dialog / bottom sheet ───────────────────────────────────────

export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  tone,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "md" | "lg";
  tone?: "critical";
}) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    const first = panel.current?.querySelector<HTMLElement>("input, textarea, select, [data-autofocus]");
    (first || panel.current)?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      previous?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6" role="presentation">
      <div className="absolute inset-0 bg-ink/40 backdrop-blur-[2px]" onClick={onClose} aria-hidden />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx(
          "relative flex max-h-[92vh] w-full animate-rise flex-col rounded-t-[2rem] bg-white shadow-lift outline-none sm:rounded-[2rem]",
          size === "lg" ? "sm:max-w-2xl" : "sm:max-w-lg",
          tone === "critical" && "ring-2 ring-crimson/30",
        )}
      >
        <div className="flex items-start justify-between gap-4 px-6 pt-6">
          <div>
            <h2 id={titleId} className="font-display text-2xl font-semibold tracking-tight text-ink">
              {title}
            </h2>
            {description && <div className="mt-1 text-sm text-stone">{description}</div>}
          </div>
          <button
            onClick={onClose}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-stone hover:bg-sand hover:text-ink"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="scrollbar-thin flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-3 border-t border-linen px-6 py-4">{footer}</div>}
      </div>
    </div>
  );
}

// ─── Toasts ──────────────────────────────────────────────────────

type ToastKind = "success" | "error" | "info";
interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

const ToastContext = createContext<(message: string, kind?: ToastKind) => void>(() => {});

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((message: string, kind: ToastKind = "success") => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev.slice(-2), { id, kind, message }]);
    setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), kind === "error" ? 6000 : 3500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4" aria-live="polite">
        {items.map((t) => (
          <div
            key={t.id}
            role={t.kind === "error" ? "alert" : "status"}
            className={cx(
              "pointer-events-auto flex max-w-md animate-rise items-center gap-2.5 rounded-2xl px-4 py-3 text-sm font-medium text-white shadow-lift",
              t.kind === "error" ? "bg-crimson" : "bg-ink",
            )}
          >
            {t.kind === "success" ? (
              <CheckCircle2 className="h-4 w-4 text-[#9fd8b1]" aria-hidden />
            ) : t.kind === "error" ? (
              <AlertTriangle className="h-4 w-4" aria-hidden />
            ) : (
              <Info className="h-4 w-4" aria-hidden />
            )}
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

// ─── Connectivity ────────────────────────────────────────────────

export function useOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    const t = setTimeout(update, 0);
    return () => {
      clearTimeout(t);
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

export function OfflineBanner({ online, lastSynced }: { online: boolean; lastSynced?: Date | null }) {
  if (online) return null;
  return (
    <div role="status" className="flex items-center justify-center gap-2 bg-ink px-4 py-2 text-center text-sm text-white">
      <WifiOff className="h-4 w-4 shrink-0" aria-hidden />
      You&apos;re offline. Showing what DOR last knew
      {lastSynced ? ` (${lastSynced.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })})` : ""}. Changes need a connection.
    </div>
  );
}

// ─── Identity ────────────────────────────────────────────────────

export function Avatar({ name, tone = "brand", size = "md" }: { name: string; tone?: "brand" | "ink" | "sage"; size?: "sm" | "md" | "lg" }) {
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const toneClass = { brand: "bg-terra-soft text-terra-deep", ink: "bg-ink text-white", sage: "bg-sage-soft text-sage" }[tone];
  const sizeClass = { sm: "h-8 w-8 text-xs", md: "h-10 w-10 text-sm", lg: "h-14 w-14 text-lg" }[size];
  return (
    <span className={cx("grid shrink-0 place-items-center rounded-full font-bold", toneClass, sizeClass)} aria-hidden>
      {initials}
    </span>
  );
}

export function Logo({ className, light }: { className?: string; light?: boolean }) {
  return (
    <span className={cx("inline-flex items-center gap-2", className)}>
      <svg viewBox="0 0 32 32" className="h-8 w-8" aria-hidden>
        <rect width="32" height="32" rx="10" fill={light ? "#fbf7f1" : "#c4553b"} />
        <path d="M7 19c4-7 7-7 9 0s5 7 9 0" fill="none" stroke={light ? "#c4553b" : "#fbf7f1"} strokeWidth="2.6" strokeLinecap="round" />
        <circle cx="7" cy="19" r="2.2" fill={light ? "#c4553b" : "#fbf7f1"} />
        <circle cx="25" cy="19" r="2.2" fill={light ? "#c4553b" : "#fbf7f1"} />
      </svg>
      <span className={cx("font-display text-xl font-semibold tracking-tight", light ? "text-cream" : "text-ink")}>DOR</span>
    </span>
  );
}

// ─── Controls ────────────────────────────────────────────────────

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
  large,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: React.ReactNode;
  disabled?: boolean;
  large?: boolean;
}) {
  const id = useId();
  return (
    <div className={cx("flex items-center justify-between gap-4", disabled && "opacity-60")}>
      <div className="min-w-0">
        <label htmlFor={id} className={cx("block font-semibold text-ink", large ? "text-lg" : "text-[0.95rem]")}>
          {label}
        </label>
        {description && <p className={cx("text-stone", large ? "text-base" : "text-sm")}>{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx(
          "relative shrink-0 rounded-full transition-colors duration-200",
          large ? "h-9 w-16" : "h-7 w-12",
          checked ? "bg-sage" : "bg-linen",
        )}
      >
        <span
          className={cx(
            "absolute top-1 rounded-full bg-white shadow transition-all duration-200",
            large ? "h-7 w-7" : "h-5 w-5",
            checked ? (large ? "left-8" : "left-6") : "left-1",
          )}
          aria-hidden
        />
      </button>
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  large,
}: {
  value: T;
  options: Array<{ value: T; label: React.ReactNode }>;
  onChange: (next: T) => void;
  label: string;
  large?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1 rounded-2xl bg-sand p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            "rounded-xl font-semibold transition",
            large ? "px-4 py-2.5 text-base" : "px-3 py-1.5 text-sm",
            value === o.value ? "bg-white text-ink shadow-sm" : "text-stone hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, hint, tone = "neutral" }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: Tone }) {
  const accent = { good: "text-sage", attention: "text-amber", critical: "text-crimson", neutral: "text-ink", info: "text-sky", brand: "text-terra-deep" }[tone];
  return (
    <div className="rounded-2xl border border-linen bg-white px-4 py-3.5">
      <p className="text-xs font-semibold uppercase tracking-wide text-stone">{label}</p>
      <p className={cx("mt-1 font-display text-2xl font-semibold", accent)}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-stone">{hint}</p>}
    </div>
  );
}

export function FullPageLoader({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="grid min-h-screen place-items-center bg-cream" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-4">
        <span className="animate-pulse">
          <Logo />
        </span>
        <p className="text-sm text-stone">{label}</p>
      </div>
    </div>
  );
}

// ─── Phone calls ─────────────────────────────────────────────────

/** "+916742303000" → "+91 67423 03000"; anything unusual is shown as typed. */
export function formatPhone(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, "");
  const m = digits.match(/^\+91(\d{5})(\d{5})$/);
  if (m) return `+91 ${m[1]} ${m[2]}`;
  return phone;
}

function canDial(): boolean {
  if (typeof window === "undefined") return true;
  return window.matchMedia?.("(pointer: coarse)").matches ?? false;
}

/**
 * A call link that also works on a desktop: the number is always visible next to the label, and on a
 * computer (where `tel:` often does nothing) clicking copies the number and says so instead of failing silently.
 */
export function CallLink({
  phone,
  children,
  className,
  numberClassName,
  showNumber = true,
  ariaLabel,
}: {
  phone: string;
  children?: React.ReactNode;
  className?: string;
  numberClassName?: string;
  showNumber?: boolean;
  ariaLabel?: string;
}) {
  const toast = useToast();
  const pretty = formatPhone(phone);
  const onClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.stopPropagation();
    if (canDial()) return;
    e.preventDefault();
    const copied = () => toast(`Number copied: ${pretty}. Call it from your phone.`, "info");
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(phone).then(copied, () => toast(`Call ${pretty} from your phone`, "info"));
    } else {
      toast(`Call ${pretty} from your phone`, "info");
    }
  };
  return (
    <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} onClick={onClick} className={className} aria-label={ariaLabel ? `${ariaLabel}, ${pretty}` : undefined}>
      {children}
      {showNumber && <span className={cx("tabular-nums", numberClassName ?? "font-normal opacity-80")}>{pretty}</span>}
    </a>
  );
}
