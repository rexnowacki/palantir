type PictureInPicture = {
  requestWindow(options: { width: number; height: number }): Promise<Window>
}

export const pictureInPicture = (window as Window & {
  documentPictureInPicture?: PictureInPicture
}).documentPictureInPicture

export async function openPinnedWindow() {
  if (!pictureInPicture) throw new Error('Picture-in-picture is unavailable')
  const child = await pictureInPicture.requestWindow({ width: 320, height: 320 })
  try {
    const doc = child.document
    doc.documentElement.lang = document.documentElement.lang
    doc.title = 'palantir mini-player'
    const base = doc.createElement('base')
    base.href = document.baseURI
    doc.head.appendChild(base)
    for (const style of document.querySelectorAll('link[rel="stylesheet"], style')) {
      doc.head.appendChild(style.cloneNode(true))
    }
    return child
  } catch (error) {
    child.close()
    throw error
  }
}
