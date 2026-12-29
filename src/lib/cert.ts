import forge from 'node-forge'
import { get, set } from 'idb-keyval'
import { PDFDocument, PDFName, PDFHexString, PDFString, PDFArray, PDFDict, PDFNumber, PDFSignature, PDFRef, StandardFonts } from 'pdf-lib'

/**
 * Certificate signatures (PAdES-style, detached PKCS#7). Your signing identity stays on this device,
 * locked with your password. papertrail can make its own identity, or use a .p12/.pfx file you already have.
 */

export interface Identity { id: string; name: string; email?: string; p12: Uint8Array; issuer: string; until: string; own: boolean }
const KEY = 'papertrail.identities'
const SIG_BYTES = 16384

const toBin = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000) as any); return s }
const fromBin = (s: string) => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u }
const cn = (attrs: forge.pki.CertificateField[]) => (attrs.find(a => a.shortName === 'CN')?.value as string) || (attrs.find(a => a.shortName === 'O')?.value as string) || 'Unknown'

export async function listIdentities(): Promise<Identity[]> { return (await get<Identity[]>(KEY).catch(() => undefined)) ?? [] }
async function keep(i: Identity) { await set(KEY, [i, ...(await listIdentities()).filter(x => x.id !== i.id)]) }
export async function removeIdentity(id: string) { await set(KEY, (await listIdentities()).filter(x => x.id !== id)) }

/** Make a new identity (a self-signed certificate) with a key made by the browser's own crypto. */
export async function createIdentity(name: string, email: string, password: string): Promise<Identity> {
  const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', kp.privateKey))
  const key = forge.pki.privateKeyFromAsn1(forge.asn1.fromDer(toBin(pkcs8))) as forge.pki.rsa.PrivateKey
  const pub = forge.pki.setRsaPublicKey(key.n, key.e)
  const cert = forge.pki.createCertificate()
  cert.publicKey = pub
  cert.serialNumber = '01' + Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('')
  cert.validity.notBefore = new Date(Date.now() - 60000)
  cert.validity.notAfter = new Date(Date.now() + 5 * 365 * 864e5)
  const attrs = [{ name: 'commonName', value: name }, ...(email ? [{ name: 'emailAddress', value: email }] : [])]
  cert.setSubject(attrs); cert.setIssuer(attrs)
  cert.setExtensions([{ name: 'basicConstraints', cA: false }, { name: 'keyUsage', digitalSignature: true, nonRepudiation: true }])
  cert.sign(key, forge.md.sha256.create())
  const p12 = forge.pkcs12.toPkcs12Asn1(key, [cert], password, { algorithm: 'aes256', friendlyName: name })
  const id: Identity = { id: String(Date.now()), name, email: email || undefined, p12: fromBin(forge.asn1.toDer(p12).getBytes()), issuer: 'Made by papertrail', until: cert.validity.notAfter.toISOString().slice(0, 10), own: true }
  await keep(id)
  return id
}

function open(p12: Uint8Array, password: string) {
  let p: forge.pkcs12.Pkcs12Pfx
  try { p = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(toBin(p12)), password) } catch { throw new Error('That password doesn’t open this signing identity') }
  const keyBag = (p.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? [])[0] || (p.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? [])[0]
  const certs = (p.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? []).map(b => b.cert!).filter(Boolean)
  if (!keyBag?.key || !certs.length) throw new Error('This file has no signing key in it')
  const key = keyBag.key as forge.pki.rsa.PrivateKey
  // the signer's own certificate is the one whose public key matches
  const mine = certs.find(c => (c.publicKey as any).n?.equals?.(key.n)) || certs[0]
  return { key, cert: mine, chain: certs }
}

/** Bring in a .p12 or .pfx you already have (for example from your employer or a certifying authority). */
export async function importIdentity(file: Uint8Array, password: string): Promise<Identity> {
  const { cert } = open(file, password)
  const id: Identity = { id: String(Date.now()), name: cn(cert.subject.attributes), p12: file, issuer: cn(cert.issuer.attributes), until: cert.validity.notAfter.toISOString().slice(0, 10), own: false }
  await keep(id)
  return id
}

export interface SignOpts { identity: Identity; password: string; reason?: string; location?: string; page: number; visible: boolean }

