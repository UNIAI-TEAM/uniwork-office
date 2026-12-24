import type { shapeLabelsZh } from './zh'

export { shapeLabelsZh } from './zh'
export { shapeLabelsEn } from './en'
export { shapeLabelsJa } from './ja'
export { shapeLabelsKo } from './ko'
export { shapeLabelsFr } from './fr'
export { shapeLabelsDe } from './de'
export { shapeLabelsEs } from './es'
export { shapeLabelsTh } from './th'
export { shapeLabelsId } from './id'
export { shapeLabelsRu } from './ru'
export { shapeLabelsAr } from './ar'
export { shapeLabelsPt } from './pt'
export { shapeLabelsIt } from './it'
export { shapeLabelsPl } from './pl'
export { shapeLabelsCs } from './cs'
export { shapeLabelsNl } from './nl'
export { shapeLabelsMs } from './ms'
export { shapeLabelsHe } from './he'
export { shapeLabelsHi } from './hi'
export { shapeLabelsHu } from './hu'
export { shapeLabelsVi } from './vi'
export { shapeLabelsZhTW } from './zh-TW'

type ShapeLabels = typeof shapeLabelsZh

/** Editor catalogs expose their keys in different historical orders. */
export function pickShapeLabels<K extends keyof ShapeLabels>(
  labels: ShapeLabels,
  keys: readonly K[],
): Pick<ShapeLabels, K> {
  const selected = {} as Pick<ShapeLabels, K>
  for (const key of keys) selected[key] = labels[key]
  return selected
}
