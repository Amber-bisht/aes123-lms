
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { JWT_SECRET } from '../config';
import { prisma } from '../db';

export interface AuthRequest extends Request {
    user?: any;
}

export const authenticateJWT = (req: AuthRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;

    if (authHeader) {
        const token = authHeader.split(' ')[1];

        jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }, (err, user) => {
            if (err) {
                return res.sendStatus(403);
            }

            req.user = user;
            next();
        });
    } else {
        res.sendStatus(401);
    }
};

// The role inside the token can be up to 24 hours old, so admin routes ask the database:
// an account that has been demoted loses admin access immediately.
export const requireAdmin = async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
        const id = typeof req.user?.id === 'string' ? req.user.id : null;
        const user = id ? await prisma.user.findUnique({ where: { id }, select: { role: true } }) : null;

        if (user?.role === 'ADMIN') {
            next();
        } else {
            res.sendStatus(403);
        }
    } catch (error) {
        console.error('Admin Check Error:', error);
        res.sendStatus(500);
    }
};
