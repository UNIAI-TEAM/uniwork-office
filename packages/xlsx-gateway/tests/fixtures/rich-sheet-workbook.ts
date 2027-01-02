import JSZip from 'jszip'
import { MINIMAL_STYLESHEET_XML } from '../../src/gateway/xlsx-default-styles'
import { buildChartXml } from '../../src/gateway/xlsx-drawing-add'
import {
  applyRedactionNameMirror,
  serializeRedactionPart,
  type SheetRedactionState,
} from '../../src/gateway/xlsx-redaction'

export const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
export const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
export const THREAD_ID = '{11111111-1111-4111-8111-111111111111}'
export const REPLY_ID = '{22222222-2222-4222-8222-222222222222}'
export const PERSON_ID = '{33333333-3333-4333-8333-333333333333}'
export const RICH_MARKS: readonly SheetRedactionState[] = [
  {
    sheetName: 'Data',
    marks: [
      {
        startRow: 1,
        endRow: 1,
        startColumn: 0,
        endColumn: 0,
        label: 'Internal budget',
        previousFill: '#FFFF00',
      },
    ],
  },
]

export const rels = (body: string): string =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`

/** Ordinary workbook with two tables, a chart/picture, notes, a reply thread and withheld cells. */
export async function richSheetWorkbook(
  options: {
    mirrorOnly?: boolean
    /** the withheld cell lost its fill, as when another program moved it away */
    moved?: boolean
    extraSheetRelationship?: string
    queryTable?: boolean
    extraDrawingRelationship?: string
  } = {},
): Promise<Uint8Array> {
  const zip = new JSZip()
  const file = (path: string, value: string) => zip.file(path, value, { createFolders: false })
  const overrides: Record<string, string> = {
    '/xl/workbook.xml':
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
    '/xl/worksheets/sheet1.xml':
      'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml',
    '/xl/styles.xml': 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml',
    '/xl/tables/table1.xml':
      'application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml',
    '/xl/tables/table2.xml':
      'application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml',
    '/xl/drawings/drawing1.xml': 'application/vnd.openxmlformats-officedocument.drawing+xml',
    '/xl/charts/chart1.xml': 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',
    '/xl/comments1.xml': 'application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml',
    '/xl/threadedComments/threadedComment1.xml': 'application/vnd.ms-excel.threadedcomments+xml',
    '/xl/persons/person.xml': 'application/vnd.ms-excel.person+xml',
    ...(!options.mirrorOnly ? { '/xl/gxRedactions.json': 'application/json' } : {}),
  }
  file(
    '[Content_Types].xml',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
      '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>' +
      Object.entries(overrides)
        .map(([path, type]) => `<Override PartName="${path}" ContentType="${type}"/>`)
        .join('') +
      '</Types>',
  )
  file(
    '_rels/.rels',
    rels(`<Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/>`),
  )
  file(
    'xl/workbook.xml',
    applyRedactionNameMirror(
      `<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      RICH_MARKS,
      ['Data'],
    ),
  )
  file(
    'xl/_rels/workbook.xml.rels',
    rels(
      `<Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/>` +
        `<Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/>` +
        '<Relationship Id="rId3" Type="http://schemas.microsoft.com/office/2017/10/relationships/person" Target="persons/person.xml"/>' +
        (!options.mirrorOnly
          ? '<Relationship Id="rId4" Type="https://schemas.genspark.ai/genoffice/2026/relationships/redactions" Target="gxRedactions.json"/>'
          : ''),
    ),
  )
  file(
    'xl/styles.xml',
    MINIMAL_STYLESHEET_XML.replace(
      '</fills>',
      '<fill><patternFill patternType="solid"><fgColor rgb="FFE8E1F5"/></patternFill></fill></fills>',
    ).replace(
      '</cellXfs>',
      '<xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0"/></cellXfs>',
    ),
  )
  file(
    'xl/worksheets/sheet1.xml',
    `<worksheet xmlns="${NS}" xmlns:r="${REL}">` +
      '<dimension ref="A1:D3"/><sheetViews><sheetView tabSelected="1" workbookViewId="0"/></sheetViews><sheetData>' +
      '<row r="1"><c r="A1" t="inlineStr"><is><t>Amount</t></is></c><c r="C1" t="inlineStr"><is><t>Rate</t></is></c></row>' +
      `<row r="2"><c r="A2"${options.moved ? '' : ' s="1"'}><v>10</v></c><c r="B2"><f>SUM(Sales[Amount])+SUM(Rates[Rate])</f><v>32</v></c><c r="C2"><v>1</v></c></row>` +
      '<row r="3"><c r="A3"><v>20</v></c><c r="C3"><v>1</v></c></row></sheetData>' +
      '<drawing r:id="rId1"/><legacyDrawing r:id="rId3"/>' +
      '<tableParts count="2"><tablePart r:id="rId5"/><tablePart r:id="rId6"/></tableParts></worksheet>',
  )
  file(
    'xl/worksheets/_rels/sheet1.xml.rels',
    rels(
      `<Relationship Id="rId1" Type="${REL}/drawing" Target="../drawings/drawing1.xml"/>` +
        `<Relationship Id="rId2" Type="${REL}/comments" Target="../comments1.xml"/>` +
        `<Relationship Id="rId3" Type="${REL}/vmlDrawing" Target="../drawings/vmlDrawing1.vml"/>` +
        '<Relationship Id="rId4" Type="http://schemas.microsoft.com/office/2017/10/relationships/threadedComment" Target="../threadedComments/threadedComment1.xml"/>' +
        `<Relationship Id="rId5" Type="${REL}/table" Target="../tables/table1.xml"/>` +
        `<Relationship Id="rId6" Type="${REL}/table" Target="../tables/table2.xml"/>` +
        (options.extraSheetRelationship ?? ''),
    ),
  )
  const chartAnchor =
    '<xdr:twoCellAnchor><xdr:from><xdr:col>5</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>' +
    '<xdr:to><xdr:col>12</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>16</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>' +
    '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Budget chart"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>'
  const pictureAnchor =
    '<xdr:twoCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>6</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>' +
    '<xdr:to><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>12</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>' +
    '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="3" name="Budget image"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:twoCellAnchor>'
  file(
    'xl/drawings/drawing1.xml',
    '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="' +
      REL +
      '">' +
      chartAnchor +
      pictureAnchor +
      '</xdr:wsDr>',
  )
  file(
    'xl/drawings/_rels/drawing1.xml.rels',
    rels(
      `<Relationship Id="rId1" Type="${REL}/chart" Target="../charts/chart1.xml"/>` +
        `<Relationship Id="rId2" Type="${REL}/image" Target="../media/image1.png"/>` +
        (options.extraDrawingRelationship ?? ''),
    ),
  )
  file(
    'xl/charts/chart1.xml',
    buildChartXml({
      chartType: 'column',
      title: 'Budget',
      series: [
        {
          name: 'Amount',
          categories: ['First', 'Second'],
          values: [10, 20],
          valuesRef: 'Data!$A$2:$A$3',
        },
      ],
    }),
  )
  zip.file(
    'xl/media/image1.png',
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    { base64: true, createFolders: false },
  )
  file(
    'xl/comments1.xml',
    `<comments xmlns="${NS}"><authors><author>tc=${THREAD_ID}</author></authors><commentList><comment ref="A2" authorId="0"><text><t>Budget note</t></text></comment></commentList></comments>`,
  )
  file(
    'xl/drawings/vmlDrawing1.vml',
    '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:x="urn:schemas-microsoft-com:office:excel"><v:shape id="_x0000_s1025" type="#_x0000_t202"><x:ClientData ObjectType="Note"><x:Row>1</x:Row><x:Column>0</x:Column></x:ClientData></v:shape></xml>',
  )
  file(
    'xl/threadedComments/threadedComment1.xml',
    `<ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"><threadedComment ref="A2" id="${THREAD_ID}" personId="${PERSON_ID}" dT="2026-12-03T00:00:00Z"><text>Budget note</text></threadedComment><threadedComment ref="A2" id="${REPLY_ID}" parentId="${THREAD_ID}" personId="${PERSON_ID}" dT="2026-12-03T00:01:00Z"><text>Checked</text></threadedComment></ThreadedComments>`,
  )
  file(
    'xl/persons/person.xml',
    `<personList xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"><person id="${PERSON_ID}" displayName="Alex" userId="alex@example.invalid" providerId="None"/></personList>`,
  )
  for (const [id, name, column, title] of [
    [1, 'Sales', 'A', 'Amount'],
    [2, 'Rates', 'C', 'Rate'],
  ] as const) {
    file(
      `xl/tables/table${id}.xml`,
      `<table xmlns="${NS}" id="${id}" name="${name}" displayName="${name}" ref="${column}1:${column}3"><autoFilter ref="${column}1:${column}3"/><tableColumns count="1"><tableColumn id="1" name="${title}"/></tableColumns><tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`,
    )
  }
  if (options.queryTable)
    file(
      'xl/tables/_rels/table1.xml.rels',
      rels(
        `<Relationship Id="rId1" Type="${REL}/queryTable" Target="../queryTables/queryTable1.xml"/>`,
      ),
    )
  if (!options.mirrorOnly) file('xl/gxRedactions.json', serializeRedactionPart(RICH_MARKS))
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}
