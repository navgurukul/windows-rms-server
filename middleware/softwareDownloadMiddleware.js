const S3SoftwareService = require('../utils/s3SoftwareService');
const SoftwareModel = require('../models/softwareModel');

const INSTALLER_OR_SCRIPT_RE = /\.(exe|msi|msix|zip|7z|ps1|bat|cmd|sh)$/i;
const ONE_HOUR_MS = 60 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// Sliding-window counters for runaway download protection
const ipFileDownloads = new Map();     // key: `${ip}|${file}` -> number[]
const serialFileDownloads = new Map(); // key: `${serial}|${file}` -> number[]

function parseLimit(envVal, fallback) {
    if (envVal === undefined || envVal === null || String(envVal).trim() === '') return fallback;
    const n = parseInt(String(envVal).trim(), 10);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function pruneAndCount(store, key, windowMs, now) {
    const existing = store.get(key);
    if (!existing || existing.length === 0) return 0;
    const cutoff = now - windowMs;
    const fresh = existing.filter(ts => ts > cutoff);
    if (fresh.length === 0) {
        store.delete(key);
    } else {
        store.set(key, fresh);
    }
    return fresh.length;
}

function recordHit(store, key, now) {
    const list = store.get(key) || [];
    list.push(now);
    store.set(key, list);
}

// Periodic memory hygiene every 15 minutes
const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const key of Array.from(ipFileDownloads.keys())) {
        pruneAndCount(ipFileDownloads, key, ONE_HOUR_MS, now);
    }
    for (const key of Array.from(serialFileDownloads.keys())) {
        pruneAndCount(serialFileDownloads, key, ONE_DAY_MS, now);
    }
}, 15 * 60 * 1000);
if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
}

/**
 * Middleware mounted at `/softwares`.
 * Logs every download attempt (including serial_number if provided), enforces runaway guards,
 * and issues a 302 redirect to CloudFront or an S3 presigned URL so zero installer bytes
 * leave the EC2 instance.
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
    const userAgent = req.get('user-agent') || 'unknown';
    const now = Date.now();

    // Runaway download guard (applies to installers and scripts on GET requests)
    const isTrackedAsset = req.method === 'GET' && INSTALLER_OR_SCRIPT_RE.test(relativePath);
    if (isTrackedAsset) {
        const maxPerSerialDay = parseLimit(process.env.SOFTWARES_MAX_DOWNLOADS_PER_SERIAL_PER_DAY, 5);
        const maxPerIpHour = parseLimit(process.env.SOFTWARES_MAX_DOWNLOADS_PER_IP_PER_HOUR, 100);

        if (serialNumber && maxPerSerialDay > 0) {
            const serialKey = `${serialNumber.toUpperCase()}|${relativePath.toLowerCase()}`;
            const count = pruneAndCount(serialFileDownloads, serialKey, ONE_DAY_MS, now);
            if (count >= maxPerSerialDay) {
                console.warn(
                    `[SoftwaresDownload] BLOCKED (serial limit ${count}/${maxPerSerialDay}/24h) file="${relativePath}" serial="${serialNumber}" ip="${clientIp}" ua="${userAgent}"`
                );
                return res.status(429).json({
                    error: 'Download limit exceeded for this device and package. Retry later or ask an administrator to reset the guard.'
                });
            }
            recordHit(serialFileDownloads, serialKey, now);
        }

        if (maxPerIpHour > 0) {
            const ipKey = `${clientIp}|${relativePath.toLowerCase()}`;
            const count = pruneAndCount(ipFileDownloads, ipKey, ONE_HOUR_MS, now);
            if (count >= maxPerIpHour) {
                console.warn(
                    `[SoftwaresDownload] BLOCKED (IP burst limit ${count}/${maxPerIpHour}/1h) file="${relativePath}" serial="${serialNumber || 'none'}" ip="${clientIp}" ua="${userAgent}"`
                );
                return res.status(429).json({
                    error: 'Too many download requests for this file from this IP address. Please try again later.'
                });
            }
            recordHit(ipFileDownloads, ipKey, now);
        }
    }

    const cfg = S3SoftwareService.getStorageConfig();

    // Non-blocking audit log to database (only for GET requests)
    if (req.method === 'GET') {
        SoftwareModel.recordDownloadEvent({
            serialNumber,
            filePath: relativePath,
            clientIp,
        }).catch(() => {});
    }

    // If neither CloudFront nor S3 is enabled, fall through to local express.static
    if (!cfg.cdnBaseUrl && !S3SoftwareService.isS3Enabled()) {
        console.log(
            `[SoftwaresDownload] method=${req.method} file="${relativePath}" serial="${serialNumber || 'none'}" ip="${clientIp}" ua="${userAgent}" provider="local"`
        );
        return next();
    }

    try {
        // Optional migration safety net: if SOFTWARES_LOCAL_FALLBACK=true and no CDN URL,
        // verify the object exists in S3 (cached) before redirecting; otherwise serve locally.
        if (!cfg.cdnBaseUrl && cfg.localFallback) {
            const exists = await S3SoftwareService.existsInS3Cached(relativePath);
            if (!exists) {
                console.warn(
                    `[SoftwaresDownload] S3 object missing for "${relativePath}", falling back to local disk. serial="${serialNumber || 'none'}" ip="${clientIp}"`
                );
                return next();
            }
        }

        const redirect = await S3SoftwareService.getDownloadRedirectUrl(relativePath, {
            method: req.method,
        });

        console.log(
            `[SoftwaresDownload] method=${req.method} file="${relativePath}" serial="${serialNumber || 'none'}" ip="${clientIp}" ua="${userAgent}" provider="${redirect.provider}" key="${redirect.key}"`
        );

        res.set('X-Software-Storage', redirect.provider);
        res.set(
            'Cache-Control',
            redirect.provider === 'cloudfront' ? 'public, max-age=300' : 'no-store'
        );
        return res.redirect(302, redirect.url);
    } catch (error) {
        console.error(`[SoftwaresDownload] Failed to generate redirect for "${relativePath}":`, error.message);
        if (cfg.localFallback) {
            return next();
        }
        return res.status(502).json({ error: 'Failed to resolve software download URL' });
    }
}

function _clearRateLimitCounters() {
    ipFileDownloads.clear();
    serialFileDownloads.clear();
}

module.exports = {
    softwareDownloadMiddleware,
    _clearRateLimitCounters,
};
