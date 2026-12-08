
import { Router, Request, Response } from 'express';
import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { prisma } from '../db';

const router = Router();
const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const JWT_SECRET = process.env.JWT_SECRET || 'your-jwt-secret-key';

// Comma-separated list of Google accounts that become admins when they sign in
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map(email => email.trim().toLowerCase())
    .filter(Boolean);

// POST /api/auth/google - exchange a Google ID token for an application JWT
router.post('/google', async (req: Request, res: Response) => {
    const { token } = req.body ?? {};

    try {
        const ticket = await client.verifyIdToken({
            idToken: token,
            audience: process.env.GOOGLE_CLIENT_ID,
        });
        const payload = ticket.getPayload();

        if (!payload || !payload.email) {
            return res.status(400).json({ error: 'Invalid token' });
        }

        const { email } = payload;
        const isAdmin = ADMIN_EMAILS.includes(email.toLowerCase());

        // Upsert User. An existing admin is never demoted here.
        const user = await prisma.user.upsert({
            where: { email },
            update: {
                role: isAdmin ? 'ADMIN' : undefined
            },
            create: {
                email,
                role: isAdmin ? 'ADMIN' : 'USER',
            },
        });

        // Generate Application JWT
        const appToken = jwt.sign(
            { id: user.id, email: user.email, role: user.role },
            JWT_SECRET,
            { expiresIn: '24h' }
        );

        res.json({ token: appToken, user });
    } catch (error) {
        console.error('Auth Error:', error);
        res.status(401).json({ error: 'Authentication failed' });
    }
});

export default router;
