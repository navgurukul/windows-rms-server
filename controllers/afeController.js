const { pool } = require('../config/database');
const DeviceModel = require('../models/deviceModel');
const NGOModel = require('../models/ngoModel');
const { Parser } = require('json2csv');
const SamaSchoolService = require('../utils/samaSchoolService');
const {
    extractSessionPrefix,
    normalizeSessionFields,
    findExistingSessionByNaturalKey,
    createDailySequenceAllocator,
    diffSessionPayload,
    isSessionInTimeWindow,
} = require('../utils/afeSessionUtils');

const insertAfeDetailRow = async (client, sessionId, n) => {
    const result = await client.query(
        `INSERT INTO afe_details
        (ngo_id, device_id, session_id, country_code, distribution_channel_host_id, data_collection_method, partner_name, session_date,
         session_start_date, session_end_date, session_start_time, session_stop_time,
         academic_year, month_name, state, city, district, district_code, zipcode_postal_code, school_udise, school_name, school_type,
         grade, student_count, student_dummy_id, class_section, unit_type, tour_type, module_id, module_name, language,
         delivery_model, session_duration_minutes, csat_avg, itp_avg, nps_score, response_rate_percentage,
         video_completion_rate, quiz_accuracy_percentage, avg_watch_time_seconds, videos_completed_count,
         quizzes_completed_count, total_questions_answered, correct_answers_count, session_completed_flag,
         completion_percentage, total_watch_time_seconds, avg_playback_speed, pause_count_total, seek_count_total,
         facilitator_name, teacher_confidence_rating, teacher_feedback_text, implementation_challenges,
         device_type, platform_os, platform_version, app_version, network_type, data_source, submission_date, avatar_name,
         overall_rating, explore_career_rating, see_more_tours_rating)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
                $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, $37, $38, $39,
                $40, $41, $42, $43, $44, $45, $46, $47, $48, $49, $50, $51, $52, $53, $54, $55, $56, $57, $58,
                $59, $60, $61, $62, $63, $64, $65)
        RETURNING id, session_id`,
        [
            n.ngo_id, n.device_id, sessionId, n.country_code, n.distribution_channel_host_id, n.data_collection_method, n.partner_name, n.session_date,
            n.session_start_date, n.session_end_date, n.session_start_time, n.session_stop_time,
            n.academic_year, n.month_name, n.state, n.city, n.district, n.district_code, n.zipcode_postal_code, n.school_udise, n.school_name, n.school_type,
            n.grade, n.student_count, n.student_dummy_id, n.class_section, n.unit_type, n.tour_type, n.module_id, n.module_name, n.language,
            n.delivery_model, n.session_duration_minutes, n.csat_avg, n.itp_avg, n.nps_score, n.response_rate_percentage,
            n.video_completion_rate, n.quiz_accuracy_percentage, n.avg_watch_time_seconds, n.videos_completed_count,
            n.quizzes_completed_count, n.total_questions_answered, n.correct_answers_count, n.session_completed_flag,
            n.completion_percentage, n.total_watch_time_seconds, n.avg_playback_speed, n.pause_count_total, n.seek_count_total,
            n.facilitator_name, n.teacher_confidence_rating, n.teacher_feedback_text, n.implementation_challenges,
            n.device_type, n.platform_os, n.platform_version, n.app_version, n.network_type, n.data_source, n.submission_date, n.avatar_name,
            n.overall_rating, n.explore_career_rating, n.see_more_tours_rating,
        ]
    );
    return result.rows[0];
};

const updateAfeDetailRowById = async (client, rowId, n) => {
    const result = await client.query(
        `UPDATE afe_details SET
            ngo_id = COALESCE($1, ngo_id),
            device_id = COALESCE($2, device_id),
            country_code = COALESCE($3, country_code),
            distribution_channel_host_id = COALESCE($4, distribution_channel_host_id),
            data_collection_method = $5,
            partner_name = $6,
            session_date = $7,
            session_start_date = COALESCE($8, session_start_date),
            session_end_date = COALESCE($9, session_end_date),
            session_start_time = COALESCE($10, session_start_time),
            session_stop_time = COALESCE($11, session_stop_time),
            academic_year = $12,
            month_name = $13,
            state = $14,
            city = $15,
            district = $16,
            district_code = $17,
            zipcode_postal_code = COALESCE($18, zipcode_postal_code),
            school_udise = $19,
            school_name = $20,
            school_type = $21,
            grade = $22,
            student_count = $23,
            student_dummy_id = $24,
            class_section = $25,
            unit_type = $26,
            tour_type = $27,
            module_id = $28,
            module_name = $29,
            language = $30,
            delivery_model = $31,
            session_duration_minutes = $32,
            csat_avg = $33,
            itp_avg = $34,
            nps_score = $35,
            response_rate_percentage = $36,
            video_completion_rate = $37,
            quiz_accuracy_percentage = $38,
            avg_watch_time_seconds = $39,
            videos_completed_count = $40,
            quizzes_completed_count = $41,
            total_questions_answered = $42,
            correct_answers_count = $43,
            session_completed_flag = $44,
            completion_percentage = $45,
            total_watch_time_seconds = $46,
            avg_playback_speed = $47,
            pause_count_total = $48,
            seek_count_total = $49,
            facilitator_name = $50,
            teacher_confidence_rating = $51,
            teacher_feedback_text = $52,
            implementation_challenges = $53,
            device_type = $54,
            platform_os = $55,
            platform_version = $56,
            app_version = $57,
            network_type = $58,
            data_source = $59,
            submission_date = $60,
            avatar_name = $61,
            overall_rating = $62,
            explore_career_rating = $63,
            see_more_tours_rating = $64,
            updated_at = CURRENT_TIMESTAMP
         WHERE id = $65
         RETURNING id, session_id`,
        [
            n.ngo_id, n.device_id, n.country_code, n.distribution_channel_host_id, n.data_collection_method, n.partner_name, n.session_date,
            n.session_start_date, n.session_end_date, n.session_start_time, n.session_stop_time,
            n.academic_year, n.month_name, n.state, n.city, n.district, n.district_code, n.zipcode_postal_code, n.school_udise, n.school_name, n.school_type,
            n.grade, n.student_count, n.student_dummy_id, n.class_section, n.unit_type, n.tour_type, n.module_id, n.module_name, n.language,
            n.delivery_model, n.session_duration_minutes, n.csat_avg, n.itp_avg, n.nps_score, n.response_rate_percentage,
            n.video_completion_rate, n.quiz_accuracy_percentage, n.avg_watch_time_seconds, n.videos_completed_count,
            n.quizzes_completed_count, n.total_questions_answered, n.correct_answers_count, n.session_completed_flag,
            n.completion_percentage, n.total_watch_time_seconds, n.avg_playback_speed, n.pause_count_total, n.seek_count_total,
            n.facilitator_name, n.teacher_confidence_rating, n.teacher_feedback_text, n.implementation_challenges,
            n.device_type, n.platform_os, n.platform_version, n.app_version, n.network_type, n.data_source, n.submission_date, n.avatar_name,
            n.overall_rating, n.explore_career_rating, n.see_more_tours_rating,
            rowId,
        ]
    );
    return result.rows[0];
};

const formatDateToDDMMYYYY = (dateStr) => {
    if (!dateStr) return '';
    const str = String(dateStr).trim();
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(str)) return str;
    const match = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
        return `${match[3]}/${match[2]}/${match[1]}`;
    }
    const d = new Date(str);
    if (!isNaN(d.getTime())) {
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const year = d.getFullYear();
        return `${day}/${month}/${year}`;
    }
    return str;
};

const formatDateToMMDDYYYY = (dateStr) => {
    if (!dateStr) return '';
    const str = String(dateStr).trim();
    if (/^\d{2}-\d{2}-\d{4}$/.test(str)) return str;
    const match = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
        return `${match[2]}-${match[3]}-${match[1]}`;
    }
    const d = new Date(str);
    if (!isNaN(d.getTime())) {
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        const year = d.getFullYear();
        return `${month}-${day}-${year}`;
    }
    return str;
};

// Exact 73 fields in snake_case required for Amazon Dashboard CSV format
const AFE_73_FIELDS = [
    'id',
    'created_at',
    'updated_at',
    'device_id',
    'mobile_created_at',
    'mobile_updated_at',
    'location',
    'time_taken',
    'parent_response_id',
    'district_code',
    'distribution_channel_host_id',
    'product_name',
    'unique_student_id',
    'cc',
    'zipcode_postal_code',
    'completion_date',
    'completion_rate',
    'student_csat',
    'underserved_reach',
    'grade_of_students',
    'educator_id',
    'educator_nps',
    'distribution_channel_host',
    'session_id',
    'session_start_date',
    'session_end_date',
    'session_start_time',
    'session_stop_time',
    'school_year',
    'latitude',
    'longitude',
    'state',
    'city',
    'district',
    'tour_id',
    'data_collection_method',
    'partner_name',
    'academic_year',
    'month_name',
    'school_udise',
    'school_name',
    'school_type',
    'class_section',
    'language',
    'unit_type',
    'student_count',
    'itp_avg',
    'session_duration_minutes',
    'response_rate_percentage',
    'video_completion_rate',
    'quiz_accuracy_percentage',
    'avg_watch_time_seconds',
    'videos_completed_count',
    'quizzes_completed_count',
    'total_questions_answered',
    'correct_answers_count',
    'session_completed_flag',
    'completion_percentage',
    'total_watch_time_seconds',
    'avg_playback_speed',
    'pause_count_total',
    'seek_count_total',
    'facilitator_name',
    'teacher_confidence_rating',
    'teacher_feedback_text',
    'implementation_challenges',
    'device_type',
    'platform_os',
    'platform_version',
    'app_version',
    'network_type',
    'data_source',
    'submission_date'
];

// Option code mappings for CSV export
// Tour ID / Product Name Codes:
// 1: CT-L-AWS-01 (AWS Data Center Tour)
// 2: CT-L-FC-01 (Amazon Fulfillment Center / Robotics Tour)
// 3: CT-L-AM-01 (Alexa Music / Your Voice Is Power Tour)
const mapTourAndProductCode = (moduleName, moduleId, tourType) => {
    const text = `${moduleName || ''} ${moduleId || ''} ${tourType || ''}`.toLowerCase();
    
    // 3: Alexa Music / Your Voice is Power / CT-L-AM-01
    if (
        text.includes('music') ||
        text.includes('alexa') ||
        text.includes('voice') ||
        text.includes('beat') ||
        text.includes('yvip') ||
        text.includes('ct-l-am') ||
        /\b(am|am-01|3)\b/i.test(text)
    ) {
        return 3;
    }
    
    // 2: Amazon Fulfillment Center / Robotics / CT-L-FC-01
    if (
        text.includes('fulfillment') ||
        text.includes('robotics') ||
        text.includes('rfc') ||
        text.includes('ct-l-fc') ||
        /\b(fc|fc-01|2)\b/i.test(text)
    ) {
        return 2;
    }
    
    // 1: AWS Data Center Tour / CT-L-AWS-01
    return 1;
};

