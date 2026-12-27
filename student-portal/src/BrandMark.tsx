import { useId } from 'react'

type BrandMarkProps = {
  size?: number
  className?: string
}

export function BrandMark({ size = 32, className }: BrandMarkProps) {
  const gradientId = useId().replace(/:/g, '')
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gradientId} x1="4" y1="6" x2="28" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#2ED4C8" />
          <stop offset="0.55" stopColor="#00A59C" />
          <stop offset="1" stopColor="#008982" />
        </linearGradient>
      </defs>
      <path
        d="M5.2 8.1c3.7-1.5 7.3-1.25 10.3 1.15v14.7c-3-2.2-6.6-2.45-10.3-1.05V8.1z"
        fill={`url(#${gradientId})`}
      />
      <path
        d="M26.8 8.1c-3.7-1.5-7.3-1.25-10.3 1.15v14.7c3-2.2 6.6-2.45 10.3-1.05V8.1z"
        fill={`url(#${gradientId})`}
        opacity="0.9"
      />
      <path d="M16 9.4v14.4" stroke="#E6F7F6" strokeWidth="1.15" strokeLinecap="round" />
      <path d="M8.2 12.1c1.8-.45 3.5-.3 5 .55" stroke="#E6F7F6" strokeWidth="1" strokeLinecap="round" opacity="0.7" />
      <path d="M23.8 12.1c-1.8-.45-3.5-.3-5 .55" stroke="#E6F7F6" strokeWidth="1" strokeLinecap="round" opacity="0.7" />
    </svg>
  )
}

export function BrandLockup({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? 'brand-lockup compact' : 'brand-lockup'}>
      <BrandMark size={compact ? 28 : 32} />
      <div>
        <strong>Тренажёр FinXXI</strong>
        <span className="brand-pill">Портал студента</span>
      </div>
    </div>
  )
}
