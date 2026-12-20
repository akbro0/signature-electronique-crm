import { describe, expect, it } from 'vitest'
import { aParaphesAuto, ECHELLE_CHAMPS, parapheSurToutesLesPages, positionParaphe, retirerParaphesAuto, tailleChamp } from '@/signature/regles/champs-signature'

describe('champs de signature (contrat partagé)', () => {
  it('réduit proportionnellement les tailles', () => {
    expect(tailleChamp('signature')).toEqual({ w: +(30 * ECHELLE_CHAMPS).toFixed(2), h: +(9 * ECHELLE_CHAMPS).toFixed(2) })
  })

  it('place les paraphes en bas à droite, côte à côte sans superposition', () => {
    const a = positionParaphe(0)
    const b = positionParaphe(1)
    expect(a.x + a.w).toBeLessThanOrEqual(100)
    expect(b.x + b.w).toBeLessThan(a.x)
    expect(a.y).toBe(b.y)
  })

  it('pose un paraphe par page puis les retire d’un coup', () => {
    let n = 0
    const champs = parapheSurToutesLesPages(30, 's1', 0, () => `p${++n}`, (c) => c)
    expect(champs).toHaveLength(30)
    expect(new Set(champs.map((c) => c.page)).size).toBe(30)
    expect(aParaphesAuto(champs, 's1')).toBe(true)
    const autre = { id: 'x', type: 'signature', signataireId: 's1' }
    expect(retirerParaphesAuto([...champs, autre], 's1')).toEqual([autre])
  })
})
