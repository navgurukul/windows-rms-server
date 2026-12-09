const { pool } = require('../config/database');
const DeviceModel = require('./deviceModel');

// In-memory fallback for offer tracking ONLY when software_dispatch_logs table
// has not been migrated yet (PostgreSQL error 42P01).
const inMemoryOffers = new Map(); // key: `${deviceId}|${normalizedSoftwareName}` -> number[] (epoch ms)
let warnedMissingDispatchTable = false;

function isVersionAtLeast(currentVersion, targetVersion) {
    if (!currentVersion) return false;
    const parse = v => String(v).split('.').map(n => parseInt(n, 10) || 0);
    const curr = parse(currentVersion);
    const target = parse(targetVersion);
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

function getGuardConfig() {
    const parseNonNegativeInt = (val, fallback) => {
        if (val === undefined || val === null || String(val).trim() === '') return fallback;
        const n = parseInt(String(val).trim(), 10);
        return Number.isFinite(n) && n >= 0 ? n : fallback;
    };

    return {
        maxFailedAttempts: parseNonNegativeInt(process.env.SOFTWARE_MAX_FAILED_ATTEMPTS, 3),
        retryCooldownMinutes: parseNonNegativeInt(process.env.SOFTWARE_RETRY_COOLDOWN_MINUTES, 60),
        maxOffersPerDevice: parseNonNegativeInt(process.env.SOFTWARE_MAX_OFFERS_PER_DEVICE, 3),
        offerCooldownMinutes: parseNonNegativeInt(process.env.SOFTWARE_OFFER_COOLDOWN_MINUTES, 30),
    };
}

function getRowAgeSeconds(row) {
    if (row && typeof row.age_seconds === 'number' && Number.isFinite(row.age_seconds)) {
        return row.age_seconds;
    }
    if (row && row.age_seconds !== undefined && row.age_seconds !== null && !Number.isNaN(Number(row.age_seconds))) {
        return Number(row.age_seconds);
    }
    if (row && row.created_at) {
        const ts = new Date(row.created_at).getTime();
        if (Number.isFinite(ts)) {
            return (Date.now() - ts) / 1000;
        }
    }
    return Infinity;
}

function isMissingDispatchTableError(err) {
    return err && (err.code === '42P01' || String(err.message || '').includes('software_dispatch_logs'));
}

async function resolveDevice(identifier) {
    let deviceDetails = null;
    let deviceId = null;

    if (typeof identifier === 'object' && identifier !== null) {
        const rawId = identifier.device_id || identifier.deviceId || identifier.id;
        const sn = identifier.serial_number || identifier.serialNumber;
        const mac = identifier.mac_address || identifier.macAddress;

        if (rawId) {
            deviceDetails = await DeviceModel.getById(rawId);
            if (deviceDetails) deviceId = deviceDetails.id;
        }
        if (!deviceDetails && sn) {
            const trimmedSn = String(sn).trim();
            if (trimmedSn) {
                deviceId = await DeviceModel.fetchDeviceIdFromSerialNumber(trimmedSn);
                if (deviceId) {
                    deviceDetails = await DeviceModel.getById(deviceId);
                } else {
                    const dev = await DeviceModel.fetchDeviceByIdentifiers(mac, trimmedSn);
                    if (dev) {
                        deviceId = dev.id;
                        deviceDetails = await DeviceModel.getById(deviceId);
                    }
                }
            }
        }
        if (!deviceDetails && mac) {
            const dev = await DeviceModel.getByMacAddress(mac);
            if (dev) {
                deviceId = dev.id;
                deviceDetails = await DeviceModel.getById(deviceId);
            }
        }
    } else if (identifier !== undefined && identifier !== null) {
        const trimmed = String(identifier).trim();
        if (trimmed) {
            if (/^\d+$/.test(trimmed)) {
                deviceDetails = await DeviceModel.getById(Number(trimmed));
                if (deviceDetails) deviceId = deviceDetails.id;
            }
            if (!deviceDetails) {
                deviceId = await DeviceModel.fetchDeviceIdFromSerialNumber(trimmed);
                if (deviceId) {
                    deviceDetails = await DeviceModel.getById(deviceId);
                } else {
                    const dev = await DeviceModel.fetchDeviceByIdentifiers(null, trimmed);
                    if (dev) {
                        deviceId = dev.id;
                        deviceDetails = await DeviceModel.getById(deviceId);
                    }
                }
            }
        }
    }

    return { deviceId, deviceDetails };
}

async function fetchDeviceOfferLogs(deviceId) {
    try {
        const res = await pool.query(
            `SELECT id, device_id, serial_number, software_name, event_type, client_ip, created_at,
                    EXTRACT(EPOCH FROM (NOW() - created_at))::double precision AS age_seconds
             FROM software_dispatch_logs
             WHERE device_id = $1 AND event_type = 'offer'
             ORDER BY created_at DESC`,
            [deviceId]
        );
        return res.rows;
    } catch (err) {
        if (isMissingDispatchTableError(err)) {
            if (!warnedMissingDispatchTable) {
                warnedMissingDispatchTable = true;
                console.warn('[SoftwareGuard] Table software_dispatch_logs not found yet (run npm run db:migrate). Using in-memory offer guard fallback.');
            }
            const fallbackRows = [];
            const prefix = `${deviceId}|`;
            for (const [key, timestamps] of inMemoryOffers.entries()) {
                if (!key.startsWith(prefix)) continue;
                const softwareName = key.slice(prefix.length);
                for (let i = timestamps.length - 1; i >= 0; i--) {
                    const ts = timestamps[i];
                    fallbackRows.push({
                        device_id: deviceId,
                        software_name: softwareName,
                        event_type: 'offer',
                        created_at: new Date(ts).toISOString(),
                        age_seconds: (Date.now() - ts) / 1000,
                    });
                }
            }
            return fallbackRows;
        }
        throw err;
    }
}

async function recordDeviceOffers(deviceId, serialNumber, softwareNames, clientIp = null) {
    if (!deviceId || !Array.isArray(softwareNames) || softwareNames.length === 0) return;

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
        if (isMissingDispatchTableError(err)) {
            const now = Date.now();
            for (const swName of softwareNames) {
                const key = `${deviceId}|${normalizeSoftwareName(swName)}`;
                const list = inMemoryOffers.get(key) || [];
                list.push(now);
                inMemoryOffers.set(key, list);
            }
            return;
        }
        console.error('[SoftwareGuard] Failed to record software offers:', err.message);
    }
}

