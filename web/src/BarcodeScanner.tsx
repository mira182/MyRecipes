import { useEffect, useRef } from 'react'
import { isValidBarcode } from '@myrecipes/shared'

/** The camera can only be used over HTTPS, or on this computer (localhost). */
export const canScan = () => window.isSecureContext && Boolean(navigator.mediaDevices?.getUserMedia)

/**
 * Shows the camera and reads product barcodes. The ZXing reader loads only when
 * scanning starts. The camera turns off as soon as a valid code is read, or when
 * this component closes.
 */
export function BarcodeScanner({ onCode, onError, label }: {
  onCode: (code: string) => void
  /** Error code for the locale files: cameraDenied, cameraMissing or cameraFailed. */
  onError: (code: string) => void
  label: string
}) {
  const video = useRef<HTMLVideoElement>(null)
  // Kept in refs so a new render doesn't restart the camera.
  const handlers = useRef({ onCode, onError })
  handlers.current = { onCode, onError }

  useEffect(() => {
    let stopped = false
    let stop = () => {}
    void (async () => {
      try {
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] =
          await Promise.all([import('@zxing/browser'), import('@zxing/library')])
        if (stopped || !video.current) return
        const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS,
          [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E]]])
        const reader = new BrowserMultiFormatReader(hints)
        const controls = await reader.decodeFromConstraints(
          // The back camera on phones. Computers use whichever camera they have.
          { video: { facingMode: { ideal: 'environment' } } }, video.current,
          (result, _error, scan) => {
            const code = result?.getText()
            // Misreads are common, so wait for a code whose check digit is right.
            if (code && isValidBarcode(code)) {
              scan.stop()
              handlers.current.onCode(code)
            }
          })
        stop = () => controls.stop()
        if (stopped) stop()
      } catch (err) {
        if (stopped) return
        const name = (err as { name?: string }).name
        handlers.current.onError(name === 'NotAllowedError' || name === 'SecurityError' ? 'cameraDenied'
          : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'cameraMissing' : 'cameraFailed')
      }
    })()
    return () => {
      stopped = true
      stop()
    }
  }, [])

  return <video ref={video} className="scanner" aria-label={label} muted playsInline />
}