/** Sign the whole document. Returns new bytes; anything changed afterwards breaks the signature. */
export async function certSign(bytes: Uint8Array, o: SignOpts): Promise<Uint8Array> {
  const { key, cert, chain } = open(o.identity.p12, o.password)
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  const ctx = doc.context
  const page = doc.getPage(Math.min(o.page, doc.getPageCount() - 1))
  const signer = cn(cert.subject.attributes)
  const when = new Date()
  const sig = ctx.obj({
    Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'adbe.pkcs7.detached',
    ByteRange: [0, PDFName.of('*'.repeat(10)), PDFName.of('*'.repeat(10)), PDFName.of('*'.repeat(10))],
    Contents: PDFHexString.of('0'.repeat(SIG_BYTES * 2)),
    M: PDFString.fromDate(when), Name: PDFHexString.fromText(signer),
    ...(o.reason ? { Reason: PDFHexString.fromText(o.reason) } : {}),
    ...(o.location ? { Location: PDFHexString.fromText(o.location) } : {})
  })
  const sigRef = ctx.register(sig)
  let rect = [0, 0, 0, 0]
  let ap: PDFRef | undefined
  if (o.visible) {
    const { width } = page.getSize()
    const w = 200, h = 54
    rect = [width - w - 36, 36, width - 36, 36 + h]
    const font = await doc.embedFont(StandardFonts.Helvetica)
    const bold = await doc.embedFont(StandardFonts.HelveticaBold)
    const safe = (t: string) => { try { font.encodeText(t); return t } catch { return t.replace(/[^\x20-\x7e]/g, '?') } }
    const lines = [`Digitally signed by ${safe(signer)}`, `Date: ${when.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`, ...(o.reason ? [`Reason: ${safe(o.reason)}`] : [])]
    const fontKey = 'F1', boldKey = 'F2'
    const content = `q 0.13 0.32 0.7 RG 1 w 0.5 0.5 ${w - 1} ${h - 1} re S Q BT 0.13 0.32 0.7 rg /${boldKey} 8.5 Tf 6 ${h - 14} Td (${lines[0].replace(/[()\\]/g, '\\$&')}) Tj /${fontKey} 7.5 Tf 0 -13 Td (${lines[1].replace(/[()\\]/g, '\\$&')}) Tj ${lines[2] ? `0 -12 Td (${lines[2].replace(/[()\\]/g, '\\$&')}) Tj` : ''} ET`
    ap = ctx.register(ctx.stream(content, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, w, h], Resources: { Font: { [fontKey]: font.ref, [boldKey]: bold.ref } } }))
  }
  const name = `Signature${Date.now() % 100000}`
  const widget = ctx.register(ctx.obj({
    Type: 'Annot', Subtype: 'Widget', FT: 'Sig', Rect: rect, V: sigRef, T: PDFString.of(name), F: 132, P: page.ref,
    ...(ap ? { AP: { N: ap } } : {})
  }))
  page.node.addAnnot(widget)
  let acro = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)
  if (!acro) { acro = ctx.obj({ Fields: [] }) as PDFDict; doc.catalog.set(PDFName.of('AcroForm'), ctx.register(acro)) }
  let fields = acro.lookup(PDFName.of('Fields')) as PDFArray | undefined
  if (!fields) { fields = ctx.obj([]) as PDFArray; acro.set(PDFName.of('Fields'), fields) }
  fields.push(widget)
  acro.set(PDFName.of('SigFlags'), PDFNumber.of(3))

  const pdf = await doc.save({ useObjectStreams: false, addDefaultPage: false })
  // fill in the byte ranges, then sign everything except the signature itself
  const text = new TextDecoder('latin1').decode(pdf)
  const brPlaceholder = `[ 0 /${'*'.repeat(10)} /${'*'.repeat(10)} /${'*'.repeat(10)} ]`
  const brAt = text.lastIndexOf(brPlaceholder)
  const cAt = text.indexOf('<' + '0'.repeat(SIG_BYTES * 2) + '>', brAt > 0 ? brAt - SIG_BYTES * 4 : 0)
  if (brAt < 0 || cAt < 0) throw new Error('Couldn’t make room for the signature')
  const start = cAt, end = cAt + SIG_BYTES * 2 + 2
  const br = `[0 ${start} ${end} ${pdf.length - end}]`.padEnd(brPlaceholder.length, ' ')
  const out = pdf.slice()
  out.set(new TextEncoder().encode(br), brAt)
  const signed = new Uint8Array(start + pdf.length - end)
  signed.set(out.subarray(0, start)); signed.set(out.subarray(end), start)

  const p7 = forge.pkcs7.createSignedData()
  p7.content = forge.util.createBuffer(toBin(signed))
  for (const c of chain) p7.addCertificate(c)
  p7.addSigner({
    key, certificate: cert, digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: when as any }
    ]
  })
  p7.sign({ detached: true })
  const der = forge.asn1.toDer(p7.toAsn1()).getBytes()
  if (der.length > SIG_BYTES) throw new Error('The signature is too big')
  const hex = Array.from(der, c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').padEnd(SIG_BYTES * 2, '0')
  out.set(new TextEncoder().encode(hex), start + 1)
  return out
}

