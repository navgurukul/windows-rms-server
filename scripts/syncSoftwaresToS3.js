#!/usr/bin/env node
/**
 * Syncs all software installers, scripts, and certificates from the local
 * `softwares/` directory (recursively) into the configured AWS S3 bucket.
 *
 * Usage:
 *   node scripts/syncSoftwaresToS3.js                       # upload all missing/changed files
 *   node scripts/syncSoftwaresToS3.js --active-only         # upload only active DB softwares, their script targets, and certs
 *   node scripts/syncSoftwaresToS3.js --exclude=a.exe,b.exe # skip specific relative paths
 *   node scripts/syncSoftwaresToS3.js --dry-run             # preview without uploading
 *   node scripts/syncSoftwaresToS3.js --verify              # verify every matching local file exists in S3
 *   node scripts/syncSoftwaresToS3.js --force               # re-upload even if size matches
 *   node scripts/syncSoftwaresToS3.js --dir=/path           # custom local softwares directory
 */
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const S3SoftwareService = require('../utils/s3SoftwareService');
const { pool } = require('../config/database');

const args = process.argv.slice(2);
const isDryRun = args.includes('--dry-run');
const isVerify = args.includes('--verify');
const isForce = args.includes('--force');
const isActiveOnly = args.includes('--active-only');
const dirArg = args.find(a => a.startsWith('--dir='));
const excludeArg = args.find(a => a.startsWith('--exclude='));
const excludeSet = new Set(
    excludeArg
        ? excludeArg.slice('--exclude='.length).split(',').map(s => s.trim().replace(/^\/+/, '')).filter(Boolean)
        : []
);
const sourceDir = dirArg
    ? path.resolve(dirArg.slice('--dir='.length))
    : path.join(__dirname, '..', 'softwares');

