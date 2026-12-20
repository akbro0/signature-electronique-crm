import { describe, expect, it } from 'vitest'
import {
  champObligatoire,
  champsDuSignataire,
  couleurSignataire,
  erreurSignataire,
  estSonTour,
  nomSignataire,
  normaliserSignataires,
  progressionSignataires,
  qualiteParDefaut,
  signataireDepuisContact,
  signatairesANotifier,
  signatairesSansSignature,
  toutObligatoireSigne,
} from '@/signature/regles/signataires'

const contact = { prenom: 'Anne', nom: 'Dupont', entreprise: 'ABC Hôtels', fonction: 'Directrice', email: 'anne@example.test', tel: '06 00 00 00 01' }

describe('préremplissage depuis le contact', () => {
  it('interlocuteur avec société et qualité prête ; particulier sans société', () => {
    const s = signataireDepuisContact(contact, { id: 'sg1' })
    expect(s).toEqual({ id: 'sg1', type: 'interlocuteur', prenom: 'Anne', nom: 'Dupont', societe: 'ABC Hôtels', fonction: 'Directrice', role: '', email: 'anne@example.test', telephone: '06 00 00 00 01', qualite: 'signant au nom de la société ABC Hôtels en qualité de Directrice', obligatoire: true })
    const p = signataireDepuisContact({ prenom: 'Bruno', nom: 'Martin', email: 'b@example.test' }, { email: 'autre@example.test' })
    expect(p).toMatchObject({ type: 'particulier', societe: '', qualite: '', email: 'autre@example.test', obligatoire: true })
    expect(signataireDepuisContact(null).email).toBe('')
  })
  it('qualité par défaut', () => {
    expect(qualiteParDefaut('ABC', 'Gérant')).toBe('signant au nom de la société ABC en qualité de Gérant')
    expect(qualiteParDefaut('ABC', '')).toBe('signant au nom de la société ABC')
    expect(qualiteParDefaut('', 'Gérant')).toBe('')
  })
  it('nom affiché et validation', () => {
    expect(nomSignataire({ prenom: 'Anne', nom: 'Dupont' })).toBe('Anne Dupont')
    expect(nomSignataire({ prenom: '', nom: '', societe: 'ABC' })).toBe('ABC')
    expect(erreurSignataire({ prenom: '', nom: '', email: 'a@b.fr' })).toMatch(/prénom et le nom/)
    expect(erreurSignataire({ prenom: 'Anne', nom: 'Dupont', email: 'pas-un-email' })).toMatch(/e-mail/)
    expect(erreurSignataire({ prenom: 'Anne', nom: 'Dupont', email: 'anne@example.test' })).toBeNull()
  })
  it('normalisation de doc.sig.signataires[] : forme vérifiée, secours sur le contact', () => {
    const secours = signataireDepuisContact(contact)
    expect(normaliserSignataires(undefined, secours)).toEqual([secours])
    expect(normaliserSignataires([{ email: 'invalide' }], secours)).toEqual([secours])
    expect(normaliserSignataires([], null)).toEqual([])
    const l = normaliserSignataires([{ id: 'x', type: 'inconnu', prenom: ' Bruno ', nom: 'Martin', email: 'b@example.test', obligatoire: false, ordre: 2.7 }, { prenom: 'C', nom: 'D', societe: 'S', email: 'c@example.test' }], secours)
    expect(l[0]).toMatchObject({ id: 'x', type: 'particulier', prenom: 'Bruno', obligatoire: false, ordre: 2, qualite: '' })
    expect(l[1]).toMatchObject({ id: 's2', type: 'interlocuteur', qualite: 'signant au nom de la société S', obligatoire: true })
    expect('ordre' in l[1]!).toBe(false)
  })
})

describe('champs, ordre, progression', () => {
  const champs = [
    { id: 'f1', type: 'signature', signataireId: 'a', obligatoire: true },
    { id: 'f2', type: 'signature', signataireId: 'b', obligatoire: false },
    { id: 'f3', type: 'date' },
    { id: 'f4', type: 'signature' },
  ]
  it('champ obligatoire par défaut : la signature seulement', () => {
    expect(champObligatoire({ type: 'signature' })).toBe(true)
    expect(champObligatoire({ type: 'date' })).toBe(false)
    expect(champObligatoire({ type: 'date', obligatoire: true })).toBe(true)
    expect(champObligatoire({ type: 'signature', obligatoire: false })).toBe(false)
  })
  it('champs d’un signataire : les champs sans signataire vont au principal', () => {
    expect(champsDuSignataire(champs, 'a', true).map((c) => c.id)).toEqual(['f1', 'f3', 'f4'])
    expect(champsDuSignataire(champs, 'b', false).map((c) => c.id)).toEqual(['f2'])
  })
  it('validation : au moins une signature obligatoire par signataire obligatoire', () => {
    const s = [{ id: 'a', obligatoire: true }, { id: 'b', obligatoire: true }, { id: 'c', obligatoire: false }]
    expect(signatairesSansSignature(champs, s).map((x) => x.id)).toEqual(['b'])
    expect(signatairesSansSignature([...champs, { id: 'f5', type: 'signature', signataireId: 'b', obligatoire: true }], s)).toEqual([])
  })
  it('ordre séquentiel et tour de signature', () => {
    const tous = [{ id: 'a', obligatoire: true, statut: 'en_attente', ordre: 1 }, { id: 'b', obligatoire: true, statut: 'en_attente', ordre: 2 }, { id: 'c', obligatoire: false, statut: 'en_attente', ordre: null }]
    expect(signatairesANotifier(tous).map((s) => s.id)).toEqual(['a'])
    expect(estSonTour(tous[1]!, tous)).toBe(false)
    const apresA = tous.map((s) => (s.id === 'a' ? { ...s, statut: 'signe' } : s))
    expect(signatairesANotifier(apresA).map((s) => s.id)).toEqual(['b'])
    expect(signatairesANotifier(apresA.map((s) => (s.id === 'b' ? { ...s, statut: 'signe' } : s))).map((s) => s.id)).toEqual(['c'])
    // Sans ordre : tout le monde en même temps.
    const parallele = tous.map((s) => ({ id: s.id, obligatoire: s.obligatoire, statut: s.statut }))
    expect(signatairesANotifier(parallele).map((s) => s.id)).toEqual(['a', 'b', 'c'])
    expect(signatairesANotifier([])).toEqual([])
  })
  it('finalisation : tous les obligatoires signés ; progression', () => {
    const l = [{ id: 'a', obligatoire: true, statut: 'signe' }, { id: 'b', obligatoire: true, statut: 'en_attente' }, { id: 'c', obligatoire: false, statut: 'en_attente' }]
    expect(toutObligatoireSigne(l)).toBe(false)
    expect(toutObligatoireSigne(l.map((s) => (s.id === 'b' ? { ...s, statut: 'signe' } : s)))).toBe(true)
    expect(toutObligatoireSigne([])).toBe(false)
    expect(progressionSignataires(l)).toBe('signé par 1 signataire sur 3')
    expect(progressionSignataires([l[0]!])).toBe('')
  })
  it('couleur par signataire : palette du CRM, cyclique', () => {
    expect(couleurSignataire(0)).toBe('#DC2626')
    expect(couleurSignataire(6)).toBe('#DC2626')
    expect(couleurSignataire(1)).toBe('#3730A3')
  })
})
