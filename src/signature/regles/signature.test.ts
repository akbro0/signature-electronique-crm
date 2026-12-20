import { describe, expect, it } from 'vitest'
import type { ChampSignature } from '@/signature/contrat'
import { MOTIFS_REFUS } from '@/signature/contrat-complet'
import { champsDuSignataire } from '@/signature/regles/signataires'
import { CODE_DESSIN_FORMAT, controlerChamps, dateSignature, dessinValide, enveloppeActive, JETON_FORMAT, masquerEmail, mentionConforme, motifRefusValide, qualiteSignataire, validerRefus, valeurValide } from '@/signature/regles/signature'

const png = `data:image/png;base64,${'iVBORw0KGgo'.repeat(4) + '='}`
const champs: ChampSignature[] = [
  { id: 's1', type: 'signature', page: 1, x: 48, y: 85, w: 30, h: 8 },
  { id: 'd1', type: 'date', page: 1, x: 48, y: 80, w: 20, h: 4 },
  { id: 'n1', type: 'nom', page: 1, x: 48, y: 75, w: 28, h: 4 },
  { id: 'm1', type: 'mention', page: 1, x: 48, y: 70, w: 30, h: 4 },
  { id: 'c1', type: 'case', page: 2, x: 10, y: 10, w: 5, h: 3.5 },
]

describe('signature : règles pures', () => {
  it('jeton et activité', () => {
    expect(JETON_FORMAT.test('abcdefghijklmnopqrstuvwxyz0123456789ABCDE_-')).toBe(true)
    expect(JETON_FORMAT.test('abcdefghijklmnopqrstuvwxyz0123')).toBe(false)
    expect(JETON_FORMAT.test('trop-court')).toBe(false)
    expect(JETON_FORMAT.test('avec/slash'.padEnd(43, 'a'))).toBe(false)
    const demain = new Date(Date.now() + 86_400_000)
    const hier = new Date(Date.now() - 86_400_000)
    expect(enveloppeActive('envoyee', demain)).toBe(true)
    expect(enveloppeActive('code_envoye', demain)).toBe(true)
    expect(enveloppeActive('signee', demain)).toBe(false)
    expect(enveloppeActive('ouverte', hier)).toBe(false)
  })

  it('mention « Bon pour accord » souple, autres valeurs strictes', () => {
    expect(mentionConforme('bon pour accord')).toBe(true)
    expect(mentionConforme(' Bon  pour accord. ')).toBe(true)
    expect(mentionConforme('Bon pour désaccord')).toBe(false)
    expect(valeurValide('case', 'oui')).toBe(true)
    expect(valeurValide('case', 'non')).toBe(false)
    expect(valeurValide('nom', 'A')).toBe(false)
    expect(valeurValide('signature', 'pas une image')).toBe(false)
    expect(valeurValide('signature', png)).toBe(true)
    expect(valeurValide('texte', '')).toBe(false)
  })

  it('contrôle des champs : tout est obligatoire, la date est celle du serveur', () => {
    const r = controlerChamps(champs, [{ id: 's1', valeur: png }, { id: 'n1', valeur: 'Marie Durand' }, { id: 'm1', valeur: 'Bon pour accord' }], new Date('2026-11-04T10:00:00Z'))
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.manquants).toEqual(['c1'])
      expect(r.message).toContain('Case à cocher')
    }
    const ok = controlerChamps(
      champs,
      [{ id: 's1', valeur: png }, { id: 'n1', valeur: 'Marie Durand' }, { id: 'm1', valeur: 'bon pour accord' }, { id: 'c1', valeur: 'oui' }, { id: 'd1', valeur: 'faux' }],
      new Date('2026-11-04T10:00:00Z'),
    )
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.champs.find((c) => c.id === 'd1')?.valeur).toBe('04/11/2026')
  })

  it('refuse une enveloppe sans champ signature', () => {
    const r = controlerChamps(champs.filter((c) => c.type !== 'signature'), [])
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toContain('aucun champ de signature')
  })

  it('date et adresse masquée', () => {
    expect(dateSignature(new Date('2026-01-05T00:30:00Z'))).toBe('05/01/2026')
    expect(masquerEmail('marie.durand@exemple.fr')).toBe('m…d@exemple.fr')
    expect(masquerEmail('ab@x.fr')).toBe('a…@x.fr')
    expect(masquerEmail('sans-arobase')).toBe('…')
  })
})

