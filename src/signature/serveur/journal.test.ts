/** Règles pures : journal chaîné (sérialisation canonique, rupture détectée), ZIP « store », contexte, dossier de preuve. */
import { describe, expect, it } from 'vitest'
import { MARQUE_SIGN } from '@/signature/contrat-complet'
import type { EvenementPreuve } from '@/signature/contrat'
import { analyserUserAgent, heureParis, jourParis, masquerEmail } from '@/signature/serveur/contexte'
import { canonique, EMPREINTE_ORIGINE, empreinteEvenement, verifierChaineListe } from '@/signature/serveur/journal'
import { construireDossier, ligneAffichage, resumeChamps } from '@/signature/serveur/preuve'
import { fusionnerChamps } from '@/signature/serveur/scellement'
import { crc32, creerZip } from '@/signature/serveur/zip'

function chaine(n: number): EvenementPreuve[] {
  const liste: EvenementPreuve[] = []
  let precedent = EMPREINTE_ORIGINE
  for (let i = 1; i <= n; i++) {
    const sans: Omit<EvenementPreuve, 'empreinte'> = { n: i, type: i === 1 ? 'envoi' : 'ouverture', le: new Date(1_800_000_000_000 + i * 1000).toISOString(), precedent, details: { i } }
    const empreinte = empreinteEvenement(sans)
    liste.push({ ...sans, empreinte })
    precedent = empreinte
  }
  return liste
}

describe('journal chaîné', () => {
  it('sérialisation canonique : clés triées, undefined omis, indépendante de l’ordre', () => {
    expect(canonique({ b: 1, a: { d: undefined, c: [1, 'x', null] } })).toBe('{"a":{"c":[1,"x",null]},"b":1}')
    expect(empreinteEvenement({ n: 1, type: 'envoi', le: 'x', precedent: 'p', ip: '1.2.3.4' })).toBe(empreinteEvenement({ ip: '1.2.3.4', precedent: 'p', le: 'x', type: 'envoi', n: 1 }))
  })

  it('une chaîne intacte est acceptée ; une entrée modifiée, supprimée ou insérée est détectée', () => {
    const ok = chaine(5)
    expect(verifierChaineListe(ok)).toEqual({ ok: true })
    expect(verifierChaineListe([])).toEqual({ ok: true })
    const modifiee = chaine(5)
    modifiee[2] = { ...modifiee[2]!, details: { i: 99 } }
    expect(verifierChaineListe(modifiee)).toEqual({ ok: false, rupture: 3 })
    const supprimee = chaine(5).filter((e) => e.n !== 2)
    expect(verifierChaineListe(supprimee).ok).toBe(false)
    const empreinteRecalculee = chaine(5)
    const { empreinte: _ancienne, ...sans } = { ...empreinteRecalculee[1]!, ip: '9.9.9.9' }
    void _ancienne
    empreinteRecalculee[1] = { ...sans, empreinte: empreinteEvenement(sans) } // entrée refaite « proprement » : la suivante ne la reconnaît plus
    expect(verifierChaineListe(empreinteRecalculee)).toEqual({ ok: false, rupture: 3 })
  })
})

