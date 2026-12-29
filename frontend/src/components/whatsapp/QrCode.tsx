/**
 * QrCode — draws text as a QR code (SVG, no HTML injection: the modules are plain `<rect>` elements).
 * Used for the WhatsApp pairing code, which the phone scans.
 *
 * @module components/whatsapp/QrCode
 */
import { useMemo } from 'react'
import qrcode from 'qrcode-generator'

/** Quiet zone around the code, in modules (the QR standard asks for 4). */
const MARGIN = 4

interface Props {
  text: string
  /** Accessible description. */
  label: string
}

export function QrCode({ text, label }: Props) {
  const modules = useMemo(() => {
    const qr = qrcode(0, 'M')
    qr.addData(text)
    qr.make()
    const count = qr.getModuleCount()
    const dark: Array<[number, number]> = []
    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) {
        if (qr.isDark(row, col)) dark.push([row, col])
      }
    }
    return { count, dark }
  }, [text])

  const size = modules.count + MARGIN * 2
  return (
    <svg
      className="whatsapp-qr"
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      {/* Black on white in every theme: a scanner needs the contrast, not the palette. */}
      <rect width={size} height={size} fill="#fff" />
      {modules.dark.map(([row, col]) => (
        <rect key={`${row}-${col}`} x={col + MARGIN} y={row + MARGIN} width={1} height={1} fill="#000" />
      ))}
    </svg>
  )
}
