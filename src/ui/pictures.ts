import { getBlob } from '../data/store'

/**
 * Shows the pictures stored in the vault inside rendered notes. The renderer leaves each one as
 * `<img data-mv-image="<id>">` (ui/Markdown); this gives it a blob: URL for the stored picture.
 * Pictures never change once stored (an edit adds a new one), so each URL is made once and kept.
 */
const urls = new Map<string, Promise<string | null>>()

function pictureUrl(id: string): Promise<string | null> {
  let url = urls.get(id)
  if (!url) {
    url = getBlob(id).then((blob) => (blob ? URL.createObjectURL(blob) : null))
    // A picture still on its way from another device is looked up again next time.
    void url.then((u) => {
      if (!u) urls.delete(id)
    })
    urls.set(id, url)
  }
  return url
}

export function loadPictures(root: HTMLElement | null): void {
  root?.querySelectorAll<HTMLImageElement>('img[data-mv-image]').forEach((img) => {
    const id = img.dataset.mvImage
    if (!id || img.getAttribute('src')) return
    img.decoding = 'async'
    img.loading = 'lazy'
    void pictureUrl(id).then(
      (url) => {
        if (url) img.src = url
        else markMissing(img)
      },
      () => markMissing(img),
    )
  })
}

function markMissing(img: HTMLImageElement) {
  img.classList.add('picture-missing')
  img.title = 'This picture is not on this device yet. It arrives with the next sync.'
}