const mapTourCodeToName = (code) => {
    if (code === 3) return 'CT-L-AM-01';
    if (code === 2) return 'CT-L-FC-01';
    return 'CT-L-AWS-01';
};

const mapTourCodeToProductName = (code) => {
    if (code === 3) return 'Alexa Music / Your Voice Is Power Tour';
    if (code === 2) return 'Amazon Fulfillment Center Tour';
    return 'AWS Data Center Tour';
};

const mapProductNameToCode = (val, moduleId, tourType) => mapTourAndProductCode(val, moduleId, tourType);
const mapTourIdToCode = (val, moduleId, tourType) => mapTourAndProductCode(val, moduleId, tourType);

const mapSchoolYearToCode = (sessionDate, academicYear) => {
    const text = `${sessionDate || ''} ${academicYear || ''}`;
    if (text.includes('2028')) return 3;
    if (text.includes('2027')) return 2;
    return 1; // 2026
};

const mapMonthToCode = (monthName, sessionDate) => {
    const months = {
        january: 1, jan: 1,
        february: 2, feb: 2,
        march: 3, mar: 3,
        april: 4, apr: 4,
        may: 5,
        june: 6, jun: 6,
        july: 7, jul: 7,
        august: 8, aug: 8,
        september: 9, sep: 9, sept: 9,
        october: 10, oct: 10,
        november: 11, nov: 11,
        december: 12, dec: 12
    };
    if (monthName && months[String(monthName).toLowerCase().trim()]) {
        return months[String(monthName).toLowerCase().trim()];
    }
    if (sessionDate) {
        const d = new Date(sessionDate);
        if (!isNaN(d.getTime())) {
            return d.getMonth() + 1;
        }
    }
    return 1;
};

const mapSchoolTypeToCode = (val) => {
    const text = String(val || '').toLowerCase().trim();
    if (text.includes('aided')) return 2;
    if (text.includes('private')) return 3;
    if (text.includes('kv') || text.includes('jnv') || text.includes('central')) return 4;
    if (text.includes('tribal') || text.includes('emrs')) return 5;
    if (text.includes('kgbv')) return 6;
    if (text.includes('other')) return 7;
    return 1; // Government School
};

const mapLanguageToCode = (val) => {
    const text = String(val || '').toLowerCase().trim();
    const langMap = {
        english: 1,
        hindi: 2,
        tamil: 3,
        telugu: 4,
        kannada: 5,
        marathi: 6,
        gujarati: 7,
        odia: 8,
        oriya: 8
    };
    return langMap[text] || 1;
};

const mapUnitTypeToCode = (val) => {
    const text = String(val || '').toLowerCase().trim();
    if (text.includes('student') && text.includes('teacher')) return 3;
    if (text.includes('teacher')) return 2;
    return 1; // Student
};

const mapDataCollectionMethodToCode = (val) => {
    const text = String(val || '').toLowerCase().trim();
    if (text.includes('classroom') || text.includes('aggregate') || text.includes('method 1')) return 1;
    return 2; // individual_tracking
};

