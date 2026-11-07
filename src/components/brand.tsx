export function BrandMark({ className = "size-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <circle cx="16" cy="16" r="16" fill="var(--color-copper)" />
      <path d="M16 25.5V9" stroke="#fff7f0" strokeWidth="1.6" strokeLinecap="round" />
      {[11, 14.5, 18, 21.5].map((y, i) => (
        <g key={y} stroke="#fff7f0" strokeWidth="1.6" strokeLinecap="round" fill="none">
          <path d={`M16 ${y} q ${-4.5 + i * 0.6} ${-1.2} ${-6.5 + i} ${-3.6 + i * 0.2}`} />
          <path d={`M16 ${y} q ${4.5 - i * 0.6} ${-1.2} ${6.5 - i} ${-3.6 + i * 0.2}`} />
        </g>
      ))}
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2.5">
      <BrandMark />
      <span className="leading-tight">
        <span className="block text-[15px] font-semibold tracking-tight">Copper Fern</span>
        <span className="block text-xs text-muted">AI receptionist</span>
      </span>
    </span>
  );
}
