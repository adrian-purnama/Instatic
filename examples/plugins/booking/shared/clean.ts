/** Text the database, the PDF or a header could not hold is dropped here, once. */
export const cleanText = (value: unknown, max: number) =>
  // eslint-disable-next-line no-control-regex
  typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : ''
