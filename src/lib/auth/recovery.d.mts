export const RECOVERY_LIFETIME_MS: number;
export function refuseExternalSignIn(): void;
export function recoveryAdmins(input: { dataDir: string }): string[];
export function recoverAdmin(input: { dataDir: string; origin: string; email?: string }, now?: number): {
  account: { id: string; email: string }; expiresAt: number; url: string;
};
