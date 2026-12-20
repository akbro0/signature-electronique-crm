/** Archive ZIP minimale (méthode « store », sans compression, CRC-32), pour le dossier de preuve. Aucune dépendance. */

const TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(b: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function dateDos(d: Date): { heure: number; date: number } {
  const annee = Math.max(1980, d.getUTCFullYear())
  return {
    heure: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    date: ((annee - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  }
}

export type EntreeZip = { nom: string; contenu: Buffer; date?: Date }

export function creerZip(entrees: EntreeZip[], date = new Date()): Buffer {
  const locaux: Buffer[] = []
  const centraux: Buffer[] = []
  let decalage = 0
  for (const e of entrees) {
    const nom = Buffer.from(e.nom, 'utf8')
    const { heure, date: dd } = dateDos(e.date ?? date)
    const crc = crc32(e.contenu)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version 2.0
    local.writeUInt16LE(0x0800, 6) // noms en UTF-8
    local.writeUInt16LE(0, 8) // store
    local.writeUInt16LE(heure, 10)
    local.writeUInt16LE(dd, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(e.contenu.byteLength, 18)
    local.writeUInt32LE(e.contenu.byteLength, 22)
    local.writeUInt16LE(nom.byteLength, 26)
    local.writeUInt16LE(0, 28)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(heure, 12)
    central.writeUInt16LE(dd, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(e.contenu.byteLength, 20)
    central.writeUInt32LE(e.contenu.byteLength, 24)
    central.writeUInt16LE(nom.byteLength, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(decalage, 42)
    locaux.push(local, nom, e.contenu)
    centraux.push(central, nom)
    decalage += local.byteLength + nom.byteLength + e.contenu.byteLength
  }
  const tailleCentral = centraux.reduce((t, b) => t + b.byteLength, 0)
  const fin = Buffer.alloc(22)
  fin.writeUInt32LE(0x06054b50, 0)
  fin.writeUInt16LE(0, 4)
  fin.writeUInt16LE(0, 6)
  fin.writeUInt16LE(entrees.length, 8)
  fin.writeUInt16LE(entrees.length, 10)
  fin.writeUInt32LE(tailleCentral, 12)
  fin.writeUInt32LE(decalage, 16)
  fin.writeUInt16LE(0, 20)
  return Buffer.concat([...locaux, ...centraux, fin])
}
