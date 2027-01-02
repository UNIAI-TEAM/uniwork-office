/**
 * What an operation of a plan does, in the person's language, for the card of "ask". The labels of
 * `@genoffice/xlsx-gateway` are English: the model reads those. Names of sheets, tables and ranges,
 * formulas and the file's own values stay as they are.
 */
import { columnIndex, columnLabel } from '@genoffice/xlsx-gateway/domain/cell-address'
import { describeStyleColor, normalizeStyleColor } from '@genoffice/xlsx-gateway/domain/style-color'
import { normalizePivotPageFields } from '@genoffice/xlsx-gateway/domain/pivot-value-modes'
import type {
  BorderPatch,
  CfRule,
  DvRule,
  FillPatch,
} from '@genoffice/xlsx-gateway/domain/workbook-dsl'
import type { ChangePlan } from '@genoffice/xlsx-gateway/domain/workbook.types'

import type { StringKey, TFunc } from '../i18n/locale'

/** the words the arguments of an operation are picked from */
const WORDS: Record<string, StringKey> = {
  all: 'cardAll',
  top: 'cardTop',
  bottom: 'cardBottom',
  left: 'cardLeft',
  right: 'cardRight',
  center: 'cardCenter',
  solid: 'cardSolid',
  normal: 'cardNormal',
  wide: 'cardWide',
  narrow: 'cardNarrow',
  portrait: 'cardPortrait',
  landscape: 'cardLandscape',
  sum: 'cardSum',
  count: 'cardCount',
  average: 'cardAverage',
  max: 'cardMax',
  min: 'cardMin',
  product: 'cardProduct',
  greaterThan: 'cardGreaterThan',
  lessThan: 'cardLessThan',
  greaterThanOrEqual: 'cardGreaterOrEqual',
  lessThanOrEqual: 'cardLessOrEqual',
  equal: 'cardEqual',
  notEqual: 'cardNotEqual',
  between: 'cardBetween',
  notBetween: 'cardNotBetween',
  contains: 'cardContains',
  notContains: 'cardNotContains',
  beginsWith: 'cardBeginsWith',
  endsWith: 'cardEndsWith',
  column: 'cardColumnChart',
  bar: 'cardBarChart',
  line: 'cardLineChart',
  area: 'cardAreaChart',
  pie: 'cardPieChart',
  doughnut: 'cardDoughnutChart',
  stacked: 'cardStackedSparkline',
}

const FORMAT_FIELDS: Record<string, StringKey> = {
  bold: 'cardBold',
  italic: 'cardItalic',
  underline: 'cardUnderline',
  strikethrough: 'cardStrikethrough',
  fontFamily: 'cardFont',
  fontSize: 'cardFontSize',
  fontColor: 'cardFontColor',
  fillColor: 'cardFillColor',
  fill: 'cardFillColor',
  numberFormat: 'cardNumberFormat',
  horizontalAlign: 'cardAlign',
  verticalAlign: 'cardVerticalAlign',
  wrapText: 'cardWrap',
  textRotation: 'cardRotation',
  indent: 'cardIndent',
}

const word = (value: unknown, t: TFunc): string => {
  const text = String(value)
  return Object.hasOwn(WORDS, text) ? t(WORDS[text]!) : text
}

const colour = (value: unknown): string =>
  describeStyleColor(
    normalizeStyleColor(value as string | { theme: number | string; tint?: number }),
  )