const AFEController = {
    
    /**
     * Validate NGO registration key
     * POST /api/afe/validate-key
     * Body: { ngoKey }
     */
    validateNGOKey: async (req, res) => {
        try {
            const { ngoKey } = req.body;

            if (!ngoKey) {
                return res.status(400).json({ error: 'Missing ngoKey' });
            }

            const result = await pool.query(
                'SELECT id, "NGO_name" FROM "NGOs" WHERE unique_key = $1',
                [ngoKey]
            );

            if (result.rows.length === 0) {
                return res.status(404).json({ valid: false, error: 'Invalid NGO key' });
            }

            return res.status(200).json({
                valid: true,
                ngoId: result.rows[0].id,
                ngoName: result.rows[0].NGO_name
            });
        } catch (error) {
            console.error('[AFE] Error validating NGO key:', error);
            res.status(500).json({ error: 'Failed to validate NGO key' });
        }
    },

    /**
     * Reconcile/sync NGO with Sama API key and ensure presence in NGOs table
     * POST /api/afe/sync-ngo
     * Body: { ngoName, ngoKey }
     */
    syncNGO: async (req, res) => {
        try {
            const { ngoName, ngoKey } = req.body;
            if (!ngoName || !ngoName.trim()) {
                return res.status(400).json({ error: 'Missing ngoName' });
            }
            const ngo = await NGOModel.reconcileWithSama(ngoName.trim(), ngoKey);
            return res.status(200).json({
                success: true,
                ngo
            });
        } catch (error) {
            console.error('[AFE] Error syncing NGO:', error);
            return res.status(500).json({ error: 'Failed to sync NGO' });
        }
    },

    /**
     * Check device registration status in RMS devices and afe_devices
     * POST /api/afe/check-device
     * Body: { macAddress, serialNumber }
     */
    checkDeviceStatus: async (req, res) => {
        try {
            const { macAddress, serialNumber } = req.body;
            if (!macAddress && !serialNumber) {
                return res.status(400).json({ error: 'Missing macAddress or serialNumber' });
            }

            // 1. Check in RMS devices table (Priority: MAC, then Serial)
            const matchedDevice = await DeviceModel.fetchDeviceByIdentifiers(macAddress, serialNumber);

            // 2. Check in afe_devices table
            const normalizedMac = macAddress ? macAddress.replace(/[:-]/g, '').toLowerCase() : null;
            const afeDevRes = await pool.query(
                `SELECT * FROM afe_devices 
                 WHERE (mac_address IS NOT NULL AND LOWER(REPLACE(REPLACE(mac_address, ':', ''), '-', '')) = $1)
                    OR (serial_number IS NOT NULL AND UPPER(TRIM(serial_number)) = UPPER(TRIM($2)))
                 LIMIT 1`,
                [normalizedMac, serialNumber || '']
            );
            const afeDevice = afeDevRes.rows[0] || null;

            return res.status(200).json({
                success: true,
                isRegisteredInRms: !!matchedDevice,
                rmsDevice: matchedDevice ? {
                    id: matchedDevice.id,
                    serialNumber: matchedDevice.serial_number,
                    macAddress: matchedDevice.mac_address,
                    ngoName: matchedDevice.ngo_name
                } : null,
                isRegisteredInAfe: !!afeDevice,
                afeDevice: afeDevice ? {
                    id: afeDevice.id,
                    serialNumber: afeDevice.serial_number,
                    macAddress: afeDevice.mac_address,
                    deviceId: afeDevice.device_id,
                    hasRms: afeDevice.has_rms,
                    partnerName: afeDevice.partner_name,
                    schoolName: afeDevice.school_name
                } : null
            });
        } catch (error) {
            console.error('[AFE] Error checking device status:', error);
            return res.status(500).json({ error: 'Failed to check device status' });
        }
    },

    /**
     * Reconcile device hardware identifiers with RMS and AFE registries
     * POST /api/afe/reconcile-device
     * Body: { macAddress, serialNumber, oldSerialNumber, schoolName, partnerName, ngoKey }
     */
    reconcileDevice: async (req, res) => {
        const client = await pool.connect();
        try {
            const { macAddress, serialNumber, oldSerialNumber, schoolName, partnerName, ngoKey } = req.body;
            if (!serialNumber || !serialNumber.trim()) {
                return res.status(400).json({ error: 'serialNumber is required' });
            }

            const cleanSerial = serialNumber.trim();
            const normalizedMac = macAddress ? macAddress.replace(/[:-]/g, '').toLowerCase() : null;

            await client.query('BEGIN');

            // 1. Locate device in RMS devices table (Priority: MAC, then serial)
            let matchedDevice = await DeviceModel.fetchDeviceByIdentifiers(macAddress, oldSerialNumber || cleanSerial);
            let deviceId = matchedDevice ? matchedDevice.id : null;
            let ngoId = matchedDevice ? matchedDevice.ngo_id : null;

            // Reconcile NGO if partnerName / ngoKey provided
            if (partnerName && !ngoId) {
                try {
                    const reconciledNgo = await NGOModel.reconcileWithSama(partnerName, ngoKey);
                    if (reconciledNgo) ngoId = reconciledNgo.id;
                } catch (e) {
                    console.warn('[AFE] NGO reconcile warning in reconcileDevice:', e.message);
                }
            }

            // If matched in RMS devices table, update the serial number and mac address
            if (matchedDevice) {
                const serialConflict = await client.query(
                    `SELECT id FROM devices WHERE serial_number = $1 AND id != $2 LIMIT 1`,
                    [cleanSerial, matchedDevice.id]
                );

                if (serialConflict.rows.length > 0) {
                    console.warn(`[AFE] Skipping serial_number update for device ${matchedDevice.id}: serial ${cleanSerial} already belongs to device ${serialConflict.rows[0].id}`);
                    if (macAddress && macAddress !== matchedDevice.mac_address) {
                        await client.query(
                            `UPDATE devices SET mac_address = $1 WHERE id = $2`,
                            [macAddress, matchedDevice.id]
                        );
                    }
                } else {
                    await client.query(
                        `UPDATE devices SET
                            serial_number = $1,
                            mac_address = COALESCE($2, mac_address)
                         WHERE id = $3`,
                        [cleanSerial, macAddress || matchedDevice.mac_address, matchedDevice.id]
                    );
                }
            }

            // 2. Upsert into afe_devices
            const existingAfe = await client.query(
                `SELECT id FROM afe_devices
                 WHERE (mac_address IS NOT NULL AND LOWER(REPLACE(REPLACE(mac_address, ':', ''), '-', '')) = $1)
                    OR (serial_number IS NOT NULL AND (UPPER(TRIM(serial_number)) = UPPER(TRIM($2)) OR UPPER(TRIM(serial_number)) = UPPER(TRIM($3))))
                 LIMIT 1`,
                [normalizedMac, cleanSerial, oldSerialNumber || '']
            );

            if (existingAfe.rows.length > 0) {
                await client.query(
                    `UPDATE afe_devices SET
                        serial_number = $1,
                        mac_address = COALESCE($2, mac_address),
                        device_id = COALESCE($3, device_id),
                        ngo_id = COALESCE($4, ngo_id),
                        partner_name = COALESCE($5, partner_name),
                        school_name = COALESCE($6, school_name),
                        has_rms = $7,
                        updated_at = CURRENT_TIMESTAMP
                     WHERE id = $8`,
                    [cleanSerial, macAddress, deviceId, ngoId, partnerName, schoolName, !!matchedDevice, existingAfe.rows[0].id]
                );
            } else {
                await client.query(
                    `INSERT INTO afe_devices
                     (serial_number, mac_address, device_id, ngo_id, partner_name, school_name, has_rms, last_synced_at)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP)`,
                    [cleanSerial, macAddress, deviceId, ngoId, partnerName, schoolName, !!matchedDevice]
                );
            }

            // 3. If deviceId is known, link any existing unlinked afe_details records
            if (deviceId) {
                await client.query(
                    `UPDATE afe_details SET
                        device_id = $1,
                        ngo_id = COALESCE(ngo_id, $2)
                     WHERE device_id IS NULL
                       AND (school_name = $3 OR partner_name = $4)`,
                    [deviceId, ngoId, schoolName || '', partnerName || '']
                );
            }

            await client.query('COMMIT');

            return res.status(200).json({
                success: true,
                isRegisteredInRms: !!matchedDevice,
                deviceId,
                serialNumber: cleanSerial,
                macAddress
            });
        } catch (error) {
            await client.query('ROLLBACK');
            console.error('[AFE] Error reconciling device:', error);
            return res.status(500).json({ error: 'Failed to reconcile device' });
        } finally {
            client.release();
        }
    },

    /**
     * One-time historical backfill endpoint
     * POST /api/afe/backfill-historical
     * Body: { macAddress, serialNumber, sessionIds: [...] }
     */
    backfillHistoricalData: async (req, res) => {
        const client = await pool.connect();
        client.on('error', (err) => {
            console.error('Postgres client error in backfillHistoricalData:', err);
        });

        try {
            const { macAddress, serialNumber, sessionIds, schoolName: rawSchoolName, schoolUdise, state: rawState, city: rawCity, district: rawDistrict, districtCode: rawDistrictCode, schoolType, platformOs } = req.body;

            if (!Array.isArray(sessionIds) || sessionIds.length === 0) {
                return res.status(400).json({ error: 'Missing or empty sessionIds[]' });
            }

            // 1a. Resolve authoritative school data from SAMA registry via UDISE code
            const resolvedFields = await SamaSchoolService.resolveSchoolFields(schoolUdise);
            const schoolName = resolvedFields.schoolName || rawSchoolName;
            const state = resolvedFields.state || rawState;
            const city = resolvedFields.city || rawCity;
            const district = resolvedFields.district || rawDistrict;
            const districtCode = resolvedFields.districtCode || rawDistrictCode;
            if (Object.keys(resolvedFields).length > 0) {
                console.log(`[AFE Backfill] UDISE ${schoolUdise} resolved to "${schoolName}" (${district}, ${state})`);
            }

            // 1b. Resolve device via MAC address first, then serial number
            const matchedDevice = await DeviceModel.fetchDeviceByIdentifiers(macAddress, serialNumber);
            const deviceId = matchedDevice ? matchedDevice.id : null;
            let ngoId = matchedDevice ? matchedDevice.ngo_id : null;
            let partnerName = matchedDevice && matchedDevice.ngo_name ? matchedDevice.ngo_name : 'sama';
            const hasRms = !!matchedDevice;

            await client.query('BEGIN');

            // 1c. Authoritative NGO resolution from SAMA registry (UDISE)
            if (resolvedFields.ngoKey || resolvedFields.partnerName) {
                const authoritativeNgo = await SamaSchoolService.resolveSchoolNgo(resolvedFields, client, NGOModel);
                if (authoritativeNgo) {
                    ngoId = authoritativeNgo.id;
                    partnerName = authoritativeNgo.name;
                    console.log(`[AFE Backfill] Authoritative NGO applied for UDISE ${schoolUdise}: id=${ngoId}, name="${partnerName}"`);
                }
            }

            // Keep device ngo_id in sync if device exists in RMS
            if (deviceId && ngoId) {
                await client.query('UPDATE devices SET ngo_id = $1 WHERE id = $2', [ngoId, deviceId]);
            }

            // 2. Upsert into afe_devices registry
            const normalizedMac = macAddress ? macAddress.replace(/-/g, ':').toLowerCase() : null;
            const existingAfeDev = await client.query(
                `SELECT id FROM afe_devices 
                 WHERE (mac_address IS NOT NULL AND LOWER(REPLACE(mac_address, '-', ':')) = $1)
                    OR (serial_number IS NOT NULL AND serial_number = $2)
                 LIMIT 1`,
                [normalizedMac, serialNumber || '']
            );

            if (existingAfeDev.rows.length > 0) {
                await client.query(
                    `UPDATE afe_devices SET
                        serial_number = COALESCE($1, serial_number),
                        mac_address = COALESCE($2, mac_address),
                        device_id = COALESCE($3, device_id),
                        ngo_id = COALESCE($4, ngo_id),
                        partner_name = COALESCE($5, partner_name),
                        school_name = COALESCE($6, school_name),
                        school_udise = COALESCE($7, school_udise),
                        state = COALESCE($8, state),
                        city = COALESCE($9, city),
                        district = COALESCE($10, district),
                        district_code = COALESCE($11, district_code),
                        school_type = COALESCE($12, school_type),
                        platform_os = COALESCE($13, platform_os),
                        has_rms = $14,
                        historical_sync = true,
                        last_synced_at = CURRENT_TIMESTAMP,
                        updated_at = CURRENT_TIMESTAMP
                    WHERE id = $15`,
                    [serialNumber, macAddress, deviceId, ngoId, partnerName, schoolName, schoolUdise, state, city, district, districtCode, schoolType, platformOs, hasRms, existingAfeDev.rows[0].id]
                );
            } else {
                await client.query(
                    `INSERT INTO afe_devices
                    (serial_number, mac_address, device_id, ngo_id, partner_name, school_name, school_udise, state, city, district, district_code, school_type, platform_os, has_rms, historical_sync, last_synced_at)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, true, CURRENT_TIMESTAMP)`,
                    [serialNumber, macAddress, deviceId, ngoId, partnerName, schoolName, schoolUdise, state, city, district, districtCode, schoolType, platformOs, hasRms]
                );
            }

            // 3. Update existing records in afe_details (never overwrite another device's ownership)
            let updatedCount = 0;
            const updateRes = await client.query(
                `UPDATE afe_details
                 SET device_id = COALESCE($1, device_id),
                     ngo_id = COALESCE($2, ngo_id),
                     school_name = $3,
                     school_udise = $4,
                     state = $5,
                     city = $6,
                     district = $7,
                     district_code = $8,
                     school_type = COALESCE($9, school_type),
                     updated_at = CURRENT_TIMESTAMP
                 WHERE session_id = ANY($10)
                   AND (device_id IS NULL OR device_id = $1)`,
                [deviceId, ngoId, schoolName, schoolUdise, state, city, district, districtCode, schoolType, sessionIds]
            );
            updatedCount = updateRes.rowCount;

            await client.query('COMMIT');
            console.log(`[AFE Backfill] Successfully processed backfill for ${sessionIds.length} sessions, updated ${updatedCount} rows (device_id: ${deviceId})`);

            return res.status(200).json({
                success: true,
                totalSessions: sessionIds.length,
                updatedCount,
                deviceId,
                hasRms,
                ngoName: partnerName
            });
        } catch (error) {
            await client.query('ROLLBACK');
            console.error('[AFE Backfill] Error in backfill:', error);
            res.status(500).json({ error: 'Failed to process historical backfill' });
        } finally {
            client.release();
        }
    },

    /**
     * Sync AFE learning data from client
     * POST /api/afe/sync
     * Body: { ngoKey, serialNumber, macAddress, sessions: [...] }
     */
    syncAfeData: async (req, res) => {
        const client = await pool.connect();

        // Listen for client errors to prevent unhandled exceptions from crashing the server
        client.on('error', (err) => {
            console.error('Postgres client unexpected error in syncAfeData:', err);
        });

        try {
            const { ngoKey, serialNumber, macAddress, sessions } = req.body;

            // Validate request
            if (!Array.isArray(sessions)) {
                return res.status(400).json({
                    error: 'Missing required field: sessions[]'
                });
            }

            // 0. Resolve RMS device using MAC Address (Primary) and Serial Number (Fallback)
            const matchedDevice = await DeviceModel.fetchDeviceByIdentifiers(macAddress, serialNumber);
            let deviceId = matchedDevice ? matchedDevice.id : null;
            let ngoId = matchedDevice ? matchedDevice.ngo_id : null;
            let connectedNgoName = matchedDevice && matchedDevice.ngo_name ? matchedDevice.ngo_name : null;
            const hasRms = !!matchedDevice;

            await client.query('BEGIN');

            // 1. Resolve authoritative school data from SAMA registry via UDISE code
            const firstSession = sessions[0] || {};
            const sessionUdise = firstSession.schoolUdise || null;
            const resolvedFields = await SamaSchoolService.resolveSchoolFields(sessionUdise);
            if (Object.keys(resolvedFields).length > 0) {
                console.log(`[AFE Sync] UDISE ${sessionUdise} resolved to "${resolvedFields.schoolName}" (${resolvedFields.district}, ${resolvedFields.state})`);
                // Patch firstSession with authoritative data for afe_devices upsert
                if (resolvedFields.schoolName) firstSession.schoolName = resolvedFields.schoolName;
                if (resolvedFields.state) firstSession.state = resolvedFields.state;
                if (resolvedFields.city) firstSession.city = resolvedFields.city;
                if (resolvedFields.district) firstSession.district = resolvedFields.district;
                if (resolvedFields.districtCode) firstSession.districtCode = resolvedFields.districtCode;
                if (resolvedFields.zipcodePostalCode) {
                    firstSession.zipcodePostalCode = resolvedFields.zipcodePostalCode;
                    firstSession.zipcode_postal_code = resolvedFields.zipcodePostalCode;
                }
                if (resolvedFields.distributionChannelHostId) firstSession.distributionChannelHostId = resolvedFields.distributionChannelHostId;
            }

            // 1b. Authoritative NGO Resolution:
            // SAMA registry is the source of truth for which NGO a school belongs to.
            // If the UDISE code maps to an NGO, that authoritative NGO MUST OVERRIDE any client-provided or mismatched NGO.
            let authoritativeNgo = null;
            if (resolvedFields.ngoKey || resolvedFields.partnerName) {
                authoritativeNgo = await SamaSchoolService.resolveSchoolNgo(resolvedFields, client, NGOModel);
            }

            if (authoritativeNgo) {
                ngoId = authoritativeNgo.id;
                connectedNgoName = authoritativeNgo.name;
                resolvedFields.ngoId = authoritativeNgo.id;
                console.log(`[AFE Sync] Authoritative NGO applied from SAMA registry for UDISE ${sessionUdise}: id=${ngoId}, name="${connectedNgoName}", key="${authoritativeNgo.uniqueKey}"`);
            } else if (!ngoId) {
                // Fallback: If no authoritative NGO was resolved from UDISE, check client partner name and/or NGO key
                const rawPartner = (sessions.length > 0 && sessions[0].partnerName) ? sessions[0].partnerName : null;
                if (rawPartner) {
                    try {
                        const reconciled = await NGOModel.reconcileWithSama(rawPartner, ngoKey);
                        if (reconciled) {
                            ngoId = reconciled.id;
                            if (!connectedNgoName) connectedNgoName = reconciled.NGO_name;
                        }
                    } catch (recErr) {
                        console.warn('[AFE] NGO reconciliation warning during sync:', recErr.message);
                    }
                } else if (ngoKey) {
                    const ngoResult = await client.query(
                        'SELECT id, "NGO_name" FROM "NGOs" WHERE unique_key = $1',
                        [ngoKey]
                    );
                    if (ngoResult.rows.length > 0) {
                        ngoId = ngoResult.rows[0].id;
                        if (!connectedNgoName) connectedNgoName = ngoResult.rows[0].NGO_name;
                    }
                }
            }

            // Ensure RMS devices table reflects the authoritative NGO
            if (deviceId && ngoId) {
                await client.query(
                    'UPDATE devices SET ngo_id = $1 WHERE id = $2',
                    [ngoId, deviceId]
                );
            }

            // Hardcode partner name to 'Sama Digital Foundation' for RMS sync
            const resolvedPartnerName = 'Sama Digital Foundation';

            // 2. Upsert into afe_devices registry
            const normalizedMac = macAddress ? macAddress.replace(/-/g, ':').toLowerCase() : null;
            const existingAfeDev = await client.query(
                `SELECT id FROM afe_devices 
                 WHERE (mac_address IS NOT NULL AND LOWER(REPLACE(mac_address, '-', ':')) = $1)
                    OR (serial_number IS NOT NULL AND serial_number = $2)
                 LIMIT 1`,
                [normalizedMac, serialNumber || '']
            );

            if (existingAfeDev.rows.length > 0) {
                await client.query(
                    `UPDATE afe_devices SET
                        serial_number = COALESCE($1, serial_number),
                        mac_address = COALESCE($2, mac_address),
                        device_id = COALESCE($3, device_id),
                        ngo_id = COALESCE($4, ngo_id),
                        partner_name = $5,
                        school_name = COALESCE($6, school_name),
                        school_udise = COALESCE($7, school_udise),
                        state = COALESCE($8, state),
                        city = COALESCE($9, city),
                        district = COALESCE($10, district),
                        district_code = COALESCE($11, district_code),
                        zipcode_postal_code = COALESCE($12, zipcode_postal_code),
                        school_type = COALESCE($13, school_type),
                        platform_os = COALESCE($14, platform_os),
                        has_rms = $15,
                        last_synced_at = CURRENT_TIMESTAMP,
                        updated_at = CURRENT_TIMESTAMP
                    WHERE id = $16`,
                    [serialNumber, macAddress, deviceId, ngoId, resolvedPartnerName, firstSession.schoolName, firstSession.schoolUdise, firstSession.state, firstSession.city, firstSession.district, firstSession.districtCode, firstSession.zipcodePostalCode || firstSession.zipcode_postal_code || '110001', firstSession.schoolType, firstSession.platformOs, hasRms, existingAfeDev.rows[0].id]
                );
            } else {
                await client.query(
                    `INSERT INTO afe_devices
                    (serial_number, mac_address, device_id, ngo_id, partner_name, school_name, school_udise, state, city, district, district_code, zipcode_postal_code, school_type, platform_os, has_rms, last_synced_at)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, CURRENT_TIMESTAMP)`,
                    [serialNumber, macAddress, deviceId, ngoId, resolvedPartnerName, firstSession.schoolName, firstSession.schoolUdise, firstSession.state, firstSession.city, firstSession.district, firstSession.districtCode, firstSession.zipcodePostalCode || firstSession.zipcode_postal_code || '110001', firstSession.schoolType, firstSession.platformOs, hasRms]
                );
            }

            // 3. Upsert sessions using natural-key idempotency + universal per-day sequence allocation
            // Pre-resolve school fields for each unique UDISE in the batch
            const udiseCache = new Map();
            if (Object.keys(resolvedFields).length > 0 && sessionUdise) {
                udiseCache.set(sessionUdise, resolvedFields);
            }
            const syncedIds = [];
            const sessionIdMap = {};

            // Lock all session dates in this batch (sorted ascending) for atomic per-day sequence allocation
            const sequenceAllocator = await createDailySequenceAllocator(
                client,
                sessions.map((s) => s.sessionDate)
            );

            for (const session of sessions) {
                const sessionPartnerName = resolvedPartnerName;

                // Resolve school fields for this session's UDISE (may differ per session)
                const thisUdise = session.schoolUdise || null;
                let sessionSchoolFields = {};
                let sessionNgoId = ngoId;

                if (thisUdise) {
                    if (udiseCache.has(thisUdise)) {
                        sessionSchoolFields = udiseCache.get(thisUdise);
                    } else {
                        sessionSchoolFields = await SamaSchoolService.resolveSchoolFields(thisUdise);
                        if (sessionSchoolFields.ngoKey || sessionSchoolFields.partnerName) {
                            const authNgo = await SamaSchoolService.resolveSchoolNgo(sessionSchoolFields, client, NGOModel);
                            if (authNgo) sessionSchoolFields.ngoId = authNgo.id;
                        }
                        udiseCache.set(thisUdise, sessionSchoolFields);
                    }

                    if (sessionSchoolFields.ngoId) {
                        sessionNgoId = sessionSchoolFields.ngoId;
                    }

                    // Overwrite session fields with authoritative data
                    if (sessionSchoolFields.schoolName) session.schoolName = sessionSchoolFields.schoolName;
                    if (sessionSchoolFields.state) session.state = sessionSchoolFields.state;
                    if (sessionSchoolFields.city) session.city = sessionSchoolFields.city;
                    if (sessionSchoolFields.district) session.district = sessionSchoolFields.district;
                    if (sessionSchoolFields.districtCode) session.districtCode = sessionSchoolFields.districtCode;
                    if (sessionSchoolFields.zipcodePostalCode) {
                        session.zipcodePostalCode = sessionSchoolFields.zipcodePostalCode;
                        session.zipcode_postal_code = sessionSchoolFields.zipcodePostalCode;
                    }
                    if (sessionSchoolFields.distributionChannelHostId) session.distributionChannelHostId = sessionSchoolFields.distributionChannelHostId;
                }

                const normalized = normalizeSessionFields(session, {
                    ngoId: sessionNgoId,
                    deviceId,
                    partnerName: sessionPartnerName,
                });

                const existingRow = await findExistingSessionByNaturalKey(client, session);
                let savedRow;

                if (existingRow) {
                    // Idempotent retry / re-sync for the same student & session: update in place keeping existing universal session_id
                    savedRow = await updateAfeDetailRowById(client, existingRow.id, normalized);
                } else {
                    // Brand-new session: strip client-local sequence after _INDIV_ and assign next universal per-day sequence
                    const prefix = extractSessionPrefix(session.sessionId, session);
                    const universalSessionId = await sequenceAllocator.nextSessionId(session.sessionDate, prefix);
                    savedRow = await insertAfeDetailRow(client, universalSessionId, normalized);
                }

                syncedIds.push(savedRow.id);
                if (session.sessionId) {
                    sessionIdMap[session.sessionId] = savedRow.session_id;
                }
            }

            await client.query('COMMIT');

            console.log(`[AFE] Successfully synced ${syncedIds.length} sessions (device_id: ${deviceId}, ngo_id: ${ngoId})`);

            return res.status(200).json({
                success: true,
                message: 'AFE learning data synced successfully',
                syncedCount: syncedIds.length,
                deviceId,
                ngoId,
                partnerName: resolvedPartnerName,
                hasRms,
                sessionIdMap
            });
        } catch (error) {
            await client.query('ROLLBACK');
            console.error('[AFE] Error syncing learning data:', error);
            res.status(500).json({ error: 'Failed to sync AFE learning data' });
        } finally {
            client.release();
        }
    },

    /**
     * Reconcile/recover AFE sessions from localDB for a specific date-time range without overwriting other devices' data.
     * POST /api/afe/reconcile-sessions
     * Body: { ngoKey, serialNumber, macAddress, fromTimestamp?, toTimestamp?, dryRun?, sessions: [...] }
     */
    reconcileSessions: async (req, res) => {
        const client = await pool.connect();

        client.on('error', (err) => {
            console.error('Postgres client unexpected error in reconcileSessions:', err);
        });

        try {
            const { ngoKey, serialNumber, macAddress, fromTimestamp, toTimestamp, dryRun = false, sessions } = req.body;

            if (!Array.isArray(sessions)) {
                return res.status(400).json({ error: 'Missing required field: sessions[]' });
            }

            const isDryRun = dryRun === true || dryRun === 'true';

            // 1. Resolve RMS device
            const matchedDevice = await DeviceModel.fetchDeviceByIdentifiers(macAddress, serialNumber);
            const deviceId = matchedDevice ? matchedDevice.id : null;
            let ngoId = matchedDevice ? matchedDevice.ngo_id : null;

            await client.query('BEGIN');

            // 2. Resolve default school/NGO context from first session if present
            const firstSession = sessions[0] || {};
            const firstUdise = firstSession.schoolUdise || null;
            const resolvedFields = await SamaSchoolService.resolveSchoolFields(firstUdise);
            if (resolvedFields.ngoKey || resolvedFields.partnerName) {
                const authNgo = await SamaSchoolService.resolveSchoolNgo(resolvedFields, client, NGOModel);
                if (authNgo) {
                    ngoId = authNgo.id;
                    resolvedFields.ngoId = authNgo.id;
                }
            } else if (!ngoId && ngoKey) {
                const ngoRes = await client.query('SELECT id FROM "NGOs" WHERE unique_key = $1', [ngoKey]);
                if (ngoRes.rows.length > 0) ngoId = ngoRes.rows[0].id;
            }

            const resolvedPartnerName = 'Sama Digital Foundation';
            const udiseCache = new Map();
            if (Object.keys(resolvedFields).length > 0 && firstUdise) {
                udiseCache.set(firstUdise, resolvedFields);
            }

            // Filter sessions to optional [fromTimestamp, toTimestamp] window
            const eligibleSessions = [];
            let skippedOutOfRange = 0;
            for (const s of sessions) {
                if (isSessionInTimeWindow(s, fromTimestamp, toTimestamp)) {
                    eligibleSessions.push(s);
                } else {
                    skippedOutOfRange++;
                }
            }

            const sequenceAllocator = !isDryRun
                ? await createDailySequenceAllocator(client, eligibleSessions.map((s) => s.sessionDate))
                : null;

            const summary = {
                totalReceived: sessions.length,
                totalChecked: eligibleSessions.length,
                skippedOutOfRange,
                verifiedExact: 0,
                fixedCorrupted: 0,
                insertedMissing: 0,
                failed: 0,
            };
            const details = [];

            for (let idx = 0; idx < eligibleSessions.length; idx++) {
                const session = { ...eligibleSessions[idx] };
                const savepointName = `rec_sp_${idx}`;

                try {
                    await client.query(`SAVEPOINT ${savepointName}`);

                    // Resolve authoritative SAMA school fields per session
                    const thisUdise = session.schoolUdise || null;
                    let sessionSchoolFields = {};
                    let sessionNgoId = ngoId;

                    if (thisUdise) {
                        if (udiseCache.has(thisUdise)) {
                            sessionSchoolFields = udiseCache.get(thisUdise);
                        } else {
                            sessionSchoolFields = await SamaSchoolService.resolveSchoolFields(thisUdise);
                            if (sessionSchoolFields.ngoKey || sessionSchoolFields.partnerName) {
                                const authNgo = await SamaSchoolService.resolveSchoolNgo(sessionSchoolFields, client, NGOModel);
                                if (authNgo) sessionSchoolFields.ngoId = authNgo.id;
                            }
                            udiseCache.set(thisUdise, sessionSchoolFields);
                        }

                        if (sessionSchoolFields.ngoId) sessionNgoId = sessionSchoolFields.ngoId;
                        if (sessionSchoolFields.schoolName) session.schoolName = sessionSchoolFields.schoolName;
                        if (sessionSchoolFields.state) session.state = sessionSchoolFields.state;
                        if (sessionSchoolFields.city) session.city = sessionSchoolFields.city;
                        if (sessionSchoolFields.district) session.district = sessionSchoolFields.district;
                        if (sessionSchoolFields.districtCode) session.districtCode = sessionSchoolFields.districtCode;
                        if (sessionSchoolFields.zipcodePostalCode) {
                            session.zipcodePostalCode = sessionSchoolFields.zipcodePostalCode;
                            session.zipcode_postal_code = sessionSchoolFields.zipcodePostalCode;
                        }
                        if (sessionSchoolFields.distributionChannelHostId) {
                            session.distributionChannelHostId = sessionSchoolFields.distributionChannelHostId;
                        }
                    }

                    const normalized = normalizeSessionFields(session, {
                        ngoId: sessionNgoId,
                        deviceId,
                        partnerName: resolvedPartnerName,
                    });

                    const existingRow = await findExistingSessionByNaturalKey(client, session);

                    if (existingRow) {
                        const { isExactMatch, diffs } = diffSessionPayload(existingRow, normalized);
                        if (isExactMatch) {
                            summary.verifiedExact++;
                        } else {
                            if (!isDryRun) {
                                await updateAfeDetailRowById(client, existingRow.id, normalized);
                            }
                            summary.fixedCorrupted++;
                            details.push({
                                action: isDryRun ? 'would_fix_corrupted' : 'fixed_corrupted',
                                rowId: existingRow.id,
                                sessionId: existingRow.session_id,
                                clientSessionId: session.sessionId || null,
                                diffs,
                            });
                        }
                    } else {
                        const prefix = extractSessionPrefix(session.sessionId, session);
                        if (!isDryRun) {
                            const universalSessionId = await sequenceAllocator.nextSessionId(session.sessionDate, prefix);
                            const inserted = await insertAfeDetailRow(client, universalSessionId, normalized);
                            details.push({
                                action: 'inserted_missing',
                                rowId: inserted.id,
                                sessionId: inserted.session_id,
                                clientSessionId: session.sessionId || null,
                            });
                        } else {
                            details.push({
                                action: 'would_insert_missing',
                                clientSessionId: session.sessionId || null,
                                sessionDate: session.sessionDate,
                                prefix,
                            });
                        }
                        summary.insertedMissing++;
                    }

                    await client.query(`RELEASE SAVEPOINT ${savepointName}`);
                } catch (rowErr) {
                    await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
                    summary.failed++;
                    details.push({
                        action: 'failed',
                        clientSessionId: session.sessionId || null,
                        error: rowErr.message,
                    });
                }
            }

            await client.query('COMMIT');

            console.log(
                `[AFE Reconcile] dryRun=${isDryRun} device_id=${deviceId} checked=${summary.totalChecked} exact=${summary.verifiedExact} fixed=${summary.fixedCorrupted} inserted=${summary.insertedMissing} failed=${summary.failed}`
            );

            return res.status(200).json({
                success: true,
                dryRun: isDryRun,
                deviceId,
                ngoId,
                summary,
                details,
            });
        } catch (error) {
            await client.query('ROLLBACK');
            console.error('[AFE Reconcile] Error reconciling sessions:', error);
            res.status(500).json({ error: 'Failed to reconcile AFE sessions' });
        } finally {
            client.release();
        }
    },

    /**
     * Get aggregated AFE learning metrics (Dashboard Overview)
     * GET /api/afe/overview?ngoId=<id>&startDate=<YYYY-MM-DD>&endDate=<YYYY-MM-DD>
     */
    getOverview: async (req, res) => {
        try {
            const { ngoId, deviceId, startDate, endDate } = req.query;

            let baseWhere = 'WHERE 1=1';
            const params = [];
            let paramIndex = 1;

            if (ngoId) {
                baseWhere += ` AND ad.ngo_id = $${paramIndex++}`;
                params.push(ngoId);
            }

            if (deviceId) {
                baseWhere += ` AND ad.device_id = $${paramIndex++}`;
                params.push(deviceId);
            }

            if (startDate) {
                baseWhere += ` AND ad.session_date >= $${paramIndex++}`;
                params.push(startDate);
            }

            if (endDate) {
                baseWhere += ` AND ad.session_date <= $${paramIndex++}`;
                params.push(endDate);
            }

            const query = `
                SELECT 
                    COUNT(DISTINCT ad.session_id) as total_sessions,
                    COUNT(DISTINCT ad.student_dummy_id) as total_students,
                    COUNT(DISTINCT ad.device_id) as active_laptops,
                    COUNT(DISTINCT ad.school_udise) as total_schools,
                    ROUND(COALESCE(SUM(ad.session_duration_minutes), 0)::numeric / 60, 2) as total_learning_hours,
                    ROUND(COALESCE(AVG(ad.session_duration_minutes), 0)::numeric, 1) as avg_session_duration_mins,
                    ROUND(COALESCE(AVG(ad.video_completion_rate), 0)::numeric, 2) as avg_video_completion_rate,
                    ROUND(COALESCE(AVG(ad.quiz_accuracy_percentage), 0)::numeric, 2) as avg_quiz_accuracy,
                    ROUND(COALESCE(AVG(ad.completion_percentage), 0)::numeric, 2) as avg_session_completion,
                    ROUND(COALESCE(AVG(ad.csat_avg), 0)::numeric, 2) as avg_csat,
                    ROUND(COALESCE(AVG(ad.itp_avg), 0)::numeric, 2) as avg_itp,
                    ROUND(COALESCE(AVG(ad.overall_rating), 0)::numeric, 2) as avg_overall_rating,
                    ROUND(COALESCE(AVG(ad.explore_career_rating), 0)::numeric, 2) as avg_explore_career_rating,
                    ROUND(COALESCE(AVG(ad.see_more_tours_rating), 0)::numeric, 2) as avg_see_more_tours_rating,
                    COALESCE(SUM(ad.videos_completed_count), 0) as total_videos_completed,
                    COALESCE(SUM(ad.quizzes_completed_count), 0) as total_quizzes_completed,
                    COALESCE(SUM(ad.total_questions_answered), 0) as total_questions_answered,
                    COALESCE(SUM(ad.correct_answers_count), 0) as total_correct_answers
                FROM afe_details ad
                ${baseWhere}
            `;

            const result = await pool.query(query, params);
            res.status(200).json(result.rows[0]);

        } catch (error) {
            console.error('[AFE] Error fetching overview metrics:', error);
            res.status(500).json({ error: 'Failed to fetch AFE overview metrics' });
        }
    },

    /**
     * Get per-NGO breakdown of AFE metrics
     * GET /api/afe/ngo-summary
     */
    getNgoSummary: async (req, res) => {
        try {
            const query = `
                SELECT 
                    n.id as ngo_id,
                    n."NGO_name" as ngo_name,
                    n.contact_person,
                    n.email,
                    COUNT(DISTINCT ad.session_id) as total_sessions,
                    COUNT(DISTINCT ad.student_dummy_id) as total_students,
                    COUNT(DISTINCT ad.device_id) as active_devices,
                    ROUND(COALESCE(SUM(ad.session_duration_minutes), 0)::numeric / 60, 2) as total_learning_hours,
                    ROUND(COALESCE(AVG(ad.completion_percentage), 0)::numeric, 2) as avg_completion_rate,
                    ROUND(COALESCE(AVG(ad.quiz_accuracy_percentage), 0)::numeric, 2) as avg_quiz_accuracy,
                    MAX(ad.session_date) as last_activity_date
                FROM "NGOs" n
                LEFT JOIN afe_details ad ON n.id = ad.ngo_id
                GROUP BY n.id, n."NGO_name", n.contact_person, n.email
                ORDER BY total_sessions DESC
            `;

            const result = await pool.query(query);
            res.status(200).json(result.rows);

        } catch (error) {
            console.error('[AFE] Error fetching NGO summary:', error);
            res.status(500).json({ error: 'Failed to fetch NGO summary' });
        }
    },

    /**
     * Get detailed AFE session data with pagination, metadata joins, and filters
     * GET /api/afe/details
     */
    getDetails: async (req, res) => {
        try {
            const {
                ngoId,
                deviceId,
                serialNumber,
                studentDummyId,
                schoolUdise,
                schoolName,
                moduleId,
                moduleName,
                tourId,
                courseId,
                grade,
                sessionCompleted,
                startDate,
                endDate,
                search,
                sortBy = 'session_date',
                sortOrder = 'DESC',
                page = 1,
                limit = 100,
                includeMeta
            } = req.query;

            let baseQuery = `
                FROM afe_details ad
                LEFT JOIN devices d ON ad.device_id = d.id
                LEFT JOIN afe_devices adev ON (ad.device_id IS NOT NULL AND ad.device_id = adev.device_id)
                LEFT JOIN "NGOs" n ON ad.ngo_id = n.id
                LEFT JOIN "NGOs" dn ON d.ngo_id = dn.id
                WHERE 1=1
            `;
            const params = [];
            let paramIndex = 1;

            if (ngoId) {
                const trimmedNgoId = String(ngoId).trim();
                if (/^\d+$/.test(trimmedNgoId)) {
                    baseQuery += ` AND ad.ngo_id = $${paramIndex++}`;
                    params.push(parseInt(trimmedNgoId, 10));
                } else {
                    baseQuery += ` AND (n."NGO_name" ILIKE $${paramIndex} OR dn."NGO_name" ILIKE $${paramIndex})`;
                    params.push(trimmedNgoId);
                    paramIndex++;
                }
            }

            if (deviceId) {
                baseQuery += ` AND ad.device_id = $${paramIndex++}`;
                params.push(deviceId);
            }

            if (serialNumber) {
                baseQuery += ` AND (d.serial_number = $${paramIndex} OR adev.serial_number = $${paramIndex})`;
                params.push(serialNumber);
                paramIndex++;
            }

            if (studentDummyId) {
                baseQuery += ` AND ad.student_dummy_id = $${paramIndex++}`;
                params.push(studentDummyId);
            }

            if (schoolUdise) {
                baseQuery += ` AND ad.school_udise = $${paramIndex++}`;
                params.push(schoolUdise);
            }

            if (schoolName) {
                baseQuery += ` AND ad.school_name ILIKE $${paramIndex++}`;
                params.push(`%${schoolName}%`);
            }

            const effectiveModuleOrCourseId = moduleId || courseId;
            if (effectiveModuleOrCourseId) {
                baseQuery += ` AND (ad.module_id = $${paramIndex} OR ad.module_name ILIKE $${paramIndex + 1})`;
                params.push(effectiveModuleOrCourseId, `%${effectiveModuleOrCourseId}%`);
                paramIndex += 2;
            }

            if (tourId) {
                const tid = String(tourId).trim();
                if (tid === '1' || tid.toLowerCase().includes('aws') || tid.toLowerCase().includes('dct')) {
                    baseQuery += ` AND (ad.module_name ILIKE '%aws%' OR ad.module_id ILIKE '%dct%' OR ad.module_name ILIKE '%data center%')`;
                } else if (tid === '2' || tid.toLowerCase().includes('fc') || tid.toLowerCase().includes('robotics') || tid.toLowerCase().includes('fulfillment')) {
                    baseQuery += ` AND (ad.module_name ILIKE '%fulfillment%' OR ad.module_name ILIKE '%robotics%' OR ad.module_id ILIKE '%fc%')`;
                } else if (tid === '3' || tid.toLowerCase().includes('am') || tid.toLowerCase().includes('alexa') || tid.toLowerCase().includes('music') || tid.toLowerCase().includes('voice')) {
                    baseQuery += ` AND (ad.module_name ILIKE '%music%' OR ad.module_name ILIKE '%alexa%' OR ad.module_id ILIKE '%am%' OR ad.module_name ILIKE '%voice%')`;
                }
            }

            if (moduleName) {
                baseQuery += ` AND ad.module_name ILIKE $${paramIndex++}`;
                params.push(`%${moduleName}%`);
            }

            if (grade) {
                baseQuery += ` AND ad.grade = $${paramIndex++}`;
                params.push(grade);
            }

            if (sessionCompleted !== undefined && sessionCompleted !== '') {
                const isCompleted = sessionCompleted === 'true' || sessionCompleted === true || sessionCompleted === '1';
                baseQuery += ` AND ad.session_completed_flag = $${paramIndex++}`;
                params.push(isCompleted);
            }

            if (startDate) {
                baseQuery += ` AND ad.session_date >= $${paramIndex++}`;
                params.push(startDate);
            }

            if (endDate) {
                baseQuery += ` AND ad.session_date <= $${paramIndex++}`;
                params.push(endDate);
            }

            if (search) {
                baseQuery += ` AND (
                    ad.session_id ILIKE $${paramIndex} OR
                    ad.student_dummy_id ILIKE $${paramIndex} OR
                    ad.school_name ILIKE $${paramIndex} OR
                    ad.module_id ILIKE $${paramIndex} OR
                    ad.module_name ILIKE $${paramIndex} OR
                    ad.city ILIKE $${paramIndex} OR
                    ad.district ILIKE $${paramIndex} OR
                    ad.state ILIKE $${paramIndex} OR
                    ad.district_code ILIKE $${paramIndex} OR
                    ad.school_type ILIKE $${paramIndex} OR
                    ad.avatar_name ILIKE $${paramIndex} OR
                    ad.facilitator_name ILIKE $${paramIndex} OR
                    d.serial_number ILIKE $${paramIndex} OR
                    adev.serial_number ILIKE $${paramIndex}
                )`;
                params.push(`%${search}%`);
                paramIndex++;
            }

            // Get total count
            const countQuery = `SELECT COUNT(*) as total ${baseQuery}`;
            const countResult = await pool.query(countQuery, params);
            const total = parseInt(countResult.rows[0].total, 10);

            // Allowed sort columns to prevent SQL injection
            const allowedSortColumns = {
                session_date: 'ad.session_date',
                created_at: 'ad.created_at',
                completion_percentage: 'ad.completion_percentage',
                session_duration_minutes: 'ad.session_duration_minutes',
                student_dummy_id: 'ad.student_dummy_id',
                school_name: 'ad.school_name',
                module_id: 'ad.module_id',
                module_name: 'ad.module_name',
                grade: 'ad.grade'
            };

            const sortColumn = allowedSortColumns[sortBy] || 'ad.session_date';
            const order = (sortOrder && String(sortOrder).toUpperCase() === 'ASC') ? 'ASC' : 'DESC';

            const parsedPage = Math.max(1, parseInt(page, 10) || 1);
            const parsedLimit = Math.max(1, Math.min(500, parseInt(limit, 10) || 100));
            const offset = (parsedPage - 1) * parsedLimit;

            const selectQuery = `
                SELECT 
                    ad.*,
                    COALESCE(d.serial_number, adev.serial_number, '') as serial_number,
                    COALESCE(d.mac_address, adev.mac_address, '') as mac_address,
                    COALESCE(NULLIF(n."NGO_name", 'Default NGO'), NULLIF(dn."NGO_name", 'Default NGO'), NULLIF(NULLIF(ad.partner_name, 'Default NGO'), 'sama'), 'Sama Digital Foundation') as ngo_name,
                    COALESCE(NULLIF(n."NGO_name", 'Default NGO'), NULLIF(dn."NGO_name", 'Default NGO'), NULLIF(NULLIF(ad.partner_name, 'Default NGO'), 'sama'), 'Sama Digital Foundation') as partner_name,
                    COALESCE(ad.school_name, dn."NGO_name") as school_name
                ${baseQuery}
                ORDER BY ${sortColumn} ${order}, ad.id DESC
                LIMIT $${paramIndex++} OFFSET $${paramIndex++}
            `;
            params.push(parsedLimit, offset);

            const result = await pool.query(selectQuery, params);

            const formattedRows = result.rows.map(row => {
                const completionDateFormatted = formatDateToDDMMYYYY(row.submission_date || row.session_date);
                const tourCode = mapTourAndProductCode(row.module_name, row.module_id, row.tour_type);
                const tourCodeName = mapTourCodeToName(tourCode);
                const tourProductName = mapTourCodeToProductName(tourCode);
                const effectiveCourseId = row.module_id || tourCodeName;
                const effectiveTourName = (row.module_name && row.module_name !== 'Virtual') ? row.module_name : tourProductName;

                return {
                    ...row,
                    tour_id: tourCode,
                    tour_code: tourCodeName,
                    tour_name: effectiveTourName,
                    product_name: tourCode,
                    course_id: effectiveCourseId,
                    module_id: effectiveCourseId,
                    module_name: effectiveTourName,
                    ngo_name: (row.ngo_name && !row.ngo_name.includes('Sama Digital Foundation')) ? row.ngo_name : 'Sama Digital Foundation',
                    partner_name: 'Sama Digital Foundation',
                    device_id: row.device_id,
                    serial_number: row.serial_number || '',
                    mac_address: row.mac_address || '',
                    school_name: row.school_name || '',
                    session_id: row.session_id || '',
                    afe_session_id: row.session_id || '',
                    avatar_name: row.avatar_name || '',
                    profile_name: row.avatar_name || '',
                    videos_completed_count: row.videos_completed_count || 0,
                    quizzes_completed_count: row.quizzes_completed_count || 0,
                    number_of_videos_watched: row.videos_completed_count || 0,
                    number_of_tests_attempted: row.quizzes_completed_count || 0,
                    completion_date: completionDateFormatted,
                    submission_date: completionDateFormatted
                };
            });

            res.setHeader('X-Total-Count', total);

            if (includeMeta === 'true' || includeMeta === true) {
                return res.status(200).json({
                    success: true,
                    pagination: {
                        total,
                        page: parsedPage,
                        limit: parsedLimit,
                        totalPages: Math.ceil(total / parsedLimit) || 1
                    },
                    data: formattedRows
                });
            }

            res.status(200).json(formattedRows);
        } catch (error) {
            console.error('[AFE] Error fetching details:', error);
            res.status(500).json({ error: 'Failed to fetch AFE details' });
        }
    },

    /**
     * Export AFE details as CSV (73-Column Amazon Dashboard Standard Format)
     * GET /api/afe/export-csv?ngoId=<id>&deviceId=<id>&startDate=<YYYY-MM-DD>&endDate=<YYYY-MM-DD>
     */
    exportCsv: async (req, res) => {
        try {
            const { ngoId, deviceId, serialNumber, moduleId, moduleName, startDate, endDate, search } = req.query;

            let baseQuery = `
                FROM afe_details ad
                LEFT JOIN devices d ON ad.device_id = d.id
                LEFT JOIN afe_devices adev ON (ad.device_id IS NOT NULL AND ad.device_id = adev.device_id)
                LEFT JOIN "NGOs" n ON ad.ngo_id = n.id
                LEFT JOIN "NGOs" dn ON d.ngo_id = dn.id
                WHERE 1=1
            `;
            const params = [];
            let paramIndex = 1;

            if (ngoId) {
                const trimmedNgoId = String(ngoId).trim();
                if (/^\d+$/.test(trimmedNgoId)) {
                    baseQuery += ` AND ad.ngo_id = $${paramIndex++}`;
                    params.push(parseInt(trimmedNgoId, 10));
                } else {
                    baseQuery += ` AND (n."NGO_name" ILIKE $${paramIndex} OR dn."NGO_name" ILIKE $${paramIndex})`;
                    params.push(trimmedNgoId);
                    paramIndex++;
                }
            }

            if (deviceId) {
                baseQuery += ` AND ad.device_id = $${paramIndex++}`;
                params.push(deviceId);
            }

            if (serialNumber) {
                baseQuery += ` AND (d.serial_number = $${paramIndex} OR adev.serial_number = $${paramIndex})`;
                params.push(serialNumber);
                paramIndex++;
            }

            if (moduleId) {
                baseQuery += ` AND ad.module_id = $${paramIndex++}`;
                params.push(moduleId);
            }

            if (moduleName) {
                baseQuery += ` AND ad.module_name ILIKE $${paramIndex++}`;
                params.push(`%${moduleName}%`);
            }

            if (startDate) {
                baseQuery += ` AND ad.session_date >= $${paramIndex++}`;
                params.push(startDate);
            }

            if (endDate) {
                baseQuery += ` AND ad.session_date <= $${paramIndex++}`;
                params.push(endDate);
            }

            if (search) {
                baseQuery += ` AND (
                    ad.session_id ILIKE $${paramIndex} OR
                    ad.student_dummy_id ILIKE $${paramIndex} OR
                    ad.school_name ILIKE $${paramIndex} OR
                    ad.module_id ILIKE $${paramIndex} OR
                    ad.module_name ILIKE $${paramIndex} OR
                    ad.city ILIKE $${paramIndex} OR
                    ad.district ILIKE $${paramIndex} OR
                    ad.state ILIKE $${paramIndex} OR
                    ad.district_code ILIKE $${paramIndex} OR
                    ad.school_type ILIKE $${paramIndex} OR
                    ad.avatar_name ILIKE $${paramIndex} OR
                    ad.facilitator_name ILIKE $${paramIndex} OR
                    d.serial_number ILIKE $${paramIndex} OR
                    adev.serial_number ILIKE $${paramIndex}
                )`;
                params.push(`%${search}%`);
                paramIndex++;
            }

            const query = `
                SELECT 
                    ad.*,
                    COALESCE(d.serial_number, adev.serial_number, '') as serial_number,
                    COALESCE(d.mac_address, adev.mac_address, '') as mac_address,
                    COALESCE(NULLIF(n."NGO_name", 'Default NGO'), NULLIF(dn."NGO_name", 'Default NGO'), NULLIF(NULLIF(ad.partner_name, 'Default NGO'), 'sama'), 'Sama Digital Foundation') as ngo_name,
                    COALESCE(NULLIF(n."NGO_name", 'Default NGO'), NULLIF(dn."NGO_name", 'Default NGO'), NULLIF(NULLIF(ad.partner_name, 'Default NGO'), 'sama'), 'Sama Digital Foundation') as partner_name,
                    COALESCE(ad.school_name, dn."NGO_name") as school_name
                ${baseQuery}
                ORDER BY ad.session_date DESC, ad.student_dummy_id
            `;

            const result = await pool.query(query, params);

            if (result.rows.length === 0) {
                return res.status(404).json({ error: 'No data found to export' });
            }

            const mapped73Rows = result.rows.map(row => {
                const completionDate = formatDateToMMDDYYYY(row.session_date || row.submission_date);
                const sessionStartDate = formatDateToMMDDYYYY(row.session_start_date || row.session_date);
                const sessionEndDate = formatDateToMMDDYYYY(row.session_end_date || row.session_date);
                const submissionDate = formatDateToMMDDYYYY(row.submission_date || row.session_date);
                const tourCode = mapTourAndProductCode(row.module_name, row.module_id, row.tour_type);

                return {
                    id: '',
                    created_at: '',
                    updated_at: '',
                    device_id: 'sama',
                    mobile_created_at: '',
                    mobile_updated_at: '',
                    location: '',
                    time_taken: '',
                    parent_response_id: '',
                    district_code: row.district_code || '',
                    distribution_channel_host_id: 'Sama Platform',
                    product_name: tourCode,
                    unique_student_id: row.student_dummy_id || '',
                    cc: row.country_code || 'IN',
                    zipcode_postal_code: row.zipcode_postal_code || '110001',
                    completion_date: completionDate,
                    completion_rate: row.video_completion_rate !== null && row.video_completion_rate !== undefined ? Number(row.video_completion_rate) : 0,
                    student_csat: row.csat_avg !== null && row.csat_avg !== undefined && row.csat_avg !== '' ? Number(row.csat_avg) : '',
                    underserved_reach: 1,
                    grade_of_students: row.grade ? String(row.grade) : '8',
                    educator_id: '',
                    educator_nps: '',
                    distribution_channel_host: 2,
                    session_id: row.session_id || '',
                    session_start_date: sessionStartDate,
                    session_end_date: sessionEndDate,
                    session_start_time: row.session_start_time || '',
                    session_stop_time: row.session_stop_time || '',
                    school_year: mapSchoolYearToCode(row.session_date, row.academic_year),
                    latitude: '',
                    longitude: '',
                    state: row.state || '',
                    city: row.city || '',
                    district: row.district || '',
                    tour_id: tourCode,
                    data_collection_method: mapDataCollectionMethodToCode(row.data_collection_method),
                    partner_name: 1,
                    academic_year: '3ab7f1d4-e2c8-47d9-a1b6-8f0c5d2e9a73',
                    month_name: mapMonthToCode(row.month_name, row.session_date),
                    school_udise: row.school_udise || '',
                    school_name: row.school_name || '',
                    school_type: mapSchoolTypeToCode(row.school_type),
                    class_section: '',
                    language: mapLanguageToCode(row.language),
                    unit_type: mapUnitTypeToCode(row.unit_type),
                    student_count: parseInt(row.student_count, 10) || 1,
                    itp_avg: row.itp_avg ? Math.round(Number(row.itp_avg)) : 4,
                    session_duration_minutes: parseInt(row.session_duration_minutes, 10) || 0,
                    response_rate_percentage: row.response_rate_percentage !== null && row.response_rate_percentage !== undefined ? Number(row.response_rate_percentage) : 100,
                    video_completion_rate: row.video_completion_rate !== null && row.video_completion_rate !== undefined ? Number(row.video_completion_rate) : 0,
                    quiz_accuracy_percentage: row.quiz_accuracy_percentage !== null && row.quiz_accuracy_percentage !== undefined ? Number(row.quiz_accuracy_percentage) : 0,
                    avg_watch_time_seconds: parseInt(row.avg_watch_time_seconds, 10) || 0,
                    videos_completed_count: parseInt(row.videos_completed_count, 10) || 0,
                    quizzes_completed_count: parseInt(row.quizzes_completed_count, 10) || 0,
                    total_questions_answered: parseInt(row.total_questions_answered, 10) || 0,
                    correct_answers_count: parseInt(row.correct_answers_count, 10) || 0,
                    session_completed_flag: row.session_completed_flag ? 'TRUE' : 'FALSE',
                    completion_percentage: parseInt(row.completion_percentage, 10) || 0,
                    total_watch_time_seconds: parseInt(row.total_watch_time_seconds, 10) || 0,
                    avg_playback_speed: row.avg_playback_speed !== null && row.avg_playback_speed !== undefined ? Number(row.avg_playback_speed) : 1.0,
                    pause_count_total: parseInt(row.pause_count_total, 10) || 0,
                    seek_count_total: parseInt(row.seek_count_total, 10) || 0,
                    facilitator_name: '',
                    teacher_confidence_rating: '',
                    teacher_feedback_text: '',
                    implementation_challenges: '',
                    device_type: row.device_type || 'Laptop',
                    platform_os: row.platform_os || '',
                    platform_version: row.platform_version || '',
                    app_version: row.app_version || '',
                    network_type: row.network_type || '',
                    data_source: 'AFE CSV Export',
                    submission_date: submissionDate
                };
            });

            const json2csvParser = new Parser({ fields: AFE_73_FIELDS });
            const csvData = json2csvParser.parse(mapped73Rows);

            res.setHeader('Content-Type', 'text/csv');
            res.setHeader('Content-Disposition', 'attachment; filename=afe_export.csv');
            res.status(200).send(csvData);

        } catch (error) {
            console.error('[AFE] Error exporting CSV:', error);
            res.status(500).json({ error: 'Failed to export CSV' });
        }
    },

    /**
     * Export AFE details as CSV (Legacy 85-Column Format)
     * GET /api/afe/export-csv-legacy?ngoId=<id>&deviceId=<id>&startDate=<YYYY-MM-DD>&endDate=<YYYY-MM-DD>
     */
    exportCsvLegacy: async (req, res) => {
        try {
            const { ngoId, deviceId, serialNumber, moduleId, moduleName, startDate, endDate, search } = req.query;

            let baseQuery = `
                FROM afe_details ad
                LEFT JOIN devices d ON ad.device_id = d.id
                LEFT JOIN afe_devices adev ON (ad.device_id IS NOT NULL AND ad.device_id = adev.device_id)
                LEFT JOIN "NGOs" n ON ad.ngo_id = n.id
                LEFT JOIN "NGOs" dn ON d.ngo_id = dn.id
                WHERE 1=1
            `;
            const params = [];
            let paramIndex = 1;

            if (ngoId) {
                const trimmedNgoId = String(ngoId).trim();
                if (/^\d+$/.test(trimmedNgoId)) {
                    baseQuery += ` AND ad.ngo_id = $${paramIndex++}`;
                    params.push(parseInt(trimmedNgoId, 10));
                } else {
                    baseQuery += ` AND (n."NGO_name" ILIKE $${paramIndex} OR dn."NGO_name" ILIKE $${paramIndex})`;
                    params.push(trimmedNgoId);
                    paramIndex++;
                }
            }

            if (deviceId) {
                baseQuery += ` AND ad.device_id = $${paramIndex++}`;
                params.push(deviceId);
            }

            if (serialNumber) {
                baseQuery += ` AND (d.serial_number = $${paramIndex} OR adev.serial_number = $${paramIndex})`;
                params.push(serialNumber);
                paramIndex++;
            }

            if (moduleId) {
                baseQuery += ` AND ad.module_id = $${paramIndex++}`;
                params.push(moduleId);
            }

            if (moduleName) {
                baseQuery += ` AND ad.module_name ILIKE $${paramIndex++}`;
                params.push(`%${moduleName}%`);
            }

            if (startDate) {
                baseQuery += ` AND ad.session_date >= $${paramIndex++}`;
                params.push(startDate);
            }

            if (endDate) {
                baseQuery += ` AND ad.session_date <= $${paramIndex++}`;
                params.push(endDate);
            }

            if (search) {
                baseQuery += ` AND (
                    ad.session_id ILIKE $${paramIndex} OR
                    ad.student_dummy_id ILIKE $${paramIndex} OR
                    ad.school_name ILIKE $${paramIndex} OR
                    ad.module_id ILIKE $${paramIndex} OR
                    ad.module_name ILIKE $${paramIndex} OR
                    ad.city ILIKE $${paramIndex} OR
                    ad.district ILIKE $${paramIndex} OR
                    ad.state ILIKE $${paramIndex} OR
                    ad.district_code ILIKE $${paramIndex} OR
                    ad.school_type ILIKE $${paramIndex} OR
                    ad.avatar_name ILIKE $${paramIndex} OR
                    ad.facilitator_name ILIKE $${paramIndex} OR
                    d.serial_number ILIKE $${paramIndex} OR
                    adev.serial_number ILIKE $${paramIndex}
                )`;
                params.push(`%${search}%`);
                paramIndex++;
            }

            const query = `
                SELECT 
                    ad.*,
                    COALESCE(d.serial_number, adev.serial_number, '') as serial_number,
                    COALESCE(d.mac_address, adev.mac_address, '') as mac_address,
                    COALESCE(NULLIF(n."NGO_name", 'Default NGO'), NULLIF(dn."NGO_name", 'Default NGO'), NULLIF(NULLIF(ad.partner_name, 'Default NGO'), 'sama'), 'Sama Digital Foundation') as ngo_name,
                    COALESCE(NULLIF(n."NGO_name", 'Default NGO'), NULLIF(dn."NGO_name", 'Default NGO'), NULLIF(NULLIF(ad.partner_name, 'Default NGO'), 'sama'), 'Sama Digital Foundation') as partner_name,
                    COALESCE(ad.school_name, dn."NGO_name") as school_name
                ${baseQuery}
                ORDER BY ad.session_date DESC, ad.student_dummy_id
            `;

            const result = await pool.query(query, params);

            if (result.rows.length === 0) {
                return res.status(404).json({ error: 'No data found to export' });
            }

            const mappedCsvRows = result.rows.map(row => {
                const completionDate = formatDateToDDMMYYYY(row.submission_date || row.session_date);
                const tourCode = mapTourAndProductCode(row.module_name, row.module_id, row.tour_type);
                const tourName = mapTourCodeToName(tourCode);
                const productName = mapTourCodeToProductName(tourCode);
                const monthCode = mapMonthToCode(row.month_name, row.session_date);
                const monthNames = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
                const monthName = row.month_name || monthNames[monthCode] || '';

                return {
                    ...row,
                    tour_name: tourName,
                    tour_id: tourCode,
                    tour_id_code: tourCode,
                    product_name: productName,
                    product_name_code: tourCode,
                    module_name: row.module_name || productName,
                    country_code: row.country_code || 'IN',
                    distribution_channel_host_id: 'Sama Platform',
                    distribution_channel_host: 2,
                    underserved_reach: 1,
                    school_year_code: mapSchoolYearToCode(row.session_date, row.academic_year),
                    month_name: monthName,
                    month_code: monthCode,
                    school_type: row.school_type || 'Government School',
                    school_type_code: mapSchoolTypeToCode(row.school_type),
                    language: row.language || 'English',
                    language_code: mapLanguageToCode(row.language),
                    unit_type: row.unit_type || 'Modular AFE',
                    unit_type_code: mapUnitTypeToCode(row.unit_type),
                    data_collection_method: row.data_collection_method || 'Method 2 - Individual Tracking',
                    data_collection_method_code: mapDataCollectionMethodToCode(row.data_collection_method),
                    partner_name: 'Sama Digital Foundation',
                    partner_name_code: 1,
                    data_source: 'AFE CSV Export',
                    session_start_date: row.session_start_date || row.session_date,
                    session_end_date: row.session_end_date || row.session_date,
                    session_start_time: row.session_start_time || '',
                    session_stop_time: row.session_stop_time || '',
                    completion_date: completionDate,
                    profile_name: row.avatar_name || '',
                    afe_session_id: row.session_id || '',
                    number_of_videos_watched: row.videos_completed_count || 0,
                    number_of_tests_attempted: row.quizzes_completed_count || 0,
                    ben: parseInt(row.student_count, 10) || 1,
                    fy: row.academic_year || '2025-26'
                };
            });

            const json2csvParser = new Parser();
            const csvData = json2csvParser.parse(mappedCsvRows);

            res.setHeader('Content-Type', 'text/csv');
            res.setHeader('Content-Disposition', 'attachment; filename=afe_export_legacy.csv');
            res.status(200).send(csvData);

        } catch (error) {
            console.error('[AFE] Error exporting legacy CSV:', error);
            res.status(500).json({ error: 'Failed to export legacy CSV' });
        }
    },

    /**
     * Lookup a single school by UDISE code from the SAMA registry
     * GET /api/afe/schools/udise/:udiseCode
     */
    lookupSchoolByUdise: async (req, res) => {
        try {
            const { udiseCode } = req.params;
            if (!udiseCode || !udiseCode.trim()) {
                return res.status(400).json({ error: 'udiseCode parameter is required' });
            }

            const school = await SamaSchoolService.resolveSchool(udiseCode.trim());
            if (!school) {
                return res.status(404).json({
                    success: false,
                    message: `School with UDISE code ${udiseCode} not found in SAMA registry`
                });
            }

            return res.status(200).json({ success: true, data: school });
        } catch (error) {
            console.error('[AFE] Error looking up school by UDISE:', error);
            return res.status(500).json({ error: 'Failed to lookup school' });
        }
    },

    /**
     * Get the full UDISE map of all registered schools
     * GET /api/afe/schools/udise-map
     */
    getSchoolUdiseMap: async (req, res) => {
        try {
            const fullMap = await SamaSchoolService.getFullMap();
            return res.status(200).json({ success: true, data: fullMap });
        } catch (error) {
            console.error('[AFE] Error fetching UDISE map:', error);
            return res.status(500).json({ error: 'Failed to fetch school UDISE map' });
        }
    },

    /**
     * Reconcile all existing afe_devices and afe_details records with SAMA school registry.
     * Fetches the full UDISE map and updates any records whose school fields don't match.
     * POST /api/afe/reconcile-schools
     */
    reconcileAllSchools: async (req, res) => {
        const client = await pool.connect();
        try {
            const fullMap = await SamaSchoolService.getFullMap();
            const udiseCodes = Object.keys(fullMap);

            if (udiseCodes.length === 0) {
                return res.status(200).json({
                    success: true,
                    message: 'No schools found in SAMA registry',
                    devicesUpdated: 0,
                    detailsUpdated: 0
                });
            }

            await client.query('BEGIN');

            let devicesUpdated = 0;
            let detailsUpdated = 0;

            for (const udise of udiseCodes) {
                const school = fullMap[udise];
                if (!school || !school.name) continue;

                // Resolve authoritative NGO for this school from SAMA registry
                let schoolNgoId = null;
                if (school.ngo_id || school.partner_name) {
                    const authNgo = await SamaSchoolService.resolveSchoolNgo(
                        { ngoKey: school.ngo_id, partnerName: school.partner_name },
                        client,
                        NGOModel
                    );
                    if (authNgo) schoolNgoId = authNgo.id;
                }

                // Update afe_devices
                const devResult = await client.query(
                    `UPDATE afe_devices SET
                        ngo_id = COALESCE($1, ngo_id),
                        school_name = $2,
                        state = $3,
                        city = $4,
                        district = $5,
                        district_code = $6,
                        zipcode_postal_code = COALESCE($7, zipcode_postal_code),
                        updated_at = CURRENT_TIMESTAMP
                     WHERE school_udise = $8`,
                    [schoolNgoId, school.name, school.state, school.city, school.district, school.district_code, school.zipcode, udise]
                );
                devicesUpdated += devResult.rowCount;

                // Update afe_details
                const detResult = await client.query(
                    `UPDATE afe_details SET
                        ngo_id = COALESCE($1, ngo_id),
                        school_name = $2,
                        state = $3,
                        city = $4,
                        district = $5,
                        district_code = $6,
                        zipcode_postal_code = COALESCE($7, zipcode_postal_code),
                        updated_at = CURRENT_TIMESTAMP
                     WHERE school_udise = $8`,
                    [schoolNgoId, school.name, school.state, school.city, school.district, school.district_code, school.zipcode, udise]
                );
                detailsUpdated += detResult.rowCount;
            }

            await client.query('COMMIT');

            console.log(`[AFE] School reconciliation complete: ${devicesUpdated} device rows, ${detailsUpdated} detail rows updated across ${udiseCodes.length} schools`);

            return res.status(200).json({
                success: true,
                message: 'School data reconciliation complete',
                schoolsProcessed: udiseCodes.length,
                devicesUpdated,
                detailsUpdated
            });
        } catch (error) {
            await client.query('ROLLBACK');
            console.error('[AFE] Error reconciling schools:', error);
            return res.status(500).json({ error: 'Failed to reconcile school data' });
        } finally {
            client.release();
        }
    },

    /**
     * Get SAMA school cache statistics
     * GET /api/afe/schools/cache-stats
     */
    getSchoolCacheStats: async (req, res) => {
        try {
            const stats = SamaSchoolService.getCacheStats();
            return res.status(200).json({ success: true, data: stats });
        } catch (error) {
            return res.status(500).json({ error: 'Failed to get cache stats' });
        }
    }
};

module.exports = AFEController;
