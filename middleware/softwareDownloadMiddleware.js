const S3SoftwareService = require('../utils/s3SoftwareService');
const SoftwareModel = require('../models/softwareModel');

/**
 * Mounted at `/softwares`.
 * Logs downloads and redirects (302) to CloudFront or an S3 presigned URL
 * so installer bytes never leave the EC2 instance.
 */
async function softwareDownloadMiddleware(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    const relativePath = S3SoftwareService.sanitizeRelativePath(req.path);
    if (!relativePath) {
        return res.status(400).json({ error: 'Invalid software file path' });
    }

    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
    const serialNumber = (
        req.query.serial_number ||
        req.query.serialNumber ||
        req.headers['x-device-serial'] ||
        ''
    ).toString().trim() || null;

    if (req.method === 'GET') {
        SoftwareModel.recordDownloadEvent({ serialNumber, filePath: relativePath, clientIp }).catch(() => {});
    }

    const cfg = S3SoftwareService.getStorageConfig();
    if (!cfg.cdnBaseUrl && !S3SoftwareService.isS3Enabled()) {
        console.log(`[SoftwaresDownload] ${req.method} "${relativePath}" serial="${serialNumber || 'none'}" ip="${clientIp}" provider="local"`);
        return next();
    }

    try {
        const redirect = await S3SoftwareService.getDownloadRedirectUrl(relativePath, { method: req.method });
        console.log(`[SoftwaresDownload] ${req.method} "${relativePath}" serial="${serialNumber || 'none'}" ip="${clientIp}" provider="${redirect.provider}"`);

        res.set('X-Software-Storage', redirect.provider);
        res.set('Cache-Control', redirect.provider === 'cloudfront' ? 'public, max-age=300' : 'no-store');
        return res.redirect(302, redirect.url);
    } catch (error) {
        console.error(`[SoftwaresDownload] Redirect failed for "${relativePath}":`, error.message);
        if (cfg.localFallback) return next();
        return res.status(502).json({ error: 'Failed to resolve software download URL' });
    }
}

module.exports = { softwareDownloadMiddleware };