async function resolveActiveAllowList(baseDir) {
    const allowed = new Set(['certs/AFE_Public.cer']);
    const res = await pool.query(
        'SELECT software_name, winget_id, source FROM softwares WHERE isactive = true'
    );

    const scriptFilesToInspect = [];

    for (const row of res.rows) {
        const wingetId = String(row.winget_id || '').trim();
        if (!wingetId) continue;

        if (row.source === 'rms-repository') {
            const clean = S3SoftwareService.sanitizeRelativePath(wingetId);
            if (clean) allowed.add(clean);
        } else if (row.source === 'script') {
            const match = wingetId.match(/\/softwares\/([^?#]+)/i);
            if (match && match[1]) {
                const clean = S3SoftwareService.sanitizeRelativePath(match[1]);
                if (clean) {
                    allowed.add(clean);
                    scriptFilesToInspect.push(clean);
                }
            }
        }
    }

    // Parse any active .ps1/.bat/.cmd/.sh scripts locally to also include installers they download from /softwares/
    for (const scriptRel of scriptFilesToInspect) {
        const fullScriptPath = path.join(baseDir, scriptRel);
        if (!fs.existsSync(fullScriptPath)) continue;
        try {
            const text = fs.readFileSync(fullScriptPath, 'utf8');
            const matches = text.matchAll(/\/softwares\/([^"'\s?#]+)/gi);
            for (const m of matches) {
                const clean = S3SoftwareService.sanitizeRelativePath(m[1]);
                if (clean) allowed.add(clean);
            }
        } catch (err) {
            console.warn(`[SyncS3] Could not inspect script ${scriptRel}: ${err.message}`);
        }
    }

    return allowed;
}

function walkFiles(dir, baseDir = dir) {
    const results = [];
    if (!fs.existsSync(dir)) return results;

    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || entry.name.endsWith('.tmp')) continue;
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            results.push(...walkFiles(fullPath, baseDir));
        } else if (entry.isFile()) {
            const relPath = path.relative(baseDir, fullPath).replace(/\\/g, '/');
            const stat = fs.statSync(fullPath);
            results.push({ fullPath, relPath, size: stat.size });
        }
    }
    return results;
}

function formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

async function main() {
    const cfg = S3SoftwareService.getStorageConfig();
    if (!cfg.bucket) {
        console.error('[SyncS3] ERROR: AWS_S3_BUCKET_NAME is not set in .env');
        process.exit(1);
    }

    if (!fs.existsSync(sourceDir)) {
        console.error(`[SyncS3] ERROR: Source directory not found: ${sourceDir}`);
        process.exit(1);
    }

    console.log(`[SyncS3] Source dir : ${sourceDir}`);
    console.log(`[SyncS3] S3 target  : s3://${cfg.bucket}/${cfg.prefix || ''}`);
    console.log(`[SyncS3] AWS region : ${cfg.region}`);
    console.log(`[SyncS3] Mode       : ${isVerify ? 'VERIFY' : (isDryRun ? 'DRY-RUN' : (isForce ? 'FORCE-UPLOAD' : 'SYNC'))}${isActiveOnly ? ' (ACTIVE-ONLY)' : ''}`);

    let files = walkFiles(sourceDir);
    if (isActiveOnly) {
        const allowList = await resolveActiveAllowList(sourceDir);
        console.log(`[SyncS3] Active allow-list (${allowList.size}): ${Array.from(allowList).join(', ')}`);
        files = files.filter(f => allowList.has(f.relPath));
    }
    if (excludeSet.size > 0) {
        files = files.filter(f => !excludeSet.has(f.relPath));
    }

    if (files.length === 0) {
        console.log('[SyncS3] No matching files found to process.');
        await pool.end().catch(() => {});
        return;
    }

    let uploaded = 0;
    let skipped = 0;
    let mismatched = 0;
    let failed = 0;

    for (const file of files) {
        const s3Key = S3SoftwareService.buildS3Key(file.relPath);
        try {
            const head = await S3SoftwareService.headSoftwareObject(file.relPath);
            const sizeMatches = head.exists && head.contentLength === file.size;

            if (isVerify) {
                if (sizeMatches) {
                    console.log(`[OK]       ${file.relPath} (${formatBytes(file.size)}) -> s3://${cfg.bucket}/${s3Key}`);
                    skipped += 1;
                } else {
                    console.error(
                        `[MISMATCH] ${file.relPath}: local=${file.size}B, s3=${head.exists ? `${head.contentLength}B` : 'MISSING'} (${s3Key})`
                    );
                    mismatched += 1;
                }
                continue;
            }

            if (sizeMatches && !isForce) {
                console.log(`[SKIP]     ${file.relPath} (${formatBytes(file.size)}) already synced`);
                skipped += 1;
                continue;
            }

            if (isDryRun) {
                console.log(`[DRY-RUN]  Would upload ${file.relPath} (${formatBytes(file.size)}) -> s3://${cfg.bucket}/${s3Key}`);
                uploaded += 1;
                continue;
            }

            console.log(`[UPLOAD]   ${file.relPath} (${formatBytes(file.size)}) -> s3://${cfg.bucket}/${s3Key}`);
            let lastPct = -1;
            await S3SoftwareService.uploadFileToS3(file.fullPath, file.relPath, {
                onProgress: (progress) => {
                    if (!progress.total) return;
                    const pct = Math.floor((progress.loaded / progress.total) * 100);
                    if (pct >= lastPct + 20 || pct === 100) {
                        lastPct = pct;
                        console.log(`           ${file.relPath}: ${pct}% (${formatBytes(progress.loaded)} / ${formatBytes(progress.total)})`);
                    }
                },
            });
            console.log(`[DONE]     ${file.relPath}`);
            uploaded += 1;
        } catch (err) {
            console.error(`[ERROR]    ${file.relPath}: ${err.message}`);
            failed += 1;
        }
    }

    console.log('\n[SyncS3] Summary:');
    console.log(`  Total files : ${files.length}`);
    if (isVerify) {
        console.log(`  Verified OK : ${skipped}`);
        console.log(`  Mismatched  : ${mismatched}`);
        console.log(`  Errors      : ${failed}`);
        await pool.end().catch(() => {});
        if (mismatched > 0 || failed > 0) process.exit(1);
    } else {
        console.log(`  Uploaded    : ${uploaded}`);
        console.log(`  Skipped     : ${skipped}`);
        console.log(`  Errors      : ${failed}`);
        await pool.end().catch(() => {});
        if (failed > 0) process.exit(1);
    }
}

main().catch(async (err) => {
    console.error('[SyncS3] Fatal error:', err);
    await pool.end().catch(() => {});
    process.exit(1);
});
