/**
 * 🔌 À BRANCHER — contrôle d'accès du back-office (utilisateur connecté à VOTRE CRM).
 * Utilisé par la route d'exemple « vérifier un PDF » quand elle est appelée depuis le CRM.
 * Par défaut, TOUT EST REFUSÉ (401) : remplacez le corps par la vérification de session de votre CRM.
 */
import { NextResponse } from 'next/server'

export type ResultatSession = { ok: true; session: { utilisateur: string } } | { ok: false; reponse: NextResponse }

export async function exigerSessionAdmin(): Promise<ResultatSession> {
  // 🔌 Exemple : const session = await maSession(); if (session) return { ok: true, session: { utilisateur: session.id } }
  return {
    ok: false,
    reponse: NextResponse.json({ erreur: 'non_connecte', message: 'Session absente ou expirée. Reconnectez-vous.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } }),
  }
}
