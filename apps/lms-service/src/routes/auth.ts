
import { Router, Request, Response } from 'express';
import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { ADMIN_EMAILS, JWT_SECRET } from '../config';
import { prisma } from '../db';

const router = Router();
const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

// POST /api/auth/google - exchange a Google ID token for an application JWT
router.post('/google', async (req: Request, res: Response) => {
    const { token } = req.body ?? {};

    try {
        const ticket = await client.verifyIdToken({
            idToken: token,
            audience: process.env.GOOGLE_CLIENT_ID,
        });
        const payload = ticket.getPayload();

        // Only an address Google has verified may be matched against ADMIN_EMAILS
        if (!payload || !payload.email || payload.email_verified !== true) {
            return res.status(400).json({ error: 'Invalid token' });
        }

        const { email } = payload;

        // When ADMIN_EMAILS is set it decides the role at every sign-in, in both directions.
        // When it is empty nobody is promoted and existing roles are left alone.
        const role = ADMIN_EMAILS.length > 0
            ? (ADMIN_EMAILS.includes(email.toLowerCase()) ? 'ADMIN' : 'USER')
            : undefined;

        const user = await prisma.user.upsert({
            where: { email },
            update: { role },
            create: { email, role: role ?? 'USER' },
        });

        // Generate Application JWT
        const appToken = jwt.sign(
            { id: user.id, email: user.email, role: user.role },
            JWT_SECRET,
            { algorithm: 'HS256', expiresIn: '24h' }
        );

        res.json({ token: appToken, user });
    } catch (error) {
        console.error('Auth Error:', error);
        res.status(401).json({ error: 'Authentication failed' });
    }
});

export default router;
