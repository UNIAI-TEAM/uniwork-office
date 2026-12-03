import { buildDocx } from '../../../../packages/docx-engine/tests/helpers/build-docx'

export const glossaryPart = (name: string, body: string) =>
  `<w:docPart><w:docPartPr><w:name w:val="${name}"/><w:category><w:gallery w:val="autoTxt"/></w:category></w:docPartPr><w:docPartBody>${body}</w:docPartBody></w:docPart>`
export const glossaryTemplate = (extra = '') =>
  buildDocx({
    bodyXml: '<w:p><w:r><w:t>Original template body.</w:t></w:r></w:p>',
    extraRels:
      '<Relationship Id="rId90" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/glossaryDocument" Target="glossary/document.xml"/>',
    extraParts: [
      {
        path: 'word/glossary/document.xml',
        contentType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document.glossary+xml',
        xml:
          '<w:glossaryDocument xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docParts>' +
          glossaryPart(
            'Signature',
            '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Alex Doe</w:t></w:r></w:p>',
          ) +
          glossaryPart(
            'Address',
            '<w:p><w:r><w:t>10 Main Street</w:t></w:r></w:p><w:p><w:r><w:t>Springfield</w:t></w:r></w:p>',
          ) +
          extra +
          '</w:docParts></w:glossaryDocument>',
      },
    ],
  })