describe('contexte et dossier de preuve', () => {
  it('user-agent → appareil, système, navigateur ; e-mail masqué comme dans le CRM', () => {
    expect(analyserUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')).toEqual({ appareil: 'Téléphone', os: 'iOS 18', navigateur: 'Safari Mobile 18' })
    expect(analyserUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36')).toEqual({ appareil: 'Ordinateur', os: 'Windows 10/11', navigateur: 'Chrome 129' })
    expect(analyserUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15')).toEqual({ appareil: 'Ordinateur', os: 'macOS 14.6', navigateur: 'Safari 17' })
    expect(analyserUserAgent('')).toEqual({ appareil: 'Ordinateur', os: 'Inconnu', navigateur: 'Inconnu' })
    expect(masquerEmail('marie@example.com')).toBe('ma••••com')
    expect(masquerEmail('')).toBe('')
  })

  it('date et heure de Paris', () => {
    const ms = Date.UTC(2026, 6, 14, 22, 30, 5) // 15 juillet 00:30:05 à Paris (UTC+2)
    expect(jourParis(ms)).toBe('2026-07-15')
    expect(heureParis(ms)).toBe('00:30:05')
  })

  it('événements d’affichage [date, heure, titre, sous-titre, icône] et résumé des champs', () => {
    const journal = chaine(2)
    const ev = ligneAffichage({ ...journal[0]!, details: { destinataire: 'c@example.com' } }, { email: 'c@example.com', otpTo: 'c@••••com' })
    expect(ev).toEqual([jourParis(Date.parse(journal[0]!.le)), heureParis(Date.parse(journal[0]!.le)), 'Envoi de la demande de signature', 'à c@example.com', 'icon-send'])
    expect(ligneAffichage({ ...journal[1]!, type: 'code_valide', details: { essais: 2 } }, { email: '', otpTo: '' })[2]).toBe('Code validé — identité confirmée')
    expect(ligneAffichage({ ...journal[1]!, type: 'champs_remplis', details: { nombre: 3, types: 'signature, date' } }, { email: '', otpTo: '' }).slice(2)).toEqual(['3 champs remplis', 'signature, date', 'icon-pen-line'])
    const champs = [
      { id: 'f1', type: 'signature' as const, page: 1, x: 10, y: 10, w: 30, h: 10 },
      { id: 'f2', type: 'date' as const, page: 1, x: 50, y: 10, w: 20, h: 5 },
    ]
    expect(resumeChamps(champs)).toBe('2 · signature, date')
    const d = construireDossier({ preuveId: 'PRV-2026-ABCDEF', keyId: 'sign-2026-01', hashOrig: 'a'.repeat(64), hashSigned: 'b'.repeat(64), seal: 'c', contexte: { ip: '1.2.3.4', userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/130.0' }, signer: 'Jean Test', email: 'jean@example.com', tel: '', champs, journal, fichiers: { signe: '/s', certificat: '/c', zip: '/z' } })
    expect(d).toMatchObject({ engine: `${MARQUE_SIGN} (moteur interne)`, alg: 'RSA-PSS-3072 · SHA-256', otpCh: 'Email', otpTo: 'je••••com', device: 'Ordinateur', os: 'Linux', browser: 'Firefox 130', fields: '2 · signature, date' })
    expect(d.events).toHaveLength(2)
  })

  it('fusion des champs : positions de l’enveloppe, valeurs saisies, signature obligatoire', () => {
    const modele = [
      { id: 'f1', type: 'signature' as const, page: 1, x: 10, y: 10, w: 30, h: 10 },
      { id: 'f2', type: 'case' as const, page: 1, x: 50, y: 10, w: 5, h: 5 },
    ]
    expect(fusionnerChamps(modele, [{ id: 'f2', valeur: 'oui' }])).toBeNull()
    const r = fusionnerChamps(modele, [{ id: 'f1', valeur: 'data:image/png;base64,AAAA' }, { id: 'f2', valeur: 'non' }])
    expect(r).toEqual([{ ...modele[0], valeur: 'data:image/png;base64,AAAA' }, { ...modele[1], valeur: '' }])
  })
})

describe('zip « store »', () => {
  it('CRC-32 connu et structure lisible (signatures locales, répertoire central, fin)', () => {
    expect(crc32(Buffer.from('123456789')).toString(16)).toBe('cbf43926')
    const z = creerZip([{ nom: 'a.txt', contenu: Buffer.from('bonjour') }, { nom: 'dossier/é.json', contenu: Buffer.from('{}') }], new Date(Date.UTC(2026, 0, 2, 3, 4, 6)))
    expect(z.readUInt32LE(0)).toBe(0x04034b50)
    expect(z.subarray(z.length - 22).readUInt32LE(0)).toBe(0x06054b50)
    expect(z.readUInt16LE(z.length - 22 + 10)).toBe(2)
    expect(z.includes(Buffer.from('bonjour'))).toBe(true)
    expect(z.includes(Buffer.from('dossier/é.json', 'utf8'))).toBe(true)
    const centralDecalage = z.readUInt32LE(z.length - 22 + 16)
    expect(z.readUInt32LE(centralDecalage)).toBe(0x02014b50)
  })
})
