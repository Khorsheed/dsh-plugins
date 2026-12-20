function symbol(path: string) {
  return function Icon({ size }: { size: number }) {
    return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>
  }
}

export const Rooms = symbol('M3 4h14v11H9l-5 4v-4H3zM20 9h1v11l-5-2h-4M7 8h6M7 11h4')
