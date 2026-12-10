const path = require('path');
const fs = require('fs');
const multer = require('multer');
const SoftwareModel = require('../models/softwareModel.js');
const S3SoftwareService = require('../utils/s3SoftwareService.js');
const { detectInstallerType } = require('../utils/installerSniffer.js');

const softwaresDir = path.join(__dirname, '../softwares');

// Configure multer for software installer file uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        if (!fs.existsSync(softwaresDir)) {
            fs.mkdirSync(softwaresDir, { recursive: true });
        }
        cb(null, softwaresDir);
    },
    filename: (req, file, cb) => {
        // Keep original filename so it matches the executable/package name
        cb(null, file.originalname);
    }
});

// Allow up to 2GB for large offline bundles (such as AFE)
const MAX_SOFTWARE_FILE_SIZE = 2 * 1024 * 1024 * 1024; // 2GB

const upload = multer({
    storage: storage,
    limits: { fileSize: MAX_SOFTWARE_FILE_SIZE }
});

const uploadMiddleware = (req, res, next) => {
    // Increase timeout to 30 minutes for large multi-gigabyte uploads
    req.setTimeout(30 * 60 * 1000);
    res.setTimeout(30 * 60 * 1000);

    upload.any()(req, res, (err) => {
        if (err) {
            if (err instanceof multer.MulterError) {
                if (err.code === 'LIMIT_FILE_SIZE') {
                    return res.status(400).json({ error: 'File too large. Maximum allowed size is 2GB.' });
                }
                return res.status(400).json({ error: `File upload error: ${err.message}` });
            }
            return res.status(400).json({ error: err.message });
        }
        if (req.files && Array.isArray(req.files) && req.files.length > 0) {
            req.file = req.files.find(f => f.fieldname === 'file' || f.fieldname === 'software') || req.files[0];
        }
        next();
    });
};

const ALLOWED_FIELDS = new Set([
    'softwareName',
    'wingetId',
    'source',
    'isGlobal',
    'installerType',
    'silentArgs',
    'runAs',
    'elevation',
    'preInstallScript',
    'postInstallScript',
    'customInstallScript',
    'processNameToWait',
    'timeoutSeconds',
    'successExitCodes',
    'isPortable',
    'isActive',
    'isTesting',
    'is_testing'
]);

