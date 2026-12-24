// @vitest-environment node
import { PDFDocument, PDFSignature, PDFTextField } from 'pdf-lib'
import forge from 'node-forge'
import { beforeAll, expect, it } from 'vitest'
import { signPdf } from '../src/main/pdf-sign'
import { extractPagesBytes } from '../src/main/extract-pages'
import { collectSignatureFields, readPdfSignatures } from '../src/main/pdf-signatures'

const password = 'ordinary-test'
let certificate: Uint8Array

beforeAll(() => {
  const keys = forge.pki.rsa.generateKeyPair(2048)
  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.serialNumber = '01'
  cert.validity.notBefore = new Date(Date.now() - 86400000)
  cert.validity.notAfter = new Date(Date.now() + 86400000)
  const attrs = [{ name: 'commonName', value: 'Ordinary form signer' }]
  cert.setSubject(attrs)
  cert.setIssuer(attrs)
  cert.sign(keys.privateKey, forge.md.sha256.create())
  const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password)
  certificate = Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary')
})

async function application() {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([500, 600])
  page.drawText('Application details')
  const form = pdf.getForm()
  const name = form.createTextField('full_name')
  name.setText('Minh')
  name.addToPage(page, { x: 40, y: 450, width: 180, height: 24 })
  const date = form.createTextField('application_date')
  date.setText('2026-12-05')
  date.addToPage(page, { x: 40, y: 400, width: 180, height: 24 })
  const choice = form.createDropdown('department')
  choice.addOptions(['Design', 'Sales'])
  choice.select('Design')
  choice.addToPage(page, { x: 40, y: 350, width: 180, height: 24 })
  const checkbox = form.createCheckBox('confirmed')
  checkbox.check()
  checkbox.addToPage(page, { x: 40, y: 300, width: 20, height: 20 })
  return pdf
}

it('does not treat ordinary filled fields as signature dictionaries', async () => {
  expect(collectSignatureFields(await application())).toEqual([])
})

it.each([false, true])(
  'signs and verifies a filled form with object streams=%s',
  async (useObjectStreams) => {
    const pdf = await application()
    const original = await pdf.save({ useObjectStreams })
    const signed = await signPdf(original, { p12: certificate, password })
    expect(signed.subarray(0, original.length)).toEqual(Buffer.from(original))
    const signatures = await readPdfSignatures(signed)
    expect(signatures).toHaveLength(1)
    expect(signatures[0]?.signer?.commonName).toBe('Ordinary form signer')
    expect(signatures[0]?.coversWholeDocument).toBe(true)
    expect(signatures[0]?.problems).toEqual(['self-signed'])
    const saved = await PDFDocument.load(signed)
    const values = saved
      .getForm()
      .getFields()
      .filter((f) => f instanceof PDFTextField)
      .map((f) => f.getText())
    expect(values).toEqual(['Minh', '2026-12-05'])
    expect(saved.getForm().getCheckBox('confirmed').isChecked()).toBe(true)
    expect(saved.getForm().getDropdown('department').getSelected()).toEqual(['Design'])
  },
)

it('retains the signature field but never asserts the original signature over extracted bytes', async () => {
  const doc = await application()
  doc.addPage()
  const signed = await signPdf(await doc.save(), { p12: certificate, password })
  expect((await readPdfSignatures(signed))[0]?.coversWholeDocument).toBe(true)
  const extracted = await extractPagesBytes(signed, [0])
  const reopened = await PDFDocument.load(extracted)
  expect(
    reopened
      .getForm()
      .getFields()
      .some((f) => f instanceof PDFSignature),
  ).toBe(true)
  expect(await readPdfSignatures(extracted)).toEqual([])
  expect(Buffer.from(extracted).includes(Buffer.from('/ByteRange'))).toBe(false)
})
