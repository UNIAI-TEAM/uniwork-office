import JSZip from 'jszip'
import { buildDocx } from './build-docx'

const IMAGE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image'
export const OTHER_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const graphic = (id: number, link: string) =>
  `<wp:extent cx="914400" cy="457200"/><wp:docPr id="${id}" name="Picture ${id}"/>` +
  '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
  `<pic:pic><pic:blipFill><a:blip r:embed="rId1" r:link="${link}"/></pic:blipFill>` +
  '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="457200"/></a:xfrm></pic:spPr></pic:pic>' +
  '</a:graphicData></a:graphic>'
/** a floating logo alone in its paragraph, then a picture in a line of text */
const HEADER =
  '<w:p><w:r><w:drawing><wp:anchor behindDoc="0" simplePos="0" locked="0" layoutInCell="1" allowOverlap="1" relativeHeight="2">' +
  '<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>457200</wp:posOffset></wp:positionH>' +
  '<wp:positionV relativeFrom="page"><wp:posOffset>228600</wp:posOffset></wp:positionV>' +
  `${graphic(11, 'rId2').replace('<wp:docPr', '<wp:wrapNone/><wp:docPr')}</wp:anchor></w:drawing></w:r></w:p>` +
  `<w:p><w:r><w:t xml:space="preserve">Company </w:t></w:r><w:r><w:drawing><wp:inline>${graphic(12, 'rId3')}</wp:inline></w:drawing></w:r></w:p>`
const RELS =
  `<Relationship Id="rId1" Type="${IMAGE_REL}" Target="media/image1.png"/>` +
  `<Relationship Id="rId2" Type="${IMAGE_REL}" Target="file:///C:/art/logo.png" TargetMode="External"/>` +
  `<Relationship Id="rId3" Type="${IMAGE_REL}" Target="file:///C:/art/mark.png" TargetMode="External"/>`

export async function linkedPictureDocument(
  kind: 'header' | 'footer' = 'header',
  folder = '',
  duplicateId = false,
) {
  const bytes = await buildDocx({
    bodyXml: '<w:p><w:r><w:t>body</w:t></w:r></w:p>',
    withImage: true,
    [kind + 'Xml']: duplicateId ? HEADER.replace('id="12"', 'id="11"') : HEADER,
    [kind + 'RelsXml']: RELS,
  })
  if (!folder) return bytes
  const zip = await JSZip.loadAsync(bytes)
  const name = kind + '1.xml'
  for (const suffix of [name, '_rels/' + name + '.rels']) {
    const path = 'word/' + suffix
    const xml = await zip.file(path)!.async('string')
    zip.remove(path)
    zip.file(
      'word/' + folder + suffix,
      xml.replace(
        'media/image1.png',
        '../'.repeat(folder.split('/').length - 1) + 'media/image1.png',
      ),
    )
  }
  for (const path of ['[Content_Types].xml', 'word/_rels/document.xml.rels']) {
    zip.file(path, (await zip.file(path)!.async('string')).replaceAll(name, folder + name))
  }
  return zip.generateAsync({ type: 'uint8array' })
}
