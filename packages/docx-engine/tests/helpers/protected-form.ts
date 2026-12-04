import { buildDocx } from './build-docx'

/** a read-only protected fill-in template: two open cells, two open top-level paragraphs */
const BODY = [
  '<w:p><w:r><w:t>Locked intro</w:t></w:r></w:p>',
  '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="5000"/></w:tblGrid>',
  '<w:tr><w:tc><w:p><w:r><w:t>A. TITLE</w:t></w:r></w:p></w:tc></w:tr>',
  '<w:tr><w:tc><w:p><w:permStart w:id="11" w:edGrp="everyone"/><w:r><w:t>[title]</w:t></w:r><w:permEnd w:id="11"/></w:p></w:tc></w:tr>',
  '<w:tr><w:tc><w:p><w:r><w:t>B. SUMMARY</w:t></w:r></w:p></w:tc></w:tr>',
  '<w:tr><w:tc><w:p><w:permStart w:id="22" w:edGrp="everyone" w:colFirst="0" w:colLast="0"/><w:r><w:t>[first]</w:t></w:r></w:p><w:p><w:r><w:t>second</w:t></w:r></w:p></w:tc></w:tr>',
  '<w:permEnd w:id="22"/>',
  '</w:tbl>',
  '<w:permStart w:id="33" w:edGrp="everyone"/>',
  '<w:p><w:r><w:t>open paragraph</w:t></w:r></w:p>',
  '<w:permEnd w:id="33"/>',
  '<w:p><w:r><w:t>Locked outro</w:t></w:r></w:p>',
].join('')

/** Only the middle word is open; all three runs deliberately have the same style. */
export const INLINE_ANSWER =
  '<w:p><w:r><w:t>Left</w:t></w:r><w:permStart w:edGrp="everyone" w:id=\'3\'/>' +
  '<w:r><w:t>Answer</w:t></w:r><w:permEnd w:id="3"/><w:r><w:t>Right</w:t></w:r></w:p>'

export const PROTECTED_FORM_SETTINGS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
  '<w:documentProtection w:edit="readOnly" w:enforcement="1"/></w:settings>'

export function protectedForm(bodyXml = BODY) {
  return buildDocx({
    bodyXml,
    extraParts: [
      {
        path: 'word/settings.xml',
        xml: PROTECTED_FORM_SETTINGS,
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml',
      },
    ],
  })
}
