import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { JWT_SECRET } from '../config';
import { prisma } from '../db';

export interface AuthUser {
    id: string;
    email?: string;
    role?: string;
}

export interface AuthRequest extends Request {
    user?: AuthUser;
}

export const authenticateJWT = (req: AuthRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
        return res.sendStatus(401);
    }

    const token = authHeader.slice(7);
    jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }, (err, decoded) => {
        if (err || !decoded || typeof decoded === 'string') {
            return res.sendStatus(403);
        }
        req.user = decoded as AuthUser;
        next();
    });
};

export const optionalJWT = (req: AuthRequest, _res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
        return next();
    }

    const token = authHeader.slice(7);
    jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }, (err, decoded) => {
        if (!err && decoded && typeof decoded !== 'string') {
            req.user = decoded as AuthUser;
        }
        next();
    });
};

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

export const isAdminUser = async (user?: AuthUser): Promise<boolean> => {
    if (!user?.id) return false;
    const dbUser = await prisma.user.findUnique({ where: { id: user.id }, select: { role: true } });
    return dbUser?.role === 'ADMIN';
};
