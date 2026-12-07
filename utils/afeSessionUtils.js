/**
 * Shared helpers for AFE session_id universal per-day sequencing,
 * natural-key idempotency lookup, and non-destructive reconciliation diffs.
 * Zero schema changes required.
 */

const LEGACY_SEQ_REGEX = /^(.*_INDIV_)\d+$/;

/**
 * Strip the client-local trailing sequence digits after `_INDIV_`.
 * Falls back to reconstructing the canonical Amazon prefix if a non-standard ID arrives.
 */
function extractSessionPrefix(rawSessionId, session = {}) {
    if (typeof rawSessionId === 'string') {
        const trimmed = rawSessionId.trim();
        const match = trimmed.match(LEGACY_SEQ_REGEX);
        if (match) {
            return match[1];
        }
    }

    const dateStr = String(session.sessionDate || new Date().toISOString().split('T')[0]).replace(/-/g, '');
    const udise = session.schoolUdise || '12345678901';
    const gradeStr = String(session.grade || 5).padStart(2, '0');
    return `CT_IN_${dateStr}_${udise}_${gradeStr}_INDIV_`;
}

/**
 * Normalize an incoming session payload into the exact column values stored in `afe_details`.
 */
function normalizeSessionFields(session, { ngoId, deviceId, partnerName }) {
    return {
        ngo_id: ngoId ?? null,
        device_id: deviceId ?? null,
        country_code: session.countryCode || 'IN',
        distribution_channel_host_id: session.distributionChannelHostId || 'Sama Platform 1',
        data_collection_method: session.dataCollectionMethod || 'Method 2 - Individual Tracking',
        partner_name: partnerName,
        session_date: session.sessionDate,
        session_start_date: session.sessionStartDate || session.session_start_date || session.sessionDate || null,
        session_end_date: session.sessionEndDate || session.session_end_date || session.sessionDate || null,
        session_start_time: session.sessionStartTime || session.session_start_time || null,
        session_stop_time: session.sessionStopTime || session.session_stop_time || null,
        academic_year: session.academicYear || null,
        month_name: session.monthName || null,
        state: session.state || null,
        city: session.city || null,
        district: session.district || null,
        district_code: session.districtCode || null,
        zipcode_postal_code: session.zipcodePostalCode || session.zipcode_postal_code || '110001',
        school_udise: session.schoolUdise || null,
        school_name: session.schoolName || null,
        school_type: session.schoolType || 'Government School',
        grade: session.grade ?? null,
        student_count: session.studentCount || 1,
        student_dummy_id: session.studentDummyId,
        class_section: session.classSection || null,
        unit_type: session.unitType || 'Modular AFE',
        tour_type: session.tourType || 'Virtual',
        module_id: session.moduleId || session.module_id || null,
        module_name: session.moduleName || session.module_name || session.tourName || session.tourType || null,
        language: session.language || 'English',
        delivery_model: session.deliveryModel || 'Self-paced',
        session_duration_minutes: session.sessionDurationMinutes || 0,
        csat_avg: session.csatAvg ?? null,
        itp_avg: session.itpAvg ?? null,
        nps_score: session.npsScore ?? null,
        response_rate_percentage: session.responseRatePercentage ?? null,
        video_completion_rate: session.videoCompletionRate ?? 0,
        quiz_accuracy_percentage: session.quizAccuracyPercentage ?? 0,
        avg_watch_time_seconds: session.avgWatchTimeSeconds ?? 0,
        videos_completed_count: session.videosCompletedCount ?? 0,
        quizzes_completed_count: session.quizzesCompletedCount ?? 0,
        total_questions_answered: session.totalQuestionsAnswered ?? 0,
        correct_answers_count: session.correctAnswersCount ?? 0,
        session_completed_flag: Boolean(session.sessionCompletedFlag),
        completion_percentage: session.completionPercentage ?? 0,
        total_watch_time_seconds: session.totalWatchTimeSeconds ?? 0,
        avg_playback_speed: session.avgPlaybackSpeed ?? 1.0,
        pause_count_total: session.pauseCountTotal ?? 0,
        seek_count_total: session.seekCountTotal ?? 0,
        facilitator_name: session.facilitatorName || null,
        teacher_confidence_rating: session.teacherConfidenceRating ?? null,
        teacher_feedback_text: session.teacherFeedbackText || null,
        implementation_challenges: session.implementationChallenges || null,
        device_type: session.deviceType || 'Laptop',
        platform_os: session.platformOs || null,
        platform_version: session.platformVersion || null,
        app_version: session.appVersion || null,
        network_type: session.networkType || null,
        data_source: session.dataSource || 'Local DB',
        submission_date: session.submissionDate || null,
        avatar_name: session.avatarName || null,
        overall_rating: session.overallRating ?? null,
        explore_career_rating: session.exploreCareerRating ?? null,
        see_more_tours_rating: session.seeMoreToursRating ?? null,
    };
}