const SoftwareController = {

    uploadMiddleware,

    getNotInstalledSoftwares: async (req, res) => {
        try {
            const serial_number = req.query.serial_number || req.query.serialNumber;
            const device_id = req.query.device_id || req.query.deviceId || req.query.id;
            const mac_address = req.query.mac_address || req.query.macAddress;
            const isPeek =
                String(req.query.peek || req.query.dryRun || '').toLowerCase() === 'true' ||
                req.query.pagination !== undefined;

            const notInstalledSoftwares = await SoftwareModel.getNotInstalledSoftwares(
                { serial_number, device_id, mac_address },
                { clientIp: req.ip, recordOffers: !isPeek }
            );
            return res.json(notInstalledSoftwares);
        } catch (error) {
            console.error('Error fetching not installed softwares:', error);
            res.status(500).json({ error: 'Failed to fetch not installed softwares' });
        }
    },

    getAllSoftwares: async (req, res) => {
        try {
            const softwares = await SoftwareModel.getAllSoftwares();
            return res.json(softwares);
        } catch (error) {
            console.error('Error fetching all softwares:', error);
            res.status(500).json({ error: 'Failed to fetch all softwares' });
        }
    },

    getSoftwareById: async (req, res) => {
        try {
            const { id } = req.params;
            const software = await SoftwareModel.getById(id);
            if (!software) {
                return res.status(404).json({ error: 'Software not found' });
            }
            return res.json(software);
        } catch (error) {
            console.error('Error fetching software by ID:', error);
            res.status(500).json({ error: 'Failed to fetch software' });
        }
    },

    createSoftware: async (req, res) => {
        const uploadedFile = req.file;

        const cleanupUploadedFile = () => {
            if (uploadedFile && uploadedFile.path && fs.existsSync(uploadedFile.path)) {
                try {
                    fs.unlinkSync(uploadedFile.path);
                } catch (cleanupErr) {
                    console.error('Error cleaning up uploaded file:', cleanupErr);
                }
            }
        };

        try {
            // Reject any field outside the set of allowed fields
            const invalidField = Object.keys(req.body).find(key => !ALLOWED_FIELDS.has(key));
            if (invalidField) {
                cleanupUploadedFile();
                return res.status(400).json({ error: `Field "${invalidField}" is not accepted` });
            }

            // Destructure API fields
            const {
                softwareName,
                wingetId,
                source,
                isGlobal,
                installerType,
                silentArgs,
                runAs,
                elevation,
                preInstallScript,
                postInstallScript,
                customInstallScript,
                processNameToWait,
                timeoutSeconds,
                successExitCodes,
                isPortable,
                isActive,
                isTesting,
                is_testing
            } = req.body;

            // If a file was uploaded and wingetId not explicitly provided, use the uploaded filename
            const effectiveWingetId = wingetId ? String(wingetId).trim() : (uploadedFile ? uploadedFile.filename : null);

            // If a file was uploaded and source was not provided, default to 'rms-repository'
            const effectiveSource = source ? String(source).trim() : (uploadedFile ? 'rms-repository' : 'winget');

            // Validate required fields
            if (!softwareName || !String(softwareName).trim()) {
                cleanupUploadedFile();
                return res.status(400).json({ error: 'softwareName is required' });
            }
            if (!effectiveWingetId) {
                cleanupUploadedFile();
                return res.status(400).json({ error: 'wingetId or an uploaded file is required' });
            }

            // Enforce physical installer presence for rms-repository source (S3 or local)
            const s3Enabled = S3SoftwareService.isS3Enabled();
            let s3UploadResult = null;
            let s3HeadResult = null;

            if (effectiveSource === 'rms-repository') {
                if (!S3SoftwareService.sanitizeRelativePath(effectiveWingetId)) {
                    cleanupUploadedFile();
                    return res.status(400).json({
                        error: `Invalid wingetId/filename "${effectiveWingetId}" for rms-repository.`
                    });
                }

                if (s3Enabled) {
                    if (!uploadedFile) {
                        s3HeadResult = await S3SoftwareService.headSoftwareObject(effectiveWingetId);
                        const targetFilePath = path.join(softwaresDir, effectiveWingetId);
                        const existsLocally = S3SoftwareService.getStorageConfig().localFallback && fs.existsSync(targetFilePath);
                        if (!s3HeadResult.exists && !existsLocally) {
                            cleanupUploadedFile();
                            return res.status(400).json({
                                error: `Physical installer file is required for rms-repository. No uploaded file received and "${effectiveWingetId}" was not found in S3.`
                            });
                        }
                    }
                } else {
                    const targetFilePath = path.join(softwaresDir, effectiveWingetId);
                    const existsOnDisk = fs.existsSync(targetFilePath);

                    if (!uploadedFile && !existsOnDisk) {
                        cleanupUploadedFile();
                        return res.status(400).json({
                            error: `Physical installer file is required for rms-repository. No uploaded file received for "${effectiveWingetId}".`
                        });
                    }

                    // If file was uploaded with original name but effectiveWingetId is different, rename to match effectiveWingetId
                    if (uploadedFile && uploadedFile.filename !== effectiveWingetId) {
                        if (uploadedFile.path !== targetFilePath) {
                            fs.renameSync(uploadedFile.path, targetFilePath);
                            uploadedFile.path = targetFilePath;
                            uploadedFile.filename = effectiveWingetId;
                        }
                    }
                }
            }

            // Check duplicate name
            const existing = await SoftwareModel.getByName(softwareName.trim());
            if (existing) {
                cleanupUploadedFile();
                return res.status(409).json({ error: `Software with name "${softwareName}" already exists` });
            }

            // Helper to parse booleans sent via multipart/form-data strings
            const parseBoolean = (val) => {
                if (typeof val === 'boolean') return val;
                if (val === 'true') return true;
                if (val === 'false') return false;
                return undefined;
            };

            // Helper to parse numbers sent via multipart/form-data strings
            const parseNumber = (val) => {
                if (val === undefined || val === null || val === '') return undefined;
                const n = Number(val);
                return isNaN(n) ? undefined : n;
            };

            let parsedSilentArgs = silentArgs;
            if (typeof silentArgs === 'string') {
                try {
                    parsedSilentArgs = JSON.parse(silentArgs);
                } catch {
                    cleanupUploadedFile();
                    return res.status(400).json({ error: 'silentArgs must be a valid JSON object or array' });
                }
            }

            // Default installerType if file uploaded and installerType not set
            let effectiveInstallerType = installerType ? String(installerType).trim() : undefined;
            if (!effectiveInstallerType && uploadedFile) {
                // Look inside the file (NSIS / Inno / MSI) so the agent gets the right silent switch.
                // 'custom_exe' has no default switch and makes NSIS/Inno installers hang until the watchdog kills them.
                const lowerName = uploadedFile.filename.toLowerCase();
                effectiveInstallerType = detectInstallerType(uploadedFile.path) || (lowerName.endsWith('.msi') ? 'msi' : 'custom_exe');
            }

            // Stream uploaded installer directly to S3 and clean up temp disk file on EC2
            if (s3Enabled && uploadedFile && effectiveSource === 'rms-repository') {
                s3UploadResult = await S3SoftwareService.uploadFileToS3(uploadedFile.path, effectiveWingetId);
                cleanupUploadedFile();
            }

            let newSoftware;
            try {
                newSoftware = await SoftwareModel.create({
                    softwareName: softwareName.trim(),
                    wingetId: effectiveWingetId,
                    source: effectiveSource,
                    isGlobal: parseBoolean(isGlobal),
                    installerType: effectiveInstallerType,
                    silentArgs: parsedSilentArgs,
                    runAs: runAs ? String(runAs).trim() : undefined,
                    elevation: elevation ? String(elevation).trim() : undefined,
                    preInstallScript,
                    postInstallScript,
                    customInstallScript,
                    processNameToWait,
                    timeoutSeconds: parseNumber(timeoutSeconds),
                    successExitCodes,
                    isPortable: parseBoolean(isPortable),
                    isActive: parseBoolean(isActive),
                    isTesting: parseBoolean(isTesting !== undefined ? isTesting : is_testing) ?? false
                });
            } catch (dbErr) {
                if (s3UploadResult) {
                    S3SoftwareService.deleteSoftwareObject(effectiveWingetId).catch(() => {});
                }
                throw dbErr;
            }

            let uploadedFileMeta;
            if (s3UploadResult) {
                uploadedFileMeta = {
                    filename: effectiveWingetId,
                    size: s3UploadResult.size,
                    path: `/softwares/${effectiveWingetId}`,
                    storage: 's3',
                    s3Key: s3UploadResult.key
                };
            } else if (s3HeadResult && s3HeadResult.exists) {
                uploadedFileMeta = {
                    filename: effectiveWingetId,
                    size: s3HeadResult.contentLength,
                    path: `/softwares/${effectiveWingetId}`,
                    storage: 's3',
                    s3Key: s3HeadResult.key
                };
            } else if (uploadedFile || (effectiveSource === 'rms-repository' && fs.existsSync(path.join(softwaresDir, effectiveWingetId)))) {
                uploadedFileMeta = {
                    filename: effectiveWingetId,
                    size: uploadedFile ? uploadedFile.size : fs.statSync(path.join(softwaresDir, effectiveWingetId)).size,
                    path: `/softwares/${effectiveWingetId}`,
                    storage: 'local'
                };
            }

            return res.status(201).json({
                ...newSoftware,
                uploadedFile: uploadedFileMeta
            });
        } catch (error) {
            cleanupUploadedFile();
            console.error('Error creating software:', error);
            res.status(500).json({ error: 'Failed to create software' });
        }
    },

    updateSoftware: async (req, res) => {
        try {
            const { id } = req.params;

            // Reject any field outside the set of allowed fields
            const invalidField = Object.keys(req.body).find(key => !ALLOWED_FIELDS.has(key));
            if (invalidField) {
                return res.status(400).json({ error: `Field "${invalidField}" is not accepted` });
            }

            if (Object.keys(req.body).length === 0) {
                return res.status(400).json({ error: 'At least one field is required to update' });
            }

            if (req.body.silentArgs && typeof req.body.silentArgs === 'string') {
                try {
                    req.body.silentArgs = JSON.parse(req.body.silentArgs);
                } catch {
                    return res.status(400).json({ error: 'silentArgs must be a valid JSON object or array' });
                }
            }

            const updatedSoftware = await SoftwareModel.update(id, req.body);
            if (!updatedSoftware) {
                return res.status(404).json({ error: 'Software not found or no changes made' });
            }

            return res.json(updatedSoftware);
        } catch (error) {
            console.error('Error updating software:', error);
            res.status(500).json({ error: 'Failed to update software' });
        }
    },

    updateSoftwareTestingStatus: async (req, res) => {
        try {
            const { id } = req.params;
            const is_testing = req.body.is_testing !== undefined ? req.body.is_testing : req.body.isTesting;
            if (is_testing === undefined) {
                return res.status(400).json({ error: 'is_testing boolean is required' });
            }
            const updated = await SoftwareModel.update(id, {
                is_testing: Boolean(is_testing)
            });
            if (!updated) {
                return res.status(404).json({ error: 'Software not found' });
            }
            return res.status(200).json(updated);
        } catch (error) {
            console.error('Error updating software testing status:', error);
            res.status(500).json({ error: 'Failed to update software testing status' });
        }
    },

    deleteSoftware: async (req, res) => {
        try {
            const { id } = req.params;
            const deletedSoftware = await SoftwareModel.delete(id);
            if (!deletedSoftware) {
                return res.status(404).json({ error: 'Software not found' });
            }

            return res.json({ message: 'Software deleted successfully', software: deletedSoftware });
        } catch (error) {
            console.error('Error deleting software:', error);
            res.status(500).json({ error: 'Failed to delete software' });
        }
    },

    getAssignments: async (req, res) => {
        try {
            const assignments = await SoftwareModel.getAssignments();
            return res.json(assignments);
        } catch (error) {
            console.error('Error fetching software assignments:', error);
            res.status(500).json({ error: 'Failed to fetch software assignments' });
        }
    },

    addHistory: async (req, res) => {
        try {
            const serial_number = req.body.serial_number ?? req.body.serialNumber;
            const device_id = req.body.device_id ?? req.body.deviceId;
            const mac_address = req.body.mac_address ?? req.body.macAddress;
            const software_name = req.body.software_name ?? req.body.softwareName;
            const isSuccessful = req.body.isSuccessful !== undefined ? req.body.isSuccessful : req.body.is_successful;

            if (!software_name || !String(software_name).trim()) {
                return res.status(400).json({ error: 'software_name is required' });
            }
            if (!serial_number && !device_id && !mac_address) {
                return res.status(400).json({ error: 'serial_number, device_id, or mac_address is required' });
            }

            const history = await SoftwareModel.addHistory(
                { serial_number, device_id, mac_address },
                software_name,
                isSuccessful
            );
            if (!history) {
                return res.status(404).json({ error: 'Device not found for provided identifier' });
            }
            res.json(history);
        }
        catch (error) {
            console.error('Error adding history:', error);
            res.status(500).json({ error: 'Failed to add history' });
        }
    },

    getGuardStatus: async (req, res) => {
        try {
            const { serial_number } = req.params;
            if (!serial_number) {
                return res.status(400).json({ error: 'Serial number is required' });
            }
            const status = await SoftwareModel.getGuardStatus(serial_number);
            if (!status) {
                return res.status(404).json({ error: 'Device not found' });
            }
            return res.json(status);
        } catch (error) {
            console.error('Error fetching software guard status:', error);
            res.status(500).json({ error: 'Failed to fetch software guard status' });
        }
    },

    resetGuards: async (req, res) => {
        try {
            const {
                serial_number,
                serialNumber,
                device_id,
                deviceId,
                software_name,
                softwareName,
                clear_failed_history,
                clearFailedHistory
            } = req.body || {};

            const effectiveSerial = serial_number || serialNumber;
            const effectiveDeviceId = device_id || deviceId;
            const effectiveSoftware = software_name || softwareName;
            const clearFailed = Boolean(clear_failed_history ?? clearFailedHistory);

            if (!effectiveSerial && !effectiveDeviceId && !effectiveSoftware) {
                return res.status(400).json({
                    error: 'Provide at least one filter: serial_number, device_id, or software_name'
                });
            }

            const result = await SoftwareModel.resetGuards({
                serial_number: effectiveSerial,
                device_id: effectiveDeviceId,
                software_name: effectiveSoftware,
                clear_failed_history: clearFailed
            });

            if (!result.found) {
                return res.status(404).json({ error: 'Device not found' });
            }

            return res.json({
                message: 'Software dispatch guards reset successfully',
                ...result
            });
        } catch (error) {
            console.error('Error resetting software guards:', error);
            res.status(500).json({ error: 'Failed to reset software guards' });
        }
    },

    getInstallationHistory: async (req, res) => {
        try {
            const { serial_number } = req.params;
            if (!serial_number) {
                return res.status(400).json({ error: 'Serial number is required' });
            }
            const history = await SoftwareModel.getInstallationHistory(serial_number);
            res.json(history);
        }
        catch (error) {
            console.error('Error fetching installation history:', error);
            res.status(500).json({ error: 'Failed to fetch installation history' });
        }
    },
};

module.exports = SoftwareController;
