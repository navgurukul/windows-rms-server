const { pool } = require('../config/database');
const DeviceModel = require('./deviceModel');

const DEFAULT_BLOCKED_REPO_AGENT_VERSIONS = ['1.4.1', '1.4.2'];

function isVersionAtLeast(currentVersion, targetVersion) {
    if (!currentVersion) return false;
    const curr = String(currentVersion).split('.').map(n => parseInt(n, 10) || 0);
    const target = String(targetVersion).split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(curr.length, target.length); i++) {
        const c = curr[i] || 0;
        const t = target[i] || 0;
        if (c > t) return true;
        if (c < t) return false;
    }
    return true;
}

function normalizeSoftwareName(name) {
    return String(name || '').trim().toLowerCase();
}

function parseNonNegativeInt(val, fallback) {
    if (val === undefined || val === null || String(val).trim() === '') return fallback;
    const n = parseInt(String(val).trim(), 10);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function getGuardConfig() {
    const blockedEnv = process.env.SOFTWARE_REPO_EXE_BLOCKED_AGENT_VERSIONS;
    const blockedRepoAgentVersions = blockedEnv === undefined
        ? DEFAULT_BLOCKED_REPO_AGENT_VERSIONS
        : String(blockedEnv).split(',').map(v => v.trim()).filter(Boolean);

    return {
        maxFailedAttempts: parseNonNegativeInt(process.env.SOFTWARE_MAX_FAILED_ATTEMPTS, 3),
        retryCooldownMinutes: parseNonNegativeInt(process.env.SOFTWARE_RETRY_COOLDOWN_MINUTES, 15),
        maxOffersPerDevice: parseNonNegativeInt(process.env.SOFTWARE_MAX_OFFERS_PER_DEVICE, 5),
        offerCooldownMinutes: parseNonNegativeInt(process.env.SOFTWARE_OFFER_COOLDOWN_MINUTES, 10),
        blockedRepoAgentVersions,
    };
}

function getRowAgeSeconds(row) {
    if (row && row.age_seconds !== undefined && row.age_seconds !== null && !Number.isNaN(Number(row.age_seconds))) {
        return Number(row.age_seconds);
    }
    if (row && row.created_at) {
        const ts = new Date(row.created_at).getTime();
        if (Number.isFinite(ts)) return (Date.now() - ts) / 1000;
    }
    return Infinity;
}

// Priority order in /notInstalled:
//   0 = RMS upgrade packages (run & restart agent FIRST on < 1.4.1 devices)
//   1 = Google.Chrome
//   2 = all other apps
function getSoftwarePriority(software) {
    if (String(software.software_name || '').toLowerCase().includes('upgrade')) return 0;
    if (software.winget_id === 'Google.Chrome') return 1;
    return 2;
}

// Agent 1.4.1 / 1.4.2 crash with `silentArgs is not defined` on non-portable rms-repository installers.
// Hold them back until autoUpdater moves those devices to 1.4.3 (winget & script apps still run).
function shouldHoldBackRepoInstaller(software, rmsVersion, blockedVersions) {
    if (software.source !== 'rms-repository' || software.is_portable) return false;
    return blockedVersions.includes(String(rmsVersion || '').trim());
}

// Never pass the DB column default 'winget' for rms-repository or script packages.
function resolveInstallerType(software) {
    const stored = String(software.installer_type || '').trim().toLowerCase();
    if (stored && !(stored === 'winget' && software.source !== 'winget')) return stored;

    if (software.source === 'rms-repository') {
        const text = `${software.software_name || ''} ${software.winget_id || ''}`.toLowerCase();
        if (text.includes('inno') || text.includes('aitutor') || text.includes('ai-tutor') || text.includes('ai tutor')) {
            return 'inno';
        }
        return String(software.winget_id || '').toLowerCase().endsWith('.msi') ? 'msi' : 'custom_exe';
    }
    return software.source === 'script' ? 'script' : 'winget';
}

async function resolveDevice(identifier) {
    const isObj = typeof identifier === 'object' && identifier !== null;
    const rawId = isObj ? (identifier.device_id || identifier.deviceId || identifier.id) : null;
    const sn = isObj
        ? (identifier.serial_number || identifier.serialNumber)
        : (identifier !== undefined && identifier !== null ? String(identifier) : null);
    const mac = isObj ? (identifier.mac_address || identifier.macAddress) : null;

    if (rawId) {
        const dev = await DeviceModel.getById(rawId);
        if (dev) return { deviceId: dev.id, deviceDetails: dev };
    }

    const trimmedSn = sn ? String(sn).trim() : '';
    if (trimmedSn) {
        if (!isObj && /^\d+$/.test(trimmedSn)) {
            const dev = await DeviceModel.getById(Number(trimmedSn));
            if (dev) return { deviceId: dev.id, deviceDetails: dev };
        }
        const exactId = await DeviceModel.fetchDeviceIdFromSerialNumber(trimmedSn);
        if (exactId) {
            const dev = await DeviceModel.getById(exactId);
            if (dev) return { deviceId: dev.id, deviceDetails: dev };
        }
        const fallback = await DeviceModel.fetchDeviceByIdentifiers(mac, trimmedSn);
        if (fallback) {
            const dev = await DeviceModel.getById(fallback.id);
            if (dev) return { deviceId: dev.id, deviceDetails: dev };
        }
    }

    if (mac) {
        const dev = await DeviceModel.getByMacAddress(mac);
        if (dev) return { deviceId: dev.id, deviceDetails: dev };
    }

    return { deviceId: null, deviceDetails: null };
}

async function fetchDeviceOfferLogs(deviceId) {
    try {
        const res = await pool.query(
            `SELECT software_name, created_at,
                    EXTRACT(EPOCH FROM (NOW() - created_at))::double precision AS age_seconds
             FROM software_dispatch_logs
             WHERE device_id = $1 AND event_type = 'offer'
             ORDER BY created_at DESC`,
            [deviceId]
        );
        return res.rows;
    } catch (err) {
        if (err && err.code === '42P01') return [];
        throw err;
    }
}

async function recordDeviceOffers(deviceId, serialNumber, softwareNames, clientIp = null) {
    if (!deviceId || !softwareNames.length) return;
    try {
        const placeholders = [];
        const values = [];
        let idx = 1;
        for (const swName of softwareNames) {
            placeholders.push(`($${idx++}, $${idx++}, $${idx++}, 'offer', $${idx++})`);
            values.push(deviceId, serialNumber || null, swName, clientIp || null);
        }
        await pool.query(
            `INSERT INTO software_dispatch_logs (device_id, serial_number, software_name, event_type, client_ip)
             VALUES ${placeholders.join(', ')}`,
            values
        );
    } catch (err) {
        if (!err || err.code !== '42P01') {
            console.error('[SoftwareGuard] Failed to record offers:', err.message);
        }
    }
}

const SoftwareModel = {
    getGuardConfig,
    resolveDevice,
    normalizeSoftwareName,
    getSoftwarePriority,
    shouldHoldBackRepoInstaller,
    resolveInstallerType,

    getNotInstalledSoftwares: async (identifier, options = {}) => {
        const { clientIp = null, recordOffers = true } = options;
        const { deviceId, deviceDetails } = await resolveDevice(identifier);
        if (!deviceId || !deviceDetails) return [];

        const guard = getGuardConfig();
        const isDeviceTesting = Boolean(deviceDetails.is_testing);

        const [allSwRes, donorSwRes, ngoSwRes, installedRes, offerLogs] = await Promise.all([
            pool.query('SELECT * FROM softwares'),
            pool.query('SELECT software_id FROM donor_softwares WHERE donor_id = $1', [deviceDetails.donor_id]),
            pool.query('SELECT software_id FROM ngo_softwares WHERE ngo_id = $1', [deviceDetails.ngo_id]),
            pool.query(
                `SELECT software_name, issuccessful, created_at,
                        EXTRACT(EPOCH FROM (NOW() - created_at))::double precision AS age_seconds
                 FROM softwares_installed
                 WHERE device_id = $1
                 ORDER BY created_at DESC`,
                [deviceId]
            ),
            fetchDeviceOfferLogs(deviceId),
        ]);

        const donorSoftwareIds = new Set(donorSwRes.rows.map(r => r.software_id));
        const ngoSoftwareIds = new Set(ngoSwRes.rows.map(r => r.software_id));

        const eligible = allSwRes.rows.filter(software => {
            if (software.isactive === false) return false;

            // Never serve upgrade packages to devices already on >= 1.4.1
            if (String(software.software_name || '').toLowerCase().includes('upgrade') && isVersionAtLeast(deviceDetails.rms_version, '1.4.1')) {
                return false;
            }

            // Devices older than 1.3.0 do not support source === 'script'
            if (software.source === 'script' && !isVersionAtLeast(deviceDetails.rms_version, '1.3.0')) {
                return false;
            }

            if (software.is_testing && !isDeviceTesting) return false;

            const isApplicable = software.is_global || donorSoftwareIds.has(software.id) || ngoSoftwareIds.has(software.id);
            if (!isApplicable) return false;

            // Hold back crashing repo .exes from buggy 1.4.1 / 1.4.2 agents
            if (shouldHoldBackRepoInstaller(software, deviceDetails.rms_version, guard.blockedRepoAgentVersions)) {
                return false;
            }

            const normName = normalizeSoftwareName(software.software_name);
            const attempts = installedRes.rows.filter(s => normalizeSoftwareName(s.software_name) === normName);

            // Already installed
            if (attempts.some(a => a.issuccessful === true)) return false;

            const isUpgradePkg = String(software.software_name || '').toLowerCase().includes('upgrade');

            // Failed-attempt cap & cooldown (exempt upgrade packages from permanent cap so older laptops keep retrying)
            const failed = attempts.filter(a => a.issuccessful !== true);
            if (!isUpgradePkg && guard.maxFailedAttempts > 0 && failed.length >= guard.maxFailedAttempts) {
                console.warn(`[SoftwareGuard] Blocking "${software.software_name}" for ${deviceDetails.serial_number}: ${failed.length}/${guard.maxFailedAttempts} failed.`);
                return false;
            }
            if (guard.retryCooldownMinutes > 0 && failed.length > 0) {
                const ageSec = Math.min(...failed.map(getRowAgeSeconds));
                if (ageSec >= 0 && ageSec < guard.retryCooldownMinutes * 60) return false;
            }

            // Offer cap & cooldown (catches crashes before addHistory is called)
            const offers = offerLogs.filter(o => normalizeSoftwareName(o.software_name) === normName);
            if (!isUpgradePkg && guard.maxOffersPerDevice > 0 && offers.length >= guard.maxOffersPerDevice) {
                console.warn(`[SoftwareGuard] Blocking "${software.software_name}" for ${deviceDetails.serial_number}: ${offers.length}/${guard.maxOffersPerDevice} offers exhausted.`);
                return false;
            }
            if (guard.offerCooldownMinutes > 0 && offers.length > 0) {
                const ageSec = Math.min(...offers.map(getRowAgeSeconds));
                if (ageSec >= 0 && ageSec < guard.offerCooldownMinutes * 60) return false;
            }

            return true;
        });

        // Sort: RMS upgrade first (index 0), Google.Chrome next, everything else after
        const sorted = eligible.sort((a, b) => getSoftwarePriority(a) - getSoftwarePriority(b));

        if (recordOffers && sorted.length > 0) {
            await recordDeviceOffers(deviceId, deviceDetails.serial_number, sorted.map(s => s.software_name), clientIp);
        }

        return sorted.map(s => ({
            software_name: s.software_name,
            winget_id: s.winget_id,
            source: s.source,
            isPortable: s.is_portable,
            is_testing: Boolean(s.is_testing),
            isTesting: Boolean(s.is_testing),
            installer_type: resolveInstallerType(s),
            silent_args: s.silent_args || {},
            run_as: s.run_as || 'system',
            elevation: s.elevation || 'highest',
            pre_install_script: s.pre_install_script || null,
            post_install_script: s.post_install_script || null,
            custom_install_script: s.custom_install_script || null,
            process_name_to_wait: s.process_name_to_wait || null,
            timeout_seconds: s.timeout_seconds ? Number(s.timeout_seconds) : 600,
            success_exit_codes: s.success_exit_codes || '0,3010',
        }));
    },

    recordDownloadEvent: async ({ serialNumber = null, filePath, clientIp = null }) => {
        try {
            const deviceId = serialNumber ? (await resolveDevice({ serial_number: serialNumber })).deviceId : null;
            await pool.query(
                `INSERT INTO software_dispatch_logs (device_id, serial_number, software_name, event_type, client_ip)
                 VALUES ($1, $2, $3, 'download', $4)`,
                [deviceId, serialNumber || null, String(filePath || '').slice(0, 255), clientIp || null]
            );
        } catch (err) {
            if (!err || err.code !== '42P01') {
                console.warn('[SoftwareGuard] Failed to record download event:', err.message);
            }
        }
    },

    getGuardStatus: async (identifier) => {
        const { deviceId, deviceDetails } = await resolveDevice(identifier);
        if (!deviceId || !deviceDetails) return null;

        const guard = getGuardConfig();
        const [installedRes, offerLogs] = await Promise.all([
            pool.query('SELECT software_name, issuccessful, created_at FROM softwares_installed WHERE device_id = $1 ORDER BY created_at DESC', [deviceId]),
            fetchDeviceOfferLogs(deviceId),
        ]);

        const bySoftware = new Map();
        const ensure = (name) => {
            const norm = normalizeSoftwareName(name);
            if (!bySoftware.has(norm)) {
                bySoftware.set(norm, {
                    software_name: name,
                    installed: false,
                    failed_attempts: 0,
                    offers_count: 0,
                    last_failed_at: null,
                    last_offer_at: null,
                    blocked_reason: null,
                });
            }
            return bySoftware.get(norm);
        };

        for (const row of installedRes.rows) {
            const entry = ensure(row.software_name);
            if (row.issuccessful === true) entry.installed = true;
            else {
                entry.failed_attempts += 1;
                if (!entry.last_failed_at) entry.last_failed_at = row.created_at;
            }
        }
        for (const row of offerLogs) {
            const entry = ensure(row.software_name);
            entry.offers_count += 1;
            if (!entry.last_offer_at) entry.last_offer_at = row.created_at;
        }
        for (const entry of bySoftware.values()) {
            if (entry.installed) entry.blocked_reason = 'already_installed';
            else if (guard.maxFailedAttempts > 0 && entry.failed_attempts >= guard.maxFailedAttempts) entry.blocked_reason = 'max_failed_attempts_reached';
            else if (guard.maxOffersPerDevice > 0 && entry.offers_count >= guard.maxOffersPerDevice) entry.blocked_reason = 'max_offers_reached';
        }

        return { device_id: deviceId, serial_number: deviceDetails.serial_number, guard_config: guard, softwares: Array.from(bySoftware.values()) };
    },

    resetGuards: async ({ serial_number, device_id, software_name, clear_failed_history = false } = {}) => {
        let deviceId = null;
        if (serial_number || device_id) {
            const resolved = await resolveDevice({ serial_number, device_id });
            if (!resolved.deviceId) return { found: false, deletedOffers: 0, deletedFailedHistory: 0 };
            deviceId = resolved.deviceId;
        }

        const normSw = software_name ? normalizeSoftwareName(software_name) : null;

        const buildFilter = (baseCondition) => {
            const conditions = [baseCondition];
            const params = [];
            if (deviceId) conditions.push(`device_id = $${params.push(deviceId)}`);
            if (normSw) conditions.push(`LOWER(TRIM(software_name)) = $${params.push(normSw)}`);
            return { where: conditions.join(' AND '), params };
        };

        let deletedOffers = 0;
        try {
            const f = buildFilter(`event_type = 'offer'`);
            const res = await pool.query(`DELETE FROM software_dispatch_logs WHERE ${f.where}`, f.params);
            deletedOffers = res.rowCount || 0;
        } catch (err) {
            if (!err || err.code !== '42P01') throw err;
        }

        let deletedFailedHistory = 0;
        if (clear_failed_history) {
            const f = buildFilter(`(issuccessful IS FALSE OR issuccessful IS NULL)`);
            const res = await pool.query(`DELETE FROM softwares_installed WHERE ${f.where}`, f.params);
            deletedFailedHistory = res.rowCount || 0;
        }

        return { found: true, deviceId, deletedOffers, deletedFailedHistory };
    },

    getAllSoftwares: async () => (await pool.query('SELECT * FROM softwares ORDER BY id DESC')).rows,
    getById: async (id) => (await pool.query('SELECT * FROM softwares WHERE id = $1', [id])).rows[0] || null,
    getByName: async (software_name) => (await pool.query('SELECT * FROM softwares WHERE LOWER(software_name) = LOWER($1)', [software_name])).rows[0] || null,

    create: async (data) => {
        const query = `
            INSERT INTO softwares (
                software_name, winget_id, source, is_global, installer_type,
                silent_args, run_as, elevation, pre_install_script, post_install_script,
                custom_install_script, process_name_to_wait, timeout_seconds,
                success_exit_codes, is_portable, isactive, is_testing
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
            RETURNING *
        `;
        const values = [
            data.softwareName,
            data.wingetId,
            data.source || 'winget',
            data.isGlobal !== undefined ? data.isGlobal : true,
            data.installerType || 'winget',
            data.silentArgs ? (typeof data.silentArgs === 'object' ? JSON.stringify(data.silentArgs) : data.silentArgs) : '{}',
            data.runAs || 'system',
            data.elevation || 'highest',
            data.preInstallScript || null,
            data.postInstallScript || null,
            data.customInstallScript || null,
            data.processNameToWait || null,
            data.timeoutSeconds || 600,
            data.successExitCodes || '0,3010',
            data.isPortable !== undefined ? data.isPortable : false,
            data.isActive !== undefined ? data.isActive : true,
            data.isTesting !== undefined ? Boolean(data.isTesting) : Boolean(data.is_testing),
        ];
        return (await pool.query(query, values)).rows[0];
    },

    update: async (id, data) => {
        const fieldToColumn = {
            softwareName: 'software_name',
            wingetId: 'winget_id',
            source: 'source',
            isGlobal: 'is_global',
            installerType: 'installer_type',
            silentArgs: 'silent_args',
            runAs: 'run_as',
            elevation: 'elevation',
            preInstallScript: 'pre_install_script',
            postInstallScript: 'post_install_script',
            customInstallScript: 'custom_install_script',
            processNameToWait: 'process_name_to_wait',
            timeoutSeconds: 'timeout_seconds',
            successExitCodes: 'success_exit_codes',
            isPortable: 'is_portable',
            isActive: 'isactive',
            isTesting: 'is_testing',
            is_testing: 'is_testing',
        };
        const updates = [];
        const values = [];
        for (const [field, column] of Object.entries(fieldToColumn)) {
            if (data[field] !== undefined) {
                const val = (field === 'silentArgs' && typeof data[field] === 'object' && data[field] !== null)
                    ? JSON.stringify(data[field])
                    : data[field];
                updates.push(`${column} = $${values.push(val)}`);
            }
        }
        if (updates.length === 0) return null;
        const query = `UPDATE softwares SET ${updates.join(', ')} WHERE id = $${values.push(id)} RETURNING *`;
        return (await pool.query(query, values)).rows[0] || null;
    },

    delete: async (id) => (await pool.query('DELETE FROM softwares WHERE id = $1 RETURNING *', [id])).rows[0] || null,

    getAssignments: async () => {
        const [donorQuery, ngoQuery] = await Promise.all([
            pool.query('SELECT ds.software_id, d.id as entity_id, d."donor_name" as entity_name FROM donor_softwares ds JOIN donors d ON ds.donor_id = d.id'),
            pool.query('SELECT ns.software_id, n.id as entity_id, n."NGO_name" as entity_name FROM ngo_softwares ns JOIN "NGOs" n ON ns.ngo_id = n.id'),
        ]);
        const assignments = {};
        for (const row of donorQuery.rows) {
            assignments[row.software_id] = assignments[row.software_id] || { donors: [], ngos: [] };
            assignments[row.software_id].donors.push({ id: row.entity_id, name: row.entity_name });
        }
        for (const row of ngoQuery.rows) {
            assignments[row.software_id] = assignments[row.software_id] || { donors: [], ngos: [] };
            assignments[row.software_id].ngos.push({ id: row.entity_id, name: row.entity_name });
        }
        return assignments;
    },

    addHistory: async (identifier, software_name, isSuccessful) => {
        const { deviceId } = await resolveDevice(identifier);
        if (!deviceId) {
            console.error('[SoftwareModel.addHistory] Device not found for identifier:', identifier);
            return null;
        }
        const result = await pool.query(
            'INSERT INTO softwares_installed (device_id, software_name, isSuccessful) VALUES ($1, $2, $3) RETURNING *',
            [deviceId, String(software_name || '').trim(), isSuccessful === true || isSuccessful === 'true']
        );
        return result.rows[0];
    },

    getInstallationHistory: async (identifier) => {
        const { deviceId } = await resolveDevice(identifier);
        if (!deviceId) return [];
        return (await pool.query('SELECT * FROM softwares_installed WHERE device_id = $1 ORDER BY created_at DESC', [deviceId])).rows;
    },
};

module.exports = SoftwareModel;
