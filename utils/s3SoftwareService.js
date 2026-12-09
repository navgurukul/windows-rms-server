const fs = require('fs');
const path = require('path');
const { S3Client, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { Upload } = require('@aws-sdk/lib-storage');

const DEFAULT_PREFIX = 'rms-softwares';
const DEFAULT_PRESIGNED_TTL_SECONDS = 3600; // 1 hour (supports large installers on slow connections)
const DEFAULT_CACHE_CONTROL = 'public, max-age=86400';

const MIME_TYPES = {
    '.exe': 'application/vnd.microsoft.portable-executable',
    '.msi': 'application/x-msi',
    '.cer': 'application/pkix-cert',
    '.crt': 'application/x-x509-ca-cert',
    '.ps1': 'text/plain; charset=utf-8',
    '.bat': 'text/plain; charset=utf-8',
    '.cmd': 'text/plain; charset=utf-8',
    '.sh': 'text/plain; charset=utf-8',
    '.zip': 'application/zip',
    '.7z': 'application/x-7z-compressed',
    '.tar': 'application/x-tar',
    '.gz': 'application/gzip',
    '.json': 'application/json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
};

let cachedS3Client = null;
let cachedClientKey = null;

// Short TTL cache for HeadObject existence checks (only used when SOFTWARES_LOCAL_FALLBACK=true)
const s3ExistenceCache = new Map();
const EXISTENCE_CACHE_TTL_MS = 5 * 60 * 1000;

function getStorageConfig() {
    const region = (process.env.AWS_REGION || 'ap-south-1').trim();
    const bucket = (process.env.AWS_S3_BUCKET_NAME || '').trim();
    const prefix = (process.env.AWS_S3_SOFTWARES_PREFIX ?? DEFAULT_PREFIX)
        .trim()
        .replace(/^\/+|\/+$/g, '');
    const cdnBaseUrl = (process.env.SOFTWARES_CDN_BASE_URL || '')
        .trim()
        .replace(/\/+$/g, '');

    const rawMode = (process.env.SOFTWARES_STORAGE_MODE || '').trim().toLowerCase();
    let mode;
    if (rawMode === 'local') {
        mode = 'local';
    } else if (rawMode === 's3') {
        mode = 's3';
    } else {
        mode = bucket ? 's3' : 'local';
    }

    const parsedTtl = parseInt(process.env.SOFTWARES_PRESIGNED_URL_TTL_SECONDS || '', 10);
    const presignedTtlSeconds = Number.isFinite(parsedTtl)
        ? Math.min(Math.max(parsedTtl, 60), 604800)
        : DEFAULT_PRESIGNED_TTL_SECONDS;

    const localFallback = String(process.env.SOFTWARES_LOCAL_FALLBACK || 'false').trim().toLowerCase() === 'true';

    return {
        mode,
        region,
        bucket,
        prefix,
        cdnBaseUrl,
        presignedTtlSeconds,
        localFallback,
    };
}

function isS3Enabled() {
    const cfg = getStorageConfig();
    return cfg.mode === 's3' && Boolean(cfg.bucket);
}

function getS3Client() {
    const cfg = getStorageConfig();
    const accessKeyId = (process.env.AWS_ACCESS_KEY_ID || '').trim();
    const secretAccessKey = (process.env.AWS_SECRET_ACCESS_KEY || '').trim();
    const clientKey = `${cfg.region}|${accessKeyId ? 'key' : 'role'}`;

    if (cachedS3Client && cachedClientKey === clientKey) {
        return cachedS3Client;
    }

    const clientOptions = { region: cfg.region };
    if (accessKeyId && secretAccessKey) {
        clientOptions.credentials = { accessKeyId, secretAccessKey };
    }

    cachedS3Client = new S3Client(clientOptions);
    cachedClientKey = clientKey;
    return cachedS3Client;
}

/**
 * Safely normalizes and validates a relative path under /softwares/.
 * Preserves nested paths like "certs/AFE_Public.cer" while blocking path traversal.
 */
function sanitizeRelativePath(rawPath) {
    if (!rawPath || typeof rawPath !== 'string') return null;

    let decoded = rawPath;
    try {
        decoded = decodeURIComponent(rawPath);
    } catch {
        return null;
    }

    if (decoded.includes('\0')) return null;

    const normalized = decoded.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized) return null;

    const segments = normalized.split('/').filter(Boolean);
    if (segments.length === 0) return null;

    for (const seg of segments) {
        if (seg === '.' || seg === '..') {
            return null;
        }
    }

    return segments.join('/');
}

function encodePathSegments(relativePath) {
    return relativePath
        .split('/')
        .map(seg => encodeURIComponent(seg))
        .join('/');
}

function buildS3Key(relativePath) {
    const clean = sanitizeRelativePath(relativePath);
    if (!clean) {
        throw new Error(`Invalid software file path: "${relativePath}"`);
    }
    const { prefix } = getStorageConfig();
    return prefix ? `${prefix}/${clean}` : clean;
}

function guessContentType(filename) {
    const ext = path.extname(filename || '').toLowerCase();
    return MIME_TYPES[ext] || 'application/octet-stream';
}