export interface SigCheck {
  signer: string; issuer: string; when?: Date; reason?: string
  intact: boolean // the signed bytes haven't changed
  wholeFile: boolean // nothing was added after signing
  selfMade: boolean // the certificate signs itself, so nobody vouches for who made it
  expired: boolean
  problem?: string
}

const DIGESTS: Record<string, string> = { [forge.pki.oids.sha256]: 'SHA-256', [forge.pki.oids.sha384]: 'SHA-384', [forge.pki.oids.sha512]: 'SHA-512', [forge.pki.oids.sha1]: 'SHA-1' }
const FORGE_MD: Record<string, () => forge.md.MessageDigest> = { 'SHA-256': () => forge.md.sha256.create(), 'SHA-384': () => forge.md.sha384.create(), 'SHA-512': () => forge.md.sha512.create(), 'SHA-1': () => forge.md.sha1.create() }

/** Check every certificate signature in a file. */
export async function checkSignatures(bytes: Uint8Array): Promise<SigCheck[]> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })
  const out: SigCheck[] = []
  for (const f of doc.getForm().getFields()) {
    if (!(f instanceof PDFSignature)) continue
    const v = f.acroField.dict.lookup(PDFName.of('V'))
    if (!(v instanceof PDFDict)) continue
    const br = (v.lookup(PDFName.of('ByteRange')) as PDFArray | undefined)?.asArray().map(n => (n as PDFNumber).asNumber())
    const contents = v.lookup(PDFName.of('Contents'))
    const name = (v.lookup(PDFName.of('Name')) as any)?.decodeText?.()
    const reason = (v.lookup(PDFName.of('Reason')) as any)?.decodeText?.()
    const base: SigCheck = { signer: name || 'Unknown', issuer: '', reason, intact: false, wholeFile: false, selfMade: false, expired: false }
    if (!br || br.length !== 4 || !(contents instanceof PDFHexString || contents instanceof PDFString)) { out.push({ ...base, problem: 'This signature is damaged' }); continue }
    try {
      const raw = contents instanceof PDFHexString ? contents.asBytes() : contents.asBytes()
      const asn = forge.asn1.fromDer(forge.util.createBuffer(toBin(raw)), { strict: false, parseAllBytes: false } as any)
      const msg: any = forge.pkcs7.messageFromAsn1(asn)
      const cap = msg.rawCapture
      const certs: forge.pki.Certificate[] = msg.certificates
      const signed = new Uint8Array(br[1] + br[3])
      signed.set(bytes.subarray(br[0], br[0] + br[1])); signed.set(bytes.subarray(br[2], br[2] + br[3]), br[1])
      const alg = DIGESTS[forge.asn1.derToOid(cap.digestAlgorithm)] || 'SHA-256'
      const digest = toBin(new Uint8Array(await crypto.subtle.digest(alg, signed)))
      let mdAttr = '', when: Date | undefined
      for (const a of cap.authenticatedAttributes ?? []) {
        const oid = forge.asn1.derToOid(a.value[0].value)
        if (oid === forge.pki.oids.messageDigest) mdAttr = a.value[1].value[0].value
        if (oid === forge.pki.oids.signingTime) { try { when = forge.asn1.utcTimeToDate(a.value[1].value[0].value) } catch { /* ignore */ } }
      }
      // find the signer's certificate by serial number
      const serial = forge.util.createBuffer(cap.serial).toHex()
      const cert = certs.find(c => c.serialNumber.replace(/^0+/, '') === serial.replace(/^0+/, '')) || certs[0]
      let ok = mdAttr === digest
      if (ok && cap.authenticatedAttributes) {
        const set = forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SET, true, cap.authenticatedAttributes)
        const md = FORGE_MD[alg](); md.update(forge.asn1.toDer(set).getBytes())
        try { ok = (cert.publicKey as forge.pki.rsa.PublicKey).verify(md.digest().bytes(), cap.signature) } catch { ok = false; base.problem = 'This kind of signature can’t be checked here' }
      } else if (!cap.authenticatedAttributes) {
        ok = false; base.problem = 'This older kind of signature can’t be checked here'
      }
      out.push({
        ...base, signer: cn(cert.subject.attributes) || base.signer, issuer: cn(cert.issuer.attributes), when,
        intact: ok, wholeFile: br[2] + br[3] === bytes.length,
        selfMade: cert.subject.hash === cert.issuer.hash, expired: cert.validity.notAfter < (when || new Date())
      })
    } catch (e: any) {
      out.push({ ...base, problem: 'This signature couldn’t be read' })
    }
  }
  return out
}

