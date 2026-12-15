function symbol(path: string) {
  return function Icon({ size }: { size: number }) {
    return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>
  }
}

export const Writing = symbol('M4 20h4L21 7l-4-4L4 16zM14 6l4 4M13 20h8')
export const Video = symbol('M3 5h18v14H3zM3 9h18M7 5l2 4m4-4 2 4M10 12l4 2-4 2z')
export const Dev = symbol('M8 6 2 12l6 6M16 6l6 6-6 6M14 3l-4 18')
export const Assets = symbol('M20 8H5a2 2 0 0 1 0-4h13v4M3 6v12a2 2 0 0 0 2 2h15V8M20 12h-5v4h5')
export const Rooms = symbol('M3 4h14v11H9l-5 4v-4H3zM20 9h1v11l-5-2h-4M7 8h6M7 11h4')