describe('signature 5.2 : dessin obligatoire, refus motivé, signataires', () => {
  it('dessin obligatoire : PNG réel exigé, ni nom tapé ni image vide ni autre format', () => {
    expect(dessinValide(png)).toBe(true)
    expect(valeurValide('signature', png)).toBe(true)
    expect(valeurValide('paraphe', png)).toBe(true)
    expect(dessinValide('')).toBe(false)
    expect(dessinValide('Marie Durand')).toBe(false)
    expect(dessinValide('data:image/jpeg;base64,/9j/4AAQ')).toBe(false)
    expect(dessinValide('data:image/png;base64,QUJDREVG')).toBe(false) // pas un en-tête PNG
    expect(dessinValide('data:image/png;base64,iVBORw0KGgo=')).toBe(false) // en-tête seul
    expect(dessinValide(`data:image/png;base64,${'iVBORw0KGgo'.repeat(20_000)}`)).toBe(false) // > 200 Ko
    const r = controlerChamps(champs, [{ id: 's1', valeur: 'Marie Durand' }, { id: 'n1', valeur: 'Marie Durand' }, { id: 'm1', valeur: 'Bon pour accord' }, { id: 'c1', valeur: 'oui' }])
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.manquants).toEqual(['s1'])
  })

  it('motifs de refus : liste du contrat, commentaire ≤ 500, obligatoire pour « Autre motif »', () => {
    for (const m of MOTIFS_REFUS) expect(motifRefusValide(m)).toBe(true)
    expect(motifRefusValide('Je ne veux pas')).toBe(false)
    expect(motifRefusValide(undefined)).toBe(false)
    expect(validerRefus({ motif: 'Montant incorrect', commentaire: '  Le total TTC ne correspond pas.  ' })).toEqual({ ok: true, motif: 'Montant incorrect', commentaire: 'Le total TTC ne correspond pas.' })
    expect(validerRefus({ motif: 'Document incorrect' })).toEqual({ ok: true, motif: 'Document incorrect', commentaire: '' })
    expect(validerRefus({ motif: 'Autre motif', commentaire: '' }).ok).toBe(false)
    expect(validerRefus({ motif: 'Autre motif', commentaire: 'Délai trop court' }).ok).toBe(true)
    expect(validerRefus({ motif: 'Conditions non acceptées', commentaire: 'x'.repeat(501) }).ok).toBe(false)
    expect(validerRefus({ motif: 'inconnu' }).ok).toBe(false)
  })

  it('champs du signataire, qualité affichée, statuts actifs, code court', () => {
    const multi = [
      { id: 'a', type: 'signature' as const, page: 1, x: 0, y: 0, w: 10, h: 5, signataireId: 's1' },
      { id: 'b', type: 'signature' as const, page: 1, x: 50, y: 0, w: 10, h: 5, signataireId: 's2' },
      { id: 'c', type: 'date' as const, page: 1, x: 0, y: 10, w: 10, h: 5 },
    ]
    expect(champsDuSignataire(multi, 's1', true).map((c) => c.id)).toEqual(['a', 'c'])
    expect(champsDuSignataire(champs as (ChampSignature & { signataireId?: string })[], 'principal', true)).toHaveLength(champs.length)
    expect(qualiteSignataire({ type: 'dirigeant', fonction: 'Gérant', societe: 'ABC' })).toBe('Gérant de ABC')
    expect(qualiteSignataire({ type: 'dirigeant' })).toBe('Dirigeant')
    expect(qualiteSignataire({ type: 'representant', societe: 'ABC' })).toBe('Représentant pour ABC')
    expect(qualiteSignataire({ type: 'particulier' })).toBe('Signataire à titre personnel')
    expect(qualiteSignataire({ type: 'autre', qualite: ' signant au nom de la société ABC ' })).toBe('signant au nom de la société ABC')
    expect(enveloppeActive('partiellement_signee', new Date(Date.now() + 1000))).toBe(true)
    expect(enveloppeActive('refusee', new Date(Date.now() + 1000))).toBe(false)
    expect(CODE_DESSIN_FORMAT.test(Buffer.alloc(16, 1).toString('base64url'))).toBe(true)
    expect(CODE_DESSIN_FORMAT.test('court')).toBe(false)
  })
})
