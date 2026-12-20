import { describe, expect, it } from 'vitest'
import type { GabaritSignature, ModeleEmailSignature } from '@/signature/emails-contrat'
import { CID_LOGO } from '@/signature/emails/outils'
import { MARQUE } from '@/marque'
import { estGabaritSignature, rendreGabaritSignature } from '@/signature/emails/gabarits-signature'

const entreprise = { nom: 'Client Test', adresse: '1 rue de l’Exemple\n75000 Paris', tel: '01 23 45 67 89', email: 'contact@exemple.fr', site: 'www.exemple.fr' }
const document = { titre: 'Devis <DEV-1> & co', ref: 'DEV-1', pages: 2 }
const bouton = (libelle: string) => ({ libelle, url: 'https://espace.exemple.fr/signature/abc?x=1&y=2' })
const progression = { signes: ['Jean Dupont'], restants: ['Marie Martin'], vientDeSigner: 'Jean Dupont' }

const cas: { g: GabaritSignature; titre: string; bouton?: string; texte?: string[] }[] = [
  { g: { modele: 'a_signer', destinataire: 'Jean Dupont', document, bouton: bouton('Lire et signer le document'), message: 'Merci <b>!</b>', validite: '7 jours' }, titre: 'Un document vous attend pour signature', bouton: 'Lire et signer le document', texte: ['Merci &lt;b&gt;!&lt;/b&gt;', 'valable 7 jours'] },
  { g: { modele: 'relance', destinataire: 'Jean Dupont', document, bouton: bouton('Lire et signer le document') }, titre: 'Rappel : un document attend votre signature', bouton: 'Lire et signer le document' },
  { g: { modele: 'code', destinataire: 'Jean Dupont', document, code: '<12>34' }, titre: 'Votre code de signature', texte: ['&lt;12&gt;34', 'valable 10 minutes', 'Ne le communiquez à personne'] },
  { g: { modele: 'progression_signe', destinataire: 'Jean Dupont', document, progression }, titre: 'Signature reçue', texte: ['Vous recevrez le document signé dès que tous les signataires auront signé', 'Marie Martin', 'En attente'] },
  { g: { modele: 'progression_attente', destinataire: 'Marie Martin', document, progression, bouton: bouton('Lire et signer à mon tour') }, titre: 'Jean Dupont a signé le document', bouton: 'Lire et signer à mon tour' },
  { g: { modele: 'signature', destinataire: 'Jean Dupont', document, preuveId: 'PRV-42' }, titre: 'Le document est signé', texte: ['PRV-42', 'Le document signé est joint à cet e-mail'] },
  { g: { modele: 'refus', document, refus: { signataire: 'Jean Dupont', motif: 'Montant', commentaire: 'Rappelez-moi' } }, titre: 'Un signataire a refusé de signer', texte: ['Montant', 'Rappelez-moi', 'Jean Dupont'] },
  { g: { modele: 'ancrage', details: ['Tête du journal : abc'] }, titre: 'Récapitulatif des ancrages du journal', texte: ['Tête du journal : abc', 'Documentation du CRM'] },
  { g: { modele: 'integrite', details: ['Écart <x>'] }, titre: 'Vérification d’intégrité : à examiner', texte: ['Écart &lt;x&gt;'] },
]

describe('rendreGabaritSignature', () => {
  it('couvre tous les modèles du contrat', () => {
    const modeles: ModeleEmailSignature[] = ['a_signer', 'relance', 'code', 'progression_signe', 'progression_attente', 'signature', 'refus', 'ancrage', 'integrite']
    expect(cas.map((c) => c.g.modele).sort()).toEqual([...modeles].sort())
  })

  for (const c of cas) {
    it(`modèle ${c.g.modele}`, () => {
      const { html, texte } = rendreGabaritSignature(c.g, entreprise, true)
      // En-tête (nom de l'outil) + logo inline + mentions.
      expect(html).toContain(`${MARQUE.nom}<span`)
      expect(html).toContain('>Sign</span>')
      expect(html).toContain('Signature électronique simple')
      expect(html).toContain(`cid:${CID_LOGO}`)
      expect(html).toContain('articles 1366 et 1367 du Code civil')
      expect(html).toContain('Cet e-mail a été envoyé automatiquement.')
      expect(html).toContain('Client Test')
      expect(html).toContain(`<h1 class="marque-h1"`)
      expect(html).toContain(`>${c.titre}</h1>`)
      // Bouton : présent seulement quand prévu, lien échappé et lien en clair.
      if (c.bouton) {
        expect(html).toContain(c.bouton)
        expect(html).toContain('href="https://espace.exemple.fr/signature/abc?x=1&amp;y=2"')
        expect(html).toContain('Copiez ce lien')
        expect(texte).toContain('https://espace.exemple.fr/signature/abc?x=1&y=2')
      } else {
        expect(html).not.toContain('Copiez ce lien')
      }
      for (const t of c.texte ?? []) expect(html).toContain(t)
      if (c.g.document) {
        expect(html).toContain('Devis &lt;DEV-1&gt; &amp; co')
        expect(texte).toContain('Devis <DEV-1> & co')
      }
      // Sécurité et vocabulaire.
      for (const sortie of [html, texte]) {
        expect(sortie).not.toMatch(/<script/i)
        expect(sortie.toLowerCase()).not.toContain('qualifi')
        expect(sortie.toLowerCase()).not.toContain('doigt')
      }
      expect(html).not.toMatch(/<img[^>]+src="https?:/i)
      expect(texte).toContain(c.titre.toUpperCase())
      expect(texte).toContain(MARQUE.nomSign)
    })
  }

  it('sans logo : pas de référence cid', () => {
    expect(rendreGabaritSignature(cas[0]!.g, entreprise, false).html).not.toContain('cid:')
  })

  it('ignore un lien de bouton non http(s)', () => {
    const { html } = rendreGabaritSignature({ modele: 'a_signer', bouton: { libelle: 'Signer', url: 'javascript:alert(1)' } }, entreprise, false)
    expect(html).not.toContain('javascript:')
  })

  it('estGabaritSignature valide la forme', () => {
    expect(estGabaritSignature({ modele: 'code', code: '123456' })).toBe(true)
    expect(estGabaritSignature({ modele: 'inconnu' })).toBe(false)
    expect(estGabaritSignature(null)).toBe(false)
    expect(estGabaritSignature({ modele: 'a_signer', bouton: { libelle: 'x' } })).toBe(false)
    expect(estGabaritSignature({ modele: 'ancrage', details: 'x' })).toBe(false)
  })
})
