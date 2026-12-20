/**
 * Tâche « ancrage » : chaque jour à 23 h 30 (Europe/Paris), ancre la tête du journal de preuve
 * (src/signature/serveur/ancrage.ts) : ligne ancrages_journal signée par la clé journal, fichier texte scellé dans le
 * stockage, rangé dans la Documentation du CRM (src/branchements/documentation-crm.ts) — seulement s'il y a eu des
 * événements depuis l'ancrage précédent. Pas d'e-mail.
 * Tâche « ancrage-recap » : le 1er et le 15 de chaque mois à 7 h (Europe/Paris), e-mail récapitulant les ancrages de la
 * période écoulée (aucun ancrage : pas d'e-mail). N'échouent jamais en boucle : les erreurs sont journalisées.
 * 🔌 Planifiez-les avec votre outil (cron, pg-boss, BullMQ…) : expressions cron ci-dessous, fuseau Europe/Paris.
 */
import type { BaseSync } from '@/branchements/moteur-crm'
import { ancrerJournal, recapitulerAncrages } from '@/signature/serveur/ancrage'
import { ClesAbsentes } from '@/signature/serveur/cles'
import { journal, journalErreur } from './journal'

export const FILE_ANCRAGE = 'ancrage'
export const CRON_ANCRAGE = '30 23 * * *' // 23 h 30 Europe/Paris
export const FILE_ANCRAGE_RECAP = 'ancrage-recap'
export const CRON_ANCRAGE_RECAP = '0 7 1,15 * *' // 7 h Europe/Paris, le 1er et le 15

export async function executerAncrage(base: BaseSync, dossier: string): Promise<void> {
  try {
    const r = await ancrerJournal(base, dossier)
    if (r.fait) journal(`Ancrage du journal : tête ${r.ancrage.tete.slice(0, 12)}…, ${r.ancrage.nombreEntrees} entrée(s) (${r.nouvellesEntrees} nouvelle(s), ${r.enveloppes} document(s)), rangé dans la Documentation.`)
    else if (r.raison === 'rien_de_nouveau') journal('Ancrage du journal : aucun événement depuis l’ancrage précédent, rien à faire.')
  } catch (e) {
    if (e instanceof ClesAbsentes) journalErreur('Ancrage du journal impossible : clé journal absente (npm run cles)', e)
    else journalErreur('Ancrage du journal impossible', e)
  }
}

export async function executerRecapAncrages(base: BaseSync): Promise<void> {
  try {
    const r = await recapitulerAncrages(base)
    if (r.fait) journal(`Récapitulatif des ancrages du ${r.periode.du} au ${r.periode.au} : ${r.ancrages.length} ancrage(s), e-mail en file.`)
    else if (r.raison === 'sans_adresse') journal('Récapitulatif des ancrages : aucune adresse e-mail dans les réglages « entreprise ».')
    else journal('Récapitulatif des ancrages : aucun ancrage sur la période, pas d’e-mail.')
  } catch (e) {
    journalErreur('Récapitulatif des ancrages impossible', e)
  }
}