const SoftwareModel = {
    getGuardConfig,
    resolveDevice,
    normalizeSoftwareName,

    getNotInstalledSoftwares: async (identifier, options = {}) => {
        const { clientIp = null, recordOffers = true } = options;
        const { deviceId, deviceDetails } = await resolveDevice(identifier);

        if (!deviceId || !deviceDetails) return [];

        const guardConfig = getGuardConfig();
        const isDeviceTesting = Boolean(deviceDetails.is_testing);

        // Fetch all softwares
        const allSoftwaresQuery = await pool.query('SELECT * FROM softwares');
        const allSoftwares = allSoftwaresQuery.rows;

        // Fetch Donor specific softwares
        const donorSoftwaresQuery = await pool.query(
            'SELECT software_id FROM donor_softwares WHERE donor_id = $1',
            [deviceDetails.donor_id]
        );
        const donorSoftwareIds = new Set(donorSoftwaresQuery.rows.map(row => row.software_id));

        // Fetch NGO specific softwares
        const ngoSoftwaresQuery = await pool.query(
            'SELECT software_id FROM ngo_softwares WHERE ngo_id = $1',
            [deviceDetails.ngo_id]
        );
        const ngoSoftwareIds = new Set(ngoSoftwaresQuery.rows.map(row => row.software_id));

        const installedSoftwares = await pool.query(
            `SELECT *, EXTRACT(EPOCH FROM (NOW() - created_at))::double precision AS age_seconds
             FROM softwares_installed
             WHERE device_id = $1
             ORDER BY created_at DESC`,
            [deviceId]
        );

        const offerLogs = await fetchDeviceOfferLogs(deviceId);

        const result = allSoftwares.filter(software => {
            // Check if software is active
            if (software.isactive === false) return false;

            // Never serve upgrade packages to devices that already report v1.4.1 or higher
            if (software.software_name && software.software_name.toLowerCase().includes('upgrade') && isVersionAtLeast(deviceDetails.rms_version, '1.4.1')) {
                return false;
            }

            // Devices older than 1.3.0 do not support source === 'script'
            if (software.source === 'script' && !isVersionAtLeast(deviceDetails.rms_version, '1.3.0')) {
                return false;
            }

            // Testing software check
            if (software.is_testing && !isDeviceTesting) {
                return false;
            }

            // Check if software is applicable
            const isApplicable = software.is_global || donorSoftwareIds.has(software.id) || ngoSoftwareIds.has(software.id);
            if (!isApplicable) return false;

            const normalizedSwName = normalizeSoftwareName(software.software_name);

            // Find all installation attempts for this software (normalized match)
            const attempts = installedSoftwares.rows.filter(
                s => normalizeSoftwareName(s.software_name) === normalizedSwName
            );

            // If any attempt was successful -> exclude
            if (attempts.some(a => a.issuccessful === true)) {
                return false;
            }

            // Guard 1: Failed attempt cap + cooldown
            const failedAttempts = attempts.filter(a => a.issuccessful !== true);
            if (guardConfig.maxFailedAttempts > 0 && failedAttempts.length >= guardConfig.maxFailedAttempts) {
                console.warn(
                    `[SoftwareGuard] Blocking "${software.software_name}" for device ${deviceDetails.serial_number} (id=${deviceId}): ${failedAttempts.length}/${guardConfig.maxFailedAttempts} failed attempts reached.`
                );
                return false;
            }

            if (guardConfig.retryCooldownMinutes > 0 && failedAttempts.length > 0) {
                const newestFailAgeSec = Math.min(...failedAttempts.map(getRowAgeSeconds));
                const cooldownSec = guardConfig.retryCooldownMinutes * 60;
                if (newestFailAgeSec >= 0 && newestFailAgeSec < cooldownSec) {
                    console.log(
                        `[SoftwareGuard] Cooldown active for "${software.software_name}" on device ${deviceDetails.serial_number} (last failure ${Math.round(newestFailAgeSec)}s ago < ${cooldownSec}s).`
                    );
                    return false;
                }
            }

            // Guard 2: Offer/dispatch cap + cooldown (stops download loops even if client crashes before addHistory)
            const offers = offerLogs.filter(
                o => normalizeSoftwareName(o.software_name) === normalizedSwName
            );

            if (guardConfig.maxOffersPerDevice > 0 && offers.length >= guardConfig.maxOffersPerDevice) {
                console.warn(
                    `[SoftwareGuard] Blocking "${software.software_name}" for device ${deviceDetails.serial_number} (id=${deviceId}): ${offers.length}/${guardConfig.maxOffersPerDevice} offers exhausted.`
                );
                return false;
            }

            if (guardConfig.offerCooldownMinutes > 0 && offers.length > 0) {
                const newestOfferAgeSec = Math.min(...offers.map(getRowAgeSeconds));
                const offerCooldownSec = guardConfig.offerCooldownMinutes * 60;
                if (newestOfferAgeSec >= 0 && newestOfferAgeSec < offerCooldownSec) {
                    console.log(
                        `[SoftwareGuard] Offer cooldown active for "${software.software_name}" on device ${deviceDetails.serial_number} (last offer ${Math.round(newestOfferAgeSec)}s ago < ${offerCooldownSec}s).`
                    );
                    return false;
                }
            }

            return true;
        });

        const sortedResult = result.sort((a, b) => {
            // Google.Chrome should appear at index 0
            if (a.winget_id === 'Google.Chrome') return -1;
            if (b.winget_id === 'Google.Chrome') return 1;
            return 0;
        });

        // Record dispatched offers for agent calls (skipped for admin peek/pagination calls)
        if (recordOffers && sortedResult.length > 0) {
            await recordDeviceOffers(
                deviceId,
                deviceDetails.serial_number,
                sortedResult.map(s => s.software_name),
                clientIp
            );
        }

        return sortedResult.map(s => ({
            software_name: s.software_name,
            winget_id: s.winget_id,
            source: s.source,
            isPortable: s.is_portable,
            is_testing: Boolean(s.is_testing),
            isTesting: Boolean(s.is_testing),
            installer_type: s.installer_type || (
                s.source === 'rms-repository' ? (
                    ((s.software_name && (s.software_name.toLowerCase().includes('inno') || s.software_name.toLowerCase().includes('aitutor'))) ||
                     (s.winget_id && (s.winget_id.toLowerCase().includes('inno') || s.winget_id.toLowerCase().includes('aitutor'))))
                        ? 'inno'
                        : (s.winget_id && s.winget_id.toLowerCase().endsWith('.msi') ? 'msi' : 'custom_exe')
                ) : (s.source === 'script' ? 'script' : 'winget')
            ),
            silent_args: s.silent_args || {},
            run_as: s.run_as || 'system',
            elevation: s.elevation || 'highest',
            pre_install_script: s.pre_install_script || null,
            post_install_script: s.post_install_script || null,
            custom_install_script: s.custom_install_script || null,
            process_name_to_wait: s.process_name_to_wait || null,
            timeout_seconds: s.timeout_seconds ? Number(s.timeout_seconds) : 600,
            success_exit_codes: s.success_exit_codes || '0,3010'
        }));
    },

    recordDownloadEvent: async ({ serialNumber = null, filePath, clientIp = null }) => {
        try {
            let deviceId = null;
            if (serialNumber) {
                const resolved = await resolveDevice({ serial_number: serialNumber });
                deviceId = resolved.deviceId;
            }
            await pool.query(
                `INSERT INTO software_dispatch_logs (device_id, serial_number, software_name, event_type, client_ip)
                 VALUES ($1, $2, $3, 'download', $4)`,
                [deviceId, serialNumber || null, String(filePath || '').slice(0, 255), clientIp || null]
            );
        } catch (err) {
            if (!isMissingDispatchTableError(err)) {
                console.warn('[SoftwareGuard] Failed to record download event:', err.message);
            }
        }
    },

    getGuardStatus: async (identifier) => {
        const { deviceId, deviceDetails } = await resolveDevice(identifier);
        if (!deviceId || !deviceDetails) return null;

        const guardConfig = getGuardConfig();
        const installedRes = await pool.query(
            `SELECT software_name, issuccessful, created_at,
                    EXTRACT(EPOCH FROM (NOW() - created_at))::double precision AS age_seconds
             FROM softwares_installed
             WHERE device_id = $1
             ORDER BY created_at DESC`,
            [deviceId]
        );
        const offerLogs = await fetchDeviceOfferLogs(deviceId);

        const bySoftware = new Map();
        const ensureEntry = (name) => {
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
            const entry = ensureEntry(row.software_name);
            if (row.issuccessful === true) {
                entry.installed = true;
            } else {
                entry.failed_attempts += 1;
                if (!entry.last_failed_at) entry.last_failed_at = row.created_at;
            }
        }

        for (const row of offerLogs) {
            const entry = ensureEntry(row.software_name);
            entry.offers_count += 1;
            if (!entry.last_offer_at) entry.last_offer_at = row.created_at;
        }

        for (const entry of bySoftware.values()) {
            if (entry.installed) {
                entry.blocked_reason = 'already_installed';
            } else if (guardConfig.maxFailedAttempts > 0 && entry.failed_attempts >= guardConfig.maxFailedAttempts) {
                entry.blocked_reason = 'max_failed_attempts_reached';
            } else if (guardConfig.maxOffersPerDevice > 0 && entry.offers_count >= guardConfig.maxOffersPerDevice) {
                entry.blocked_reason = 'max_offers_reached';
            }
        }

        return {
            device_id: deviceId,
            serial_number: deviceDetails.serial_number,
            guard_config: guardConfig,
            softwares: Array.from(bySoftware.values()),
        };
    },

    resetGuards: async ({ serial_number, device_id, software_name, clear_failed_history = false } = {}) => {
        let deviceId = null;
        if (serial_number || device_id) {
            const resolved = await resolveDevice({ serial_number, device_id });
            if (!resolved.deviceId) {
                return { found: false, deletedOffers: 0, deletedFailedHistory: 0 };
            }
            deviceId = resolved.deviceId;
        }

        const normalizedSw = software_name ? normalizeSoftwareName(software_name) : null;
        let deletedOffers = 0;
        let deletedFailedHistory = 0;

        // Clear in-memory fallback entries as well
        for (const key of Array.from(inMemoryOffers.keys())) {
            const [devPart, swPart] = key.split('|');
            const devMatch = !deviceId || Number(devPart) === Number(deviceId);
            const swMatch = !normalizedSw || swPart === normalizedSw;
            if (devMatch && swMatch) {
                inMemoryOffers.delete(key);
            }
        }

        // Clear persisted offer logs
        try {
            const offerConditions = [`event_type = 'offer'`];
            const offerParams = [];
            let idx = 1;
            if (deviceId) {
                offerConditions.push(`device_id = $${idx++}`);
                offerParams.push(deviceId);
            }
            if (normalizedSw) {
                offerConditions.push(`LOWER(TRIM(software_name)) = $${idx++}`);
                offerParams.push(normalizedSw);
            }
            const res = await pool.query(
                `DELETE FROM software_dispatch_logs WHERE ${offerConditions.join(' AND ')}`,
                offerParams
            );
            deletedOffers = res.rowCount || 0;
        } catch (err) {
            if (!isMissingDispatchTableError(err)) throw err;
        }

        // Optionally clear failed history rows in softwares_installed
        if (clear_failed_history) {
            const failConditions = [`(issuccessful IS FALSE OR issuccessful IS NULL)`];
            const failParams = [];
            let idx = 1;
            if (deviceId) {
                failConditions.push(`device_id = $${idx++}`);
                failParams.push(deviceId);
            }
            if (normalizedSw) {
                failConditions.push(`LOWER(TRIM(software_name)) = $${idx++}`);
                failParams.push(normalizedSw);
            }
            const failRes = await pool.query(
                `DELETE FROM softwares_installed WHERE ${failConditions.join(' AND ')}`,
                failParams
            );
            deletedFailedHistory = failRes.rowCount || 0;
        }

        return { found: true, deviceId, deletedOffers, deletedFailedHistory };
    },

    getAllSoftwares: async () => {
        const result = await pool.query('SELECT * FROM softwares ORDER BY id DESC');
        return result.rows;
    },

    getById: async (id) => {
        const result = await pool.query('SELECT * FROM softwares WHERE id = $1', [id]);
        return result.rows[0] || null;
    },

    getByName: async (software_name) => {
        const result = await pool.query('SELECT * FROM softwares WHERE LOWER(software_name) = LOWER($1)', [software_name]);
        return result.rows[0] || null;
    },

    create: async (data) => {
        const query = `
            INSERT INTO softwares (
                software_name,
                winget_id,
                source,
                is_global,
                installer_type,
                silent_args,
                run_as,
                elevation,
                pre_install_script,
                post_install_script,
                custom_install_script,
                process_name_to_wait,
                timeout_seconds,
                success_exit_codes,
                is_portable,
                isactive,
                is_testing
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
            data.isTesting !== undefined ? Boolean(data.isTesting) : (data.is_testing !== undefined ? Boolean(data.is_testing) : false)
        ];

        const result = await pool.query(query, values);
        return result.rows[0];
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
            is_testing: 'is_testing'
        };

        const updates = [];
        const values = [];
        let index = 1;

        for (const [field, column] of Object.entries(fieldToColumn)) {
            if (data[field] !== undefined) {
                updates.push(`${column} = $${index++}`);
                const val = (field === 'silentArgs' && typeof data[field] === 'object' && data[field] !== null)
                    ? JSON.stringify(data[field])
                    : data[field];
                values.push(val);
            }
        }

        if (updates.length === 0) return null;

        values.push(id);
        const query = `UPDATE softwares SET ${updates.join(', ')} WHERE id = $${index} RETURNING *`;
        const result = await pool.query(query, values);
        return result.rows[0] || null;
    },

    delete: async (id) => {
        const result = await pool.query('DELETE FROM softwares WHERE id = $1 RETURNING *', [id]);
        return result.rows[0] || null;
    },

    getAssignments: async () => {
        try {
            const donorQuery = await pool.query(
                `SELECT ds.software_id, d.id as entity_id, d."donor_name" as entity_name
                 FROM donor_softwares ds
                 JOIN donors d ON ds.donor_id = d.id`
            );

            const ngoQuery = await pool.query(
                `SELECT ns.software_id, n.id as entity_id, n."NGO_name" as entity_name
                 FROM ngo_softwares ns
                 JOIN "NGOs" n ON ns.ngo_id = n.id`
            );

            const assignments = {};

            donorQuery.rows.forEach(row => {
                if (!assignments[row.software_id]) {
                    assignments[row.software_id] = { donors: [], ngos: [] };
                }
                assignments[row.software_id].donors.push({ id: row.entity_id, name: row.entity_name });
            });

            ngoQuery.rows.forEach(row => {
                if (!assignments[row.software_id]) {
                    assignments[row.software_id] = { donors: [], ngos: [] };
                }
                assignments[row.software_id].ngos.push({ id: row.entity_id, name: row.entity_name });
            });

            return assignments;
        } catch (error) {
            console.error('Error getting software assignments:', error);
            throw error;
        }
    },

    addHistory: async (identifier, software_name, isSuccessful) => {
        const { deviceId } = await resolveDevice(identifier);
        if (!deviceId) {
            console.error('[SoftwareModel.addHistory] Device not found for identifier:', identifier);
            return null;
        }

        const cleanSoftwareName = String(software_name || '').trim();
        const boolSuccess = isSuccessful === true || isSuccessful === 'true';

        const result = await pool.query(
            'INSERT INTO softwares_installed (device_id, software_name, isSuccessful) VALUES ($1, $2, $3) RETURNING *',
            [deviceId, cleanSoftwareName, boolSuccess]
        );

        if (boolSuccess) {
            inMemoryOffers.delete(`${deviceId}|${normalizeSoftwareName(cleanSoftwareName)}`);
        }

        return result.rows[0];
    },

    getInstallationHistory: async (identifier) => {
        const { deviceId } = await resolveDevice(identifier);
        if (!deviceId) {
            console.error('[SoftwareModel.getInstallationHistory] Device not found for identifier:', identifier);
            return [];
        }
        const result = await pool.query(
            'SELECT * FROM softwares_installed WHERE device_id = $1 ORDER BY created_at DESC',
            [deviceId]
        );
        return result.rows;
    },

    _clearInMemoryOffers: () => {
        inMemoryOffers.clear();
    },
};

module.exports = SoftwareModel;
