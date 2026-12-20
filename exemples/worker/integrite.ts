/**
 * Tâche « integrite » : chaque dimanche à 4 h (Europe/Paris), vérifie l'intégrité des documents signés
 * (src/signature/serveur/integrite.ts) : empreintes des PDF signés, signatures PDF, chaînes et signatures du journal,
 * sceaux, cohérence des ancrages → table verifications_integrite ; e-mail d'alerte à l'organisation en cas d'écart.
 * 🔌 Planifiez-la avec votre outil (cron, pg-boss, BullMQ…).
 */
import type { BaseSync } from '@/branchements/moteur-crm'
import { MARQUE } from '@/marque'
import { verifierIntegrite } from '@/signature/serveur/integrite'
import { journal, journalErreur } from './journal'

export const FILE_INTEGRITE = 'integrite'
export const CRON_INTEGRITE = '0 4 * * 0' // dimanche 4 h Europe/Paris

export async function executerIntegrite(base: BaseSync, dossier: string): Promise<void> {
  try {
    const r = await verifierIntegrite(base, dossier)
    if (r.ok) journal(`Intégrité ${MARQUE.nomSign} : ${r.enveloppesVerifiees} document(s) signé(s) vérifié(s), aucun écart (vérification n° ${r.id}).`)
    else journalErreur(`Intégrité ${MARQUE.nomSign} : ${r.ecarts.length} écart(s) sur ${r.enveloppesVerifiees} document(s) (vérification n° ${r.id})${r.emailActiviteId ? ', alerte en file' : ''}`, r.ecarts.map((e) => `${e.type} : ${e.detail}`).join(' | '))
  } catch (e) {
    journalErreur('Vérification d’intégrité impossible', e)
  }
}
