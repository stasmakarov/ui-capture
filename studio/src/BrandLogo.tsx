export function BrandLogo({ size = 36 }: { size?: number }) {
  return (
    <svg
      className="brand-logo"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="9" fill="#1E414F" />
      <path
        d="M7.5 8.2h7.1c1.55 0 2.7.55 3.4 1.55.7-1 1.85-1.55 3.4-1.55h7.1v15.6h-7.1c-1.4 0-2.55.5-3.4 1.45-.85-.95-2-1.45-3.4-1.45H7.5V8.2z"
        fill="#00A59C"
      />
      <path d="M16 10.1v14.1" stroke="#E6F7F6" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M10.2 12.2h3.4M10.2 15.1h3.4M18.4 12.2h3.4M18.4 15.1h3.4" stroke="#E6F7F6" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}
