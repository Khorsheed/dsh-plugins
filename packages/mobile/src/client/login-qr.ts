import qrcode from 'qrcode-generator'

/** Encode the official login URL locally, with a four-module quiet zone. */
export function encodeLoginQR(url: string): { size: number; path: string } {
  const code = qrcode(0, 'M')
  code.addData(url)
  code.make()
  const modules = code.getModuleCount()
  const cells: string[] = []
  for (let y = 0; y < modules; y++) {
    for (let x = 0; x < modules; x++) {
      if (code.isDark(y, x)) cells.push(`M${x + 4} ${y + 4}h1v1h-1z`)
    }
  }
  return { size: modules + 8, path: cells.join('') }
}
