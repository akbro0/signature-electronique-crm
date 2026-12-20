/**
 * Toutes les tables utilisées par le module (schéma Drizzle unique, importé par `@/schema`).
 * - Tables de la signature : src/signature/schema/* (à créer telles quelles dans votre base).
 * - Tables « CRM » minimales : src/branchements/schema-crm.ts (À BRANCHER : remplacez-les par vos propres tables, voir BRANCHEMENTS.md).
 */
export * from './signature/schema/signature'
export * from './signature/schema/signature-complet'
export * from './branchements/schema-crm'
