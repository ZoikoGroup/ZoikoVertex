import { Request, Response } from 'express';
import { z } from 'zod';
import { supabaseAdmin } from '../../shared/supabase';
import { logger } from '../../shared/logger';
import { env } from '../../config/env';
import { sendPasswordResetEmail } from '../../services/email.service';

const Schema = z.object({ email: z.string().email() });

/**
 * POST /api/v1/auth/password-reset
 * Generates a recovery token and emails a link straight to our Set New Password page.
 * We do not use the auth server's own email: its link goes to /verify on the gateway,
 * which nginx does not route (404). Always answers success so emails cannot be enumerated.
 */
export const requestPasswordReset = async (req: Request, res: Response) => {
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: 'Enter a valid email address.' });
  const email = parsed.data.email.trim().toLowerCase();

  try {
    const { data, error } = await supabaseAdmin.auth.admin.generateLink({ type: 'recovery', email });
    const tokenHash = (data as any)?.properties?.hashed_token as string | undefined;
    if (error || !tokenHash) {
      // Unknown email or auth error — do not reveal which.
      logger.info({ err: error?.message }, '[Auth] Password reset requested for unknown/unavailable account');
    } else {
      const base = env.FRONTEND_URL.replace(/\/$/, '');
      const url = `${base}/auth/update-password?token_hash=${encodeURIComponent(tokenHash)}&type=recovery`;
      await sendPasswordResetEmail(email, url);
    }
  } catch (err) {
    logger.error({ err: err instanceof Error ? err.message : err }, '[Auth] Password reset failed');
  }
  return res.json({ success: true, message: 'If an account exists for this email, a reset link has been sent.' });
};