const short = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…` : text

export function formatWords(range: string, format: object, t: TFunc): string {
  const parts = Object.entries(format)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => {
      if (key === 'border') {
        const border = value as BorderPatch
        if (border.type === 'none') return t('cardClearBorders')
        const shade = border.color === undefined ? '' : ` ${colour(border.color)}`
        return `${t('cardBorder', { type: word(border.type, t) })}${shade}`
      }
      const name = Object.hasOwn(FORMAT_FIELDS, key) ? t(FORMAT_FIELDS[key]!) : key
      if (value === null) return t('cardClearFormat', { name })
      if (key === 'fontColor' || key === 'fillColor') return `${name} ${colour(value)}`
      if (key === 'fill') {
        const fill = value as FillPatch
        if ('gradient' in fill) {
          const colors = fill.gradient.stops.map((stop) => colour(stop.color)).join(' → ')
          return `${name} ${t('cardGradient', { colors })}`
        }
        return `${name} ${word(fill.pattern, t)} ${colour(fill.fg)}`
      }
      if (value === true) return name
      if (value === false) return t('cardNoFormat', { name })
      return `${name} ${word(value, t)}`
    })
  return `${range}: ${parts.join(', ')}`
}

function conditionWords(rule: CfRule, t: TFunc): string {
  switch (rule.kind) {
    case 'number': {
      const value =
        rule.value2 === undefined
          ? String(rule.value)
          : t('cardAnd', { from: rule.value, to: rule.value2 })
      return `${word(rule.operator, t)} ${value}`
    }
    case 'text':
      return `${word(rule.operator, t)} "${rule.text}"`
    case 'blank':
      return t(rule.blank ? 'cardEmpty' : 'cardNotEmpty')
    case 'duplicate':
      return t(rule.unique ? 'cardUnique' : 'cardDuplicate')
    case 'top10':
      return t(rule.bottom ? 'cardBottomRank' : 'cardTopRank', {
        rank: `${rule.rank}${rule.percent ? '%' : ''}`,
      })
    case 'formula':
      return rule.formula
    case 'colorScale':
      return t('cardColorScale', { from: rule.minColor, to: rule.maxColor })
    case 'dataBar':
      return `${t('cardDataBar')}${rule.color ? ` ${rule.color}` : ''}`
  }
}

function validationWords(rule: DvRule, t: TFunc): string {
  switch (rule.kind) {
    case 'list':
      return t('cardList', {
        values: `${rule.values.slice(0, 5).join(', ')}${rule.values.length > 5 ? ', …' : ''}`,
      })
    case 'listRef':
      return t('cardListFrom', { range: rule.range })
    case 'numberBetween':
      return t('cardNumberBetween', { from: rule.min, to: rule.max })
    case 'dateBetween':
      return t('cardDateBetween', { from: rule.start, to: rule.end })
    case 'checkbox':
      return t('cardCheckbox')
    case 'formula':
      return t('cardCustomFormula', { formula: rule.formula })
  }
}

/** `label` is the gateway's own line, for an operation this has no words for */
export function operationWords(
  { op, label }: ChangePlan['structuralChanges'][number],
  t: TFunc,
  sheetName: (sheetId: string) => string,
): string {
  const lastColumn = (first: string, count: number): string =>
    columnLabel(columnIndex(first) + count - 1)
  switch (op.op) {
    case 'fill_range':
      return t('cardFill', { source: op.source, target: op.target })
    case 'copy_range': {
      const filter = op.filterColumn
        ? t('cardCopyFiltered', {
            column: op.filterColumn,
            values: (op.filterValues ?? []).join(', '),
          })
        : ''
      return `${t('cardCopy', { source: op.source, target: op.target })}${filter}`
    }
    case 'move_range':
      return t('cardMove', { source: op.source, target: op.target })
    case 'convert_to_values':
      return t('cardToValues', { range: op.range })
    case 'clear_range':
      return t('cardClear', { range: op.range })
    case 'find_replace':
      return t('cardReplace', { find: op.find, replace: op.replace, range: op.range })
    case 'sort_range':
      return t(op.order === 'asc' ? 'cardSortAsc' : 'cardSortDesc', {
        range: op.range,
        column: op.byColumn,
      })
    case 'insert_rows':
      return op.count === 1
        ? t('cardInsertRow', { row: op.row })
        : t('cardInsertRows', { count: op.count, row: op.row })
    case 'delete_rows':
      return op.count === 1
        ? t('cardDeleteRow', { row: op.row })
        : t('cardDeleteRows', { from: op.row, to: op.row + op.count - 1 })
    case 'insert_cols':
      return op.count === 1
        ? t('cardInsertColumn', { column: op.column })
        : t('cardInsertColumns', { count: op.count, column: op.column })
    case 'delete_cols':
      return op.count === 1
        ? t('cardDeleteColumn', { column: op.column })
        : t('cardDeleteColumns', { from: op.column, to: lastColumn(op.column, op.count) })
    case 'add_sheet': {
      const size =
        op.rows || op.columns
          ? t('cardSheetSize', { rows: op.rows ?? 1000, columns: op.columns ?? 20 })
          : ''
      return `${t('cardAddSheet', { name: op.name })}${size}`
    }
    case 'delete_sheet':
      return t('cardDeleteSheet', { sheet: sheetName(op.sheetId) })
    case 'duplicate_sheet': {
      const as = op.name ? t('cardAs', { name: op.name }) : ''
      return `${t('cardDuplicateSheet', { sheet: sheetName(op.sheetId) })}${as}`
    }
    case 'set_sheet_hidden':
      return t(op.hidden ? 'cardHideSheet' : 'cardUnhideSheet', { sheet: sheetName(op.sheetId) })
    case 'move_sheet':
      return t('cardMoveSheet', { sheet: sheetName(op.sheetId), position: op.position })
    case 'delete_visual':
      return t('cardDeleteVisual', { id: op.visualId })
    case 'delete_table':
      return t('cardDeleteTable', { name: op.tableName })
    case 'add_sparkline':
      return t('cardSparklines', { type: word(op.type, t), range: op.dataRange })
    case 'merge_cells':
      return t('cardMerge', { range: op.range })
    case 'unmerge_cells':
      return t('cardUnmerge', { range: op.range })
    case 'set_row_height':
      return op.count === 1
        ? t('cardRowHeight', { row: op.row, height: op.heightPoints })
        : t('cardRowsHeight', {
            from: op.row,
            to: op.row + op.count - 1,
            height: op.heightPoints,
          })
    case 'set_col_width':
      return op.count === 1
        ? t('cardColumnWidth', { column: op.column, width: op.widthPx })
        : t('cardColumnsWidth', {
            from: op.column,
            to: lastColumn(op.column, op.count),
            width: op.widthPx,
          })
    case 'edit_chart': {
      const parts: string[] = []
      if (op.title !== undefined) parts.push(t('cardTitle', { title: op.title }))
      if (op.chartType !== undefined) {
        parts.push(t('cardType', { type: word(op.chartType, t) }))
      }
      if (op.seriesColors && Object.keys(op.seriesColors).length > 0) {
        const colors = Object.entries(op.seriesColors)
          .map(([i, c]) => `#${i}→${c}`)
          .join(', ')
        parts.push(t('cardSeriesColors', { colors }))
      }
      if (op.legend !== undefined) {
        parts.push(
          op.legend === 'none'
            ? t('cardHideLegend')
            : t('cardLegend', { position: word(op.legend, t) }),
        )
      }
      const category = op.axisTitles?.category
      if (category !== undefined) {
        parts.push(
          category === null
            ? t('cardClearCategoryTitle')
            : t('cardCategoryTitle', { title: category }),
        )
      }
      const value = op.axisTitles?.value
      if (value !== undefined) {
        parts.push(
          value === null ? t('cardClearValueTitle') : t('cardValueTitle', { title: value }),
        )
      }
      for (const entry of op.seriesData ?? []) {
        const detail = [
          entry.name === undefined ? '' : t('cardSeriesName', { name: entry.name }),
          entry.valuesRange === undefined
            ? ''
            : t('cardSeriesValues', { range: entry.valuesRange }),
          entry.categoriesRange === undefined
            ? ''
            : t('cardSeriesCategories', { range: entry.categoriesRange }),
        ]
          .filter(Boolean)
          .join(' ')
        parts.push(t('cardSeries', { index: entry.index, detail }))
      }
      // what it changes that has no words here is still said by the gateway's line
      return parts.length > 0
        ? t('cardEditChart', { chart: op.chartPath, parts: parts.join(', ') })
        : label
    }
    case 'add_chart': {
      const title = op.title ? ` "${op.title}"` : ''
      return `${t('cardAddChart', { type: word(op.chartType, t), range: op.dataRange })}${title}`
    }
    case 'add_shape':
      return op.shapeType === 'textbox'
        ? t('cardAddTextBox', { cell: op.anchorCell })
        : t('cardAddShape', { type: op.shapeType, cell: op.anchorCell })
    case 'edit_shape': {
      const parts = [
        op.text === undefined ? '' : t('cardText', { text: short(op.text, 40) }),
        op.fillColor === undefined ? '' : t('cardShapeFill', { color: String(op.fillColor) }),
        op.anchorCell === undefined ? '' : t('cardMoveTo', { cell: op.anchorCell }),
      ].filter(Boolean)
      return t('cardEditShape', { id: op.visualId, parts: parts.join(', ') })
    }
    case 'add_image':
      return t(op.placement === 'inCell' ? 'cardImageInCell' : 'cardImage', {
        name: op.path.split('/').pop() ?? op.path,
        cell: op.anchorCell,
      })
    case 'add_table':
      return op.name
        ? t('cardAddNamedTable', { name: op.name, range: op.range })
        : t('cardAddTable', { range: op.range })
    case 'add_table_row':
      return op.row === undefined
        ? t('cardTableRowEnd', { count: op.count ?? 1, table: op.tableName })
        : t('cardTableRowAt', { count: op.count ?? 1, table: op.tableName, row: op.row })
    case 'add_table_column':
      return t('cardTableColumn', { column: op.columnName, table: op.tableName })
    case 'delete_table_row':
      return t('cardDeleteTableRows', {
        count: op.count ?? 1,
        table: op.tableName,
        row: op.row,
      })
    case 'delete_table_column':
      return t('cardDeleteTableColumns', {
        count: op.count ?? 1,
        table: op.tableName,
        column: op.column,
      })
    case 'add_pivot': {
      const list = (fields: unknown): string[] =>
        fields === undefined ? [] : Array.isArray(fields) ? fields.map(String) : [String(fields)]
      const columns = list(op.columnField)
      const filters = normalizePivotPageFields(op.pageFields ?? []).map((page) =>
        page.item === undefined ? page.field : `${page.field}=${page.item}`,
      )
      const values = (op.values ?? []).map((v) => `${word(v.agg, t)} ${v.field}`)
      const fields = [
        t('cardPivotRows', { fields: list(op.rowFields).join(' > ') }),
        columns.length > 0 ? t('cardPivotColumns', { fields: columns.join(' > ') }) : '',
        filters.length > 0 ? t('cardPivotFilters', { fields: filters.join(', ') }) : '',
        t('cardPivotValues', { fields: values.join(', ') }),
      ]
        .filter(Boolean)
        .join(', ')
      const params = { range: op.sourceRange, fields, cell: op.targetCell }
      return op.name ? t('cardNamedPivot', { ...params, name: op.name }) : t('cardPivot', params)
    }
    case 'set_rows_hidden':
      return op.count === 1
        ? t(op.hidden ? 'cardHideRow' : 'cardUnhideRow', { row: op.row })
        : t(op.hidden ? 'cardHideRows' : 'cardUnhideRows', {
            from: op.row,
            to: op.row + op.count - 1,
          })
    case 'set_cols_hidden':
      return op.count === 1
        ? t(op.hidden ? 'cardHideColumn' : 'cardUnhideColumn', { column: op.column })
        : t(op.hidden ? 'cardHideColumns' : 'cardUnhideColumns', {
            from: op.column,
            to: lastColumn(op.column, op.count),
          })
    case 'set_hyperlink':
      return op.target === null
        ? t('cardRemoveLink', { cell: op.address })
        : t('cardLink', { cell: op.address, target: op.target })
    case 'protect_sheet':
      return t(op.protected ? 'cardProtect' : 'cardUnprotect')
    case 'set_filter':
      return t('cardFilter', { range: op.range })
    case 'clear_filter':
      return t('cardRemoveFilter')
    case 'set_filter_criteria':
      return op.values === null
        ? t('cardClearCriteria', { column: op.column })
        : t('cardCriteria', { column: op.column, count: op.values.length })
    case 'add_conditional_format':
      return t('cardConditional', { range: op.range, rule: conditionWords(op.rule, t) })
    case 'clear_conditional_formats':
      return t('cardClearConditional')
    case 'set_data_validation':
      return op.validation === null
        ? t('cardClearValidation', { range: op.range })
        : t('cardValidation', { range: op.range, rule: validationWords(op.validation, t) })
    case 'add_defined_name':
      return t('cardDefineName', { name: op.name, ref: op.ref })
    case 'delete_defined_name':
      return t('cardDeleteName', { name: op.name })
    case 'set_page_setup': {
      const parts: string[] = []
      if (op.orientation !== undefined) parts.push(word(op.orientation, t))
      if (op.paperSize !== undefined) parts.push(t('cardPaper', { size: op.paperSize }))
      if (op.scale !== undefined) parts.push(t('cardScale', { scale: op.scale }))
      if (op.fitToWidth !== undefined) {
        parts.push(t('cardFitWidth', { pages: op.fitToWidth || 'auto' }))
      }
      if (op.fitToHeight !== undefined) {
        parts.push(t('cardFitHeight', { pages: op.fitToHeight || 'auto' }))
      }
      if (op.margins !== undefined) {
        const kind = typeof op.margins === 'string' ? word(op.margins, t) : t('cardCustom')
        parts.push(t('cardMargins', { kind }))
      }
      if (op.printGridlines !== undefined) {
        parts.push(t(op.printGridlines ? 'cardPrintGridlines' : 'cardNoGridlines'))
      }
      if (op.printHeadings !== undefined) {
        parts.push(t(op.printHeadings ? 'cardPrintHeadings' : 'cardNoHeadings'))
      }
      if (op.printArea !== undefined) {
        parts.push(
          op.printArea === null
            ? t('cardClearPrintArea')
            : t('cardPrintArea', { range: op.printArea }),
        )
      }
      if (op.printTitles !== undefined) {
        parts.push(
          op.printTitles === null
            ? t('cardClearPrintTitles')
            : t('cardPrintTitles', { range: String(op.printTitles) }),
        )
      }
      if (op.header !== undefined) {
        parts.push(t(op.header === null ? 'cardClearHeader' : 'cardHeader'))
      }
      if (op.footer !== undefined) {
        parts.push(t(op.footer === null ? 'cardClearFooter' : 'cardFooter'))
      }
      if (op.rowBreaks !== undefined) {
        parts.push(t('cardRowBreaks', { count: op.rowBreaks.length }))
      }
      if (op.colBreaks !== undefined) {
        parts.push(t('cardColumnBreaks', { count: op.colBreaks.length }))
      }
      return t('cardPageSetup', { parts: parts.join(', ') })
    }
    case 'set_freeze': {
      if (op.rows === 0 && op.columns === 0) return t('cardUnfreeze')
      const parts = [
        op.rows > 0 ? t('cardFirstRows', { count: op.rows }) : '',
        op.columns > 0 ? t('cardFirstColumns', { count: op.columns }) : '',
      ].filter(Boolean)
      return t('cardFreeze', { parts: parts.join(', ') })
    }
    case 'set_note':
      return op.text === null
        ? t('cardRemoveNote', { cell: op.address })
        : t('cardNote', { cell: op.address, text: short(op.text, 60) })
    case 'refresh_pivot':
      return t('cardRefreshPivot')
    default:
      return label
  }
}