/**
 * Resolves the external redirect URL for a software file.
 * - If SOFTWARES_CDN_BASE_URL is configured (e.g. CloudFront distribution), returns a direct CDN URL.
 * - Otherwise generates a time-limited S3 presigned URL (pure local HMAC signing, 0 network calls).
 */
async function getDownloadRedirectUrl(relativePath, { method = 'GET' } = {}) {
    const clean = sanitizeRelativePath(relativePath);
    if (!clean) {
        throw new Error(`Invalid software path: "${relativePath}"`);
    }

    const cfg = getStorageConfig();
    const key = buildS3Key(clean);

    if (cfg.cdnBaseUrl) {
        const url = `${cfg.cdnBaseUrl}/${encodePathSegments(clean)}`;
        return {
            url,
            provider: 'cloudfront',
            key,
            expiresIn: null,
        };
    }

    if (!isS3Enabled()) {
        throw new Error('S3 software storage is not enabled or AWS_S3_BUCKET_NAME is missing');
    }

    const client = getS3Client();
    const isHead = String(method).toUpperCase() === 'HEAD';
    const command = isHead
        ? new HeadObjectCommand({ Bucket: cfg.bucket, Key: key })
        : new GetObjectCommand({ Bucket: cfg.bucket, Key: key });

    const url = await getSignedUrl(client, command, {
        expiresIn: cfg.presignedTtlSeconds,
    });

    return {
        url,
        provider: 's3-presigned',
        key,
        expiresIn: cfg.presignedTtlSeconds,
    };
}

async function headSoftwareObject(relativePath) {
    const cfg = getStorageConfig();
    if (!isS3Enabled()) {
        return { exists: false, key: null };
    }

    const key = buildS3Key(relativePath);
    const client = getS3Client();

    try {
        const resp = await client.send(new HeadObjectCommand({
            Bucket: cfg.bucket,
            Key: key,
        }));
        return {
            exists: true,
            key,
            contentLength: resp.ContentLength ?? null,
            contentType: resp.ContentType ?? null,
            etag: resp.ETag ?? null,
            lastModified: resp.LastModified ?? null,
        };
    } catch (err) {
        const status = err?.$metadata?.httpStatusCode;
        if (status === 404 || err?.name === 'NotFound' || err?.name === 'NoSuchKey') {
            return { exists: false, key };
        }
        throw err;
    }
}

async function existsInS3Cached(relativePath) {
    const key = buildS3Key(relativePath);
    const cached = s3ExistenceCache.get(key);
    const now = Date.now();

    if (cached && now - cached.checkedAt < EXISTENCE_CACHE_TTL_MS) {
        return cached.exists;
    }

    const head = await headSoftwareObject(relativePath);
    s3ExistenceCache.set(key, { exists: head.exists, checkedAt: now });
    return head.exists;
}

/**
 * Streams a file from local disk to S3 using multipart upload (safe for 2GB+ installers).
 */
async function uploadFileToS3(localFilePath, relativePath, { contentType, cacheControl, onProgress } = {}) {
    const cfg = getStorageConfig();
    if (!isS3Enabled()) {
        throw new Error('S3 software storage is not enabled or AWS_S3_BUCKET_NAME is missing');
    }

    const key = buildS3Key(relativePath);
    const client = getS3Client();
    const stat = fs.statSync(localFilePath);
    const fileStream = fs.createReadStream(localFilePath);

    const uploader = new Upload({
        client,
        params: {
            Bucket: cfg.bucket,
            Key: key,
            Body: fileStream,
            ContentType: contentType || guessContentType(relativePath),
            CacheControl: cacheControl || DEFAULT_CACHE_CONTROL,
        },
        queueSize: 4,
        partSize: 16 * 1024 * 1024, // 16 MB parts
        leavePartsOnError: false,
    });

    if (typeof onProgress === 'function') {
        uploader.on('httpUploadProgress', onProgress);
    }

    await uploader.done();
    s3ExistenceCache.set(key, { exists: true, checkedAt: Date.now() });

    return {
        bucket: cfg.bucket,
        key,
        size: stat.size,
        contentType: contentType || guessContentType(relativePath),
    };
}

async function deleteSoftwareObject(relativePath) {
    const cfg = getStorageConfig();
    if (!isS3Enabled()) {
        return { deleted: false };
    }

    const key = buildS3Key(relativePath);
    const client = getS3Client();

    await client.send(new DeleteObjectCommand({
        Bucket: cfg.bucket,
        Key: key,
    }));

    s3ExistenceCache.delete(key);
    return { deleted: true, bucket: cfg.bucket, key };
}

function clearExistenceCache() {
    s3ExistenceCache.clear();
}

module.exports = {
    getStorageConfig,
    isS3Enabled,
    getS3Client,
    sanitizeRelativePath,
    encodePathSegments,
    buildS3Key,
    guessContentType,
    getDownloadRedirectUrl,
    headSoftwareObject,
    existsInS3Cached,
    uploadFileToS3,
    deleteSoftwareObject,
    clearExistenceCache,
};
