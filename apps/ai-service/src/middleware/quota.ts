import { Response, NextFunction } from 'express';
import { prisma } from '../db';
import { AuthRequest, isAdminUser } from './auth';

const AI_LIFETIME_MESSAGE_LIMIT = 100;

/**
 * Enforces a hard lifetime cap of 100 AI chat messages per non-admin user (no reset/renewal).
 * Logs internally when exhausted and returns a generic error without exposing quota details.
 */
export async function enforceLifetimeAIMessageLimit(
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> {
    const userId = typeof req.user?.id === 'string' ? req.user.id : null;
    if (!userId) {
        res.sendStatus(401);
        return;
    }

    try {
        if (await isAdminUser(req.user)) {
            next();
            return;
        }

        const updated = await prisma.$queryRawUnsafe<Array<{ count: number }>>(
            `UPDATE "User"
             SET ai_message_count = ai_message_count + 1,
                 "updatedAt" = NOW()
             WHERE id = $1
               AND ai_message_count < $2
             RETURNING ai_message_count AS count`,
            userId,
            AI_LIFETIME_MESSAGE_LIMIT
        );

        if (updated.length === 0) {
            console.warn(`[internal] AI message lifetime limit (${AI_LIFETIME_MESSAGE_LIMIT}) reached for user ${userId}`);
            res.status(429).json({
                error: 'AI assistant is currently unavailable. Please try again later.'
            });
            return;
        }

        next();
    } catch (error) {
        console.error('AI Quota Check Error:', error);
        res.status(500).json({ error: 'Unable to process AI request' });
    }
}
