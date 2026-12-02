/**
 * Checks a product barcode (EAN-13, EAN-8, UPC-A or UPC-E written out as 8–14 digits)
 * against its last digit, which is a checksum. This catches most typing mistakes and
 * camera misreads before anything is looked up.
 */
export function isValidBarcode(code: string): boolean {
  if (!/^\d{8,14}$/.test(code)) return false
  const digits = [...code].map(Number)
  const check = digits.pop()!
  // From the right, digits are weighted 3, 1, 3, 1...
  const sum = digits.reverse().reduce((total, digit, i) => total + digit * (i % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === check
}
