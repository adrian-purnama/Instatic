const WAYS: Record<string, string> = {
  qris: 'QRIS', gopay: 'GoPay', shopeepay: 'ShopeePay', bank_transfer: 'bank transfer', echannel: 'Mandiri Bill', credit_card: 'card', cstore: 'store counter',
}
/** The way to pay as people call it. One that is not in the list keeps Midtrans' own name. */
export const paidBy = (method: string) => (Object.hasOwn(WAYS, method) ? WAYS[method]! : method.replace(/_/g, ' '))