/**
 * Look up an existing row in `afe_details` using the natural idempotency key:
 * (student_dummy_id, session_date, session_start_time, session_stop_time, module_id, module_name, avatar_name).
 *
 * Legacy fallback: if both start and stop times are NULL (very old AFE builds),
 * also match `session_id = rawSessionId` so distinct null-timestamp sessions do not merge.
 */
async function findExistingSessionByNaturalKey(client, session) {
    const studentDummyId = session.studentDummyId;
    const sessionDate = session.sessionDate;
    if (!studentDummyId || !sessionDate) {
        return null;
    }

    const sessionStartTime = session.sessionStartTime || session.session_start_time || null;
    const sessionStopTime = session.sessionStopTime || session.session_stop_time || null;
    const moduleId = session.moduleId || session.module_id || null;
    const moduleName = session.moduleName || session.module_name || session.tourName || session.tourType || null;
    const avatarName = session.avatarName || null;
    const rawSessionId = session.sessionId || null;

    if (!sessionStartTime && !sessionStopTime) {
        if (!rawSessionId) return null;
        const legacyRes = await client.query(
            `SELECT *
             FROM afe_details
             WHERE student_dummy_id = $1
               AND session_date = $2
               AND session_id = $3
             LIMIT 1`,
            [studentDummyId, sessionDate, rawSessionId]
        );
        return legacyRes.rows[0] || null;
    }

    const res = await client.query(
        `SELECT *
         FROM afe_details
         WHERE student_dummy_id = $1
           AND session_date = $2
           AND COALESCE(session_start_time, '') = COALESCE($3, '')
           AND COALESCE(session_stop_time, '') = COALESCE($4, '')
           AND COALESCE(module_id, '') = COALESCE($5, '')
           AND COALESCE(module_name, '') = COALESCE($6, '')
           AND ($7::text IS NULL OR avatar_name IS NULL OR avatar_name = $7)
         LIMIT 1`,
        [studentDummyId, sessionDate, sessionStartTime, sessionStopTime, moduleId, moduleName, avatarName]
    );
    return res.rows[0] || null;
}

/**
 * Acquire transaction-scoped advisory locks per unique `session_date` (sorted ascending
 * to prevent deadlocks) and return an allocator that produces globally unique per-day
 * universal session IDs in exact Amazon format.
 */
