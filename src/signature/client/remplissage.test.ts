import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LIBELLES_ENCADRES } from '@/signature/regles/champs-signature'
import { MENTION_ATTENDUE } from '@/signature/regles/signature'
import { appliquerValeur, ciblesDe, compteursRestants, elementsAFaire, erreurSaisie, libelleEncadre, messageApposition, restants } from '@/signature/client/remplissage'
import { SaisieTexte } from '@/signature/client/SaisieTexte'

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

/** Trois pages, un paraphe par page, une signature, une mention, une date. */
const CHAMPS = [
  { id: 'p1', type: 'paraphe', page: 1 },
  { id: 'p2', type: 'paraphe', page: 2 },
  { id: 'p3', type: 'paraphe', page: 3 },
  { id: 'm3', type: 'mention', page: 3 },
  { id: 'd3', type: 'date', page: 3 },
  { id: 's3', type: 'signature', page: 3 },
]

describe('remplissage des encadrés du signataire', () => {
  it('initiales dessinées UNE fois → les N paraphes sont remplis (champs distincts, même image)', () => {
    const v = appliquerValeur(CHAMPS, {}, { id: 'p2', type: 'paraphe' }, PNG)
    expect(Object.keys(v).sort()).toEqual(['p1', 'p2', 'p3'])
    expect(new Set(Object.values(v))).toEqual(new Set([PNG]))
    expect(v.s3).toBeUndefined()
    expect(restants(CHAMPS, v).map((c) => c.id)).toEqual(['m3', 's3'])
  })

  it('plusieurs signatures du même signataire : un dessin les remplit toutes ; « apposée à N endroits »', () => {
    const champs = [...CHAMPS, { id: 's1', type: 'signature', page: 1 }]
    expect(ciblesDe(champs, { id: 's3', type: 'signature' }).map((c) => c.id)).toEqual(['s3', 's1'])
    const v = appliquerValeur(champs, {}, { id: 's3', type: 'signature' }, PNG)
    expect(v.s1).toBe(PNG)
    expect(v.s3).toBe(PNG)
    expect(messageApposition('signature', 2)).toBe('Votre signature sera apposée à 2 endroits')
    expect(messageApposition('paraphe', 3)).toBe('Vos initiales seront apposées à 3 endroits')
    expect(messageApposition('signature', 1)).toBe('')
  })

  it('une saisie au clavier ne remplit que son champ', () => {
    const v = appliquerValeur(CHAMPS, {}, { id: 'm3', type: 'mention' }, MENTION_ATTENDUE)
    expect(v).toEqual({ m3: MENTION_ATTENDUE })
  })

  it('en-tête « Reste » : compteurs par type, premier champ manquant ; la date ne compte jamais', () => {
    const c = compteursRestants(CHAMPS, {})
    expect(c.map((x) => [x.type, x.nombre, x.premier])).toEqual([
      ['signature', 1, 's3'],
      ['paraphe', 3, 'p1'],
      ['mention', 1, 'm3'],
    ])
    expect(c[1]!.libelle).toBe('Initiales')
    const apres = appliquerValeur(CHAMPS, {}, { id: 'p1', type: 'paraphe' }, PNG)
    expect(compteursRestants(CHAMPS, apres).map((x) => x.type)).toEqual(['signature', 'mention'])
  })

  it('téléphone : un seul élément « Initiales » pour tous les paraphes ; libellés en capitales du contrat', () => {
    const el = elementsAFaire(CHAMPS)
    expect(el.map((e) => [e.type, e.champs.length])).toEqual([
      ['signature', 1],
      ['paraphe', 3],
      ['mention', 1],
      ['date', 1],
    ])
    expect(libelleEncadre('paraphe')).toBe(LIBELLES_ENCADRES.paraphe)
    expect(libelleEncadre('signature')).toBe('SIGNATURE')
  })
})

describe('mention « Bon pour accord » : erreur DANS la fenêtre de saisie', () => {
  it('mention incorrecte → message d’erreur ; mention correcte → aucun', () => {
    expect(erreurSaisie('mention', 'bon pour accor')).toBe(`Saisissez exactement « ${MENTION_ATTENDUE} ».`)
    expect(erreurSaisie('mention', 'Bon pour accord')).toBeNull()
    expect(erreurSaisie('nom', '  ')).toBe('Complétez ce champ.')
  })

  it('l’erreur est rendue dans la saisie, sous le champ (role="alert", liée au champ), jamais sans erreur', () => {
    const avec = renderToStaticMarkup(createElement(SaisieTexte, { type: 'mention', valeur: 'bon pour', erreur: erreurSaisie('mention', 'bon pour'), onChange: () => {}, onValider: () => {} }))
    const iChamp = avec.indexOf('<input')
    const iErreur = avec.indexOf('role="alert"')
    expect(iChamp).toBeGreaterThanOrEqual(0)
    expect(iErreur).toBeGreaterThan(iChamp)
    expect(avec).toContain('Saisissez exactement « Bon pour accord ».')
    expect(avec).toContain('aria-invalid="true"')
    expect(avec).toContain('aria-describedby="erreur-saisie-mention"')
    const sans = renderToStaticMarkup(createElement(SaisieTexte, { type: 'mention', valeur: '', erreur: null, onChange: () => {}, onValider: () => {} }))
    expect(sans).not.toContain('role="alert"')
  })
})
