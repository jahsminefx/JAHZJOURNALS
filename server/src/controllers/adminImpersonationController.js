const crypto = require('crypto');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const jwt = require('jsonwebtoken');
const { getAuthCookieOptions, getClearCookieOptions } = require('../utils/cookieOptions');
const { logAudit } = require('../services/auditService');
const { revokeToken } = require('../services/tokenRevocationService');
const generateToken = require('../utils/generateToken');

const impersonateUser = async (req, res) => {
    try {
        const targetUserId = req.params.id;
        const { reason } = req.body;

        if (!reason || typeof reason !== 'string' || !reason.trim()) {
            return res.status(400).json({ message: 'A structured Audit Reason is required to impersonate a user.' });
        }

        const impersonator = req.user;

        // Security Lock: Only SUPER_ADMIN can initiate an impersonation chain.
        if (impersonator.role !== 'SUPER_ADMIN') {
            return res.status(403).json({ message: 'Security Exception: Impersonation restricted to SUPER_ADMIN bounds.' });
        }

        const targetUser = await prisma.user.findUnique({ where: { id: targetUserId } });

        if (!targetUser) {
            return res.status(404).json({ message: 'Target profile missing from node.' });
        }

        if (targetUser.isDisabled) {
            return res.status(400).json({ message: 'Cannot impersonate a disabled user account.' });
        }

        if (targetUser.role === 'SUPER_ADMIN') {
            return res.status(403).json({ message: 'Security Exception: You cannot impersonate another SUPER_ADMIN globally.' });
        }

        await logAudit({
            adminId: impersonator.id,
            action: 'IMPERSONATE_USER',
            resource: 'User',
            resourceId: targetUser.id,
            newValue: JSON.stringify({ targetEmail: targetUser.email, reason: reason.trim() }),
            ipAddress: req.ip,
        });

        // Generate Transient Impersonation JWT (2h max lifetime + jti + impersonatorTokenVersion)
        const token = jwt.sign(
            {
                userId: targetUser.id,
                tokenVersion: targetUser.tokenVersion,
                isImpersonating: true,
                impersonatorId: impersonator.id,
                impersonatorTokenVersion: impersonator.tokenVersion,
                jti: crypto.randomUUID(),
            },
            process.env.JWT_SECRET,
            { expiresIn: '2h' }
        );

        res.cookie('jwt', token, {
            ...getAuthCookieOptions(),
            maxAge: 2 * 60 * 60 * 1000,
        });
        res.status(200).json({ message: `Securely assumed abstraction over ${targetUser.email}` });

    } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'Hard fault initiating impersonation chain.' });
    }
};

const revertImpersonation = async (req, res) => {
    try {
        if (!req.user?.isImpersonating || !req.user?.impersonatorId) {
            return res.status(400).json({ message: 'No active abstraction chain detected natively.' });
        }

        if (req.authToken?.jti) {
            await revokeToken({
                jti: req.authToken.jti,
                userId: req.user.id,
                expiresAt: req.authToken.exp ? new Date(req.authToken.exp * 1000) : new Date(Date.now() + 2 * 60 * 60 * 1000),
            }).catch(() => {});
        }

        const admin = await prisma.user.findUnique({ where: { id: req.user.impersonatorId } });

        const invalidAdminSession =
            !admin ||
            admin.isDisabled ||
            admin.role !== 'SUPER_ADMIN' ||
            (req.user.impersonatorTokenVersion !== undefined && admin.tokenVersion !== req.user.impersonatorTokenVersion);

        if (invalidAdminSession) {
            res.cookie('jwt', '', { ...getClearCookieOptions() });
            return res.status(401).json({ message: 'Administrator session is invalid or revoked. Session terminated fully.' });
        }

        await logAudit({
            adminId: admin.id,
            action: 'REVERT_IMPERSONATION',
            resource: 'User',
            resourceId: req.user.id,
            newValue: JSON.stringify({ targetEmail: req.user.email }),
            ipAddress: req.ip,
        });

        generateToken(res, admin.id, admin.tokenVersion);
        res.status(200).json({ message: 'Restored explicit SUPER_ADMIN constraints successfully.' });

    } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'Hard fault resolving abstraction chain natively.' });
    }
};

module.exports = {
   impersonateUser,
   revertImpersonation
};
