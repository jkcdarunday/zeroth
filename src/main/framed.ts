import { type NativeImage, nativeImage } from 'electron'
import type { Shown } from '../core/sight'

/** Brings a picture to the size in which it is shown to the model, at the top left of a grey square if it needs one. */
export function framed(image: NativeImage, { width, height, side }: Shown): NativeImage {
  const size = image.getSize(), small = size.width === width && size.height === height ? image : image.resize({ width, height, quality: 'best' })
  if (!side) return small
  const from = small.toBitmap(), row = width * 4, all = Buffer.alloc(side * side * 4, 0x80)
  for (let i = 3; i < all.length; i += 4) all[i] = 0xff
  for (let y = 0; y < height; y++) from.copy(all, y * side * 4, y * row, (y + 1) * row)
  return nativeImage.createFromBitmap(all, { width: side, height: side })
}
