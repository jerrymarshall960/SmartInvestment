export function LogoMark({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      role="img"
      aria-label="CreditBook"
    >
      <rect width="64" height="64" rx="14" fill="#0f172a" />
      <path d="M31 23.5 16.5 27.4v16.2L31 39.8V23.5Z" fill="#ffffff" />
      <path d="M33 23.5 47.5 27.4v16.2L33 39.8V23.5Z" fill="#ffffff" />
    </svg>
  );
}

export default function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`flex items-center gap-2.5 ${className}`}>
      <LogoMark className="h-9 w-9 shrink-0" />
      <span className="min-w-0">
        <span className="block text-[11px] font-semibold uppercase leading-none tracking-widest text-emerald-700">
          CreditBook
        </span>
      </span>
    </span>
  );
}