async function createDailySequenceAllocator(client, sessionDates = []) {
    const counters = new Map();
    const uniqueDates = Array.from(new Set(sessionDates.filter(Boolean))).sort();

    async function lockAndInitDate(dateStr) {
        if (counters.has(dateStr)) return;
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('afe_session_seq:' || $1))`, [dateStr]);
        const res = await client.query(
            `SELECT GREATEST(
                COUNT(*),
                COALESCE(MAX(NULLIF(substring(session_id FROM '_INDIV_([0-9]+)$'), '')::integer), 0)
            )::integer AS max_seq
            FROM afe_details
            WHERE session_date = $1`,
            [dateStr]
        );
        counters.set(dateStr, Number(res.rows[0]?.max_seq || 0));
    }

    for (const dateStr of uniqueDates) {
        await lockAndInitDate(dateStr);
    }

    return {
        async nextSessionId(sessionDate, prefix) {
            await lockAndInitDate(sessionDate);
            const nextSeq = counters.get(sessionDate) + 1;
            counters.set(sessionDate, nextSeq);
            return `${prefix}${String(nextSeq).padStart(3, '0')}`;
        }
    };
}

function normInt(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = parseInt(v, 10);
    return Number.isNaN(n) ? null : n;
}

function normDec(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isNaN(n) ? null : Number(n.toFixed(2));
}

function normBool(v) {
    if (v === null || v === undefined) return false;
    return Boolean(v);
}

function normStr(v) {
    if (v === null || v === undefined) return null;
    const s = String(v).trim();
    return s === '' ? null : s;
}

/**
 * Compare a live `afe_details` row against normalized incoming localDB data (post-SAMA resolution).
 * Returns `{ isExactMatch, diffs }`.
 */
function diffSessionPayload(liveRow, normalizedIncoming) {
    const diffs = {};

    const intFields = [
        'grade',
        'student_count',
        'session_duration_minutes',
        'avg_watch_time_seconds',
        'videos_completed_count',
        'quizzes_completed_count',
        'total_questions_answered',
        'correct_answers_count',
        'completion_percentage',
        'total_watch_time_seconds',
        'pause_count_total',
        'seek_count_total',
    ];

    const decFields = [
        'csat_avg',
        'itp_avg',
        'overall_rating',
        'explore_career_rating',
        'see_more_tours_rating',
        'video_completion_rate',
        'quiz_accuracy_percentage',
        'avg_playback_speed',
        'response_rate_percentage',
    ];

    const boolFields = ['session_completed_flag'];

    const strFields = [
        'student_dummy_id',
        'avatar_name',
        'session_date',
        'session_start_date',
        'session_end_date',
        'session_start_time',
        'session_stop_time',
        'school_udise',
        'school_name',
        'state',
        'city',
        'district',
        'district_code',
        'zipcode_postal_code',
        'module_id',
        'module_name',
        'language',
        'partner_name',
    ];

    // COALESCE-preserved FK links: only treat as diff if incoming has a non-null value that differs
    for (const fkField of ['ngo_id', 'device_id']) {
        const inc = normInt(normalizedIncoming[fkField]);
        const live = normInt(liveRow[fkField]);
        if (inc !== null && inc !== live) {
            diffs[fkField] = { live, local: inc };
        }
    }

    for (const f of intFields) {
        const live = normInt(liveRow[f]);
        const inc = normInt(normalizedIncoming[f]);
        if (live !== inc) {
            diffs[f] = { live, local: inc };
        }
    }

    for (const f of decFields) {
        const live = normDec(liveRow[f]);
        const inc = normDec(normalizedIncoming[f]);
        if (live !== inc) {
            diffs[f] = { live, local: inc };
        }
    }

    for (const f of boolFields) {
        const live = normBool(liveRow[f]);
        const inc = normBool(normalizedIncoming[f]);
        if (live !== inc) {
            diffs[f] = { live, local: inc };
        }
    }

    for (const f of strFields) {
        const live = normStr(liveRow[f]);
        const inc = normStr(normalizedIncoming[f]);
        if (live !== inc) {
            diffs[f] = { live, local: inc };
        }
    }

    return {
        isExactMatch: Object.keys(diffs).length === 0,
        diffs,
    };
}

/**
 * Check whether an incoming session falls within an optional [fromTimestamp, toTimestamp] window.
 */
function isSessionInTimeWindow(session, fromTimestamp, toTimestamp) {
    if (!fromTimestamp && !toTimestamp) return true;

    const fromMs = fromTimestamp ? Date.parse(fromTimestamp) : null;
    const toMs = toTimestamp ? Date.parse(toTimestamp) : null;

    let sessionMs = null;
    if (session.startTime) {
        sessionMs = Date.parse(session.startTime);
    } else if (session.sessionStartDate || session.sessionDate) {
        const datePart = session.sessionStartDate || session.sessionDate;
        const timePart = session.sessionStartTime || session.session_start_time || '00:00:00';
        sessionMs = Date.parse(`${datePart}T${timePart}Z`);
    }

    if (sessionMs === null || Number.isNaN(sessionMs)) {
        return true;
    }
    if (fromMs !== null && !Number.isNaN(fromMs) && sessionMs < fromMs) {
        return false;
    }
    if (toMs !== null && !Number.isNaN(toMs) && sessionMs > toMs) {
        return false;
    }
    return true;
}

module.exports = {
    extractSessionPrefix,
    normalizeSessionFields,
    findExistingSessionByNaturalKey,
    createDailySequenceAllocator,
    diffSessionPayload,
    isSessionInTimeWindow,
};
