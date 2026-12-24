const MAX_SIDE = 600

/** The picture as a small JPEG on white, in base64: what the invoice can print. */
export async function shrinkLogo(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    // An SVG without a size of its own reports none.
    const [width, height] = [image.naturalWidth || MAX_SIDE, image.naturalHeight || MAX_SIDE / 2]
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('This browser cannot read the picture.')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1]!
  } catch (err) {
    throw err instanceof DOMException ? new Error('This file is not a picture the browser can open.') : err
  } finally {
    URL.revokeObjectURL(url)
  }
}
