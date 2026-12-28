/** Lets the user choose a picture and makes it small enough for the settings. `side` is the shorter side, or the longer one with `whole`. */
export const choosePicture = (side: number, done: (dataUrl: string, name: string) => void, whole = false) => {
  const i = document.createElement('input')
  i.type = 'file'; i.accept = 'image/*'
  i.onchange = () => {
    const f = i.files?.[0]
    if (f) void createImageBitmap(f).then((b) => {
      const c = document.createElement('canvas'), k = whole ? Math.min(1, side / Math.max(b.width, b.height)) : side / Math.min(b.width, b.height)
      c.width = b.width * k; c.height = b.height * k
      c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height)
      done(c.toDataURL('image/jpeg', 0.85), f.name.replace(/\.\w+$/, ''))
    }, () => {})
  }
  i.click()
}
